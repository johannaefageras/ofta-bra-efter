-- Nut free, shellfish free and soy free join the profile diets, so a profile can choose every diet
-- the archive filters by (dietTags in src/js/recipes.js). Existing choices and policies stay.
alter table public.profiles
  drop constraint profiles_diets_check,
  add constraint profiles_diets_check check (
    diets <@ array[
      'Lactose free', 'Egg free', 'Gluten free', 'Dairy free', 'Nut free', 'Shellfish free', 'Soy free',
      'Vegan', 'Vegetarian'
    ]
    and cardinality(diets) <= 9
  );
