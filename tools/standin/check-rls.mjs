// Runs the migrations in an in-memory Postgres (PGlite) with stand-ins for Supabase's auth schema and
// roles, then checks what each role can reach in the account tables: a visitor's own rows and nobody
// else's, nothing without a sign-in, the limits, and what deleting a user removes.
//
//   npm install --no-save @electric-sql/pglite     (once; it isn't one of the project's dependencies)
//   node tools/standin/check-rls.mjs
//
// Run it after changing anything in supabase/migrations/. It is the only check of the row level
// security that doesn't need the real project, so add to it when a table or a policy is added.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
const root = process.argv[2] ?? new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const db = new PGlite();
let failures = 0;
const check = (name, ok, detail) => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ' — ' + JSON.stringify(detail)}`); };

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema storage;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now());
  grant usage on schema public, auth to anon, authenticated, service_role;
  -- Supabase's default privileges: new tables and functions in public are open to all three roles.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`);
for (const file of readdirSync(`${root}/supabase/migrations`).filter(name => name.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(`${root}/supabase/migrations/${file}`, 'utf8'));
}
check('the migrations run', true);

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
await db.exec(`
  insert into auth.users values ('${A}', '{"display_name": "  Anna  "}'), ('${B}', '{"full_name": "${'x'.repeat(100)}"}');
  insert into generated_recipes (id, recipe) values
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{"title": "Gratäng", "description": "d", "timeLabel": "40 min", "categories": ["main"], "tags": ["Vegetarian"]}'),
    ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '{"title": "Dold", "description": "d", "timeLabel": "1 min", "categories": [], "tags": []}');
  update generated_recipes set hidden = true where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
`);
let r = await db.query(`select id, display_name from profiles order by id`);
check('a profile is made for each new user, name trimmed and cut to 80', r.rows.length === 2 && r.rows[0].display_name === 'Anna' && r.rows[1].display_name.length === 80, r.rows);

// Runs `sql` as a role, with `uid` as the signed-in user. Returns rows, or the error message.
async function as(role, uid, sql, params = []) {
  try {
    return await db.transaction(async tx => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
      await tx.exec(`set local role ${role}`);
      return (await tx.query(sql, params)).rows;
    });
  } catch (error) { return `ERROR: ${error.message}`; }
}
const denied = result => typeof result === 'string' && /permission denied|row-level security/.test(result);

// As A
r = await as('authenticated', A, `select id from profiles`);
check('A reads only their own profile', Array.isArray(r) && r.length === 1 && r[0].id === A, r);
r = await as('authenticated', A, `update profiles set diets = '{Vegan}', avoid = '{koriander}', servings = 2, display_name = 'A' returning id`);
check('A updates only their own profile', Array.isArray(r) && r.length === 1 && r[0].id === A, r);
r = await as('authenticated', A, `update profiles set servings = 3 where id = '${B}' returning id`);
check("A's update of B's profile changes nothing", Array.isArray(r) && r.length === 0, r);
for (const minutes of [15, 30, 45, null]) {
  r = await as('authenticated', A, `update profiles set max_cooking_minutes = $1 where id = '${A}' returning max_cooking_minutes`, [minutes]);
  check(`A can save the cooking-time preference ${minutes ?? 'no hurry'}`, Array.isArray(r) && r.length === 1 && r[0].max_cooking_minutes === minutes, r);
}
r = await as('authenticated', A, `update profiles set max_cooking_minutes = 15 where id = '${B}' returning id`);
check("A cannot change B's cooking-time preference", Array.isArray(r) && r.length === 0, r);
r = await as('authenticated', A, `update profiles set diets = '{Lactose free}' where id = '${A}' returning diets`);
check('A can save lactose-free as their only diet', Array.isArray(r) && JSON.stringify(r[0]?.diets) === '["Lactose free"]', r);
r = await as('authenticated', A, `update profiles set diets = '{Lactose free,Egg free,Gluten free,Dairy free,Nut free,Shellfish free,Soy free,Vegan,Vegetarian}' where id = '${A}' returning diets`);
check('A can save all nine diets', Array.isArray(r) && r[0]?.diets.length === 9, r);
r = await as('authenticated', A, `update profiles set id = '${B}' where id = '${A}'`);
check('A cannot change the id column', denied(r), r);
r = await as('authenticated', A, `insert into profiles (id) values ('33333333-3333-4333-8333-333333333333')`);
check('A cannot insert a profile', denied(r), r);
r = await as('authenticated', A, `delete from profiles where id = '${A}'`);
check('A cannot delete a profile', denied(r), r);
for (const [name, sql] of [
  ['an unknown diet', `update profiles set diets = '{Keto}'`],
  ['31 foods', `update profiles set avoid = array(select 'f' || g from generate_series(1, 31) g)`],
  ['the same diet many times over', `update profiles set diets = array(select 'Vegan' from generate_series(1, 10))`],
  ['13 portions', `update profiles set servings = 13`],
  ['an unsupported cooking time', `update profiles set max_cooking_minutes = 20`],
  ['a name of 81 characters', `update profiles set display_name = repeat('x', 81)`]
]) {
  r = await as('authenticated', A, sql);
  check(`the profile refuses ${name}`, typeof r === 'string' && /check constraint/.test(r), r);
}

// Gender and age (…_profile_gender_age.sql): the visitor's own to set, counted in schema stats, which
// only the owner reads (the dashboard).
r = await as('authenticated', A, `update profiles set gender = 'woman', birth_year = 1990 where id = '${A}' returning gender, birth_year`);
check('A can save gender and birth year', Array.isArray(r) && r.length === 1 && r[0].gender === 'woman' && r[0].birth_year === 1990, r);
r = await as('authenticated', A, `update profiles set gender = null, birth_year = null where id = '${A}' returning gender, birth_year`);
check('A can clear gender and birth year', Array.isArray(r) && r.length === 1 && r[0].gender === null && r[0].birth_year === null, r);
for (const [name, sql] of [
  ['an unknown gender', `update profiles set gender = 'female' where id = '${A}'`],
  ['birth year 1800', `update profiles set birth_year = 1800 where id = '${A}'`]
]) {
  r = await as('authenticated', A, sql);
  check(`the database refuses ${name}`, typeof r === 'string' && /check constraint/.test(r), r);
}
r = await as('authenticated', A, `update profiles set gender = 'man' where id = '${B}' returning id`);
check("A cannot change B's gender", Array.isArray(r) && r.length === 0, r);
for (const [role, uid] of [['anon', null], ['authenticated', A]]) {
  r = await as(role, uid, `select * from stats.users_by_gender`);
  check(`${role} cannot read the statistics`, denied(r), r);
}
{
  const year = new Date().getFullYear();
  await db.exec(`update profiles set gender = 'woman', birth_year = ${year - 36} where id = '${A}';
    update profiles set gender = null, birth_year = null where id = '${B}';`);
  r = (await db.query(`select gender, age_group, users::int from stats.users_by_gender_and_age`)).rows;
  check('the statistics count gender and age group together',
    JSON.stringify(r) === JSON.stringify([{ gender: 'Kvinna', age_group: '30–39', users: 1 }, { gender: 'Ej angivet', age_group: 'Ej angivet', users: 1 }]), r);
  r = (await db.query(`select age_group from stats.users_by_age`)).rows.map(row => row.age_group);
  check('the age groups come youngest first, unknown last', JSON.stringify(r) === '["30–39","Ej angivet"]', r);
  r = (await db.query(`select gender, users::int from stats.users_by_gender`)).rows;
  check('the genders come in the form\'s order, unknown last', JSON.stringify(r) === JSON.stringify([{ gender: 'Kvinna', users: 1 }, { gender: 'Ej angivet', users: 1 }]), r);
  await db.exec(`update profiles set gender = null, birth_year = null`);
}

r = await as('authenticated', A, `insert into saved_recipes (recipe_id) values ('01-rodbetspytt'), ('29-shakshuka') returning user_id`);
check('A hearts archive recipes; user_id defaults to A', Array.isArray(r) && r.length === 2 && r.every(row => row.user_id === A), r);
r = await as('authenticated', A, `insert into saved_recipes (user_id, recipe_id) values ('${B}', '01-rodbetspytt')`);
check("A cannot add to B's book", denied(r), r);
r = await as('authenticated', A, `insert into saved_recipes (recipe_id) values ('../etc/passwd')`);
check('an id of the wrong shape is refused', typeof r === 'string' && /check constraint/.test(r), r);
r = await as('authenticated', A, `update saved_recipes set recipe_id = 'x'`);
check('saved rows cannot be updated', denied(r), r);
r = await as('authenticated', A, `insert into saved_generated_recipes (recipe_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') returning recipe_id`);
check('A saves generated recipes', Array.isArray(r) && r.length === 2, r);
r = await as('authenticated', A, `insert into saved_generated_recipes (recipe_id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc')`);
check('a generated recipe that does not exist is refused', typeof r === 'string' && /foreign key/.test(r), r);
r = await as('authenticated', A, `select * from generated_recipes`);
check('A cannot read generated_recipes directly', (Array.isArray(r) && r.length === 0) || denied(r), r);
r = await as('authenticated', A, `select * from my_generated_recipes()`);
check('my_generated_recipes gives A their saved, non-hidden recipes with card fields', Array.isArray(r) && r.length === 1 && r[0].title === 'Gratäng' && r[0].time_label === '40 min' && JSON.stringify(r[0].tags) === '["Vegetarian"]' && r[0].image_status === 'pending', r);

// The functions a visitor can call that run with the owner's rights (the server's own, like ai_allow,
// are closed to visitors and not counted).
r = await db.query(`select proname, proconfig from pg_proc where pronamespace = 'public'::regnamespace and prosecdef
  and (has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute')) order by proname`);
check('a function that visitors can call with the owner\'s rights has an empty search path',
  r.rows.length >= 1 && r.rows.every(row => (row.proconfig ?? []).some(setting => /^search_path=("")?$/.test(setting))), r.rows);

// As B
r = await as('authenticated', B, `select * from saved_recipes`);
check("B sees none of A's hearts", Array.isArray(r) && r.length === 0, r);
r = await as('authenticated', B, `select * from saved_generated_recipes`);
check("B sees none of A's generated recipes", Array.isArray(r) && r.length === 0, r);
r = await as('authenticated', B, `delete from saved_recipes where user_id = '${A}' returning recipe_id`);
check("B's delete of A's hearts removes nothing", Array.isArray(r) && r.length === 0, r);
r = await as('authenticated', B, `select * from my_generated_recipes()`);
check('my_generated_recipes is empty for B', Array.isArray(r) && r.length === 0, r);

// Signed out
for (const sql of [`select * from profiles`, `select * from saved_recipes`, `select * from saved_generated_recipes`,
  `select * from my_generated_recipes()`, `insert into saved_recipes (user_id, recipe_id) values ('${A}', 'x')`]) {
  r = await as('anon', null, sql);
  check(`signed out is refused: ${sql.slice(0, 45)}`, denied(r), r);
}

// The server (generate-recipe) adds to a book with an explicit user_id.
r = await as('service_role', null, `insert into saved_generated_recipes (user_id, recipe_id) values ('${B}', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') returning user_id`);
check('the server can add a recipe to a book', Array.isArray(r) && r.length === 1, r);

// The limit
await db.exec(`insert into saved_recipes (user_id, recipe_id) select '${B}', 'r-' || g from generate_series(1, 999) g`);
r = await as('authenticated', B, `insert into saved_recipes (recipe_id) values ('number-1000') returning recipe_id`);
check('the 1000th recipe is accepted', Array.isArray(r) && r.length === 1, r);
r = await as('authenticated', B, `insert into saved_recipes (recipe_id) values ('number-1001')`);
check('the 1001st is refused', typeof r === 'string' && /recipe book is full/.test(r), r);
r = await as('authenticated', A, `insert into saved_recipes (recipe_id) values ('still-room') returning recipe_id`);
check("B's full book doesn't stop A", Array.isArray(r) && r.length === 1, r);

// Shopping list: isolated owners, delta writes, safe retries and imports from old browser lists.
let operation = 0;
const change = (kind, id, extra = {}) => ({ op: `99999999-9999-4999-8999-${String(++operation).padStart(12, '0')}`, kind, id, ...extra });
const shoppingItem = (id, checked = false) => ({ id, text: `Vara ${id}`, recipe: 'Middag', checked });
const shop = async (uid, changes = []) => {
  const result = await as('authenticated', uid, 'select public.sync_shopping_list($1::jsonb) as items', [JSON.stringify(changes)]);
  return Array.isArray(result) ? result[0].items : result;
};
const initial = change('add', 'a', { item: shoppingItem('a') });
r = await shop(A, [initial]);
check('A adds to their shopping list through the sync function', Array.isArray(r) && r.length === 1 && r[0].id === 'a', r);
r = await shop(B);
check('B cannot read A shopping items through the function', Array.isArray(r) && r.length === 0, r);
r = await as('authenticated', B, 'select * from public.shopping_list_items');
check('B cannot read A shopping items directly', denied(r), r);
r = await as('authenticated', B, `insert into public.shopping_list_items (list_id, id) select id, 'bad' from public.shopping_lists where owner_id = '${A}'`);
check('direct shopping writes, including another owner, are refused', denied(r), r);
r = await as('authenticated', A, 'select * from public.shopping_list_operations');
check('operation receipts are private to the sync function', denied(r), r);
r = await shop(A, [change('check', 'a', { checked: true })]);
check('A can check an item', Array.isArray(r) && r[0]?.checked === true, r);
r = await shop(A, [initial]);
check('replaying a lost response does not undo a later purchase', Array.isArray(r) && r[0]?.checked === true, r);
r = await shop(A, [change('import', 'a', { item: shoppingItem('a') })]);
check('a guest import preserves an existing purchase', Array.isArray(r) && r[0]?.checked === true, r);
r = await shop(A, [change('add', 'b', { item: shoppingItem('b') })]);
check('adding another item does not overwrite existing rows', Array.isArray(r) && r.length === 2 && r[0]?.checked === true, r);
await shop(A, [change('remove', 'a')]);
r = await shop(A, [change('check', 'a', { checked: false }), change('import', 'a', { item: shoppingItem('a') })]);
check('stale checks and imports cannot resurrect a removed item', Array.isArray(r) && r.length === 1 && r[0]?.id === 'b', r);
r = await shop(A, [change('add', 'a', { item: shoppingItem('a') })]);
check('explicitly adding a removed item brings it back', Array.isArray(r) && r.length === 2, r);
r = await shop(A, [change('add', 'z-last', { item: shoppingItem('z-last') }), change('add', 'a-after-z', { item: shoppingItem('a-after-z') })]);
check('a batch keeps insertion order rather than sorting ingredient ids', Array.isArray(r) && r.slice(-2).map(item => item.id).join() === 'z-last,a-after-z', r);
for (const bad of [null, {}, Array.from({ length: 101 }, () => initial), [change('check', 'a', { checked: 'yes' })], [change('bad', 'a')], [change('add', 'invalid', { item: { text: 'x' } })]]) {
  r = await as('authenticated', A, 'select * from public.sync_shopping_list($1::jsonb)', [JSON.stringify(bad)]);
  check('invalid shopping input is refused', typeof r === 'string' && r.startsWith('ERROR:'), r);
}
r = await shop(B, [change('add', 'b-only', { item: shoppingItem('b-only') })]);
check('B has an independent shopping list', Array.isArray(r) && r.length === 1 && r[0]?.id === 'b-only', r);
const manualId = 'manual:milk';
r = await shop(A, [change('add', manualId, { item: { id: manualId, text: '2 l mjölk', recipe: '', checked: false, note: 'Laktosfri' } })]);
check('a manual item stores its optional note without needing a recipe', r.find?.(item => item.id === manualId)?.note === 'Laktosfri', r);
await shop(A, [change('check', 'a', { checked: true }), change('edit', 'a', { fields: { note: 'Ekologisk' } })]);
const rename = change('edit', 'a', { fields: { customText: '3 dl grädde' } });
r = await shop(A, [rename]);
let edited = r.find?.(item => item.id === 'a');
check('an amount edit preserves source text, recipe, purchase and independently edited note', edited?.customText === '3 dl grädde' && edited?.text === 'Vara a' && edited?.recipe === 'Middag' && edited?.checked && edited?.note === 'Ekologisk', edited);
r = await shop(A, [change('edit', 'a', { fields: { customText: '4 dl grädde', note: '' } }), rename]);
edited = r.find?.(item => item.id === 'a');
check('notes can be cleared and replaying an old edit leaves the newer value intact', edited?.customText === '4 dl grädde' && edited?.note === '', edited);
await shop(A, [change('remove', manualId)]);
r = await shop(A, [change('edit', manualId, { fields: { note: 'Försenad ändring' } })]);
check('a stale edit cannot resurrect a deleted manual item', Array.isArray(r) && !r.some(item => item.id === manualId), r);
for (const fields of [null, [], { checked: false }, { text: 'replace source' }, { note: null }, { note: 'x'.repeat(501) }, { customText: 42 }, { customText: 'x'.repeat(4001) }]) {
  r = await shop(A, [change('edit', 'a', { fields })]);
  check('invalid edit fields cannot alter shopping data', typeof r === 'string' && r.startsWith('ERROR:'), r);
}
for (const details of [{ note: false }, { note: 'x'.repeat(501) }, { customText: null }]) {
  r = await shop(A, [change('add', 'invalid-details', { item: { ...shoppingItem('invalid-details'), ...details } })]);
  check('invalid details on newly added shopping items are refused', typeof r === 'string' && r.startsWith('ERROR:'), r);
}
r = await shop(B, [change('edit', 'a', { fields: { customText: 'Other user' } })]);
check('editing another owner row exposes or changes nothing', Array.isArray(r) && r.length === 1 && r[0].id === 'b-only', r);
for (const source of ['archive:01-rodbetspytt', 'generated:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']) {
  r = await shop(A, [change('add', 'source-test', { item: { ...shoppingItem('source-test'), source } })]);
  check('recipe identity survives adding and fetching shopping contributions', r.find?.(item => item.id === 'source-test')?.source === source, r);
  r = await shop(A, [change('check', 'source-test', { checked: true }), change('edit', 'source-test', { fields: { note: 'Behåll receptet' } })]);
  check('checking or editing a contribution preserves its recipe identity', r.find?.(item => item.id === 'source-test')?.source === source, r);
}
for (const source of [null, false, {}, 'javascript:alert(1)', 'archive:../../konto', 'generated:short']) {
  r = await shop(A, [change('add', 'invalid-source', { item: { ...shoppingItem('invalid-source'), source } })]);
  check('invalid recipe identities are refused', typeof r === 'string' && r.startsWith('ERROR:'), r);
}
r = await shop(A, [change('edit', 'source-test', { fields: { source: 'archive:another' } })]);
check('an ordinary item edit cannot silently move its recipe identity', typeof r === 'string' && r.startsWith('ERROR:'), r);
await db.query(`insert into public.shopping_list_items (list_id, id, text) select (select id from public.shopping_lists where owner_id = $1::uuid), 'large-' || n, 'Vara' from generate_series(1, 1001) n`, [B]);
r = await shop(B);
check('a large shopping list is returned as a complete JSON array', Array.isArray(r) && r.length === 1002, { length: r?.length });
for (const sql of ['select * from public.shopping_list_items', 'select * from public.shopping_list_operations', 'select * from public.sync_shopping_list()']) {
  r = await as('anon', null, sql);
  check('shopping data is inaccessible without a sign-in', denied(r), r);
}

// Both kinds of recipe-book entries use the same operation protocol and isolated snapshots.
const book = async (uid, changes = []) => {
  const result = await as('authenticated', uid, 'select public.sync_recipe_book($1::jsonb) as book', [JSON.stringify(changes)]);
  return Array.isArray(result) ? result[0].book : result;
};
let br = await book(A);
check('the recipe-book snapshot contains existing archive and visible generated recipes', Array.isArray(br.archive) && br.archive.length === 3 && br.generated.length === 1, br);
const archiveAdd = change('archive', 'sync-test', { saved: true });
br = await book(A, [archiveAdd]);
check('archive favorites sync through the book endpoint', br.archive?.some(row => row.recipe_id === 'sync-test'), br);
await book(A, [change('archive', 'sync-test', { saved: false })]);
br = await book(A, [archiveAdd, change('archive', 'sync-test', { saved: true, import: true })]);
check('retries and stale guest favorites cannot restore a removed archive recipe', !br.archive?.some(row => row.recipe_id === 'sync-test'), br);
br = await book(A, [change('archive', 'sync-test', { saved: true })]);
check('an explicit favorite can restore a deliberately removed recipe', br.archive?.some(row => row.recipe_id === 'sync-test'), br);
const genId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const generatedAdd = change('generated', genId, { saved: true });
await book(A, [generatedAdd]);
await book(A, [change('generated', genId, { saved: false })]);
br = await book(A, [generatedAdd, change('generated', genId, { saved: true, import: true })]);
check('generated recipes have the same safe retry and removal behavior', br.generated?.length === 0, br);
br = await book(A, [change('generated', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', { saved: true }), change('archive', 'after-hidden', { saved: true })]);
check('a hidden generated recipe is rejected without blocking other favorites', br.rejected?.[0]?.reason === 'missing' && br.archive?.some(row => row.recipe_id === 'after-hidden'), br);
const bBook = await book(B);
check('a different account receives none of A recipe-book changes', !bBook.archive?.some(row => row.recipe_id === 'sync-test'), bBook);
for (const sql of ['select * from public.recipe_book_operations', 'select * from public.recipe_book_removed', 'select * from public.generated_recipe_save_queue']) {
  const deniedResult = await as('authenticated', A, sql);
  check('book operation and recovery tables cannot be read directly', denied(deniedResult), deniedResult);
}
r = await as('anon', null, 'select public.sync_recipe_book()');
check('signed-out visitors cannot access the recipe-book sync endpoint', denied(r), r);
r = await as('authenticated', B, `select public.store_generated_recipe('{"title":"Not allowed"}', '{}', '${A}')`);
check('a browser cannot create server recipes for another user', denied(r), r);
let stored = await as('service_role', null, 'select public.store_generated_recipe($1::jsonb, $2::text[], $3::uuid) as recipe', [JSON.stringify({ title: 'Automatically saved' }), ['potatis'], A]);
const createdId = stored?.[0]?.recipe?.id;
check('server stores a generated recipe and its first save atomically', stored?.[0]?.recipe?.saved === true && Boolean(createdId), stored);
br = await book(A);
check('the automatically saved recipe is included on a fresh device', br.generated?.some(row => row.id === createdId), br);
// Force the initial save to fail because the book is full. Its queue must outlive the response.
await db.exec(`insert into public.generated_recipes (recipe) select '{"title":"Filler"}' from generate_series(1,999)`);
await db.exec(`insert into public.saved_generated_recipes (user_id, recipe_id) select '${B}', id from public.generated_recipes where recipe ->> 'title' = 'Filler'`);
stored = await as('service_role', null, 'select public.store_generated_recipe($1::jsonb, $2::text[], $3::uuid) as recipe', [JSON.stringify({ title: 'Retry me' }), ['potatis'], B]);
const pendingId = stored?.[0]?.recipe?.id;
check('a failed first auto-save retains a durable recovery record', stored?.[0]?.recipe?.saved === false && Boolean(pendingId), stored);
br = await book(B);
check('a full book reports its waiting generated recipe', br.pendingGenerated === 1, br.pendingGenerated);
br = await book(B, [change('generated', genId, { saved: false })]);
check('the next sync recovers the auto-save after room is made', br.pendingGenerated === 0 && br.generated?.some(row => row.id === pendingId), { pending: br.pendingGenerated, recovered: br.generated?.some(row => row.id === pendingId) });
stored = await as('service_role', null, 'select public.store_generated_recipe($1::jsonb, $2::text[], $3::uuid) as recipe', [JSON.stringify({ title: 'Cancel pending save' }), [], B]);
const cancelledId = stored?.[0]?.recipe?.id;
br = await book(B, [change('generated', cancelledId, { saved: false })]);
check('removing a pending generated recipe cancels its automatic retry', br.pendingGenerated === 0 && !br.generated?.some(row => row.id === cancelledId), { pending: br.pendingGenerated });
await db.query('insert into public.generated_recipe_save_queue (user_id, recipe_id) values ($1::uuid, $2::uuid)', [A, cancelledId]);
// Shared shopping lists (supabase/migrations/…_shared_shopping_lists.sql): a link invites one person to
// the owner's list as an editor or a viewer, and every call checks the caller's role on that list.
const D = '44444444-4444-4444-8444-444444444444', E = '55555555-5555-4555-8555-555555555555', F = '66666666-6666-4666-8666-666666666666';
await db.exec(`insert into auth.users values ('${D}', '{"display_name": "Dag"}'), ('${E}', '{}'), ('${F}', '{"display_name": "Frida"}')`);
// Runs `sql` (which names its result `r`) as `uid`, or signed out without one: {value} or {error: {code, hint}}.
async function attempt(uid, sql, params = []) {
  try {
    return { value: await db.transaction(async tx => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
      await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
      return (await tx.query(sql, params)).rows[0]?.r;
    }) };
  } catch (error) { return { error: { code: error.code, hint: error.hint, message: error.message } }; }
}
const invite = (uid, access) => attempt(uid, 'select public.create_shopping_invitation($1) as r', [access]);
// A link carries one code (…_short_invitation_links.sql).
const preview = (uid, link) => attempt(uid, 'select public.shopping_invitation($1) as r', [link.code]);
const accept = (uid, link) => attempt(uid, 'select public.accept_shopping_invitation($1) as r', [link.code]);
const sharedShop = (uid, list, changes = []) => attempt(uid, 'select public.sync_shared_shopping_list($1, $2::jsonb) as r', [list, JSON.stringify(changes)]);
const myLists = uid => attempt(uid, 'select public.my_shopping_lists() as r');
const sharing = uid => attempt(uid, 'select public.shopping_list_sharing() as r');
const refused = (result, hint) => result.error && (hint ? result.error.hint === hint : result.error.code === '42501');
const ids = items => (items ?? []).map(item => item.id).sort().join();

const aList = (await db.query(`select id from public.shopping_lists where owner_id = '${A}'`)).rows[0]?.id;
check('existing lists are each in a row of their own', Boolean(aList), aList);
let editorLink = (await invite(A, 'editor')).value;
check('the owner gets an invitation with a 22-character code', /^[A-Za-z0-9_-]{22}$/.test(editorLink?.code ?? '') && editorLink.role === 'editor' && !('secret' in editorLink), editorLink);
r = await db.query(`select count(*) as n from public.shopping_list_invitations where encode(secret_hash, 'escape') like '%' || $1 || '%'`, [editorLink.code]);
check('only the digest of the secret is stored', Number(r.rows[0].n) === 0, r.rows[0]);
for (const sql of ['select * from public.shopping_lists', 'select * from public.shopping_list_members', 'select * from public.shopping_list_invitations']) {
  r = await as('authenticated', A, sql);
  check('the sharing tables cannot be read directly, even by the owner', denied(r), r);
}
for (const sql of [`select public.create_shopping_invitation('editor') as r`, 'select public.my_shopping_lists() as r',
  `select public.accept_shopping_invitation('${editorLink.code}') as r`, `select public.sync_shared_shopping_list('${aList}') as r`]) {
  r = await attempt(null, sql);
  check('sharing needs a sign-in', refused(r) || /permission denied/.test(r.error?.message), r);
}
for (const [sql, params] of [['select public.apply_shopping_changes($1, $2, $3) as r', [aList, E, '[]']],
  ['select public.own_shopping_list($1) as r', [E]], ['select public.shopping_list_role($1, $2) as r', [aList, E]]]) {
  r = await attempt(E, sql, params);
  check('the internal list functions are out of the browser\'s reach', /permission denied/.test(r.error?.message ?? ''), r);
}
r = await preview(B, { code: editorLink.code.replace(/^./, c => c === 'A' ? 'B' : 'A') });
check('a code one letter off looks like no invitation at all', r.value?.status === 'invalid' && !r.value.owner, r);
r = await preview(B, { code: 'not a code' });
check('a malformed code says invalid', r.value?.status === 'invalid', r);
r = await accept(B, { code: 'A'.repeat(22) });
check('accepting an unknown code is refused', refused(r, 'invalid'), r);
r = await preview(B, editorLink);
check('the invited person sees who invited them and the role', r.value?.status === 'pending' && r.value.owner === 'A' && r.value.role === 'editor' && !r.value.list, r);
r = await preview(A, editorLink);
check('the owner opening their own link is told so', r.value?.status === 'own', r);
r = await accept(A, editorLink);
check('the owner cannot join their own list', r.value?.role === 'owner' && r.value.list === aList, r);
r = await accept(B, editorLink);
check('accepting joins the list with the offered role', r.value?.list === aList && r.value.role === 'editor', r);
r = await accept(D, editorLink);
check('the link works once: a second person is refused', refused(r, 'used'), r);
r = await accept(B, editorLink);
check('accepting again just opens the list', r.value?.list === aList && r.value.role === 'editor', r);
r = await myLists(B);
check('the list is among B\'s shared lists, with the owner\'s name', r.value?.shared?.length === 1 && r.value.shared[0].id === aList && r.value.shared[0].role === 'editor' && r.value.shared[0].owner === 'A', r);
r = await myLists(A);
check('the owner sees that one person is on their list', r.value?.own?.id === aList && Number(r.value.own.members) === 1 && r.value.shared.length === 0, r);
r = await sharing(A);
check('the owner sees who is on the list, and no invitation still waiting', r.value?.members?.length === 1 && r.value.members[0].id === B && r.value.members[0].role === 'editor' && r.value.invitations.length === 0, r);
r = await sharing(B);
check('an editor sees no one on a list of their own', r.value?.members?.length === 0, r);

// Names (…_shopping_list_titles.sql): set by the owner, seen by everyone on the list.
const nameList = (uid, title) => attempt(uid, 'select public.rename_shopping_list($1) as r', [title]);
r = await nameList(A, '  Stugan \n i   skogen ');
check('the owner names their list, its white space tidied', r.value?.title === 'Stugan i skogen', r);
r = await myLists(B);
check('people on the list see its name in their index', r.value?.shared?.[0]?.title === 'Stugan i skogen', r);
r = await sharedShop(B, aList);
check('and with every sync, for pages already open', r.value?.title === 'Stugan i skogen', r);
await nameList(B, 'Bos lista');
r = await myLists(A);
const bNamed = await myLists(B);
check('an editor names only their own list', r.value?.own?.title === 'Stugan i skogen' && bNamed.value?.own?.title === 'Bos lista', { a: r.value?.own, b: bNamed.value?.own });
r = await nameList(A, 'x'.repeat(81));
check('a name over 80 characters is refused', r.error?.hint === 'title_long', r);
r = await nameList(A, '   ');
const cleared = await myLists(A);
check('an empty name clears it', r.value?.title === null && cleared.value?.own?.title === null, { r, own: cleared.value?.own });
await nameList(A, 'Stugan');
const named = (await invite(A, 'viewer')).value;
r = await preview(E, named);
check('the invitation names the list', r.value?.status === 'pending' && r.value.title === 'Stugan', r);
await attempt(A, 'select public.cancel_shopping_invitation($1) as r', [named.id]);
r = await nameList(null, 'Utan konto');
check('naming a list needs a sign-in', /permission denied/.test(r.error?.message ?? ''), r);

const fromA = ids(await shop(A));
r = await sharedShop(B, aList);
check('the editor reads the owner\'s items', r.value?.role === 'editor' && ids(r.value.items) === fromA, r);
const fromB = change('add', 'from-b', { item: shoppingItem('from-b') });
r = await sharedShop(B, aList, [fromB, change('check', 'b', { checked: true }), change('edit', 'a', { fields: { note: 'Från B' } })]);
check('the editor adds, checks and edits', r.value?.items?.some(item => item.id === 'from-b'), r);
r = await shop(A);
check('the owner sees the editor\'s changes', r.some?.(item => item.id === 'from-b') && r.find(item => item.id === 'b')?.checked && r.find(item => item.id === 'a')?.note === 'Från B', r);
await shop(A, [change('remove', 'from-b')]);
r = await sharedShop(B, aList, [fromB]);
check('replaying the editor\'s lost add cannot bring back what the owner removed', !r.value?.items?.some(item => item.id === 'from-b'), r);
r = await sharedShop(B, aList, [change('add', 'from-b', { item: shoppingItem('from-b') })]);
check('the editor can add it again on purpose', r.value?.items?.some(item => item.id === 'from-b'), r);
r = await shop(B);
check('B\'s own list is untouched by the shared one', !r.some?.(item => item.id === 'from-b') && r.length === 1002, { length: r.length });
r = await sharedShop(B, aList, [{ op: 'not-a-uuid', kind: 'add', id: 'x' }]);
check('an editor\'s invalid change is refused like the owner\'s', Boolean(r.error) && !refused(r), r);

const viewerLink = (await invite(A, 'viewer')).value;
r = await accept(D, viewerLink);
check('a viewer joins with their role', r.value?.role === 'viewer', r);
r = await sharedShop(D, aList, [change('add', 'from-d', { item: shoppingItem('from-d') }), change('remove', 'a')]);
check('a viewer reads the list, and their changes are dropped', r.value?.role === 'viewer' && !r.value.items.some(item => item.id === 'from-d') && r.value.items.some(item => item.id === 'a'), r);
r = await sharedShop(E, aList);
check('someone not on the list gets nothing', refused(r) && r.error.hint === 'no_access', r);
r = await sharedShop(E, aList, [change('add', 'from-e', { item: shoppingItem('from-e') })]);
check('nor can they write to it', refused(r) && !(await shop(A)).some(item => item.id === 'from-e'), r);
r = await sharedShop(D, '00000000-0000-4000-8000-000000000000');
check('a list that doesn\'t exist is refused the same way', refused(r), r);

// Only the owner manages the list.
await attempt(B, 'select public.set_shopping_member_role($1, $2) as r', [D, 'editor']);
await attempt(B, 'select public.remove_shopping_member($1) as r', [D]);
r = await sharedShop(D, aList);
check('an editor can neither promote nor remove others', r.value?.role === 'viewer', r);
const waiting = (await invite(A, 'editor')).value;
await attempt(B, 'select public.cancel_shopping_invitation($1) as r', [waiting.id]);
r = await preview(E, waiting);
check('an editor cannot cancel the owner\'s invitations', r.value?.status === 'pending', r);
r = await invite(B, 'editor');
check('an editor\'s invitation is to their own list, never the shared one', r.value && (await preview(E, r.value)).value?.owner?.startsWith('xxx'), r);
r = await sharing(A);
check('the owner sees the waiting invitation, without its code', r.value?.invitations?.length === 1 && r.value.invitations[0].id === waiting.id && !('code' in r.value.invitations[0]) && r.value.members.length === 2, r);
await attempt(A, 'select public.cancel_shopping_invitation($1) as r', [waiting.id]);
r = await preview(E, waiting);
const cancelledAccept = await accept(E, waiting);
check('a cancelled invitation can\'t be accepted', r.value?.status === 'cancelled' && refused(cancelledAccept, 'cancelled'), { r, cancelledAccept });
const late = (await invite(A, 'viewer')).value;
await db.query(`update public.shopping_list_invitations set expires_at = now() - interval '1 minute' where id = $1`, [late.id]);
r = await preview(E, late);
const lateAccept = await accept(E, late);
check('an expired invitation can\'t be accepted', r.value?.status === 'expired' && refused(lateAccept, 'expired'), { r, lateAccept });
r = await invite(A, 'owner');
check('only the two roles can be offered', Boolean(r.error) && r.error.code === '22023', r);

// A downgrade, a removal and leaving take effect on the next request.
await attempt(A, 'select public.set_shopping_member_role($1, $2) as r', [B, 'viewer']);
r = await sharedShop(B, aList, [change('add', 'after-downgrade', { item: shoppingItem('after-downgrade') })]);
check('a downgraded editor can only read', r.value?.role === 'viewer' && !r.value.items.some(item => item.id === 'after-downgrade'), r);
await attempt(A, 'select public.set_shopping_member_role($1, $2) as r', [B, 'editor']);
await attempt(A, 'select public.remove_shopping_member($1) as r', [D]);
r = await sharedShop(D, aList);
check('a removed person loses access at once', refused(r), r);
r = await myLists(D);
check('and the list leaves their index', r.value?.shared?.length === 0, r);
r = await sharedShop(B, aList, [change('add', 'stays', { item: shoppingItem('stays') })]);
await attempt(B, 'select public.leave_shopping_list($1) as r', [aList]);
r = await sharedShop(B, aList);
check('someone who leaves loses access', refused(r), r);
r = await shop(A);
check('what they added stays on the list', r.some?.(item => item.id === 'stays'), r);

// Several lists (…_several_shopping_lists.sql): the list above is A's main list, and A makes more,
// each with a name, people and invitations of its own. The functions without a list still mean the
// main list, for pages opened before the migration.
const newList = (uid, title) => attempt(uid, 'select public.create_shopping_list($1) as r', [title]);
const dropList = (uid, list) => attempt(uid, 'select public.delete_shopping_list($1) as r', [list]);
const listSharing = (uid, list) => attempt(uid, 'select public.shopping_list_sharing($1::uuid) as r', [list]);
const inviteTo = (uid, list, access) => attempt(uid, 'select public.create_shopping_invitation($1::uuid, $2) as r', [list, access]);
const renameList = (uid, list, title) => attempt(uid, 'select public.rename_shopping_list($1::uuid, $2) as r', [list, title]);
const roleOn = (uid, list) => attempt(uid, 'select public.sync_shared_shopping_list($1) as r', [list]).then(result => result.value?.role ?? null);
for (const sql of [`select public.create_shopping_list('Fest') as r`, `select public.delete_shopping_list('${aList}') as r`,
  `select public.shopping_list_sharing('${aList}'::uuid) as r`, `select public.create_shopping_invitation('${aList}'::uuid, 'viewer') as r`]) {
  r = await attempt(null, sql);
  check('making, deleting and sharing a list need a sign-in', /permission denied/.test(r.error?.message ?? ''), r);
}
r = await newList(A, '  Fest \n på lördag ');
const party = r.value?.id;
check('an owner makes another list, its name tidied', Boolean(party) && party !== aList && r.value.title === 'Fest på lördag', r);
r = await newList(A, '   ');
check('a new list needs a name', r.error?.hint === 'title_empty', r);
r = await newList(A, 'x'.repeat(81));
check('of at most 80 characters', r.error?.hint === 'title_long', r);
r = await myLists(A);
check('the index keeps the main list as `own` and gives the others in `extra`', r.value?.own?.id === aList && r.value.extra?.length === 1
  && r.value.extra[0].id === party && r.value.extra[0].title === 'Fest på lördag' && Number(r.value.extra[0].members) === 0, r);
r = await sharedShop(A, party, [change('add', 'cake', { item: shoppingItem('cake') })]);
check('the owner syncs another list by its id', r.value?.role === 'owner' && r.value.title === 'Fest på lördag' && ids(r.value.items) === 'cake', r);
r = await shop(A);
check('the main list syncs as before, without the other list\'s items', !r.some?.(item => item.id === 'cake') && r.some?.(item => item.id === 'a'), r);

const partyLink = (await inviteTo(A, party, 'editor')).value;
r = await preview(E, partyLink);
check('an invitation to another list names that list', r.value?.status === 'pending' && r.value.title === 'Fest på lördag', r);
r = await accept(E, partyLink);
check('accepting joins that list', r.value?.list === party && r.value.role === 'editor', r);
r = await myLists(E);
check('and only that one', r.value?.shared?.length === 1 && r.value.shared[0].id === party && r.value.shared[0].owner === 'A', r);
r = await sharedShop(E, aList);
check('a member of one list can\'t reach the owner\'s main list', refused(r, 'no_access'), r);
r = await listSharing(A, party);
check('the owner sees who is on each list', r.value?.members?.length === 1 && r.value.members[0].id === E && r.value.invitations.length === 0, r);
r = await sharing(A);
check('the main list has its own people', Array.isArray(r.value?.members) && !r.value.members.some(member => member.id === E), r);
r = await listSharing(E, party);
check('only the owner sees who is on a list', refused(r, 'no_access'), r);
r = await inviteTo(E, party, 'viewer');
check('only the owner invites to a list', refused(r, 'no_access'), r);
r = await inviteTo(A, party, 'owner');
check('and only with the two roles', r.error?.code === '22023', r);
await accept(E, (await invite(A, 'editor')).value);
await attempt(A, 'select public.set_shopping_member_role($1::uuid, $2::uuid, $3) as r', [party, E, 'viewer']);
check('a role changes on the one list it is set for', await roleOn(E, party) === 'viewer' && await roleOn(E, aList) === 'editor');
await attempt(A, 'select public.set_shopping_member_role($1::uuid, $2) as r', [E, 'viewer']);
check('set without a list, it is the main list\'s', await roleOn(E, aList) === 'viewer' && await roleOn(E, party) === 'viewer');
await attempt(A, 'select public.set_shopping_member_role($1::uuid, $2) as r', [E, 'editor']);
check('and leaves the other lists alone', await roleOn(E, aList) === 'editor' && await roleOn(E, party) === 'viewer');
await attempt(E, 'select public.set_shopping_member_role($1::uuid, $2::uuid, $3) as r', [party, E, 'editor']);
check('no one but the owner changes a role', await roleOn(E, party) === 'viewer');
await attempt(A, 'select public.remove_shopping_member($1::uuid, $2::uuid) as r', [party, E]);
check('a person is removed from the one list', await roleOn(E, party) === null && await roleOn(E, aList) === 'editor');
await attempt(A, 'select public.remove_shopping_member($1::uuid) as r', [E]);
check('removed without a list, from the main list', await roleOn(E, aList) === null);
await accept(E, (await inviteTo(A, party, 'editor')).value);

r = await renameList(A, party, ' Fest ');
check('the owner renames another list', r.value?.title === 'Fest' && (await myLists(E)).value?.shared?.[0]?.title === 'Fest', r);
r = await renameList(A, party, '  ');
check('a list other than the main one can\'t lose its name', r.error?.hint === 'title_empty', r);
r = await renameList(A, party, 'x'.repeat(81));
check('nor get one over 80 characters', r.error?.hint === 'title_long', r);
r = await renameList(E, party, 'Min nu');
check('only the owner renames a list', refused(r, 'no_access') && (await myLists(A)).value?.extra?.[0]?.title === 'Fest', r);
r = await renameList(A, aList, '');
check('named by its id, the main list can still lose its name', r.value?.title === null && (await myLists(A)).value?.own?.title === null, r);
await nameList(A, 'Stugan');

r = await dropList(A, aList);
check('the main list can\'t be deleted', r.error?.hint === 'main_list' && (await myLists(A)).value?.own?.id === aList, r);
r = await dropList(E, party);
check('a member can\'t delete the list', (await roleOn(A, party)) === 'owner', r);
const partyWaiting = (await inviteTo(A, party, 'viewer')).value;
r = await dropList(A, party);
const gone = await db.query(`select (select count(*) from public.shopping_lists where id = $1) lists, (select count(*) from public.shopping_list_items where list_id = $1) items, (select count(*) from public.shopping_list_members where list_id = $1) members, (select count(*) from public.shopping_list_invitations where list_id = $1) invitations`, [party]);
check('the owner deletes another list, with its items, people and invitations', !r.error && Object.values(gone.rows[0]).every(value => Number(value) === 0), { r, counts: gone.rows[0] });
r = await sharedShop(E, party);
const eLists = await myLists(E);
check('everyone on it loses it', refused(r, 'no_access') && eLists.value?.shared?.length === 0, { r, eLists });
r = await preview(D, partyWaiting);
check('its waiting invitations stop working', r.value?.status === 'invalid', r);
r = await dropList(A, party);
check('deleting it again changes nothing', !r.error && (await myLists(A)).value?.extra?.length === 0, r);
r = await shop(A);
check('the main list is untouched', r.some?.(item => item.id === 'a'), r);

for (let n = 1; n < 20; n++) await newList(D, `Lista ${n}`);
r = await newList(D, 'En till');
const dIndex = await myLists(D);
check('20 lists in all, the main list included', refused(r, 'lists_full') && dIndex.value?.extra?.length === 19 && Boolean(dIndex.value.own), r);
// PGlite's clock can give lists made in quick succession the same time; the real database doesn't.
await db.query(`update public.shopping_lists set created_at = now() - interval '1 day' + substr(title, 7)::int * interval '1 minute' where owner_id = $1 and not main`, [D]);
r = await myLists(D);
check('the other lists come in the order they were made', r.value?.extra?.map(list => list.title).join() === [...Array(19)].map((_, n) => `Lista ${n + 1}`).join(), r.value?.extra);
r = await db.query(`select count(*) as n from public.shopping_lists where owner_id = $1 and main`, [D]);
check('each account has one main list', Number(r.rows[0].n) === 1, r.rows[0]);

// Icons (…_shopping_list_icons.sql): the owner picks one of 25 for each list, the basket by default,
// and everyone on the list sees it.
const G = '77777777-7777-4777-8777-777777777777';
await db.exec(`insert into auth.users values ('${G}', '{"display_name": "Gun"}')`);
const editList = (uid, list, title, icon) => attempt(uid, 'select public.edit_shopping_list($1::uuid, $2, $3) as r', [list, title, icon]);
const newIconList = (uid, title, icon) => attempt(uid, 'select public.create_shopping_list($1, $2) as r', [title, icon]);
r = await editList(null, null, 'Utan konto', 'house');
check('editing a list needs a sign-in', /permission denied/.test(r.error?.message ?? ''), r);
r = await myLists(A);
check('a list made before icons has the basket', r.value?.own?.icon === 'shopping-basket', r);
r = await newList(A, 'Utan ikon');
const plain = r.value?.id;
check('made the old way, without an icon, a list has the basket', r.value?.icon === 'shopping-basket'
  && (await myLists(A)).value?.extra?.find(list => list.id === plain)?.icon === 'shopping-basket', r);
r = await newIconList(A, 'Kalas', 'cake');
const cakeList = r.value?.id;
check('a list is made with the icon its owner picked', Boolean(cakeList) && r.value.icon === 'cake' && r.value.title === 'Kalas', r);
for (const icon of ['rocket', '../house', '', null]) {
  r = await newIconList(A, 'Fel', icon);
  check('an icon that isn\'t one of the 25 is refused', r.error?.hint === 'icon_unknown', { icon, r });
}
r = await editList(A, cakeList, 'Kalas', 'rocket');
check('also when a list is edited', r.error?.hint === 'icon_unknown', r);
await accept(E, (await inviteTo(A, cakeList, 'viewer')).value);
r = await editList(A, cakeList, ' Fest ', 'party-popper');
check('the owner changes a list\'s name and icon together', r.value?.title === 'Fest' && r.value.icon === 'party-popper', r);
r = await myLists(E);
check('people on the list see its icon in their index', r.value?.shared?.[0]?.icon === 'party-popper', r);
r = await sharedShop(E, cakeList);
check('and with every sync', r.value?.icon === 'party-popper', r);
r = await editList(E, cakeList, 'Mitt', 'leaf');
check('only the owner edits a list', refused(r, 'no_access') && (await myLists(E)).value?.shared?.[0]?.icon === 'party-popper', r);
r = await editList(A, cakeList, '  ', 'leaf');
check('a list other than the main one keeps a name when edited', r.error?.hint === 'title_empty', r);
r = await editList(A, cakeList, 'x'.repeat(81), 'leaf');
check('of at most 80 characters', r.error?.hint === 'title_long', r);
r = await preview(D, (await inviteTo(A, cakeList, 'editor')).value);
check('an invitation shows the list\'s icon', r.value?.status === 'pending' && r.value.icon === 'party-popper', r);
r = await editList(A, null, '', 'house');
const aIndex = await myLists(A);
check('without a list, the main list is edited, and it may lose its name', r.value?.title === null && r.value.icon === 'house'
  && aIndex.value?.own?.id === aList && aIndex.value.own.icon === 'house' && aIndex.value.own.title === null, { r, own: aIndex.value?.own });
r = await editList(A, '00000000-0000-4000-8000-000000000000', 'Borta', 'house');
check('a list that doesn\'t exist is refused', refused(r, 'no_access'), r);
r = await editList(G, null, 'Hemma', 'leaf');
const gIndex = await myLists(G);
check('an account without a list yet gets its main list, named and with the icon', r.value?.icon === 'leaf'
  && gIndex.value?.own?.title === 'Hemma' && gIndex.value.own.icon === 'leaf', { r, gIndex });
r = await db.query(`select count(*) as n from public.shopping_lists where owner_id = $1`, [G]);
check('and only that one', Number(r.rows[0].n) === 1, r.rows[0]);
r = await attempt(A, `update public.shopping_lists set icon = 'house' where id = '${cakeList}' returning icon as r`);
check('the icon can\'t be set directly', /permission denied/.test(r.error?.message ?? ''), r);
r = await db.query(`update public.shopping_lists set icon = 'rocket' where id = $1`, [cakeList]).catch(error => error);
check('nor, even by the server, to something that isn\'t one of the 25', /shopping_lists_icon/.test(r?.message ?? ''), r?.message);

// Descriptions (…_shopping_list_descriptions.sql): the owner writes one for each list, and everyone
// on the list sees it. The functions without one keep working.
const describe = (uid, list, title, icon, description) => attempt(uid, 'select public.edit_shopping_list($1::uuid, $2, $3, $4) as r', [list, title, icon, description]);
const newDescribed = (uid, title, icon, description) => attempt(uid, 'select public.create_shopping_list($1, $2, $3) as r', [title, icon, description]);
r = await describe(null, null, 'Utan konto', 'house', 'Nej');
check('describing a list needs a sign-in', /permission denied/.test(r.error?.message ?? ''), r);
r = await myLists(A);
check('a list made before descriptions has none', 'description' in (r.value?.own ?? {}) && r.value.own.description === null, r.value?.own);
r = await newDescribed(A, 'Midsommar', 'leaf', '  Till   stugan.\r\n\r\n\r\n  Glöm inte  grillkol!  \n');
const describedList = r.value?.id;
check('a list is made with its description, its white space tidied and its lines kept', Boolean(describedList)
  && r.value.description === 'Till stugan.\n\nGlöm inte grillkol!' && r.value.icon === 'leaf', r);
r = await newDescribed(A, 'Tom', 'leaf', ' \n \t ');
check('an empty description is none', r.value?.description === null, r);
await dropList(A, r.value?.id);
r = await newDescribed(A, 'Lång', 'leaf', 'x'.repeat(301));
check('a description is at most 300 characters', r.error?.hint === 'description_long', r);
r = await newIconList(A, 'Gammal', 'leaf');
check('made the old way, without a description, a list has none', r.value?.description === null, r);
await dropList(A, r.value?.id);
await accept(E, (await inviteTo(A, describedList, 'viewer')).value);
r = await describe(A, describedList, 'Midsommar', 'leaf', 'Fredag på landet.');
check('the owner changes the description', r.value?.description === 'Fredag på landet.', r);
r = await myLists(E);
check('people on the list see it in their index', r.value?.shared?.find(list => list.id === describedList)?.description === 'Fredag på landet.', r.value?.shared);
r = await sharedShop(E, describedList);
check('and with every sync', r.value?.description === 'Fredag på landet.', r);
r = await describe(E, describedList, 'Midsommar', 'leaf', 'Mitt');
check('only the owner describes a list', refused(r, 'no_access'), r);
r = await editList(E, describedList, 'Mitt', 'leaf');
check('also the old way', refused(r, 'no_access') && (await sharedShop(E, describedList)).value?.description === 'Fredag på landet.', r);
r = await editList(A, describedList, 'Midsommarafton', 'cake');
check('edited the old way, the description stays', r.value?.title === 'Midsommarafton' && r.value.description === 'Fredag på landet.'
  && (await myLists(A)).value?.extra?.find(list => list.id === describedList)?.description === 'Fredag på landet.', r);
r = await describe(A, describedList, 'Midsommar', 'leaf', 'x'.repeat(301));
check('and edited, it is still at most 300 characters', r.error?.hint === 'description_long', r);
r = await describe(A, describedList, 'Midsommar', 'leaf', '');
check('the owner can take it away', r.value?.description === null && (await sharedShop(E, describedList)).value?.description === null, r);
r = await describe(A, null, 'Hemma', 'house', 'Det vi alltid köper.');
check('without a list, the main list is described', r.value?.description === 'Det vi alltid köper.'
  && (await myLists(A)).value?.own?.description === 'Det vi alltid köper.', r);
r = await editList(A, null, 'Hemma', 'house');
check('and the old way keeps the main list\'s description', r.value?.description === 'Det vi alltid köper.', r);
await describe(A, null, '', 'house', null);
r = await attempt(A, `update public.shopping_lists set description = 'x' where id = '${describedList}' returning description as r`);
check('the description can\'t be set directly', /permission denied/.test(r.error?.message ?? ''), r);
r = await db.query(`update public.shopping_lists set description = $2 where id = $1`, [describedList, 'x'.repeat(301)]).catch(error => error);
check('nor, even by the server, over 300 characters', /shopping_lists_description/.test(r?.message ?? ''), r?.message);
r = await attempt(A, 'select public.shopping_list_description($1) as r', ['x']);
check('the helpers aren\'t callable', /permission denied/.test(r.error?.message ?? ''), r);
await dropList(A, describedList);
await nameList(A, 'Stugan');
await dropList(A, plain);
await dropList(A, cakeList);

// Limits: 20 waiting invitations, 50 a day, 20 people.
const limitList = (await db.query(`select public.own_shopping_list('${F}') as id`)).rows[0].id;
for (let n = 0; n < 20; n++) await invite(F, 'viewer');
r = await invite(F, 'viewer');
check('the 21st waiting invitation is refused', refused(r, 'invitations_full'), r);
await db.query(`update public.shopping_list_invitations set cancelled_at = now() where list_id = $1`, [limitList]);
await db.query(`insert into public.shopping_list_invitations (list_id, role, secret_hash, cancelled_at) select $1, 'viewer', decode(md5(n::text), 'hex'), now() from generate_series(1, 30) n`, [limitList]);
r = await invite(F, 'viewer');
check('the 51st invitation in a day is refused', refused(r, 'invitations_daily'), r);
await db.query(`update public.shopping_list_invitations set created_at = now() - interval '2 days' where list_id = $1`, [limitList]);
const lastSeat = (await invite(F, 'editor')).value;
await db.query(`insert into auth.users (id) select gen_random_uuid() from generate_series(1, 20)`);
await db.query(`insert into public.shopping_list_members (list_id, user_id, role) select $1, id, 'viewer' from auth.users where raw_user_meta_data is null`, [limitList]);
r = await accept(E, lastSeat);
check('a 21st person cannot join', refused(r, 'members_full'), r);
r = await invite(F, 'editor');
check('nor can a full list invite more', refused(r, 'members_full'), r);

// Deleting an account: an editor's additions stay; the owner's list goes, with everyone's access to it.
const leaving = (await invite(A, 'editor')).value;
await accept(F, leaving);
await sharedShop(F, aList, [change('add', 'from-f', { item: shoppingItem('from-f') })]);
await db.exec(`delete from auth.users where id = '${F}'`);
r = await shop(A);
check('a deleted editor\'s additions stay on the owner\'s list', r.some?.(item => item.id === 'from-f'), r);
r = await db.query(`select (select count(*) from public.shopping_lists where id = $1) lists, (select count(*) from public.shopping_list_members where list_id = $1) members`, [limitList]);
check('a deleted owner\'s list goes with its members', Number(r.rows[0].lists) === 0 && Number(r.rows[0].members) === 0, r.rows[0]);
await accept(D, (await invite(A, 'viewer')).value);

const generatedBeforeDelete = Number((await db.query('select count(*) as n from public.generated_recipes')).rows[0].n);
await db.exec(`delete from auth.users where id = '${A}'`);
r = await db.query(`select (select count(*) from profiles where id = '${A}') p, (select count(*) from saved_recipes where user_id = '${A}') s, (select count(*) from saved_generated_recipes where user_id = '${A}') g, (select count(*) from generated_recipes) kept`);
check('deleting a user removes profile and book, and keeps the generated recipes', JSON.stringify(r.rows[0]) === JSON.stringify({p: 0, s: 0, g: 0, kept: generatedBeforeDelete}), r.rows[0]);
r = await db.query(`select (select count(*) from public.shopping_lists where id = $1) lists, (select count(*) from public.shopping_list_items where list_id = $1) items, (select count(*) from public.shopping_list_invitations where list_id = $1) invitations, (select count(*) from public.shopping_list_operations where user_id = '${A}') operations`, [aList]);
check('deleting the account removes its shopping list, invitations and operation receipts', Object.values(r.rows[0]).every(value => Number(value) === 0), r.rows[0]);
r = await sharedShop(D, aList);
const dLists = await myLists(D);
check('people on a deleted owner\'s list lose it', refused(r) && dLists.value?.shared?.length === 0, { r, dLists });
r = await db.query(`select count(*) as n from public.shopping_lists where owner_id = $1`, [D]);
await db.exec(`delete from auth.users where id = '${D}'`);
const dGone = await db.query(`select count(*) as n from public.shopping_lists where owner_id = $1`, [D]);
check('and all of an account\'s lists go with it', Number(r.rows[0].n) === 20 && Number(dGone.rows[0].n) === 0, { before: r.rows[0], after: dGone.rows[0] });
r = await db.query(`select (select count(*) from public.recipe_book_operations where user_id = '${A}') operations, (select count(*) from public.recipe_book_removed where user_id = '${A}') removed, (select count(*) from public.generated_recipe_save_queue where user_id = '${A}') queued`);
check('account deletion clears book receipts, removals and pending auto-saves', Object.values(r.rows[0]).every(value => Number(value) === 0), r.rows[0]);

// Retention (supabase/migrations/…_retention.sql): what clean_up() deletes and keeps, which photos
// orphaned_recipe_images() hands the clean-up function, and that only the server can run them.
const C = '33333333-3333-4333-8333-333333333333';
const gen = n => `e0000000-0000-4000-8000-00000000000${n}`;
const code = letter => letter.repeat(22);
const iv = n => `f0000000-0000-4000-8000-00000000000${n}`;
await db.exec(`
  insert into auth.users values ('${C}', '{}');
  insert into public.generated_recipes (id, recipe, created_at, image_path, promoted_as) values
    ('${gen(1)}', '{"title": "Old"}', now() - interval '31 days', '${gen(1)}.jpg', null),
    ('${gen(2)}', '{"title": "Old, saved"}', now() - interval '31 days', '${gen(2)}.jpg', null),
    ('${gen(3)}', '{"title": "Old, waiting to be saved"}', now() - interval '31 days', null, null),
    ('${gen(4)}', '{"title": "Old, in the archive"}', now() - interval '31 days', null, '400-arkiv'),
    ('${gen(5)}', '{"title": "New"}', now() - interval '29 days', null, null);
  insert into public.saved_generated_recipes (user_id, recipe_id) values ('${C}', '${gen(2)}');
  insert into public.generated_recipe_save_queue (user_id, recipe_id) values ('${C}', '${gen(3)}');
  insert into public.shopping_copies (code, snapshot, created_at, last_opened_at) values
    ('${code('a')}', '{"t": "Never opened"}', now() - interval '13 months', null),
    ('${code('b')}', '{"t": "Opened lately"}', now() - interval '13 months', now() - interval '2 months'),
    ('${code('c')}', '{"t": "New"}', now() - interval '1 month', null);
  insert into storage.objects (bucket_id, name, created_at) values
    ('recipe-images', '${gen(1)}.jpg', now() - interval '31 days'),
    ('recipe-images', '${gen(2)}.jpg', now() - interval '31 days'),
    ('recipe-images', 'lost.jpg', now() - interval '2 days'),
    ('recipe-images', 'uploading.jpg', now() - interval '2 hours'),
    ('another-bucket', 'other.jpg', now() - interval '31 days');
  insert into public.shopping_list_invitations (list_id, role, secret_hash, created_at, expires_at, accepted_at, cancelled_at) values
    (public.own_shopping_list('${C}'), 'editor', '\\x01', now() - interval '40 days', now() - interval '33 days', now() - interval '31 days', null),
    (public.own_shopping_list('${C}'), 'editor', '\\x02', now() - interval '40 days', now() - interval '33 days', null, now() - interval '29 days'),
    (public.own_shopping_list('${C}'), 'viewer', '\\x03', now() - interval '10 days', now() - interval '3 days', null, null);
  insert into public.recipe_interviews (id, user_id, updated_at) values
    ('${iv(4)}', '${C}', now() - interval '31 days'), ('${iv(5)}', '${C}', now() - interval '29 days');
`);
for (const role of ['anon', 'authenticated']) {
  for (const sql of [`select public.open_shopping_copy('${code('c')}')`, 'select public.clean_up()',
    'select public.orphaned_recipe_images()', 'select public.request_photo_clean_up()']) {
    r = await as(role, role === 'authenticated' ? C : null, sql);
    check(`${role} cannot run ${sql.match(/public\.(\w+)/)[1]}`, denied(r), r);
  }
}
r = await as('service_role', null, `select public.open_shopping_copy('${code('c')}') as s`);
const opened = (await db.query(`select last_opened_at from shopping_copies where code = '${code('c')}'`)).rows[0].last_opened_at;
check('opening a shared list returns it and notes when', r?.[0]?.s?.t === 'New' && opened !== null, { r, opened });
await as('service_role', null, `select public.open_shopping_copy('${code('c')}')`);
r = (await db.query(`select last_opened_at from shopping_copies where code = '${code('c')}'`)).rows[0].last_opened_at;
check('opening it again the same day writes nothing', r?.getTime() === opened?.getTime(), { r, opened });
r = await as('service_role', null, `select public.open_shopping_copy('${code('z')}') as s`);
check('an unknown code returns nothing', Array.isArray(r) && r[0].s === null, r);

// Restreportern's interviews (supabase/migrations/…_recipe_interviews.sql): only the server reaches
// them, one request at a time can hold an interview, and they go with the account and after 30 days.
await db.exec(`
  insert into public.recipe_interviews (id, user_id) values ('${iv(1)}', '${C}'), ('${iv(2)}', '${C}');
  insert into public.recipe_interviews (id, user_id, status) values ('${iv(3)}', '${C}', 'done');
`);
for (const role of ['anon', 'authenticated']) {
  r = await as(role, role === 'authenticated' ? C : null, 'select id from public.recipe_interviews');
  check(`${role} cannot read recipe_interviews`, denied(r), r);
  r = await as(role, role === 'authenticated' ? C : null, `insert into public.recipe_interviews (user_id) values ('${C}')`);
  check(`${role} cannot write recipe_interviews`, denied(r), r);
}
r = await as('authenticated', C, `select public.claim_interview('${iv(1)}', '${C}', false)`);
check('authenticated cannot run claim_interview', denied(r), r);
const claim = async (id, user, finish) => (await as('service_role', null, 'select public.claim_interview($1, $2, $3) as row', [id, user, finish]))?.[0]?.row;
let claimed = await claim(iv(1), C, false);
check('claim_interview claims an open interview for a turn', claimed?.id === iv(1) && claimed.status === 'open' && claimed.busy_until != null, claimed);
claimed = await claim(iv(1), C, false);
check('a second claim while the first is busy gets nothing', claimed === null, claimed);
await db.exec(`update public.recipe_interviews set busy_until = now() - interval '1 second' where id = '${iv(1)}'`);
claimed = await claim(iv(1), C, true);
check('once busy_until has passed it can be claimed again, here for writing', claimed?.status === 'writing', claimed);
await db.exec(`update public.recipe_interviews set busy_until = now() - interval '1 second' where id = '${iv(1)}'`);
claimed = await claim(iv(1), C, false);
check('an abandoned writing interview can be claimed again, and is open', claimed?.status === 'open', claimed);
claimed = await claim(iv(2), A, false);
check("claim_interview refuses another user's interview", claimed === null, claimed);
claimed = await claim(iv(3), C, false);
check('claim_interview refuses a done interview', claimed === null, claimed);
const leaver = 'abababab-abab-4bab-8bab-abababababab';
await db.exec(`insert into auth.users values ('${leaver}', '{}'); insert into public.recipe_interviews (user_id) values ('${leaver}');`);
await db.exec(`delete from auth.users where id = '${leaver}'`);
r = await db.query(`select count(*) as n from public.recipe_interviews where user_id = '${leaver}'`);
check('deleting a user deletes their interviews', Number(r.rows[0].n) === 0, r.rows[0]);

r = await as('service_role', null, 'select public.clean_up() as n');
check('clean_up deletes one list, one recipe, one interview and one old invitation here', JSON.stringify(r?.[0]?.n) === '{"shopping_copies":1,"generated_recipes":1,"recipe_interviews":1,"shopping_invitations":1}', r);
r = await db.query(`select id from public.recipe_interviews where id::text like 'f0000000%' order by id`);
check('an interview goes 30 days after it was last used; newer ones stay', JSON.stringify(r.rows.map(row => row.id.slice(-1))) === '["1","2","3","5"]', r.rows);
r = await db.query(`select code from shopping_copies where code in ('${code('a')}', '${code('b')}', '${code('c')}') order by code`);
check('a list no one has opened for a year goes; one opened lately, or new, stays', JSON.stringify(r.rows.map(row => row.code[0])) === '["b","c"]', r.rows);
r = await db.query(`select recipe ->> 'title' as title from generated_recipes where id::text like 'e0000000%' order by id`);
check('an old unsaved recipe goes; saved, waiting, archived and new ones stay', JSON.stringify(r.rows.map(row => row.title)) === '["Old, saved","Old, waiting to be saved","Old, in the archive","New"]', r.rows);
r = await as('service_role', null, 'select public.orphaned_recipe_images() as names');
check('the photos to remove: the deleted recipe\'s and an older stray, oldest first', JSON.stringify(r?.[0]?.names) === `["${gen(1)}.jpg","lost.jpg"]`, r);
r = await as('service_role', null, 'select public.orphaned_recipe_images(1) as names');
check('orphaned_recipe_images keeps to its limit', JSON.stringify(r?.[0]?.names) === `["${gen(1)}.jpg"]`, r);
r = await db.query(`select encode(secret_hash, 'hex') as h from public.shopping_list_invitations where list_id = (select id from public.shopping_lists where owner_id = '${C}') order by h`);
check('an invitation goes 30 days after it was used; a recently cancelled or expired one stays', JSON.stringify(r.rows.map(row => row.h)) === '["02","03"]', r.rows);

// Moving existing lists: items saved before …_shared_shopping_lists.sql end up on their owner's list,
// with their order, purchases and tombstones, and keep syncing through the same function.
{
  const old = new PGlite();
  await old.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now());
    grant usage on schema public, auth to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  const files = readdirSync(`${root}/supabase/migrations`).filter(name => name.endsWith('.sql')).sort();
  const at = files.findIndex(name => name.endsWith('_shared_shopping_lists.sql'));
  for (const file of files.slice(0, at)) await old.exec(readFileSync(`${root}/supabase/migrations/${file}`, 'utf8'));
  await old.exec(`
    insert into auth.users values ('${A}', '{}'), ('${B}', '{}');
    insert into public.shopping_list_items (user_id, id, text, recipe, checked, deleted) values
      ('${A}', 'second', 'Mjölk', '', false, false), ('${A}', 'first', 'Ägg', 'Pannkakor', true, false),
      ('${A}', 'gone', '', '', false, true), ('${B}', 'second', 'Bröd', '', false, false);
    insert into public.shopping_list_operations (user_id, op) values ('${A}', '99999999-9999-4999-8999-000000000001');
  `);
  for (const file of files.slice(at)) await old.exec(readFileSync(`${root}/supabase/migrations/${file}`, 'utf8'));
  const moved = await old.query(`select l.owner_id, i.id, i.checked, i.deleted from public.shopping_list_items i join public.shopping_lists l on l.id = i.list_id order by i.sort_order`);
  check('existing items move to their owner\'s list, in order and with tombstones', JSON.stringify(moved.rows.map(row => [row.owner_id === A ? 'A' : 'B', row.id, row.checked, row.deleted])) === '[["A","second",false,false],["A","first",true,false],["A","gone",false,true],["B","second",false,false]]', moved.rows);
  const mains = await old.query(`select count(*) filter (where main) as main, count(*) as n from public.shopping_lists`);
  check('each existing list becomes its owner\'s main list', Number(mains.rows[0].main) === 2 && Number(mains.rows[0].n) === 2, mains.rows[0]);
  const synced = await old.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [A]);
    await tx.exec('set local role authenticated');
    return (await tx.query(`select public.sync_shopping_list($1::jsonb) as items`, [JSON.stringify([
      { op: '99999999-9999-4999-8999-000000000001', kind: 'add', id: 'gone', item: { id: 'gone', text: 'x', recipe: '', checked: false } },
    ])])).rows[0].items;
  });
  check('after the move, a receipt from before it still stops a replay', JSON.stringify(synced.map(item => item.id)) === '["second","first"]', synced);
}

console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
