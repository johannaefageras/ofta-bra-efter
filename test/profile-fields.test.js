// Kön and Ålder on profil.html match what the database accepts and counts
// (supabase/migrations/20261203140000_profile_gender_age.sql).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('..', import.meta.url);
const page = readFileSync(new URL('src/pages/profil.njk', root), 'utf8');
const migration = readFileSync(new URL('supabase/migrations/20261203140000_profile_gender_age.sql', root), 'utf8');
const options = [...page.matchAll(/<option value="([a-z]*)">([^<]+)<\/option>/g)].map(match => [match[1], match[2]]);

test('Kön offers Välj and the four answers, in order', () => {
  assert.deepEqual(options, [['', 'Välj'], ['woman', 'Kvinna'], ['man', 'Man'], ['other', 'Annat'], ['undisclosed', 'Vill ej uppge']]);
});

test('the database knows the same four keys, with the same labels', () => {
  const list = migration.match(/gender in \(([^)]+)\)/)?.[1];
  assert.ok(list, 'the gender check has its list');
  assert.deepEqual([...list.matchAll(/'([a-z]+)'/g)].map(match => match[1]), options.slice(1).map(([key]) => key));
  for (const [key, label] of options.slice(1)) assert.ok(migration.includes(`when '${key}' then '${label}'`), key);
});

test('Ålder takes whole numbers from 13 to 110', () => {
  const input = page.match(/<input id="profile-age"[^>]*>/)?.[0];
  assert.ok(input, 'profil.njk has the age field');
  for (const attribute of ['type="number"', 'min="13"', 'max="110"', 'step="1"', 'inputmode="numeric"'])
    assert.ok(input.includes(attribute), attribute);
});

test('the privacy page says which ages reach Anthropic, and that gender never does', () => {
  const privacy = readFileSync(new URL('src/pages/integritet.njk', root), 'utf8');
  const recipes = privacy.split('<li>').find(item => item.includes('Anthropic, som skriver receptet'));
  assert.ok(recipes, 'the page has the item about new recipes');
  assert.match(recipes, /åldersgrupp/);
  assert.match(recipes, /kön skickas aldrig/i);
});

test('the page starts with the plain profile picture, square, for profile.js to change', () => {
  const picture = page.match(/<div class="doodle-lineup">(<img [^>]*>)<\/div>/)?.[1];
  assert.ok(picture, 'profil.njk has its picture');
  for (const attribute of ['src="assets/icons/user-in-frame.svg"', 'width="140"', 'height="140"', 'data-profile-picture'])
    assert.ok(picture.includes(attribute), attribute);
});
