// WebP copies of the recipe photos for the website, in .cache/recipe-photos/ (ignored by Git).
// eleventy.config.js copies them to _site/assets/recipes/ next to the originals: 29-shakshuka.png
// gets 29-shakshuka-600.webp, -1200.webp and -1600.webp. The templates and the browser scripts
// build those addresses from the PNG's name (the `webp` filters in eleventy.config.js and
// webpUrl() in src/js/app.js), so keep the widths in all three places the same.
// Each photo also gets 29-shakshuka-share.jpg, 1200 × 675, for link previews and the recipe's
// structured data (lib/share-photo.js).
//
// Copies newer than their original are skipped, so only new or changed photos take time, and a
// missing copy is made without remaking the others. Every build runs this first, also while the
// local server is running (`eleventy.before` in eleventy.config.js); `npm run photos` runs it by itself.
import Image from '@11ty/eleventy-img';
import sharp from 'sharp';
import {mkdir, readdir, stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sharePhotoName, sharePhotoSize} from '../lib/share-photo.js';

const widths = [600, 1200, 1600];

// Whether a copy exists and is at least as new as its original.
async function newer(copy, mtimeMs) {
  try {
    return (await stat(copy)).mtimeMs >= mtimeMs;
  } catch {
    return false;
  }
}

export async function makePhotos({input = 'src/assets/recipes', output = '.cache/recipe-photos'} = {}) {
  async function makeShare(source, file) {
    await mkdir(output, {recursive: true});
    // Cropped from the middle, so the cake-slice photos (4:3) fill the frame too. JPEG has no
    // transparency, so anything see-through turns white.
    await sharp(source)
      .resize({...sharePhotoSize, fit: 'cover'})
      .flatten({background: '#ffffff'})
      .jpeg({quality: 82, mozjpeg: true})
      .toFile(path.join(output, sharePhotoName(file)));
  }

  async function makeWebp(source, name) {
    const options = {
      formats: ['webp'],
      outputDir: output,
      // The copies keep their names when a photo is replaced, and with its cache eleventy-img leaves
      // a file that already exists as it is.
      useCache: false,
      filenameFormat: (id, src, width, format) => `${name}-${width}.${format}`
    };
    // Eleventy replaces oversized requests with a single native-width copy. Generate every width
    // the site's srcsets advertise, even for smaller originals such as the cake-slice photos.
    const {webp} = await Image(source, {
      ...options,
      widths,
      transform(image, {width}) {
        const requested = widths.find(target => target >= width);
        if (requested > width) image.resize({width: requested});
      }
    });
    const madeWidths = new Set(webp.map(copy => copy.width));
    await Promise.all(widths.filter(width => !madeWidths.has(width)).map(width => Image(source, {
      ...options,
      widths: [width],
      transform: image => { image.resize({width}); }
    })));
  }

  const files = (await readdir(input)).filter(file => file.endsWith('.png'));
  let made = 0;
  await Promise.all(files.map(async file => {
    const source = path.join(input, file);
    const name = path.parse(file).name;
    const {mtimeMs} = await stat(source);
    const webpFresh = (await Promise.all(widths.map(width => newer(path.join(output, `${name}-${width}.webp`), mtimeMs))))
      .every(Boolean);
    const shareFresh = await newer(path.join(output, sharePhotoName(file)), mtimeMs);
    if (webpFresh && shareFresh) return;
    await Promise.all([webpFresh || makeWebp(source, name), shareFresh || makeShare(source, file)]);
    made++;
  }));
  return {made, upToDate: files.length - made};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {made, upToDate} = await makePhotos();
  console.log(`Recipe photos: ${made} made, ${upToDate} already up to date.`);
}
