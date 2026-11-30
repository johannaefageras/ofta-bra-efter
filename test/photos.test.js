// The WebP copies and the sharing JPEG of the recipe photos (tools/photos.mjs), made here in a
// temporary folder.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {makePhotos} from '../tools/photos.mjs';

const originals = new URL('../src/assets/recipes/', import.meta.url);
const [first, second] = readdirSync(originals)
  .filter(name => name.endsWith('.png'))
  .map(name => readFileSync(new URL(name, originals)));
// A cake slice, 4:3 where the other photos are 16:9.
const slice = readFileSync(new URL(readdirSync(originals).find(name => name.endsWith('-bit.png')), originals));
const copyNames = ['photo-600.webp', 'photo-1200.webp', 'photo-1600.webp', 'photo-share.jpg'];

function folders(t) {
  const root = mkdtempSync(join(tmpdir(), 'ofta-photos-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const input = join(root, 'photos');
  const output = join(root, 'copies');
  mkdirSync(input);
  return {
    input,
    output,
    photo: join(input, 'photo.png'),
    copies: () => copyNames.map(name => createHash('md5').update(readFileSync(join(output, name))).digest('hex')),
    // As if the copies were made a while before the photo was last saved.
    age: () => copyNames.forEach(name => utimesSync(join(output, name), new Date(0), new Date(0)))
  };
}

test('a new photo gets a copy of each width', async t => {
  const {input, output, photo} = folders(t);
  writeFileSync(photo, first);

  assert.deepEqual(await makePhotos({input, output}), {made: 1, upToDate: 0});
  assert.deepEqual(readdirSync(output).sort(), [...copyNames].sort());
});

test('a photo with up-to-date copies is skipped', async t => {
  const {input, output, photo} = folders(t);
  writeFileSync(photo, first);
  await makePhotos({input, output});
  const times = () => copyNames.map(name => statSync(join(output, name)).mtimeMs);
  const before = times();

  assert.deepEqual(await makePhotos({input, output}), {made: 0, upToDate: 1});
  assert.deepEqual(times(), before);
});

test('copies an earlier run left are replaced when the photo is newer', async t => {
  const {input, output, photo, copies, age} = folders(t);
  mkdirSync(output);
  copyNames.forEach(name => writeFileSync(join(output, name), 'an older photo'));
  const left = copies();
  age();
  writeFileSync(photo, first);

  assert.deepEqual(await makePhotos({input, output}), {made: 1, upToDate: 0});
  const made = copies();
  copyNames.forEach((name, i) => assert.notEqual(made[i], left[i], `${name} is still the older photo`));
});

// The local server makes the copies in one long-running process, so nothing may be remembered from
// the previous photo, neither that the files exist nor what they held.
test('a replaced photo gets new copies every time, in the same process', async t => {
  const {input, output, photo, copies, age} = folders(t);
  writeFileSync(photo, first);
  await makePhotos({input, output});
  const copiesOfFirst = copies();

  age();
  writeFileSync(photo, second);
  assert.deepEqual(await makePhotos({input, output}), {made: 1, upToDate: 0});
  const copiesOfSecond = copies();
  copyNames.forEach((name, i) => assert.notEqual(copiesOfSecond[i], copiesOfFirst[i], `${name} is still the first photo`));
  assert.deepEqual(await makePhotos({input, output}), {made: 0, upToDate: 1}, 'the new copies count as up to date');

  age();
  writeFileSync(photo, first);
  await makePhotos({input, output});
  assert.deepEqual(copies(), copiesOfFirst, 'back to the first photo');
});

test('the sharing copy is a 1200 × 675 JPEG, also from a photo that is not 16:9', async t => {
  for (const original of [first, slice]) {
    const {input, output, photo} = folders(t);
    writeFileSync(photo, original);
    await makePhotos({input, output});

    const {format, width, height} = await sharp(join(output, 'photo-share.jpg')).metadata();
    assert.deepEqual({format, width, height}, {format: 'jpeg', width: 1200, height: 675});
  }
});

test('a missing sharing copy is made without remaking the WebP copies', async t => {
  const {input, output, photo} = folders(t);
  writeFileSync(photo, first);
  await makePhotos({input, output});
  const webps = copyNames.filter(name => name.endsWith('.webp'));
  const times = () => webps.map(name => statSync(join(output, name)).mtimeMs);
  const before = times();
  rmSync(join(output, 'photo-share.jpg'));

  assert.deepEqual(await makePhotos({input, output}), {made: 1, upToDate: 0});
  assert.ok(statSync(join(output, 'photo-share.jpg')).size > 0);
  assert.deepEqual(times(), before);
});
