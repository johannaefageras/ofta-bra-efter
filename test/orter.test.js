// The herbs in src/orter/ (orter/orter.11tydata.js; orter/_mall.md explains the fields): every herb has
// its text, values the page and the filter know (lib/orter.js), a bouquet and a cover, and the herbs
// and recipes it names exist. Each test lists every herb that fails it. Then the helpers the pages use.
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';
import {dishes, finds, grounds, herbFind, herbNeighbours, herbsUsing, keeps, sharedHerbRecipes, sortHerbs, tastes, types} from '../lib/orter.js';

const src = path => new URL(`../src/${path}`, import.meta.url);
const slugs = readdirSync(src('orter/'))
  .filter(name => name.endsWith('.md') && name !== '_mall.md')
  .map(name => name.slice(0, -3));
const herbs = slugs.map(slug => ({
  slug,
  data: yaml.load(readFileSync(src(`orter/${slug}.md`), 'utf8').match(/^---\n([\s\S]*?)\n---/)[1])
}));

// Each herb's problems, as "slug: problem" lines; none passes.
const problems = check => herbs.flatMap(({slug, data}) => check(data, slug).map(problem => `${slug}: ${problem}`));
const isList = value => Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';
const sized = (list, min, max) => isList(list) && list.length >= min && list.length <= max;

test('there are herbs', () => {
  assert.ok(herbs.length > 0);
});

test('every herb has its own ground, unlike the herbs before and after it A–Ö, and none its flowers\' colour', () => {
  assert.deepEqual(grounds, ['rosa', 'lavendel', 'smör']);
  assert.deepEqual(problems(data => grounds.includes(data.bakgrund) ? [] : [`bakgrund: ${data.bakgrund}`]), []);
  // A filter shows the cards A–Ö, so herbs next to each other there differ.
  const sorted = sortHerbs(herbs);
  assert.deepEqual(sorted.filter((item, index) => item.data.bakgrund === sorted[index + 1]?.data.bakgrund).map(item => item.slug), []);
  for (const ground of grounds)
    assert.ok(herbs.filter(item => item.data.bakgrund === ground).length >= herbs.length / 4, ground);
  // From the drawings: purple flowers or stems, yellow flowers or bulbs, pink flowers.
  const clashes = {
    lavendel: ['bronsfankal', 'graslok', 'lavendel', 'pepparmynta', 'thaibasilika'],
    smör: ['citrongras', 'citrontimjan', 'krondill'],
    rosa: ['oregano', 'sommarkyndel']
  };
  for (const [ground, clashing] of Object.entries(clashes))
    assert.deepEqual(herbs.filter(item => clashing.includes(item.slug) && item.data.bakgrund === ground).map(item => item.slug), [], `on ${ground}`);
});

test('every herb has its text', () => {
  const fields = ['namn', 'latin', 'bildAlt', 'intro', 'namnet', 'knivOchVarme', 'passarTill', 'hallFrasch', 'raddaEnRest'];
  assert.deepEqual(problems(data => fields.filter(field => !isText(data[field])).map(field => `${field} is empty`)), []);
});

test('the herbs that can be mistaken or cause allergies say so', () => {
  const required = ['ramslok', 'tradgardssyra', 'bladselleri', 'selleriblad'];
  assert.deepEqual(problems((data, slug) => required.includes(slug) && !isText(data.braAttVeta) ? ['braAttVeta is empty'] : []), []);
});

test('every herb has a type, tastes, a way to keep it, a place to find it and dishes the page knows', () => {
  assert.deepEqual(problems(data => [
    ...(Object.hasOwn(types, data.typ) ? [] : [`typ: ${data.typ}`]),
    ...(sized(data.smak, 1, 2) ? [] : ['smak is not 1–2 values']),
    ...(data.smak ?? []).filter(taste => !Object.hasOwn(tastes, taste)).map(taste => `smak: ${taste}`),
    ...(Object.hasOwn(keeps, data.frysa) ? [] : [`frysa: ${data.frysa}`]),
    ...(Object.hasOwn(finds, data.hitta) ? [] : [`hitta: ${data.hitta}`]),
    ...(sized(data.passar, 2, 5) ? [] : ['passar is not 2–5 values']),
    ...(data.passar ?? []).filter(dish => !Object.hasOwn(dishes, dish)).map(dish => `passar: ${dish}`),
    ...(data.sasong == null || typeof data.sasong === 'string' ? [] : ['sasong is not text']),
    ...(data.alias == null || isList(data.alias) ? [] : ['alias is not a list'])
  ]), []);
});

test('every herb has a bouquet for its card and a cover for its page, and every drawing a herb', () => {
  assert.deepEqual(problems((data, slug) => [
    ...(existsSync(src(`assets/icons/orter/${slug}.svg`)) ? [] : ['no bouquet in assets/icons/orter/']),
    ...(existsSync(src(`assets/covers/orter/${slug}.svg`)) ? [] : ['no cover in assets/covers/orter/'])
  ]), []);
  // A drawing whose name matches no herb, such as thai-basilika.svg beside thaibasilika.md, is never shown.
  const stray = folder => readdirSync(src(folder)).filter(name => name.endsWith('.svg') && !slugs.includes(name.slice(0, -4)));
  assert.deepEqual([...stray('assets/icons/orter/'), ...stray('assets/covers/orter/')], []);
  const icons = [
    ...Object.values(types).map(type => type.icon),
    ...Object.values(tastes),
    ...Object.values(finds).map(find => find.icon),
    ...Object.values(keeps).map(keep => keep.icon),
    ...Object.values(dishes)
  ];
  for (const icon of icons) assert.ok(existsSync(src(`assets/icons/${icon}.svg`)), icon);
});

test('the herbs and recipes a herb names exist', () => {
  assert.deepEqual(problems((data, slug) => [
    ...(sized(data.bytMot, 1, 2) ? [] : ['bytMot is not 1–2 herbs']),
    ...(data.bytMot ?? []).filter(other => !slugs.includes(other) || other === slug).map(other => `bytMot: ${other}`),
    ...(data.recept == null || sized(data.recept, 0, 4) ? [] : ['recept has more than 4 recipes']),
    ...(data.recept ?? []).filter(id => !existsSync(src(`recept/${id}.md`))).map(id => `recept: ${id}`),
    ...(!data.odla || existsSync(src(`recept/${data.odla}.md`)) ? [] : [`odla: ${data.odla}`])
  ]), []);
});

const item = (fileSlug, data = {}) => ({fileSlug, data});

test('a recipe lists the herbs that link to it, under recept or odla', () => {
  const items = [
    item('basilika', {recept: ['oil', 'salad'], odla: 'grow'}),
    item('dill', {recept: ['oil']}),
    item('lagerblad', {recept: []}),
    item('timjan', {})
  ];
  assert.deepEqual(herbsUsing(items, 'oil').map(herb => herb.fileSlug), ['basilika', 'dill']);
  assert.deepEqual(herbsUsing(items, 'grow').map(herb => herb.fileSlug), ['basilika']);
  assert.deepEqual(herbsUsing(items, 'nothing'), []);
});

test('the recipes several herbs share come most shared first, then by id', () => {
  const herbList = [
    item('a', {recept: ['363-salt', '139-butter', '41-salad']}),
    item('b', {recept: ['363-salt', '139-butter']}),
    item('c', {recept: ['363-salt', '364-dressing']}),
    item('d', {recept: ['364-dressing']}),
    item('e', {})
  ];
  const recipes = ['41-salad', '139-butter', '363-salt', '364-dressing'].map(id => item(id));
  assert.deepEqual(sharedHerbRecipes(herbList, recipes).map(recipe => recipe.fileSlug), ['363-salt', '139-butter', '364-dressing']);
  assert.deepEqual(sharedHerbRecipes(herbList, recipes, 3).map(recipe => recipe.fileSlug), ['363-salt']);
});

test('a herb says where it is found, with its season when it has one', () => {
  assert.equal(herbFind({hitta: 'butik', sasong: ''}), 'I matbutiken');
  assert.equal(herbFind({hitta: 'vilt', sasong: 'april–maj'}), 'Plocka vild, april–maj');
});

test('a herb has its neighbours A–Ö', () => {
  const items = ['a', 'b', 'c', 'd'].map(slug => item(slug));
  assert.deepEqual(herbNeighbours(items, 'a'), {previous: undefined, next: items[1]});
  assert.deepEqual(herbNeighbours(items, 'c'), {previous: items[1], next: items[3]});
  assert.deepEqual(herbNeighbours(items, 'x'), {});
});

test('the card, the page\'s cover and so the dialog\'s show the herb\'s own ground, which the stylesheet has', () => {
  assert.match(readFileSync(src('_includes/ort-card.njk'), 'utf8'), /data-ground="\{\{ d\.bakgrund \}\}"/);
  assert.match(readFileSync(src('_includes/layouts/ort.njk'), 'utf8'), /ort-view-art" data-ground="\{\{ bakgrund \}\}"/);
  assert.doesNotMatch(readFileSync(src('js/orter.js'), 'utf8'), /dataset\.ground/);
  const css = readFileSync(src('css/lists.css'), 'utf8');
  for (const ground of grounds)
    assert.match(css, new RegExp(`\\.archive-card\\[data-ground="${ground}"\\] \\.archive-card-art`), ground);
  for (const ground of ['lavendel', 'smör'])
    assert.match(css, new RegExp(`\\.dialog-top\\.ort-view-art\\[data-ground="${ground}"\\]`), ground);
});
