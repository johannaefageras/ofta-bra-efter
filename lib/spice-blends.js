// The spice blends on kryddblandningar.html (src/pages/kryddblandningar.njk). They are ordinary archive
// recipes in src/recept/ that also have a `krydda` block in their front matter:
//
//   krydda:
//     nr: 5                     the blend's number on kryddblandningar.html; the blends have their own numbering, 1, 2, 3 …
//     namn: "Tacokrydda"        a short name, where the recipe's title is longer (the links to the blends before and after)
//     bakgrund: lavendel        the colour behind its drawing on its card: one of `grounds`
//     hetta: "Mild"             how hot it is, one of `heatLevels`: the same as the recipe's `facts: Hetta`
//     ursprung: "USA"           where it comes from: the same as `facts: Ursprung`; the filter uses its region (`regions`)
//     passar: [kött, soppa]     what it goes with, 2–5 keys from `dishes` below
//
// A blend's facts are Ger, Tid, Hetta and Ursprung, in that order, instead of a recipe's usual four.
// Each blend also has a drawing in assets/icons/spice-blends/, named after its recipe
// (380-currypulver.svg), on its card on kryddblandningar.html and in the box about the collection on
// its recipe's page. In the archive its card has the photo, as every recipe's has.
//
// The build uses the helpers below as filters (eleventy.config.js), and test/spice-blends.test.js
// checks every blend against them.
import {dishes as herbDishes} from './orter.js';

// The heat levels in the order the filter shows them, mildest first, as the recipes write them.
export const heatLevels = ['Ingen', 'Mild', 'Medel', 'Stark'];

// What a blend goes with (`passar`), in the filter's order, each with its label and its icon from
// assets/icons/. The herbs' dishes (lib/orter.js) share their icons; gryta, ris and bröd are the blends' own.
const ownDishIcons = {gryta: 'cooking-pot', ris: 'rice-grains', bröd: 'pita-bread'};
export const dishes = Object.fromEntries(
  ['kött', 'kyckling', 'fisk', 'skaldjur', 'grönsaker', 'potatis', 'tomat', 'ägg', 'sallad', 'soppa', 'gryta', 'ris', 'bröd', 'sött', 'dryck']
    .map(key => [key, {label: key[0].toUpperCase() + key.slice(1), icon: herbDishes[key] ?? ownDishIcons[key]}])
);

// The regions in the origin menu, in its order, each with its icon and the origins (`ursprung`) that
// belong to it. A blend's card shows its own origin; the menu filters on the region. A new origin goes
// in one of them.
export const regions = {
  Asien: {icon: 'asia', origins: ['Indien', 'Sydindien', 'Kina', 'Japan']},
  Mellanöstern: {icon: 'globe', origins: ['Levanten', 'Mellanöstern']},
  Afrika: {icon: 'globe', origins: ['Marocko', 'Etiopien', 'Moçambique', 'Egypten']},
  Europa: {icon: 'europe', origins: ['Frankrike', 'Sverige', 'Europa']},
  Amerika: {icon: 'north-america', origins: ['USA', 'Kanada', 'Jamaica', 'Puerto Rico']}
};

// The grounds a blend's `bakgrund` can name (data-ground on its card, lists.css). Each blend has its
// own, so the shuffled cards mix the colours, and none is on a colour its drawing is full of (no green
// herbs on sage, no lavender flowers on lavender, no pink rosebuds on pink). Blends numbered next to
// each other differ, as a filter shows the cards in number order (test/spice-blends.test.js).
export const grounds = ['lavendel', 'salvia', 'rosa'];

// Every blend, by its number. `items` is collections.recipes; the blends are those with a `krydda` block.
export const sortSpiceBlends = items =>
  items.filter(item => item.data.krydda).sort((a, b) => a.data.krydda.nr - b.data.krydda.nr);

// The region an origin belongs to, or undefined for one that isn't in `regions`.
export const spiceRegion = ursprung => Object.keys(regions).find(region => regions[region].origins.includes(ursprung));

// The choices in the page's filter: only the values some blend has, in the orders above.
// `items` is collections.spiceBlends.
export function spiceChoices(items) {
  const blends = items.map(item => item.data.krydda);
  const usedDishes = new Set(blends.flatMap(blend => blend.passar ?? []));
  const usedRegions = new Set(blends.map(blend => spiceRegion(blend.ursprung)));
  return {
    heat: heatLevels.filter(level => blends.some(blend => blend.hetta === level)),
    dishes: Object.keys(dishes).filter(key => usedDishes.has(key)),
    regions: Object.keys(regions).filter(region => usedRegions.has(region))
  };
}

// The blends before and after the blend `id` by number, as {previous, next}, for the box on its recipe's
// page; the first has no previous and the last no next. `items` is collections.spiceBlends.
export function spiceNeighbours(items, id) {
  const index = items.findIndex(item => item.fileSlug === id);
  return index < 0 ? {} : {previous: items[index - 1], next: items[index + 1]};
}
