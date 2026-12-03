// Exercise the browser bridge with separate account caches and a real outbox, using fake DOM,
// storage and network boundaries. Only the module import URL changes for Node.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyShoppingChanges } from '../lib/shopping-sync.js';

const source = readFileSync(new URL('../src/js/shopping-account.js', import.meta.url), 'utf8')
  .replace("'./shopping-sync.js'", JSON.stringify(new URL('../lib/shopping-sync.js', import.meta.url).href));
const { createShoppingAccount } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const item = id => ({ id, text: id, recipe: 'Middag', checked: false });

function browser(t, initial = []) {
  const values = new Map([['restfest-shopping-list', JSON.stringify(initial)]]);
  const storage = {
    get length() { return values.size; }, key: i => [...values.keys()][i],
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: key => { values.delete(key); },
  };
  // Own lists by user id; shared lists by list id. `access` is "list:user" → role, as the database's
  // shopping_list_members, and `owners` the owners' names.
  const server = new Map();
  const access = new Map();
  const owners = new Map();
  const titles = new Map();
  const icons = new Map();
  const descriptions = new Map();
  const seen = new Set();
  let user = null;
  let down = false;
  let calls = 0;
  const document = new EventTarget();
  document.hidden = true; // No polling timers: each test explicitly asks for a refresh.
  document.querySelector = () => ({ content: 'https://example.supabase.co', dataset: { key: 'public-test' } });
  const globals = {
    localStorage: storage, document, window: new EventTarget(), navigator: { onLine: true },
    readShoppingItems: () => new Map(JSON.parse(storage.getItem('restfest-shopping-list') ?? '[]').map(item => [item.id, item])),
    setShoppingItems: items => storage.setItem('restfest-shopping-list', JSON.stringify(items)),
    async fetch(url, options) {
      calls++;
      if (down) throw new Error('offline');
      const caller = options.headers.Authorization.replace('Bearer token-', '');
      const body = JSON.parse(options.body);
      const name = url.split('/rpc/')[1];
      if (name === 'my_shopping_lists') {
        // A list the caller owns is one of their other lists ("extra"); the main list isn't in `access`.
        const mine = [...access].filter(([key]) => key.endsWith(`:${caller}`)).map(([key, role]) => [key.split(':')[0], role]);
        return Response.json({ own: null,
          extra: mine.filter(([, role]) => role === 'owner').map(([id]) => ({ id, title: titles.get(id) ?? null, icon: icons.get(id) ?? 'shopping-basket', description: descriptions.get(id) ?? null, members: 0 })),
          shared: mine.filter(([, role]) => role !== 'owner').map(([id, role]) => ({ id, title: titles.get(id) ?? null, icon: icons.get(id) ?? 'shopping-basket', description: descriptions.get(id) ?? null, role, owner: owners.get(id) ?? null })) });
      }
      const target = name === 'sync_shared_shopping_list' ? body.list : caller;
      const role = name === 'sync_shared_shopping_list' ? access.get(`${body.list}:${caller}`) : 'owner';
      if (!role) return Response.json({ code: '42501', hint: 'no_access' }, { status: 403 });
      let items = server.get(target) ?? [];
      for (const change of role === 'viewer' ? [] : body.changes) {
        if (seen.has(change.op)) continue;
        seen.add(change.op);
        items = applyShoppingChanges(items, [change]);
      }
      server.set(target, items);
      return Response.json(name === 'sync_shared_shopping_list' ? { role, title: titles.get(body.list) ?? null, icon: icons.get(body.list) ?? 'shopping-basket', description: descriptions.get(body.list) ?? null, items } : items);
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  const client = async () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: user }, access_token: 'token-' + user } } }) } });
  const bridge = () => createShoppingAccount({ client, currentUser: () => user });
  return {
    bridge, server, storage, access, owners, titles, icons, descriptions, document,
    user(id) { user = id; },
    down(value) { down = value; },
    calls: () => calls,
    keys: () => [...values.keys()],
    shown: () => JSON.parse(storage.getItem('restfest-shopping-list')),
    change(api, changes) { globals.setShoppingItems(api.change(changes)); },
  };
}

test('an existing signed-out list is imported into the account once, preserving server items', async t => {
  const env = browser(t, [item('guest')]);
  env.server.set('A', [item('remote')]);
  const api = env.bridge();
  api.activate(null);
  assert.equal(env.calls(), 0, 'signed-out visitors make no shopping API requests');
  env.user('A'); api.activate('A');
  await api.refresh();
  assert.deepEqual(env.shown().map(item => item.id), ['remote', 'guest']);
  env.change(api, [{ kind: 'remove', id: 'guest' }]);
  await api.refresh();
  const reopened = env.bridge();
  reopened.activate('A');
  await reopened.refresh();
  assert.deepEqual(env.shown().map(item => item.id), ['remote']);
});

test('signing out hides the private list and keeps unsent changes for the same account', async t => {
  const env = browser(t);
  env.user('A');
  const api = env.bridge();
  api.activate('A');
  env.down(true);
  env.change(api, [{ kind: 'add', id: 'private', item: item('private') }]);
  assert.equal(await api.refresh(), false);
  env.user(null); api.activate(null);
  assert.deepEqual(env.shown(), []);
  env.user('B'); api.activate('B');
  env.down(false);
  await api.refresh();
  assert.deepEqual(env.server.get('B'), []);
  env.user('A'); api.activate('A');
  assert.deepEqual(env.shown(), [item('private')]);
  await api.refresh();
  assert.deepEqual(env.server.get('A'), [item('private')]);
});

test('a new guest list merges on the next sign-in without copying the previous account list', async t => {
  const env = browser(t);
  const api = env.bridge();
  env.user('A'); api.activate('A');
  env.change(api, [{ kind: 'add', id: 'A-only', item: item('A-only') }]);
  await api.refresh();
  env.user(null); api.activate(null);
  env.change(api, [{ kind: 'add', id: 'guest', item: item('guest') }]);
  env.user('B'); api.activate('B');
  await api.refresh();
  assert.deepEqual(env.server.get('B'), [item('guest')]);
  assert.deepEqual(env.server.get('A'), [item('A-only')]);
});

test('a different authentication session cannot receive another owner\'s queued changes', async t => {
  const env = browser(t);
  env.user('A');
  const api = env.bridge();
  api.activate('A');
  env.change(api, [{ kind: 'add', id: 'private', item: item('private') }]);
  env.user('B'); // The marker changed while this tab still had A activated.
  assert.equal(await api.refresh(), false);
  assert.equal(env.calls(), 0);
});

test('deleting an account discards its local cache and outbox while keeping another account\'s', t => {
  const env = browser(t);
  env.storage.setItem('restfest-shopping:B:items', JSON.stringify([item('B-only')]));
  env.user('A');
  const api = env.bridge();
  api.activate('A');
  env.change(api, [{ kind: 'add', id: 'private', item: item('private') }]);
  api.discard();
  assert.deepEqual(env.shown(), []);
  assert.equal([...Array(env.storage.length)].map((_, i) => env.storage.key(i)).some(key => key.startsWith('restfest-shopping:A:')), false);
  assert.ok(env.storage.getItem('restfest-shopping:B:items'));
});

// Shared lists (supabase/migrations/…_shared_shopping_lists.sql): one open at a time, each with its
// own cache and outbox.
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function sharedSetup(t, role = 'editor') {
  const env = browser(t);
  env.server.set('A', [item('own')]);
  env.server.set('list-1', [item('shared')]);
  env.access.set(`list-1:A`, role);
  env.owners.set('list-1', 'Bo');
  env.user('A');
  const api = env.bridge();
  api.activate('A');
  await api.refreshLists();
  await api.refresh();
  return { env, api };
}

test('a shared list opens in place of the own list and keeps its own copy', async t => {
  const { env, api } = await sharedSetup(t);
  assert.deepEqual(api.lists().shared, [{ id: 'list-1', title: null, icon: 'shopping-basket', description: null, role: 'editor', owner: 'Bo' }]);
  assert.equal(api.lists().open, null, 'the own list is open first');
  assert.equal(api.choose('list-1'), true);
  await api.refresh();
  assert.deepEqual(env.shown().map(item => item.id), ['shared']);
  assert.equal(api.readOnly(), false);
  env.change(api, [{ kind: 'add', id: 'milk', item: item('milk') }]);
  await api.refresh();
  assert.deepEqual(env.server.get('list-1').map(item => item.id), ['shared', 'milk']);
  assert.deepEqual(env.server.get('A').map(item => item.id), ['own'], 'the own list is untouched');
  api.choose(null);
  await api.refresh();
  assert.deepEqual(env.shown().map(item => item.id), ['own']);
  assert.equal(api.choose('not-mine'), false, 'only the visitor\'s own lists open');
});

test('every tab has the same list open', async t => {
  const { env, api } = await sharedSetup(t);
  const other = env.bridge();
  other.activate('A');
  api.choose('list-1');
  // The second tab hasn't seen a storage event yet: its next change follows the choice first.
  env.change(other, [{ kind: 'add', id: 'from-tab', item: item('from-tab') }]);
  await other.refresh();
  assert.deepEqual(env.server.get('list-1').map(item => item.id), ['shared', 'from-tab']);
  assert.deepEqual(env.server.get('A').map(item => item.id), ['own']);
});

test('a list the visitor can only read takes no changes, and additions go to their own list', async t => {
  const { env, api } = await sharedSetup(t, 'viewer');
  api.choose('list-1');
  await api.refresh();
  assert.equal(api.readOnly(), true);
  env.change(api, [{ kind: 'check', id: 'shared', checked: true }, { kind: 'remove', id: 'shared' }]);
  assert.deepEqual(env.shown().map(item => [item.id, item.checked]), [['shared', false]]);
  env.change(api, [{ kind: 'add', id: 'recipe-line', item: item('recipe-line') }]);
  assert.equal(api.lists().open, null, 'the own list opens');
  assert.match(api.takeNotice(), /bara läsa Bos lista/);
  assert.equal(api.takeNotice(), null, 'the message is shown once');
  await api.refresh();
  assert.deepEqual(env.server.get('A').map(item => item.id), ['own', 'recipe-line']);
  assert.deepEqual(env.server.get('list-1').map(item => item.id), ['shared']);
});

test('a role change on the server switches the open list to reading only', async t => {
  const { env, api } = await sharedSetup(t);
  api.choose('list-1');
  await api.refresh();
  let announced = 0;
  env.document.addEventListener('restfest:shopping-lists', () => announced++);
  env.access.set('list-1:A', 'viewer');
  await api.refresh();
  assert.equal(api.readOnly(), true);
  assert.ok(announced > 0, 'the page hears about it');
});

test('a list the visitor was removed from leaves the device, unsent changes included', async t => {
  const { env, api } = await sharedSetup(t);
  api.choose('list-1');
  await api.refresh();
  env.down(true);
  env.change(api, [{ kind: 'add', id: 'late', item: item('late') }]);
  await api.refresh();
  env.down(false);
  env.access.delete('list-1:A');
  assert.equal(await api.refresh(), false);
  await tick();
  assert.equal(api.lists().open, null);
  assert.deepEqual(api.lists().shared, []);
  assert.match(api.takeNotice(), /inte längre tillgång till Bos lista/);
  assert.deepEqual(env.shown().map(item => item.id), ['own']);
  assert.equal(env.keys().some(key => key.startsWith('restfest-shopping:A/list-1:')), false);
  assert.deepEqual(env.server.get('list-1').map(item => item.id), ['shared'], 'the late change never arrives');
});

test('a list that disappears from the index is dropped too, and leaving says nothing', async t => {
  const { env, api } = await sharedSetup(t);
  env.access.set('list-2:A', 'editor');
  await api.refreshLists();
  api.choose('list-1');
  env.access.delete('list-1:A');
  await api.refreshLists();
  assert.equal(api.lists().open, null);
  assert.ok(api.takeNotice());
  api.choose('list-2');
  api.left('list-2');
  assert.equal(api.lists().open, null);
  assert.equal(api.takeNotice(), '', 'leaving on purpose needs no warning');
});

test('changes queued for a list that is no longer open are still sent', async t => {
  const { env, api } = await sharedSetup(t);
  api.choose('list-1');
  env.down(true);
  env.change(api, [{ kind: 'add', id: 'offline', item: item('offline') }]);
  await api.refresh();
  api.choose(null);
  env.down(false);
  await api.refresh();
  await tick();
  assert.deepEqual(env.server.get('list-1').map(item => item.id), ['shared', 'offline']);
  assert.deepEqual(env.shown().map(item => item.id), ['own'], 'the open list stays the own one');
});

test('deleting the account removes the shared lists\' copies too', async t => {
  const { env, api } = await sharedSetup(t);
  api.choose('list-1');
  await api.refresh();
  api.discard();
  assert.equal(env.keys().some(key => key.startsWith('restfest-shopping:A') || key.startsWith('restfest-shopping-lists:A') || key.startsWith('restfest-shopping-choice:A')), false);
});

test('a tab that hears another tab lost the open list says so too', async t => {
  const { env, api } = await sharedSetup(t);
  const other = env.bridge();
  other.activate('A');
  api.choose('list-1');
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'restfest-shopping-choice:A' }));
  assert.equal(other.lists().open?.id, 'list-1', 'the other tab follows the choice');
  env.access.delete('list-1:A');
  await api.refresh();
  await tick();
  assert.match(api.takeNotice(), /Bos lista/);
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'restfest-shopping-lists:A' }));
  assert.equal(other.lists().open, null);
  assert.match(other.takeNotice(), /inte längre tillgång till Bos lista/);
});

test('a name the owner gives the list arrives with the next sync and is used in messages', async t => {
  const { env, api } = await sharedSetup(t);
  api.choose('list-1');
  await api.refresh();
  env.titles.set('list-1', 'Stugan');
  await api.refresh();
  assert.equal(api.lists().open.title, 'Stugan');
  assert.equal(api.lists().shared[0].title, 'Stugan');
  env.access.delete('list-1:A');
  await api.refresh();
  await tick();
  assert.match(api.takeNotice(), /inte längre tillgång till Stugan\./);
});

test('an icon the owner picks arrives with the next sync', async t => {
  const { env, api } = await sharedSetup(t);
  api.choose('list-1');
  await api.refresh();
  assert.equal(api.lists().open.icon, 'shopping-basket');
  let announced = 0;
  document.addEventListener('restfest:shopping-lists', () => announced++);
  env.icons.set('list-1', 'leaf');
  await api.refresh();
  assert.ok(announced > 0);
  assert.equal(api.lists().open.icon, 'leaf');
  assert.equal(api.lists().shared[0].icon, 'leaf');
  assert.equal(JSON.parse(env.storage.getItem('restfest-shopping-lists:A')).shared[0].icon, 'leaf', 'and is kept for the next visit');
});

test('a description the owner writes arrives with the next sync, and goes when they take it away', async t => {
  const { env, api } = await sharedSetup(t);
  api.choose('list-1');
  await api.refresh();
  assert.equal(api.lists().open.description ?? null, null);
  let announced = 0;
  document.addEventListener('restfest:shopping-lists', () => announced++);
  env.descriptions.set('list-1', 'Till stugan.\nHandla på fredag.');
  await api.refresh();
  assert.ok(announced > 0);
  assert.equal(api.lists().open.description, 'Till stugan.\nHandla på fredag.');
  assert.equal(JSON.parse(env.storage.getItem('restfest-shopping-lists:A')).shared[0].description, 'Till stugan.\nHandla på fredag.', 'and is kept for the next visit');
  env.descriptions.delete('list-1');
  await api.refresh();
  assert.equal(api.lists().open.description, null);
});

test('editing the own list shows at once, before the next index refresh', async t => {
  const { api } = await sharedSetup(t);
  let announced = 0;
  document.addEventListener('restfest:shopping-lists', () => announced++);
  api.edited(null, { title: 'Hemma', icon: 'house', description: 'Det vi alltid köper.' });
  assert.equal(api.lists().own.title, 'Hemma');
  assert.equal(api.lists().own.icon, 'house');
  assert.equal(api.lists().own.description, 'Det vi alltid köper.');
  assert.ok(announced > 0);
  api.edited(null, { title: null, icon: 'house', description: null });
  assert.equal(api.lists().own.title, null);
  assert.equal(api.lists().own.description, null);
});

// Several lists of one's own (supabase/migrations/…_several_shopping_lists.sql): the main list is the
// own list above; the others open and sync like shared lists, with the visitor as their owner.
async function ownedSetup(t) {
  const { env, api } = await sharedSetup(t);
  env.server.set('party', [item('cake')]);
  env.access.set('party:A', 'owner');
  env.titles.set('party', 'Fest');
  await api.refreshLists();
  return { env, api };
}

test('another list of the visitor\'s own opens with its own copy, and they own it', async t => {
  const { env, api } = await ownedSetup(t);
  assert.deepEqual(api.lists().extra, [{ id: 'party', title: 'Fest', icon: 'shopping-basket', description: null, members: 0 }]);
  assert.equal(api.lists().shared.length, 1, 'shared lists stay apart');
  assert.equal(api.choose('party'), true);
  await api.refresh();
  assert.deepEqual(env.shown().map(item => item.id), ['cake']);
  assert.equal(api.lists().open.role, 'owner');
  assert.equal(api.lists().open.title, 'Fest');
  assert.equal(api.readOnly(), false);
  env.change(api, [{ kind: 'add', id: 'balloons', item: item('balloons') }]);
  await api.refresh();
  assert.deepEqual(env.server.get('party').map(item => item.id), ['cake', 'balloons']);
  assert.deepEqual(env.server.get('A').map(item => item.id), ['own'], 'the main list is untouched');
  assert.ok(env.keys().some(key => key.startsWith('restfest-shopping:A/party:')));
});

test('an index saved before there were several lists still reads', async t => {
  const { env, api } = await sharedSetup(t);
  env.storage.setItem('restfest-shopping-lists:A', JSON.stringify({ own: { id: 'main', title: null, members: 0 }, shared: [] }));
  assert.deepEqual(api.lists().extra, []);
  assert.equal(api.choose('party'), false);
});

test('a list the visitor makes opens at once, before the index is refreshed', async t => {
  const { env, api } = await sharedSetup(t);
  let announced = 0;
  document.addEventListener('restfest:shopping-lists', () => announced++);
  api.created({ id: 'new', title: 'Kalas', icon: 'cake', description: 'Lördag klockan 14.' });
  assert.ok(announced > 0);
  assert.deepEqual(api.lists().open, { id: 'new', title: 'Kalas', icon: 'cake', description: 'Lördag klockan 14.', members: 0, role: 'owner' });
  assert.equal(api.lists().extra[0].icon, 'cake');
  assert.deepEqual(env.shown(), []);
  env.access.set('new:A', 'owner');
  env.change(api, [{ kind: 'add', id: 'chips', item: item('chips') }]);
  await api.refresh();
  assert.deepEqual(env.server.get('new').map(item => item.id), ['chips']);
});

test('an index asked for before a list was made doesn\'t take the new list away', async t => {
  const { env, api } = await sharedSetup(t);
  // The answer to this request is on its way when the list is made.
  env.down(false);
  const stale = api.refreshLists();
  api.created({ id: 'new', title: 'Kalas' });
  await stale;
  await tick();
  assert.equal(api.lists().open?.id, 'new');
  assert.equal(api.takeNotice(), null);
  env.access.set('new:A', 'owner');
  await api.refreshLists();
  assert.deepEqual(api.lists().extra.map(list => list.id), ['new']);
});

test('deleting one of the visitor\'s lists drops it from the device and opens the main list', async t => {
  const { env, api } = await ownedSetup(t);
  api.choose('party');
  await api.refresh();
  env.down(true);
  env.change(api, [{ kind: 'add', id: 'late', item: item('late') }]);
  env.down(false);
  env.access.delete('party:A');
  api.left('party');
  assert.equal(api.lists().open, null);
  assert.deepEqual(api.lists().extra, []);
  assert.equal(api.takeNotice(), '', 'the page says what happened itself');
  assert.equal(env.keys().some(key => key.startsWith('restfest-shopping:A/party:')), false);
  await api.refresh();
  assert.deepEqual(env.shown().map(item => item.id), ['own']);
});

test('a list of their own deleted on another device leaves this one too, and says so', async t => {
  const { env, api } = await ownedSetup(t);
  api.choose('party');
  await api.refresh();
  env.access.delete('party:A');
  assert.equal(await api.refresh(), false);
  await tick();
  assert.equal(api.lists().open, null);
  assert.match(api.takeNotice(), /^Listan Fest finns inte längre\. Din egen lista visas i stället\.$/);
});

test('messages name the main list by its name when it has one', async t => {
  const { env, api } = await sharedSetup(t, 'viewer');
  api.edited(null, { title: 'Hemma', icon: 'shopping-basket' });
  api.choose('list-1');
  env.change(api, [{ kind: 'add', id: 'recipe-line', item: item('recipe-line') }]);
  assert.match(api.takeNotice(), /varorna lades till i Hemma\.$/);
  api.choose('list-1');
  env.access.delete('list-1:A');
  await api.refresh();
  await tick();
  assert.match(api.takeNotice(), /inte längre tillgång till Bos lista\. Hemma visas i stället\.$/);
});

test('editing another list of their own shows at once', async t => {
  const { api } = await ownedSetup(t);
  api.choose('party');
  api.edited('party', { title: 'Kalas', icon: 'cake', description: 'Lördag klockan 14.' });
  assert.equal(api.lists().extra[0].title, 'Kalas');
  assert.equal(api.lists().extra[0].icon, 'cake');
  assert.equal(api.lists().extra[0].description, 'Lördag klockan 14.');
  assert.equal(api.lists().open.title, 'Kalas');
  assert.equal(api.lists().open.icon, 'cake');
  assert.equal(api.lists().open.description, 'Lördag klockan 14.');
  assert.equal(api.lists().own?.description ?? null, null, 'the main list keeps its description');
  assert.equal(api.lists().own?.icon ?? 'shopping-basket', 'shopping-basket', 'the main list keeps its icon');
  assert.equal(api.lists().own?.title ?? null, null, 'the main list keeps its name');
});

test('changes queued for another list of their own are sent while the main list is open', async t => {
  const { env, api } = await ownedSetup(t);
  api.choose('party');
  env.down(true);
  env.change(api, [{ kind: 'add', id: 'offline', item: item('offline') }]);
  await api.refresh();
  api.choose(null);
  env.down(false);
  await api.refresh();
  await tick();
  assert.deepEqual(env.server.get('party').map(item => item.id), ['cake', 'offline']);
});

test('an index another tab asked for before a list was made doesn\'t take the new list away there', async t => {
  const { env, api } = await sharedSetup(t);
  const other = env.bridge();
  other.activate('A');
  const stale = other.refreshLists();
  api.created({ id: 'new', title: 'Kalas' });
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'restfest-shopping-lists:A' }));
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'restfest-shopping-choice:A' }));
  await stale;
  await tick();
  assert.equal(api.lists().open?.id, 'new');
  assert.equal(other.lists().open?.id, 'new');
  assert.deepEqual(api.lists().extra.map(list => list.id), ['new']);
  assert.equal(api.takeNotice(), null);
});
