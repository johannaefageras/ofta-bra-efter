// The spice blends on kryddblandningar.html: archive recipes with a `krydda` block (lib/spice-blends.js).
// The helpers sort the blends, place an origin in its region, offer the filter's choices and find a
// blend's neighbours; the icons the page and the recipe pages use exist. Each test about the blends
// themselves lists every blend that fails it.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import yaml from "js-yaml";
import { recipeServings } from "../lib/recipe-amounts.js";
import {
  dishes,
  grounds,
  heatLevels,
  regions,
  sortSpiceBlends,
  spiceChoices,
  spiceNeighbours,
  spiceRegion,
} from "../lib/spice-blends.js";

const src = (path) => new URL(`../src/${path}`, import.meta.url);
const blends = readdirSync(src("recept/"))
  .filter((name) => name.endsWith(".md"))
  .map((name) => ({
    fileSlug: name.slice(0, -3),
    data: yaml.load(
      readFileSync(src(`recept/${name}`), "utf8").match(
        /^---\n([\s\S]*?)\n---/,
      )[1],
    ),
  }))
  .filter((item) => item.data.krydda);

// Each blend's problems, as "id: problem" lines; none passes.
const problems = (check) =>
  blends.flatMap(({ fileSlug, data }) =>
    check(data.krydda, data, fileSlug).map(
      (problem) => `${fileSlug}: ${problem}`,
    ),
  );

test("there are 30 blends, numbered 1–30 without gaps or repeats", () => {
  const numbers = blends
    .map((item) => item.data.krydda.nr)
    .sort((a, b) => a - b);
  assert.deepEqual(
    numbers,
    Array.from({ length: 30 }, (_, index) => index + 1),
  );
});

test("blends 5 and 10 are the archive's taco spice and za'atar, under their old ids", () => {
  const byNumber = Object.fromEntries(
    blends.map((item) => [item.data.krydda.nr, item.fileSlug]),
  );
  assert.equal(byNumber[5], "94-tacokrydda");
  assert.equal(byNumber[10], "374-zaatar");
});

test("every blend has Ger, Tid, Hetta and Ursprung in that order, and its krydda block agrees", () => {
  assert.deepEqual(
    problems((krydda, data) => [
      ...(JSON.stringify(Object.keys(data.facts ?? {})) ===
      '["Ger","Tid","Hetta","Ursprung"]'
        ? []
        : [`facts: ${Object.keys(data.facts ?? {})}`]),
      ...(krydda.hetta === data.facts?.Hetta ? [] : ["hetta ≠ facts.Hetta"]),
      ...(krydda.ursprung === data.facts?.Ursprung
        ? []
        : ["ursprung ≠ facts.Ursprung"]),
    ]),
    [],
  );
});

test("every blend has a short name, a known heat and region, and 2–5 distinct dishes it goes with", () => {
  assert.deepEqual(
    problems((krydda) => [
      ...(typeof krydda.namn === "string" && krydda.namn.trim()
        ? []
        : ["namn is empty"]),
      ...(heatLevels.includes(krydda.hetta) ? [] : [`hetta: ${krydda.hetta}`]),
      ...(spiceRegion(krydda.ursprung)
        ? []
        : [`ursprung: ${krydda.ursprung} is in no region`]),
      ...(Array.isArray(krydda.passar) &&
      krydda.passar.length >= 2 &&
      krydda.passar.length <= 5
        ? []
        : ["passar needs 2–5 dishes"]),
      ...(krydda.passar ?? [])
        .filter((key) => !Object.hasOwn(dishes, key))
        .map((key) => `passar: ${key}`),
      ...(new Set(krydda.passar ?? []).size === (krydda.passar ?? []).length
        ? []
        : ["passar repeats a dish"]),
    ]),
    [],
  );
});

test("every blend has its photo and its drawing, and every drawing belongs to a blend", () => {
  assert.deepEqual(
    problems((_, data, id) => {
      const photo = `assets/recipes/${id}.png`;
      return [
        ...(data.image === photo && data.cardImage === photo
          ? []
          : [`image and cardImage should be ${photo}`]),
        ...(existsSync(src(photo)) ? [] : [`no src/${photo}`]),
      ];
    }),
    [],
  );
  const drawings = readdirSync(src("assets/icons/spice-blends/")).filter(
    (name) => name.endsWith(".svg"),
  );
  const expected = blends.map(({ fileSlug }) => `${fileSlug}.svg`);
  assert.deepEqual(
    expected.filter((name) => !drawings.includes(name)),
    [],
    "missing",
  );
  assert.deepEqual(
    drawings.filter((name) => !expected.includes(name)),
    [],
    "not a blend",
  );
});

test("every blend's Ger has an amount to scale", () => {
  assert.deepEqual(
    problems((_, data) =>
      recipeServings(data.facts?.Ger)?.value > 0
        ? []
        : [`Ger: ${data.facts?.Ger}`],
    ),
    [],
  );
});

test("the blends come in number order, and only recipes with a krydda block count", () => {
  const recipe = (fileSlug, krydda) => ({
    fileSlug,
    data: krydda ? { krydda } : {},
  });
  const sorted = sortSpiceBlends([
    recipe("b", { nr: 2 }),
    recipe("plain"),
    recipe("a", { nr: 1 }),
  ]);
  assert.deepEqual(
    sorted.map((item) => item.fileSlug),
    ["a", "b"],
  );
});

test("the filter offers only what some blend has, in the page order", () => {
  const blend = (hetta, ursprung, passar) => ({
    data: { krydda: { hetta, ursprung, passar } },
  });
  const choices = spiceChoices([
    blend("Stark", "USA", ["dryck", "kött"]),
    blend("Ingen", "Japan", ["kött"]),
    blend("Stark", "Kanada", []),
  ]);
  assert.deepEqual(choices.heat, ["Ingen", "Stark"]);
  assert.deepEqual(choices.dishes, ["kött", "dryck"]);
  assert.deepEqual(choices.regions, ["Asien", "Amerika"]);
});

test("an origin belongs to its region, and no origin is in two", () => {
  assert.equal(spiceRegion("Levanten"), "Mellanöstern");
  assert.equal(spiceRegion("Moçambique"), "Afrika");
  assert.equal(spiceRegion("Atlantis"), undefined);
  const origins = Object.values(regions).flatMap((region) => region.origins);
  assert.deepEqual(
    origins.filter((origin, index) => origins.indexOf(origin) !== index),
    [],
  );
});

test("the neighbours of a blend are the blends numbered before and after it, and the ends have one each", () => {
  const items = ["a", "b", "c"].map((fileSlug) => ({ fileSlug }));
  const slugs = ({ previous, next }) => [previous?.fileSlug, next?.fileSlug];
  assert.deepEqual(slugs(spiceNeighbours(items, "b")), ["a", "c"]);
  assert.deepEqual(slugs(spiceNeighbours(items, "a")), [undefined, "b"]);
  assert.deepEqual(slugs(spiceNeighbours(items, "c")), ["b", undefined]);
  assert.deepEqual(spiceNeighbours(items, "not-a-blend"), {});
});

test("every blend has its own ground, unlike the blends numbered before and after it, and none its drawing's colour", () => {
  assert.deepEqual(grounds, ["lavendel", "salvia", "rosa"]);
  assert.deepEqual(
    problems((krydda) =>
      grounds.includes(krydda.bakgrund) ? [] : [`bakgrund: ${krydda.bakgrund}`],
    ),
    [],
  );
  // A filter shows the cards in number order, so blends next to each other there differ.
  const sorted = sortSpiceBlends(blends);
  assert.deepEqual(
    sorted
      .filter(
        (item, index) =>
          item.data.krydda.bakgrund === sorted[index + 1]?.data.krydda.bakgrund,
      )
      .map((item) => item.fileSlug),
    [],
  );
  for (const ground of grounds)
    assert.ok(
      blends.filter((item) => item.data.krydda.bakgrund === ground).length >=
        blends.length / 4,
      ground,
    );
  // From the drawings, by number: green herbs, nori or dill; lavender flowers, grapes or red onion; pink rosebuds.
  const clashes = {
    salvia: [4, 8, 10, 17, 18, 22, 28],
    lavendel: [8, 15, 20],
    rosa: [12, 18],
  };
  for (const [ground, numbers] of Object.entries(clashes))
    assert.deepEqual(
      blends
        .filter(
          (item) =>
            numbers.includes(item.data.krydda.nr) &&
            item.data.krydda.bakgrund === ground,
        )
        .map((item) => item.data.krydda.nr),
      [],
      `on ${ground}`,
    );
});

test("the icons the collection and its recipe pages use exist", () => {
  const icons = [
    ...Object.values(dishes).map((dish) => dish.icon),
    ...Object.values(regions).map((region) => region.icon),
    "ground-spice",
    "timer",
    "chili-pepper",
    "map-pin",
    "mortar-and-pestle",
  ];
  for (const icon of icons)
    assert.ok(existsSync(src(`assets/icons/${icon}.svg`)), icon);
});
