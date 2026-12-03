-- Gender and age on the profile (profil.html), so the site's owner can see who uses the site. Both are
-- optional. The form asks for an age and stores the birth year (this year minus the age typed), so the
-- age stays right as the years go by. generate-recipe reads it as an age and lets it change a recipe in
-- two cases (supabase/functions/_shared/preferences.ts). Gender is only counted here and never reaches
-- Claude.
--
-- The counts are views in schema stats, which the Data API doesn't expose and visitors can't use. They
-- are read in the Supabase dashboard: the Table Editor (schema stats) or the SQL editor.

alter table public.profiles
  -- 'woman' (Kvinna), 'man' (Man), 'other' (Annat) or 'undisclosed' (Vill ej uppge). Null when the
  -- visitor hasn't answered.
  add column gender text check (gender in ('woman', 'man', 'other', 'undisclosed')),
  -- The form takes ages 13 to 110. This only keeps out what can't be a birth year: a check shouldn't
  -- depend on today's date.
  add column birth_year int check (birth_year between 1900 and 2100);

grant update (gender, birth_year) on table public.profiles to authenticated;

create schema stats;
revoke all on schema stats from public, anon, authenticated;

-- The form's label for a gender, and "Ej angivet" for no answer.
create function stats.gender_label(gender text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case gender
    when 'woman' then 'Kvinna'
    when 'man' then 'Man'
    when 'other' then 'Annat'
    when 'undisclosed' then 'Vill ej uppge'
    else 'Ej angivet'
  end
$$;

-- The age group of a birth year, by this year's age.
create function stats.age_group(birth_year int)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when birth_year is null then 'Ej angivet'
    when age < 20 then 'Under 20'
    when age < 30 then '20–29'
    when age < 40 then '30–39'
    when age < 50 then '40–49'
    when age < 65 then '50–64'
    else '65+'
  end
  from (select extract(year from current_date)::int - birth_year as age) as this_year
$$;

-- Genders in the form's order and age groups youngest first, with "Ej angivet" last in both.
create view stats.users_by_gender with (security_invoker = true) as
  select stats.gender_label(profiles.gender) as gender, count(*) as users
  from public.profiles
  group by profiles.gender
  order by array_position(array['woman', 'man', 'other', 'undisclosed'], profiles.gender) nulls last;

create view stats.users_by_age with (security_invoker = true) as
  select stats.age_group(profiles.birth_year) as age_group, count(*) as users
  from public.profiles
  group by 1
  order by min(extract(year from current_date)::int - profiles.birth_year) nulls last;

create view stats.users_by_gender_and_age with (security_invoker = true) as
  select stats.gender_label(profiles.gender) as gender, stats.age_group(profiles.birth_year) as age_group,
    count(*) as users
  from public.profiles
  group by profiles.gender, 2
  order by array_position(array['woman', 'man', 'other', 'undisclosed'], profiles.gender) nulls last,
    min(extract(year from current_date)::int - profiles.birth_year) nulls last;

revoke all on all tables in schema stats from public, anon, authenticated;
revoke all on all functions in schema stats from public, anon, authenticated;
