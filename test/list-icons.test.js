// The icons a shopping list can have (src/js/list-icons.js): the same 25 as the files in
// src/assets/icons/picker/ and the database's check (…_shopping_list_icons.sql), each with a Swedish
// name, and nothing else ever reaches an image's address.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { defaultListIcon, listIcon, listIconUrl, listIcons } from '../src/js/list-icons.js';

const root = new URL('..', import.meta.url);
const files = readdirSync(new URL('src/assets/icons/picker/', root)).filter(file => file.endsWith('.svg')).map(file => file.slice(0, -4));
const names = listIcons.map(icon => icon.name);

test('the icons are the 25 files in assets/icons/picker, the basket first', () => {
  assert.equal(listIcons.length, 25);
  assert.deepEqual([...names].sort(), [...files].sort());
  assert.equal(names[0], 'shopping-basket');
  assert.equal(defaultListIcon, 'shopping-basket');
});

test('each icon has a Swedish name of its own', () => {
  const labels = listIcons.map(icon => icon.label);
  assert.ok(labels.every(label => typeof label === 'string' && /^[A-ZÅÄÖ][a-zåäö]+$/.test(label)), labels);
  assert.equal(new Set(labels).size, 25);
});

test('the database knows the same icons, in the same order', () => {
  const migration = readFileSync(new URL('supabase/migrations/20261202160000_shopping_list_icons.sql', root), 'utf8');
  const list = migration.match(/select array\[([^\]]+)\]::text\[\]/)?.[1];
  assert.ok(list, 'shopping_list_icons() has its array');
  assert.deepEqual([...list.matchAll(/'([a-z-]+)'/g)].map(match => match[1]), names);
});

test('an unknown icon, or none, is the basket', () => {
  for (const name of [undefined, null, '', 'rocket', '../house', 'house.svg', 'House', {}, 42]) assert.equal(listIcon(name), 'shopping-basket', String(name));
  assert.equal(listIcon('cake'), 'cake');
});

test('an icon\'s address is its file in assets/icons/picker, whatever the page', () => {
  assert.match(listIconUrl('cake'), /\/src\/assets\/icons\/picker\/cake\.svg$/);
  assert.match(listIconUrl('../../secret'), /\/src\/assets\/icons\/picker\/shopping-basket\.svg$/);
});
