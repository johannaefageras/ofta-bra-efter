// Offline, for every visitor: js/offline.js registers this worker on every page. Pages and files come
// from the network first and are kept on the device, so a page opened once opens again without a
// connection. Above all a recipe, with cooking along (checked steps, timers, the screen kept on), in
// a kitchen with bad reception. A page that was never kept opens offline.html instead.
// Nothing private is kept: the sign-in and account pages never are, and the account and AI requests
// go to Supabase, another address, which this worker leaves alone. The account pages are built
// signed out and fill themselves in from the browser's own storage, so a kept copy holds no one's data.
//
// Two caches:
//   ofta-bra-efter-shell-<version>  kept from the start: the offline page, the shopping list and every
//                                   file they load. Each new version replaces it.
//   ofta-bra-efter-visited          what visits have kept since, oldest first: up to 100 pages, 200
//                                   photos and 200 other files. It outlives new versions.
// Any other cache whose name starts with ofta-bra-efter- is an older one (the signed-in visitors'
// former ofta-bra-efter-account-v28, say) and goes when this worker takes over.

// Filled in by the build (tools/offline-worker.mjs) from the built pages, so nothing here is listed
// by hand: the files kept from the start, and a fingerprint of them. A change to any of them makes a
// new worker, which fetches them all again.
const shell = [];
const version = "dev";

const scope = self.registration.scope;
const shellCache = `ofta-bra-efter-shell-${version}`;
const visitedCache = "ofta-bra-efter-visited";
// A page is kept under its address without .html, the one the site's links use (lib/clean-urls.js):
// recept/x.html and recept/x are the same page, kept once.
const pageKey = (path) =>
  kindOf(path) === "page"
    ? path.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "")
    : path;
const shellUrls = new Set(
  shell.map((file) => new URL(pageKey(file), scope).href),
);
const offlinePage = new URL("offline", scope).href;
const limits = { page: 100, photo: 200, file: 200 };
// Signing in, account settings and Restreportern's interview (which needs the network for every
// answer): always from the network, and never kept.
const neverKept = new Set(["logga-in", "nytt-losenord", "konto", "profil", "intervju"]);
// How long to wait for the network before a kept copy is used instead. Without a kept copy the
// worker waits as long as the browser does: a slow answer is better than none.
const patience = 5000;
// An unkept photo offline: an empty picture, so its card shows the card's own colour instead of a
// broken image.
const blank = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';

// A path below the site's address: a page, a photo, another file, or nothing this worker handles.
// A page's address ends in /, in .html or in a name without an extension (recept/51-pesto).
function kindOf(path) {
  if (
    path === "" ||
    path.endsWith("/") ||
    path.endsWith(".html") ||
    /(?:^|\/)[^/.]+$/.test(path)
  )
    return "page";
  if (/^assets\/(?!icons\/)[^?#]+\.(?:png|jpe?g|webp|avif|gif)$/i.test(path))
    return "photo";
  if (/^(?:css|js|data|assets)\//.test(path) || path === "manifest.webmanifest")
    return "file";
  return null;
}

// What this worker does with a request: its address without the query (the key it is kept under),
// its path, its kind and whether it may be kept. Nothing for a request it leaves to the browser.
function route(request) {
  if (request.method !== "GET" || request.headers.has("range")) return null;
  if (request.cache === "only-if-cached" && request.mode !== "same-origin")
    return null;
  const url = new URL(request.url);
  url.search = "";
  url.hash = "";
  if (!url.href.startsWith(scope)) return null;
  const path = pageKey(url.href.slice(scope.length));
  const kind = kindOf(path);
  return (
    kind && {
      key: new URL(path, scope).href,
      path,
      kind,
      keep: !neverKept.has(path),
    }
  );
}

const cacheFor = (key) =>
  caches.open(shellUrls.has(key) ? shellCache : visitedCache);
// A page kept before the addresses lost .html is under its old key.
const kept = async (key) => {
  const cache = await cacheFor(key);
  return (
    (await cache.match(key)) ??
    (/\/[^/.]+$/.test(key) ? await cache.match(`${key}.html`) : undefined)
  );
};

// Keeps a good answer, the newest last, and trims the visited cache to its limits.
async function keep(key, response) {
  if (!response.ok || response.redirected) return;
  await (await cacheFor(key)).put(key, response);
  if (!shellUrls.has(key)) await trim();
}

async function trim() {
  const cache = await caches.open(visitedCache);
  const groups = { page: [], photo: [], file: [] };
  for (const request of await cache.keys())
    groups[kindOf(request.url.slice(scope.length))]?.push(request);
  await Promise.all(
    Object.entries(groups).flatMap(([kind, requests]) =>
      requests
        .slice(0, Math.max(0, requests.length - limits[kind]))
        .map((request) => cache.delete(request)),
    ),
  );
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The network's answer; a kept copy when the network fails, answers with a server error or takes
// longer than `patience`; and without a kept copy, the offline page for a page and an empty
// picture for a photo.
async function answer(request, target, fresh) {
  try {
    const response = await Promise.race([fresh, wait(patience)]);
    if (!response) return (await kept(target.key)) ?? (await fresh);
    if (response.status >= 500) return (await kept(target.key)) ?? response;
    return response;
  } catch (error) {
    const copy = await kept(target.key);
    if (copy) return copy;
    if (
      target.kind === "page" &&
      request.mode === "navigate" &&
      (await kept(offlinePage))
    ) {
      // The page asked for goes along, so the offline page can open it once the connection is back.
      const page = new URL(offlinePage);
      page.searchParams.set("sida", request.url.slice(scope.length));
      return Response.redirect(page.href, 302);
    }
    if (target.kind === "photo")
      return new Response(blank, { headers: { "Content-Type": "image/svg+xml" } });
    throw error;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(shellCache)
      .then((cache) =>
        cache.addAll(
          // Checked with the server rather than taken from the browser's own cache, which a page
          // just loaded has filled: an unchanged file isn't downloaded again.
          [...shellUrls].map((url) => new Request(url, { cache: "no-cache" })),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith("ofta-bra-efter-") &&
                key !== shellCache &&
                key !== visitedCache,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const target = route(event.request);
  if (!target) return;
  const fresh = fetch(event.request);
  // Copied before the page reads the answer, and kept while the page goes on.
  if (target.keep)
    event.waitUntil(
      fresh.then((response) => keep(target.key, response.clone())).catch(() => {}),
    );
  event.respondWith(answer(event.request, target, fresh));
});

// A page opened before this worker was running, as on a first visit, went past it. js/offline.js
// then sends its address and every file it loaded, and what isn't kept yet is fetched and kept, so
// that page opens offline too.
self.addEventListener("message", (event) => {
  const urls = event.data?.keep;
  if (!Array.isArray(urls)) return;
  event.waitUntil(
    Promise.all(
      urls
        .filter((url) => typeof url === "string")
        .slice(0, 500)
        .map(async (url) => {
          let target;
          try {
            target = route(new Request(url));
          } catch {
            return;
          }
          if (!target?.keep || (await kept(target.key))) return;
          const response = await fetch(target.key).catch(() => null);
          if (response) await keep(target.key, response);
        }),
    ),
  );
});
