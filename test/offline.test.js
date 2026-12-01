// Offline use, on the pages' side: js/offline.js registers the worker on every page, the offline
// page (pages/offline.njk, js/offline-page.js) lists the kept recipes, and the manifest opens the site
// as an app of its own. The worker itself is in offline-worker.test.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const site = 'https://example.test/site/';

function page({ base, controlled = false, serviceWorker = true, loaded = false } = {}) {
  const listeners = new Map();
  const registered = [];
  const messages = [];
  const registration = { active: { postMessage: (message) => messages.push(message) } };
  const location = { href: `${site}recept/29-shakshuka.html` };
  const context = {
    URL, location, document: { readyState: loaded ? 'complete' : 'interactive', documentElement: { dataset: base ? { base } : {} } },
    navigator: serviceWorker
      ? { serviceWorker: { controller: controlled ? {} : null, ready: Promise.resolve(registration), register: async (url) => { registered.push(url); return registration; } } }
      : {},
    performance: { getEntriesByType: (type) => (type === 'resource' ? [{ name: `${site}js/app.js` }, { name: `${site}assets/recipes/29-shakshuka-600.webp` }] : []) },
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  vm.runInNewContext(read('src/js/offline.js'), context);
  return {
    registered, messages,
    async load() { listeners.get('load')?.(); await new Promise((resolve) => setImmediate(resolve)); },
  };
}

test('every page loads the script that registers the offline worker', () => {
  assert.match(read('src/_includes/layouts/base.njk'), /<script src="\{\{ base \}\}js\/offline\.js"><\/script>/);
});

test('the worker is registered from the site\'s root once the page has loaded, also from a recipe\'s folder', async () => {
  const view = page({ base: '../' });
  assert.deepEqual(view.registered, [], 'nothing before the page has loaded');
  await view.load();
  assert.deepEqual(view.registered, [`${site}offline-worker.js`]);
  const loaded = page({ base: '../', loaded: true });
  await loaded.load();
  assert.deepEqual(loaded.registered, [`${site}offline-worker.js`], 'a page that has already loaded registers at once');
});

test('a page that came before the worker hands it the page and what the page loaded; a later page doesn\'t', async () => {
  const first = page({ base: '../' });
  await first.load();
  assert.deepEqual(JSON.parse(JSON.stringify(first.messages)), [{ keep: [`${site}recept/29-shakshuka.html`, `${site}js/app.js`, `${site}assets/recipes/29-shakshuka-600.webp`] }]);
  const later = page({ base: '../', controlled: true });
  await later.load();
  assert.deepEqual(later.registered, [`${site}offline-worker.js`], 'registering again lets the browser look for a new worker');
  assert.deepEqual(later.messages, []);
});

test('a browser without service workers is left as it is', async () => {
  const view = page({ serviceWorker: false });
  await view.load();
  assert.deepEqual(view.registered, []);
});

function offlinePage({ search = '', keys = [], cachesFail = false } = {}) {
  const elements = new Map(['[data-offline-retry]', '[data-offline-recipes]', '[data-offline-empty]'].map((selector) => [selector, {
    hidden: true, innerHTML: '', listeners: new Map(), addEventListener(name, listener) { this.listeners.set(name, listener); },
  }]));
  const listeners = new Map();
  const replaced = [];
  const opened = [];
  const context = {
    URL, URLSearchParams,
    location: { origin: 'https://example.test', search, replace: (url) => replaced.push(url) },
    siteBase: site,
    $: (selector) => elements.get(selector),
    recipeUrl: (id) => `${site}recept/${id}.html`,
    escapeHtml: (value) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`),
    collectionRecipes: [{ id: '01-rodbetspytt', title: 'Rödbetspytt' }, { id: '02-glaserade-morotter', title: 'Morötter <glaserade>' }, { id: '29-shakshuka', title: 'Shakshuka' }],
    caches: { open: async (name) => { opened.push(name); if (cachesFail) throw new Error('no caches'); return { keys: async () => keys.map((url) => ({ url })) }; } },
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  vm.runInNewContext(read('src/js/offline-page.js'), context);
  return {
    replaced, opened, listeners,
    retry: () => elements.get('[data-offline-retry]').listeners.get('click')(),
    list: elements.get('[data-offline-recipes]'),
    empty: elements.get('[data-offline-empty]'),
    settled: () => new Promise((resolve) => setImmediate(resolve)),
  };
}

test('the offline page lists the kept recipes, the latest first, and nothing else that was kept', async () => {
  const view = offlinePage({ keys: [`${site}recept/01-rodbetspytt.html`, `${site}kategori/vegan.html`, `${site}recept/02-glaserade-morotter.html`, `${site}recept/99-borttaget.html`, `${site}assets/recipes/29-shakshuka-600.webp`] });
  await view.settled();
  assert.deepEqual(view.opened, ['ofta-bra-efter-visited']);
  assert.equal(view.list.innerHTML, `<li><a href="${site}recept/02-glaserade-morotter.html">Morötter &#60;glaserade&#62;</a></li><li><a href="${site}recept/01-rodbetspytt.html">Rödbetspytt</a></li>`);
  assert.equal(view.list.hidden, false);
  assert.equal(view.empty.hidden, true);
});

test('with no recipes kept, or no caches at all, the offline page says so', async () => {
  for (const options of [{ keys: [`${site}index.html`] }, { cachesFail: true }]) {
    const view = offlinePage(options);
    await view.settled();
    assert.equal(view.list.hidden, true);
    assert.equal(view.empty.hidden, false);
  }
});

test('"Försök igen" and a returning connection open the page asked for, and only a page of this site', () => {
  const view = offlinePage({ search: '?sida=kategori%2Fvegan.html%3Fsida%3D2' });
  view.retry();
  view.listeners.get('online')();
  assert.deepEqual(view.replaced, [`${site}kategori/vegan.html?sida=2`, `${site}kategori/vegan.html?sida=2`]);
  for (const search of ['', '?sida=https%3A%2F%2Fother.test%2F', '?sida=%2F%2Fother.test%2Fx.html', '?sida=..%2F..%2Fother%2Fx.html', '?sida=offline.html']) {
    const other = offlinePage({ search });
    other.retry();
    assert.deepEqual(other.replaced, [site], search);
  }
});

test('the worker and the offline page name the same cache of visited pages', () => {
  const name = (source, pattern) => source.match(pattern)?.[1];
  assert.equal(name(read('src/offline-worker.js'), /const visitedCache = "([^"]+)"/), name(read('src/js/offline-page.js'), /const visitedCache = "([^"]+)"/));
});

test('the offline page keeps search engines away and loads its script', () => {
  const source = read('src/pages/offline.njk');
  assert.match(source, /const noindex = true;/);
  assert.match(source, /const scripts = \['offline-page\.js'\];/);
  assert.match(source, /const permalink = 'offline\.html';/);
});

test('from the home screen the site opens as an app of its own', () => {
  const manifest = read('src/pages/manifest.njk');
  assert.match(manifest, /"display": "standalone"/);
  assert.match(manifest, /"start_url": "\.\/"/);
  assert.match(manifest, /"scope": "\.\/"/);
});
