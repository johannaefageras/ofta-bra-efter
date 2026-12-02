-- An icon for every shopping list (README.md, "Supabase and AI features"). The owner picks one of 25
-- drawn icons (src/assets/icons/picker/, named in src/js/list-icons.js); a list has the shopping basket
-- until they do. Everyone on a list sees its icon: it comes with the list index, each sync and an
-- invitation, beside the list's name.
--
-- An owner now makes a list with a name and an icon, and edits both at once with edit_shopping_list.
-- The functions pages opened before this migration call keep working: create_shopping_list(title)
-- makes a list with the basket, and both forms of rename_shopping_list leave the icon as it is.

-- The 25 icons, by file name. test/list-icons.test.js checks them against the files.
create function public.shopping_list_icons()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['shopping-basket', 'shopping-bag', 'house', 'car', 'briefcase', 'calendar',
    'cooking-pot', 'whisk', 'grill', 'taco', 'strawberry', 'leaf', 'tea-cup', 'wine-glass', 'cake',
    'party-popper', 'gift-box', 'bouquet', 'christmas-tree', 'easter-egg', 'pumpkin', 'snowflake',
    'baby-bottle', 'paw-print', 'spray-bottle']::text[];
$$;

alter table public.shopping_lists add column icon text not null default 'shopping-basket'
  constraint shopping_lists_icon check (icon = any (public.shopping_list_icons()));

-- Refuses an icon that isn't one of the 25, with a hint the browser turns into Swedish.
create function public.require_shopping_list_icon(icon text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if icon is null or not icon = any (public.shopping_list_icons()) then
    raise exception 'Not one of the list icons.' using errcode = '22023', hint = 'icon_unknown';
  end if;
end;
$$;

-- The caller's lists, as in …_several_shopping_lists.sql, each with its icon:
-- {own: {id, title, icon, members} or null, extra: [{id, title, icon, members}],
-- shared: [{id, title, icon, role, owner}]}.
create or replace function public.my_shopping_lists()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'own', (select jsonb_build_object('id', owned.id, 'title', owned.title, 'icon', owned.icon, 'members',
        (select count(*) from public.shopping_list_members as member where member.list_id = owned.id))
      from public.shopping_lists as owned where owned.owner_id = (select auth.uid()) and owned.main),
    'extra', coalesce((select jsonb_agg(jsonb_build_object('id', owned.id, 'title', owned.title, 'icon', owned.icon,
        'members', (select count(*) from public.shopping_list_members as member where member.list_id = owned.id))
        order by owned.created_at, owned.id)
      from public.shopping_lists as owned where owned.owner_id = (select auth.uid()) and not owned.main), '[]'::jsonb),
    'shared', coalesce((select jsonb_agg(jsonb_build_object(
        'id', joined.id, 'title', joined.title, 'icon', joined.icon, 'role', member.role, 'owner', profile.display_name)
        order by member.created_at, joined.id)
      from public.shopping_list_members as member
      join public.shopping_lists as joined on joined.id = member.list_id
      left join public.profiles as profile on profile.id = joined.owner_id
      where member.user_id = (select auth.uid())), '[]'::jsonb)
  );
$$;

-- A sync of a list the caller reaches by id, as in …_shopping_list_titles.sql, with the icon:
-- {role, title, icon, items}.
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
  select synced.title, synced.icon into named from public.shopping_lists as synced where synced.id = list;
  return jsonb_build_object('role', access, 'title', named.title, 'icon', named.icon,
    'items', public.apply_shopping_changes(list, me, case when access = 'viewer' then '[]'::jsonb else changes end));
end;
$$;

-- What a link offers, as in …_short_invitation_links.sql, with the list's icon:
-- {status, role, owner, title, icon, list}.
create or replace function public.shopping_invitation(code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  offer record;
  state text;
begin
  if me is null then
    raise exception 'Sign in to open an invitation.' using errcode = '42501';
  end if;
  select sent.list_id, sent.role, sent.accepted_at, sent.cancelled_at, sent.expires_at,
      list.owner_id, list.title, list.icon, profile.display_name
    into offer
    from public.shopping_list_invitations as sent
    join public.shopping_lists as list on list.id = sent.list_id
    left join public.profiles as profile on profile.id = list.owner_id
    where sent.secret_hash = public.shopping_invitation_hash(code);
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  state := case
    when offer.owner_id = me then 'own'
    when exists (select 1 from public.shopping_list_members as member
      where member.list_id = offer.list_id and member.user_id = me) then 'member'
    when offer.accepted_at is not null then 'used'
    when offer.cancelled_at is not null then 'cancelled'
    when offer.expires_at <= now() then 'expired'
    else 'pending'
  end;
  return jsonb_build_object('status', state, 'role', offer.role, 'owner', offer.display_name,
    'title', offer.title, 'icon', offer.icon, 'list', case when state in ('own', 'member') then offer.list_id end);
end;
$$;

-- A new list beside the main one, with its name and icon: {id, title, icon}. Otherwise as
-- create_shopping_list(title) in …_several_shopping_lists.sql, which now makes one with the basket.
create function public.create_shopping_list(title text, icon text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned text := public.shopping_list_title(title);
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
  -- One owner's lists are made one at a time, so two made at once can't both pass the limit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('shopping lists of ' || me::text, 0));
  -- The main list comes first, so the new one is never taken for it.
  perform public.own_shopping_list(me);
  if (select count(*) from public.shopping_lists as owned where owned.owner_id = me) >= 20 then
    raise exception 'Too many shopping lists.' using hint = 'lists_full';
  end if;
  insert into public.shopping_lists (owner_id, title, icon) values (me, cleaned, icon) returning id into made;
  return jsonb_build_object('id', made, 'title', cleaned, 'icon', icon);
end;
$$;

create or replace function public.create_shopping_list(title text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.create_shopping_list(title, 'shopping-basket');
end;
$$;

-- Names one of the caller's lists and sets its icon: {title, icon}. Without a list, the main list,
-- made if it doesn't exist yet. The main list may lose its name; the others can't.
create function public.edit_shopping_list(list uuid, title text, icon text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned text := public.shopping_list_title(title);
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
  update public.shopping_lists as owned set title = cleaned, icon = edit_shopping_list.icon where owned.id = target;
  return jsonb_build_object('title', cleaned, 'icon', icon);
end;
$$;

-- shopping_list_icons() stays callable: the check on the table calls it as whoever writes a list.
revoke execute on function public.require_shopping_list_icon(text) from public, anon, authenticated;
revoke execute on function public.create_shopping_list(text, text), public.edit_shopping_list(uuid, text, text)
  from public, anon;
grant execute on function public.create_shopping_list(text, text), public.edit_shopping_list(uuid, text, text)
  to authenticated;
notify pgrst, 'reload schema';
