// POST {action, …} → Restreportern's interview on intervju.html, one step per request:
//
//   load                  → {interview}: the visitor's unfinished interview from the last 24 hours, or null
//   start  {pantry}       → {interview}: a new interview, opened with Restreportern's first question.
//                           `pantry` is the names on the visitor's fridge list in the browser.
//   say    {id, message}  → {interview, ready}: the visitor's answer and Restreportern's next question.
//                           `ready` says Restreportern has enough, and the page goes on to finish.
//   finish {id}           → {id, recipe, saved, saveFor}: the recipe, as generate-recipe answers
//
// Signed-in visitors only: the function is public (verify_jwt is off in config.toml) and checks the
// access token in the Authorization header itself (_shared/auth.ts). The conversation is kept in
// recipe_interviews (…_recipe_interviews.sql), which only this function reads and writes, so a reload
// or another device picks it up where it was. Restreportern's instructions, the request for each turn
// and the checks on its answers are _shared/interview.ts; the recipe is written by
// _shared/write-recipe.ts, like the button's on the home page.
//
// Starting takes one of the account's interviews for the day and one of the address's recipes
// (_shared/limits.ts). The answers and the recipe at the end come with it. Whatever Claude answered
// was paid for, so it counts even when it can't be used: an answer Restreportern couldn't reply to
// uses one of the interview's answers, and a recipe that failed makes the next try take a recipe.
// Only "Claude didn't answer" (ClaudeUnavailable) is free to try again.
import {type Caller, userFor} from '../_shared/auth.ts';
import {askClaude, ClaudeUnavailable, efforts, models} from '../_shared/claude.ts';
import {db} from '../_shared/db.ts';
import {foodKeyFor} from '../_shared/foods.ts';
import {isUuid, readJson, serve, VisitorError} from '../_shared/http.ts';
import {
  briefItems, canFinish, cleanTurn, cleanVisitorMessage, type InterviewMessage, interviewPrompt, type InterviewRow,
  interviewSystem, publicInterview, type Turn, turnSchema
} from '../_shared/interview.ts';
import {checkCap, interviewTurns, refundCap} from '../_shared/limits.ts';
import {cleanName, type PantryItem, UnsuitableError} from '../_shared/recipe.ts';
import {preferencesFor, writeRecipe} from '../_shared/write-recipe.ts';

interface Row extends InterviewRow {
  busy_until: string | null;
  failed_recipes: number;
}

const columns = 'id, status, messages, visitor_turns, brief, recipe_id, busy_until';
const busy = 'Restreportern svarar redan. Vänta ett ögonblick.';
// Claude never answered, so nothing was stored and the visitor loses nothing by trying again.
const noAnswer = (lost: string) => new VisitorError(503, `Vi får inget svar just nu. Prova igen om en stund. ${lost}`);

function interviewId(value: unknown): string {
  if (!isUuid(value)) throw new VisitorError(404, 'Intervjun finns inte.');
  return value.toLowerCase();
}

// One of Restreportern's turns: its answer to the conversation so far, cleaned for the page.
async function ask(prompt: string, last: boolean): Promise<Turn> {
  const answer = await askClaude<unknown>({
    label: 'interview',
    model: models.interview(),
    effort: efforts.interview(),
    system: interviewSystem,
    content: [{type: 'text', text: prompt}],
    schema: turnSchema
  });
  return cleanTurn(answer, {last});
}

const writerMessage = (turn: Turn): InterviewMessage =>
  ({from: 'writer', text: turn.reply, short: turn.short, suggestions: turn.suggestions});

// An interview left "writing" after its claim ran out was abandoned mid-recipe (the request stopped).
// claim_interview lets it be finished again, so the page shows it as open.
function forPage(row: Row) {
  const abandoned = row.status === 'writing' && row.busy_until != null && Date.parse(row.busy_until) < Date.now();
  return publicInterview(abandoned ? {...row, status: 'open'} : row, interviewTurns());
}

// Claims the interview for this request (claim_interview), or says why it can't be had.
async function claim(id: string, user: Caller, finish: boolean): Promise<Row> {
  const {data, error} = await db.rpc('claim_interview', {p_id: id, p_user: user.id, p_finish: finish});
  if (error) throw error;
  if (data) return data as Row;
  const {data: rows, error: readError} = await db.from('recipe_interviews').select('status').eq('id', id).eq('user_id', user.id).limit(1);
  if (readError) throw readError;
  // Someone else's interview answers like one that doesn't exist.
  if (!rows?.length) throw new VisitorError(404, 'Intervjun finns inte.');
  if (rows[0].status === 'done') throw new VisitorError(409, 'Intervjun är redan klar.');
  throw new VisitorError(409, busy);
}

// Lets go of a claim, with what the failed try counted, so the visitor can try again at once. If that
// fails, the claim runs out by itself within two minutes.
async function release(id: string, user: Caller, counted: Record<string, unknown> = {}): Promise<void> {
  const {error} = await db.from('recipe_interviews').update({status: 'open', busy_until: null, ...counted}).eq('id', id).eq('user_id', user.id);
  if (error) console.error('Could not release the interview:', error.message);
}

async function load(user: Caller) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const {data, error} = await db.from('recipe_interviews').select(columns)
    .eq('user_id', user.id).in('status', ['open', 'writing']).gt('updated_at', since)
    .order('updated_at', {ascending: false}).limit(1);
  if (error) throw error;
  return {interview: data?.length ? forPage(data[0] as Row) : null};
}

async function start(req: Request, user: Caller, body: Record<string, unknown>) {
  const fridge: PantryItem[] = [];
  for (const value of (Array.isArray(body.pantry) ? body.pantry : []).slice(0, 60)) {
    const name = cleanName(value);
    if (name) fridge.push({name, key: foodKeyFor(name)});
  }
  await checkCap(req, 'interview', user.id);
  try {
    await checkCap(req, 'recipe');
  } catch (error) {
    await refundCap(req, 'interview', user.id);
    throw error;
  }

  let turn: Turn;
  try {
    const preferences = await preferencesFor(user.id);
    turn = await ask(interviewPrompt({fridge, preferences, messages: [], brief: {pantry: [], wishes: ''}, answersLeft: interviewTurns()}), false);
  } catch (error) {
    if (!(error instanceof ClaudeUnavailable)) throw error;
    console.error(error);
    await refundCap(req, 'interview', user.id);
    await refundCap(req, 'recipe');
    throw noAnswer('Försöket räknas inte.');
  }

  // One interview at a time: a new one ends those before it.
  const {error: closeError} = await db.from('recipe_interviews').update({status: 'done', busy_until: null})
    .eq('user_id', user.id).in('status', ['open', 'writing']);
  if (closeError) throw closeError;
  const {data, error} = await db.from('recipe_interviews')
    .insert({user_id: user.id, messages: [writerMessage(turn)], brief: {pantry: turn.pantry, wishes: turn.wishes}})
    .select(columns).single();
  if (error) throw error;
  return {interview: forPage(data as Row)};
}

async function say(user: Caller, body: Record<string, unknown>) {
  const id = interviewId(body.id);
  const message = cleanVisitorMessage(body.message);
  if (!message) throw new VisitorError(400, 'Skriv något först.');
  const row = await claim(id, user, false);
  const maxTurns = interviewTurns();
  if (row.visitor_turns >= maxTurns) {
    await release(id, user);
    throw new VisitorError(409, 'Restreportern har fått alla svar den kan ta emot. Tryck på Skriv receptet nu.');
  }

  const answersLeft = maxTurns - row.visitor_turns - 1;
  const messages: InterviewMessage[] = [...row.messages, {from: 'visitor', text: message}];
  let turn: Turn;
  try {
    const preferences = await preferencesFor(user.id);
    turn = await ask(interviewPrompt({fridge: [], preferences, messages, brief: row.brief, answersLeft}), answersLeft === 0);
  } catch (error) {
    console.error(error);
    // Claude didn't answer: nothing is stored or counted, and the page can send the answer again.
    if (error instanceof ClaudeUnavailable) {
      await release(id, user);
      throw noAnswer('Svaret räknas inte.');
    }
    // Claude answered, but not with a turn the page can use (TurnError, a refusal, a cut-off answer).
    // The visitor's words aren't stored, but the answer counts, so this can't be repeated without end.
    await release(id, user, {visitor_turns: row.visitor_turns + 1, updated_at: new Date().toISOString()});
    throw new VisitorError(502, 'Restreportern tappade tråden. Prova att svara med andra ord. Svaret räknas ändå.');
  }

  const {data, error} = await db.from('recipe_interviews').update({
    messages: [...messages, writerMessage(turn)],
    visitor_turns: row.visitor_turns + 1,
    brief: {pantry: turn.pantry, wishes: turn.wishes},
    busy_until: null,
    updated_at: new Date().toISOString()
  }).eq('id', id).eq('user_id', user.id).select(columns).single();
  if (error) throw error;
  return {interview: forPage(data as Row), ready: turn.ready};
}

// The first try came with the start, and isn't given back. A failed recipe leaves the interview open;
// once Claude has written one that couldn't be used, each further try takes one of the address's
// recipes, like pressing the home page's button again, and is given back if Claude doesn't answer.
async function finish(req: Request, user: Caller, body: Record<string, unknown>) {
  const id = interviewId(body.id);
  const row = await claim(id, user, true);
  if (!canFinish(row.brief)) {
    await release(id, user);
    throw new VisitorError(400, 'Berätta först om något du har hemma, så att receptet har något att utgå från.');
  }
  const extraTry = row.failed_recipes > 0;
  if (extraTry) {
    try {
      await checkCap(req, 'recipe');
    } catch (error) {
      await release(id, user);
      throw error;
    }
  }

  let written;
  try {
    const preferences = await preferencesFor(user.id);
    written = await writeRecipe({items: briefItems(row.brief), preferences, wishes: row.brief.wishes, saveFor: user.id});
  } catch (error) {
    if (error instanceof ClaudeUnavailable) {
      console.error(error);
      await release(id, user);
      if (extraTry) await refundCap(req, 'recipe');
      throw noAnswer('Försöket räknas inte.');
    }
    await release(id, user, {failed_recipes: row.failed_recipes + 1});
    if (error instanceof UnsuitableError) {
      throw new VisitorError(422, 'Det du har hemma passar inte dina preferenser. Berätta om något mer, eller ändra preferenserna på din profil.');
    }
    throw error;
  }

  // The recipe is in the visitor's book whatever happens here, so a failure is only logged: the claim
  // runs out, and the interview shows as open again.
  const {error} = await db.from('recipe_interviews')
    .update({status: 'done', recipe_id: written.id, busy_until: null, updated_at: new Date().toISOString()})
    .eq('id', id).eq('user_id', user.id);
  if (error) console.error('Could not close the interview:', error.message);
  return written;
}

serve(['POST'], async req => {
  // The sign-in first, so a signed-out visitor is told that whatever they sent.
  const user = await userFor(req);
  if (!user) throw new VisitorError(401, 'Logga in för att prata med Restreportern.');
  const body = await readJson(req);
  switch (body.action) {
    case 'load': return await load(user);
    case 'start': return await start(req, user, body);
    case 'say': return await say(user, body);
    case 'finish': return await finish(req, user, body);
    default: throw new VisitorError(400, 'Fel sorts anrop.');
  }
});
