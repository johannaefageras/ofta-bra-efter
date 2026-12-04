// Restreportern's turns (supabase/functions/_shared/interview.ts): the prompt it gets, the answer it
// gives, and how that answer is cleaned before the page shows it.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {foodKeyFor} from '../supabase/functions/_shared/foods.ts';
import {
  briefItems, canFinish, cleanTurn, cleanVisitorMessage, interviewPrompt, interviewSystem,
  publicInterview, TurnError, turnSchema
} from '../supabase/functions/_shared/interview.ts';
import {prompts} from '../supabase/functions/_shared/prompts.ts';

const brief = {pantry: ['Purjolök', 'Chorizo'], wishes: 'Något med sting.'};
const messages = [
  {from: 'writer', text: 'Finns det något mer som borde tas om hand?', short: 'Något mer?', suggestions: []},
  {from: 'visitor', text: 'Ris från igår.'}
];

test('food names match keys however they are written', () => {
  assert.equal(foodKeyFor('  PURJOLÖK '), foodKeyFor('purjolök'));
  assert.ok(foodKeyFor('purjolök'));
  assert.equal(foodKeyFor('något helt okänt'), null);
});

test('the turn schema asks for every field and nothing else', () => {
  assert.deepEqual(turnSchema.required.toSorted(), ['pantry', 'ready', 'reply', 'short', 'suggestions', 'wishes']);
  assert.equal(turnSchema.additionalProperties, false);
  assert.match(interviewSystem, /Restreportern/);
});

test('Restreportern\'s instructions are the text in supabase/prompts/restreportern.md', () => {
  const source = readFileSync(new URL('../supabase/prompts/restreportern.md', import.meta.url), 'utf8');
  const text = source.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
  assert.equal(prompts.restreportern, text, 'Run npm run supabase-data after editing supabase/prompts/');
  assert.equal(interviewSystem, prompts.restreportern);
});

test('the opening prompt has the fridge list with keys and says it is the start', () => {
  const text = interviewPrompt({fridge: [{name: 'purjolök', key: foodKeyFor('purjolök')}], preferences: '', messages: [], brief: {pantry: [], wishes: ''}, answersLeft: 12});
  assert.match(text, /purjolök \(/);
  assert.match(text, /början/);
});

test('the prompt marks the visitor\'s words and carries the brief and preferences', () => {
  const text = interviewPrompt({fridge: [], preferences: '- Kost: vegetariskt.', messages, brief, answersLeft: 5});
  assert.match(text, /Besökaren: Ris från igår\./);
  assert.match(text, /Restreportern: Finns det något mer/);
  assert.match(text, /Hemma: Purjolök \(purjolok\), Chorizo \(chorizo\)\n/);
  assert.match(text, /Något med sting\./);
  assert.match(text, /- Kost: vegetariskt\./);
});

test('the prompt warns before the last answer and ends the interview after it', () => {
  assert.match(interviewPrompt({fridge: [], preferences: '', messages, brief, answersLeft: 1}), /en gång till/);
  assert.match(interviewPrompt({fridge: [], preferences: '', messages, brief, answersLeft: 0}), /sista svar/);
});

test('visitor messages are one cleaned line of at most 500 characters', () => {
  assert.equal(cleanVisitorMessage('  ris\u0000 från\n igår '), 'ris från igår');
  assert.equal(cleanVisitorMessage('x'.repeat(600)).length, 500);
  assert.equal(cleanVisitorMessage('   '), null);
  assert.equal(cleanVisitorMessage(42), null);
});

test('cleanTurn trims Claude\'s answer to what the page can show', () => {
  const turn = cleanTurn({
    reply: '  Gårdagens ris är guld. ', short: 'Värmande eller sting?', ready: false,
    suggestions: ['Sting', 'sting', 'Värmande', 'Fräscht', 'En fjärde'], pantry: ['Ris', 'ris', ''], wishes: ' Sting. '
  }, {last: false});
  assert.equal(turn.reply, 'Gårdagens ris är guld.');
  assert.deepEqual(turn.suggestions, ['Sting', 'Värmande', 'Fräscht']);
  assert.deepEqual(turn.pantry, ['Ris']);
  assert.equal(turn.wishes, 'Sting.');
});

test('the last turn is always ready and has nothing to tap', () => {
  const turn = cleanTurn({reply: 'Nu skriver jag.', short: '', ready: false, suggestions: ['Ja'], pantry: [], wishes: ''}, {last: true});
  assert.equal(turn.ready, true);
  assert.deepEqual(turn.suggestions, []);
});

test('a turn without a reply is refused', () => {
  assert.throws(() => cleanTurn({reply: '  ', short: '', ready: false, suggestions: [], pantry: [], wishes: ''}, {last: false}), TurnError);
});

test('the notes say which foods the site recognises, as the fridge list does', () => {
  const text = interviewPrompt({fridge: [], preferences: '', messages, brief: {pantry: ['Purjolök', 'Lax'], wishes: ''}, answersLeft: 5});
  assert.match(text, /Hemma: Purjolök \(purjolok\), Lax\n/);
  assert.match(interviewSystem, /ready[^\n]*recognises/);
});

test('a ready turn without a food the site recognises asks for one instead', () => {
  const wrapUp = {reply: 'Då skriver jag ihop en laxpasta.', short: '', ready: true, suggestions: [], wishes: 'Pasta.'};
  const turn = cleanTurn({...wrapUp, pantry: ['Lax']}, {last: false});
  assert.equal(turn.ready, false);
  assert.doesNotMatch(turn.reply, /skriver jag/);
  assert.match(turn.reply, /affären/);
  assert.ok(turn.short);
  assert.deepEqual(turn.pantry, ['Lax']);
  assert.equal(turn.wishes, 'Pasta.');
  const known = cleanTurn({...wrapUp, pantry: ['Laxfilé']}, {last: false});
  assert.equal(known.ready, true);
  assert.equal(known.reply, 'Då skriver jag ihop en laxpasta.');
  // The last answer ends the interview whatever is known: the page offers Börja om.
  assert.equal(cleanTurn({...wrapUp, pantry: ['Lax']}, {last: true}).ready, true);
});

test('canFinish needs at least one recognised food', () => {
  assert.equal(canFinish({pantry: ['något okänt'], wishes: ''}), false);
  assert.equal(canFinish(brief), true);
  assert.deepEqual(briefItems({pantry: ['något okänt'], wishes: ''}), [{name: 'något okänt', key: null}]);
});

test('publicInterview counts the answers left and hides finishing while busy', () => {
  const row = {id: 'a', status: 'open', messages, visitor_turns: 1, brief, recipe_id: null};
  assert.deepEqual(publicInterview(row, 12), {id: 'a', status: 'open', messages, brief, answersLeft: 11, canFinish: true, recipeId: null});
  assert.equal(publicInterview({...row, status: 'writing'}, 12).canFinish, false);
  assert.equal(publicInterview({...row, visitor_turns: 14}, 12).answersLeft, 0);
});
