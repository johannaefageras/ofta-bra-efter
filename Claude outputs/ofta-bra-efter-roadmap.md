# Ofta bra efter: review and roadmap

Written 30 November 2026 from a read-through of the project at `/Users/johanna/Projects/Sites/ofta-bra-efter` (Git remote `johannaefageras/restfest`, 90 commits). This document is meant to be handed to a new chat. Each item says what the problem or idea is, where it lives in the code, how to approach it and when it counts as done.

Items have ids (F = fix first, T = technical, S/M/B = small, medium and big features) so they can be referred to by name: "do F3 and T2".

## 1. Project snapshot

**What it is.** A Swedish recipe site, live at oftabraefter.se, for making dinner from what is already in the fridge. Visitors list or photograph their ingredients, get matching recipes from an archive of 361 recipes, save favourites, plan a week and build a shopping list. There are three collections (Pasta with 51 sorts, Tårtor, Scrollstopp) and a non-food section, Mer än mat.

**Stack.**

| Layer          | What                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| Static site    | Eleventy 3, Nunjucks, Markdown, built from `src/` into `_site/`                                              |
| Browser code   | Plain JavaScript in `src/js/`, copied as-is. No bundler, no framework, no minification                       |
| Shared helpers | `lib/` (ES modules used by the build, the tests and, via passthrough copy, the browser)                      |
| Backend        | Supabase: Postgres with RLS, Auth (email, Google, SMS), Storage, six Edge Functions in `supabase/functions/` |
| AI             | Claude for fridge-photo recognition and recipe writing, OpenAI for recipe photos                             |
| Tests          | `node --test`, 40 files in `test/`, plus stand-in backend checks in `tools/standin/`                         |

**Commands.** `npm start` (local server on 8080), `npm run build`, `npm test`, `npm run supabase-data`, `npm run promote -- "<uuid>"`. Node 24.

**Rules a new chat must respect.** These come from the README and the code comments.

- Never rename files in `src/recept/`. The file name is the recipe id, used in public URLs, saved recipes and shopping lists.
- Keep the `restfest-*` localStorage keys and the `RESTFEST_*` environment variable names. They are left from the site's former name and existing visitors depend on them.
- The photo widths 600, 1200 and 1600 are defined in three places that must agree: `tools/photos.mjs`, the `webp` filters in `eleventy.config.js`, and `photoAttributes()` / `webpUrl()` in `src/js/app.js`.
- The site must still build and work with accounts disabled (`RESTFEST_SUPABASE_URL='' RESTFEST_PUBLISHABLE_KEY=''`). `test/accounts-build.test.js` checks both builds.
- After changing the food catalogue, categories, tags or recipe ingredient keys, run `npm run supabase-data` and deploy the affected Edge Functions separately.
- The offline worker's file list is generated at build time (`tools/offline-worker.mjs`, since T2), so nothing is listed by hand. Don't rename its `ofta-bra-efter-visited` cache: visitors would lose the pages they have kept.
- Visitor-facing text is Swedish. Code, comments, commit messages and the README are English.
- The README is the project's documentation and is kept current. Update it with every change that affects how the project is run or edited.

**What was verified and what wasn't.** I read the configuration, layouts, the Edge Functions, the migrations and the main browser scripts, and inspected the existing `_site/` build. I ran five unit-test files (36 tests, all passing). I did not run the full build or the full test suite, did not test against the live backend, and did not read every line of `app.js`, `kitchen.css` or the tests. Sizes below are uncompressed and come from the `_site/` build of 28 November.

## 2. Fix first

Small jobs that remove real costs or loose ends.

### F1. Dead references to HANDOFF.md

**Problem.** About 20 files point readers to `HANDOFF.md`, which no longer exists. Examples: `eleventy.config.js`, `src/_data/ai.js`, `src/_includes/layouts/base.njk`, `supabase/functions/_shared/http.ts` (in an error message), `supabase/config.toml`, `src/recept/recept.11tydata.js`. The sections they name are "Recipes", "Kylfoto och nya recept" and "Konton och receptbok".

**Approach.** Run `grep -rl "HANDOFF.md"` outside `node_modules`, `_site` and `.git`. Repoint each reference to the matching README section ("Add or edit recipes", "Supabase and AI features", "Set up the backend"). The files under `docs/superpowers/` are historical plans and can stay as they are.

**Done when.** The grep returns only the historical docs.

### F2. www and apex disagree

**Problem.** `src/_data/site.js` sets `url` to `https://www.oftabraefter.se`, so canonical links, `og:url` and the sitemap use www. The README links to the apex and its `ALLOWED_ORIGINS` example lists only `https://oftabraefter.se`. When I fetched the apex address, the page came back with its canonical pointing at www; I could not tell whether a redirect happened.

**Why it matters.** If both hosts serve the site, search engines see two copies, and the Edge Functions' CORS check (`supabase/functions/_shared/http.ts`) rejects whichever origin is missing from the `ALLOWED_ORIGINS` secret. That would silently break the fridge photo, generated recipes and shared lists on that host. localStorage is also per host, so saved recipes and the pantry would differ between the two.

**Approach.** Decide on one host. Check with `curl -I https://oftabraefter.se` and `curl -I https://www.oftabraefter.se` whether one redirects to the other; if not, add a 301 at the web host. Check the secret with `npx supabase secrets list` and include both origins while the redirect settles. Make `site.js`, the README and the Supabase Auth "Site URL" agree.

**Done when.** One host answers 200, the other 301, and the AI features work from the surviving host.

### F3. Sharing images are the full-size originals

**Problem.** On recipe pages, `og:image` and the JSON-LD `image` point at the original PNG, for example `assets/recipes/29-shakshuka.png` (2560 × 1440, 1.6 MB). The largest originals are 4.3 MB. Link previews fetch these, and the page declares no width or height for them.

**Where.** `shareImage` in `src/_includes/layouts/base.njk`, `structuredData()` in `lib/recipes.js`, and `tools/photos.mjs`, which makes the WebP copies.

**Approach.** Have `tools/photos.mjs` also write one JPEG per photo, 1200 px wide (16:9, so 1200 × 675), into `.cache/recipe-photos/`. Add a filter beside `webp` in `eleventy.config.js` and use it for `og:image`, `twitter:image` and the JSON-LD image, with width, height and type set. The README says structured data deliberately uses the dish photo and not the branded card; keep that, only change the file format and size. The dedicated cards in `src/assets/social/1200x630/` are unaffected.

**Done when.** No built page references an original PNG in its `<head>`, and `test/photos.test.js` covers the new file.

### F4. The originals are published, and the repository is heavy

**Problem.** `eleventyConfig.addPassthroughCopy('src/assets')` copies every original into the build. `_site/` is 907 MB, of which 723 MB is `assets/recipes/` (396 PNGs plus their WebP copies). The Git repository is 800 MB with no LFS.

**Approach, publishing.** Do F3 first, since the originals are currently referenced from every recipe's `<head>`. Then check what else can request a PNG: `photoAttributes()` in `src/js/app.js`, the service worker's asset pattern in `src/shopping-worker.js`, non-PNG photos (the README says other formats are used as they are), and `tools/promote.mjs`, which saves new photos. Once nothing published needs them, exclude `src/assets/recipes/*.png` from the passthrough copy and copy only the derivatives.

**Approach, repository.** New originals could go to Git LFS or to a storage bucket. Shrinking the existing 800 MB means rewriting history, which is destructive and breaks existing clones. That is Johanna's decision; do not do it unasked.

**Done when.** `_site/` is under roughly 250 MB and every page still shows its photos, offline pages included.

### F5. Nothing in the backend expires

**Problem.** Three things grow without limit. `shopping_copies` (shared-list snapshots) has only `created_at`, and the README states copies never expire and cannot be revoked. `generated_recipes` keeps every AI recipe ever made. The `recipe-images` bucket keeps every generated photo. Only `ai_requests` cleans up after itself, inside `ai_allow()`.

**Approach.** This is partly a product decision, so confirm the retention periods first. A reasonable default: add `last_opened_at` to `shopping_copies`, update it in the GET branch of `supabase/functions/shopping-copy/index.ts`, and delete copies not opened for 12 months. Delete generated recipes older than 30 days that are neither promoted (`promoted_as`) nor in anyone's recipe book (`saved_generated_recipes`), together with their storage objects. Schedule both with `pg_cron`, or a scheduled Edge Function for the storage part. Each needs a new migration in `supabase/migrations/`, a README update, and a line in `src/pages/integritet.njk` if the privacy page describes retention.

**Done when.** The cleanup runs on a schedule, and the stand-in checks in `tools/standin/` still pass.

### F6. Check what the rate limiter keys on

**Problem, unverified.** `visitor()` in `supabase/functions/_shared/limits.ts` takes the first value of `x-forwarded-for`. If Supabase's gateway appends to a header the client sent, instead of replacing it, a caller could vary that value and dodge the per-visitor cap. The global daily caps (`RECIPE_PER_DAY` 40, `DETECT_PER_DAY` 150, `SHARE_PER_DAY` 1000) would still hold, so the worst case is one person using up everyone's day.

**Approach.** Deploy a throwaway function that echoes the header, call it with a forged `x-forwarded-for`, and see what arrives. If it is spoofable, use the last entry or the header Supabase documents as trustworthy. Separately, for signed-in callers the cap could key on the user id, which `userFor()` in `_shared/auth.ts` already provides.

**Done when.** The behaviour is known and noted in a comment in `limits.ts`.

### F7. No continuous integration

**Problem.** There is no `.github/` folder and no host configuration in the repository. The tests run only when someone remembers to.

**Approach.** Add a GitHub Actions workflow: checkout, Node 24, `npm ci`, `npm test`. Two things will make it slow unless handled: the clone is 800 MB, and the tests build the site, which generates image copies for 396 photos. Cache `.cache/` between runs keyed on the photo folder's contents. Run the workflow with accounts disabled unless the publishable key is meant to be used in CI (it is public, so either works).

**Done when.** A push shows a green or red check.

## 3. Technical improvements

### T1. Page weight

**Problem.** Every page loads these, unminified and without fingerprinted names:

| File                   | Size   |
| ---------------------- | ------ |
| `data/recipe-index.js` | 449 KB |
| `css/kitchen.css`      | 133 KB |
| `js/app.js`            | 87 KB  |
| `js/cooking.js`        | 34 KB  |
| `css/styles.css`       | 27 KB  |
| `js/recipes.js`        | 20 KB  |

The home page adds `data/foods.js` (121 KB), `food-icons.js` (49 KB) and more. Compression at the host will reduce the transfer, but the browser still parses all of it on every page.

**Approach.** Take it in steps, measuring after each.

1. Audit which pages need which parts of the recipe index. Each entry (built by `index` in `lib/recipes.js`, written by `src/pages/recipe-index.njk`) carries the description, the image paths, `foodKeys` and `search`, a string of every ingredient name. Matching and search happen on the home page and the archive. A recipe page probably needs far less. Split the index into a small file for every page and a search file for the pages that match or search.
2. Add a minify step after the Eleventy build, for example esbuild over `_site/js`, `_site/css` and `_site/data`. Keep the sources unbundled so the tests that import them keep working.
3. Add content hashes to the file names, or a `?v=` query, so the host can serve them with long cache lifetimes. The service worker strips query strings (`url.search = ""`), so check it still caches the right thing.
4. Split `kitchen.css` (5,639 lines) by page family: home, recipe, account, shopping.

**Done when.** A recipe page loads under roughly 250 KB of scripts and styles before compression, and all tests pass.

### T2. Offline for everyone

**Problem.** `src/shopping-worker.js` is registered only for signed-in visitors, from `src/js/shopping-list.js` and `src/js/recipe-book-account.js`, and is only copied into the build when accounts are enabled. A guest who opens a recipe and loses signal in the kitchen gets nothing, although cook mode (checked steps, timers, screen wake lock) is the part of the site most likely to be used with bad reception.

**Approach.** Register the worker for all visitors on all pages. It already does the right things: network first with a five-second timeout, a cache of visited recipe pages and their images, and a 200-entry limit. Rename it and its cache to something not account-specific, keeping the cleanup of old cache names in the `activate` handler. Generate its file list at build time from the scripts the layouts load; the commits "Keep the pager script for offline pages" and "Keep the TikTok save script for offline pages" show the hand-kept list is a recurring chore. Add an offline fallback page. Once this works, `"display": "browser"` in `src/pages/manifest.njk` could become `"standalone"`, which is a product choice.

**Done when.** A guest can open a recipe, go offline, reload and keep cooking. `test/shopping-worker.test.js` is updated.

### T3. Print stylesheet

**Problem.** No stylesheet has an `@media print` rule. A printed recipe includes the header, footer, buttons and the shopping dialog.

**Approach.** Add a print block for `.recipe-view`: hide the site header and footer, `.recipe-actions`, `.cook-shopping`, `.cook-checklist`, `.shopping-add` buttons and the timer tray. Print black on white regardless of theme, keep ingredient groups and steps from breaking across pages, and print the URL under the title. Optionally add a "Skriv ut" button beside "Spara" and "Dela" in `src/_includes/layouts/recipe.njk`.

**Done when.** A typical recipe prints on one or two clean pages in both themes.

### T4. Fuller recipe structured data

**Problem.** `structuredData()` in `lib/recipes.js` outputs name, description, image, category, keywords, diets, yield, total time, ingredients and flat steps. It leaves out fields the data already supports.

**Approach.** Add `prepTime` and `cookTime` by parsing `facts.Förberedelse` and `facts.Tillagning` (strings such as "5 min") into ISO durations; a `cookMinutes()` helper already exists. Add `author` and `publisher` from `site.name`. Add `recipeCuisine` from the cuisine tags (Swedish, Middle Eastern and so on, defined in `src/js/recipes.js`). Where a recipe groups its steps under `###` headings (`recipe.directionSections`), emit `HowToSection` objects. Use the JPEG from F3 as the image. Validate a few pages with Google's Rich Results Test.

**Done when.** `test/` covers the new fields and the validator reports no errors.

### T5. Timers that reach you

**Problem.** A finished timer beeps through `AudioContext` and vibrates (`src/js/cooking.js`), which only helps while the page is open and in front.

**Approach.** Ask for notification permission when the first timer starts, not on page load, and show a notification when a timer ends and the page is hidden. Be honest in the UI about the limit: a browser may pause a background page's timers, so this is unreliable on a locked phone. A dependable version needs web push from the server, which belongs with B3.

**Done when.** With the tab in the background on a desktop browser, a finished timer raises a notification that returns to the recipe.

### T6. Break up app.js

**Problem.** `src/js/app.js` is 2,374 lines of global functions that other scripts rely on through the global scope (`$`, `assetUrl`, `showToast`, `escapeHtml` and others, as the header comment in `profile.js` lists). Nothing type-checks the browser code.

**Approach.** Do this gradually and only alongside other work in the same area. Move one concern at a time (shopping list, archive, servings scaling, pantry matching) into an ES module under `lib/` or `src/js/`, as the account code already is, and leave a thin global shim until all callers are converted. Add a `tsconfig.json` with `checkJs` and `noEmit`, and a `npm run check` script, starting with the modules that are already clean.

**Done when.** There is no fixed end. Each extraction should leave the tests green and `app.js` shorter.

## 4. Features

### Small

**S1. Örter, the herb collection.** The writing prompt exists (`docs/orter/skrivprompt.md`): 34 herbs, one Markdown file each in `src/orter/<slug>.md`, all text in front matter, with fields such as "Håll den fräsch" and "Rädda en rest". The folder does not exist yet. The prompt says the collection is built like Pasta, so copy that structure: `src/pasta/_mall.md` (template), `src/pasta/pasta.11tydata.js`, `lib/pasta.js` (allowed values and helpers), `src/_includes/layouts/pasta.njk`, `src/_includes/pasta-card.njk`, `src/pages/pastasorter.njk`, `src/js/pasta.js`, `test/pasta.test.js`, and the drawings in `src/assets/icons/pasta/` and `src/assets/covers/pasta/`. Add the collection to `collectionsMenu` in `base.njk` and to the README. Each herb needs a square drawing and a cover, which is the real bottleneck.

**S2. The first guides.** The guide system is built and unused: `src/guider/` holds only `guider.11tydata.js`, which documents the front matter; the layout is `src/_includes/layouts/guide.njk`; the `recipesUsing` and `recipesById` filters and `test/guides.test.js` exist. Write two or three guides that fit the site's angle, for example what to do with stale bread, tired vegetables or the last of the cream. Then link guides from somewhere, since nothing in the navigation points to them yet.

**S3. Scale the amounts in the steps.** Changing the servings rescales the ingredient list, then shows the note "Mängder i instruktionerna gäller originalreceptet". `amountParts()` in `lib/recipe-amounts.js` marks scalable quantities; steps are rendered by `lib/recipe-body.js`. The risk is scaling things that are not amounts: times ("5 minuter"), temperatures ("200 grader") and sizes ("24–26 cm"). Only mark a number in a step when a measure follows it (g, kg, dl, l, msk, tsk, krm, st), and write tests against the existing recipes before turning it on. `src/js/cooking-times.js` also reads durations from the same text, so check the two do not interfere.

**S4. "I säsong nu".** A filter in the archive for recipes whose main ingredients are in season this month. Needs a month range per food key (a small table in `lib/`, covering the common vegetables and fruit) or season tags on recipes. Check first whether season tags already exist in `recipeTagLabels` in `src/js/recipes.js`.

**S5. RSS feed.** Every recipe has a `date`, and "Nyast först" already sorts by it. Add `src/pages/feed.njk` producing an Atom feed of the latest 20 recipes, and a `<link rel="alternate">` in `base.njk`.

**S6. "Lagad" log.** Let a visitor mark a recipe as cooked, with a date and an optional note ("mer vitlök nästa gång"), shown on the recipe and in the recipe book. Guests keep it in localStorage under a new `restfest-` key; signed-in visitors need a table and sync, following the existing pattern in `lib/recipe-book-sync.js` and the `recipe_book_operations` migration.

### Medium

**M1. A pantry with dates.** The site's name plays on best-before dates, yet the pantry has none. It is stored under `restfest-pantry` as `{items: string[], example: boolean}`, capped at 60 (`loadPantry()` in `src/js/app.js`, drawn by `renderPantry()` in `src/js/kitchen.js`). Start simple: a "måste gå åt först" flag per item, not a date picker. Let flagged items raise a recipe's rank in `matchRecipe()` and `bestWeekMatch()`, and say so on the card ("använder din grädde"). The stored format must stay readable by the old code path and vice versa, so store flags beside `items` (for example a parallel `urgent` list) and leave `items` as strings.

**M2. Sync the pantry and the week plan.** Both live only in localStorage (`restfest-pantry`, `restfest-week`), so a signed-in visitor has a different fridge on phone and computer, although the shopping list and recipe book follow them. Model it on the shopping list: an operations-based RPC (`sync_shopping_list` in the migrations), `lib/shopping-sync.js`, `src/js/shopping-account.js`, with separate guest and owner copies so signing out does not leak one person's data to the next. Do M1's format change first so the synced shape is settled.

**M3. A real week planner.** Today's plan (`renderWeek()` in `kitchen.js`) picks dinners that share shopping and stores only recipe ids. Extend it: assign each dinner to a weekday, lock the ones you like and re-roll the others, set servings per dinner so the shopping lines carry amounts, and chain leftovers ("söndagens kyckling blir måndagens sallad"). `lib/cakes.js` already has a `leftoverRecipes` idea to borrow from. An export to calendar as an `.ics` file is a cheap addition.

**M4. Adjust a generated recipe.** After "Hitta på ett recept", offer follow-ups: vegetarian, faster, without one ingredient, for more people. Send the stored recipe plus the instruction back through `supabase/functions/generate-recipe/`. Decide how it counts against `RECIPE_PER_VISITOR` (5 a day), and reuse the existing photo where the dish looks the same, since each new recipe otherwise costs an image generation.

**M5. A moderation tool.** `generated_recipes.hidden` and `promoted_as` are "set by hand" in the database, per the migration comments. Add `tools/moderate.mjs`, in the style of `tools/promote.mjs` and using `SUPABASE_SECRET_KEY` from `.env`: list recent generated recipes, open one, hide it, promote it. A command-line tool avoids building an admin login and an admin page.

**M6. Substitutions.** When a recipe misses one ingredient, show what could replace it. Needs a hand-written table keyed by food key (grädde → crème fraiche, mjölk and smör, and so on) in `lib/`. Use it in two places: on the recipe page next to a missing ingredient, and in `matchRecipe()`, where a substitutable ingredient should count as half-present. The pasta sorts' `bytMot` field and the recipes' "Har du ingen grädde?" tips show the tone.

### Big

**B1. Household accounts.** One shared pantry, shopping list and week plan for the people who share a fridge. Today sharing a list makes an independent snapshot (`shopping_copies`). A household needs a `households` table, membership, invitations by link, RLS policies rewritten from "owner" to "member", and live updates through Supabase Realtime so a checked item disappears on the other phone in the shop. This touches every synced table, so do M2 first and design the two together.

**B2. Receipt scanning.** Photograph a grocery receipt and get the pantry filled in, with today as the purchase date. The pipeline exists: `supabase/functions/detect-ingredients/` and `_shared/detection.ts` send photos to Claude with a grocery vocabulary, and the browser matches names against `foods.json`. A receipt needs its own prompt (abbreviated product names, prices and deposits to ignore) and should share the `DETECT_*` caps. Combined with M1 it gives the pantry dates without typing.

**B3. Reminders.** "Grädden går ut i morgon. Tre recept." Needs dates in the pantry (M1), the pantry on the server (M2), the service worker for everyone (T2), web push subscriptions stored per user and a scheduled function that sends them. Check current iOS requirements for web push before designing; at the time of writing it requires the site to be installed to the home screen. This is also the reliable route for T5's timers.

**B4. "Räddat" counter and nutrition.** Show what a visitor has saved from the bin, and nutrition per portion. `foods.json` holds only names, groups and aliases, so both need an outside data source matched to the 5,283 food keys, and amounts parsed into grams. That is a research task before it is a build task: find a source whose licence allows the use, and decide how to present uncertainty. If nutrition is added, it also goes into the structured data (T4).

**B5. Hands-free cook mode.** One step per screen in large type, advanced by a tap anywhere or by voice, with the step's timer and its ingredients shown alongside. `src/js/cooking.js` already tracks step state, timers and the wake lock, so this is mostly a new view over existing state. Speech recognition support varies by browser; treat voice as an extra on top of large tap targets.

## 5. Related: the Storify merge

`docs/project-merge-plan.md` (28 November 2026) describes building Storify's journaling app in this site's visual style, on Storify's SvelteKit codebase. It is a separate project and nothing above depends on it. One overlap: the plan needs this site's visual values as tokens and components, and T1's split of `kitchen.css` would make them easier to lift out.

## 6. Suggested order

1. **F3, F4, F7.** Sharing images, publish weight and CI. Cheap, and they pay back on every deploy.
2. **F1, F2, F8.** An hour of tidying.
3. **S1.** Örter, since the plan and prompt are done.
4. **T2 and T3.** Offline and print, the two things a recipe site is expected to do.
5. **M1 then M2.** Pantry flags and sync. This is the feature the name promises, and B1, B2 and B3 all build on it.
6. **T1** whenever a measurement shows it matters.

## 7. Questions for Johanna

- Which host is canonical, www or the apex? (F2)
- How long should shared lists and unsaved generated recipes be kept? (F5)
- Is rewriting Git history to shrink the repository acceptable? (F4)
- Should the site open as a standalone app from the home screen once it works offline? (T2)
- Where is the site hosted and how is it deployed today? Nothing in the repository says, and F2, F7 and T1 depend on it.
