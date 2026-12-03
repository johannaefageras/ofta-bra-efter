// Page addresses without .html, the ones the site publishes: recept/51-pesto.html is recept/51-pesto.
// Netlify serves recept/51-pesto.html at that address, and _redirects (src/pages/redirects.njk) sends
// the .html address there with a 301, so search engines see one address per page. Used for the
// canonical links, og:url, the structured data and the sitemap (site.absolute in src/_data/site.js),
// for the redirects, and for every link in the built pages (the clean-links transform in
// eleventy.config.js). The built files keep their .html names. `npm test` checks this file.

// A page's address without .html, with its query and hash: recept/51-pesto.html?x=1#steg becomes
// recept/51-pesto?x=1#steg, and an index.html becomes its folder (../index.html → ../). Anything that
// isn't a page, a photo or sitemap.xml say, comes back as it was.
export function cleanPath(path) {
  const value = String(path);
  const split = value.search(/[?#]/);
  const base = split < 0 ? value : value.slice(0, split);
  const rest = split < 0 ? '' : value.slice(split);
  if (!base.endsWith('.html')) return value;
  const clean = /(^|\/)index\.html$/.test(base)
    ? base.slice(0, -'index.html'.length)
    : base.slice(0, -'.html'.length);
  return (clean || './') + rest;
}

// A built page with its links (<a href>) to the site's own pages without .html. Links to other
// sites, mail and phone links and links within the page are left as they are.
export function cleanLinks(html) {
  return html.replace(/(<a\b[^>]*?\shref=)(?:"([^"]*)"|'([^']*)')/gi, (link, start, double, single) => {
    const href = double ?? single;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return link;
    const quote = double === undefined ? "'" : '"';
    return `${start}${quote}${cleanPath(href)}${quote}`;
  });
}
