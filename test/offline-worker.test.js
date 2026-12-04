// The offline worker (src/offline-worker.js), run in a stand-in for the browser: caches by name, a
// network that can be up, down, slow or failing, and the events the browser sends.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { fillWorker } from '../tools/offline-worker.mjs';

const scope = 'https://example.test/site/';
const shell = ['offline.html', 'inkopslista.html', 'css/kitchen.css', 'js/app.js', 'js/offline.js', 'manifest.webmanifest'];
const source = fillWorker(readFileSync(new URL('../src/offline-worker.js', import.meta.url), 'utf8'), shell, 'test');
const shellCache = 'ofta-bra-efter-shell-test';
const visitedCache = 'ofta-bra-efter-visited';
const url = (path) => new URL(path, scope).href;

function worker({ existing = [] } = {}) {
  const handlers = new Map();
  const stores = new Map(existing.map((name) => [name, new Map()]));
  const modes = [];
  const held = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  const cache = (name) => ({
    async addAll(requests) {
      for (const request of requests) { modes.push(request.cache); held(name).set(request.url, new Response('shell ' + request.url)); }
    },
    async put(key, response) { held(name).delete(key); held(name).set(key, response); },
    async match(key) { return held(name).get(key)?.clone(); },
    async keys() { return [...held(name).keys()].map((key) => new Request(key)); },
    async delete(request) { return held(name).delete(request.url); },
  });
  let network = 'up';
  let code = 200;
  const waiting = [];
  const fetched = [];
  vm.runInNewContext(source, {
    self: {
      registration: { scope },
      addEventListener: (name, handler) => handlers.set(name, handler),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    URL, Request, Response,
    // Five seconds pass at once: the network has answered by then unless it is slow.
    setTimeout: (callback) => setImmediate(callback),
    caches: { open: async (name) => cache(name), keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name) },
    fetch: async (request) => {
      const address = typeof request === 'string' ? request : request.url;
      fetched.push(address);
      if (network === 'down') throw new TypeError('Failed to fetch');
      if (network === 'slow') return new Promise((resolve) => waiting.push(() => resolve(new Response('late ' + address))));
      return new Response('network ' + address, { status: code });
    },
  });
  const pending = [];
  const event = (fields) => ({ waitUntil: (promise) => pending.push(promise), ...fields });
  const settle = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
  return {
    stores, fetched, modes, settle,
    network(value) { network = value; },
    code(value) { code = value; },
    release() { waiting.splice(0).forEach((resolve) => resolve()); },
    async install() { handlers.get('install')(event({})); await settle(); },
    async activate() { handlers.get('activate')(event({})); await settle(); },
    async message(data) { handlers.get('message')(event({ data })); await settle(); },
    // A request as a page makes it; navigate: true for opening a page, which a Request can't stand for.
    fetch(path, { method = 'GET', navigate = false, headers = {} } = {}) {
      const request = navigate
        ? { url: url(path), method: 'GET', mode: 'navigate', cache: 'default', headers: new Headers(headers) }
        : new Request(url(path), { method, headers });
      let answer;
      handlers.get('fetch')(event({ request, respondWith: (promise) => { answer = promise; } }));
      return answer;
    },
    kept: (name) => [...(stores.get(name)?.keys() ?? [])],
  };
}

async function started(options) {
  const sw = worker(options);
  await sw.install();
  await sw.activate();
  return sw;
}

test('a guest\'s first recipe opens again offline with everything it loaded, though it came before the worker', async () => {
  const sw = await started();
  const recipe = url('recept/29-shakshuka');
  const loaded = ['js/cooking.js', 'assets/recipes/29-shakshuka-1200.webp', 'assets/fonts/SpotGrotesk-Bold.woff2'].map(url);
  sw.fetched.length = 0;
  // What js/offline.js sends on a first visit: the page, and what the page loaded.
  await sw.message({ keep: [recipe, ...loaded, url('js/app.js'), url('logga-in.html'), 'https://backend.test/functions/v1/detect', url('sitemap.xml'), 7] });
  assert.deepEqual([...sw.fetched].sort(), [recipe, ...loaded].sort(), 'only what is new and may be kept is fetched');
  sw.network('down');
  const page = await sw.fetch('recept/29-shakshuka', { navigate: true });
  assert.equal(page.status, 200);
  assert.equal(await page.text(), 'network ' + recipe);
  assert.equal(await (await sw.fetch('recept/29-shakshuka.html', { navigate: true })).text(), 'network ' + recipe, 'its old .html address opens the same kept page');
  for (const path of ['js/cooking.js', 'assets/recipes/29-shakshuka-1200.webp', 'assets/fonts/SpotGrotesk-Bold.woff2', 'js/app.js', 'css/kitchen.css'])
    assert.equal((await sw.fetch(path)).status, 200, path);
});

test('the offline page and the shopping list are kept from the start, checked with the server', async () => {
  const sw = await started();
  assert.deepEqual(sw.kept(shellCache), ['offline', 'inkopslista', ...shell.slice(2)].map(url), 'pages under their addresses without .html');
  assert.deepEqual([...new Set(sw.modes)], ['no-cache']);
  sw.network('down');
  assert.match(await (await sw.fetch('inkopslista', { navigate: true })).text(), /^shell /);
  assert.match(await (await sw.fetch('inkopslista.html', { navigate: true })).text(), /^shell /);
  assert.match(await (await sw.fetch('js/offline.js')).text(), /^shell /);
  assert.match(await (await sw.fetch('manifest.webmanifest')).text(), /^shell /, 'an app on the home screen reads its manifest offline');
});

test('online, every answer comes from the network and replaces the kept copy', async () => {
  const sw = await started();
  assert.match(await (await sw.fetch('js/app.js')).text(), /^network /);
  assert.match(await (await sw.fetch('recept/01-rodbetspytt', { navigate: true })).text(), /^network /);
  assert.match(await (await sw.fetch('recept/01-rodbetspytt.html', { navigate: true })).text(), /^network /);
  await sw.settle();
  assert.ok(sw.kept(shellCache).includes(url('js/app.js')), 'a file kept from the start stays in that cache');
  assert.deepEqual(sw.kept(visitedCache), [url('recept/01-rodbetspytt')], 'kept once, under the address without .html');
  sw.network('down');
  assert.match(await (await sw.fetch('js/app.js')).text(), /^network /);
  assert.match(await (await sw.fetch('recept/01-rodbetspytt?portioner=6', { navigate: true })).text(), /^network /, 'a query opens the same kept page');
});

test('offline, a page never kept opens the offline page, with the page asked for', async () => {
  const sw = await started();
  sw.network('down');
  const answer = await sw.fetch('kategori/vegan?sida=2', { navigate: true });
  assert.equal(answer.status, 302);
  assert.equal(answer.headers.get('location'), url('offline?sida=kategori%2Fvegan%3Fsida%3D2'));
  await assert.rejects(sw.fetch('kategori/vegan'), 'a script asking for a page gets no offline page');
  await assert.rejects(sw.fetch('js/archive-picker.js'));
  const photo = await sw.fetch('assets/recipes/02-glaserade-morotter-600.webp');
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('content-type'), 'image/svg+xml', 'a photo never kept is an empty picture');
});

test('a slow network gives the kept copy after five seconds, and without one the worker waits for it', async () => {
  const sw = await started();
  await sw.fetch('recept/01-rodbetspytt', { navigate: true });
  await sw.settle();
  sw.network('slow');
  assert.match(await (await sw.fetch('recept/01-rodbetspytt', { navigate: true })).text(), /^network /);
  let done = false;
  const answer = sw.fetch('recept/02-glaserade-morotter', { navigate: true }).then((response) => { done = true; return response; });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false);
  sw.release();
  assert.match(await (await answer).text(), /^late /);
  await sw.settle();
  assert.ok(sw.kept(visitedCache).includes(url('recept/02-glaserade-morotter')), 'a late answer is kept too');
});

test('a server error falls back to the kept copy', async () => {
  const sw = await started();
  sw.code(503);
  const answer = await sw.fetch('inkopslista.html', { navigate: true });
  assert.equal(answer.status, 200);
  assert.match(await answer.text(), /^shell /);
  assert.equal((await sw.fetch('recept/03-ugnsbakad-lax.html', { navigate: true })).status, 503, 'with no kept copy the error is passed on');
});

test('the worker leaves other sites, the API, other methods and other files alone', async () => {
  const sw = await started();
  for (const path of ['https://backend.test/rest/v1/rpc/sync_shopping_list', 'https://backend.test/functions/v1/shopping-copy?code=abc', 'https://other.test/site/inkopslista.html', 'https://example.test/other/index.html', 'sitemap.xml', 'robots.txt'])
    assert.equal(sw.fetch(path), undefined, path);
  assert.equal(sw.fetch('inkopslista.html', { method: 'POST' }), undefined);
  assert.equal(sw.fetch('assets/recipes/01-rodbetspytt-600.webp', { headers: { range: 'bytes=0-99' } }), undefined);
});

test('signing in, account settings and the interview always come from the network and are never kept', async () => {
  const sw = await started();
  for (const path of ['logga-in', 'logga-in.html', 'nytt-losenord.html', 'konto', 'profil.html', 'intervju', 'intervju.html'])
    assert.match(await (await sw.fetch(path, { navigate: true })).text(), /^network /);
  await sw.settle();
  assert.deepEqual(sw.kept(visitedCache), []);
  sw.network('down');
  assert.equal((await sw.fetch('logga-in.html', { navigate: true })).status, 302, 'offline, they open the offline page');
});

test('visits keep at most 100 pages, 200 photos and 200 other files, the oldest going first', async () => {
  const sw = await started();
  for (let n = 0; n < 105; n++) await sw.fetch(`recept/${n}-r`, { navigate: true });
  for (let n = 0; n < 205; n++) await sw.fetch(`assets/recipes/${n}-r-600.webp`);
  await sw.fetch('js/cooking.js');
  await sw.settle();
  const kept = sw.kept(visitedCache);
  assert.equal(kept.filter((key) => key.includes('/recept/')).length, 100);
  assert.equal(kept.filter((key) => key.includes('/assets/recipes/')).length, 200);
  assert.ok(!kept.includes(url('recept/4-r')) && kept.includes(url('recept/5-r')));
  assert.ok(kept.includes(url('js/cooking.js')));
  assert.equal(sw.kept(shellCache).length, shell.length, 'what is kept from the start is never trimmed');
});

test('a new worker clears the older caches and keeps what visits have kept', async () => {
  const sw = worker({ existing: ['ofta-bra-efter-account-v28', 'ofta-bra-efter-shopping-v3', 'ofta-bra-efter-shell-old', visitedCache, 'another-site'] });
  await sw.install();
  await sw.activate();
  assert.deepEqual([...sw.stores.keys()].sort(), ['another-site', shellCache, visitedCache].sort());
});

test('a page kept before the addresses lost .html still opens offline', async () => {
  const sw = await started();
  if (!sw.stores.has(visitedCache)) sw.stores.set(visitedCache, new Map());
  sw.stores.get(visitedCache).set(url('recept/07-rostiblinier.html'), new Response('kept before'));
  sw.network('down');
  assert.equal(await (await sw.fetch('recept/07-rostiblinier', { navigate: true })).text(), 'kept before');
});
