// Runs the interview function (Restreportern, intervju.html) with Claude, Supabase Auth and the
// database replaced by an in-memory fetch, and checks what it answers and what it stores: signing in,
// the day's caps and giving tries back, one request at a time per interview, Claude being busy, what
// Claude answered but couldn't be used still counting, the last answer, writing the recipe at the end,
// and finding an unfinished interview again.
// recipe_interviews and claim_interview follow supabase/migrations/…_recipe_interviews.sql; the real
// ones are checked by check-rls.mjs. Deno.serve is replaced too, which hands us the handler.
//
//   DENO_NO_PACKAGE_JSON=1 npx -y deno run -A tools/standin/check-interview.ts
//
// Run it after changing supabase/functions/interview or the _shared files it uses. Nothing real is called.
const root = Deno.args[0] ?? new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
Deno.env.set('SUPABASE_URL', 'http://standin.local');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'secret');
Deno.env.set('ANTHROPIC_API_KEY', 'x');
// The defaults are checked, whatever the shell has (Claude Code's own shell sets CLAUDE_EFFORT).
for (const name of ['CLAUDE_EFFORT', 'CLAUDE_MODEL', 'CLAUDE_RECIPE_EFFORT', 'CLAUDE_RECIPE_MODEL', 'CLAUDE_INTERVIEW_EFFORT',
  'CLAUDE_INTERVIEW_MODEL', 'INTERVIEW_TURNS', 'INTERVIEW_PER_USER', 'INTERVIEW_PER_DAY']) Deno.env.delete(name);

const handlers: Array<(req: Request) => Promise<Response>> = [];
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (handler: (req: Request) => Promise<Response>) => { handlers.push(handler); return {}; };

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const RECIPE = '33333333-3333-4333-8333-333333333333';
const users: Record<string, string> = {'token-a': A, 'token-b': B};

interface Row {
  id: string; user_id: string; created_at: string; updated_at: string; status: string;
  messages: Array<Record<string, unknown>>; visitor_turns: number; brief: {pantry: string[]; wishes: string};
  recipe_id: string | null; busy_until: string | null; failed_recipes: number;
}
type Answer = number | Record<string, unknown>;

const turn = (over: Record<string, unknown> = {}) => ({
  reply: 'Purjolök, fint. Vad mer finns hemma?', short: 'Vad mer finns?', suggestions: ['Inget mer', 'Lite ost'],
  ready: false, pantry: ['Purjolök'], wishes: '', ...over
});
const goodDraft = {
  title: 'Potatisgratäng', shortName: 'Gratäng', description: 'En gratäng.', categories: ['main'], tags: ['Vegetarian'],
  time: 40, timeLabel: '40 min', prepTime: '10 min', cookTime: '30 min', servings: '2', level: 'Nybörjare',
  beforeYouStart: '', pantryKeys: ['potatis'],
  ingredientGroups: [{title: '', items: [{name: '800 g potatis', key: 'potatis', basic: false}]}],
  steps: ['Skiva potatisen.'], tip: {title: '', text: ''}, extraSections: [], imagePrompt: 'A gratin.', unsuitable: false
};

const state = {
  rows: new Map<string, Row>(),
  profile: null as Record<string, unknown> | null,
  allow: {} as Record<string, boolean>,
  allows: [] as Array<{p_kind: string; p_ip_hash: string}>,
  refunds: [] as Array<{p_kind: string; p_ip_hash: string}>,
  // What Claude answers next, one entry per call: an HTTP status or the answer's JSON. Then a turn for
  // Restreportern's requests and goodDraft for the recipe's.
  answers: [] as Answer[],
  claude: [] as Array<{system: string; prompt: string; body: Record<string, unknown>}>,
  stored: [] as Array<Record<string, unknown>>
};
let nextRow = 0;
function seed(over: Partial<Row> = {}): Row {
  const now = new Date().toISOString();
  const row: Row = {
    id: `f0000000-0000-4000-8000-${String(++nextRow).padStart(12, '0')}`, user_id: A, created_at: now, updated_at: now,
    status: 'open', messages: [{from: 'writer', text: 'Hej! Vad finns hemma?', short: 'Vad finns hemma?', suggestions: []}],
    visitor_turns: 0, brief: {pantry: [], wishes: ''}, recipe_id: null, busy_until: null, failed_recipes: 0, ...over
  };
  state.rows.set(row.id, row);
  return row;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});

// PostgREST filters as supabase-js writes them: eq, in and gt are all the function uses.
function matches(row: Row, params: URLSearchParams): boolean {
  for (const [column, filter] of params) {
    if (['select', 'order', 'limit', 'columns'].includes(column)) continue;
    const [op, ...rest] = filter.split('.');
    const arg = rest.join('.');
    const value = (row as unknown as Record<string, unknown>)[column];
    if (op === 'eq' && String(value) !== arg) return false;
    if (op === 'in' && !arg.replace(/^\(|\)$/g, '').split(',').map(part => part.replace(/^"|"$/g, '')).includes(String(value))) return false;
    if (op === 'gt' && !(Date.parse(String(value)) > Date.parse(arg))) return false;
    if (!['eq', 'in', 'gt'].includes(op)) throw new Error(`Unexpected filter ${column}=${filter}`);
  }
  return true;
}
function rowsAnswer(req: Request, rows: Row[], status = 200): Response {
  if (req.headers.get('accept')?.includes('vnd.pgrst.object')) {
    return rows.length === 1 ? json(rows[0], status) : json({code: 'PGRST116', message: `${rows.length} rows`}, 406);
  }
  return json(rows, status);
}

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.hostname === 'api.anthropic.com') {
    const body = await req.json();
    const system = body.system[0].text as string;
    const interviewing = system.includes('You are Restreportern');
    state.claude.push({system, prompt: body.messages[0].content[0].text, body});
    const answer = state.answers.length ? state.answers.shift()! : interviewing ? turn() : goodDraft;
    if (typeof answer === 'number') {
      return new Response(JSON.stringify({type: 'error', error: {type: 'overloaded_error'}}), {status: answer, headers: {'retry-after': '0'}});
    }
    const usage = {input_tokens: 900, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 80};
    return json({model: body.model, stop_reason: 'end_turn', content: [{type: 'thinking', thinking: ''}, {type: 'text', text: JSON.stringify(answer)}], usage});
  }
  if (url.pathname === '/auth/v1/user') {
    const id = users[req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''];
    return id ? json({id, aud: 'authenticated', email: 'a@example.se'}) : json({code: 403, error_code: 'bad_jwt', msg: 'invalid JWT'}, 403);
  }
  if (url.pathname === '/rest/v1/rpc/ai_allow') {
    const body = await req.json();
    state.allows.push({p_kind: body.p_kind, p_ip_hash: body.p_ip_hash});
    return json(state.allow[body.p_kind] ?? true);
  }
  if (url.pathname === '/rest/v1/rpc/ai_refund') { state.refunds.push(await req.json()); return json(null); }
  if (url.pathname === '/rest/v1/profiles') return state.profile ? json(state.profile) : json({code: 'PGRST116', message: 'no rows'}, 406);
  if (url.pathname === '/rest/v1/rpc/store_generated_recipe') {
    const body = await req.json();
    state.stored.push(body);
    return json({id: RECIPE, saved: Boolean(body.save_for), saveFor: body.save_for});
  }
  if (url.pathname === '/rest/v1/rpc/claim_interview') {
    const {p_id, p_user, p_finish} = await req.json();
    const row = state.rows.get(p_id);
    const now = Date.now();
    const lapsed = (value: string | null) => value != null && Date.parse(value) < now;
    if (!row || row.user_id !== p_user ||
      !((row.status === 'open' && (row.busy_until == null || lapsed(row.busy_until))) || (row.status === 'writing' && lapsed(row.busy_until)))) {
      return json(null);
    }
    row.busy_until = new Date(now + 2 * 60 * 1000).toISOString();
    row.status = p_finish ? 'writing' : 'open';
    return json(row);
  }
  if (url.pathname === '/rest/v1/recipe_interviews') {
    const representation = req.headers.get('prefer')?.includes('return=representation');
    if (req.method === 'GET') {
      let rows = [...state.rows.values()].filter(row => matches(row, url.searchParams));
      if (url.searchParams.get('order') === 'updated_at.desc') rows.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
      if (url.searchParams.has('limit')) rows = rows.slice(0, Number(url.searchParams.get('limit')));
      return rowsAnswer(req, rows);
    }
    if (req.method === 'POST') {
      const body = await req.json();
      const row = seed({messages: [], ...body});
      return representation ? rowsAnswer(req, [row], 201) : new Response(null, {status: 201});
    }
    if (req.method === 'PATCH') {
      const body = await req.json();
      const rows = [...state.rows.values()].filter(row => matches(row, url.searchParams));
      for (const row of rows) Object.assign(row, body);
      return representation ? rowsAnswer(req, rows) : new Response(null, {status: 204});
    }
  }
  throw new Error(`Unexpected request: ${req.method} ${req.url}`);
};

await import(`file://${root}/supabase/functions/interview/index.ts`);
const [handler] = handlers;

// The function logs one line per Claude answer (askClaude in _shared/claude.ts).
const log = console.log;
console.log = () => {};
console.error = () => {};
console.warn = () => {};

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) failures++;
  log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`);
}
function reset() {
  Object.assign(state, {rows: new Map(), profile: null, allow: {}, allows: [], refunds: [], answers: [], claude: [], stored: []});
}
async function call(body: Record<string, unknown>, token: string | null = 'token-a') {
  const headers: Record<string, string> = {'content-type': 'application/json', origin: 'http://localhost:8765', 'x-forwarded-for': '203.0.113.7'};
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await handler(new Request('http://fn.local/', {method: 'POST', headers, body: JSON.stringify(body)}));
  return {status: response.status, body: await response.json()};
}
const busyText = 'Vi får inget svar just nu. Prova igen om en stund.';
const sent = (index = 0) => state.claude[index]?.body as {model?: string; output_config?: {effort?: string}} | undefined;

// Signing in
reset();
const row0 = seed();
let r;
let all = true;
for (const token of [null, 'made-up']) {
  for (const body of [{action: 'load'}, {action: 'start', pantry: ['purjolök']}, {action: 'say', id: row0.id, message: 'Ris'}, {action: 'finish', id: row0.id}]) {
    r = await call(body, token);
    if (r.status !== 401 || r.body.error !== 'Logga in för att prata med Restreportern.') all = false;
  }
}
check('signed out: every action answers 401', all && state.claude.length === 0 && state.allows.length === 0, r);

// Starting
reset();
r = await call({action: 'start', pantry: ['purjolök', ' Chorizo ', '', 42]});
let stored = [...state.rows.values()][0];
check('start: the opening question is stored, the fridge names are in the prompt, Haiku 5.5 at effort low',
  r.status === 200 && r.body.interview?.messages?.length === 1 && r.body.interview.messages[0].from === 'writer' &&
  r.body.interview.answersLeft === 12 && stored?.messages.length === 1 && stored.user_id === A &&
  /purjolök \(purjolok\)/.test(state.claude[0]?.prompt) && /Chorizo/.test(state.claude[0]?.prompt) && /början/.test(state.claude[0]?.prompt) &&
  sent()?.model === 'claude-haiku-5-5' && sent()?.output_config?.effort === 'low',
  {r, prompt: state.claude[0]?.prompt, model: sent()?.model, effort: sent()?.output_config});
const firstAllows = state.allows;
reset();
await call({action: 'start', pantry: []}, 'token-b');
check('start: counts an interview for the user and a recipe for the address',
  firstAllows.map(allow => allow.p_kind).join() === 'interview,recipe' && state.allows.map(allow => allow.p_kind).join() === 'interview,recipe' &&
  firstAllows[0].p_ip_hash !== state.allows[0].p_ip_hash && firstAllows[1].p_ip_hash === state.allows[1].p_ip_hash &&
  firstAllows[0].p_ip_hash !== firstAllows[1].p_ip_hash, {firstAllows, allows: state.allows});

reset();
Deno.env.set('CLAUDE_MODEL', 'claude-sonnet-5-5');
Deno.env.set('CLAUDE_EFFORT', 'high');
await call({action: 'start', pantry: []});
check("start: CLAUDE_MODEL and CLAUDE_EFFORT don't move the interviewer", sent()?.model === 'claude-haiku-5-5' && sent()?.output_config?.effort === 'low', sent());
Deno.env.set('CLAUDE_INTERVIEW_MODEL', 'claude-sonnet-5-5');
Deno.env.set('CLAUDE_INTERVIEW_EFFORT', 'Medium');
reset();
await call({action: 'start', pantry: []});
check('start: CLAUDE_INTERVIEW_MODEL and CLAUDE_INTERVIEW_EFFORT do', sent()?.model === 'claude-sonnet-5-5' && sent()?.output_config?.effort === 'medium', sent());
for (const name of ['CLAUDE_MODEL', 'CLAUDE_EFFORT', 'CLAUDE_INTERVIEW_MODEL', 'CLAUDE_INTERVIEW_EFFORT']) Deno.env.delete(name);

reset();
state.allow.interview = false;
r = await call({action: 'start', pantry: ['purjolök']});
check('start: interview cap reached → 429, no Claude call',
  r.status === 429 && r.body.error === 'Du har gjort dagens intervjuer med Restreportern. Kom tillbaka i morgon!' &&
  state.claude.length === 0 && state.allows.length === 1 && state.rows.size === 0, {r, allows: state.allows});

reset();
state.allow.recipe = false;
r = await call({action: 'start', pantry: ['purjolök']});
check('start: recipe cap reached → 429, the interview try given back',
  r.status === 429 && /recept/.test(r.body.error) && state.claude.length === 0 &&
  state.refunds.length === 1 && state.refunds[0].p_kind === 'interview' && state.refunds[0].p_ip_hash === state.allows[0].p_ip_hash, {r, refunds: state.refunds});

reset();
state.answers = [529, 529];
r = await call({action: 'start', pantry: ['purjolök']});
check('start: Claude busy → 503, both tries given back, nothing stored',
  r.status === 503 && r.body.error === `${busyText} Försöket räknas inte.` && state.rows.size === 0 &&
  state.refunds.map(refund => refund.p_kind).sort().join() === 'interview,recipe' &&
  state.refunds.find(refund => refund.p_kind === 'interview')?.p_ip_hash === state.allows[0].p_ip_hash, {r, refunds: state.refunds});

reset();
const earlier = seed();
const writing = seed({status: 'writing', busy_until: new Date(Date.now() - 1000).toISOString()});
const theirs = seed({user_id: B});
r = await call({action: 'start', pantry: ['purjolök']});
check("start: the user's earlier open interview is closed",
  r.status === 200 && earlier.status === 'done' && writing.status === 'done' && theirs.status === 'open' &&
  state.rows.get(r.body.interview.id)?.status === 'open', [...state.rows.values()].map(row => [row.user_id.slice(0, 1), row.status]));

// Answering
reset();
let row = seed();
state.answers = [turn({suggestions: ['Sting', 'Värmande'], pantry: ['Purjolök', 'Kokt ris'], wishes: 'Något med sting.'})];
r = await call({action: 'say', id: row.id, message: '  Ris från\nigår. '});
check('say: stores both messages, counts the answer, returns suggestions and the brief',
  r.status === 200 && r.body.ready === false && row.messages.length === 3 && row.messages[1].from === 'visitor' && row.messages[1].text === 'Ris från igår.' &&
  JSON.stringify(row.messages[2].suggestions) === '["Sting","Värmande"]' && row.visitor_turns === 1 && row.busy_until === null &&
  r.body.interview.answersLeft === 11 && JSON.stringify(r.body.interview.brief) === '{"pantry":["Purjolök","Kokt ris"],"wishes":"Något med sting."}' &&
  r.body.interview.canFinish === true && /Besökaren: Ris från igår\./.test(state.claude[0]?.prompt) && state.allows.length === 0,
  {r, row});

reset();
row = seed();
const both = await Promise.all([call({action: 'say', id: row.id, message: 'Ris'}), call({action: 'say', id: row.id, message: 'Ris'})]);
check('say: two at once → one 409, the answer stored once',
  both.map(answer => answer.status).sort().join() === '200,409' && both.find(answer => answer.status === 409)?.body.error === 'Restreportern svarar redan. Vänta ett ögonblick.' &&
  row.visitor_turns === 1 && row.messages.length === 3 && state.claude.length === 1, {both, row});

reset();
row = seed();
state.answers = [529, 529];
r = await call({action: 'say', id: row.id, message: 'Ris'});
const failed = {status: r.status, error: r.body.error, turns: row.visitor_turns, messages: row.messages.length, busy: row.busy_until};
r = await call({action: 'say', id: row.id, message: 'Ris'});
check('say: Claude busy → 503, nothing counted, the interview can be answered again',
  failed.status === 503 && failed.error === `${busyText} Svaret räknas inte.` && failed.turns === 0 && failed.messages === 1 && failed.busy === null &&
  r.status === 200 && row.visitor_turns === 1 && state.allows.length === 0 && state.refunds.length === 0, {failed, r});

reset();
row = seed();
state.answers = [turn({reply: ''}), turn({reply: ''})];
r = await call({action: 'say', id: row.id, message: 'Ris'});
const unusable = r;
r = await call({action: 'say', id: row.id, message: 'Ris'});
check("say: a reply Claude gave but the page can't use counts as an answer, so it can't be asked for without end",
  unusable.status === 502 && unusable.body.error === 'Restreportern tappade tråden. Prova att svara med andra ord. Svaret räknas ändå.' &&
  r.status === 502 && row.visitor_turns === 2 && row.messages.length === 1 && row.busy_until === null && row.status === 'open' &&
  state.claude.length === 2 && state.refunds.length === 0, {unusable, r, row});

reset();
row = seed({visitor_turns: 3});
state.answers = [turn({ready: true, reply: 'Då skriver jag ihop en laxpasta.', suggestions: [], pantry: ['Lax'], wishes: 'Pasta.'})];
r = await call({action: 'say', id: row.id, message: 'Lax och pasta'});
check("say: ready without a food the site recognises isn't ready, and asks for one",
  r.status === 200 && r.body.ready === false && r.body.interview.canFinish === false && r.body.interview.answersLeft === 8 &&
  !/skriver jag/.test(String(row.messages.at(-1)?.text)) && /affären/.test(String(row.messages.at(-1)?.text)), {r, row});

reset();
row = seed({visitor_turns: 11, brief: {pantry: ['Purjolök'], wishes: ''}});
state.answers = [turn({ready: false, suggestions: ['Ja']})];
r = await call({action: 'say', id: row.id, message: 'Inget mer'});
check("say: the last answer's prompt says so, and the reply is ready",
  r.status === 200 && r.body.ready === true && r.body.interview.answersLeft === 0 && /sista svar/.test(state.claude[0]?.prompt) &&
  JSON.stringify(row.messages.at(-1)?.suggestions) === '[]', {r, prompt: state.claude[0]?.prompt});

reset();
row = seed({visitor_turns: 12});
r = await call({action: 'say', id: row.id, message: 'En sak till'});
check('say: no answers left → 409, no Claude call',
  r.status === 409 && r.body.error === 'Restreportern har fått alla svar den kan ta emot. Tryck på Skriv receptet nu.' &&
  state.claude.length === 0 && row.busy_until === null && row.visitor_turns === 12, {r, row});

reset();
row = seed({user_id: B});
r = await call({action: 'say', id: row.id, message: 'Ris'});
const other = r;
r = await call({action: 'say', id: 'not-an-id', message: 'Ris'});
check("say: another user's interview, or a made-up id → 404",
  other.status === 404 && other.body.error === 'Intervjun finns inte.' && r.status === 404 && r.body.error === 'Intervjun finns inte.' &&
  row.messages.length === 1 && row.busy_until === null && state.claude.length === 0, {other, r});

reset();
row = seed({status: 'done', recipe_id: RECIPE});
r = await call({action: 'say', id: row.id, message: 'Ris'});
check('say: a finished interview → 409, already done', r.status === 409 && r.body.error === 'Intervjun är redan klar.' && state.claude.length === 0, r);

reset();
row = seed();
r = await call({action: 'say', id: row.id, message: ' \n '});
check('say: an empty message → 400, nothing claimed', r.status === 400 && r.body.error === 'Skriv något först.' && row.busy_until === null && state.claude.length === 0, r);

// Writing the recipe
reset();
row = seed({visitor_turns: 4, brief: {pantry: ['Purjolök', 'Något okänt'], wishes: 'Något med sting.'}});
r = await call({action: 'finish', id: row.id});
const recipeCall = state.claude[0];
check('finish: the recipe is written from the brief with the wishes, saved to the book, the interview done',
  r.status === 200 && r.body.id === RECIPE && r.body.saved === true && r.body.saveFor === A && r.body.recipe?.title === 'Potatisgratäng' &&
  /- Purjolök \(purjolok\)/.test(recipeCall?.prompt) && /- Något okänt/.test(recipeCall?.prompt) &&
  recipeCall?.prompt.endsWith('Önskemål från samtalet med Restreportern:\nNågot med sting.') &&
  (recipeCall?.body as {model?: string}).model === 'claude-sonnet-5-5' && !recipeCall?.system.includes('You are Restreportern') &&
  state.stored[0]?.save_for === A && row.status === 'done' && row.recipe_id === RECIPE && row.busy_until === null &&
  state.allows.length === 0 && state.refunds.length === 0, {r, prompt: recipeCall?.prompt, row});

reset();
row = seed({brief: {pantry: ['Något okänt'], wishes: 'Snabbt.'}});
r = await call({action: 'finish', id: row.id});
check('finish: no recognised food → 400, the interview still open',
  r.status === 400 && r.body.error === 'Berätta först om något du har hemma, så att receptet har något att utgå från.' &&
  row.status === 'open' && row.busy_until === null && state.claude.length === 0, {r, row});

reset();
row = seed({brief: {pantry: ['Purjolök'], wishes: ''}});
state.profile = {diets: ['Vegan'], avoid: [], servings: null, max_cooking_minutes: null, birth_year: null};
state.answers = [{...goodDraft, unsuitable: true}];
r = await call({action: 'finish', id: row.id});
check('finish: unsuitable → 422, the interview open again, nothing refunded',
  r.status === 422 && r.body.error === 'Det du har hemma passar inte dina preferenser. Berätta om något mer, eller ändra preferenserna på din profil.' &&
  row.status === 'open' && row.busy_until === null && state.refunds.length === 0 && /- Kost: veganskt/.test(state.claude[0]?.prompt) &&
  state.allows.length === 0 && row.failed_recipes === 1, {r, row});

reset();
row = seed({brief: {pantry: ['Purjolök'], wishes: ''}});
state.answers = [529, 529];
r = await call({action: 'finish', id: row.id});
check('finish: Claude busy → 503, the interview open again, nothing refunded',
  r.status === 503 && r.body.error === `${busyText} Försöket räknas inte.` && row.status === 'open' && row.busy_until === null &&
  state.refunds.length === 0 && state.stored.length === 0 && state.allows.length === 0 && row.failed_recipes === 0, {r, row});

reset();
row = seed({brief: {pantry: ['Purjolök'], wishes: ''}});
state.profile = {diets: ['Vegan'], avoid: [], servings: null, max_cooking_minutes: null, birth_year: null};
state.answers = [{...goodDraft, unsuitable: true}];
const paid = await call({action: 'finish', id: row.id});
const afterPaid = {allows: state.allows.length, failed: row.failed_recipes};
state.allow.recipe = false;
const refused = await call({action: 'finish', id: row.id});
const afterRefused = {claude: state.claude.length, status: row.status, busy: row.busy_until};
state.allow.recipe = true;
r = await call({action: 'finish', id: row.id});
check("finish: after a recipe Claude wrote but couldn't be used, each try takes one of the address's recipes",
  paid.status === 422 && afterPaid.allows === 0 && afterPaid.failed === 1 &&
  refused.status === 429 && /recept/.test(refused.body.error) && afterRefused.claude === 1 && afterRefused.status === 'open' && afterRefused.busy === null &&
  r.status === 200 && state.allows.map(allow => allow.p_kind).join() === 'recipe,recipe' && row.status === 'done',
  {paid, afterPaid, refused, afterRefused, r, allows: state.allows});

reset();
row = seed({brief: {pantry: ['Purjolök'], wishes: ''}, failed_recipes: 1});
state.answers = [529, 529];
r = await call({action: 'finish', id: row.id});
check("finish: a later try Claude doesn't answer gives its recipe back",
  r.status === 503 && r.body.error === `${busyText} Försöket räknas inte.` && state.allows.map(allow => allow.p_kind).join() === 'recipe' &&
  state.refunds.map(refund => refund.p_kind).join() === 'recipe' && row.failed_recipes === 1 && row.status === 'open' && row.busy_until === null,
  {r, allows: state.allows, refunds: state.refunds, row});

reset();
row = seed({status: 'writing', busy_until: new Date(Date.now() + 60 * 1000).toISOString(), brief: {pantry: ['Purjolök'], wishes: ''}});
r = await call({action: 'finish', id: row.id});
check('finish: while the recipe is being written → 409, nothing written twice',
  r.status === 409 && r.body.error === 'Restreportern svarar redan. Vänta ett ögonblick.' && state.claude.length === 0, r);

// Coming back
reset();
const hours = (n: number) => new Date(Date.now() - n * 60 * 60 * 1000).toISOString();
seed({updated_at: hours(30)});
const recent = seed({updated_at: hours(1)});
seed({updated_at: hours(0.5), status: 'done'});
seed({updated_at: hours(0.2), user_id: B});
r = await call({action: 'load'});
const found = r;
recent.updated_at = hours(25);
r = await call({action: 'load'});
check('load: returns the interview from the last day, not an older one',
  found.status === 200 && found.body.interview?.id === recent.id && r.status === 200 && r.body.interview === null && state.claude.length === 0, {found, r});

reset();
row = seed({status: 'writing', busy_until: hours(0.1), brief: {pantry: ['Purjolök'], wishes: ''}});
r = await call({action: 'load'});
const shown = r;
r = await call({action: 'finish', id: row.id});
check('load: an interview abandoned while writing shows as open and can be finished',
  shown.body.interview?.status === 'open' && shown.body.interview.canFinish === true && r.status === 200 && row.status === 'done', {shown, r});

reset();
r = await call({action: 'nonsense'});
check('an unknown action → 400', r.status === 400, r);

log(failures ? `${failures} failed` : 'all passed');
Deno.exit(failures ? 1 : 0);
