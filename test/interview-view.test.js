// What intervju.html shows of an interview (src/js/interview-view.js): the fridge list it starts from,
// the answered questions under Hittills, the current question, and Restreportern's notes.
import assert from 'node:assert/strict';
import test from 'node:test';
import {answeredPairs, currentQuestion, fridgeNames, notesText, questionNumber} from '../src/js/interview-view.js';

const messages = [
  {from: 'writer', text: 'Finns det något mer som borde tas om hand?', short: 'Något mer att ta hand om?', suggestions: []},
  {from: 'visitor', text: 'Ris från igår.'},
  {from: 'writer', text: 'Värmande eller sting?', short: '', suggestions: ['Värmande', 'Sting']},
];

test('the fridge list is sent, the example list is not', () => {
  assert.deepEqual(fridgeNames({items: [' purjolök ', 3, 'chorizo'], example: false}), ['purjolök', 'chorizo']);
  assert.deepEqual(fridgeNames({items: ['purjolök'], example: true}), []);
  assert.deepEqual(fridgeNames(null), []);
});

test('Hittills pairs each answered question with its answer', () => {
  assert.deepEqual(answeredPairs(messages), [{question: 'Något mer att ta hand om?', answer: 'Ris från igår.'}]);
  assert.equal(currentQuestion(messages).text, 'Värmande eller sting?');
  assert.equal(questionNumber(messages), 2);
});

test('the notes read like the mockup', () => {
  assert.equal(notesText({pantry: ['purjolök', 'chorizo'], wishes: 'vill ha sting'}), 'purjolök, chorizo · vill ha sting');
  assert.equal(notesText({pantry: [], wishes: ''}), '');
});
