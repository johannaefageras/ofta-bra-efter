-- How long the backend keeps what visitors leave without an account (README.md, "Supabase and AI
-- features"; the privacy page, src/pages/integritet.njk, says the same):
--   shared shopping lists   until no one has opened the link for 12 months
--   generated recipes       30 days, unless someone has saved one (or is about to: the save queue) or
--                           it has been added to the archive (promoted_as). Its photo goes with it.
-- Change a period here and on the privacy page together.
--
-- Every night pg_cron runs public.clean_up() for the tables, then asks the Edge Function clean-up to
-- remove the photos no recipe uses any more. Stored files can only be removed through the Storage API,
-- which is why that part is a function. Where pg_cron isn't available (the stand-in in
-- tools/standin/check-rls.mjs) nothing is scheduled.

-- When a shared list was last opened, at most once a day (open_shopping_copy).
alter table public.shopping_copies add column last_opened_at timestamptz;

-- A shared list's snapshot, or null, noting that it was opened. For the shopping-copy function.
create function public.open_shopping_copy(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  update shopping_copies set last_opened_at = now()
    where code = p_code and (last_opened_at is null or last_opened_at < now() - interval '1 day')
    returning snapshot into result;
  if result is null then
    select snapshot into result from shopping_copies where code = p_code;
  end if;
  return result;
end;
$$;

-- Deletes the shared lists and generated recipes whose time is up, and says how many.
create function public.clean_up()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  lists int;
  recipes int;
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
  return jsonb_build_object('shopping_copies', lists, 'generated_recipes', recipes);
end;
$$;

-- Up to p_limit photos in the recipe-images bucket that no generated recipe points at: those of the
-- recipes clean_up() deleted, and any a failed upload or an earlier failed run left behind. A day's
-- grace, as recipe-image uploads a photo before it records it.
create function public.orphaned_recipe_images(p_limit int default 100)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(name), '{}') from (
    select o.name
    from storage.objects o
    where o.bucket_id = 'recipe-images'
      and o.created_at < now() - interval '1 day'
      and not exists (select 1 from generated_recipes g where g.image_path = o.name)
    order by o.created_at
    limit p_limit
  ) orphans;
$$;

-- Asks the clean-up function to remove those photos. It needs two secrets in the Vault: project_url
-- (https://<reference>.supabase.co) and cleanup_secret, the same value as the function's
-- CLEANUP_SECRET (README.md, "Set up the backend"). Without them it does nothing but say so.
create function public.request_photo_clean_up()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  project_url text;
  secret text;
begin
  select decrypted_secret into project_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cleanup_secret';
  if project_url is null or secret is null then
    raise warning 'Photo clean-up skipped: set project_url and cleanup_secret in the Vault.';
    return;
  end if;
  perform net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/clean-up',
    headers := jsonb_build_object('Authorization', 'Bearer ' || secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;

revoke execute on function public.open_shopping_copy(text) from public, anon, authenticated;
revoke execute on function public.clean_up() from public, anon, authenticated;
revoke execute on function public.orphaned_recipe_images(int) from public, anon, authenticated;
revoke execute on function public.request_photo_clean_up() from public, anon, authenticated;

-- Every night, Swedish small hours (pg_cron runs in UTC).
do $$
begin
  if not exists (select from pg_available_extensions where name = 'pg_cron')
    or not exists (select from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron or pg_net is not available here, so the clean-up is not scheduled.';
    return;
  end if;
  create extension if not exists pg_cron;
  create extension if not exists pg_net with schema extensions;
  perform cron.schedule('clean-up', '17 2 * * *', 'select public.clean_up()');
  perform cron.schedule('clean-up-photos', '27 2 * * *', 'select public.request_photo_clean_up()');
end;
$$;
