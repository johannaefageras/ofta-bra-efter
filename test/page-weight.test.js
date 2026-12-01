// What a page loads: the scripts and stylesheets a built page asks for stay small, and the split files
// (data/recipe-details.js, and css/home.css, lists.css, account.css and guides.css after kitchen.css)
// reach every page that needs them. Builds the site once, as `npm run build` does, minified.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import vm from "node:vm";
import test from "node:test";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "restfest-weight-"));
execFileSync(join(root, "node_modules/.bin/eleventy"), [`--output=${out}`, "--quiet"], { cwd: root, stdio: "pipe" });
test.after(() => rmSync(out, { recursive: true, force: true }));

const pages = (function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith(".html") ? [join(dir, entry.name)] : [],
  );
})(out).map((file) => ({ path: relative(out, file), file, html: readFileSync(file, "utf8") }));
const page = (path) => pages.find((item) => item.path === path);

// The files a page loads before anyone touches it: its scripts and stylesheets, the modules they
// import and the stylesheets those import. Scripts a page imports later, on demand, don't count.
function loads({ file, html }) {
  const seen = new Map();
  const queue = [];
  const local = (from, ref) => (/^(https?:)?\/\//.test(ref) ? null : resolve(dirname(from), ref.split(/[?#]/)[0]));
  for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) queue.push(local(file, src));
  for (const [tag] of html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)) queue.push(local(file, tag.match(/href="([^"]+)"/)[1]));
  while (queue.length) {
    const path = queue.shift();
    if (!path || seen.has(path) || !existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    seen.set(path, Buffer.byteLength(text));
    const imports = path.endsWith(".css")
      ? text.matchAll(/@import\s+(?:url\()?["']?([^"')\s]+)/g)
      : text.matchAll(/\b(?:import|export)\b[^"'`;()]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']/g);
    for (const match of imports) queue.push(local(path, match[1] ?? match[2]));
  }
  return seen;
}
const kilobytes = (files) => Math.round([...files.values()].reduce((sum, size) => sum + size, 0) / 1024);

test("a recipe page loads under 250 KB of scripts and styles, before compression", () => {
  for (const path of ["recept/29-shakshuka.html", "recept/333-tartbotten.html", "recept/33-havremask.html"]) {
    const files = loads(page(path));
    const list = [...files].sort((a, b) => b[1] - a[1]).map(([file, size]) => `${relative(out, file)} ${Math.round(size / 1024)} KB`);
    assert.ok(kilobytes(files) < 250, `${path} loads ${kilobytes(files)} KB:\n${list.join("\n")}`);
  }
});

test("the pages that list, match or search recipes load their details, and recipe pages don't", () => {
  const needs = /id="recipe-search"|data-more="|js\/kitchen\.js|js\/recipe-book\.js/;
  const checked = pages.filter(({ html }) => needs.test(html));
  assert.ok(checked.length >= 4, `${checked.length} pages need the details`);
  for (const { path, html } of checked) {
    const index = html.indexOf("data/recipe-index.js");
    const details = html.indexOf("data/recipe-details.js");
    assert.ok(details > index && index > 0, `${path} loads data/recipe-details.js after data/recipe-index.js`);
    assert.ok(details < html.indexOf("js/recipes.js"), `${path} loads the details before js/recipes.js`);
  }
  for (const { path, html } of pages.filter(({ path }) => path.startsWith("recept/"))) {
    assert.equal(html.includes("data/recipe-details.js"), false, `${path} loads data/recipe-details.js`);
  }
});

test("a page links each family stylesheet that styles one of its classes or ids", () => {
  const css = (name) => readFileSync(join(root, "src/css", name), "utf8");
  // The class and id names a stylesheet's selectors use (declarations, comments and colours removed).
  const names = (text) => {
    const selectors = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{[^{}]*\}/g, "{}");
    return new Set([...selectors.matchAll(/([.#])(-?[_a-zA-Z][\w-]*)/g)].map(([, kind, name]) => kind + name));
  };
  const everywhere = new Set(["kitchen.css", "styles.css", "icons.css", "fonts.css", "dark.css", "shopping-share.css"].flatMap((name) => [...names(css(name))]));
  const families = Object.fromEntries(["home.css", "lists.css", "account.css", "guides.css"].map((name) => [name, names(css(name))]));
  const missing = new Map();
  for (const { path, html } of pages) {
    const used = new Set([
      ...[...html.matchAll(/\bclass="([^"]*)"/g)].flatMap(([, value]) => value.split(/\s+/).filter(Boolean).map((name) => "." + name)),
      ...[...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => "#" + id),
    ]);
    for (const name of used) {
      if (everywhere.has(name)) continue;
      const sheets = Object.keys(families).filter((sheet) => families[sheet].has(name));
      if (sheets.length && !sheets.some((sheet) => html.includes(`css/${sheet}`))) {
        const key = `${name} (${sheets.join(" or ")})`;
        missing.set(key, [...(missing.get(key) ?? []), path]);
      }
    }
  }
  assert.deepEqual(
    [...missing].map(([name, paths]) => `${name}: ${paths.length} pages, e.g. ${paths[0]}`),
    [],
    "add the sheet to the page's `stylesheets`, or move the rule to kitchen.css",
  );
});

test("the build minifies the scripts and stylesheets, and they still run together", () => {
  const source = readFileSync(join(root, "src/js/app.js"), "utf8");
  const built = readFileSync(join(out, "js/app.js"), "utf8");
  assert.ok(built.length < source.length * 0.7, `js/app.js is ${built.length} of ${source.length} characters`);
  // The classic scripts share their top-level names ($, escapeHtml, recipes, …), so those stay.
  assert.match(built, /function escapeHtml\(/);
  assert.match(built, /const \$=/);
  assert.doesNotMatch(readFileSync(join(out, "css/kitchen.css"), "utf8"), /\/\*(?!!)/);
  assert.match(readFileSync(join(out, "data/recipe-index.js"), "utf8"), /Rödbetspytt/, "å, ä and ö stay as they are");
  // The service worker, at the top of the site, too, with the file list the build filled in.
  const worker = readFileSync(join(out, "offline-worker.js"), "utf8");
  assert.doesNotMatch(worker, /^\/\//, "offline-worker.js is minified");
  assert.doesNotThrow(() => new vm.Script(worker, { filename: "offline-worker.js" }));
  assert.match(worker, /\bshell=\["offline\.html",/);
  // Every classic script still parses. A module, which the browser checks, is a file whose source in
  // src/js/ or lib/ has an import or export, or a generated data file that exports (data/shopping-departments.js).
  const isModule = (dir, name) => dir === "data"
    ? /(^|[;}])\s*export\s*(default|\{)/.test(readFileSync(join(out, dir, name), "utf8"))
    : ["src/js", "lib"].some((source) => {
        const path = join(root, source, name);
        return existsSync(path) && /^(import|export)\b/m.test(readFileSync(path, "utf8"));
      });
  for (const dir of ["js", "data"]) {
    for (const name of readdirSync(join(out, dir)).filter((name) => name.endsWith(".js"))) {
      if (isModule(dir, name)) continue;
      const code = readFileSync(join(out, dir, name), "utf8");
      assert.doesNotThrow(() => new vm.Script(code, { filename: `${dir}/${name}` }), `${dir}/${name}`);
    }
  }
  // The recipe index and its details still make the same recipes as one list.
  const context = vm.createContext({});
  vm.runInContext(readFileSync(join(out, "data/recipe-index.js"), "utf8") + readFileSync(join(out, "data/recipe-details.js"), "utf8") + ";this.recipes = collectionRecipes;", context);
  const shakshuka = context.recipes.find((recipe) => recipe.id === "29-shakshuka");
  assert.deepEqual(Object.keys(shakshuka).sort(), ["cardImage", "date", "description", "difficulty", "foodKeys", "id", "image", "meals", "pantryKeys", "search", "tags", "time", "timeLabel", "title"]);
});
