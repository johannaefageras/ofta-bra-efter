"use strict";
// The offline page (pages/offline.njk). offline-worker.js opens it in place of a page that this
// device never kept, with that page's address in ?sida=. It lists the recipes the device has kept,
// the latest first, and opens the page asked for on "Försök igen" or once the connection is back.
// Runs after app.js, whose siteBase, recipeUrl and escapeHtml it uses.
(() => {
  // The worker's cache of visited pages (visitedCache in offline-worker.js).
  const visitedCache = "ofta-bra-efter-visited";
  const wanted = (() => {
    try {
      const url = new URL(new URLSearchParams(location.search).get("sida") ?? "", siteBase);
      if (url.origin === location.origin && url.href.startsWith(siteBase) && !url.pathname.endsWith("/offline.html")) return url.href;
    } catch {}
    return siteBase;
  })();
  const retry = () => location.replace(wanted);
  $("[data-offline-retry]").addEventListener("click", retry);
  addEventListener("online", retry);

  const list = $("[data-offline-recipes]");
  const empty = $("[data-offline-empty]");
  const titles = new Map(collectionRecipes.map((recipe) => [recipe.id, recipe.title]));
  (async () => {
    const keys = await (await caches.open(visitedCache)).keys();
    const ids = [...new Set(keys
      .map((request) => request.url.startsWith(siteBase) && request.url.slice(siteBase.length).match(/^recept\/([a-z0-9-]+)(?:\.html)?$/)?.[1])
      .filter((id) => titles.has(id))
      .reverse())];
    list.innerHTML = ids.map((id) => `<li><a href="${recipeUrl(id)}">${escapeHtml(titles.get(id))}</a></li>`).join("");
    list.hidden = !ids.length;
    empty.hidden = Boolean(ids.length);
  })().catch(() => {
    empty.hidden = false;
  });
})();
