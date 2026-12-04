// Writes, checks and stores a new dinner recipe: what generate-recipe does for the fridge list on the
// home page, and what the interview function does with Restreportern's notes. The callers count the
// day's tries and turn the errors below into answers for the visitor.
import {askClaude, ClaudeUnavailable, efforts, models} from './claude.ts';
import {db} from './db.ts';
import {cleanPreferences, preferencesPrompt} from './preferences.ts';
import {
  DraftError, draftSchema, type PantryItem, recipeDoc, type RecipeDoc, type RecipeDraft, recipePrompt, recipeSystem
} from './recipe.ts';

// The caller's preferences as lines for Claude, or '' when they have none or can't be read: a recipe
// without them is better than no recipe.
export async function preferencesFor(userId: string): Promise<string> {
  const {data, error} = await db.from('profiles').select('diets, avoid, servings, max_cooking_minutes, birth_year').eq('id', userId).maybeSingle();
  if (error) console.warn('Could not read the preferences:', error.message);
  return preferencesPrompt(cleanPreferences(data));
}

export interface WriteRequest {
  items: PantryItem[];
  preferences: string;
  // What Restreportern wrote down, or nothing for the button's recipes.
  wishes?: string;
  // The account whose recipe book the recipe goes into, or null.
  saveFor: string | null;
}

export interface Written {
  id: string;
  saved: boolean;
  saveFor: string | null;
  recipe: RecipeDoc;
}

// Throws ClaudeUnavailable only when the first try got no answer: nothing was made or paid for, so the
// caller may give the visitor's try back. By the second try the first answer has been paid for, and the
// same trouble is a plain Error. UnsuitableError (recipe.ts) means nothing on the list fits the
// preferences; that answer has been paid for too.
export async function writeRecipe({items, preferences, wishes = '', saveFor}: WriteRequest): Promise<Written> {
  // Structured outputs keep the answer to the schema, so a second try is for the rare recipe that
  // still misses a title or steps.
  let recipe: RecipeDoc | null = null;
  for (let attempt = 1; !recipe; attempt++) {
    const draft = await askClaude<RecipeDraft>({
      label: 'recipe',
      model: models.recipe(),
      effort: efforts.recipe(),
      system: recipeSystem,
      content: [{type: 'text', text: recipePrompt(items, preferences, wishes)}],
      schema: draftSchema
    }).catch(error => {
      throw attempt > 1 && error instanceof ClaudeUnavailable ? new Error(error.message) : error;
    });
    try {
      // Only preferences can make a fridge list unsuitable. Without them the flag is a slip.
      if (!preferences) draft.unsuitable = false;
      recipe = recipeDoc(draft);
    } catch (error) {
      if (!(error instanceof DraftError) || attempt === 2) throw error;
      console.warn(`Retrying: ${error.message}`);
    }
  }

  // Recipe and initial-save intent are committed together. A failed attachment can be retried
  // from the durable server queue even if the response is lost or the browser closes.
  const {data, error} = await db.rpc('store_generated_recipe', {
    recipe_data: recipe, pantry_names: items.map(item => item.name), save_for: saveFor,
  });
  if (error) throw error;
  return {...data, recipe};
}
