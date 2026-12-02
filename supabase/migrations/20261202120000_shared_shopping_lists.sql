-- Shared shopping lists (README.md, "Supabase and AI features"). Every account still has one list of
-- its own, the one sync_shopping_list has always kept. Its owner can now invite others to it with a
-- link, as an editor (adds, checks, edits and removes items, as the owner does) or as a viewer (only
-- reads). An invitation is for one person: the first signed-in account to accept it joins, and the
-- link stops working. Unused links stop working after 7 days. The owner changes roles and removes
-- people; anyone else can leave. Lists shared with someone open with sync_shared_shopping_list.
--
-- Items now belong to a list instead of an account, so an editor's additions stay on the owner's list
-- when the editor leaves or deletes their account, and the whole list goes when the owner deletes
-- theirs. The browser reaches none of the tables. Every read and write goes through the functions
-- below, which check the caller's role on the exact list each time: a removed person's next request
-- is refused, whatever their screen still shows.

create table public.shopping_lists (
  id uuid primary key default gen_random_uuid(),
  -- One list per account, made the first time something is saved to it or shared (own_shopping_list).
  owner_id uuid not null unique references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

-- Everyone on a list but its owner. The owner is shopping_lists.owner_id, never a row here.
create table public.shopping_list_members (
  list_id uuid not null references public.shopping_lists on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (list_id, user_id)
);
create index shopping_list_members_user on public.shopping_list_members (user_id);

-- The link carries a 32-byte secret; only its SHA-256 digest is kept, so the table alone opens nothing.
-- Pending: neither accepted nor cancelled, and not yet expired. clean_up() deletes the rest after 30 days.
create table public.shopping_list_invitations (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.shopping_lists on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  secret_hash bytea not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_by uuid references auth.users on delete set null,
  accepted_at timestamptz,
  cancelled_at timestamptz
);
create index shopping_list_invitations_list on public.shopping_list_invitations (list_id);

alter table public.shopping_lists enable row level security;
alter table public.shopping_list_members enable row level security;
alter table public.shopping_list_invitations enable row level security;
revoke all on public.shopping_lists, public.shopping_list_members, public.shopping_list_invitations
  from anon, authenticated;

-- Each account's existing items become its own list. The items keep their ids, order and tombstones.
insert into public.shopping_lists (owner_id)
  select distinct user_id from public.shopping_list_items;
alter table public.shopping_list_items
  add column list_id uuid references public.shopping_lists on delete cascade;
update public.shopping_list_items as item set list_id = list.id
  from public.shopping_lists as list where list.owner_id = item.user_id;
alter table public.shopping_list_items alter column list_id set not null;
-- Nobody reads the items directly any more: the owner's own read policy would hide a shared list.
drop policy "Own shopping list: read" on public.shopping_list_items;
revoke all on public.shopping_list_items from anon, authenticated;
alter table public.shopping_list_items drop constraint shopping_list_items_pkey;
alter table public.shopping_list_items drop column user_id;
alter table public.shopping_list_items add constraint shopping_list_items_pkey primary key (list_id, id);

-- The account's own list, made if it doesn't exist yet.
create function public.own_shopping_list(person uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
begin
  insert into public.shopping_lists (owner_id) values (person) on conflict (owner_id) do nothing;
  select list.id into target from public.shopping_lists as list where list.owner_id = person;
  return target;
end;
$$;

-- 'owner', 'editor', 'viewer', or null for someone with no access (or a list that no longer exists).
create function public.shopping_list_role(target uuid, person uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.shopping_lists as list where list.id = target and list.owner_id = person)
      then 'owner'
    else (select member.role from public.shopping_list_members as member
      where member.list_id = target and member.user_id = person)
  end;
$$;

-- The list's changes and its items afterwards, for callers that have already checked the right to
-- edit. The protocol is the one sync_shopping_list had (…_shopping_recipe_sources.sql): one operation
-- id per change, remembered per person, so a retry after a lost response changes nothing. A per-list
-- transaction lock serializes everyone's devices. Returns a JSON array, because PostgREST's row limit
-- would silently cut a large list down to 1000 items.
create function public.apply_shopping_changes(target uuid, actor uuid, changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  change jsonb;
  operation_id uuid;
  item_id text;
  action text;
begin
  if jsonb_typeof(changes) is distinct from 'array' or jsonb_array_length(changes) > 100 then
    raise exception 'Invalid shopping changes.' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target::text, 0));
  for change in select value from jsonb_array_elements(changes) loop
    operation_id := (change ->> 'op')::uuid;
    item_id := change ->> 'id';
    action := change ->> 'kind';
    if operation_id is null or item_id is null or char_length(item_id) not between 1 and 2000
      or action is null or action not in ('import', 'add', 'check', 'remove', 'edit') then
      raise exception 'Invalid shopping change.' using errcode = '22023';
    end if;
    if action in ('import', 'add') and (
      jsonb_typeof(change -> 'item' -> 'text') is distinct from 'string'
      or jsonb_typeof(change -> 'item' -> 'recipe') is distinct from 'string'
      or jsonb_typeof(change -> 'item' -> 'checked') is distinct from 'boolean'
      or char_length(change -> 'item' ->> 'text') > 4000
      or char_length(change -> 'item' ->> 'recipe') > 4000
    ) then
      raise exception 'Invalid shopping item.' using errcode = '22023';
    end if;
    if action in ('import', 'add') then
      if ((change -> 'item') ? 'customText' and (
          jsonb_typeof(change -> 'item' -> 'customText') is distinct from 'string'
          or char_length(change -> 'item' ->> 'customText') > 4000))
        or ((change -> 'item') ? 'note' and (
          jsonb_typeof(change -> 'item' -> 'note') is distinct from 'string'
          or char_length(change -> 'item' ->> 'note') > 500)) then
        raise exception 'Invalid shopping details.' using errcode = '22023';
      end if;
    end if;
    if action in ('import', 'add') and (change -> 'item') ? 'source' then
      if jsonb_typeof(change -> 'item' -> 'source') is distinct from 'string'
        or ((change -> 'item' ->> 'source') <> '' and (change -> 'item' ->> 'source') !~ '^(archive:[a-z0-9][a-z0-9-]{0,199}|generated:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$') then
        raise exception 'Invalid shopping recipe source.' using errcode = '22023';
      end if;
    end if;
    if action = 'edit' then
      if jsonb_typeof(change -> 'fields') is distinct from 'object' then
        raise exception 'Invalid shopping edit.' using errcode = '22023';
      end if;
      if exists (select 1 from jsonb_object_keys(change -> 'fields') as field(key)
          where key not in ('customText', 'note'))
        or ((change -> 'fields') ? 'customText' and (
          jsonb_typeof(change -> 'fields' -> 'customText') is distinct from 'string'
          or char_length(change -> 'fields' ->> 'customText') > 4000))
        or ((change -> 'fields') ? 'note' and (
          jsonb_typeof(change -> 'fields' -> 'note') is distinct from 'string'
          or char_length(change -> 'fields' ->> 'note') > 500)) then
        raise exception 'Invalid shopping edit.' using errcode = '22023';
      end if;
    end if;
    if action = 'check' and jsonb_typeof(change -> 'checked') is distinct from 'boolean' then
      raise exception 'Invalid shopping checkbox.' using errcode = '22023';
    end if;
    insert into public.shopping_list_operations (user_id, op) values (actor, operation_id)
      on conflict do nothing;
    if not found then continue; end if;
    if action = 'import' then
      insert into public.shopping_list_items (list_id, id, text, recipe, checked, custom_text, note, source)
        values (target, item_id, change -> 'item' ->> 'text', change -> 'item' ->> 'recipe', (change -> 'item' ->> 'checked')::boolean,
          coalesce(change -> 'item' ->> 'customText', ''), coalesce(change -> 'item' ->> 'note', ''), coalesce(change -> 'item' ->> 'source', ''))
        on conflict do nothing;
    elsif action = 'add' then
      insert into public.shopping_list_items as held (list_id, id, text, recipe, checked, custom_text, note, source)
        values (target, item_id, change -> 'item' ->> 'text', change -> 'item' ->> 'recipe', (change -> 'item' ->> 'checked')::boolean,
          coalesce(change -> 'item' ->> 'customText', ''), coalesce(change -> 'item' ->> 'note', ''), coalesce(change -> 'item' ->> 'source', ''))
        on conflict on constraint shopping_list_items_pkey do update
        set text = excluded.text, recipe = excluded.recipe, checked = excluded.checked, deleted = false,
          custom_text = excluded.custom_text, note = excluded.note, source = excluded.source,
          sort_order = case when held.deleted then excluded.sort_order else held.sort_order end,
          created_at = case when held.deleted then now() else held.created_at end;
    elsif action = 'edit' then
      update public.shopping_list_items as held set
        custom_text = case when (change -> 'fields') ? 'customText' then change -> 'fields' ->> 'customText' else held.custom_text end,
        note = case when (change -> 'fields') ? 'note' then change -> 'fields' ->> 'note' else held.note end
        where held.list_id = target and held.id = item_id and not held.deleted;
    elsif action = 'check' then
      update public.shopping_list_items as held set checked = (change ->> 'checked')::boolean
        where held.list_id = target and held.id = item_id and not held.deleted;
    else
      insert into public.shopping_list_items (list_id, id, deleted) values (target, item_id, true)
        on conflict on constraint shopping_list_items_pkey do update set deleted = true;
    end if;
  end loop;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', held.id, 'text', held.text, 'recipe', held.recipe, 'checked', held.checked,
      'customText', held.custom_text, 'note', held.note, 'source', held.source
    ) order by held.sort_order)
    from public.shopping_list_items as held
    where held.list_id = target and not held.deleted), '[]'::jsonb);
end;
$$;

-- The caller's own list, as before: the same arguments and answer, so pages opened before this
-- migration keep working. An account that has never saved anything gets no list from a plain read.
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
  select list.id into target from public.shopping_lists as list where list.owner_id = me;
  if target is null then
    if jsonb_typeof(changes) = 'array' and jsonb_array_length(changes) = 0 then
      return '[]'::jsonb;
    end if;
    target := public.own_shopping_list(me);
  end if;
  return public.apply_shopping_changes(target, me, changes);
end;
$$;

-- Any list the caller is on, by id: {role, items}. Someone without access gets 42501, which PostgREST
-- answers with 403; the browser then drops its copy (src/js/shopping-account.js). A viewer's changes
-- are dropped unread: they can only be ones queued offline before the owner took the right to edit away.
create function public.sync_shared_shopping_list(list uuid, changes jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  access text;
begin
  if me is null then
    raise exception 'Sign in to sync a shopping list.' using errcode = '42501';
  end if;
  access := public.shopping_list_role(list, me);
  if access is null then
    raise exception 'No access to this shopping list.' using errcode = '42501', hint = 'no_access';
  end if;
  return jsonb_build_object('role', access, 'items', public.apply_shopping_changes(
    list, me, case when access = 'viewer' then '[]'::jsonb else changes end));
end;
$$;

-- The caller's lists: {own: {id, members} or null, shared: [{id, role, owner}]}. `owner` is the owner's
-- display name, which may be null.
create function public.my_shopping_lists()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'own', (select jsonb_build_object('id', list.id, 'members',
        (select count(*) from public.shopping_list_members as member where member.list_id = list.id))
      from public.shopping_lists as list where list.owner_id = (select auth.uid())),
    'shared', coalesce((select jsonb_agg(jsonb_build_object(
        'id', list.id, 'role', member.role, 'owner', profile.display_name) order by member.created_at, list.id)
      from public.shopping_list_members as member
      join public.shopping_lists as list on list.id = member.list_id
      left join public.profiles as profile on profile.id = list.owner_id
      where member.user_id = (select auth.uid())), '[]'::jsonb)
  );
$$;

-- For the owner: who is on their list and the invitations still waiting, oldest first.
-- {members: [{id, name, role, since}], invitations: [{id, role, created_at, expires_at}]}
create function public.shopping_list_sharing()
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
  select list.id into target from public.shopping_lists as list where list.owner_id = me;
  return jsonb_build_object(
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'id', member.user_id, 'name', profile.display_name, 'role', member.role, 'since', member.created_at)
        order by member.created_at, member.user_id)
      from public.shopping_list_members as member
      left join public.profiles as profile on profile.id = member.user_id
      where member.list_id = target), '[]'::jsonb),
    'invitations', coalesce((select jsonb_agg(jsonb_build_object(
        'id', invitation.id, 'role', invitation.role, 'created_at', invitation.created_at,
        'expires_at', invitation.expires_at) order by invitation.created_at, invitation.id)
      from public.shopping_list_invitations as invitation
      where invitation.list_id = target and invitation.accepted_at is null
        and invitation.cancelled_at is null and invitation.expires_at > now()), '[]'::jsonb)
  );
end;
$$;

-- A new invitation to the caller's own list: {id, secret, role, expires_at}. The secret is shown once,
-- in the link (base64url, 43 characters), and never stored. At most 20 people on a list, 20
-- invitations waiting at a time and 50 made a day, so a stolen session can't fill the table.
-- Errors carry a hint the browser turns into Swedish (src/js/shopping-lists.js).
create function public.create_shopping_invitation(access text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  target uuid;
  secret bytea;
  made public.shopping_list_invitations;
begin
  if me is null then
    raise exception 'Sign in to share a shopping list.' using errcode = '42501';
  end if;
  if access is null or access not in ('editor', 'viewer') then
    raise exception 'Invalid role.' using errcode = '22023';
  end if;
  target := public.own_shopping_list(me);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target::text, 0));
  if (select count(*) from public.shopping_list_members as member where member.list_id = target) >= 20 then
    raise exception 'The list has as many people as it can.' using hint = 'members_full';
  end if;
  if (select count(*) from public.shopping_list_invitations as invitation
      where invitation.list_id = target and invitation.accepted_at is null
        and invitation.cancelled_at is null and invitation.expires_at > now()) >= 20 then
    raise exception 'Too many invitations are waiting.' using hint = 'invitations_full';
  end if;
  if (select count(*) from public.shopping_list_invitations as invitation
      where invitation.list_id = target and invitation.created_at > now() - interval '1 day') >= 50 then
    raise exception 'Too many invitations today.' using hint = 'invitations_daily';
  end if;
  -- gen_random_uuid() draws from the same strong random source as pgcrypto: 244 random bits here.
  secret := pg_catalog.uuid_send(gen_random_uuid()) || pg_catalog.uuid_send(gen_random_uuid());
  insert into public.shopping_list_invitations (list_id, role, secret_hash)
    values (target, access, pg_catalog.sha256(secret))
    returning * into made;
  return jsonb_build_object('id', made.id, 'role', made.role, 'expires_at', made.expires_at,
    'secret', pg_catalog.translate(pg_catalog.rtrim(pg_catalog.encode(secret, 'base64'), '='), '+/', '-_'));
end;
$$;

-- The digest of a link's secret, or null when it isn't one.
create function public.shopping_invitation_hash(secret text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select case when secret ~ '^[A-Za-z0-9_-]{43}$'
    then pg_catalog.sha256(pg_catalog.decode(pg_catalog.translate(secret, '-_', '+/') || '=', 'base64'))
  end;
$$;

-- What a link offers the signed-in caller, before they accept: {status, role, owner, list}.
--   pending     it can be accepted
--   own         it is to the caller's own list
--   member      the caller is already on the list (`list` says which)
--   used, cancelled, expired
--   invalid     no such invitation, or the wrong secret: the two look the same
create function public.shopping_invitation(invitation uuid, secret text)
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
      list.owner_id, profile.display_name
    into offer
    from public.shopping_list_invitations as sent
    join public.shopping_lists as list on list.id = sent.list_id
    left join public.profiles as profile on profile.id = list.owner_id
    where sent.id = invitation and sent.secret_hash = public.shopping_invitation_hash(secret);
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
    'list', case when state in ('own', 'member') then offer.list_id end);
end;
$$;

-- Joins the list: {list, role}. Accepting again, or opening another link to a list the caller is
-- already on, returns that list and leaves both the role and the other link as they are.
create function public.accept_shopping_invitation(invitation uuid, secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  offer record;
  existing text;
begin
  if me is null then
    raise exception 'Sign in to accept an invitation.' using errcode = '42501';
  end if;
  select sent.id, sent.list_id, sent.role, sent.accepted_at, sent.cancelled_at, sent.expires_at,
      list.owner_id
    into offer
    from public.shopping_list_invitations as sent
    join public.shopping_lists as list on list.id = sent.list_id
    where sent.id = invitation and sent.secret_hash = public.shopping_invitation_hash(secret)
    for update of sent;
  if not found then
    raise exception 'No such invitation.' using hint = 'invalid';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(offer.list_id::text, 0));
  existing := public.shopping_list_role(offer.list_id, me);
  if existing is not null then
    return jsonb_build_object('list', offer.list_id, 'role', existing);
  end if;
  if offer.accepted_at is not null then
    raise exception 'The invitation has been used.' using hint = 'used';
  end if;
  if offer.cancelled_at is not null then
    raise exception 'The invitation was cancelled.' using hint = 'cancelled';
  end if;
  if offer.expires_at <= now() then
    raise exception 'The invitation has expired.' using hint = 'expired';
  end if;
  if (select count(*) from public.shopping_list_members as member where member.list_id = offer.list_id) >= 20 then
    raise exception 'The list has as many people as it can.' using hint = 'members_full';
  end if;
  insert into public.shopping_list_members (list_id, user_id, role) values (offer.list_id, me, offer.role);
  update public.shopping_list_invitations set accepted_by = me, accepted_at = now() where id = offer.id;
  return jsonb_build_object('list', offer.list_id, 'role', offer.role);
end;
$$;

-- The owner's controls. Each changes only the caller's own list, and nothing when it isn't theirs.
create function public.cancel_shopping_invitation(invitation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.shopping_list_invitations as sent set cancelled_at = now()
    from public.shopping_lists as list
    where sent.id = invitation and list.id = sent.list_id and list.owner_id = auth.uid()
      and sent.accepted_at is null and sent.cancelled_at is null;
end;
$$;

create function public.set_shopping_member_role(member uuid, access text)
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
    from public.shopping_lists as list
    where list.id = joined.list_id and list.owner_id = auth.uid() and joined.user_id = member;
end;
$$;

create function public.remove_shopping_member(member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shopping_list_members as joined
    using public.shopping_lists as list
    where list.id = joined.list_id and list.owner_id = auth.uid() and joined.user_id = member;
end;
$$;

-- Leaves someone else's list. The items the caller added stay on it.
create function public.leave_shopping_list(list uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shopping_list_members as joined
    where joined.list_id = list and joined.user_id = auth.uid();
end;
$$;

-- clean_up() (…_retention.sql) also deletes invitations 30 days after they were accepted, cancelled
-- or ran out: the list's members are kept in shopping_list_members, not here.
create or replace function public.clean_up()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  lists int;
  recipes int;
  invitations int;
begin
  delete from shopping_copies
    where coalesce(last_opened_at, created_at) < now() - interval '12 months';
  get diagnostics lists = row_count;
  delete from generated_recipes g
    where g.created_at < now() - interval '30 days'
      and g.promoted_as is null
      and not exists (select 1 from saved_generated_recipes s where s.recipe_id = g.id)
      and not exists (select 1 from generated_recipe_save_queue q where q.recipe_id = g.id);
  get diagnostics recipes = row_count;
  delete from shopping_list_invitations
    where coalesce(accepted_at, cancelled_at, expires_at) < now() - interval '30 days';
  get diagnostics invitations = row_count;
  return jsonb_build_object('shopping_copies', lists, 'generated_recipes', recipes,
    'shopping_invitations', invitations);
end;
$$;

revoke execute on function public.own_shopping_list(uuid), public.shopping_list_role(uuid, uuid),
  public.apply_shopping_changes(uuid, uuid, jsonb), public.shopping_invitation_hash(text)
  from public, anon, authenticated;
revoke execute on function public.sync_shared_shopping_list(uuid, jsonb), public.my_shopping_lists(),
  public.shopping_list_sharing(), public.create_shopping_invitation(text),
  public.shopping_invitation(uuid, text), public.accept_shopping_invitation(uuid, text),
  public.cancel_shopping_invitation(uuid), public.set_shopping_member_role(uuid, text),
  public.remove_shopping_member(uuid), public.leave_shopping_list(uuid)
  from public, anon;
grant execute on function public.sync_shared_shopping_list(uuid, jsonb), public.my_shopping_lists(),
  public.shopping_list_sharing(), public.create_shopping_invitation(text),
  public.shopping_invitation(uuid, text), public.accept_shopping_invitation(uuid, text),
  public.cancel_shopping_invitation(uuid), public.set_shopping_member_role(uuid, text),
  public.remove_shopping_member(uuid), public.leave_shopping_list(uuid)
  to authenticated;
notify pgrst, 'reload schema';
