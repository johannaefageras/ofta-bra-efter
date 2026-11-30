// Settings for every herb in this folder. Each herb is one Markdown file: src/orter/<slug>.md becomes
// orter/<slug>.html, drawn by _includes/layouts/ort.njk, with its cover of scattered leaves from
// assets/covers/orter/<slug>.svg; its card on orter.html has the bouquet from
// assets/icons/orter/<slug>.svg. orter.html lists them all and opens a herb in a dialog that shows this
// page's article (src/js/orter.js). _mall.md is the template for a new herb, explaining the fields;
// the build skips it. lib/orter.js has the allowed values, and test/orter.test.js checks every file
// against them. Built like the pasta sorts (src/pasta/pasta.11tydata.js).

export default {
  layout: 'layouts/ort.njk',
  base: '../',
  // The back link above the herb, also the middle step of the breadcrumb (lib/metadata.js).
  back: {path: 'orter.html', label: 'Till Örter'},
  eleventyComputed: {
    permalink: data => `orter/${data.page.fileSlug}.html`,
    // For the browser tab, search and sharing.
    title: data => data.namn,
    description: data => data.intro
  }
};
