-- A name for a shopping list, set by its owner and shown to everyone on it in place of "Annas lista"
-- (README.md, "Supabase and AI features"). Null until the owner names it, and again if they clear it.
-- The functions from …_shared_shopping_lists.sql that describe a list now also give its name:
-- my_shopping_lists, sync_shared_shopping_list (so a new name reaches open pages within a sync) and
-- shopping_invitation.

alter table public.shopping_lists
  add column title text check (title is null or char_length(title) between 1 and 80);

-- Names the caller's own list: {title}. Runs of white space become one space; an empty name clears it.
create function public.rename_shopping_list(new_title text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(new_title, ''), '\s+', ' ', 'g')), '');
begin
  if me is null then
    raise exception 'Sign in to name a shopping list.' using errcode = '42501';
  end if;
  if char_length(cleaned) > 80 then
    raise exception 'The name is too long.' using errcode = '22023', hint = 'title_long';
  end if;
  update public.shopping_lists as named set title = cleaned where named.id = public.own_shopping_list(me);
  return jsonb_build_object('title', cleaned);
end;
$$;

create or replace function public.sync_shared_shopping_list(list uuid, changes jsonb default '[]'::jsonb)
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
  return jsonb_build_object('role', access,
    'title', (select named.title from public.shopping_lists as named where named.id = list),
    'items', public.apply_shopping_changes(list, me, case when access = 'viewer' then '[]'::jsonb else changes end));
end;
$$;

create or replace function public.my_shopping_lists()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'own', (select jsonb_build_object('id', list.id, 'title', list.title, 'members',
        (select count(*) from public.shopping_list_members as member where member.list_id = list.id))
      from public.shopping_lists as list where list.owner_id = (select auth.uid())),
    'shared', coalesce((select jsonb_agg(jsonb_build_object(
        'id', list.id, 'title', list.title, 'role', member.role, 'owner', profile.display_name)
        order by member.created_at, list.id)
      from public.shopping_list_members as member
      join public.shopping_lists as list on list.id = member.list_id
      left join public.profiles as profile on profile.id = list.owner_id
      where member.user_id = (select auth.uid())), '[]'::jsonb)
  );
$$;

create or replace function public.shopping_invitation(invitation uuid, secret text)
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
      list.owner_id, list.title, profile.display_name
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
    'title', offer.title, 'list', case when state in ('own', 'member') then offer.list_id end);
end;
$$;

revoke execute on function public.rename_shopping_list(text) from public, anon;
grant execute on function public.rename_shopping_list(text) to authenticated;
notify pgrst, 'reload schema';
