// Account-scoped local copies and an outbox. account.js calls activate whenever sign-in changes;
// app.js records each user action synchronously before saving its browser copy.
//
// A signed-in visitor has their main list, may have made more lists of their own, and may be on lists
// others have shared with them (supabase/migrations/…_shared_shopping_lists.sql and
// …_several_shopping_lists.sql). One of them is open at a time, the same one in every tab, since app.js
// keeps the open list in one localStorage copy. Each list has its own cache and outbox, under
// `restfest-shopping:<user>:` for the main list and `restfest-shopping:<user>/<list>:` for any other.
// Changes queued for a list that is no longer open are still sent on the next refresh. A list the
// server says the visitor can no longer reach, or that is gone, is dropped from the device, unsent
// changes included, and the main list opens instead.
import { applyShoppingChanges, shoppingStorage, shoppingSync } from './shopping-sync.js';

export function createShoppingAccount({ client, currentUser }) {
  const ownerKey = 'restfest-shopping-owner';
  const guestKey = 'restfest-shopping-guest';
  // {own: {id, title, icon, description, members} | null, extra: [{id, title, icon, description, members}],
  // shared: [{id, title, icon, description, role, owner}]}, as my_shopping_lists() last said: the main
  // list, the visitor's other lists, and other people's. `title` is the name the owner gave the list, or
  // null; `icon` the one they picked (js/list-icons.js), which the page checks before it shows it;
  // `description` what they wrote about it, or null. An index saved before …_several_shopping_lists.sql
  // has no `extra`, one saved before …_shopping_list_icons.sql no icons, and one saved before
  // …_shopping_list_descriptions.sql no descriptions.
  const listsKey = id => `restfest-shopping-lists:${id}`;
  // The list that is open, or null for the main list.
  const choiceKey = id => `restfest-shopping-choice:${id}`;
  const empty = { own: null, extra: [], shared: [] };
  const copies = new Map();
  const syncs = new Map();
  let owner;
  let list = null;
  // The open shared list's entry, kept for its name: another tab may remove it from the index first.
  let opened = null;
  let sync;
  let timer;
  let retry = 0;
  let listsFetched = 0;
  let notice = null;
  let state = { phase: 'loading', pending: 0, durable: true };
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
  const scope = (id, target) => target ? `${id}/${target}` : id;
  const isOpen = (id, target) => owner === id && list === target && currentUser() === id;
  function indexOf(id) {
    const index = read(listsKey(id), empty);
    return { own: index.own ?? null, extra: Array.isArray(index.extra) ? index.extra : [], shared: Array.isArray(index.shared) ? index.shared : [] };
  }
  const lists = () => owner ? indexOf(owner) : { ...empty };
  // A list other than the main one, with the visitor's role on it.
  function entry(target, index = lists()) {
    const mine = index.extra.find(made => made.id === target);
    return mine ? { ...mine, role: 'owner' } : index.shared.find(shared => shared.id === target) ?? null;
  }
  const role = () => list ? entry(list)?.role ?? 'viewer' : 'owner';
  // Someone else may change the open list: it is shared with the visitor, or by them.
  function shared() {
    if (!list) return lists().own?.members > 0;
    const open = entry(list);
    return open?.role !== 'owner' || open.members > 0;
  }
  const announce = () => document.dispatchEvent(new Event('restfest:shopping-lists'));
  function status(next) {
    state = next;
    document.dispatchEvent(new Event('restfest:shopping-sync'));
  }
  function schedule(delay = 200) {
    clearTimeout(timer);
    if (!owner || document.hidden || !navigator.onLine) return;
    timer = setTimeout(refresh, delay);
  }
  // Signed in, the request is bound to this exact session: a sign-in in another tab cannot redirect
  // an in-flight operation to that other account by replacing the client's default token.
  async function rpc(id, name, body) {
    const { data, error } = await (await client()).auth.getSession();
    const session = data?.session;
    if (error || session?.user.id !== id || owner !== id || currentUser() !== id) throw new Error('Shopping session changed');
    const meta = document.querySelector('meta[name="restfest-account"]');
    return fetch(`${meta.content}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: meta.dataset.key, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
  }
  function storageFor(id, target) {
    const key = scope(id, target);
    let storage = copies.get(key);
    if (!storage) { storage = shoppingStorage(localStorage, key); copies.set(key, storage); }
    return storage;
  }
  function syncFor(id, target) {
    const key = scope(id, target);
    if (syncs.has(key)) return syncs.get(key);
    const engine = shoppingSync({
      storage: storageFor(id, target),
      active: () => owner === id && currentUser() === id,
      status: next => { if (isOpen(id, target)) status(next); },
      show: items => { if (isOpen(id, target)) setShoppingItems(items); },
      lock: task => navigator.locks
        ? navigator.locks.request(`restfest-shopping:${key}`, { ifAvailable: true }, lock => lock ? task() : false)
        : task(),
      async remote(changes) {
        if (!target) {
          const response = await rpc(id, 'sync_shopping_list', { changes });
          if (!response.ok) throw new Error('Shopping sync unavailable');
          const items = await response.json();
          if (!Array.isArray(items)) throw new Error('Invalid shopping list');
          return items;
        }
        const response = await rpc(id, 'sync_shared_shopping_list', { list: target, changes });
        if (response.status === 403) {
          const problem = await response.json().catch(() => null);
          // After the engine has finished with this attempt.
          if (problem?.hint === 'no_access') setTimeout(() => lose(id, target), 0);
          throw new Error('No access to the shopping list');
        }
        if (!response.ok) throw new Error('Shopping sync unavailable');
        const data = await response.json();
        if (!Array.isArray(data?.items) || !['owner', 'editor', 'viewer'].includes(data.role)
          || (data.title != null && typeof data.title !== 'string')
          || (data.icon != null && typeof data.icon !== 'string')
          || (data.description != null && typeof data.description !== 'string')) throw new Error('Invalid shopping list');
        note(id, target, { role: data.role, title: data.title ?? null, icon: data.icon ?? null, description: data.description ?? null });
        return data.items;
      },
    });
    syncs.set(key, engine);
    return engine;
  }
  // A list's role, name, icon and description as its last sync gave them: the page changes with them.
  // The visitor's own lists only ever change name, icon and description.
  function note(id, target, { role: next, title, icon, description }) {
    if (owner !== id) return;
    const index = lists();
    const mine = index.extra.find(made => made.id === target);
    const known = mine ?? index.shared.find(shared => shared.id === target);
    if (!known || ((known.title ?? null) === title && (known.icon ?? null) === icon
      && (known.description ?? null) === description && (mine || known.role === next))) return;
    known.title = title;
    known.icon = icon;
    known.description = description;
    if (!mine) known.role = next;
    if (list === target) opened = entry(target, index);
    write(listsKey(id), index);
    announce();
  }
  // Shows the open list and starts syncing it.
  function open() {
    opened = list ? entry(list) : null;
    sync = syncFor(owner, list);
    retry = 0;
    write(ownerKey, scope(owner, list));
    setShoppingItems(sync.items());
    const storage = storageFor(owner, list);
    status({ phase: 'loading', pending: storage.pending().length, durable: storage.durable() });
    announce();
    schedule(0);
  }
  // The remembered choice, if it is still one of the visitor's lists.
  function chosen(id) {
    const target = read(choiceKey(id), null);
    return typeof target === 'string' && entry(target, indexOf(id)) ? target : null;
  }
  // Another tab opened a different list: open the same one here. If that tab found the open list gone,
  // this one says so too.
  function follow() {
    if (!owner || currentUser() !== owner || chosen(owner) === list) return;
    if (list && !entry(list)) {
      lose(owner, list, opened);
      return;
    }
    list = chosen(owner);
    open();
  }
  function forgetList(id, target) {
    const prefix = `restfest-shopping:${scope(id, target)}:`;
    const keys = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      keys.forEach(key => localStorage.removeItem(key));
    } catch {}
    copies.delete(scope(id, target));
    syncs.delete(scope(id, target));
    const index = indexOf(id);
    if (entry(target, index)) {
      write(listsKey(id), { ...index, extra: index.extra.filter(made => made.id !== target),
        shared: index.shared.filter(shared => shared.id !== target) });
    }
  }
  // The server says this visitor is no longer on the list: removed by its owner, or the owner deleted
  // it or their account. Changes they made after that never reach it. `known` is the list's entry, for
  // its name in the message.
  function lose(id, target, known = entry(target) ?? (target === list ? opened : null), message) {
    if (owner !== id) return;
    const mine = known?.role === 'owner' || lists().extra.some(made => made.id === target);
    forgetList(id, target);
    if (list === target) {
      notice = message ?? (mine
        ? `Listan ${listName(known)} finns inte längre. ${home(true)} visas i stället.`
        : `Du har inte längre tillgång till ${listName(known)}. ${home(true)} visas i stället.`);
      list = null;
      write(choiceKey(id), null);
      open();
    } else announce();
  }
  const listName = shared => shared?.title || (shared?.owner ? `${shared.owner}s lista` : 'den delade listan');
  // The main list in a message: by its name, else "din egen lista".
  const home = (start = false) => lists().own?.title || (start ? 'Din egen lista' : 'din egen lista');
  // A list the visitor can only read takes no changes: what they add goes to their main list, which opens.
  function writable() {
    follow();
    if (!owner || role() !== 'viewer') return;
    const from = entry(list);
    list = null;
    write(choiceKey(owner), null);
    open();
    notice = `Du kan bara läsa ${listName(from)}, så varorna lades till i ${home()}.`;
    announce();
  }
  async function refreshLists(force = false) {
    const id = owner;
    if (!id || (!force && Date.now() - listsFetched < 30000)) return false;
    listsFetched = Date.now();
    // The index as it was when asked for. If it changes meanwhile, in this tab or another (a list made,
    // renamed or left), the answer may not have the change yet: the next refresh asks again.
    const asked = JSON.stringify(indexOf(id));
    try {
      const response = await rpc(id, 'my_shopping_lists', {});
      if (!response.ok) throw new Error('Shopping lists unavailable');
      const index = await response.json();
      if (owner !== id || !Array.isArray(index?.shared)) return false;
      if (JSON.stringify(indexOf(id)) !== asked) { listsFetched = 0; return false; }
      const before = indexOf(id);
      const fresh = { own: index.own ?? null, extra: Array.isArray(index.extra) ? index.extra : [], shared: index.shared };
      write(listsKey(id), fresh);
      for (const gone of before.extra) {
        if (!fresh.extra.some(made => made.id === gone.id)) lose(id, gone.id, { ...gone, role: 'owner' });
      }
      for (const gone of before.shared) {
        if (!fresh.shared.some(shared => shared.id === gone.id)) lose(id, gone.id, gone);
      }
      if (JSON.stringify(before) !== JSON.stringify(indexOf(id))) announce();
      return true;
    } catch {
      listsFetched = 0;
      return false;
    }
  }
  async function refresh() {
    clearTimeout(timer);
    const id = owner;
    const current = sync;
    if (!id || currentUser() !== id) return false;
    if (!navigator.onLine) {
      status({ ...state, phase: 'waiting' });
      return false;
    }
    refreshLists();
    // Changes left in lists that are no longer open, sent quietly.
    for (const target of [null, ...lists().extra.map(made => made.id), ...lists().shared.map(shared => shared.id)]) {
      if (target !== list && storageFor(id, target).pending().length) syncFor(id, target).refresh();
    }
    const ok = await current.refresh();
    if (owner !== id || sync !== current || currentUser() !== id) return false;
    retry = ok ? 0 : Math.min(retry + 1, 5);
    // Open, visible pages pick up changes from another device: every 5 seconds on a list someone
    // else uses too, else every 15. Failed attempts back off to a minute.
    schedule(ok ? (shared() ? 5000 : 15000) : [2000, 5000, 15000, 30000, 60000][retry - 1]);
    return ok;
  }
  function activate(id) {
    id ||= null;
    if (owner === id) return;
    clearTimeout(timer);
    const previous = read(ownerKey, null);
    // One-time adoption of lists made before account syncing existed.
    if (!previous) write(guestKey, [...(readShoppingItems() ?? new Map()).values()]);
    owner = id;
    retry = 0;
    listsFetched = 0;
    notice = null;
    if (!id) {
      sync = null;
      list = null;
      // A signed-out browser's current list is authoritative; leaving an account restores its
      // separate guest list, never the preceding account's private list.
      const items = previous === 'guest' ? [...(readShoppingItems() ?? new Map()).values()] : read(guestKey, []);
      write(ownerKey, 'guest');
      setShoppingItems(items);
      announce();
      return;
    }
    list = chosen(id);
    // Only guest items are imported, and into the visitor's own list, which then opens. Cached account
    // snapshots are never re-imported on page loads, which would resurrect items removed on another
    // device. Import also preserves remote checks.
    if (!previous || previous === 'guest') {
      const guest = read(guestKey, []);
      if (guest.length) {
        list = null;
        write(choiceKey(id), null);
      }
      syncFor(id, null).change(guest.map(item => ({ kind: 'import', id: item.id, item })));
      write(guestKey, []);
    }
    open();
    refreshLists(true);
  }
  window.addEventListener('online', () => { schedule(0); });
  window.addEventListener('offline', () => { if (owner) status({ ...state, phase: 'waiting' }); });
  window.addEventListener('pageshow', () => { schedule(0); });
  window.addEventListener('focus', () => { schedule(0); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else schedule(0);
  });
  window.addEventListener('storage', event => {
    if (!owner) return;
    if (event.key === choiceKey(owner) || event.key === listsKey(owner) || event.key === null) follow();
    if (event.key === listsKey(owner)) announce();
    if (event.key === null || event.key?.startsWith(`restfest-shopping:${scope(owner, list)}:`)) {
      setShoppingItems(sync.items());
      if (event.key?.includes(':change:') && event.newValue !== null) schedule(500);
    }
  });
  return {
    activate,
    refresh,
    // Called only after delete-account succeeds. Ordinary sign-out retains this owner's outbox.
    discard() {
      clearTimeout(timer);
      const prefixes = [`restfest-shopping:${owner}:`, `restfest-shopping:${owner}/`];
      const keys = [listsKey(owner), choiceKey(owner)];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (prefixes.some(prefix => key?.startsWith(prefix))) keys.push(key);
        }
        keys.forEach(key => localStorage.removeItem(key));
      } catch {}
      for (const key of [...copies.keys()]) if (key === owner || key.startsWith(`${owner}/`)) { copies.delete(key); syncs.delete(key); }
      owner = null;
      list = null;
      sync = null;
      write(ownerKey, 'guest');
      setShoppingItems(read(guestKey, []));
      announce();
    },
    status: () => state,
    // The visitor's lists, and which is open: {own, extra, shared, open: {id, title, icon, description, role, …} | null}.
    // `open` is null while the main list is open, and for a signed-out visitor.
    lists: () => ({ ...lists(), open: list ? { ...(entry(list) ?? { id: list, owner: null }), role: role() } : null }),
    readOnly: () => Boolean(owner) && role() === 'viewer',
    // Opens a list by id, or the main list with null.
    choose(target) {
      target ||= null;
      if (!owner || currentUser() !== owner) return false;
      follow();
      if (target === list) return true;
      if (target && !entry(target)) return false;
      notice = null;
      list = target;
      write(choiceKey(owner), target);
      open();
      return true;
    },
    refreshLists: () => refreshLists(true),
    // After leaving a list, or deleting one of the visitor's own, on purpose: no message, just the
    // main list.
    left(target) {
      if (!owner) return;
      lose(owner, target, entry(target), '');
    },
    // A list the visitor has just made (js/shopping-lists.js): it opens, before the next index refresh.
    created({ id: target, title, icon, description }) {
      if (!owner || typeof target !== 'string') return;
      const index = lists();
      if (!entry(target, index)) index.extra.push({ id: target, title: title ?? null, icon: icon ?? null, description: description ?? null, members: 0 });
      write(listsKey(owner), index);
      notice = null;
      list = target;
      write(choiceKey(owner), target);
      open();
    },
    // One of the visitor's lists has a new name, icon and description (edit_shopping_list): the main
    // list when `target` is null. Shown before the next index refresh.
    edited(target, { title, icon, description }) {
      if (!owner) return;
      const index = lists();
      const look = { title: title ?? null, icon: icon ?? null, description: description ?? null };
      if (target) {
        const mine = index.extra.find(made => made.id === target);
        if (!mine) return;
        Object.assign(mine, look);
        if (list === target) opened = entry(target, index);
      } else if (index.own) Object.assign(index.own, look);
      else index.own = { id: null, ...look, members: 0 };
      write(listsKey(owner), index);
      announce();
    },
    // A one-time message for the shopping page, such as a lost list.
    takeNotice() { const message = notice; notice = null; return message; },
    // Before adding from a recipe: opens the main list if the open one can only be read.
    writable() { activate(currentUser()); writable(); },
    change(changes) {
      // The marker changes first when someone signs in or out in another tab.
      activate(currentUser());
      if (owner) {
        follow();
        if (role() === 'viewer') {
          changes = changes.filter(change => change.kind === 'add' || change.kind === 'import');
          if (!changes.length) return sync.items();
          writable();
        }
        const items = sync.change(changes);
        schedule();
        return items;
      }
      const items = applyShoppingChanges([...(readShoppingItems() ?? new Map()).values()], changes);
      write(guestKey, items);
      return items;
    },
  };
}
