// POST {items: [{name, key}]} → {id, recipe, saved}
//
// Claude writes a new dinner recipe from the visitor's fridge list (`key` is the ingredient key the
// home page matched the name to, or null). The recipe is stored, and the visitor goes on to
// nytt-recept.html?id=…, which asks recipe-image for its photo. The writing itself is
// _shared/write-recipe.ts, which Restreportern's interviews use too.
//
// Signing in is optional. For a signed-in visitor (an access token in the Authorization header) Claude
// follows the preferences in their profile, and the recipe goes into their recipe book: `saved` says
// whether it did. Anyone else gets the recipe as before, with `saved` false.
import {userFor} from '../_shared/auth.ts';
import {checkCap, unanswered} from '../_shared/limits.ts';
import {readJson, serve, VisitorError} from '../_shared/http.ts';
import {cleanName, isFoodKey, type PantryItem, UnsuitableError} from '../_shared/recipe.ts';
import {preferencesFor, writeRecipe} from '../_shared/write-recipe.ts';

serve(['POST'], async req => {
  const body = await readJson(req);
  const items: PantryItem[] = (Array.isArray(body.items) ? body.items : [])
    .slice(0, 60)
    .map(item => {
      const name = cleanName(item?.name);
      return name ? {name, key: isFoodKey(item?.key) ? item.key : null} : null;
    })
    .filter((item): item is PantryItem => item != null);
  if (!items.some(item => item.key)) {
    throw new VisitorError(400, 'Lägg till minst en råvara som känns igen, så har receptet något att utgå från.');
  }
  // The cap first: once the day's recipes are used up, the sign-in and the profile aren't looked up.
  await checkCap(req, 'recipe');
  const user = await userFor(req);
  const preferences = user ? await preferencesFor(user.id) : '';

  try {
    // No answer on the first try costs nothing, so the visitor gets the try back (unanswered).
    return await writeRecipe({items, preferences, saveFor: user?.id ?? null});
  } catch (error) {
    // Nothing on the list fits the preferences. The request has still used one of today's recipes.
    if (error instanceof UnsuitableError) {
      throw new VisitorError(422, 'Det som finns i kyllistan passar inte dina preferenser. Lägg till fler råvaror, eller ändra preferenserna på din profil.');
    }
    return await unanswered(req, 'recipe', error);
  }
});
