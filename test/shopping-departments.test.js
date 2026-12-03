import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { shoppingDepartments, shoppingDepartmentNames, createShoppingDepartmentClassifier, groupShoppingDepartments } from '../lib/shopping-departments.js';
import { taxonomy } from '../lib/taxonomy.js';

const foods = JSON.parse(readFileSync(new URL('../src/_data/foods.json', import.meta.url), 'utf8'));
const index = shoppingDepartmentNames({ ...foods, ...taxonomy().foods });
const classify = createShoppingDepartmentClassifier(index);

test('store departments recognise amounts, Swedish forms and items outside the recipe vocabulary', () => {
  const cases = {
    '2 l mjölk': 'dairy', '1 tsk smör': 'dairy', '6 ägg': 'dairy', '2 dl laktosfri grädde': 'dairy',
    '2 tomater': 'produce', '3 gula lökar': 'produce', '1 kg potatis': 'produce', '2 äpplen': 'produce',
    '4 vitlöksklyftor': 'produce', '1 kruka basilika': 'produce', '1 tsk torkad oregano': 'spices',
    '1 dl valnötter': 'pantry', '1 msk strösocker': 'pantry', '2 burkar krossade tomater': 'pantry',
    '500 g vetemjöl': 'pantry', '2 dl potatismjöl': 'pantry', '1 burk tonfisk': 'pantry',
    '1 limpa bröd': 'bread', '2 baguetter': 'bread', '500 g kyckling': 'meat', '200 g färsk lax': 'fish',
    '200 g tofu': 'vegetarian', '1 l havredryck': 'dairy', '1 paket kaffe': 'drinks',
    '1 påse chips': 'snacks', 'Fryst broccoli': 'frozen', '500 g frysta ärter': 'frozen',
    '1 paket vaniljglass': 'frozen', 'Diskmedel': 'household', 'Schampo': 'hygiene', 'Blöjor': 'baby',
    'Fryst hundfoder': 'pets', 'Astronautfrukt från månen': 'other',
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(classify(text), expected, text);
});

test('specific products are classified without confusing compound ingredient names or toiletries', () => {
  for (const [text, expected] of Object.entries({
    '1 dl kaffegrädde': 'dairy', 'Chokladmjölk': 'dairy', 'Inlagda rödbetor': 'pantry',
    'Färsk ingefära': 'produce', 'Mald ingefära': 'spices', 'Vegansk choklad': 'snacks',
    'Glasskål': 'household', '1 flaska kokosmjölk': 'pantry',
  })) assert.equal(classify(text), expected, text);
});

const expectDepartments = cases => {
  const wrong = Object.entries(cases).filter(([text, expected]) => classify(text) !== expected)
    .map(([text, expected]) => `${text}: ${classify(text)} (expected ${expected})`);
  assert.deepEqual(wrong, []);
};

test('drinks are recognised by everyday and brand names, also with amounts and packaging', () => {
  expectDepartments({
    'Cola': 'drinks', 'Coca cola': 'drinks', 'Coca-Cola': 'drinks', 'coca cola zero': 'drinks',
    'Pepsi max': 'drinks', 'Fanta': 'drinks', 'Sprite': 'drinks', 'Julmust': 'drinks', 'Påskmust': 'drinks',
    'Sockerdricka': 'drinks', 'Läsk på burk': 'drinks', '6-pack cola': 'drinks', '2 l cola': 'drinks',
    'Apelsinjuice': 'drinks', 'Äppeljuice 1 l': 'drinks', 'Flädersaft': 'drinks', 'Mineralvatten': 'drinks',
    'Vatten': 'drinks', 'Ramlösa': 'drinks', 'Loka': 'drinks', 'Folköl': 'drinks', 'Alkoholfri öl': 'drinks',
    'Festis': 'drinks', 'Oboy': 'drinks', "O'boy": 'drinks', 'Red Bull': 'drinks', 'Nocco': 'drinks',
    'Smoothie': 'drinks', 'Iste': 'drinks', 'Kombucha': 'drinks', 'Tonic': 'drinks', 'Trocadero': 'drinks',
  });
});

test('vegetarian protein and chilled ready-made goods are separate departments', () => {
  expectDepartments({
    'Tofu': 'vegetarian', 'Vegokorv': 'vegetarian', 'Vegobullar': 'vegetarian', 'Veggieburgare': 'vegetarian',
    'Falafel': 'vegetarian', 'Oumph': 'vegetarian', 'Vegansk ost': 'vegetarian',
    'Färsk pasta': 'chilled', 'Färska tortellini': 'chilled', 'Gnocchi': 'chilled', 'Smördeg': 'chilled',
    'Pizzadeg': 'chilled', 'Pajdeg': 'chilled', 'Jäst': 'chilled', 'Färsk jäst': 'chilled', 'Hummus': 'chilled',
    'Pastasallad': 'chilled', 'Potatissallad': 'chilled', 'Pirog': 'chilled', 'Färdig lasagne': 'chilled',
    'Torrjäst': 'pantry', 'Fryst smördeg': 'frozen',
  });
  const groups = groupShoppingDepartments(
    [{ text: 'Mjölk' }, { text: 'Hummus' }, { text: 'Tofu' }, { text: 'Lax' }], classify);
  assert.deepEqual(groups.map(({ id, label }) => [id, label]), [
    ['fish', 'Fisk & skaldjur'], ['vegetarian', 'Vegetariskt'], ['chilled', 'Kylvaror'], ['dairy', 'Mejeri & ägg'],
  ]);
});

test('a Swedish compound takes the department of its last part', () => {
  expectDepartments({
    'Skogaholmslimpa': 'bread', 'Levainbröd': 'bread', 'Rostbröd': 'bread', 'Päronjuice': 'drinks',
    'Stearinljus': 'household', 'Rabarberlemonad': 'drinks', 'Frimärken': 'other',
  });
});

test('fresh herbs are produce unless written as dried or ground', () => {
  expectDepartments({
    'Dill': 'produce', 'Persilja': 'produce', 'Basilika': 'produce', 'Koriander': 'produce',
    'Torkad dill': 'spices', 'Torkad basilika': 'spices', 'Mald koriander': 'spices', 'Malen koriander': 'spices',
  });
});

test('a word that only looks like bread, a drink or a vegetarian product keeps its own department', () => {
  expectDepartments({
    'Köttfärslimpa': 'meat', 'Marsipanbröd': 'snacks', 'Croissantdeg': 'chilled', 'Vegobiffmix': 'pantry',
    'Ströbröd': 'pantry', 'Citronjuice': 'pantry', 'Juiceapelsiner': 'produce', 'Köttbullar': 'meat',
    'Hundratusentals': 'pantry', 'Vinglas': 'other',
  });
});

test('the product comes before i, med, till or på, not after it', () => {
  expectDepartments({
    'Bönor i vatten': 'pantry', 'Yoghurt med jordgubbar': 'dairy', 'Tonfisk i vatten': 'pantry',
    'Te med citron': 'drinks', 'Blötmat till katt': 'pets', 'Läsk på burk': 'drinks',
  });
});

test('everyday items the recipe catalogue lacks or files under a cooking group', () => {
  expectDepartments({
    'Melon': 'produce', 'Wienerbröd': 'bread', 'Croissanter': 'bread', 'Sill': 'fish', 'Inlagd sill': 'fish',
    'Bregott': 'dairy', 'Margarin': 'dairy', 'Flingor': 'pantry', 'Sylt': 'pantry', 'Russin': 'pantry',
    'Ströbröd': 'pantry', 'Peppar': 'spices', 'Muskot': 'spices', 'Lösgodis': 'snacks', 'Kex': 'snacks',
    'Tuggummi': 'snacks', 'Marabou': 'snacks', 'Isbitar': 'frozen', 'Piggelin': 'frozen',
    'Wokgrönsaker': 'frozen', 'Tändstickor': 'household', 'Diskmaskintabletter': 'household',
    'Kaffefilter': 'household', 'Toapapper': 'household', 'Glödlampa': 'household', 'Rakhyvlar': 'hygiene',
    'Alvedon': 'hygiene', 'Tops': 'hygiene', 'Läppcerat': 'hygiene', 'Välling': 'baby', 'Barnmat': 'baby',
    'Torrfoder': 'pets', 'Blötmat till katt': 'pets', 'Polkagrisar': 'snacks', 'Gelehallon': 'snacks',
    'Pepparkakor': 'snacks', 'Glögg': 'drinks', 'Tepåsar': 'drinks', 'Glasstårta': 'frozen', 'Isglass': 'frozen',
    'Pommes': 'frozen', 'Plastpåsar': 'household', 'Duschgel': 'hygiene', 'Mensskydd': 'hygiene',
    'Barngröt': 'baby', 'Kattleksak': 'pets', 'Godis till hunden': 'pets', 'Semlor': 'bread',
    'Färsk lasagne': 'chilled', 'Torkad surdeg': 'pantry', 'Vinbär': 'produce', 'Limefrukter': 'produce',
    'Lingongrova': 'bread', 'Skagenröra': 'fish', 'Räkröra': 'fish', 'Sushilax': 'fish', 'Sojafärs': 'vegetarian',
    'Sojabitar': 'vegetarian', 'Halloumiburgare': 'vegetarian', 'Chokladdryck': 'dairy', 'Pucko': 'dairy',
    'Pepparkorn': 'spices', 'Pommac': 'drinks', 'Lättdryck': 'drinks', 'Snacks': 'snacks',
    'Salta nötter': 'snacks', 'Digestive': 'snacks', 'Colaflaskor': 'snacks', 'Wettex': 'household',
    'Hudkräm': 'hygiene', 'Bodylotion': 'hygiene', 'Vaniljkräm': 'pantry',
  });
});

test('brand names people write for the product itself', () => {
  expectDepartments({
    'Pågen': 'bread', 'Kalles': 'fish', 'Kalles kaviar': 'fish', 'Anamma': 'vegetarian',
    'Hälsans kök': 'vegetarian', 'Oatly': 'dairy', 'Oatly iKaffe': 'dairy', 'Lätta': 'dairy', 'Flora': 'dairy',
    'Philadelphia': 'dairy', 'Bravo': 'drinks', 'Tropicana': 'drinks', 'Proviva': 'drinks', 'Daim': 'snacks',
    'Snickers': 'snacks', 'Dumle': 'snacks', 'Pringles': 'snacks', 'OLW': 'snacks', 'Estrella': 'snacks',
    'Ahlgrens bilar': 'snacks', 'Grandiosa': 'frozen', 'Billys': 'frozen', 'Magnum': 'frozen',
    'Ajax': 'household', 'Lambi': 'household', 'Finish': 'household', 'Nivea': 'hygiene', 'Colgate': 'hygiene',
    'Zendium': 'hygiene', 'Libresse': 'hygiene', 'Panodil': 'hygiene', 'Libero': 'baby', 'Pampers': 'baby',
    'Whiskas': 'pets', 'Pedigree': 'pets', 'Pågen kanelbullar': 'bread', 'Nivea solkräm': 'hygiene',
  });
});

test('grouping retains every item and stable row identity in both normal and shared lists', () => {
  const rows = [{ text: 'Mjölk', index: 0 }, { text: 'Okänd vara', index: 1 },
    { text: 'Äpple', index: 2 }, { text: 'Smör', index: 3 }, { text: 'Frysta ärter', index: 4 }];
  const before = structuredClone(rows);
  const groups = groupShoppingDepartments(rows, classify);
  assert.deepEqual(groups.map(group => group.id), ['produce', 'dairy', 'frozen', 'other']);
  assert.deepEqual(groups.flatMap(group => group.items.map(item => item.index)), [2, 0, 3, 4, 1]);
  assert.equal(groups[1].items[0], rows[0]);
  assert.deepEqual(rows, before, 'saved row order and recipient checkbox indices are not mutated');
  assert.deepEqual(groupShoppingDepartments([], classify), []);
});

test('every store department has its own illustration, which the grouped sections carry', () => {
  const files = shoppingDepartments.map(({ icon }) => icon.match(/\/assets\/icons\/categories\/([a-z-]+\.svg)$/)?.[1]);
  for (const [index, file] of files.entries()) {
    assert.ok(file, `${shoppingDepartments[index].id} has an icon in assets/icons/categories/`);
    assert.ok(existsSync(new URL(`../src/assets/icons/categories/${file}`, import.meta.url)), file);
  }
  assert.equal(new Set(files).size, files.length, 'no two departments share an icon');
  const [produce] = groupShoppingDepartments([{ text: 'Äpplen' }], classify);
  assert.match(produce.icon, /\/categories\/frukt-gront\.svg$/);
});
