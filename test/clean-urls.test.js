// Page addresses without .html (lib/clean-urls.js): the canonical links, the sitemap, the redirects and
// the links in the built pages all use them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanLinks, cleanPath } from '../lib/clean-urls.js';
import site from '../src/_data/site.js';

test('cleanPath drops .html and keeps the query and hash', () => {
  assert.equal(cleanPath('/recept/51-pesto.html'), '/recept/51-pesto');
  assert.equal(cleanPath('../tagg/veganskt.html'), '../tagg/veganskt');
  assert.equal(cleanPath('receptarkiv.html?vy=sparade'), 'receptarkiv?vy=sparade');
  assert.equal(cleanPath('pastasorter.html#bucatini'), 'pastasorter#bucatini');
  assert.equal(cleanPath('../index.html'), '../');
  assert.equal(cleanPath('index.html'), './');
  assert.equal(cleanPath('/lista/index.html'), '/lista/');
});

test('cleanPath leaves everything that isn\'t a page as it was', () => {
  for (const path of ['/', '../', 'sitemap.xml', 'assets/social/1200x630/startsida.png', '/recept/51-pesto', 'js/app.js'])
    assert.equal(cleanPath(path), path);
});

test('cleanLinks changes the links to the site\'s own pages and nothing else', () => {
  const html = [
    '<a href="../tagg/veganskt.html">', '<a class="x" href=\'../receptarkiv.html?vy=sparade\'>',
    '<a href="https://example.com/sida.html">', '<a href="//cdn.example/x.html">', '<a href="mailto:info@oftabraefter.se">',
    '<a href="#main">', '<link rel="stylesheet" href="../css/kitchen.css">', '<img src="../bild.html">',
  ].join('');
  assert.equal(cleanLinks(html), [
    '<a href="../tagg/veganskt">', '<a class="x" href=\'../receptarkiv?vy=sparade\'>',
    '<a href="https://example.com/sida.html">', '<a href="//cdn.example/x.html">', '<a href="mailto:info@oftabraefter.se">',
    '<a href="#main">', '<link rel="stylesheet" href="../css/kitchen.css">', '<img src="../bild.html">',
  ].join(''));
});

test('site.absolute gives a page its address without .html', () => {
  assert.equal(site.absolute('/recept/51-pesto.html'), 'https://oftabraefter.se/recept/51-pesto');
  assert.equal(site.absolute('/'), 'https://oftabraefter.se/');
  assert.equal(site.absolute('sitemap.xml'), 'https://oftabraefter.se/sitemap.xml');
});
