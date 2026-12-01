// Builds offline-worker.js in the site from src/offline-worker.js. eleventy.config.js runs it after
// every build, before the files are minified. It fills in the files the worker keeps from the start,
// and finds them in the built pages, so they are never listed by hand: the pages in `shellPages`,
// and every script, stylesheet, preloaded font, icon, image and manifest those pages load. Scripts are followed
// into what they import: a module's relative imports, and the import(assetUrl("js/…")) with which
// app.js loads the shopping list's modules when they're needed. Other fonts are left to visits: there
// are dozens, and a page keeps the ones it uses. A fingerprint of all those files goes in too, so a change to any of them changes the worker,
// and browsers install it again and fetch the files anew.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";

// Kept from the start, before any visit: the page shown for a page that was never kept, and the
// shopping list, for the shop with no signal.
export const shellPages = ["offline.html", "inkopslista.html"];

// A tag's attributes, by name.
function attributes(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].slice(1).map(([, name, value = ""]) => [name, value]),
  );
}

// A path in the site for an address in `file`, or nothing for another site, a data: URL or a page
// anchor.
function local(address, file) {
  if (!address || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(address)) return null;
  return posix.normalize(posix.join(posix.dirname(file), address.replace(/[?#].*$/, "")));
}

// The files kept from the start, in the order found.
export function shellFiles(output, pages = shellPages) {
  const files = new Set();
  const read = (file) => readFileSync(join(output, file), "utf8");
  const add = (file, script, module) => {
    if (!file || files.has(file) || !existsSync(join(output, file))) return;
    files.add(file);
    if (!script) return;
    const source = read(file);
    for (const [, path] of source.matchAll(/\bimport\(\s*assetUrl\(\s*["']([^"']+)["']\s*\)\s*\)/g))
      add(local(path, "index.html"), true, true);
    if (module)
      for (const [, address] of source.matchAll(/\b(?:import|from)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g))
        add(local(address, file), true, true);
  };
  for (const page of pages) {
    if (!existsSync(join(output, page))) throw new Error(`The offline worker keeps ${page}, which the build didn't make.`);
    files.add(page);
    for (const [tag, name] of read(page).matchAll(/<(script|link|img)\b[^>]*>/g)) {
      const attrs = attributes(tag);
      if (name === "script") add(local(attrs.src, page), true, attrs.type === "module");
      else if (name === "img") add(local(attrs.src, page));
      else if ((attrs.rel ?? "").split(/\s+/).some((rel) => ["stylesheet", "preload", "icon", "manifest"].includes(rel)))
        add(local(attrs.href, page));
    }
  }
  return [...files];
}

// The worker's source with the files and their fingerprint filled in.
export function fillWorker(source, files, version) {
  const filled = source
    .replace("const shell = [];", () => `const shell = ${JSON.stringify(files)};`)
    .replace('const version = "dev";', () => `const version = ${JSON.stringify(version)};`);
  if (!filled.includes(JSON.stringify(files)) || !filled.includes(`const version = ${JSON.stringify(version)};`))
    throw new Error("src/offline-worker.js no longer has the lines tools/offline-worker.mjs fills in.");
  return filled;
}

export function writeOfflineWorker(output) {
  const files = shellFiles(output);
  const hash = createHash("sha256");
  for (const file of [...files].sort()) hash.update(`${file}\0`).update(readFileSync(join(output, file))).update("\0");
  const source = readFileSync(new URL("../src/offline-worker.js", import.meta.url), "utf8");
  writeFileSync(join(output, "offline-worker.js"), fillWorker(source, files, hash.digest("hex").slice(0, 12)));
}
