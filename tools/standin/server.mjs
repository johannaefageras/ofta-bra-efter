// A stand-in for the Supabase project, for trying the site's account features in a browser without
// touching the real one: Auth, the three account tables, my_generated_recipes and the Edge Functions,
// all in memory and nothing like complete: just what the site calls. README.md, "Supabase and AI features".
//
//   node tools/standin/server.mjs [port]        (default 54399)
//   RESTFEST_SUPABASE_URL=http://localhost:54399 RESTFEST_PUBLISHABLE_KEY=sb_publishable_test \
//     npx @11ty/eleventy --serve --port 8765 --output=<a folder outside the project>
//
// POST /__control changes what it holds and how it behaves (see control() below): reset, add users,
// seed a recipe book, hide a generated recipe, make every call fail, or get a link like the ones in the mails.
// GET /__state shows what it holds, including every request it has received.
// "Fortsätt med Google" signs in google@example.se at once. Text messages aren't sent: each code is
// kept in `sms`, which GET /__state shows. Shopping lists, several per account and shared, work as the
// database's functions do (supabase/migrations/…_shared_shopping_lists.sql, …_several_shopping_lists.sql,
// …_shopping_list_icons.sql and …_shopping_list_descriptions.sql), with the limit on lists but not the others.
// Restreportern's interview (supabase/functions/interview) follows a fixed script of four turns, the
// last of them ready; POST /__control {interviewDelay: ms} makes each answer wait, so the waiting can be
// seen, and {stuckInterview: email} gives that account an interview with every answer used and nothing
// from home to cook with.
import { createServer } from 'node:http';
import { randomInt, randomUUID, randomBytes } from 'node:crypto';
import { applyShoppingChanges } from '../../lib/shopping-sync.js';
import { validateShoppingCopy } from '../../lib/shopping-copy.js';
import { listIcons } from '../../src/js/list-icons.js';
import { canFinish, publicInterview } from '../../supabase/functions/_shared/interview.ts';

const port = Number(process.argv[2] ?? 54399);
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
let state;
function reset() {
  state = {
    // email, or the number for an account without one → {id, email, password, confirmed, data, providers,
    // phone, pendingPhone}. Numbers are kept as "+46…".
    users: new Map(),
    tokens: new Map(),       // access token → the user's key in `users`
    profiles: new Map(),     // user id → {display_name, diets, avoid, servings, max_cooking_minutes, gender, birth_year}
    saved: [],               // {user_id, recipe_id, created_at}
    savedGenerated: [],      // {user_id, recipe_id, created_at}
    shopping: new Map(),     // list id → items, receipts and tombstones
    lists: new Map(),        // list id → {owner: user id, main: true for the account's main list, icon, description}
    titles: new Map(),       // list id → the name its owner gave it
    members: new Map(),      // list id → Map(user id → {role, since})
    invitations: new Map(),  // id → {list, role, code, created, expires, accepted, cancelled}
    bookOps: new Map(),      // user id → operation ids
    bookRemoved: new Map(),  // user id → removed recipe keys
    generated: new Map(),    // id → {recipe, image_status, image_path, hidden, created_at}
    shoppingCopies: new Map(), // random sharing code → detached display snapshot
    fail: false,             // true → every /rest and /functions call answers 503
    unsuitable: false,       // true → generate-recipe answers 422
    log: [],                 // [{method, path, auth, body}]
    mails: [],               // [{type, email}]
    sms: [],                 // [{type: 'sms' | 'phone_change', phone, code, used}]
    smsFail: false,          // true → sending a code fails, as when Twilio refuses
    interviews: new Map(),   // id → {id, user_id, status, messages, visitor_turns, brief, recipe_id}
    interviewDelay: 0,       // ms each interview answer waits
    deleted: []
  };
}
reset();
let clock = Date.now();
const now = () => new Date(clock += 1000).toISOString();

function addUser(email, password, { confirmed = true, name = '', providers = ['email'], phone = '' } = {}) {
  const user = { id: randomUUID(), email, password, confirmed, data: { display_name: name }, providers, phone, pendingPhone: '' };
  state.users.set(userKey(user), user);
  state.profiles.set(user.id, { display_name: name || null, diets: [], avoid: [], servings: null, max_cooking_minutes: null, gender: null, birth_year: null });
  return user;
}
const userKey = user => user.email || user.phone;
// Supabase keeps numbers without the "+" and answers with them so.
const bare = phone => (phone ?? '').replace(/^\+/, '');
const plus = phone => `+${bare(String(phone ?? ''))}`;
const byPhone = phone => [...state.users.values()].find(user => user.phone === phone);
const publicUser = user => ({
  id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email,
  email_confirmed_at: user.confirmed && user.email ? '2026-11-13T00:00:00Z' : null,
  phone: bare(user.phone), phone_confirmed_at: user.phone ? '2026-11-13T00:00:00Z' : null,
  new_phone: bare(user.pendingPhone),
  app_metadata: { provider: user.providers[0], providers: user.providers },
  user_metadata: user.data,
  identities: user.providers.map(provider => ({ id: randomUUID(), user_id: user.id, provider,
    identity_data: provider === 'phone' ? { phone: bare(user.phone) } : { email: user.email } })),
  created_at: '2026-11-13T00:00:00Z'
});
function session(user) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, email: user.email, phone: bare(user.phone), role: 'authenticated', aud: 'authenticated', exp, jti: randomUUID() })}.sig`;
  state.tokens.set(token, userKey(user));
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: randomUUID(), user: publicUser(user) };
}
const caller = req => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  const key = state.tokens.get(token);
  return key ? state.users.get(key) ?? null : null;
};
const authError = (code, message, status = 400) => [status, { code: status, error_code: code, msg: message }];
// "Sends" a code: keeps it where GET /__state shows it.
function text(type, phone) {
  state.sms.push({ type, phone, code: String(randomInt(0, 1e6)).padStart(6, '0'), used: false });
}

function recipeDoc(title) {
  return {
    title, shortName: title, description: `${title}, hopkokt av det som fanns.`, alt: title, categories: ['main'], tags: ['Vegetarian'],
    time: 30, timeLabel: '30 min', facts: [{ label: 'Förberedelse', value: '10 min' }, { label: 'Portioner', value: '2' }],
    pantryKeys: ['potatis'], ingredients: [{ items: [{ name: '800 g potatis', key: 'potatis' }, { name: '1 tsk salt', basic: true }] }],
    steps: ['Koka potatisen.', 'Servera.'], tips: [], sections: [], imagePrompt: 'Potatoes.'
  };
}

// Restreportern's lines, one per turn: the opening question, two more, and the wrap-up.
const interviewScript = [
  { reply: 'Hej, jag är Restreportern, och jag samlar på middagar som ingen har lagat än. Finns det något mer hemma som borde tas om hand?', short: 'Något mer att ta hand om?', suggestions: ['Nej, det är allt', 'Lite ris från igår'], wishes: '' },
  { reply: 'Gårdagens ris är guld. Får det kosta en tur till affären, eller lagar vi med det som finns?', short: 'Affären eller det som finns?', suggestions: ['Bara det som finns', 'En tur till affären går bra'], wishes: '' },
  { reply: 'Då håller vi oss hemma. Värmande eller med lite sting?', short: 'Värmande eller sting?', suggestions: ['Värmande', 'Sting'], wishes: 'Bara det som finns hemma.' },
  { reply: 'Då skriver jag ihop ett hett stekt ris med chorizo och purjolök.', short: '', suggestions: [], wishes: 'Bara det som finns hemma, gärna med sting.', ready: true },
];
const interviewTurns = 12;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function interview(user, body) {
  if (!user) return [401, { error: 'Logga in för att prata med Restreportern.' }];
  const mine = [...state.interviews.values()].filter(row => row.user_id === user.id);
  const shown = row => publicInterview(row, interviewTurns);
  if (body.action === 'load') {
    const row = mine.findLast(row => row.status !== 'done');
    return [200, { interview: row ? shown(row) : null }];
  }
  await wait(state.interviewDelay);
  if (body.action === 'start') {
    for (const row of mine) row.status = 'done';
    const turn = interviewScript[0];
    const pantry = (body.pantry ?? []).map(name => name[0].toUpperCase() + name.slice(1));
    const row = { id: randomUUID(), user_id: user.id, status: 'open', visitor_turns: 0, recipe_id: null,
      messages: [{ from: 'writer', text: turn.reply, short: turn.short, suggestions: turn.suggestions }], brief: { pantry, wishes: '' } };
    state.interviews.set(row.id, row);
    return [200, { interview: shown(row) }];
  }
  const row = state.interviews.get(body.id);
  if (!row || row.user_id !== user.id) return [404, { error: 'Intervjun finns inte.' }];
  if (row.status === 'done') return [409, { error: 'Intervjun är redan klar.' }];
  if (body.action === 'say') {
    const message = String(body.message ?? '').trim();
    if (!message) return [400, { error: 'Skriv något först.' }];
    if (row.visitor_turns >= interviewTurns) return [409, { error: 'Restreportern har fått alla svar den kan ta emot. Tryck på Skriv receptet nu.' }];
    const turn = interviewScript[Math.min(row.visitor_turns + 1, interviewScript.length - 1)];
    row.messages.push({ from: 'visitor', text: message }, { from: 'writer', text: turn.reply, short: turn.short, suggestions: turn.suggestions });
    row.visitor_turns++;
    row.brief = { pantry: [...new Set([...row.brief.pantry, 'Kokt ris'])], wishes: turn.wishes };
    return [200, { interview: shown(row), ready: Boolean(turn.ready) }];
  }
  if (body.action === 'finish') {
    if (!canFinish(row.brief)) return [400, { error: 'Berätta först om något du har hemma, så att receptet har något att utgå från.' }];
    await wait(state.interviewDelay * 2);
    const id = randomUUID();
    const recipe = recipeDoc('Het risfräs');
    state.generated.set(id, { recipe, image_status: 'pending', image_path: null, hidden: false, created_at: now() });
    state.savedGenerated.push({ user_id: user.id, recipe_id: id, created_at: now() });
    Object.assign(row, { status: 'done', recipe_id: id });
    return [200, { id, recipe, saved: true, saveFor: user.id }];
  }
  return [400, { error: 'Fel sorts anrop.' }];
}

async function handle(req, url, body) {
  const path = url.pathname;
  const q = url.searchParams;
  // Auth
  if (path === '/auth/v1/token' && q.get('grant_type') === 'password') {
    const user = state.users.get(body.email);
    if (!user || user.password !== body.password) return authError('invalid_credentials', 'Invalid login credentials');
    if (!user.confirmed) return authError('email_not_confirmed', 'Email not confirmed');
    return [200, session(user)];
  }
  if (path === '/auth/v1/token' && q.get('grant_type') === 'refresh_token') {
    const user = [...state.users.values()][0];
    return user ? [200, session(user)] : authError('refresh_token_not_found', 'Invalid Refresh Token');
  }
  if (path === '/auth/v1/signup') {
    if ((body.password ?? '').length < 8) return authError('weak_password', 'Password should be at least 8 characters', 422);
    // Like Supabase with mail confirmation on: the same answer whether or not the address is taken.
    const user = state.users.get(body.email) ?? addUser(body.email, body.password, { confirmed: false, name: body.data?.display_name ?? '' });
    state.mails.push({ type: 'signup', email: body.email, redirect: q.get('redirect_to') });
    return [200, { ...publicUser(user), email_confirmed_at: null, identities: user.confirmed ? [] : publicUser(user).identities }];
  }
  if (path === '/auth/v1/recover') { state.mails.push({ type: 'recovery', email: body.email, redirect: q.get('redirect_to') }); return [200, {}]; }
  if (path === '/auth/v1/resend') { state.mails.push({ type: 'resend', email: body.email }); return [200, {}]; }
  if (path === '/auth/v1/logout') return [204, null];
  // Sign-in by text message. Like Supabase, an unknown number gets a new account (unless create_user
  // is false), which counts as signed up once the code is typed.
  if (path === '/auth/v1/otp' && body.phone) {
    const phone = plus(body.phone);
    if (!/^\+\d{8,15}$/.test(phone)) return authError('validation_failed', 'Invalid phone number format (E.164 required)', 422);
    if (state.smsFail) return authError('sms_send_failed', 'Error sending sms OTP', 500);
    if (!byPhone(phone)) {
      if (body.create_user === false) return authError('otp_disabled', 'Signups not allowed for otp', 422);
      addUser('', null, { phone, name: body.data?.display_name ?? '', providers: ['phone'] });
    }
    text('sms', phone);
    return [200, {}];
  }
  // The code from a text: signs in (sms), or moves a number added on konto.html to the account (phone_change).
  if (path === '/auth/v1/verify' && ['sms', 'phone_change'].includes(body.type)) {
    const phone = plus(body.phone);
    const sent = state.sms.findLast(m => m.type === body.type && m.phone === phone);
    const user = body.type === 'sms' ? byPhone(phone) : [...state.users.values()].find(u => u.pendingPhone === phone);
    if (!sent || sent.used || sent.code !== body.token || !user) return authError('otp_expired', 'Token has expired or is invalid', 403);
    sent.used = true;
    if (body.type === 'phone_change') {
      user.phone = phone;
      user.pendingPhone = '';
      if (!user.providers.includes('phone')) user.providers.push('phone');
    }
    return [200, session(user)];
  }
  if (path === '/auth/v1/user') {
    const user = caller(req);
    if (!user) return authError('bad_jwt', 'invalid JWT', 403);
    if (req.method === 'PUT') {
      if (body.password != null) {
        if (body.password.length < 8) return authError('weak_password', 'Password should be at least 8 characters', 422);
        if (body.password === user.password) return authError('same_password', 'New password should be different', 422);
        user.password = body.password;
        if (!user.providers.includes('email')) user.providers.push('email');
      }
      if (body.email) state.mails.push({ type: 'email_change', email: body.email });
      if (body.phone) {
        const phone = plus(body.phone);
        const owner = byPhone(phone);
        if (owner && owner !== user) return authError('phone_exists', 'A user with this phone number has already been registered', 422);
        if (state.smsFail) return authError('sms_send_failed', 'Error sending sms OTP', 500);
        user.pendingPhone = phone;
        text('phone_change', phone);
      }
      if (body.data) Object.assign(user.data, body.data);
    }
    return [200, publicUser(user)];
  }
  // "Google": signs in google@example.se at once and returns to the site, as the real flow ends.
  if (path === '/auth/v1/authorize') {
    const user = state.users.get('google@example.se') ?? addUser('google@example.se', null, { name: 'Greta Google', providers: ['google'] });
    const s = session(user);
    const back = new URL(q.get('redirect_to'));
    back.hash = new URLSearchParams({ access_token: s.access_token, refresh_token: s.refresh_token, expires_in: '3600', expires_at: String(s.expires_at), token_type: 'bearer', type: 'signup' }).toString();
    return [302, null, { location: back.href }];
  }

  if (state.fail && (path.startsWith('/rest/') || path.startsWith('/functions/'))) return [503, { message: 'stand-in is down' }];
  const user = caller(req);

  // Tables
  const tables = { '/rest/v1/saved_recipes': state.saved, '/rest/v1/saved_generated_recipes': state.savedGenerated };
  if (tables[path]) {
    if (!user) return [401, { message: 'permission denied' }];
    const rows = tables[path];
    if (req.method === 'GET') return [200, rows.filter(row => row.user_id === user.id).sort((a, b) => b.created_at.localeCompare(a.created_at))];
    if (req.method === 'POST') {
      for (const item of [].concat(body)) {
        if (rows.some(row => row.user_id === user.id && row.recipe_id === item.recipe_id)) {
          if (!/ignore-duplicates/.test(req.headers.prefer ?? '')) return [409, { code: '23505', message: 'duplicate key' }];
          continue;
        }
        rows.push({ user_id: user.id, recipe_id: item.recipe_id, created_at: now() });
      }
      return [201, null];
    }
    if (req.method === 'DELETE') {
      // recipe_id=eq.<id> or recipe_id=in.(<id>,<id>)
      const filter = q.get('recipe_id') ?? '';
      const ids = filter.startsWith('in.') ? filter.slice(4, -1).split(',').map(id => id.replace(/^"|"$/g, '')) : [filter.replace(/^eq\./, '')];
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].user_id === user.id && ids.includes(rows[i].recipe_id)) rows.splice(i, 1);
      return [204, null];
    }
  }
  if (path === '/rest/v1/profiles') {
    if (!user) return [401, { message: 'permission denied' }];
    const profile = state.profiles.get(user.id);
    if (req.method === 'PATCH') {
      if ((body.avoid ?? []).length > 30) return [400, { code: '23514', message: 'violates check constraint' }];
      Object.assign(profile, body);
    }
    const row = { id: user.id, ...profile };
    return [200, /vnd\.pgrst\.object/.test(req.headers.accept ?? '') ? row : [row]];
  }
  if (path === '/rest/v1/rpc/my_generated_recipes') {
    if (!user) return [401, { message: 'permission denied' }];
    // ?select=id gives only those columns, as PostgREST does.
    const columns = q.get('select')?.split(',');
    return [200, state.savedGenerated.filter(row => row.user_id === user.id && !state.generated.get(row.recipe_id)?.hidden)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(row => { const g = state.generated.get(row.recipe_id); return { id: row.recipe_id, saved_at: row.created_at, title: g.recipe.title, description: g.recipe.description, time_label: g.recipe.timeLabel, categories: g.recipe.categories, tags: g.recipe.tags, image_status: g.image_status, image_path: g.image_path, promoted_as: null }; })
      .map(row => columns ? Object.fromEntries(columns.map(name => [name, row[name]])) : row)];
  }
  if (path === '/rest/v1/rpc/sync_shopping_list') {
    if (!user) return [401, { message: 'permission denied' }];
    if (!mainOf(user.id) && !body.changes?.length) return [200, []];
    return [200, applyShopping(ownList(user.id), body.changes ?? [])];
  }
  const rpc = path.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1];
  if (rpc && sharingCalls[rpc]) {
    if (!user) return pgError(401, '42501', 'permission denied');
    return sharingCalls[rpc](user, body);
  }
  if (path === '/rest/v1/rpc/sync_recipe_book') {
    if (!user) return [401, { message: 'permission denied' }];
    const receipts = state.bookOps.get(user.id) ?? new Set();
    const removed = state.bookRemoved.get(user.id) ?? new Set();
    for (const change of body.changes ?? []) {
      if (receipts.has(change.op)) continue;
      receipts.add(change.op);
      const key = change.kind + ':' + change.id;
      if (change.saved && change.import && removed.has(key)) continue;
      const rows = change.kind === 'generated' ? state.savedGenerated : state.saved;
      if (change.saved) {
        if (change.kind === 'generated' && (!state.generated.has(change.id) || state.generated.get(change.id).hidden)) continue;
        if (!rows.some(row => row.user_id === user.id && row.recipe_id === change.id)) rows.push({ user_id: user.id, recipe_id: change.id, created_at: now() });
        removed.delete(key);
      } else {
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].user_id === user.id && rows[i].recipe_id === change.id) rows.splice(i, 1);
        removed.add(key);
      }
    }
    state.bookOps.set(user.id, receipts); state.bookRemoved.set(user.id, removed);
    const generated = state.savedGenerated.filter(row => row.user_id === user.id && !state.generated.get(row.recipe_id)?.hidden).map(row => {
      const data = state.generated.get(row.recipe_id);
      return { id: row.recipe_id, saved_at: row.created_at, title: data.recipe.title, description: data.recipe.description, time_label: data.recipe.timeLabel, categories: data.recipe.categories, tags: data.recipe.tags, image_status: data.image_status, image_path: data.image_path };
    });
    return [200, { archive: state.saved.filter(row => row.user_id === user.id), generated, name: state.profiles.get(user.id)?.display_name, rejected: [], pendingGenerated: 0 }];
  }

  // Edge Functions
  if (path === '/functions/v1/shopping-copy') {
    if (req.method === 'POST') {
      try {
        const code = randomBytes(16).toString('base64url');
        state.shoppingCopies.set(code, validateShoppingCopy(body));
        return [200, { code }];
      } catch { return [400, { error: 'Listan är felaktig.' }]; }
    }
    if (req.method !== 'GET') return [405, { error: 'Fel sorts anrop.' }];
    const copy = state.shoppingCopies.get(q.get('code'));
    return copy ? [200, copy] : [404, { error: 'Listan finns inte. Be om en ny länk.' }];
  }
  if (path === '/functions/v1/interview') return interview(user, body);
  if (path === '/functions/v1/generate-recipe') {
    if (state.unsuitable) return [422, { error: 'Det som finns i kyllistan passar inte dina preferenser. Lägg till fler råvaror, eller ändra preferenserna på din profil.' }];
    const id = randomUUID();
    const recipe = recipeDoc(`Potatisfest ${state.generated.size + 1}`);
    state.generated.set(id, { recipe, image_status: 'pending', image_path: null, hidden: false, created_at: now() });
    if (user) state.savedGenerated.push({ user_id: user.id, recipe_id: id, created_at: now() });
    return [200, { id, recipe, saved: Boolean(user), saveFor: user?.id ?? null }];
  }
  if (path === '/functions/v1/get-recipe') {
    const g = state.generated.get(q.get('id'));
    if (!g || g.hidden) return [404, { error: 'Receptet finns inte.' }];
    return [200, { id: q.get('id'), createdAt: g.created_at, recipe: g.recipe, image: { status: g.image_status === 'pending' ? 'failed' : g.image_status, url: null }, promotedAs: null }];
  }
  if (path === '/functions/v1/recipe-image') return [200, { status: 'failed', url: null }];
  if (path === '/functions/v1/delete-account') {
    if (!user) return [401, { error: 'Du behöver vara inloggad.' }];
    state.deleted.push(userKey(user));
    state.users.delete(userKey(user));
    state.saved = state.saved.filter(row => row.user_id !== user.id);
    state.savedGenerated = state.savedGenerated.filter(row => row.user_id !== user.id);
    for (const [list, { owner }] of state.lists) if (owner === user.id) dropList(list);
    for (const members of state.members.values()) members.delete(user.id);
    return [200, { deleted: true }];
  }
  return [404, { message: `stand-in has no ${req.method} ${path}` }];
}

// A list, as apply_shopping_changes keeps it: the changes, then the items.
function applyShopping(id, changes) {
  const list = state.shopping.get(id) ?? { items: [], seen: new Set(), removed: new Set() };
  for (const change of changes) {
    if (list.seen.has(change.op)) continue;
    list.seen.add(change.op);
    if (change.kind === 'import' && list.removed.has(change.id)) continue;
    list.items = applyShoppingChanges(list.items, [change]);
    if (change.kind === 'remove') list.removed.add(change.id);
    if (change.kind === 'add') list.removed.delete(change.id);
  }
  state.shopping.set(id, list);
  return list.items;
}
const pgError = (status, code, message, hint = null) => [status, { code, message, hint, details: null }];
const mainOf = owner => [...state.lists].find(([, list]) => list.owner === owner && list.main)?.[0] ?? null;
const ownerOf = list => state.lists.get(list)?.owner ?? null;
function makeList(owner, main, title = null, icon = 'shopping-basket', description = null) {
  const list = randomUUID();
  state.lists.set(list, { owner, main, icon, description });
  state.members.set(list, new Map());
  if (title) state.titles.set(list, title);
  return list;
}
const ownList = owner => mainOf(owner) ?? makeList(owner, true);
function dropList(list) {
  for (const map of [state.lists, state.members, state.titles, state.shopping]) map.delete(list);
  for (const [id, invitation] of state.invitations) if (invitation.list === list) state.invitations.delete(id);
}
const roleOn = (list, id) => ownerOf(list) === id ? 'owner' : state.members.get(list)?.get(id)?.role ?? null;
const cleanTitle = value => String(value ?? '').replace(/\s+/g, ' ').trim() || null;
// As shopping_list_description() keeps it: each line's white space tidied, at most one empty line in a row.
const cleanDescription = value => String(value ?? '').replace(/\r\n?/g, '\n').split('\n')
  .map(line => line.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '') || null;
const longDescription = () => pgError(400, '22023', 'The description is too long.', 'description_long');
const iconOf = list => state.lists.get(list)?.icon ?? 'shopping-basket';
const descriptionOf = list => state.lists.get(list)?.description ?? null;
const knownIcon = icon => listIcons.some(known => known.name === icon);
const unknownIcon = () => pgError(400, '22023', 'Not one of the list icons.', 'icon_unknown');
const notOwner = () => pgError(403, '42501', 'Not the owner of this shopping list.', 'no_access');
const count = list => state.members.get(list)?.size ?? 0;
const nameOf = id => state.profiles.get(id)?.display_name ?? null;
const pending = invitation => !invitation.accepted && !invitation.cancelled && invitation.expires > Date.now();
const invitationFor = ({ code }) => [...state.invitations.values()].find(invitation => invitation.code === code) ?? null;
const sharingCalls = {
  sync_shared_shopping_list(user, { list, changes = [] }) {
    const role = roleOn(list, user.id);
    if (!role) return pgError(403, '42501', 'No access to this shopping list.', 'no_access');
    return [200, { role, title: state.titles.get(list) ?? null, icon: iconOf(list), description: descriptionOf(list),
      items: applyShopping(list, role === 'viewer' ? [] : changes) }];
  },
  my_shopping_lists(user) {
    const own = mainOf(user.id);
    return [200, {
      own: own ? { id: own, title: state.titles.get(own) ?? null, icon: iconOf(own), description: descriptionOf(own), members: count(own) } : null,
      extra: [...state.lists].filter(([, list]) => list.owner === user.id && !list.main)
        .map(([id]) => ({ id, title: state.titles.get(id) ?? null, icon: iconOf(id), description: descriptionOf(id), members: count(id) })),
      shared: [...state.members].filter(([, members]) => members.has(user.id))
        .map(([id, members]) => ({ id, title: state.titles.get(id) ?? null, icon: iconOf(id), description: descriptionOf(id),
          role: members.get(user.id).role, owner: nameOf(ownerOf(id)) })),
    }];
  },
  // Without `icon`, as pages opened before icons call it: the basket. Without `description`, none.
  create_shopping_list(user, args) {
    const name = cleanTitle(args.title);
    const icon = 'icon' in args ? args.icon : 'shopping-basket';
    const description = cleanDescription(args.description);
    if (!name) return pgError(400, '22023', 'A list needs a name.', 'title_empty');
    if (name.length > 80) return pgError(400, '22023', 'The name is too long.', 'title_long');
    if (!knownIcon(icon)) return unknownIcon();
    if ([...(description ?? '')].length > 300) return longDescription();
    ownList(user.id);
    if ([...state.lists.values()].filter(list => list.owner === user.id).length >= 20) return pgError(400, 'P0001', 'Too many shopping lists.', 'lists_full');
    return [200, { id: makeList(user.id, false, name, icon, description), title: name, icon, description }];
  },
  // Without `description`, as pages opened before descriptions call it: the description stays.
  edit_shopping_list(user, args) {
    const { list: chosen, title: given, icon } = args;
    const title = cleanTitle(given);
    const description = cleanDescription(args.description);
    if (title?.length > 80) return pgError(400, '22023', 'The name is too long.', 'title_long');
    if (!knownIcon(icon)) return unknownIcon();
    if ([...(description ?? '')].length > 300) return longDescription();
    if (chosen && ownerOf(chosen) !== user.id) return notOwner();
    const list = chosen ?? ownList(user.id);
    if (!title && !state.lists.get(list).main) return pgError(400, '22023', 'A list needs a name.', 'title_empty');
    if (title) state.titles.set(list, title);
    else state.titles.delete(list);
    state.lists.get(list).icon = icon;
    if ('description' in args) state.lists.get(list).description = description;
    return [200, { title, icon, description: descriptionOf(list) }];
  },
  delete_shopping_list(user, { list }) {
    const found = state.lists.get(list);
    if (!found || found.owner !== user.id) return [204, null];
    if (found.main) return pgError(400, 'P0001', 'The main list can\'t be deleted.', 'main_list');
    dropList(list);
    return [204, null];
  },
  // Without `list`, the owner's functions mean the main list.
  shopping_list_sharing(user, { list: chosen }) {
    if (chosen && ownerOf(chosen) !== user.id) return notOwner();
    const list = chosen ?? mainOf(user.id);
    return [200, {
      members: [...(state.members.get(list) ?? new Map())].map(([id, { role, since }]) => ({ id, name: nameOf(id), role, since })),
      invitations: [...state.invitations].filter(([, invitation]) => invitation.list === list && pending(invitation))
        .map(([id, { role, created, expires }]) => ({ id, role, created_at: created, expires_at: new Date(expires).toISOString() })),
    }];
  },
  create_shopping_invitation(user, { list, access }) {
    if (!['editor', 'viewer'].includes(access)) return pgError(400, '22023', 'Invalid role.');
    if (list && ownerOf(list) !== user.id) return notOwner();
    const id = randomUUID();
    const invitation = { list: list ?? ownList(user.id), role: access, code: randomBytes(16).toString('base64url'),
      created: now(), expires: Date.now() + 7 * 86400000, accepted: null, cancelled: false };
    state.invitations.set(id, invitation);
    return [200, { id, role: access, code: invitation.code, expires_at: new Date(invitation.expires).toISOString() }];
  },
  shopping_invitation(user, args) {
    const invitation = invitationFor(args);
    if (!invitation) return [200, { status: 'invalid' }];
    const role = roleOn(invitation.list, user.id);
    const status = role === 'owner' ? 'own' : role ? 'member' : invitation.accepted ? 'used'
      : invitation.cancelled ? 'cancelled' : invitation.expires <= Date.now() ? 'expired' : 'pending';
    return [200, { status, role: invitation.role, owner: nameOf(ownerOf(invitation.list)), title: state.titles.get(invitation.list) ?? null,
      icon: iconOf(invitation.list), list: ['own', 'member'].includes(status) ? invitation.list : null }];
  },
  accept_shopping_invitation(user, args) {
    const invitation = invitationFor(args);
    if (!invitation) return pgError(400, 'P0001', 'No such invitation.', 'invalid');
    const role = roleOn(invitation.list, user.id);
    if (role) return [200, { list: invitation.list, role }];
    for (const [hint, ended] of [['used', invitation.accepted], ['cancelled', invitation.cancelled], ['expired', invitation.expires <= Date.now()]]) {
      if (ended) return pgError(400, 'P0001', `The invitation is ${hint}.`, hint);
    }
    state.members.get(invitation.list).set(user.id, { role: invitation.role, since: now() });
    invitation.accepted = user.id;
    return [200, { list: invitation.list, role: invitation.role }];
  },
  cancel_shopping_invitation(user, { invitation }) {
    const found = state.invitations.get(invitation);
    if (found && ownerOf(found.list) === user.id && pending(found)) found.cancelled = true;
    return [204, null];
  },
  set_shopping_member_role(user, { list = mainOf(user.id), member, access }) {
    if (!['editor', 'viewer'].includes(access)) return pgError(400, '22023', 'Invalid role.');
    const joined = ownerOf(list) === user.id ? state.members.get(list)?.get(member) : null;
    if (joined) joined.role = access;
    return [204, null];
  },
  remove_shopping_member(user, { list = mainOf(user.id), member }) {
    if (ownerOf(list) === user.id) state.members.get(list)?.delete(member);
    return [204, null];
  },
  rename_shopping_list(user, { list: chosen, new_title }) {
    if (chosen && ownerOf(chosen) !== user.id) return notOwner();
    const list = chosen ?? ownList(user.id);
    const title = cleanTitle(new_title);
    if (title?.length > 80) return pgError(400, '22023', 'The name is too long.', 'title_long');
    if (!title && !state.lists.get(list).main) return pgError(400, '22023', 'A list needs a name.', 'title_empty');
    if (title) state.titles.set(list, title);
    else state.titles.delete(list);
    return [200, { title }];
  },
  leave_shopping_list(user, { list }) {
    state.members.get(list)?.delete(user.id);
    return [204, null];
  },
};

function control(body) {
  if (body.reset) reset();
  for (const key of ['fail', 'unsuitable', 'smsFail', 'interviewDelay']) if (key in body) state[key] = body[key];
  if (body.stuckInterview) {
    const id = randomUUID();
    const messages = [];
    for (let turn = 0; turn < interviewTurns; turn++) {
      messages.push({ from: 'writer', text: 'Vad finns hemma i kväll?', short: 'Vad finns hemma?', suggestions: [] }, { from: 'visitor', text: 'Vet inte riktigt.' });
    }
    messages.push({ from: 'writer', text: 'Utan något hemifrån kan jag tyvärr inte skriva ett recept. Börja gärna en ny intervju när du har kollat i kylen.', short: '', suggestions: [] });
    state.interviews.set(id, { id, user_id: state.users.get(body.stuckInterview).id, status: 'open', messages, visitor_turns: interviewTurns, brief: { pantry: [], wishes: '' }, recipe_id: null });
  }
  for (const user of body.users ?? []) addUser(user.email, user.password, user);
  if (body.confirm) state.users.get(body.confirm).confirmed = true;
  for (const [email, ids] of Object.entries(body.saved ?? {})) for (const id of ids) state.saved.push({ user_id: state.users.get(email).id, recipe_id: id, created_at: now() });
  for (const [email, titles] of Object.entries(body.generated ?? {})) for (const title of titles) {
    const id = randomUUID();
    state.generated.set(id, { recipe: recipeDoc(title), image_status: 'pending', image_path: null, hidden: false, created_at: now() });
    state.savedGenerated.push({ user_id: state.users.get(email).id, recipe_id: id, created_at: now() });
  }
  // Hides generated recipes, as the owner does in the database: [title, …].
  for (const title of body.hide ?? []) for (const g of state.generated.values()) if (g.recipe.title === title) g.hidden = true;
  if (body.profile) Object.assign(state.profiles.get(state.users.get(body.profile.email).id), body.profile.values);
  // A link like the ones in the mails: lands on `to` signed in as `email`.
  if (body.link) {
    const s = session(state.users.get(body.link.email));
    const to = new URL(body.link.to);
    to.hash = new URLSearchParams({ access_token: s.access_token, refresh_token: s.refresh_token, expires_in: '3600', expires_at: String(s.expires_at), token_type: 'bearer', type: body.link.type ?? 'signup' }).toString();
    return { link: to.href };
  }
  return { ok: true };
}
// A list for GET /__state: {id, title, icon, description, members: {email: role}, items}.
function described(id) {
  const key = user => userKey([...state.users.values()].find(u => u.id === user) ?? { email: user });
  return { id, title: state.titles.get(id) ?? null, icon: iconOf(id), description: descriptionOf(id), members: Object.fromEntries([...state.members.get(id)].map(([member, { role }]) => [key(member), role])),
    items: state.shopping.get(id)?.items ?? [] };
}
function snapshot() {
  // Keyed by email, or by number for an account without one.
  const byEmail = rows => Object.fromEntries([...state.users.values()].map(user => [userKey(user), rows.filter(row => row.user_id === user.id).map(row => row.recipe_id)]));
  return {
    users: [...state.users.values()].map(({ email, confirmed, password, providers, data, phone, pendingPhone }) => ({ email, confirmed, password, providers, data, phone, pendingPhone })),
    saved: byEmail(state.saved), savedGenerated: byEmail(state.savedGenerated),
    // Each account's main list: its items, and its name and who is on it.
    shopping: Object.fromEntries([...state.users.values()].map(user => [userKey(user), state.shopping.get(mainOf(user.id))?.items ?? []])),
    lists: Object.fromEntries([...state.users.values()].filter(user => mainOf(user.id)).map(user => [userKey(user), described(mainOf(user.id))])),
    // Each account's other lists, oldest first.
    extra: Object.fromEntries([...state.users.values()].map(user => [userKey(user),
      [...state.lists].filter(([, list]) => list.owner === user.id && !list.main).map(([id]) => described(id))])),
    profiles: Object.fromEntries([...state.users.values()].map(user => [userKey(user), state.profiles.get(user.id)])),
    generated: [...state.generated.entries()].map(([id, g]) => ({ id, title: g.recipe.title })),
    mails: state.mails, sms: state.sms, deleted: state.deleted, log: state.log
  };
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'access-control-expose-headers': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch {}
  let status, payload, headers = {};
  if (url.pathname === '/__control') [status, payload] = [200, control(body)];
  else if (url.pathname === '/__state') [status, payload] = [200, snapshot()];
  else {
    state.log.push({ method: req.method, path: url.pathname + url.search, auth: Boolean(req.headers.authorization && caller(req)), body });
    [status, payload, headers = {}] = await handle(req, url, body);
  }
  res.writeHead(status, { ...cors, 'content-type': 'application/json', ...headers });
  res.end(payload == null ? '' : JSON.stringify(payload));
}).listen(port, () => console.log(`stand-in on http://localhost:${port}`));
