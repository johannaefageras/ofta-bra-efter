-- Shorter invitation links (README.md, "Supabase and AI features"): one 22-character code instead of the
-- invitation's id and a 43-character secret, so a link reads oftabraefter.se/inbjudan/#k3FzQp… like a
-- shared copy's. The code is 16 random bytes and finds the invitation by itself. As before, only its
-- SHA-256 digest is kept. Links in the old form stop working; the published site never made any.

-- Finds an invitation by its digest. Unique, so two invitations can never share a code.
create unique index shopping_list_invitations_secret on public.shopping_list_invitations (secret_hash);

-- The digest of a code from a link, or null when it isn't one.
create or replace function public.shopping_invitation_hash(secret text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select case when secret ~ '^[A-Za-z0-9_-]{22}$'
    then pg_catalog.sha256(pg_catalog.decode(pg_catalog.translate(secret, '-_', '+/') || '==', 'base64'))
  end;
$$;

-- A new invitation to the caller's own list: {id, code, role, expires_at}. The code is shown once, in
-- the link, and never stored. The limits are those of …_shared_shopping_lists.sql.
create or replace function public.create_shopping_invitation(access text)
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
  -- gen_random_uuid() draws from the same strong random source as pgcrypto: 122 random bits, for a
  -- link that works once and for a week.
  secret := pg_catalog.uuid_send(gen_random_uuid());
  insert into public.shopping_list_invitations (list_id, role, secret_hash)
    values (target, access, pg_catalog.sha256(secret))
    returning * into made;
  return jsonb_build_object('id', made.id, 'role', made.role, 'expires_at', made.expires_at,
    'code', pg_catalog.translate(pg_catalog.rtrim(pg_catalog.encode(secret, 'base64'), '='), '+/', '-_'));
end;
$$;

-- The two functions a link reaches take its code alone now.
drop function public.shopping_invitation(uuid, text);
drop function public.accept_shopping_invitation(uuid, text);

-- What a link offers the signed-in caller, before they accept: {status, role, owner, title, list}.
-- The statuses are those of …_shared_shopping_lists.sql; an unknown code says invalid.
create function public.shopping_invitation(code text)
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
    'title', offer.title, 'list', case when state in ('own', 'member') then offer.list_id end);
end;
$$;

-- Joins the list: {list, role}, as in …_shared_shopping_lists.sql.
create function public.accept_shopping_invitation(code text)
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
    where sent.secret_hash = public.shopping_invitation_hash(code)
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

revoke execute on function public.shopping_invitation(text), public.accept_shopping_invitation(text)
  from public, anon;
grant execute on function public.shopping_invitation(text), public.accept_shopping_invitation(text)
  to authenticated;
notify pgrst, 'reload schema';
