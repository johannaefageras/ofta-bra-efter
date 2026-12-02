-- Several shopping lists per account (README.md, "Supabase and AI features"). The list every account
-- has had so far becomes its main list: the one sync_shopping_list syncs, where a guest list goes on
-- sign-in, and where recipes go when the open list can only be read (src/js/shopping-account.js). The
-- main list can be named and shared, but not deleted. Beside it an owner can make more lists, up to 20
-- in all. Each of those has a name it can't lose, its own people and invitations, and the owner can
-- delete it, items and all, for everyone on it.
--
-- The owner's functions now take the list they mean. Their old forms, without a list, still mean the
-- main list, so pages opened before this migration keep working. Everyone else reaches every list as
-- before, through sync_shared_shopping_list, which also serves an owner's other lists.

alter table public.shopping_lists drop constraint shopping_lists_owner_id_key;
alter table public.shopping_lists add column main boolean not null default false;
update public.shopping_lists set main = true;
create unique index shopping_lists_main on public.shopping_lists (owner_id) where main;
create index shopping_lists_owner on public.shopping_lists (owner_id, created_at);
alter table public.shopping_lists add constraint shopping_lists_named check (main or title is not null);

-- The account's main list, made if it doesn't exist yet.
create or replace function public.own_shopping_list(person uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
begin
  insert into public.shopping_lists (owner_id, main) values (person, true)
    on conflict (owner_id) where main do nothing;
  select owned.id into target from public.shopping_lists as owned where owned.owner_id = person and owned.main;
  return target;
end;
$$;

-- The account's main list, or null if it has none yet. Makes nothing.
create function public.main_shopping_list(person uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select owned.id from public.shopping_lists as owned where owned.owner_id = person and owned.main;
$$;

-- A name as it is kept: runs of white space become one space, and an empty name is null.
create function public.shopping_list_title(raw text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(raw, ''), '\s+', ' ', 'g')), '');
$$;

-- Refuses anyone but the list's owner, the way sync_shared_shopping_list refuses someone not on it.
create function public.require_shopping_list_owner(target uuid, person uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.shopping_list_role(target, person) is distinct from 'owner' then
    raise exception 'Not the owner of this shopping list.' using errcode = '42501', hint = 'no_access';
  end if;
end;
$$;

-- The main list, as before: the same arguments and answer.
create or replace function public.sync_shopping_list(changes jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  target uuid;
begin
  if me is null then
    raise exception 'Sign in to sync a shopping list.' using errcode = '42501';
  end if;
  target := public.main_shopping_list(me);
  if target is null then
    if jsonb_typeof(changes) = 'array' and jsonb_array_length(changes) = 0 then
      return '[]'::jsonb;
    end if;
    target := public.own_shopping_list(me);
  end if;
  return public.apply_shopping_changes(target, me, changes);
end;
$$;

-- The caller's lists: {own: {id, title, members} or null, extra: [{id, title, members}],
-- shared: [{id, title, role, owner}]}. `own` is the main list, `extra` the caller's other lists in the
-- order they were made, `shared` other people's lists the caller is on.
create or replace function public.my_shopping_lists()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'own', (select jsonb_build_object('id', owned.id, 'title', owned.title, 'members',
        (select count(*) from public.shopping_list_members as member where member.list_id = owned.id))
      from public.shopping_lists as owned where owned.owner_id = (select auth.uid()) and owned.main),
    'extra', coalesce((select jsonb_agg(jsonb_build_object('id', owned.id, 'title', owned.title, 'members',
        (select count(*) from public.shopping_list_members as member where member.list_id = owned.id))
        order by owned.created_at, owned.id)
      from public.shopping_lists as owned where owned.owner_id = (select auth.uid()) and not owned.main), '[]'::jsonb),
    'shared', coalesce((select jsonb_agg(jsonb_build_object(
        'id', joined.id, 'title', joined.title, 'role', member.role, 'owner', profile.display_name)
        order by member.created_at, joined.id)
      from public.shopping_list_members as member
      join public.shopping_lists as joined on joined.id = member.list_id
      left join public.profiles as profile on profile.id = joined.owner_id
      where member.user_id = (select auth.uid())), '[]'::jsonb)
  );
$$;

-- A new list beside the main one: {id, title}. It needs a name. Errors carry a hint the browser turns
-- into Swedish (src/js/shopping-lists.js).
create function public.create_shopping_list(title text)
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
  -- One owner's lists are made one at a time, so two made at once can't both pass the limit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('shopping lists of ' || me::text, 0));
  -- The main list comes first, so the new one is never taken for it.
  perform public.own_shopping_list(me);
  if (select count(*) from public.shopping_lists as owned where owned.owner_id = me) >= 20 then
    raise exception 'Too many shopping lists.' using hint = 'lists_full';
  end if;
  insert into public.shopping_lists (owner_id, title) values (me, cleaned) returning id into made;
  return jsonb_build_object('id', made, 'title', cleaned);
end;
$$;

-- Deletes one of the caller's lists other than the main one, with its items, people and invitations.
-- A list that is gone already, or isn't theirs, changes nothing.
create function public.delete_shopping_list(list uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  is_main boolean;
begin
  if me is null then
    raise exception 'Sign in to delete a shopping list.' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(list::text, 0));
  select owned.main into is_main from public.shopping_lists as owned where owned.id = list and owned.owner_id = me;
  if not found then
    return;
  end if;
  if is_main then
    raise exception 'The main list can''t be deleted.' using hint = 'main_list';
  end if;
  delete from public.shopping_lists as owned where owned.id = list and owned.owner_id = me;
end;
$$;

-- Names one of the caller's lists: {title}. The main list may lose its name; the others can't.
create function public.rename_shopping_list(list uuid, new_title text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned text := public.shopping_list_title(new_title);
  is_main boolean;
begin
  if me is null then
    raise exception 'Sign in to name a shopping list.' using errcode = '42501';
  end if;
  select owned.main into is_main from public.shopping_lists as owned where owned.id = list and owned.owner_id = me;
  if not found then
    raise exception 'Not the owner of this shopping list.' using errcode = '42501', hint = 'no_access';
  end if;
  if char_length(cleaned) > 80 then
    raise exception 'The name is too long.' using errcode = '22023', hint = 'title_long';
  end if;
  if cleaned is null and not is_main then
    raise exception 'A list needs a name.' using errcode = '22023', hint = 'title_empty';
  end if;
  update public.shopping_lists as owned set title = cleaned where owned.id = list;
  return jsonb_build_object('title', cleaned);
end;
$$;

-- For the owner: who is on one of their lists and the invitations still waiting, oldest first.
-- {members: [{id, name, role, since}], invitations: [{id, role, created_at, expires_at}]}
create function public.shopping_list_sharing(list uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in to share a shopping list.' using errcode = '42501';
  end if;
  perform public.require_shopping_list_owner(list, me);
  return jsonb_build_object(
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'id', member.user_id, 'name', profile.display_name, 'role', member.role, 'since', member.created_at)
        order by member.created_at, member.user_id)
      from public.shopping_list_members as member
      left join public.profiles as profile on profile.id = member.user_id
      where member.list_id = list), '[]'::jsonb),
    'invitations', coalesce((select jsonb_agg(jsonb_build_object(
        'id', invitation.id, 'role', invitation.role, 'created_at', invitation.created_at,
        'expires_at', invitation.expires_at) order by invitation.created_at, invitation.id)
      from public.shopping_list_invitations as invitation
      where invitation.list_id = list and invitation.accepted_at is null
        and invitation.cancelled_at is null and invitation.expires_at > now()), '[]'::jsonb)
  );
end;
$$;

-- The main list's people and invitations, as before.
create or replace function public.shopping_list_sharing()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  target uuid;
begin
  if me is null then
    raise exception 'Sign in to share a shopping list.' using errcode = '42501';
  end if;
  target := public.main_shopping_list(me);
  if target is null then
    return jsonb_build_object('members', '[]'::jsonb, 'invitations', '[]'::jsonb);
  end if;
  return public.shopping_list_sharing(target);
end;
$$;

-- A new invitation to one of the caller's lists: {id, code, role, expires_at}. The code is shown once,
-- in the link, and never stored. The limits are those of …_shared_shopping_lists.sql, per list.
create function public.create_shopping_invitation(list uuid, access text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  secret bytea;
  made public.shopping_list_invitations;
begin
  if me is null then
    raise exception 'Sign in to share a shopping list.' using errcode = '42501';
  end if;
  if access is null or access not in ('editor', 'viewer') then
    raise exception 'Invalid role.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(list::text, 0));
  perform public.require_shopping_list_owner(list, me);
  if (select count(*) from public.shopping_list_members as member where member.list_id = list) >= 20 then
    raise exception 'The list has as many people as it can.' using hint = 'members_full';
  end if;
  if (select count(*) from public.shopping_list_invitations as invitation
      where invitation.list_id = list and invitation.accepted_at is null
        and invitation.cancelled_at is null and invitation.expires_at > now()) >= 20 then
    raise exception 'Too many invitations are waiting.' using hint = 'invitations_full';
  end if;
  if (select count(*) from public.shopping_list_invitations as invitation
      where invitation.list_id = list and invitation.created_at > now() - interval '1 day') >= 50 then
    raise exception 'Too many invitations today.' using hint = 'invitations_daily';
  end if;
  -- gen_random_uuid() draws from the same strong random source as pgcrypto: 122 random bits, for a
  -- link that works once and for a week.
  secret := pg_catalog.uuid_send(gen_random_uuid());
  insert into public.shopping_list_invitations (list_id, role, secret_hash)
    values (list, access, pg_catalog.sha256(secret))
    returning * into made;
  return jsonb_build_object('id', made.id, 'role', made.role, 'expires_at', made.expires_at,
    'code', pg_catalog.translate(pg_catalog.rtrim(pg_catalog.encode(secret, 'base64'), '='), '+/', '-_'));
end;
$$;

-- An invitation to the main list, as before.
create or replace function public.create_shopping_invitation(access text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in to share a shopping list.' using errcode = '42501';
  end if;
  return public.create_shopping_invitation(public.own_shopping_list(me), access);
end;
$$;

-- The owner's controls for the people on one list. Each changes nothing when the list isn't theirs.
create function public.set_shopping_member_role(list uuid, member uuid, access text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if access is null or access not in ('editor', 'viewer') then
    raise exception 'Invalid role.' using errcode = '22023';
  end if;
  update public.shopping_list_members as joined set role = access
    from public.shopping_lists as owned
    where owned.id = list and owned.owner_id = auth.uid() and joined.list_id = owned.id and joined.user_id = member;
end;
$$;

create function public.remove_shopping_member(list uuid, member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shopping_list_members as joined
    using public.shopping_lists as owned
    where owned.id = list and owned.owner_id = auth.uid() and joined.list_id = owned.id and joined.user_id = member;
end;
$$;

-- Without a list, on the main list only, as before.
create or replace function public.set_shopping_member_role(member uuid, access text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.set_shopping_member_role(public.main_shopping_list(auth.uid()), member, access);
end;
$$;

create or replace function public.remove_shopping_member(member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.remove_shopping_member(public.main_shopping_list(auth.uid()), member);
end;
$$;

revoke execute on function public.main_shopping_list(uuid), public.shopping_list_title(text),
  public.require_shopping_list_owner(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.create_shopping_list(text), public.delete_shopping_list(uuid),
  public.rename_shopping_list(uuid, text), public.shopping_list_sharing(uuid),
  public.create_shopping_invitation(uuid, text), public.set_shopping_member_role(uuid, uuid, text),
  public.remove_shopping_member(uuid, uuid)
  from public, anon;
grant execute on function public.create_shopping_list(text), public.delete_shopping_list(uuid),
  public.rename_shopping_list(uuid, text), public.shopping_list_sharing(uuid),
  public.create_shopping_invitation(uuid, text), public.set_shopping_member_role(uuid, uuid, text),
  public.remove_shopping_member(uuid, uuid)
  to authenticated;
notify pgrst, 'reload schema';
