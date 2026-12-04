-- Restreportern's interviews (intervju.html, the interview Edge Function): the conversation so far,
-- what Restreportern has noted, and the recipe it ended in. Only the function reads and writes them,
-- with the secret key; the page sees an interview through the function's answers.
create table public.recipe_interviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- The last answer, or the recipe. clean_up() deletes an interview 30 days after it.
  updated_at timestamptz not null default now(),
  -- open: the visitor can answer. writing: the recipe is being written. done: there's a recipe, or a
  -- newer interview took over.
  status text not null default 'open' check (status in ('open', 'writing', 'done')),
  -- [{from: 'visitor' | 'writer', text, short?, suggestions?}], oldest first.
  messages jsonb not null default '[]',
  visitor_turns int not null default 0,
  -- {pantry: [names], wishes: text}, rewritten whole on every turn.
  brief jsonb not null default '{"pantry": [], "wishes": ""}',
  recipe_id uuid references public.generated_recipes (id) on delete set null,
  -- Recipes Claude wrote for this interview that couldn't be used (unsuitable for the profile, for
  -- instance). The first try came with the start; after one of these, each try takes another of the
  -- day's recipes, so a recipe that keeps failing can't be asked for without end.
  failed_recipes int not null default 0,
  -- Set while a request is working on the interview (claim_interview), so a double tap or a second tab
  -- can't send the same turn twice.
  busy_until timestamptz
);

create index recipe_interviews_user_updated on public.recipe_interviews (user_id, updated_at desc);

alter table public.recipe_interviews enable row level security;
revoke all on table public.recipe_interviews from anon, authenticated;

-- Claims an interview for one request and returns it, or returns null when it isn't the user's, is
-- done, or another request is working on it. p_finish claims it for writing the recipe. A claim lasts
-- two minutes; the function releases it sooner (busy_until = null), and one that was abandoned can be
-- claimed again after that, back to open unless it's claimed for writing.
create function public.claim_interview(p_id uuid, p_user uuid, p_finish boolean)
returns jsonb
language sql
security definer
set search_path = public
as $$
  update recipe_interviews
  set busy_until = now() + interval '2 minutes',
      status = case when p_finish then 'writing' else 'open' end
  where id = p_id
    and user_id = p_user
    and (
      (status = 'open' and (busy_until is null or busy_until < now()))
      or (status = 'writing' and busy_until < now())
    )
  returning to_jsonb(recipe_interviews.*);
$$;

revoke execute on function public.claim_interview(uuid, uuid, boolean) from public, anon, authenticated;

-- clean_up() (…_retention.sql) also deletes an interview 30 days after it was last used. Unchanged
-- otherwise from …_shared_shopping_lists.sql.
create or replace function public.clean_up()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  lists int;
  recipes int;
  interviews int;
  invitations int;
begin
  delete from shopping_copies
    where coalesce(last_opened_at, created_at) < now() - interval '12 months';
  get diagnostics lists = row_count;
  -- Before the recipes: a deleted interview no longer holds on to anything, but it's tidier first.
  delete from recipe_interviews
    where updated_at < now() - interval '30 days';
  get diagnostics interviews = row_count;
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
    'recipe_interviews', interviews, 'shopping_invitations', invitations);
end;
$$;
