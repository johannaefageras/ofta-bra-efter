// The herbs in src/orter/: one Markdown file each, src/orter/<slug>.md becomes orter/<slug>.html, and
// orter.html lists them all (src/pages/orter.njk). src/orter/_mall.md explains the fields, and
// docs/orter/skrivprompt.md how the text is written. The build uses the helpers below as filters
// (eleventy.config.js), and test/orter.test.js checks every file against the lists.
//
// Built like the pasta sorts (lib/pasta.js). The values are Swedish, as they are written in the files
// and in the filter's addresses (orter.html?smak=anis); the labels are how the pages write them.

// `typ`: whether the leaves take long heat. A soft herb goes in at the end or is eaten raw, a hard one
// can cook from the start. `when` is what a herb's card and page say about it.
export const types = {
  mjuk: { label: "mjuk", when: "i på slutet", icon: "herb-type-soft" },
  hård: { label: "hård", when: "i från början", icon: "herb-type-hard" },
};

// `smak`, 1–2 per herb, in the filter's order, each with its icon from assets/icons/. The pages show
// the first one; the filter finds a herb by either.
export const tastes = {
  frisk: "herb-taste-fresh",
  anis: "herb-taste-anise",
  citrus: "herb-taste-citrus",
  mynta: "herb-taste-mint",
  lök: "herb-taste-onion",
  selleri: "herb-taste-celery",
  kryddig: "herb-taste-spicy",
  kåda: "herb-taste-resin",
  syrlig: "herb-taste-tart",
};

// `hitta`: where you get it.
export const finds = {
  butik: { label: "i matbutiken", icon: "herb-found-grocery-store" },
  specialbutik: { label: "i specialbutik", icon: "herb-found-specialist-store" },
  odla: { label: "odla själv", icon: "herb-found-grow-home" },
  vilt: { label: "plocka vild", icon: "herb-found-pick-wild" },
  grönsaker: { label: "med grönsaker", icon: "herb-found-vegetables" },
};

// `frysa`: the best way to keep it for long, with the line "Håll den fräsch" ends with.
export const keeps = {
  hackad: {
    label: "frys hackad",
    icon: "herb-save-frozen-chopped",
    how: "Hacka och frys i burk eller påse, och ta direkt ur frysen.",
  },
  "i olja": {
    label: "frys i olja",
    icon: "herb-save-frozen-in-oil",
    how: "Hacka och frys i olja eller smält smör i isbitsform, annars svartnar bladen.",
  },
  hel: {
    label: "frys hel",
    icon: "herb-save-frozen-whole",
    how: "Frys hela blad, kvistar eller bitar av stjälken.",
  },
  torka: { label: "torka", icon: "herb-save-dried", how: "Torka hellre än att frysa." },
};

// `passar`, 2–5 per herb, in the filter's order, each with its icon from assets/icons/.
export const dishes = {
  fisk: "fish",
  skaldjur: "shrimp",
  kött: "steak-1",
  kyckling: "chicken-fillets",
  ägg: "egg",
  potatis: "potato",
  tomat: "tomatoes",
  grönsaker: "vegetables",
  sallad: "salad",
  soppa: "soup-bowl",
  sött: "strawberry-shortcake",
  dryck: "lemonade",
};

// Every herb, A–Ö by name. `items` is the herb files from the collection API.
export const sortHerbs = (items) =>
  [...items].sort((a, b) => a.data.namn.localeCompare(b.data.namn, "sv"));

// The choices in the index page's filter: only the values some herb has, in the orders above.
// `items` is collections.herbs.
export function herbChoices(items) {
  const data = items.map((item) => item.data);
  const used = new Set([
    ...data.map((d) => d.typ),
    ...data.flatMap((d) => d.smak),
    ...data.map((d) => d.hitta),
    ...data.flatMap((d) => d.passar),
  ]);
  const keep = (list) => Object.keys(list).filter((value) => used.has(value));
  return {
    types: keep(types),
    tastes: keep(tastes),
    finds: keep(finds),
    dishes: keep(dishes),
  };
}

// The herbs a page names in `bytMot`, in the order given. A slug without a page is left out here and
// reported by test/orter.test.js.
export const herbsBySlug = (items, slugs = []) =>
  slugs
    .map((slug) => items.find((item) => item.fileSlug === slug))
    .filter(Boolean);

// The ground behind a herb's cover on its own page: its card's on orter.html before the cards are
// shuffled. The drawings are green, so the cards take pink, lavender and butter in turn (kitchen.css),
// and A–Ö no purple herb (lavendel, gräslök, thaibasilika) lands on lavender and no yellow one
// (krondill) on butter. In the dialog orter.js gives the cover its card's ground where it is now.
export const grounds = ["pink", "lavender", "butter"];
export function herbGround(items, slug) {
  const index = items.findIndex((item) => item.fileSlug === slug);
  return grounds[Math.max(index, 0) % grounds.length];
}

// The herbs before and after this one, A–Ö as `items` is, for the links under its page.
export function herbNeighbours(items, slug) {
  const index = items.findIndex((item) => item.fileSlug === slug);
  if (index < 0) return {};
  return { previous: items[index - 1], next: items[index + 1] };
}

// The other way: the herbs whose page links to a recipe, under `recept` or `odla`, A–Ö. For the box on
// the recipe's own page (layouts/recipe.njk).
export const herbsUsing = (items, id) =>
  items.filter(
    (item) => (item.data.recept ?? []).includes(id) || item.data.odla === id,
  );

// The recipes several herbs share, an örtsalt, a vinägrett or a sirap, for the list under the herbs on
// orter.html: those that at least `min` herbs name under `recept`, the most shared first, then by id.
// `herbs` is collections.herbs and `recipes` collections.recipes.
export function sharedHerbRecipes(herbs, recipes, min = 2) {
  const counts = new Map();
  for (const herb of herbs)
    for (const id of herb.data.recept ?? [])
      counts.set(id, (counts.get(id) ?? 0) + 1);
  return recipes
    .filter((recipe) => (counts.get(recipe.fileSlug) ?? 0) >= min)
    .sort(
      (a, b) =>
        counts.get(b.fileSlug) - counts.get(a.fileSlug) ||
        parseInt(a.fileSlug, 10) - parseInt(b.fileSlug, 10),
    );
}

// Where a herb is found, as its page writes it: "I matbutiken", with the season when it has one,
// "Plocka vild, april–maj".
export const herbFind = ({ hitta, sasong }) => {
  const label = finds[hitta]?.label ?? hitta;
  const text = label.charAt(0).toUpperCase() + label.slice(1);
  return sasong ? `${text}, ${sasong}` : text;
};
