// The minutes in a recipe's "Förberedelse" and "Tillagning" facts, for schema.org prepTime and
// cookTime in its structured data (factMinutes in lib/recipes.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { factMinutes } from '../lib/recipes.js';

test('factMinutes reads minutes and hours, and the part before a "+"', () => {
  assert.equal(factMinutes('15 min'), 15);
  assert.equal(factMinutes('2 tim'), 120);
  assert.equal(factMinutes('1 tim 30 min'), 90);
  assert.equal(factMinutes('20 min + 2 tim kylning'), 20);
  assert.equal(factMinutes('10 min + minst 4 tim i kylen'), 10);
});

test('factMinutes gives null for a range, a missing fact or anything else', () => {
  for (const label of ['10–15 min', undefined, '', 'över natten', 'ca 20 min'])
    assert.equal(factMinutes(label), null, String(label));
});
