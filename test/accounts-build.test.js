// Builds the site twice, with and without a publishable key, and checks that accounts are either
// fully there or leave no trace (src/_data/ai.js, `accounts`).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const root = new URL("..", import.meta.url).pathname;

// `interview: true` switches Restreportern on for this build (src/_data/ai.js); it's paused otherwise.
function build(publishableKey, { interview = false } = {}) {
  const out = mkdtempSync(join(tmpdir(), "restfest-build-"));
  execFileSync(
    join(root, "node_modules/.bin/eleventy"),
    [`--output=${out}`, "--quiet"],
    {
      cwd: root,
      env: {
        ...process.env,
        RESTFEST_PUBLISHABLE_KEY: publishableKey,
        RESTFEST_INTERVIEW: interview ? "1" : "0",
      },
      stdio: "pipe",
    },
  );
  return {
    out,
    read: (path) => readFileSync(join(out, path), "utf8"),
    has: (path) => existsSync(join(out, path)),
  };
}

// The files offline-worker.js keeps from the start, as the build filled them in (tools/offline-worker.mjs).
function workerFiles(site) {
  const list = site.read("offline-worker.js").match(/\bshell\s*=\s*(\[[^\]]*\])/);
  assert.ok(list, "the built offline worker has its file list");
  return JSON.parse(list[1]);
}

const accountPages = [
  "logga-in.html",
  "nytt-losenord.html",
  "receptbok.html",
  "profil.html",
  "intervju.html",
  "konto.html",
  "integritet.html",
  "inbjudan/index.html",
];

test("without a publishable key the pages have no trace of accounts", (t) => {
  const site = build("");
  t.after(() => rmSync(site.out, { recursive: true, force: true }));
  for (const page of [
    "index.html",
    "receptarkiv.html",
    "recept/01-rodbetspytt.html",
    "nytt-recept.html",
    "inkopslista.html",
  ]) {
    const html = site.read(page);
    for (const trace of [
      "restfest-account",
      "js/account.js",
      "logga-in",
      "signed-in",
      "Receptsamling",
      "integritet",
      "data-saved-link",
      "data-account-link",
      "intervju",
      "Restreportern",
    ])
      assert.equal(html.includes(trace), false, `${page} mentions ${trace}`);
  }
  for (const page of accountPages)
    assert.equal(site.has(page), false, `${page} was built`);
  assert.match(
    site.read("index.html"),
    /<button id="shopping-nav"[^>]*aria-haspopup="dialog"/,
    "shopping still opens a modal without accounts",
  );
  assert.match(
    site.read("index.html"),
    /data-shopping-add/,
    "guests can add their own items",
  );
  assert.match(
    site.read("index.html"),
    /data-shopping-recipe-tools/,
    "guests can manage recipe contributions",
  );
  for (const section of ["pending", "bought"])
    assert.match(
      site.read("index.html"),
      new RegExp(`data-shopping-items="${section}"`),
      `guests have the ${section} section`,
    );
  assert.equal(
    site.has("js/vendor/supabase.js"),
    false,
    "the Supabase library was copied, though no page loads it",
  );
  // Offline use is for every visitor, with or without accounts.
  const offline = workerFiles(site);
  for (const file of ["offline.html", "inkopslista.html", "js/offline.js", "js/app.js", "manifest.webmanifest"])
    assert.ok(offline.includes(file), `the offline worker keeps ${file}`);
  assert.deepEqual(
    offline.filter((file) => /^js\/.*account|supabase/.test(file)),
    [],
    "the offline worker keeps no account scripts",
  );
  for (const file of offline)
    assert.ok(site.has(file), `the offline worker's ${file} exists`);
  assert.match(site.read("offline.html"), /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(site.read("sitemap.xml"), /offline\.html/);
  const copy = site.read("delad-inkopslista.html");
  assert.match(copy, /<meta name="robots" content="noindex">/);
  assert.match(copy, /data-shopping-copy/);
  assert.match(copy, /js\/shopping-copy-view.js/);
  assert.doesNotMatch(
    copy,
    /js\/shopping-list.js|class="when-signed-in"[^>]*data-shopping-copy/,
  );
  assert.ok(site.has("js/shopping-copy.js"));
  assert.ok(site.has("js/shopping-copy-links.js"));
  const shortCopy = site.read("lista/index.html");
  assert.match(shortCopy, /<html[^>]*data-base="\.\.\/"/);
  assert.match(shortCopy, /<meta name="robots" content="noindex">/);
  assert.match(shortCopy, /src="\.\.\/js\/shopping-copy-view.js"/);
  assert.match(shortCopy, /src="\.\.\/assets\/icons\/shopping-basket.svg"/);
  assert.match(site.read("index.html"), /data-shopping-share/);
  const shopping = site.read("inkopslista.html");
  assert.match(shopping, /class="shopping-panel" data-shopping-list/);
  assert.equal(
    (shopping.match(/data-shopping-share/g) ?? []).length,
    2,
    "guests can share from both the page and modal",
  );
  assert.match(shopping, /Du kan dela en kopia utan att logga in/);
  assert.match(shopping, /js\/shopping-list.js/);
  assert.doesNotMatch(shopping, /class="when-signed-in"/);
  assert.doesNotMatch(site.read("sitemap.xml"), /delad-inkopslista/);
  assert.doesNotMatch(site.read("sitemap.xml"), /inkopslista/);
  assert.doesNotMatch(site.read("sitemap.xml"), /<loc>[^<]*\/lista\//);
});

test("with a publishable key every page gets the account button and the account script", (t) => {
  const site = build("sb_publishable_test");
  t.after(() => rmSync(site.out, { recursive: true, force: true }));
  for (const [page, base] of [
    ["index.html", ""],
    ["recept/01-rodbetspytt.html", "../"],
  ]) {
    const html = site.read(page);
    assert.match(
      html,
      /<meta name="restfest-account" content="https:\/\/[a-z0-9]+\.supabase\.co" data-key="sb_publishable_test">/,
    );
    assert.ok(
      html.includes(
        `<script type="module" src="${base}js/account.js"></script>`,
      ),
      `${page} loads account.js`,
    );
    assert.ok(
      html.includes(`href="${base}logga-in"`),
      `${page} links to the sign-in page`,
    );
    assert.match(
      html,
      new RegExp(`<a id="shopping-nav"[^>]*href="${base}inkopslista"`),
      `${page} links to the shopping page`,
    );
    assert.ok(
      html.indexOf("localStorage.getItem('restfest-account')") <
        html.indexOf('rel="stylesheet"'),
      `${page} sets the state before the styles`,
    );
    assert.equal(
      html.includes("vendor/supabase.js"),
      false,
      `${page} must not load the library itself`,
    );
  }
  for (const page of ["logga-in.html", "nytt-losenord.html"]) {
    const html = site.read(page);
    assert.match(
      html,
      /<meta name="robots" content="noindex">/,
      `${page} is kept out of search engines`,
    );
    assert.ok(
      html.includes('<script type="module" src="js/auth-forms.js"></script>'),
      `${page} loads auth-forms.js`,
    );
    assert.ok(
      html.indexOf("js/account.js") < html.indexOf("js/auth-forms.js"),
      `${page} loads account.js first`,
    );
    // One column with the form only: no drawing panel beside it.
    for (const gone of ["auth-art", "auth-body", "auth-card-icon-only", "data-art="]) {
      assert.equal(html.includes(gone), false, `${page} has no ${gone}`);
    }
  }
  const login = site.read("logga-in.html");
  assert.match(
    login,
    /<p class="auth-intro">Med ett konto får du en egen receptsamling, som följer med mellan mobilen och datorn\.<\/p>/,
    "the intro line sits in the sign-in part",
  );
  assert.ok(
    login.indexOf('class="auth-intro"') < login.indexOf('class="auth-providers"'),
    "the intro line comes before the provider buttons",
  );
  // Buttons first: email is a way to sign in like the others, with its own step.
  const providers = login.slice(
    login.indexOf('class="auth-providers"'),
    login.indexOf("</div>", login.indexOf('class="auth-providers"')),
  );
  assert.ok(
    providers.indexOf("data-google") < providers.indexOf("data-phone-open") &&
      providers.indexOf("data-phone-open") < providers.indexOf("data-email-open"),
    "the buttons are Google, mobile number, email, in that order",
  );
  assert.match(login, /<div class="auth-part" data-email-part[^>]* hidden>/, "the email step starts hidden");
  for (const hook of ["data-email-back", "data-email-error"]) {
    assert.ok(login.includes(hook), `the email step has ${hook}`);
  }
  assert.equal(login.includes("account-or"), false, "no 'eller' between buttons and a form");
  // Switching between "Logga in" and "Skapa konto" hides the link used, so focus goes to the title,
  // which names the mode.
  assert.match(login, /<h1 id="auth-title" class="auth-title" tabindex="-1">/, "the title can take focus");
  assert.equal(
    site.read("js/auth-forms.js").includes("authArt"),
    false,
    "auth-forms.js no longer switches drawings",
  );
  const book = site.read("receptbok.html");
  assert.match(book, /<meta name="robots" content="noindex">/);
  assert.ok(
    book.includes('<script type="module" src="js/recipe-book.js"></script>'),
    "receptbok.html loads recipe-book.js",
  );
  assert.match(
    book,
    /<a href="receptbok" aria-current="page">/,
    "the account menu marks the recipe book as the current page",
  );
  for (const link of [
    'href="inkopslista"',
    'href="profil"',
    'href="konto"',
    "data-sign-out",
  ])
    assert.ok(book.includes(link), `the account menu has ${link}`);
  for (const [page, name] of [
    ["profil.html", "Profil"],
    ["konto.html", "Konto"],
  ]) {
    const html = site.read(page);
    assert.match(
      html,
      /<meta name="robots" content="noindex">/,
      `${page} is kept out of search engines`,
    );
    assert.ok(
      html.includes('<script type="module" src="js/profile.js"></script>'),
      `${page} loads profile.js`,
    );
    assert.ok(
      html.includes(`<a href="${page.replace(/\.html$/, "")}" aria-current="page">${name}</a>`),
      `${page} is marked in the account menu`,
    );
  }
  // Restreportern is paused (src/_data/ai.js, `interview`): no page, no way in, nothing on the privacy page.
  assert.equal(site.has("intervju.html"), false, "intervju.html was built while Restreportern is paused");
  for (const page of ["index.html", "integritet.html", "recept/01-rodbetspytt.html"])
    for (const trace of ["intervju", "Restreportern", "interview.css"])
      assert.equal(site.read(page).includes(trace), false, `${page} mentions ${trace} while Restreportern is paused`);
  assert.match(
    site.read("integritet.html"),
    /räknar vi hur många foton och recept som begärs per dag\. Det gör vi med en anonym kod i stället för din IP-adress\. /,
    "the privacy page counts photos and recipes only",
  );
  assert.match(
    site.read("integritet.html"),
    /din receptsamling och dina inköpslistor direkt,/,
    "deleting the account lists what there is without interviews",
  );
  const shopping = site.read("inkopslista.html");
  assert.match(shopping, /<meta name="robots" content="noindex">/);
  assert.ok(
    shopping.includes(
      '<script type="module" src="js/shopping-list.js"></script>',
    ),
  );
  assert.match(
    shopping,
    /<a href="inkopslista" aria-current="page">Inköpslista<\/a>/,
  );
  assert.match(shopping, /class="shopping-panel" data-shopping-list/);
  assert.equal(
    (shopping.match(/id="shopping-items"/g) ?? []).length,
    1,
    "the modal and page have no duplicate shopping ids",
  );
  for (const section of ["pending", "bought"]) {
    assert.equal(
      (
        shopping.match(new RegExp(`data-shopping-items="${section}"`, "g")) ??
        []
      ).length,
      2,
      `both views have the ${section} section`,
    );
    assert.equal(
      (
        shopping.match(
          new RegExp(`data-shopping-section-count="${section}"`, "g"),
        ) ?? []
      ).length,
      2,
      "both sections have their own counts",
    );
  }
  const shoppingIds = [...shopping.matchAll(/\bid="(shopping[^"]*)"/g)].map(
    (match) => match[1],
  );
  assert.equal(
    new Set(shoppingIds).size,
    shoppingIds.length,
    "section labels and lists have unique ids across both views",
  );
  assert.equal(
    (shopping.match(/data-shopping-add/g) ?? []).length,
    2,
    "account and modal both support direct additions",
  );
  assert.equal(
    (shopping.match(/data-shopping-recipe-tools/g) ?? []).length,
    2,
    "recipe controls are shared by the page and modal",
  );
  assert.ok(site.has("js/shopping-sync.js"));
  assert.ok(site.has("js/shopping-account.js"));
  assert.equal(
    (shopping.match(/data-shopping-share/g) ?? []).length,
    2,
    "account and modal can both share a copy",
  );
  assert.ok(site.has("delad-inkopslista.html"));
  assert.ok(site.has("lista/index.html"));
  const offline = workerFiles(site);
  for (const file of [
    "js/account.js",
    "js/shopping-account.js",
    "js/shopping-list.js",
    "js/shopping-groups.js",
    "data/shopping-departments.js",
  ])
    assert.ok(offline.includes(file), `the offline worker keeps ${file}`);
  for (const file of offline)
    assert.ok(site.has(file), `the offline worker's ${file} exists`);
  const privacy = site.read("integritet.html");
  assert.doesNotMatch(
    privacy,
    /<meta name="robots" content="[^"]*\bnoindex\b/,
    "the privacy page may be indexed",
  );
  assert.match(privacy, /<h1[^>]*>.*Integritet/s);
  for (const [page, base] of [
    ["index.html", ""],
    ["recept/01-rodbetspytt.html", "../"],
    ["logga-in.html", ""],
  ])
    assert.ok(
      site
        .read(page)
        .includes(`<a class="nav-link" href="${base}integritet"`),
      `${page} links to the privacy page in the footer`,
    );
  assert.ok(site.has("js/account.js"));
  assert.ok(site.has("js/account-helpers.js"));
  assert.match(site.read("js/vendor/supabase.js"), /createClient/);
});

// Restreportern is paused, so the builds above leave it out: this one switches it back on, to check it
// still comes back whole (src/_data/ai.js, `interview`).
test("with Restreportern switched on the home page leads to intervju.html and the privacy page covers it", (t) => {
  const site = build("sb_publishable_test", { interview: true });
  t.after(() => rmSync(site.out, { recursive: true, force: true }));
  assert.ok(
    site.read("index.html").includes('href="intervju"'),
    "the home page leads to Restreportern",
  );
  const privacy = site.read("integritet.html");
  assert.match(
    privacy,
    /Pratar du med Restreportern skickas samtalet till Anthropic/,
    "the privacy page says where the interview goes",
  );
  assert.match(privacy, /foton, recept och intervjuer som begärs per dag/);
  assert.match(privacy, /i stället för din IP-adress eller ditt konto\./);
  assert.match(privacy, /dina inköpslistor och dina intervjuer med Restreportern direkt,/);
  const interview = site.read("intervju.html");
  assert.match(interview, /<meta name="robots" content="noindex">/, "intervju.html is kept out of search engines");
  assert.ok(
    interview.includes('<script type="module" src="js/interview.js"></script>'),
    "intervju.html loads interview.js",
  );
  assert.ok(interview.includes('href="css/interview.css"'), "intervju.html links interview.css");
  assert.match(interview, /id="interview-question"[^>]*aria-live="polite"/, "a new question is read out by screen readers");
});

// Here as it needs a build too, and builds that run at the same time would write the same copies.
test("a build by itself brings the copies of the recipe photos up to date, and leaves out the originals", (t) => {
  const site = build("");
  t.after(() => rmSync(site.out, { recursive: true, force: true }));
  const photos = join(root, "src/assets/recipes");
  const outdated = readdirSync(photos)
    .filter((name) => name.endsWith(".png"))
    .flatMap((name) =>
      [
        ...[600, 1200, 1600].map((width) => name.replace(/\.png$/, `-${width}.webp`)),
        name.replace(/\.png$/, "-share.jpg"),
      ].map((copy) => [name, copy]),
    )
    .filter(
      ([photo, copy]) =>
        !site.has(`assets/recipes/${copy}`) ||
        statSync(join(root, ".cache/recipe-photos", copy)).mtimeMs <
          statSync(join(photos, photo)).mtimeMs,
    )
    .map(([, copy]) => copy);
  assert.deepEqual(outdated, []);
  // The pages use the copies; the PNG originals, several MB each, stay out of _site/.
  const published = readdirSync(join(site.out, "assets/recipes"));
  assert.deepEqual(published.filter((name) => name.endsWith(".png")), []);
});

// Here as it needs a build too. Link previews and search engines get the 1200 × 675 JPEG copy of a
// recipe photo (lib/share-photo.js), never an original, which can be several MB.
test("no page's head points at an original recipe photo", (t) => {
  const site = build("");
  t.after(() => rmSync(site.out, { recursive: true, force: true }));
  const pages = (dir) =>
    readdirSync(join(site.out, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? entry.name === "assets" ? [] : pages(join(dir, entry.name))
        : entry.name.endsWith(".html") ? [join(dir, entry.name)] : [],
    );
  const withOriginals = pages("").filter((page) =>
    /assets\/recipes\/[^"'\s]+\.png/.test(site.read(page).split("</head>")[0]),
  );
  assert.deepEqual(withOriginals, []);

  // A recipe without a card of its own shares its photo's copy, with its size, in both places.
  const head = site.read("recept/29-shakshuka.html").split("</head>")[0];
  const copy = /assets\/recipes\/29-shakshuka-share\.jpg/;
  for (const tag of ["og:image", "twitter:image"])
    assert.match(head.match(new RegExp(`"${tag}" content="([^"]+)"`))[1], copy, tag);
  assert.ok(head.includes('<meta property="og:image:width" content="1200">'));
  assert.ok(head.includes('<meta property="og:image:height" content="675">'));
  assert.ok(head.includes('<meta property="og:image:type" content="image/jpeg">'));
  const recipe = [...head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(([, json]) => JSON.parse(json))
    .find((data) => data["@type"] === "Recipe");
  assert.match(recipe.image[0].url, copy);
  assert.deepEqual([recipe.image[0].width, recipe.image[0].height], [1200, 675]);
});

// Here as it needs a build too. headingBreaks() in src/js/recipes.js marks where a loanword compound
// may break, in the headings people see; everything else keeps the title as it is.
test("recipe headings mark where a loanword compound may break, and nothing else does", (t) => {
  const site = build("");
  t.after(() => rmSync(site.out, { recursive: true, force: true }));
  const shy = "­";
  const recipe = site.read("recept/347-halloncheesecake.html");
  assert.ok(recipe.includes(`class="recipe-heading">Hallon${shy}cheesecake i rutor</h1>`));
  for (const page of ["scrollstopp.html", "kategori/fika-och-bakning.html"])
    assert.ok(site.read(page).includes(`>Hallon${shy}cheesecake i rutor</a></h3>`), page);
  // The page title, the sharing preview, the structured data and the search index.
  assert.ok(!recipe.replace(/<h1[\s\S]*?<\/h1>/, "").includes(shy));
  assert.ok(!site.read("data/recipe-index.js").includes(shy));
});

// Review Focus 4 in the interview plan: a sign-in that ran out mid-interview shows the signed-out view
// rather than an error. Page scripts are checked by their source here, as elsewhere without a browser.
test("the interview page treats 401 as signed out", () => {
  const source = readFileSync(join(root, "src/js/interview.js"), "utf8");
  assert.match(source, /status === 401/, "interview.js looks for a 401");
  assert.match(source, /showSignedOut\(\)/, "and shows the signed-out view");
});
