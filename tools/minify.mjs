// Minifies the built scripts and stylesheets in place, after `npm run build` (`eleventy.after` in
// eleventy.config.js): js/, css/, data/ and the service worker. Only _site/ changes; the sources in src/
// and lib/ stay as they are, so the tests that import them and the local server (`npm start`, which
// skips this) keep readable files.
//
// Each file is minified on its own, not bundled: the pages still load the same files in the same order.
// esbuild leaves the top-level names of the classic scripts alone ($, assetUrl, recipes, …), which the
// other scripts use, and keeps the modules' imports and exports. js/vendor/ is minified already.
import {transform} from 'esbuild';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

async function files(dir) {
  const entries = await readdir(dir, {withFileTypes: true, recursive: true}).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries
    .filter(entry => entry.isFile() && /\.(js|css)$/.test(entry.name))
    .map(entry => path.join(entry.parentPath, entry.name));
}

export async function minifyAssets(output) {
  const targets = [
    ...(await files(path.join(output, 'js'))).filter(file => !file.includes(`${path.sep}vendor${path.sep}`)),
    ...await files(path.join(output, 'css')),
    ...await files(path.join(output, 'data')),
    // The service worker, at the top. The output folder can come with a trailing slash.
    ...(await files(output)).filter(file => path.resolve(path.dirname(file)) === path.resolve(output))
  ];
  let before = 0, after = 0;
  await Promise.all(targets.map(async file => {
    const code = await readFile(file, 'utf8');
    // utf8 keeps å, ä and ö as they are instead of å escapes, which would make the files bigger.
    const result = await transform(code, {
      loader: file.endsWith('.css') ? 'css' : 'js',
      minify: true,
      charset: 'utf8',
      sourcefile: path.relative(output, file)
    });
    before += Buffer.byteLength(code);
    after += Buffer.byteLength(result.code);
    await writeFile(file, result.code);
  }));
  return {files: targets.length, before, after};
}
