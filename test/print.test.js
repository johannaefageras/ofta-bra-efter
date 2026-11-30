// On paper (css/print.css): every page links the print sheet, and a printed page is light whatever
// theme the visitor chose, because dark.css applies to screens only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const base = read("_includes/layouts/base.njk");

test("every page links the print sheet for paper, after its other stylesheets", () => {
  const sheets = [...base.matchAll(/<link rel="stylesheet" href="\{\{ base \}\}css\/([^"]+)"([^>]*)>/g)];
  const last = sheets.at(-1);
  assert.equal(last[1], "print.css");
  assert.match(last[2], /media="print"/);
  assert.equal(sheets.filter(([, , attributes]) => /media="print"/.test(attributes)).length, 1);
});

test("dark.css never applies on paper, whatever the visitor chose", () => {
  const link = base.match(/<link[^>]*id="dark-theme"[^>]*>/)[0];
  const script = base.match(/<script>\s*function applyTheme[\s\S]*?<\/script>/)[0].replace(/<\/?script>/g, "");
  const elements = { "dark-theme": { media: link.match(/media="([^"]+)"/)[1] }, "dark-theme-color": { media: "" } };
  const context = vm.createContext({ document: { getElementById: (id) => elements[id] }, localStorage: { getItem: () => null } });
  vm.runInContext(script, context);
  // A query that leaves out print: screens only, or nothing at all.
  const screenOnly = (media) => media === "not all" || /^screen\b/.test(media);
  assert.ok(screenOnly(elements["dark-theme"].media), `the link starts as ${elements["dark-theme"].media}`);
  for (const choice of [null, "dark", "light"]) {
    context.applyTheme(choice);
    assert.ok(screenOnly(elements["dark-theme"].media), `${choice}: ${elements["dark-theme"].media}`);
  }
  // The browser bar follows the choice as before.
  context.applyTheme("dark");
  assert.equal(elements["dark-theme-color"].media, "all");
});

test("a recipe prints its address under its title", () => {
  assert.match(read("_includes/layouts/recipe.njk"), /<h1 id="recipe-title" data-print-url="\{\{ recipe\.url \| replace\('https:\/\/', ''\) \}\}" class="recipe-heading">/);
  assert.match(read("css/print.css"), /\.recipe-heading\[data-print-url\]::after \{\s*content: attr\(data-print-url\);/);
});
