-- A description for every shopping list (README.md, "Supabase and AI features"): a few lines the owner
-- writes, shown under the list's name on the shopping page to everyone on the list. Null until the
-- owner writes one, and again if they clear it. It comes with the list index and each sync, as the name
-- and the icon do.
--
-- An owner now makes and edits a list with its name, icon and description at once. The functions pages
-- opened before this migration call keep working: create_shopping_list(title, icon) makes a list
-- without a description, and edit_shopping_list(list, title, icon) leaves it as it is.

alter table public.shopping_lists add column description text
  constraint shopping_lists_description check (description is null or char_length(description) between 1 and 300);

-- A description as it is kept: each line's runs of white space become one space, at most one empty line
-- stays between two others, and an empty description is null.
create function public.shopping_list_description(raw text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.array_to_string(array(
      select pg_catalog.btrim(pg_catalog.regexp_replace(line.content, '\s+', ' ', 'g'))
      from pg_catalog.regexp_split_to_table(pg_catalog.regexp_replace(coalesce(raw, ''), '\r\n?', E'\n', 'g'), E'\n')
        with ordinality as line(content, n)
      order by line.n), E'\n'), E'\n{3,}', E'\n\n', 'g'), E'\n'), '');
$$;

-- The caller's lists, as in …_shopping_list_icons.sql, each with its description:
-- {own: {id, title, icon, description, members} or null, extra: [{id, title, icon, description, members}],
-- shared: [{id, title, icon, description, role, owner}]}.
create or replace function public.my_shopping_lists()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'own', (select jsonb_build_object('id', owned.id, 'title', owned.title, 'icon', owned.icon,
        'description', owned.description, 'members',
        (select count(*) from public.shopping_list_members as member where member.list_id = owned.id))
      from public.shopping_lists as owned where owned.owner_id = (select auth.uid()) and owned.main),
    'extra', coalesce((select jsonb_agg(jsonb_build_object('id', owned.id, 'title', owned.title, 'icon', owned.icon,
        'description', owned.description,
        'members', (select count(*) from public.shopping_list_members as member where member.list_id = owned.id))
        order by owned.created_at, owned.id)
      from public.shopping_lists as owned where owned.owner_id = (select auth.uid()) and not owned.main), '[]'::jsonb),
    'shared', coalesce((select jsonb_agg(jsonb_build_object(
        'id', joined.id, 'title', joined.title, 'icon', joined.icon, 'description', joined.description,
        'role', member.role, 'owner', profile.display_name)
        order by member.created_at, joined.id)
      from public.shopping_list_members as member
      join public.shopping_lists as joined on joined.id = member.list_id
      left join public.profiles as profile on profile.id = joined.owner_id
      where member.user_id = (select auth.uid())), '[]'::jsonb)
  );
$$;

-- A sync of a list the caller reaches by id, as in …_shopping_list_icons.sql, with the description:
-- {role, title, icon, description, items}.
create or replace function public.sync_shared_shopping_list(list uuid, changes jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  access text;
  named record;
begin
  if me is null then
    raise exception 'Sign in to sync a shopping list.' using errcode = '42501';
  end if;
  access := public.shopping_list_role(list, me);
  if access is null then
    raise exception 'No access to this shopping list.' using errcode = '42501', hint = 'no_access';
  end if;
  select synced.title, synced.icon, synced.description into named from public.shopping_lists as synced where synced.id = list;
  return jsonb_build_object('role', access, 'title', named.title, 'icon', named.icon, 'description', named.description,
    'items', public.apply_shopping_changes(list, me, case when access = 'viewer' then '[]'::jsonb else changes end));
end;
$$;

-- Refuses a description over 300 characters, with a hint the browser turns into Swedish.
create function public.require_shopping_list_description(cleaned text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if char_length(cleaned) > 300 then
    raise exception 'The description is too long.' using errcode = '22023', hint = 'description_long';
  end if;
end;
$$;

-- A new list beside the main one, with its name, icon and description: {id, title, icon, description}.
-- Otherwise as create_shopping_list(title, icon) in …_shopping_list_icons.sql, which now makes one
-- without a description.
create function public.create_shopping_list(title text, icon text, description text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned text := public.shopping_list_title(title);
  described text := public.shopping_list_description(description);
  made uuid;
begin
  if me is null then
    raise exception 'Sign in to make a shopping list.' using errcode = '42501';
  end if;
  if cleaned is null then
    raise exception 'A list needs a name.' using errcode = '22023', hint = 'title_empty';
  end if;
  if char_length(cleaned) > 80 then
    raise exception 'The name is too long.' using errcode = '22023', hint = 'title_long';
  end if;
  perform public.require_shopping_list_icon(icon);
  perform public.require_shopping_list_description(described);
  -- One owner's lists are made one at a time, so two made at once can't both pass the limit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('shopping lists of ' || me::text, 0));
  -- The main list comes first, so the new one is never taken for it.
  perform public.own_shopping_list(me);
  if (select count(*) from public.shopping_lists as owned where owned.owner_id = me) >= 20 then
    raise exception 'Too many shopping lists.' using hint = 'lists_full';
  end if;
  insert into public.shopping_lists (owner_id, title, icon, description) values (me, cleaned, icon, described)
    returning id into made;
  return jsonb_build_object('id', made, 'title', cleaned, 'icon', icon, 'description', described);
end;
$$;

create or replace function public.create_shopping_list(title text, icon text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.create_shopping_list(title, icon, null::text);
end;
$$;

-- Names one of the caller's lists, sets its icon and its description: {title, icon, description}.
-- Without a list, the main list, made if it doesn't exist yet. The main list may lose its name; the
-- others can't. Any list may lose its description.
create function public.edit_shopping_list(list uuid, title text, icon text, description text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned text := public.shopping_list_title(title);
  described text := public.shopping_list_description(description);
  target uuid := list;
  is_main boolean;
begin
  if me is null then
    raise exception 'Sign in to change a shopping list.' using errcode = '42501';
  end if;
  if char_length(cleaned) > 80 then
    raise exception 'The name is too long.' using errcode = '22023', hint = 'title_long';
  end if;
  perform public.require_shopping_list_icon(icon);
  perform public.require_shopping_list_description(described);
  if target is null then
    target := public.own_shopping_list(me);
  end if;
  select owned.main into is_main from public.shopping_lists as owned where owned.id = target and owned.owner_id = me;
  if not found then
    raise exception 'Not the owner of this shopping list.' using errcode = '42501', hint = 'no_access';
  end if;
  if cleaned is null and not is_main then
    raise exception 'A list needs a name.' using errcode = '22023', hint = 'title_empty';
  end if;
  update public.shopping_lists as owned
    set title = cleaned, icon = edit_shopping_list.icon, description = described
    where owned.id = target;
  return jsonb_build_object('title', cleaned, 'icon', icon, 'description', described);
end;
$$;

-- As pages opened before descriptions call it: the description stays as it is. Only the owner's own
-- is passed on; for anyone else's list the call above refuses.
create or replace function public.edit_shopping_list(list uuid, title text, icon text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.edit_shopping_list(list, title, icon, (select owned.description from public.shopping_lists as owned
    where owned.owner_id = auth.uid() and case when list is null then owned.main else owned.id = list end));
end;
$$;

revoke execute on function public.shopping_list_description(text), public.require_shopping_list_description(text)
  from public, anon, authenticated;
revoke execute on function public.create_shopping_list(text, text, text), public.edit_shopping_list(uuid, text, text, text)
  from public, anon;
grant execute on function public.create_shopping_list(text, text, text), public.edit_shopping_list(uuid, text, text, text)
  to authenticated;
notify pgrst, 'reload schema';
