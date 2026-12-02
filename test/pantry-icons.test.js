import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {groceryFoods} from '../lib/foods.js';
import {taxonomy} from '../lib/taxonomy.js';

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const app = read('js/app.js');
const kitchen = read('js/kitchen.js');
const helpers = app.slice(app.indexOf('function searchKey('), app.indexOf('function loadPantry('));
const capitalize = kitchen.slice(kitchen.indexOf('function capitalize('), kitchen.indexOf('// The names that match'));
const unknown = kitchen.slice(kitchen.indexOf('function isUnknownIngredient('), kitchen.indexOf('// "a",'));
const t = taxonomy();
const {foods, foodGroups} = t;
// data/groceries.js, which only the home page loads.
const groceries = groceryFoods(JSON.parse(read('_data/foods.json')), t);

function page(globals = {}) {
  const context = vm.createContext({foods, foodGroups, groceries, ...globals});
  vm.runInContext(helpers + capitalize + read('js/food-icons.js') + unknown, context);
  return context;
}

test('groceries that are not food are known and illustrated, but never become ingredients', () => {
  const p = page();
  const pairs = JSON.parse(vm.runInContext('JSON.stringify(pantryIconGroceries)', p));
  const paired = new Set(Object.values(JSON.parse(vm.runInContext('JSON.stringify(pantryIconFoods)', p))).flat());
  for (const [icon, keys] of Object.entries(pairs)) {
    assert.ok(existsSync(new URL(`../src/assets/icons/${icon}.svg`, import.meta.url)), icon);
    for (const key of keys) {
      assert.ok(groceries[key], `${key} is a grocery`);
      assert.ok(!paired.has(key), `${key} has only one pairing`);
      paired.add(key);
      const [name] = groceries[key];
      assert.equal(p.iconForPantryFood(name), icon, name);
      assert.match(p.keyForIngredient(name), /^custom:/, `${name} is no ingredient`);
      assert.equal(p.isUnknownIngredient(name), false, `${name} is known`);
    }
  }
  for (const [name, icon] of [
    ['Rengöringsmedel', 'all-purpose-cleaner'], ['Allrengöring', 'all-purpose-cleaner'],
    ['Toalettrengöring', 'toilet-cleaner'], ['Diskmedel', 'dish-soap'], ['toalettpapper', 'toilet-paper'],
    ['Kattmat', 'cat-food'], ['Kattsand', 'cat-litter'], ['Tvål', 'soap-bar'], ['Deodorant', 'deodorant'], ['Blöjor', 'diapers'], ['Våtservetter', 'baby-wipes'],
    ['Handsprit', 'hand-sanitizer'], ['Tandtråd', 'dental-floss'], ['Ibuprofen', 'painkillers'], ['Multivitamin', 'vitamins'],
    ['Klorin', 'bleach'], ['Städättika', 'spirit-vinegar'], ['Stålull', 'steel-wool'], ['Isbitspåsar', 'ice'],
    ['Bakplåtspapper', 'baking-paper'], ['Bakpapper', 'baking-paper'], ['Muffinsformar', 'cupcake-liners'],
    ['Tändstickor', 'matches'], ['Värmeljus', 'tealights'], ['Batterier', 'batteries'], ['AAA-batterier', 'batteries'],
    ['Glödlampor', 'light-bulbs'], ['Fågelfrö', 'bird-seed'], ['Fågelmat', 'bird-seed'], ['Talgbollar', 'bird-seed'],
    ['Solroskärnor för fåglar', 'bird-seed'],
    ['Diskborste', null],
  ]) {
    assert.equal(p.iconForPantryFood(name), icon, name);
    assert.equal(p.isUnknownIngredient(name), false, `${name} is known`);
  }
  // A food comes first, and a made-up name is still unknown.
  assert.equal(p.iconForPantryFood('Kaffefilter'), 'coffee-filters');
  assert.equal(p.isUnknownIngredient('Påhittad råvara'), true);
  // Without data/groceries.js they are unknown, as on any page but the home page.
  const bare = page({groceries: undefined});
  assert.equal(bare.iconForPantryFood('Allrengöring'), null);
  assert.equal(bare.isUnknownIngredient('Allrengöring'), true);
});

test('reviewed food pairings use existing foods and SVGs, with no conflicting keys or names', () => {
  const p = page();
  // Unpaired foods fall back to their group's picture.
  for (const [group, {icon}] of Object.entries(foodGroups)) {
    assert.ok(existsSync(new URL(`../src/assets/icons/${icon}.svg`, import.meta.url)), `${group}: ${icon}`);
  }
  const groups = JSON.parse(vm.runInContext('JSON.stringify(pantryIconFoods)', p));
  const names = JSON.parse(vm.runInContext('JSON.stringify(pantryIconNames)', p));
  const keys = new Set(), words = new Set();
  for (const [icon, entries] of Object.entries(groups)) {
    assert.ok(existsSync(new URL(`../src/assets/icons/${icon}.svg`, import.meta.url)), icon);
    for (const key of entries) {
      assert.ok(foods[key], key);
      assert.ok(!keys.has(key), `${key} has only one pairing`);
      keys.add(key);
      assert.equal(p.iconForPantryFood(foods[key].name), icon, foods[key].name);
    }
  }
  for (const [icon, entries] of Object.entries(names)) {
    assert.ok(existsSync(new URL(`../src/assets/icons/${icon}.svg`, import.meta.url)), icon);
    for (const name of entries) {
      const folded = p.searchKey(name);
      assert.ok(!words.has(folded), `${name} has only one pairing`);
      words.add(folded);
      assert.ok(foods[p.keyForIngredient(name)], `${name} is recognised`);
      assert.equal(p.iconForPantryFood(name), icon, name);
    }
  }
});

test('specific groceries keep their pictures while sharing the existing recipe keys', () => {
  const p = page();
  for (const [name, key, icon] of [
    ['Basilika', 'orter', 'orter/basilika'], ['Koriander', 'orter', 'orter/koriander'],
    ['Persilja', 'orter', 'orter/bladpersilja'], ['Oregano', 'kryddor', 'orter/oregano'],
    ['Rödkål', 'kal', 'red-cabbage'], ['Vitkål', 'kal', 'green-cabbage'],
    ['Ruccola', 'sallad', 'rocket'], ['Palsternackor', 'rotfrukter', 'parsnips'],
    ['Farfalle', 'pasta', 'pasta/farfalle'], ['Spaghetti', 'pasta', 'pasta/spaghetti'],
    ['Ziti', 'pasta', 'pasta/ziti'], ['Stelline', 'pasta', 'pasta/stelline'], ['Mynta', 'orter', 'orter/gronmynta'],
    ['Salvia', 'salvia', 'orter/salvia'], ['Torkad salvia', 'salvia', 'dried-sage'], ['Lagerblad', 'lagerblad', 'orter/lagerblad'],
    ['Baguette', 'brod', 'baguette'],
    ['Paprikapulver', 'kryddor', 'paprika'], ['Spiskummin', 'kryddor', 'cumin'], ['Chiliflakes', 'kryddor', 'chili-flakes'],
    ['Isbergssallad', 'sallad', 'iceberg-lettuce'], ['Romansallad', 'sallad', 'romain-lettuce'],
    ['Lasagneplattor', 'pasta', 'lasagna-sheets'], ['Grekisk yoghurt', 'yoghurt', 'greek-yoghurt'],
    ['Hel kyckling', 'kyckling', 'raw-chicken'], ['Cheddar', 'cheddar', 'cheddar'], ['Kidneybönor', 'bonor', 'kidney-beans'],
    ['Frysta bär', 'bar', 'frozen-berries'], ['Pumpa', 'pumpa', 'pumpkin'], ['Butternut', 'pumpa', 'butternut-squash'],
    ['  RODKAL  ', 'kal', 'red-cabbage'], ['morötterna', 'morot', 'carrot'],
    ['Spetskål', 'kal', 'pointed-cabbage'], ['Rödbetor', 'rodbetor', 'beetroots'], ['Kokta rödbetor', 'rodbetor', 'beetroots'],
    ['Inlagda rödbetor', 'rodbetor', 'pickled-beetroot'], ['Kikärter', 'kikarter', 'chickpeas'],
    ['Torkade kikärtor', 'kikarter', 'chick-peas'],
  ]) {
    assert.equal(p.keyForIngredient(name), key, name);
    assert.equal(p.iconForPantryFood(name), icon, name);
    assert.equal(p.iconForPantryFood(p.nameForPantryFood(name)), icon, `${name} after adding`);
  }
});

test('typed names stay as typed unless they are a form of the food\'s own name', () => {
  const p = page();
  for (const [typed, key, shown] of [
    ['Skinka', 'julskinka', 'Skinka'], ['kokt skinka', 'julskinka', 'Kokt skinka'],
    ['nötfärs', 'blandfars', 'Nötfärs'], ['kyckling', 'kyckling', 'Kyckling'],
    ['körsbärstomater', 'tomat', 'Körsbärstomater'],
    ['julskinka', 'julskinka', 'Julskinka'], ['JULSKINKAN', 'julskinka', 'Julskinka'],
    ['agg', 'agg', 'Ägg'], ['tomat', 'tomat', 'Tomater'], ['gurkor', 'gurka', 'Gurka'],
    ['morot', 'morot', 'Morötter'], ['morötterna', 'morot', 'Morötter'],
  ]) {
    assert.equal(p.keyForIngredient(typed), key, typed);
    assert.equal(p.nameForPantryFood(typed), shown, typed);
  }
});

test('product forms choose suitable pictures and unknown items have none of their own', () => {
  const p = page();
  for (const [name, icon] of [
    ['Majskolv', 'corn'], ['Majsmjöl', 'polenta'], ['Vitt majsmjöl', 'flour'], ['Polenta', 'polenta'],
    ['Färsk ingefära', 'ginger'], ['Malen ingefära', 'ground-ginger'],
    ['Jordgubbar', 'strawberries'], ['Jordgubbssylt', 'jam-jar'],
    ['Keso med sylt', 'cottage-cheese'], ['Dijonsenap', 'mustard'],
    ['Senapspulver', 'mustard-powder'], ['Havregryn', 'oats'],
    ['Havredryck', 'oat-milk'], ['Fryst tärnad sötpotatis', 'sweet-potatoes'],
    ['Tonfisk i olja', 'canned-tuna'], ['Tonfisk', 'fish'],
    ['Laxfilé', 'salmon-fillet'], ['Popcorn', 'popcorn'],
    ['Rökt lax', 'smoked-salmon'], ['Gravad lax', 'smoked-salmon'], ['Varmrökt lax', 'salmon-fillet'],
    ['Kaviar', 'fish-roe-spread-in-tube'], ['Stenbitsrom', 'roe'], ['Mjukost', 'cheese-spread-in-tube'], ['Räkost på tub', 'cheese-spread-in-tube'],
    ['Bröd', 'bread-loaf'], ['Rostbröd', 'sliced-bread'], ['Formfranska', 'sliced-bread'],
    ['Tunnbröd', 'tunnbrod'], ['Hårt tunnbröd', 'crisp-bread'], ['Naan', 'naan'], ['Riskakor', 'rice-cakes'],
    ['Svarta bönor', 'black-beans'], ['Gula ärter', 'yellow-split-peas'], ['Gröna ärter', 'peas'],
    ['Buljongtärning', 'stock-cubes'], ['Kalvfond', 'liquid-stock'], ['Ljus sirap', 'light-baking-syrup'], ['Mörk sirap', 'dark-syrup'],
    ['Mandelmjölk', 'almond-milk'], ['Äppeljuice', 'apple-juice'], ['Nötkräm', 'chocolate-spread'], ['Nötmix', 'mixed-nuts'],
    ['Russin', 'raisins'], ['Tranbär', 'cranberries'], ['Röda vinbär', 'redcurrants'], ['Vita vinbär', 'berries'],
    ['Falukorv', 'falukorv'], ['Ostronsvamp', 'oyster-mushrooms'], ['Soltorkade tomater', 'sun-dried-tomatoes'],
    ['Pesto', 'pesto'], ['Pizzadeg', 'pizza-dough'], ['Smördeg', 'puff-pastry'], ['Potatismjöl', 'potato-starch'],
    ['Macadamianötter', 'macadamia-nuts'], ['Naanbröd', 'naan'],
    ['Linser', 'lentils'], ['Gröna linser', 'lentils'], ['Belugalinser', 'lentils'],
    ['Linssoppa', 'soup-bowl'], ['Mung dal', 'beans'],
    ['Köttfärs', 'minced-meat'], ['Kycklingfärs', 'minced-meat'],
    ['Majonnäs', 'mayonnaise'], ['Vegansk majonnäs', 'mayonnaise'], ['Aioli', 'mayonnaise'],
    ['Jordnötter', 'peanuts'], ['Jordnötssmör', 'peanut-butter'], ['Jordnötsolja', 'olive-oil'],
    ['Pumpafrön', 'pumpkin-seeds'], ['Pumpakärnor', 'pumpkin-seeds'], ['Sesamfrön', 'sesame-seeds'], ['Chiafrön', 'chia-seeds'],
    ['Solrosfrön', 'sunflower-seeds'], ['Solroskärnor', 'sunflower-seeds'], ['Linfrön', 'flaxseeds'],
    ['Tomatpuré', 'tomato-puree'], ['Krossade tomater', 'canned-tomatoes'],
    ['Apelsin', 'oranges'], ['Natto', 'beans'],
    ['Vinterportlak', 'broccoli'], ['Påhittad råvara', null], ['Diskborste', null],
    ['Tofu', 'tofu'], ['Silkestofu', 'tofu'], ['Tempeh', 'beans'], ['Tofukorv', 'sausages'],
    ['Zucchini', 'zucchini'], ['Squash', 'zucchini'], ['Zucchinisoppa', 'soup-bowl'],
    ['Valnötter', 'walnuts'], ['Pekannötter', 'pecans'], ['Valnötsolja', 'almond-oil'],
    ['Sojasås', 'soy-sauce'], ['Fisksås', 'soy-sauce'], ['Chilisås', 'hot-sauce'],
    ['Sweet chili-sås', 'sweet-chili-sauce'], ['Sambal oelek', 'olive-oil'], ['BBQ-sås', 'bbq-sauce'],
    ['Potatis', 'potato'], ['Småpotatis', 'new-potatoes'], ['Färskpotatis', 'new-potatoes'], ['Potatismos', 'potato'],
    ['Pommes frites', 'french-fries'], ['Sötpotatis', 'sweet-potatoes'], ['Rotfrukter', 'root-vegetables'], ['Kålrot', 'swede'],
    ['Tomater', 'tomatoes'], ['Kvisttomater', 'tomatoes'], ['Körsbärstomater', 'cherry-tomatoes'],
    ['Cocktailtomater', 'cherry-tomatoes'], ['Babyplommontomater', 'cherry-tomatoes'], ['Bifftomater', 'tomato'],
    ['Granatäpple', 'pomegranates'], ['Granatäppelkärnor', 'pomegranate'], ['Kiwi', 'kiwis'],
    ['Prinskorv', 'small-sausages'], ['Chipolata', 'small-sausages'], ['Grillkorv', 'sausages'],
    ['Strösocker', 'sugar'], ['Bitsocker', 'sugar-cubes'], ['Vaniljsocker', 'vanilla-sugar'],
    ['Strössel', 'sprinkles'], ['Sockerpärlor', 'sprinkles'],
    ['Kaffe', 'coffee'], ['Snabbkaffe', 'instant-coffee'], ['Kaffebönor', 'coffee-bean'], ['Espressobönor', 'coffee-bean'],
    ['Couscous', 'couscous'], ['Bulgur', 'bulgur'], ['Fiskpinnar', 'fish-fingers'], ['Panerad fisk', 'fish-fingers'],
    ['Pannkakor', 'pancakes'], ['Crêpes', 'pancakes'], ['Potatisplättar', 'potato'],
    ['Kanelflingor', 'cereal-box'], ['Majsflingor', 'cornflakes'], ['Müsli', 'muesli'], ['Granola', 'granola'],
    ['Rapsolja', 'rapeseed-oil'], ['Matolja', 'rapeseed-oil'], ['Kallpressad rapsolja', 'rapeseed-oil'],
    ['Olivolja', 'olive-oil'], ['Färsk jäst', 'yeast'], ['Torrjäst', 'yeast'], ['Näringsjäst', 'olive-oil'],
    ['Kinakål', 'napa-cabbage'], ['Vita bönor', 'white-beans'], ['Cannellinibönor', 'white-beans'], ['Bönor', 'beans'],
    ['Rostade kikärtor', 'chick-peas'], ['Persikor på burk', 'canned-fruit'], ['Fruktcocktail', 'canned-fruit'], ['Persikor', 'peaches'],
    ['Kokosflingor', 'shredded-coconut'], ['Kokos', 'shredded-coconut'], ['Kokosnöt', 'coconut'],
    ['Bakmargarin', 'block-margarine'], ['Bordsmargarin', 'butter-spread'],
    ['Prosciutto', 'prosciutto'], ['Parmaskinka', 'prosciutto'], ['Rökt skinka', 'sliced-ham'],
    ['Pepperoni', 'pepperoni'], ['Salami', 'sliced-salami'],
    ['Sardiner', 'sardines'], ['Makrill i tomatsås', 'mackerel-in-tomato-sauce'], ['Makrillfilé i olja', 'canned-fish'],
    ['Kräftor', 'crayfish'], ['Havskräftor', 'lobster'], ['Krabba', 'crab'], ['Krabbkött', 'tin-can'],
    ['Blåmusslor', 'mussels'], ['Musslor på burk', 'tin-can'],
    ['Modersmjölksersättning', 'formula'], ['Bröstmjölksersättning', 'formula'], ['Välling', 'formula'],
    ['Quinoa', 'quinoa'], ['Korngryn', 'barley'], ['Pärlgryn', 'barley'],
    ['Snabbnudlar', 'instant-noodles'], ['Nudlar', 'spaghetti'],
    ['Fryspizza', 'frozen-pizza'], ['Fryst pizza', 'frozen-pizza'], ['Pizza', 'pizza'],
    ['Proteinbar', 'protein-bar'],
    ['Glass', 'ice-cream-tub'], ['Vaniljglass', 'ice-cream-tub'], ['Gelato', 'sundae'],
    ['Isglass', 'popsicles'], ['Glasspinnar', 'popsicles'], ['Isbitar', 'ice'], ['Is', 'ice'],
    ['Apelsinmarmelad', 'marmalade'], ['Hallonmarmelad', 'jam-jar'], ['Lönnsirap', 'maple-syrup'],
    ['Kycklingfond', 'liquid-stock'], ['Flytande buljong', 'liquid-stock'],
    ['Ättika', 'spirit-vinegar'], ['Ättiksprit', 'spirit-vinegar'],
    ['Soppa på burk', 'canned-soup'], ['Burksoppa', 'canned-soup'], ['Ärtsoppa', 'soup-bowl'],
  ]) assert.equal(p.iconForPantryFood(name), icon, name);
});

test('the actual add form retains specific names and the renderer uses their SVGs', () => {
  const elements = new Map();
  const node = () => ({
    value: '', children: [], handlers: {}, classList: {toggle() {}},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    closest() { return this; }, setAttribute() {}, insertAdjacentHTML() {}, focus() {}, select() {},
  });
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  };
  const pantry = {items: []};
  const p = page({
    $, pantry, pantryInput: $('#ingredient-input'),
    document: {createElement: node, querySelector: () => null, dispatchEvent() {}},
    Event: class {}, squareIconPath: icon => `assets/icons/${icon}.svg`, faIcon: () => '',
    updateIngredientOptions() {}, updatePantry() {}, renderUnknownIngredients() {}, renderFeaturedRecipe() {},
  });
  vm.runInContext(kitchen.slice(kitchen.indexOf('function isUnknownIngredient('), kitchen.indexOf('// "a",')), p);
  vm.runInContext(kitchen.slice(kitchen.indexOf('function renderPantry('), kitchen.indexOf('function renderUnknownIngredients(')), p);
  vm.runInContext(kitchen.slice(kitchen.indexOf('$("#pantry-form").addEventListener'), kitchen.indexOf('$("#pantry-unknown").addEventListener')), p);
  for (const name of ['farfalle', 'baguette', 'rödkål', 'basilika', 'morot', 'Diskborste', 'Påhittad råvara']) {
    $('#ingredient-input').value = name;
    $('#pantry-form').handlers.submit({preventDefault() {}});
  }
  assert.deepEqual(pantry.items, ['Farfalle', 'Baguette', 'Rödkål', 'Basilika', 'Morötter', 'Diskborste', 'Påhittad råvara']);
  p.renderPantry();
  const buttons = $('#pantry-list').children.map(li => li.children[0]);
  // A grocery with no picture of its own and a name nobody knows both get the unknown grocery's.
  assert.deepEqual(buttons.map(button => button.children[0].src),
    ['pasta/farfalle', 'baguette', 'red-cabbage', 'orter/basilika', 'carrot', 'unknown-grocery', 'unknown-grocery']
      .map(icon => `assets/icons/${icon}.svg`));
  assert.equal(buttons[0].children[0].alt, '');
  assert.equal(buttons[0].children[0].width, 20);
  assert.equal(buttons.at(-2).className, 'pantry-chip');
  assert.equal(buttons.at(-1).className, 'pantry-chip is-unknown');
  assert.equal(buttons.at(-1).children[1], 'Påhittad råvara');
});
