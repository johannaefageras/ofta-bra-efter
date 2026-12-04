// Restreportern, the interviewer on intervju.html: its instructions (from supabase/prompts/), the request
// for each turn, the answer format, and the checks that turn its answer into what the page shows. The
// interview function (supabase/functions/interview) stores the conversation and calls Claude; nothing
// here uses Deno, so `npm test` can run it (test/interview.test.js).
//
// Each turn sends the whole conversation as a transcript in one message rather than as a list of
// earlier turns. Claude's earlier answers (and their thinking) are never sent back, the visitor's words
// sit on lines marked as theirs, and the request is one string a test can read.
import {foldName, foodKeyFor} from './foods.ts';
import {prompts} from './prompts.ts';
import {cleanName, type PantryItem} from './recipe.ts';

export interface InterviewMessage {
  from: 'visitor' | 'writer';
  text: string;
  // On Restreportern's messages: the question in a few words, and the answers it offered to tap.
  short?: string;
  suggestions?: string[];
}

// What Restreportern has understood so far: the foods at home, and everything else in a sentence or two.
export interface Brief {
  pantry: string[];
  wishes: string;
}

// One answer from Claude, cleaned (cleanTurn).
export interface Turn {
  reply: string;
  short: string;
  suggestions: string[];
  ready: boolean;
  pantry: string[];
  wishes: string;
}

// A row of recipe_interviews (supabase/migrations/…_recipe_interviews.sql), as far as the page needs it.
export interface InterviewRow {
  id: string;
  status: 'open' | 'writing' | 'done';
  messages: InterviewMessage[];
  visitor_turns: number;
  brief: Brief;
  recipe_id: string | null;
}

// What the interview function answers with (src/js/interview.js draws it).
export interface PublicInterview {
  id: string;
  status: InterviewRow['status'];
  messages: InterviewMessage[];
  brief: Brief;
  answersLeft: number;
  canFinish: boolean;
  recipeId: string | null;
}

const text = {type: 'string'};
const list = {type: 'array', items: text};
export const turnSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'short', 'suggestions', 'ready', 'pantry', 'wishes'],
  properties: {reply: text, short: text, suggestions: list, ready: {type: 'boolean'}, pantry: list, wishes: text}
};

// Restreportern's instructions, which Claude reads before every turn. They live in
// supabase/prompts/restreportern.md: edit them there and run `npm run supabase-data`.
export const interviewSystem: string = prompts.restreportern;

function situation(messages: InterviewMessage[], fridge: PantryItem[], answersLeft: number): string {
  if (!messages.length) {
    return fridge.length
      ? 'Det här är början av intervjun. Presentera dig och ställ din första fråga.'
      : 'Det här är början av intervjun. Kyllistan är tom, så presentera dig och fråga vad som finns hemma.';
  }
  if (answersLeft <= 0) return 'Det var besökarens sista svar. Avsluta nu: ready ska vara true.';
  if (answersLeft === 1) return 'Besökaren kan svara en gång till. Säg det i din fråga.';
  return `Besökaren kan svara ${answersLeft} gånger till.`;
}

// The request for one turn. Every message is a single line (cleanVisitorMessage, cleanTurn), so a
// visitor can't start a line of their own that looks like Restreportern's.
export function interviewPrompt({fridge, preferences, messages, brief, answersLeft}: {
  fridge: PantryItem[];
  preferences: string;
  messages: InterviewMessage[];
  brief: Brief;
  answersLeft: number;
}): string {
  const sections: string[] = [];
  if (!messages.length && fridge.length) {
    sections.push(`Kyllistan i webbläsaren:\n${fridge.map(item => `- ${item.name}${item.key ? ` (${item.key})` : ''}`).join('\n')}`);
  }
  if (preferences) sections.push(preferences);
  if (messages.length) {
    const pantry = briefItems(brief).map(item => `${item.name}${item.key ? ` (${item.key})` : ''}`);
    sections.push(`Anteckningarna hittills:\nHemma: ${pantry.join(', ') || 'inget än'}\nÖnskemål: ${brief.wishes || 'inga än'}`);
    const lines = messages.map(message => `${message.from === 'writer' ? 'Restreportern' : 'Besökaren'}: ${message.text}`);
    sections.push(`Samtalet hittills:\n${lines.join('\n')}`);
  }
  sections.push(situation(messages, fridge, answersLeft));
  return sections.join('\n\n');
}

// One line of the visitor's own words, or null when there's nothing to send.
export function cleanVisitorMessage(value: unknown): string | null {
  return line(value, 500) || null;
}

function line(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

// An answer with nothing to say to the visitor.
export class TurnError extends Error {}

// In place of a wrap-up the server won't follow: the page can't write a recipe from foods the site
// doesn't recognise (canFinish), so Restreportern asks once more instead of saying it's writing.
const askForAFood = {
  reply: 'En sak innan jag skriver: jag känner inte igen något av det du har hemma än. Skriv det som det heter i affären, till exempel laxfilé i stället för lax, eller berätta vad mer som finns hemma.',
  short: 'Vad heter det i affären?'
};

// Claude's answer as the page shows it. The schema keeps the shape; this keeps the lengths, drops
// repeats, makes the last turn the end whatever Claude said, and holds back a wrap-up that comes
// before a food the site recognises.
export function cleanTurn(answer: unknown, {last}: {last: boolean}): Turn {
  const source = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>;
  const reply = line(source.reply, 400);
  if (!reply) throw new TurnError('Restreportern sent no reply.');

  const suggestions: string[] = [];
  const offered = new Set<string>();
  for (const value of last || !Array.isArray(source.suggestions) ? [] : source.suggestions) {
    const suggestion = line(value, 1000);
    if (!suggestion || suggestion.length > 40 || offered.has(foldName(suggestion))) continue;
    offered.add(foldName(suggestion));
    suggestions.push(suggestion);
    if (suggestions.length === 3) break;
  }

  const pantry: string[] = [];
  const known = new Set<string>();
  for (const value of Array.isArray(source.pantry) ? source.pantry : []) {
    const name = cleanName(value);
    if (!name || known.has(foldName(name))) continue;
    known.add(foldName(name));
    pantry.push(name);
    if (pantry.length === 30) break;
  }

  const wishes = line(source.wishes, 600);
  if (!last && source.ready === true && !canFinish({pantry, wishes})) {
    return {...askForAFood, suggestions: [], ready: false, pantry, wishes};
  }
  return {
    reply,
    short: line(source.short, 60),
    suggestions,
    ready: last || source.ready === true,
    pantry,
    wishes
  };
}

// The brief's foods as the recipe writer takes them: each name with its key, or null.
export function briefItems(brief: Brief): PantryItem[] {
  return brief.pantry.map(name => ({name, key: foodKeyFor(name)}));
}

// The recipe needs something to start from, like the button's (generate-recipe): one food the site knows.
export function canFinish(brief: Brief): boolean {
  return briefItems(brief).some(item => item.key);
}

// A stored brief, whatever the database holds.
function cleanBrief(value: unknown): Brief {
  const source = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    pantry: Array.isArray(source.pantry) ? source.pantry.filter((name): name is string => typeof name === 'string') : [],
    wishes: typeof source.wishes === 'string' ? source.wishes : ''
  };
}

export function publicInterview(row: InterviewRow, maxTurns: number): PublicInterview {
  const brief = cleanBrief(row.brief);
  return {
    id: row.id,
    status: row.status,
    messages: Array.isArray(row.messages) ? row.messages : [],
    brief,
    answersLeft: Math.max(0, maxTurns - row.visitor_turns),
    canFinish: row.status === 'open' && canFinish(brief),
    recipeId: row.recipe_id
  };
}
