// Grocery names to the site's ingredient keys, for the functions that get names rather than keys: the
// fridge photo (detection.ts) and Restreportern's notes (interview.ts). The browser matches typed names
// against the same list (data/foods.js); this is the server's copy of that lookup, exact names and
// aliases only.
import {data} from './data.ts';

// A name as it's compared: one form of each letter, single spaces, lower case the Swedish way.
export function foldName(name: string): string {
  return name.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('sv-SE');
}

const foods: Record<string, {name: string; aliases: readonly string[]}> = data.foods;
const byName = new Map(Object.entries(foods)
  .flatMap(([key, food]) => [food.name, ...food.aliases].map(name => [foldName(name), key] as const)));

// The key of the food with this name or alias, or null when the site doesn't know it.
export function foodKeyFor(name: string): string | null {
  return byName.get(foldName(name)) ?? null;
}
