"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
// Pages in a subfolder (recept/) set data-base="../" so paths resolve from the site root.
// Absolute, so paths stay right while the address bar shows a recipe page (see openRecipe).
const siteBase = new URL(
  document.documentElement.dataset.base ?? "./",
  location.href,
).href;
// Chrome looks the favicon up again when the address changes, so give it its absolute address too.
document
  .querySelectorAll('link[rel~="icon"]')
  .forEach((link) => link.setAttribute("href", link.href));
const assetUrl = (path) => siteBase + path;
// A recipe page's address, without .html like every page's (lib/clean-urls.js).
const recipeUrl = (id) => `${siteBase}recept/${id}`;
// The WebP copies of the recipe photos (tools/photos.mjs), at the same addresses as the `webp`
// filters in eleventy.config.js: keep the widths the same in all three. photoAttributes() gives an
// <img> its src, srcset and sizes; anything that isn't a PNG keeps its own address and no srcset.
const photoWidths = [600, 1200, 1600];
const isPhoto = (path) => /\.png$/.test(path ?? "");
const webpUrl = (path, width = 600) =>
  assetUrl(path.replace(/\.png$/, `-${width}.webp`));
const photoAttributes = (path, sizes) =>
  isPhoto(path)
    ? `src="${webpUrl(path)}" srcset="${photoWidths
        .map((width) => `${webpUrl(path, width)} ${width}w`)
        .join(", ")}" sizes="${sizes}"`
    : `src="${assetUrl(path)}"`;
// Archive cards: three columns from 900px, two from 421px, otherwise one (kitchen.css).
const cardPhotoSizes =
  "(min-width: 900px) 33vw, (min-width: 421px) 50vw, 100vw";
// Fitted SVG artwork is displayed in square UI slots, preserving its proportions.
const squareIconPath = (name) => assetUrl(`assets/icons/${name}.svg`);
const squareIcon = (name, size = 22) =>
  `<img src="${squareIconPath(name)}" alt="" width="${size}" height="${size}">`;
const recipePushpinColors = ["blue", "green", "orange", "pink", "purple", "red", "yellow"];
function randomizeRecipePushpin(article) {
  const icon = $("#ingredients-heading img", article);
  if (!icon) return;
  const color = recipePushpinColors[Math.floor(Math.random() * recipePushpinColors.length)];
  icon.src = squareIconPath(`pushpin-${color}`);
}
// Small UI icons from css/icons.css, which says how to add one. Arrows, chevrons and close buttons
// use the bold weight (fas), which matches the label font's strokes; far is the regular weight.
const faIcon = (name, weight = "fas") =>
  `<i class="${weight} fa-${name}" aria-hidden="true"></i>`;
// The save heart: an outline (regular) when not saved, filled (bold) when saved.
const heartIcon = (pressed) => faIcon("heart", pressed ? "fas" : "far");
const savedKey = "restfest-saved";
const archiveSearch = $("#recipe-search");
const archiveSort = archiveSearch && setupArchivePicker($("#archive-sort"), (value) => {
  archiveSortChosen = true;
  if (value === archiveSort.value) return;
  archiveSort.setValue(value);
  renderArchive();
});
const selectedTags = new Set();
const dietFilter = new Set();
let saved = readSavedRecipes() ?? new Set();
let foodFilter = "all";
let mealFilter = "all";
let difficultyFilter = "all";
let quickOnly = false;
let meatFreeOnly = false;
let budgetOnly = false;
let savedOnly =
  Boolean(archiveSearch) &&
  new URLSearchParams(location.search).get("vy") === "sparade";
let revealedSavedFilters = false;
let archiveSortChosen = false;
const archivePageSize = loadMorePageSize;
let archiveVisibleCount = archivePageSize;
let archiveViewKey = "";
let archiveItems = [];
let activeRecipe = null;
let toastTimer;

const pantryKey = "restfest-pantry";
let pantry = loadPantry();
const shoppingKey = "restfest-shopping-list";
const shoppingDialog = $("#shopping-dialog");
let shoppingItems = readShoppingItems() ?? new Map();
let shoppingEditor = null;
let shoppingRecipeTools = null;
let shoppingRecipeFilter = null;
let shoppingRecipeUndo = null;
let shoppingDepartmentTools = null;
let shoppingDepartmentClassifier = null;
let shoppingDepartmentRequest = null;
function loadShoppingDepartments() {
  if (!shoppingItems.size || shoppingDepartmentRequest) return;
  shoppingDepartmentRequest = import(assetUrl("js/shopping-departments.js"))
    .then(async (module) => {
      shoppingDepartmentTools = module;
      shoppingDepartmentClassifier =
        await module.loadShoppingDepartmentClassifier();
      renderShoppingList();
    })
    .catch(() => {}); // Keep the complete flat list usable if new offline assets are unavailable.
}
function shoppingSections(rows) {
  return shoppingDepartmentClassifier
    ? shoppingDepartmentTools.groupShoppingDepartments(
        rows,
        shoppingDepartmentClassifier,
      )
    : [{ id: "", label: "", items: rows }];
}
// Start with individual rows while the small shared parser loads. The saved source entries always
// remain usable, including if an old offline cache does not yet contain the new parser.
let groupShoppingItems = (items) =>
  items.map((item) => ({
    ...item,
    text: item.customText || item.text,
    items: [item],
  }));
import(assetUrl("js/shopping-groups.js"))
  .then((module) => {
    groupShoppingItems = module.groupShoppingItems;
    shoppingRecipeTools = module;
    updateShoppingButtons();
    renderShoppingList();
  })
  .catch(() => {});

function escapeHtml(value) {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
}

function searchKey(value) {
  return value
    .toLocaleLowerCase("sv-SE")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ø", "o");
}

function cleanIngredient(value) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ");
}

function normalizeIngredient(value) {
  return cleanIngredient(value).toLocaleLowerCase("sv-SE");
}

const ingredientKeys = new Map(
  Object.entries(foods).flatMap(([key, food]) =>
    [food.name, ...food.aliases].map((name) => [
      normalizeIngredient(name),
      key,
    ]),
  ),
);

// The same names without å, ä, ö and accents, so "agg" finds Ägg. Names that become ambiguous are left out.
// Also for the groceries that aren't food (src/js/food-icons.js).
function foldedKeys(keys) {
  const folded = new Map();
  for (const [name, key] of keys) {
    const word = searchKey(name);
    const existing = folded.get(word);
    folded.set(word, existing === undefined || existing === key ? key : null);
  }
  return folded;
}
const foldedIngredientKeys = foldedKeys(ingredientKeys);

// Assumed to be at home, like salt and pepper.
const stapleIngredientKeys = new Set(["olja", "kryddor"]);
// Too broad to compare ("Färska örter" covers every herb), so they never count for or against a match.
const genericIngredientKeys = new Set(["kryddor", "orter"]);
const basicIngredientWords = new Set([
  "salt",
  "flingsalt",
  "havssalt",
  "peppar",
  "svartpeppar",
  "vitpeppar",
  "vatten",
]);
const dinnerMeals = ["main", "soup", "salad", "sandwich"];
const inflectionEndings = [
  "erna",
  "arna",
  "orna",
  "na",
  "er",
  "ar",
  "or",
  "en",
  "et",
  "n",
  "r",
];

function lookupIngredient(normalized) {
  return (
    ingredientKeys.get(normalized) ??
    foldedIngredientKeys.get(searchKey(normalized)) ??
    null
  );
}

// Also understands plural and definite forms, e.g. "gurkor", "lökarna", "kycklingen". `lookup` is the
// list to look in: the foods, or the groceries that aren't food (src/js/food-icons.js).
function resolveIngredient(name, lookup = lookupIngredient) {
  const normalized = normalizeIngredient(name);
  const direct = lookup(normalized);
  if (direct) return direct;
  for (const ending of inflectionEndings) {
    const stem = normalized.slice(0, -ending.length);
    if (!normalized.endsWith(ending) || stem.length < 3) continue;
    for (const candidate of [stem, stem + "a", stem + "e"]) {
      const key = lookup(candidate);
      if (key) return key;
    }
  }
  for (const ending of ["er", "ar", "or", "r", "n"]) {
    const key = lookup(normalized + ending);
    if (key) return key;
  }
  return null;
}

function keyForIngredient(name) {
  return resolveIngredient(name) ?? "custom:" + normalizeIngredient(name);
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(
        above + 1,
        row[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return row[b.length];
}

// Close matches for a name we don't recognise: compounds ("färsk kyckling", "vetemjöl") and typos ("brocoli").
function suggestIngredients(name, limit = 3) {
  const query = searchKey(cleanIngredient(name));
  if (query.length < 3) return [];
  const best = new Map();
  for (const [alias, key] of ingredientKeys) {
    if (genericIngredientKeys.has(key)) continue;
    const folded = searchKey(alias);
    let score = 0;
    if (
      folded.length >= 4 &&
      (query.endsWith(folded) || folded.endsWith(query))
    )
      score = 3;
    else if (
      Math.abs(folded.length - query.length) <= 2 &&
      editDistance(folded, query) <= (query.length >= 7 ? 2 : 1)
    )
      score = 2.5;
    else if (
      folded.length >= 4 &&
      (query.startsWith(folded) || folded.startsWith(query))
    )
      score = 2;
    if (score > (best.get(key) ?? 0)) best.set(key, score);
  }
  return [...best]
    .sort(
      (a, b) =>
        b[1] - a[1] || foods[a[0]].name.length - foods[b[0]].name.length,
    )
    .slice(0, limit)
    .map(([key]) => key);
}

function sameIngredient(a, b) {
  const key = keyForIngredient(a);
  return (
    key === keyForIngredient(b) &&
    (!genericIngredientKeys.has(key) ||
      normalizeIngredient(a) === normalizeIngredient(b))
  );
}

function loadPantry() {
  try {
    const stored = JSON.parse(localStorage.getItem(pantryKey));
    if (Array.isArray(stored?.items)) {
      return {
        items: stored.items
          .filter((item) => typeof item === "string" && item.trim())
          .slice(0, 60),
        example: stored.example === true,
      };
    }
  } catch {}
  return { items: [], example: false };
}

// Compares the pantry with a recipe. The main ingredients (pantryKeys) decide most of the score;
// the rest of the ingredient list breaks ties between recipes that are equally close.
function matchRecipe(recipe, available) {
  const atHome = (key) => available.has(key) || stapleIngredientKeys.has(key);
  const mainKeys = recipe.pantryKeys.filter(
    (key) => !genericIngredientKeys.has(key),
  );
  const otherKeys = recipe.foodKeys.filter(
    (key) =>
      !recipe.pantryKeys.includes(key) && !genericIngredientKeys.has(key),
  );
  const have = mainKeys.filter(atHome);
  const missing = mainKeys.filter((key) => !atHome(key));
  const otherHave = otherKeys.filter(atHome);
  const otherMissing = otherKeys.filter((key) => !atHome(key));
  const coverage = have.length / (mainKeys.length || 1);
  const score = otherKeys.length
    ? coverage * 0.75 + (otherHave.length / otherKeys.length) * 0.25
    : coverage;
  // Only the user's own items count here, so assumed staples alone never produce a suggestion.
  const ownMatches = mainKeys.filter((key) => available.has(key)).length;
  return {
    recipe,
    have,
    missing,
    otherHave,
    otherMissing,
    mainCount: mainKeys.length,
    coverage,
    score,
    ownMatches,
  };
}

function readSavedRecipes() {
  try {
    const ids = JSON.parse(localStorage.getItem(savedKey) || "[]");
    return new Set(
      ids.filter((id) => recipes.some((recipe) => recipe.id === id)),
    );
  } catch {
    return null;
  }
}

function readShoppingItems() {
  try {
    const items = JSON.parse(localStorage.getItem(shoppingKey) || "[]");
    if (!Array.isArray(items)) return null;
    return new Map(
      items
        .filter(
          (item) =>
            typeof item?.id === "string" &&
            typeof item.text === "string" &&
            typeof item.recipe === "string" &&
            typeof item.checked === "boolean",
        )
        .map((item) => [
          item.id,
          {
            ...item,
            customText:
              typeof item.customText === "string" ? item.customText : "",
            note: typeof item.note === "string" ? item.note : "",
            source: typeof item.source === "string" ? item.source : "",
          },
        ]),
    );
  } catch {
    return null;
  }
}

function saveShoppingItems(changes) {
  const items = window.restfestShopping?.change(changes);
  if (items) shoppingItems = new Map(items.map((item) => [item.id, item]));
  try {
    localStorage.setItem(
      shoppingKey,
      JSON.stringify([...shoppingItems.values()]),
    );
  } catch {}
  updateShoppingButtons();
  document.dispatchEvent(new Event("restfest:shopping"));
}

// A fetched account list (plus pending local changes), never another user action to send back.
function setShoppingItems(items) {
  if (JSON.stringify([...shoppingItems.values()]) === JSON.stringify(items))
    return;
  shoppingItems = new Map(items.map((item) => [item.id, item]));
  try {
    localStorage.setItem(shoppingKey, JSON.stringify(items));
  } catch {}
  updateShoppingButtons();
  renderShoppingList();
  document.dispatchEvent(new Event("restfest:shopping"));
}

// Adds lines that are not already on the list. `id` is stable, so a week plan and a
// second click do not duplicate the same råvara. Returns how many were new.
function addShoppingLines(lines) {
  // Signed in with a shared list open that they can only read, the visitor's own list opens first,
  // so what is already on that other list doesn't count (js/shopping-account.js).
  window.restfestShopping?.writable?.();
  shoppingItems = readShoppingItems() ?? shoppingItems;
  let added = 0;
  const changes = [];
  for (const line of lines) {
    if (shoppingItems.has(line.id)) continue;
    shoppingItems.set(line.id, {
      id: line.id,
      text: line.text,
      recipe: line.recipe,
      source: line.source || "",
      checked: false,
    });
    changes.push({
      kind: "add",
      id: line.id,
      item: shoppingItems.get(line.id),
    });
    added += 1;
  }
  saveShoppingItems(changes);
  renderShoppingList();
  return added;
}

// The list additions went to, for a message: "inköpslistan", or by its name when a signed-in visitor
// has more than one list to choose between (js/shopping-account.js).
function shoppingListLabel() {
  const lists = window.restfestShopping?.lists?.();
  if (!lists || !(lists.extra?.length || lists.shared?.length)) return "inköpslistan";
  const open = lists.open;
  if (!open) return lists.own?.title ? `listan ${lists.own.title}` : "din lista";
  if (open.title) return `listan ${open.title}`;
  return open.owner ? `${open.owner}s lista` : "den delade listan";
}

function updateShoppingButtons() {
  const count = shoppingRows().filter((item) => !item.checked).length;
  $("#shopping-count").textContent = count;
  $("#shopping-nav").setAttribute(
    "aria-label",
    `Visa inköpslistan (${count} kvar att köpa)`,
  );
  const inside = document.documentElement.classList.contains("signed-in");
  document
    .querySelectorAll("#shopping-nav, .cook-open-shopping")
    .forEach((button) => {
      if (inside) button.removeAttribute("aria-haspopup");
      else button.setAttribute("aria-haspopup", "dialog");
    });
  document.querySelectorAll(".cook-shopping-count").forEach((element) => {
    element.textContent = count;
  });

  document.querySelectorAll("[data-shopping-ingredient]").forEach((button) => {
    const added =
      shoppingItems.get(button.dataset.shoppingIngredient)?.text ===
      button.dataset.shoppingText;
    button.setAttribute("aria-pressed", String(added));
    button.title = added
      ? "Ta bort från inköpslistan"
      : "Lägg till i inköpslistan";
    // A grey plus to add it; a basket once it's on the list.
    $("i", button).className = `fas fa-${added ? "basket-shopping" : "plus"}`;
  });
  document.querySelectorAll(".recipe-view").forEach(updateMissingButton);
}

function shoppingRows(items = [...shoppingItems.values()]) {
  return groupShoppingItems(items);
}

function shoppingRowIds(row) {
  return JSON.parse(row.dataset.shoppingMembers);
}

function findShoppingRow(list, id) {
  return [...list.querySelectorAll("[data-shopping-item]")].find(
    (row) =>
      row.dataset.shoppingItem === id ||
      (row.dataset.shoppingMembers && shoppingRowIds(row).includes(id)),
  );
}

function shoppingListFocus(root) {
  return (
    root.querySelector(
      '[data-shopping-items="pending"] input[type="checkbox"]',
    ) ??
    root.querySelector("[data-shopping-bought]:not([hidden]) > summary") ??
    root.querySelector('[data-shopping-add] [name="text"]')
  );
}

function shoppingSources() {
  const owner = shoppingOwner();
  if (shoppingRecipeUndo?.owner !== owner) shoppingRecipeUndo = null;
  if (shoppingRecipeFilter?.owner !== owner) shoppingRecipeFilter = null;
  const sources =
    shoppingRecipeTools?.shoppingRecipeSources(
      [...shoppingItems.values()],
      recipes,
      window.restfestAccount?.bookSnapshot?.()?.generated ?? [],
    ) ?? [];
  if (shoppingRecipeFilter) {
    const source =
      sources.find((source) => source.key === shoppingRecipeFilter.key) ??
      sources.find((source) =>
        source.items.some((item) => shoppingRecipeFilter.ids.includes(item.id)),
      );
    if (source) shoppingRecipeFilter.key = source.key;
    else shoppingRecipeFilter = null;
  }
  return sources;
}

function renderShoppingSources(sources = shoppingSources()) {
  const readOnly = shoppingReadOnly();
  document.querySelectorAll("[data-shopping-list]").forEach((root) => {
    const tools = $("[data-shopping-recipe-tools]", root);
    if (!tools) return;
    const focused = tools.contains(document.activeElement)
      ? document.activeElement
      : null;
    const focusedSource = focused?.closest("[data-shopping-source]")?.dataset
      .shoppingSource;
    const action = focused?.matches("[data-shopping-source-filter]")
      ? "[data-shopping-source-filter]"
      : focused?.matches("[data-shopping-source-remove]")
        ? "[data-shopping-source-remove]"
        : "a";
    tools.dataset.shoppingOwner = shoppingOwner() ?? "";
    $("[data-shopping-recipes]", tools).hidden = !sources.length;
    $("[data-shopping-recipe-count]", tools).textContent = sources.length;
    const list = $("[data-shopping-recipe-items]", tools);
    const html = sources
      .map(
        (
          source,
        ) => `<li data-shopping-source="${escapeHtml(source.key)}" data-shopping-members="${escapeHtml(JSON.stringify(source.items.map((item) => item.id)))}">
      <div class="shopping-recipe-caption">
        <strong>${source.path ? `<a href="${escapeHtml(assetUrl(source.path))}">${escapeHtml(source.title)}</a>` : escapeHtml(source.title)}</strong>
        <p class="meta">${source.remaining} kvar att köpa · ${source.items.length} totalt</p>
        ${source.kind === "legacy-week" ? '<p class="meta">Delade poster från en äldre veckoplan. De hör fortfarande ihop.</p>' : ""}
      </div>
      <div class="shopping-recipe-actions"><button class="text-button" type="button" data-shopping-source-filter aria-pressed="${shoppingRecipeFilter?.key === source.key}" ${shoppingEditor ? "disabled" : ""}>${shoppingRecipeFilter?.key === source.key ? "Visar varor" : "Visa varor"}</button>
      ${readOnly ? "" : `<button class="shopping-remove" type="button" data-shopping-source-remove aria-label="Ta bort ${escapeHtml(source.title)} från inköpslistan" title="Ta bort receptets varor" ${shoppingEditor ? "disabled" : ""}>${faIcon("xmark")}</button>`}</div>
    </li>`,
      )
      .join("");
    if (list.shoppingMarkup !== html) {
      list.innerHTML = html;
      list.shoppingMarkup = html;
    }
    const notice = $("[data-shopping-recipe-notice]", tools);
    notice.hidden = !shoppingRecipeUndo || readOnly;
    const noticeHtml = shoppingRecipeUndo
      ? `${escapeHtml(shoppingRecipeUndo.title)} togs bort från inköpslistan. <button class="text-button" type="button" data-shopping-source-undo ${shoppingEditor ? "disabled" : ""}>Ångra</button>`
      : "";
    if (notice.shoppingMarkup !== noticeHtml) {
      notice.innerHTML = noticeHtml;
      notice.shoppingMarkup = noticeHtml;
    }
    const selected = sources.find(
      (source) => source.key === shoppingRecipeFilter?.key,
    );
    $("[data-shopping-recipe-filter]", tools).hidden = !selected;
    $("[data-shopping-filter-label]", tools).textContent = selected
      ? `Visar varor från ${selected.title}`
      : "";
    $("[data-shopping-filter-hint]", tools).textContent =
      selected?.kind === "legacy-week"
        ? "Visar de delade posterna från den äldre veckoplanen."
        : "Mängderna nedan gäller bara det här receptet.";
    $("[data-shopping-source-clear]", tools).disabled = Boolean(shoppingEditor);
    if (focusedSource && !focused.isConnected) {
      (
        [...list.children]
          .find((row) => row.dataset.shoppingSource === focusedSource)
          ?.querySelector(action) ??
        notice.querySelector("button") ??
        root.querySelector('[data-shopping-add] [name="text"]')
      )?.focus({ preventScroll: true });
    }
  });
}

function renderShoppingList() {
  loadShoppingDepartments();
  const focused = document.activeElement;
  const focusedList = focused?.closest("[data-shopping-items]");
  const focusedId = focused?.closest("[data-shopping-item]")?.dataset
    .shoppingItem;
  const focusedEntry = focused?.closest("[data-shopping-edit-entry]")?.dataset
    .shoppingEditEntry;
  const focusSelector = focused?.name
    ? `[name="${focused.name}"]`
    : focused?.matches(".shopping-edit")
      ? ".shopping-edit"
      : focused?.matches(".shopping-remove")
        ? ".shopping-remove"
        : focused?.matches("[data-shopping-cancel]")
          ? "[data-shopping-cancel]"
          : focused?.matches("[data-shopping-delete-entry]")
            ? "[data-shopping-delete-entry]"
            : focused?.matches("summary")
              ? "summary"
              : focused?.matches('button[type="submit"]')
                ? 'button[type="submit"]'
                : 'input[type="checkbox"]';
  const selection = focused?.matches('input[type="text"]')
    ? [focused.selectionStart, focused.selectionEnd]
    : null;
  if (shoppingEditor && shoppingEditor.owner !== shoppingOwner())
    shoppingEditor = null;
  const readOnly = shoppingReadOnly();
  if (readOnly) shoppingEditor = null;
  if (shoppingEditor && !shoppingItems.has(shoppingEditor.id)) {
    shoppingEditor = null;
    showToast("Varan har tagits bort från listan.");
  }
  const sources = shoppingSources();
  const recipeByItem = new Map(
    sources.flatMap((source) => source.items.map((item) => [item.id, source])),
  );
  const visibleItems = shoppingRecipeFilter
    ? sources.find((source) => source.key === shoppingRecipeFilter.key).items
    : [...shoppingItems.values()];
  const hasPendingItems = [...shoppingItems.values()].some((item) => !item.checked);
  document.querySelectorAll("[data-shopping-list]").forEach((root) => {
    const shareTools = $("[data-shopping-actions]", root);
    if (shareTools) shareTools.hidden = !hasPendingItems;
    const share = $("[data-shopping-share]", root);
    if (share)
      share.disabled = Boolean(shoppingEditor) || !hasPendingItems;
    $("[data-shopping-empty]", root).hidden = shoppingItems.size > 0;
    $("[data-shopping-empty]", root).textContent = readOnly
      ? "Listan är tom."
      : "Listan är tom. Lägg till en vara här eller från ett recept.";
    const addForm = $("[data-shopping-add]", root);
    if (addForm) addForm.hidden = readOnly;
    $("[data-shopping-pending]", root).hidden = !shoppingItems.size;
    const bought = $("[data-shopping-bought]", root);
    if (root.dataset.shoppingItemsOwner !== (shoppingOwner() ?? "")) {
      bought.open = false;
      root.dataset.shoppingItemsOwner = shoppingOwner() ?? "";
    }
    let rows = shoppingRows(visibleItems);
    if (shoppingEditor && root.contains(shoppingEditor.list)) {
      // Keep an open editor's original entries together while a different device changes the list.
      // Its section stays fixed during the draft, even if a remote purchase changes its state.
      const ids = new Set(shoppingEditor.entries.map((entry) => entry.id));
      rows = shoppingRows(visibleItems.filter((item) => !ids.has(item.id)));
    }
    root.querySelectorAll("[data-shopping-items]").forEach((items) => {
      const isBought = items.dataset.shoppingItems === "bought";
      const sectionRows = rows.filter((item) => item.checked === isBought);
      if (shoppingEditor?.list === items) {
        sectionRows.push({
          id: shoppingEditor.id,
          text: shoppingEditor.originalText || "",
          department: shoppingEditor.department,
        });
      }
      $(
        `[data-shopping-section-count="${items.dataset.shoppingItems}"]`,
        root,
      ).textContent = sectionRows.length;
      if (isBought) {
        bought.hidden = !sectionRows.length;
        if (bought.hidden) bought.open = false;
      } else {
        $("[data-shopping-pending-empty]", root).hidden = Boolean(
          sectionRows.length,
        );
        $("[data-shopping-pending-empty]", root).textContent =
          shoppingRecipeFilter
            ? "Allt från receptet är köpt."
            : "Allt är köpt.";
      }
      const openDetails = new Set(
        [...items.querySelectorAll("details[open]")].map(
          (details) =>
            details.closest("[data-shopping-item]").dataset.shoppingItem,
        ),
      );
      const renderRow = (item) => {
        if (shoppingEditor?.id === item.id && shoppingEditor.list === items) {
          return `<li class="shopping-item is-editing" data-shopping-item="${escapeHtml(item.id)}">
            <form class="shopping-edit-form" data-shopping-edit>
              ${shoppingEditor.entries.length > 1 ? '<p class="meta shopping-edit-source">Ändra delposterna. Mängderna räknas ihop när du sparar.</p>' : ""}
              ${shoppingEditor.entries
                .filter((entry) => shoppingItems.has(entry.id))
                .map(
                  (entry) => `
              <fieldset class="shopping-edit-entry" data-shopping-edit-entry="${escapeHtml(entry.id)}">
                <legend class="meta">${escapeHtml(shoppingItems.get(entry.id).recipe || "Egen vara")}</legend>
                ${
                  entry.removed
                    ? `<p class="meta shopping-edit-source">${escapeHtml(entry.text)} tas bort när du sparar.</p><button class="text-button" type="button" data-shopping-delete-entry>Ångra</button>`
                    : `
                <label class="shopping-field"><span>Vara och mängd</span><input name="text" type="text" required maxlength="4000" value="${escapeHtml(entry.text)}" autocomplete="off"></label>
                <label class="shopping-field"><span>Anteckning <span class="shopping-optional">(valfritt)</span></span><input name="note" type="text" maxlength="500" value="${escapeHtml(entry.note)}" autocomplete="off"></label>
                ${shoppingEditor.entries.length > 1 ? '<button class="text-button shopping-delete-entry" type="button" data-shopping-delete-entry>Ta bort delpost</button>' : ""}`
                }
              </fieldset>`,
                )
                .join("")}
              <div class="shopping-edit-actions"><button class="button" type="submit">Spara</button><button class="text-button" type="button" data-shopping-cancel>Avbryt</button></div>
            </form>
          </li>`;
        }
        const text = item.text;
        const rowRecipes = new Set(
          item.items.map((part) => recipeByItem.get(part.id)).filter(Boolean),
        );
        // Older week plans stored several recipe names on one ingredient entry.
        const hasRecipeBreakdown =
          rowRecipes.size > 1 ||
          item.items.some(
            (part) =>
              recipeByItem.get(part.id)?.kind === "legacy-week" &&
              part.recipe?.includes(" · "),
          );
        const hasPartNotes = !item.note && item.items.some((part) => part.note);
        const breakdownLabel = hasRecipeBreakdown ? "Visa recept" : `Visa ${item.items.length} delposter`;
        return `
      <li class="shopping-item" data-shopping-item="${escapeHtml(item.id)}" data-shopping-members="${escapeHtml(JSON.stringify(item.items.map((source) => source.id)))}">
        <div>
          <label><input type="checkbox" ${item.checked ? "checked" : ""}${readOnly ? " disabled" : ""}><span>${escapeHtml(text)}</span></label>
          ${item.note ? `<p class="meta shopping-note">${escapeHtml(item.note)}</p>` : ""}
          ${
            item.items.length > 1 || hasRecipeBreakdown
              ? `<details class="shopping-breakdown" ${openDetails.has(item.id) ? "open" : ""}><summary>${breakdownLabel}${hasPartNotes ? " och anteckningar" : ""}${faIcon("chevron-down")}</summary>
            <ul>${item.items
              .map((part) => `<li>${escapeHtml(shoppingText(part))}${
                hasRecipeBreakdown ? `<span class="meta">${escapeHtml(part.recipe || recipeByItem.get(part.id)?.title || "Egen vara")}</span>` : ""
              }${
                hasPartNotes && part.note ? `<span class="meta shopping-note">${escapeHtml(part.note)}</span>` : ""
              }</li>`)
              .join("")}</ul></details>`
              : ""
          }
        </div>
        ${readOnly ? "" : `<div class="shopping-item-actions"><button type="button" class="shopping-edit" aria-label="Ändra ${escapeHtml(text)}" title="Ändra">${faIcon("pen-to-square")}</button>
        <button type="button" class="shopping-remove" aria-label="Ta bort ${escapeHtml(text)}">${faIcon("xmark")}</button></div>`}
      </li>`;
      };
      const sections = shoppingSections(sectionRows);
      if (shoppingEditor?.list === items) {
        const section = sections.find((section) =>
          section.items.some((item) => item.id === shoppingEditor.id),
        );
        const index =
          section?.items.findIndex((item) => item.id === shoppingEditor.id) ??
          -1;
        if (index >= 0) {
          const [draft] = section.items.splice(index, 1);
          section.items.splice(
            Math.min(shoppingEditor.position, section.items.length),
            0,
            draft,
          );
        }
      }
      items.innerHTML = sections
        .map((section) => {
          const html = section.items.map(renderRow).join("");
          return section.id
            ? `<li class="shopping-department" data-shopping-department="${section.id}"><h4 class="shopping-department-title"><img class="shopping-department-icon" src="${escapeHtml(section.icon)}" alt="" width="44" height="44">${escapeHtml(section.label)}</h4><ul class="ingredients shopping-department-items">${html}</ul></li>`
            : html;
        })
        .join("");
    });
  });
  if (focusedList && focusedId) {
    const root = focusedList.closest("[data-shopping-list]");
    const row = findShoppingRow(root, focusedId);
    const entry =
      focusedEntry &&
      [...(row?.querySelectorAll("[data-shopping-edit-entry]") ?? [])].find(
        (entry) => entry.dataset.shoppingEditEntry === focusedEntry,
      );
    const target =
      row
        ?.closest("[data-shopping-bought]:not([open])")
        ?.querySelector("summary") ??
      (entry || row)?.querySelector(focusSelector) ??
      row?.querySelector(".shopping-edit") ??
      shoppingListFocus(root);
    target?.focus({ preventScroll: true });
    if (selection && target?.matches('input[type="text"]'))
      target.setSelectionRange(...selection);
  }
  renderShoppingSources(sources);
}

function shoppingText(item) {
  return typeof item.customText === "string" && item.customText
    ? item.customText
    : item.text;
}

function shoppingOwner() {
  try {
    return localStorage.getItem("restfest-shopping-owner");
  } catch {
    return null;
  }
}

// A shared list the visitor can only read (js/shopping-account.js): shown without the controls that
// add, check, edit or remove, and every one of those handlers checks again.
function shoppingReadOnly() {
  return Boolean(window.restfestShopping?.readOnly?.());
}

function finishShoppingEdit(list) {
  const id =
    shoppingEditor?.entries.find((entry) => shoppingItems.has(entry.id))?.id ??
    shoppingEditor?.id;
  shoppingEditor = null;
  renderShoppingList();
  const root = list.closest("[data-shopping-list]");
  const row = findShoppingRow(root, id);
  (
    row
      ?.closest("[data-shopping-bought]:not([open])")
      ?.querySelector("summary") ??
    row?.querySelector(".shopping-edit") ??
    shoppingListFocus(root)
  )?.focus();
}

function openShoppingList() {
  if (document.documentElement.classList.contains("signed-in")) {
    location.href = assetUrl("inkopslista.html");
    return;
  }
  shoppingItems = readShoppingItems() ?? shoppingItems;
  updateShoppingButtons();
  renderShoppingList();
  shoppingDialog.showModal();
}

function saveButton(recipe) {
  const pressed = saved.has(recipe.id);
  const label = pressed ? "Ta bort" : "Spara";
  return `<button class="favorite" data-save="${recipe.id}" aria-label="${label} ${escapeHtml(recipe.title)}" aria-pressed="${pressed}">${heartIcon(pressed)}</button>`;
}

function foodList(keys, max = 3) {
  const names = keys
    .slice(0, max)
    .map((key) => foods[key].name.toLocaleLowerCase("sv-SE"));
  const rest = keys.length - names.length;
  return rest ? `${names.join(", ")} och ${rest} till` : names.join(", ");
}

function archiveMatchLine(match) {
  if (!match?.mainCount) return "";
  const missing = match.missing.length
    ? ` · Saknas: ${escapeHtml(foodList(match.missing))}`
    : "";
  return `<p class="archive-match">${match.have.length} av ${match.mainCount}${missing}</p>`;
}

function archiveCard(recipe, match) {
  const meal = mealTypes[recipe.meals[0]];
  const photo = recipe.cardImage;
  const chips = (recipe.tags ?? [])
    .slice(0, 3)
    .map((tag) => recipeTagLabels[tag] ?? tag);
  return `<article class="archive-card">
    <div class="archive-card-art${photo ? " has-photo" : ""}">
      <img ${photoAttributes(photo ?? recipe.image, cardPhotoSizes)} alt="" width="${photo ? 600 : 80}" height="${photo ? 338 : 80}" loading="lazy" decoding="async">
      <span class="archive-time">${escapeHtml(recipe.timeLabel)}</span>
      ${saveButton(recipe)}
    </div>
    <div class="archive-card-body">
      <p class="archive-meal-type">${squareIcon(meal.icon, 20)}${escapeHtml(mealName(recipe.meals[0]))}</p>
      <h3><a class="recipe-main-link" href="${recipeUrl(recipe.id)}" data-open="${recipe.id}">${escapeHtml(headingBreaks(recipe.title))}</a></h3>
      <p class="archive-description">${escapeHtml(recipe.description)}</p>
      ${archiveMatchLine(match)}
      <div class="ingredient-chips">${chips.map((name) => `<span>${escapeHtml(name)}</span>`).join("")}</div>
    </div>
  </article>`;
}

// The archive is for food. Saved spa, cleaning and pet recipes still show under Sparade.
const foodRecipes = recipes.filter(isFood);

// Shuffle once per visit so saving a recipe or clearing filters keeps the cards in place.
const archiveRandomOrder = new Map();
if (archiveSearch) {
  shuffledCopy(foodRecipes).forEach((recipe, index) => archiveRandomOrder.set(recipe.id, index));
}

function matchesSearch(recipe, words) {
  if (!words.length) return true;
  const tags = allTags(recipe);
  const searchable = searchKey(
    [
      recipe.title,
      ...recipe.meals.flatMap((meal) => [
        mealTypes[meal].label,
        mealName(meal),
      ]),
      ...tags,
      ...tags.map((tag) => recipeTagLabels[tag] ?? tag),
      recipe.search,
    ].join(" "),
  );
  return words.every((word) => searchable.includes(word));
}

// The archive's orders. Each compares two {recipe, match} items.
//   random   Standard: shuffled while there is no search, filter or chosen sort.
//   match    Bäst matchning: the same score as the home page, so recipes you can start from the fridge
//            come first. Ties keep recipe order.
//   newest / oldest   By publication date, then recipe number in the same direction.
//   title / title-descending   Swedish alphabetical order, with Å, Ä and Ö after Z.
const matchRank = (match) =>
  match.mainCount && match.ownMatches ? match.score : match.mainCount ? -1 : -2;
const recipeNumber = (recipe) => parseInt(recipe.id, 10);
const newestFirst = (a, b) =>
  (b.recipe.date ?? "").localeCompare(a.recipe.date ?? "") ||
  recipeNumber(b.recipe) - recipeNumber(a.recipe);
const titleAscending = (a, b) => a.recipe.title.localeCompare(b.recipe.title, "sv-SE");
const archiveOrders = {
  random: (a, b) =>
    archiveRandomOrder.get(a.recipe.id) - archiveRandomOrder.get(b.recipe.id),
  match: (a, b) =>
    matchRank(b.match) - matchRank(a.match) ||
    (matchRank(a.match) > 0 ? b.match.have.length - a.match.have.length : 0),
  title: titleAscending,
  "title-descending": (a, b) => titleAscending(b, a),
  newest: newestFirst,
  oldest: (a, b) => newestFirst(b, a),
};
// "Bäst matchning" is available with matching ingredients and is the automatic order for
// filtered results until the visitor chooses a sort.
function offerMatchSort(offer, filtered) {
  $("#archive-sort-match").hidden = !offer;
  if (offer && filtered && !archiveSortChosen) archiveSort.setValue("match");
  else if (archiveSort.value === "match" && (!offer || !archiveSortChosen)) {
    archiveSort.setValue("default");
  }
}

function renderArchivePage(append = false) {
  const grid = $("#recipe-grid");
  const start = append ? grid.children.length : 0;
  const cards = archiveItems
    .slice(start, archiveVisibleCount)
    .map(({ recipe, match }) => archiveCard(recipe, match))
    .join("");
  if (append) grid.insertAdjacentHTML("beforeend", cards);
  else grid.innerHTML = cards;

  const shown = Math.min(archiveVisibleCount, archiveItems.length);
  const hasMore = shown < archiveItems.length;
  $("#archive-more").hidden = !hasMore;
  $("#archive-preview").innerHTML = hasMore
    ? archiveItems
        .slice(shown, shown + 3)
        .map(({ recipe, match }) => archiveCard(recipe, match))
        .join("")
    : "";
  $("#archive-page-count").textContent = loadMoreCount(shown, archiveItems.length, "recept");
  const label = savedOnly
    ? `${archiveItems.length === 1 ? "sparat" : "sparade"} recept`
    : "recept";
  const summary = `Visar ${shown}${hasMore ? ` av ${archiveItems.length}` : ""} ${label}`;
  const results = $("#archive-results");
  if (results.textContent !== summary) results.textContent = summary;
}

function loadMoreArchiveRecipes(event) {
  const grid = $("#recipe-grid");
  const preview = $("#archive-preview");
  const firstNew = preview.firstElementChild;
  // Reuse the teaser cards and their loaded photos as the first cards of the next batch.
  grid.append(...preview.children);
  archiveVisibleCount += archivePageSize;
  renderArchivePage(true);

  focusFirstNew(firstNew, event);
}

function renderArchive() {
  if (!archiveSearch) return;
  const query = searchKey(archiveSearch.value.trim());
  const words = query ? query.split(/\s+/) : [];
  const advancedFilters =
    dietFilter.size +
    (foodFilter !== "all" ? 1 : 0) +
    selectedTags.size;
  const activeFilters =
    advancedFilters +
    (mealFilter !== "all" ? 1 : 0) +
    (difficultyFilter !== "all" ? 1 : 0) +
    (quickOnly ? 1 : 0) +
    (meatFreeOnly ? 1 : 0) +
    (budgetOnly ? 1 : 0) +
    (savedOnly ? 1 : 0);
  const requiredTags = [...dietFilter, ...selectedTags];
  if (meatFreeOnly) requiredTags.push("Vegetarian");
  if (budgetOnly) requiredTags.push("Budget");
  const pool = savedOnly && !meatFreeOnly && !budgetOnly ? recipes : foodRecipes;
  const visible = pool.filter((recipe) => {
    if (savedOnly && !saved.has(recipe.id)) return false;
    if (quickOnly && (recipe.time === null || recipe.time >= 20)) return false;
    if (difficultyFilter !== "all" && recipe.difficulty !== difficultyFilter)
      return false;
    if (mealFilter !== "all" && !recipe.meals.includes(mealFilter))
      return false;
    if (
      foodFilter !== "all" &&
      !recipe.foodKeys.some((key) => foods[key].group === foodFilter)
    )
      return false;
    return (
      requiredTags.every((tag) => hasTag(recipe, tag)) &&
      matchesSearch(recipe, words)
    );
  });

  // With something on the fridge list, every card says how well it matches, whatever the order.
  const pantryKeys = new Set(loadPantry().items.map(keyForIngredient));
  const pantryInUse = [...pantryKeys].some((key) => !key.startsWith("custom:"));
  const filtered = words.length > 0 || activeFilters > 0;
  offerMatchSort(pantryInUse, filtered);
  const items = visible.map((recipe) => ({
    recipe,
    match: pantryInUse ? matchRecipe(recipe, pantryKeys) : null,
  }));
  const defaultOrder = filtered ? archiveOrders.newest : archiveOrders.random;
  items.sort(archiveOrders[archiveSort.value] ?? defaultOrder);
  // A new search, filter or sort starts at the beginning. Saving a card keeps the current depth.
  const viewKey = JSON.stringify([
    query, mealFilter, foodFilter, [...dietFilter].sort(), [...selectedTags].sort(),
    difficultyFilter, quickOnly, meatFreeOnly, budgetOnly, savedOnly,
    archiveSort.value, [...pantryKeys].sort(),
  ]);
  if (viewKey !== archiveViewKey) archiveVisibleCount = archivePageSize;
  archiveViewKey = viewKey;
  archiveItems = items;
  renderArchivePage();
  const noSavedRecipes = savedOnly && saved.size === 0;
  $("#empty-saved").hidden = !noSavedRecipes;
  $("#empty-search").hidden = visible.length > 0 || noSavedRecipes;
  // Point to Mer än mat when a search only finds something there, e.g. "kaffeskrubb".
  const elsewhere =
    savedOnly || !words.length
      ? 0
      : recipes.filter(
          (recipe) => !isFood(recipe) && matchesSearch(recipe, words),
        ).length;
  const hint = $("#archive-elsewhere");
  hint.hidden = !elsewhere;
  hint.innerHTML = elsewhere
    ? `${elsewhere === 1 ? "1 träff" : `${elsewhere} träffar`} finns under <a href="mer-an-mat">Mer än mat</a>.`
    : "";
  $("#saved-filter").setAttribute("aria-pressed", String(savedOnly));
  $("#quick-filter").setAttribute("aria-pressed", String(quickOnly));
  $("#meat-free-filter").setAttribute("aria-pressed", String(meatFreeOnly));
  $("#budget-filter").setAttribute("aria-pressed", String(budgetOnly));
  const filterState = $("#advanced-filter-state");
  filterState.hidden = advancedFilters === 0;
  filterState.textContent = String(advancedFilters);
  const filterCount = $("#archive-filter-count");
  if (filterCount) {
    filterCount.hidden = activeFilters === 0;
    filterCount.textContent = String(activeFilters);
  }
  if (!revealedSavedFilters && savedOnly) {
    revealedSavedFilters = true;
    const panel = $("#archive-filter-panel");
    if (panel && window.matchMedia("(max-width: 699px)").matches)
      panel.open = true;
  }
  document.querySelectorAll("[data-food-filter]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.foodFilter === foodFilter),
    );
  });
  document.querySelectorAll("[data-diet-filter]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(dietFilter.has(button.dataset.dietFilter)),
    );
  });
  document.querySelectorAll("[data-difficulty-filter]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.difficultyFilter === difficultyFilter),
    );
  });
}

// mer-an-mat.html: fill each category from the recipe index before starting its pager.
function renderMorePage() {
  document.querySelectorAll("[data-more]").forEach((grid) => {
    grid.innerHTML = recipes
      .filter((recipe) => recipe.meals[0] === grid.dataset.more)
      .map((recipe) => archiveCard(recipe))
      .join("");
  });
}

// Update the hearts on cards already in the page, including the build-time recipe lists.
function updateCardHearts() {
  document.querySelectorAll(".favorite[data-save]").forEach((button) => {
    const recipe = recipes.find((item) => item.id === button.dataset.save);
    const pressed = saved.has(button.dataset.save);
    if (!recipe || button.getAttribute("aria-pressed") === String(pressed))
      return;
    button.setAttribute("aria-pressed", String(pressed));
    button.setAttribute(
      "aria-label",
      `${pressed ? "Ta bort" : "Spara"} ${recipe.title}`,
    );
    button.innerHTML = heartIcon(pressed);
  });
}

function refreshSavedViews() {
  $("#saved-count").textContent = saved.size;
  renderArchive();
  updateCardHearts();
  updateSaveButtons();
  document.dispatchEvent(new Event("restfest:saved"));
}

function showToast(message) {
  clearTimeout(toastTimer);
  const toast = $("#toast");
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2400);
}

function toggleSave(id) {
  saved = readSavedRecipes() ?? saved;
  const focused = document.activeElement;
  if (saved.has(id)) saved.delete(id);
  else saved.add(id);
  try {
    localStorage.setItem(savedKey, JSON.stringify([...saved]));
  } catch {}
  refreshSavedViews();
  // Re-rendered cards replace the button that had focus; move focus to its replacement.
  if (focused?.dataset?.save === id && !focused.isConnected) {
    ($(`[data-save="${id}"]`) ?? $("#saved-filter"))?.focus({
      preventScroll: true,
    });
  }
  showToast(
    saved.has(id)
      ? "Sparat bland dina favoriter ♡"
      : "Receptet har tagits bort från sparade",
  );
  // For a signed-in visitor, account.js stores the change in their account as well.
  document.dispatchEvent(
    new CustomEvent("restfest:save-change", {
      detail: { id, saved: saved.has(id) },
    }),
  );
}

function refreshSavedRecipes() {
  saved = readSavedRecipes() ?? saved;
  refreshSavedViews();
}

// Replaces the saved recipes with `ids`: the hearts in a signed-in visitor's account (account.js).
function setSavedRecipes(ids) {
  try {
    localStorage.setItem(savedKey, JSON.stringify(ids));
  } catch {}
  refreshSavedRecipes();
}

window.addEventListener("storage", (event) => {
  if (event.key === savedKey || event.key === null) refreshSavedRecipes();
  if (event.key === shoppingKey || event.key === null) {
    shoppingItems = readShoppingItems() ?? shoppingItems;
    updateShoppingButtons();
    renderShoppingList();
  }
  if (event.key === pantryKey || event.key === null) {
    document.querySelectorAll(".recipe-view").forEach(renderPantryStatus);
  }
});
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  refreshSavedRecipes();
  shoppingItems = readShoppingItems() ?? shoppingItems;
  updateShoppingButtons();
  renderShoppingList();
  document.querySelectorAll(".recipe-view").forEach(renderPantryStatus);
});

document.addEventListener("click", (event) => {
  const save = event.target.closest("[data-save]");
  if (save) {
    toggleSave(save.dataset.save);
    return;
  }
  // Recipe links are real links. With JavaScript they open in the dialog instead,
  // unless the visitor asks for a new tab or window.
  const link = event.target.closest("a[data-open]");
  if (
    !link ||
    !recipeDialog ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  openRecipe(link.dataset.open, { opener: link, url: link.href });
});

function setSavedView(enabled) {
  savedOnly = enabled;
  const url = new URL(location.href);
  if (enabled) url.searchParams.set("vy", "sparade");
  else url.searchParams.delete("vy");
  history.replaceState(null, "", url);
}

function foodFilterButton(key, group) {
  const artwork = group.icon ? squareIcon(group.icon) : "";
  return `<button type="button" class="food-filter" data-food-filter="${key}" aria-pressed="false">${artwork}${group.label}</button>`;
}

function setupMealPicker() {
  const picker = $("#meal-picker");
  const trigger = $("summary", picker);
  const list = $("#meal-filters");
  const representedMeals = new Set(
    foodRecipes.flatMap((recipe) => recipe.meals),
  );
  const meals = new Map([
    ["all", { label: "Alla kategorier", icon: "categories" }],
    ...Object.entries(mealTypes).filter(([key]) => representedMeals.has(key)),
  ]);
  list.innerHTML = [...meals]
    .map(
      ([key, meal]) => `
    <button type="button" tabindex="-1" data-meal-filter="${key}" aria-pressed="${key === mealFilter}">
      ${squareIcon(meal.icon, 24)}<span>${escapeHtml(meal.label)}</span>${squareIcon("check-mark", 16)}
    </button>`,
    )
    .join("");
  const options = [...list.children];
  let selectedOption = options[0];

  function setMealFilter(key) {
    const meal = meals.get(key);
    selectedOption.setAttribute("aria-pressed", "false");
    selectedOption = options.find(
      (option) => option.dataset.mealFilter === key,
    );
    selectedOption.setAttribute("aria-pressed", "true");
    $("img", trigger).src = squareIconPath(meal.icon);
    $("#archive-category-icon").src = squareIconPath(
      key === "all" ? "recipe-archive" : meal.icon,
    );
    $("#meal-filter-value").textContent = meal.label;
    mealFilter = key;
  }

  function closePicker() {
    picker.open = false;
    trigger.focus({ preventScroll: true });
  }

  picker.addEventListener("toggle", () => {
    if (picker.open) selectedOption.focus();
  });
  list.addEventListener("click", (event) => {
    const option = event.target.closest("[data-meal-filter]");
    if (!option) return;
    setMealFilter(option.dataset.mealFilter);
    closePicker();
    renderArchive();
  });
  picker.addEventListener("keydown", (event) => {
    const { key } = event;
    if (key === "Escape" && picker.open) {
      event.preventDefault();
      closePicker();
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (!picker.open) {
        picker.open = true;
        return;
      }
      const index = options.indexOf(event.target);
      const step = key === "ArrowDown" ? 1 : -1;
      (index < 0
        ? selectedOption
        : options[(index + step + options.length) % options.length]
      ).focus();
    } else if (picker.open && (key === "Home" || key === "End")) {
      event.preventDefault();
      options[key === "Home" ? 0 : options.length - 1].focus();
    }
  });
  picker.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !picker.contains(event.relatedTarget))
      picker.open = false;
  });
  document.addEventListener("click", (event) => {
    if (picker.open && !picker.contains(event.target)) picker.open = false;
  });

  return setMealFilter;
}

function setupTagPicker() {
  const input = $("#recipe-tag-search");
  const field = input.parentElement;
  const list = $("#recipe-tag-suggestions");
  const empty = $(".tag-picker-empty");
  // Diet has its own buttons, so it stays out of the tag suggestions.
  const dietKeys = dietTags.flatMap((tag) => [
    searchKey(tag),
    searchKey(recipeTagLabels[tag]),
  ]);
  const tags = [...new Set(foodRecipes.flatMap((recipe) => recipe.tags ?? []))]
    .filter((tag) => !dietTags.includes(tag))
    .map((tag) => {
      const label = recipeTagLabels[tag] ?? tag;
      return { tag, label, labelKey: searchKey(label), tagKey: searchKey(tag) };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "sv-SE"));
  let suggestions = [];
  let activeIndex = -1;

  function activateSuggestion(index) {
    list.children[activeIndex]?.setAttribute("aria-selected", "false");
    activeIndex = index;
    const option = list.children[index];
    if (!option) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  }

  function closeSuggestions() {
    activateSuggestion(-1);
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    empty.textContent = "";
  }

  function showSuggestions() {
    const query = searchKey(input.value.trim());
    suggestions = tags.filter(
      ({ tag, labelKey, tagKey }) =>
        !selectedTags.has(tag) &&
        (labelKey.includes(query) || tagKey.includes(query)),
    );
    if (query) {
      const startsWithQuery = ({ labelKey, tagKey }) =>
        labelKey.startsWith(query) || tagKey.startsWith(query);
      suggestions.sort(
        (a, b) => Number(startsWithQuery(b)) - Number(startsWithQuery(a)),
      );
    }
    activateSuggestion(-1);
    list.innerHTML = suggestions
      .map(
        ({ label }, index) =>
          `<li id="recipe-tag-option-${index}" role="option" aria-selected="false" data-index="${index}">${escapeHtml(label)}</li>`,
      )
      .join("");
    list.hidden = !suggestions.length;
    list.scrollTop = 0;
    input.setAttribute("aria-expanded", String(!list.hidden));
    if (suggestions.length) empty.textContent = "";
    else if (query && dietKeys.some((key) => key.startsWith(query)))
      empty.textContent = "Välj kostfilter med knapparna ovanför.";
    else
      empty.textContent = query
        ? "Inga matchande taggar."
        : "Alla taggar är valda.";
  }

  function renderPills() {
    field.querySelectorAll(".tag-picker-pill").forEach((pill) => pill.remove());
    for (const tag of selectedTags) {
      const label = escapeHtml(recipeTagLabels[tag] ?? tag);
      input.insertAdjacentHTML(
        "beforebegin",
        `<button type="button" class="tag-picker-pill" data-tag="${escapeHtml(tag)}" aria-label="Ta bort taggen ${label}">${label}${faIcon("xmark")}</button>`,
      );
    }
    input.placeholder = selectedTags.size
      ? "Lägg till en tagg"
      : "Sök taggar, t.ex. Italienskt";
  }

  function updateTags() {
    renderPills();
    input.focus({ preventScroll: true });
    closeSuggestions();
    renderArchive();
  }

  function chooseSuggestion(index) {
    selectedTags.add(suggestions[index].tag);
    input.value = "";
    updateTags();
  }

  input.addEventListener("input", showSuggestions);
  input.addEventListener("focus", showSuggestions);
  input.addEventListener("click", () => {
    if (list.hidden) showSuggestions();
  });
  input.addEventListener("blur", closeSuggestions);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      if (!list.hidden || empty.textContent) {
        event.preventDefault();
        closeSuggestions();
      }
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.hidden) showSuggestions();
      if (list.hidden) return;
      const index =
        event.key === "ArrowDown"
          ? Math.min(activeIndex + 1, suggestions.length - 1)
          : activeIndex < 0
            ? suggestions.length - 1
            : Math.max(activeIndex - 1, 0);
      activateSuggestion(index);
    } else if (
      event.key === "Enter" &&
      !list.hidden &&
      (activeIndex >= 0 || input.value.trim())
    ) {
      event.preventDefault();
      chooseSuggestion(Math.max(activeIndex, 0));
    } else if (event.key === "Backspace" && !input.value && selectedTags.size) {
      event.preventDefault();
      selectedTags.delete([...selectedTags].at(-1));
      updateTags();
    }
  });
  list.addEventListener("mousedown", (event) => {
    // Keep the caret in the input while choosing a suggestion.
    if (event.target.closest("[data-index]")) event.preventDefault();
  });
  list.addEventListener("click", (event) => {
    const option = event.target.closest("[data-index]");
    if (option) chooseSuggestion(Number(option.dataset.index));
  });
  field.addEventListener("click", (event) => {
    const pill = event.target.closest(".tag-picker-pill");
    if (pill) {
      selectedTags.delete(pill.dataset.tag);
      updateTags();
    } else if (event.target === field) {
      input.focus();
      if (list.hidden) showSuggestions();
    }
  });

  return function clearTags() {
    selectedTags.clear();
    input.value = "";
    renderPills();
    closeSuggestions();
  };
}

if (archiveSearch) {
  const setMealFilter = setupMealPicker();
  const available = new Set(
    foodRecipes.flatMap((recipe) =>
      recipe.foodKeys.map((key) => foods[key].group),
    ),
  );
  const groups = Object.entries(foodGroups).filter(([key]) =>
    available.has(key),
  );
  $("#food-filters").innerHTML =
    foodFilterButton("all", { label: "Alla råvaror", icon: "grocery-bag" }) +
    groups.map(([key, group]) => foodFilterButton(key, group)).join("");

  document.querySelectorAll("[data-food-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      const food = button.dataset.foodFilter;
      foodFilter = foodFilter === food ? "all" : food;
      renderArchive();
    });
  });
  $("#diet-filters").innerHTML = dietTags
    .map(
      (tag) =>
        `<button type="button" class="food-filter" data-diet-filter="${tag}" aria-pressed="false">${squareIcon(tagIcons[tag], 48)}<span>${recipeTagLabels[tag]}</span></button>`,
    )
    .join("");
  $("#diet-filters").addEventListener("click", (event) => {
    const tag = event.target.closest("[data-diet-filter]")?.dataset.dietFilter;
    if (!tag) return;
    if (!dietFilter.delete(tag)) dietFilter.add(tag);
    renderArchive();
  });
  const quickFilters = $(".archive-quick-filters");
  quickFilters.insertAdjacentHTML(
    "beforeend",
    Object.entries(difficultyLevels)
      .map(
        ([level, icon]) =>
          `<button type="button" class="food-filter" data-difficulty-filter="${level}" aria-pressed="false">${squareIcon(icon)}${level}</button>`,
      )
      .join(""),
  );
  quickFilters.addEventListener("click", (event) => {
    const level = event.target.closest("[data-difficulty-filter]")?.dataset
      .difficultyFilter;
    if (!level) return;
    difficultyFilter = difficultyFilter === level ? "all" : level;
    renderArchive();
  });
  const clearTags = setupTagPicker();
  $("#load-more-recipes").addEventListener("click", loadMoreArchiveRecipes);
  archiveSearch.addEventListener("input", renderArchive);
  $("#quick-filter").addEventListener("click", () => {
    quickOnly = !quickOnly;
    renderArchive();
  });
  $("#saved-filter").addEventListener("click", () => {
    setSavedView(!savedOnly);
    renderArchive();
  });
  $("#meat-free-filter").addEventListener("click", () => {
    meatFreeOnly = !meatFreeOnly;
    renderArchive();
  });
  $("#budget-filter").addEventListener("click", () => {
    budgetOnly = !budgetOnly;
    renderArchive();
  });
  function clearFilters() {
    archiveSearch.value = "";
    clearTags();
    dietFilter.clear();
    foodFilter = "all";
    difficultyFilter = "all";
    setMealFilter("all");
    quickOnly = false;
    meatFreeOnly = false;
    budgetOnly = false;
    renderArchive();
    archiveSearch.focus({ preventScroll: true });
  }
  $("#clear-recipe-filters").addEventListener("click", clearFilters);
  $("#show-all").addEventListener("click", () => {
    setSavedView(false);
    clearFilters();
  });
}

// Staples (salt, pepper, oil, spices) and ingredients we don't recognise get no label.
function ingredientStatus(key, basic, available) {
  if (
    basic ||
    !key ||
    genericIngredientKeys.has(key) ||
    stapleIngredientKeys.has(key)
  )
    return null;
  if (available.has(key))
    return { label: "Hemma", type: "have", icon: "check-mark" };
  return { label: "Saknas", type: "missing", icon: "shopping-basket" };
}

// Marks each ingredient as at home or missing, from the list on the home page.
function renderPantryStatus(article) {
  const box = $(".cook-pantry", article);
  const available = new Set(loadPantry().items.map(keyForIngredient));
  const have = new Set();
  const missing = new Set();
  article.querySelectorAll(".cook-ingredient").forEach((row) => {
    const element = $(".ingredient-status", row);
    const status =
      box && available.size
        ? ingredientStatus(row.dataset.key, "basic" in row.dataset, available)
        : null;
    if (status) (status.type === "have" ? have : missing).add(row.dataset.key);
    row.classList.toggle("is-missing", status?.type === "missing");
    element.hidden = !status;
    element.className = status
      ? `ingredient-status ${status.type}`
      : "ingredient-status";
    element.innerHTML = status
      ? `${squareIcon(status.icon, 16)}${status.label}`
      : "";
  });
  if (!box) return;
  box.hidden = !have.size && !missing.size;
  $(".cook-pantry-summary", article).textContent =
    `${have.size} hemma · ${missing.size ? `${missing.size} saknas` : "inget saknas"}`;
  updateMissingButton(article);
}

// Shopping buttons for missing ingredients that aren't on the shopping list yet.
function missingToBuy(article) {
  return [
    ...article.querySelectorAll(
      ".cook-ingredient.is-missing [data-shopping-ingredient]",
    ),
  ].filter((button) => button.getAttribute("aria-pressed") !== "true");
}

function updateMissingButton(article) {
  const button = $(".cook-add-missing", article);
  if (!button) return;
  const anyMissing = Boolean($(".cook-ingredient.is-missing", article));
  button.hidden = !anyMissing;
  button.dataset.action = missingToBuy(article).length ? "add" : "show";
  button.innerHTML =
    button.dataset.action === "add"
      ? `${squareIcon("plus-sign", 16)}Lägg saknade i inköpslistan`
      : `${squareIcon("check-mark", 16)}I inköpslistan · visa`;
}

function updateChecklistProgress(article) {
  const boxes = [
    ...article.querySelectorAll('.cook-ingredient input[type="checkbox"]'),
  ];
  const checked = boxes.filter((box) => box.checked).length;
  const progress = $(".cook-progress", article);
  progress.max = boxes.length;
  progress.value = checked;
  $(".cook-progress-text", article).textContent =
    `${checked} av ${boxes.length} avbockade`;
}

function updateSaveButtons() {
  document.querySelectorAll(".recipe-actions [data-save]").forEach((button) => {
    const id = button.dataset.save;
    const isSaved = saved.has(id);
    const noun = recipes
      .find((recipe) => recipe.id === id)
      ?.meals.includes("spa")
      ? "behandling"
      : "recept";
    button.setAttribute("aria-pressed", String(isSaved));
    button.innerHTML = `<span>${isSaved ? "Sparat" : `Spara ${noun}`}</span>${heartIcon(isSaved)}`;
  });
}

const amountFormat = new Intl.NumberFormat("sv-SE", {
  maximumFractionDigits: 3,
  useGrouping: false,
});
const amountFractions = [
  [1 / 8, "⅛"],
  [1 / 4, "¼"],
  [1 / 3, "⅓"],
  [3 / 8, "⅜"],
  [1 / 2, "½"],
  [5 / 8, "⅝"],
  [2 / 3, "⅔"],
  [3 / 4, "¾"],
  [7 / 8, "⅞"],
];

function formatAmount(value) {
  const whole = Math.floor(value);
  const fraction = amountFractions.find(
    ([part]) => Math.abs(value - whole - part) < 0.000001,
  );
  if (fraction) return `${whole || ""}${fraction[1]}`;
  return value > 0 && value < 0.001 ? "<0,001" : amountFormat.format(value);
}

function enhanceServings(article) {
  const input = $(".recipe-servings-input", article);
  if (!input) return;
  const base = Number(input.defaultValue);
  let current = base;
  const amounts = [...article.querySelectorAll("[data-base-amount]")].map(
    (element) => ({
      element,
      amount: Number(element.dataset.baseAmount),
      original: element.textContent,
    }),
  );
  const label = $("#recipe-servings-label", article).textContent.trim();
  const min = Number(input.min);
  const down = $('[data-servings-step="down"]', article);
  const up = $('[data-servings-step="up"]', article);
  $("[data-servings-fallback]", article).hidden = true;
  $(".recipe-servings-stepper", article).hidden = false;
  const unit = $("#recipe-servings-unit", article);
  if (unit) unit.hidden = false;
  // The − and + buttons step to the next whole number, and below 1 to a half. They set the field
  // and send it an input event, so they scale the amounts the same way typing does.
  const stepTo = (value) => {
    input.value = String(value);
    input.dispatchEvent(new Event("input"));
  };
  down.addEventListener("click", () => {
    if (current > min) stepTo(current <= 1 ? min : Math.ceil(current) - 1);
  });
  up.addEventListener("click", () =>
    stepTo(current < 1 ? 1 : Math.floor(current) + 1),
  );
  // aria-disabled rather than disabled, so the button keeps keyboard focus at the lowest value.
  down.setAttribute("aria-disabled", String(current <= min));
  input.addEventListener("input", () => {
    const value = input.valueAsNumber;
    if (!input.validity.valid || !Number.isFinite(value) || value === current)
      return;
    const factor = value / base;
    if (amounts.some(({ amount }) => !Number.isFinite(amount * factor))) return;
    current = value;
    down.setAttribute("aria-disabled", String(current <= min));
    for (const { element, amount, original } of amounts) {
      element.textContent =
        factor === 1 ? original : formatAmount(amount * factor);
    }
    $("[data-servings-note]", article).hidden = factor === 1;
    // A spice blend's unit after the number, in the plural above one: 1 flaska vin, 2 flaskor vin.
    if (unit)
      unit.textContent = current <= 1 ? unit.dataset.unitOne : unit.dataset.unitMany;
    article.querySelectorAll(".cook-ingredient").forEach((row) => {
      const text = $("[data-ingredient-name]", row).textContent;
      const button = $("[data-shopping-ingredient]", row);
      $('input[type="checkbox"]', row).setAttribute("aria-label", text);
      button.dataset.shoppingText = text;
      button.setAttribute("aria-label", `${text} på inköpslistan`);
    });
    updateShoppingButtons();
    // "Portioner: 3." or, for Mer än mat, "Räcker till: 2."
    $("[data-servings-status]", article).textContent =
      `${label}: ${amountFormat.format(value)}. Mängderna i ingredienslistan är uppdaterade.`;
  });
  // Clearing the field while typing is fine; leaving an invalid value restores the last valid one.
  input.addEventListener("blur", () => {
    input.value = String(current);
  });
}

function enhanceRecipeShare(article, title) {
  const button = $("[data-share-recipe]", article);
  if (!button) return;
  const url = button.dataset.shareRecipe || recipeUrl(article.dataset.recipe);
  const status = $("[data-recipe-share-status]", article);
  const link = $("[data-recipe-share-link]", article);
  button.hidden = false;
  button.addEventListener("click", async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      link.hidden = true;
      status.textContent = "Länken kopierad";
    } catch {
      link.value = url;
      link.hidden = false;
      status.textContent = "Kopiera den markerade länken.";
      link.focus();
      link.select();
    }
  });
}

// Wires up a recipe's interactive parts, on its own page or in the dialog.
function enhanceRecipe(article) {
  randomizeRecipePushpin(article);
  enhanceServings(article);
  // Step checks, timers and screen-on (cooking.js), before the ingredient progress below is drawn,
  // as it restores checked ingredients too. If it fails, the rest of the recipe still works.
  try {
    enhanceCooking(article);
  } catch (error) {
    console.error(error);
  }
  // Without the soft hyphens headingBreaks() (recipes.js) put in the heading.
  const title = $(".recipe-heading", article).textContent.replace(/\u00AD/g, "");
  enhanceRecipeShare(article, title);
  // "Spara bilden" on Scrollstopp recipes (tiktok-save.js). If it fails, the link still downloads.
  try {
    enhanceTiktokSave(article, assetUrl);
  } catch (error) {
    console.error(error);
  }
  const source =
    article.dataset.shoppingSource ||
    (article.dataset.recipe ? `archive:${article.dataset.recipe}` : "");
  const list = $(".cook-ingredient-columns", article);
  list.addEventListener("change", () => updateChecklistProgress(article));
  list.addEventListener("click", (event) => {
    const button = event.target.closest("[data-shopping-ingredient]");
    if (!button) return;
    const { shoppingIngredient: id, shoppingText: text } = button.dataset;
    shoppingItems = readShoppingItems() ?? shoppingItems;
    const remove = shoppingItems.get(id)?.text === text;
    if (remove) shoppingItems.delete(id);
    else
      shoppingItems.set(id, {
        id,
        text,
        recipe: title,
        source,
        checked: false,
      });
    saveShoppingItems([
      {
        kind: remove ? "remove" : "add",
        id,
        ...(remove ? {} : { item: shoppingItems.get(id) }),
      },
    ]);
  });
  $(".cook-open-shopping", article).addEventListener("click", openShoppingList);
  $(".cook-add-missing", article)?.addEventListener("click", (event) => {
    if (event.currentTarget.dataset.action !== "add") {
      openShoppingList();
      return;
    }
    const buttons = missingToBuy(article);
    const changes = [];
    shoppingItems = readShoppingItems() ?? shoppingItems;
    for (const {
      dataset: { shoppingIngredient: id, shoppingText: text },
    } of buttons) {
      shoppingItems.set(id, {
        id,
        text,
        recipe: title,
        source,
        checked: false,
      });
      changes.push({ kind: "add", id, item: shoppingItems.get(id) });
    }
    saveShoppingItems(changes);
    showToast(
      buttons.length === 1
        ? `1 råvara lades i ${shoppingListLabel()}`
        : `${buttons.length} råvaror lades i ${shoppingListLabel()}`,
    );
  });
  shoppingItems = readShoppingItems() ?? shoppingItems;
  updateShoppingButtons();
  renderPantryStatus(article);
  updateChecklistProgress(article);
  updateSaveButtons();
}

const recipeDialog = $("#recipe-dialog");
let recipeRequest = 0;
let closingFromHistory = false;

// Shows a recipe in the dialog. The content comes from the recipe's own page (recept/<id>.html),
// and the address bar shows that page while the dialog is open.
async function openRecipe(
  id,
  {
    opener = null,
    url = new URL(recipeUrl(id), location.href).href,
    push = true,
  } = {},
) {
  const request = ++recipeRequest;
  let article;
  let title;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const page = new DOMParser().parseFromString(
      await response.text(),
      "text/html",
    );
    article = page.querySelector(".recipe-view");
    if (!article) throw new Error("No recipe on the page");
    title = page.title;
    // The page lives in recept/, so its image paths are resolved against its own address.
    const resolve = (value) => new URL(value, response.url).href;
    article
      .querySelectorAll("img[src]")
      .forEach((image) =>
        image.setAttribute("src", resolve(image.getAttribute("src"))),
      );
    article.querySelectorAll("img[srcset]").forEach((image) =>
      image.setAttribute(
        "srcset",
        image
          .getAttribute("srcset")
          .split(",")
          .map((entry) => entry.trim().split(/\s+/))
          .map(([src, size]) => `${resolve(src)} ${size}`)
          .join(", "),
      ),
    );
  } catch {
    // Opened from disk (file://) or offline: go to the recipe page itself.
    if (request === recipeRequest) location.href = url;
    return;
  }
  if (request !== recipeRequest) return;

  $("#dialog-content").replaceChildren(document.importNode(article, true));
  if (recipeDialog.open) {
    activeRecipe.id = id;
  } else {
    activeRecipe = { id, opener, previousTitle: document.title };
    recipeDialog.showModal();
    document.body.style.overflow = "hidden";
  }
  enhanceRecipe($("#dialog-content .recipe-view"));
  recipeDialog.scrollTop = 0;
  // Start at the top, with the close button focused, also when switching recipes.
  $(".dialog-close", recipeDialog)?.focus({ preventScroll: true });
  document.title = title;
  if (push) history.pushState({ recipe: id }, "", url);
}

if (recipeDialog) {
  $(".dialog-close", recipeDialog)?.addEventListener("click", () =>
    recipeDialog.close(),
  );
  recipeDialog.addEventListener("close", () => {
    document.body.style.overflow = "";
    const { id, opener, previousTitle } = activeRecipe;
    document.title = previousTitle;
    const fallback =
      $(`[data-open="${id}"]`) ?? archiveSearch ?? $("#ingredient-input");
    const target = opener?.isConnected ? opener : fallback;
    // A card further down a long list than it has loaded is shown first (load-more.js).
    showPagedCard(target);
    target?.focus({ preventScroll: true });
    activeRecipe = null;
    // Closed with ×, Esc or a click outside: step back so the address is the list page again.
    if (!closingFromHistory && history.state?.recipe === id) history.back();
    closingFromHistory = false;
  });
  recipeDialog.addEventListener("click", (event) => {
    if (event.target !== recipeDialog) return;
    const bounds = recipeDialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      recipeDialog.close();
  });
  // Back closes the recipe; Forward opens it again.
  window.addEventListener("popstate", (event) => {
    const id = event.state?.recipe;
    if (!id && recipeDialog.open) {
      closingFromHistory = true;
      recipeDialog.close();
    } else if (id && id !== activeRecipe?.id) {
      openRecipe(id, { url: location.href, push: false });
    }
  });
}

// Signed in, the header is a regular link (including opening it in a new tab).
$("#shopping-nav").addEventListener("click", (event) => {
  if (document.documentElement.classList.contains("signed-in")) return;
  event.preventDefault();
  openShoppingList();
});
document.addEventListener("restfest:account", () => {
  updateShoppingButtons();
  if (
    document.documentElement.classList.contains("signed-in") &&
    shoppingDialog.open
  )
    shoppingDialog.close();
  if (
    (shoppingRecipeFilter && shoppingRecipeFilter.owner !== shoppingOwner()) ||
    (shoppingRecipeUndo && shoppingRecipeUndo.owner !== shoppingOwner())
  )
    renderShoppingList();
  else renderShoppingSources();
});
document.addEventListener("restfest:book", () => renderShoppingSources());
// A shared list opened, closed, lost, or its role changed (js/shopping-account.js).
document.addEventListener("restfest:shopping-lists", () => {
  updateShoppingButtons();
  renderShoppingList();
});
$(".dialog-close", shoppingDialog).addEventListener("click", () =>
  shoppingDialog.close(),
);
document.querySelectorAll("[data-shopping-recipe-tools]").forEach((tools) => {
  tools.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled || shoppingEditor || !shoppingRecipeTools)
      return;
    const root = tools.closest("[data-shopping-list]");
    if (
      shoppingReadOnly() &&
      button.matches("[data-shopping-source-remove], [data-shopping-source-undo]")
    ) {
      renderShoppingList();
      return;
    }
    if (tools.dataset.shoppingOwner !== (shoppingOwner() ?? "")) {
      renderShoppingList();
      return;
    }
    shoppingItems = readShoppingItems() ?? shoppingItems;
    if (button.matches("[data-shopping-source-clear]")) {
      shoppingRecipeFilter = null;
      renderShoppingList();
      shoppingListFocus(root)?.focus();
      return;
    }
    if (button.matches("[data-shopping-source-undo]")) {
      if (!shoppingRecipeUndo || shoppingRecipeUndo.owner !== shoppingOwner())
        return;
      const key = shoppingRecipeUndo.key;
      const changes = shoppingRecipeTools.restoreShoppingRecipe(
        [...shoppingItems.values()],
        shoppingRecipeUndo.removed,
      );
      for (const change of changes) shoppingItems.set(change.id, change.item);
      shoppingRecipeUndo = null;
      if (changes.length) saveShoppingItems(changes);
      renderShoppingList();
      (
        [...root.querySelectorAll("[data-shopping-source]")]
          .find((row) => row.dataset.shoppingSource === key)
          ?.querySelector("[data-shopping-source-filter]") ??
        root.querySelector('[data-shopping-add] [name="text"]')
      ).focus();
      showToast("Receptets varor finns i listan igen.");
      return;
    }
    const row = button.closest("[data-shopping-source]");
    if (!row) return;
    const ids = shoppingRowIds(row);
    const source =
      shoppingSources().find(
        (source) => source.key === row.dataset.shoppingSource,
      ) ??
      shoppingSources().find((source) =>
        source.items.some((item) => ids.includes(item.id)),
      );
    if (!source) {
      renderShoppingList();
      return;
    }
    if (button.matches("[data-shopping-source-filter]")) {
      shoppingRecipeFilter =
        shoppingRecipeFilter?.key === source.key
          ? null
          : { key: source.key, ids, owner: shoppingOwner() };
      renderShoppingList();
      (shoppingRecipeFilter
        ? root.querySelector("[data-shopping-filter-label]")
        : root.querySelector('[data-shopping-add] [name="text"]')
      ).focus();
    } else if (button.matches("[data-shopping-source-remove]")) {
      const { changes, removed } = shoppingRecipeTools.removeShoppingRecipe(
        [...shoppingItems.values()],
        ids,
      );
      if (!changes.length) {
        renderShoppingList();
        return;
      }
      shoppingRecipeUndo = {
        owner: shoppingOwner(),
        key: source.key,
        title: source.title,
        removed,
      };
      for (const change of changes) shoppingItems.delete(change.id);
      saveShoppingItems(changes);
      renderShoppingList();
      root.querySelector("[data-shopping-source-undo]")?.focus();
    }
  });
});
document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-shopping-share]");
  if (!button || button.disabled || shoppingEditor) return;
  const owner = shoppingOwner();
  button.disabled = true;
  try {
    const { openShoppingShare } = await import(
      assetUrl("js/shopping-share.js")
    );
    if (owner !== shoppingOwner() || shoppingEditor) return;
    // Share the complete pending list even while the editor is filtered to one recipe.
    shoppingItems = readShoppingItems() ?? shoppingItems;
    const lists = window.restfestShopping?.lists?.();
    openShoppingShare({
      items: [...shoppingItems.values()],
      base: siteBase,
      name: (lists?.open ? lists.open.title : lists?.own?.title)?.slice(0, 80),
    });
  } catch (error) {
    showToast(error.message || "Delningen kunde inte öppnas. Försök igen.");
  } finally {
    renderShoppingList();
  }
});
document.querySelectorAll("[data-shopping-items]").forEach((list) => {
  list.addEventListener("input", (event) => {
    if (
      shoppingEditor?.list !== list ||
      !event.target.closest("[data-shopping-edit]")
    )
      return;
    const id = event.target.closest("[data-shopping-edit-entry]")?.dataset
      .shoppingEditEntry;
    const entry = shoppingEditor.entries.find((entry) => entry.id === id);
    if (entry && ["text", "note"].includes(event.target.name))
      entry[event.target.name] = event.target.value;
  });
  list.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-shopping-edit]");
    if (!form || shoppingEditor?.list !== list) return;
    event.preventDefault();
    if (shoppingEditor.owner !== shoppingOwner() || shoppingReadOnly()) {
      shoppingEditor = null;
      renderShoppingList();
      return;
    }
    shoppingItems = readShoppingItems() ?? shoppingItems;
    if (!shoppingItems.has(shoppingEditor.id)) {
      renderShoppingList();
      return;
    }
    const changes = [];
    for (const node of form.querySelectorAll("[data-shopping-edit-entry]")) {
      const entry = shoppingEditor.entries.find(
        (entry) => entry.id === node.dataset.shoppingEditEntry,
      );
      const item = shoppingItems.get(entry.id);
      if (!item) continue; // A late save must not recreate a source another device removed.
      if (entry.removed) {
        changes.push({ kind: "remove", id: item.id });
        continue;
      }
      const input = node.querySelector('[name="text"]');
      const text = input.value.trim(),
        note = node.querySelector('[name="note"]').value.trim();
      if (!text) {
        input.setCustomValidity("Skriv en vara.");
        input.reportValidity();
        input.addEventListener("input", () => input.setCustomValidity(""), {
          once: true,
        });
        return;
      }
      // Patch only changed fields, preserving independently edited notes and purchases.
      const fields = {};
      if (text !== entry.initialText)
        fields.customText = text === item.text ? "" : text;
      if (note !== entry.initialNote) fields.note = note;
      if (Object.keys(fields).length)
        changes.push({ kind: "edit", id: item.id, fields });
    }
    for (const change of changes) {
      if (change.kind === "remove") shoppingItems.delete(change.id);
      else Object.assign(shoppingItems.get(change.id), change.fields);
    }
    if (changes.length) saveShoppingItems(changes);
    finishShoppingEdit(list);
    showToast("Varan är uppdaterad.");
  });
  list.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !event.target.closest("[data-shopping-edit]"))
      return;
    event.preventDefault();
    event.stopPropagation();
    finishShoppingEdit(list);
  });
  list.addEventListener("change", (event) => {
    const row = event.target.closest("[data-shopping-item]");
    if (!row || !event.target.matches('input[type="checkbox"]')) return;
    if (shoppingReadOnly()) {
      renderShoppingList();
      return;
    }
    const checked = event.target.checked;
    const index = [...list.querySelectorAll("[data-shopping-item]")].indexOf(
      row,
    );
    shoppingItems = readShoppingItems() ?? shoppingItems;
    const changes = shoppingRowIds(row)
      .filter((id) => shoppingItems.has(id))
      .map((id) => {
        shoppingItems.get(id).checked = checked;
        return { kind: "check", id, checked };
      });
    if (changes.length) saveShoppingItems(changes);
    renderShoppingList();
    const checkboxes = list.querySelectorAll('input[type="checkbox"]');
    (
      checkboxes[Math.min(index, checkboxes.length - 1)] ??
      shoppingListFocus(list.closest("[data-shopping-list]"))
    )?.focus({ preventScroll: true });
    if (changes.length)
      showToast(checked ? "Flyttad till Köpt." : "Flyttad till Att köpa.");
  });
  list.addEventListener("click", (event) => {
    if (
      shoppingReadOnly() &&
      event.target.closest(".shopping-edit, .shopping-remove, [data-shopping-delete-entry]")
    ) {
      renderShoppingList();
      return;
    }
    const deleteEntry = event.target.closest("[data-shopping-delete-entry]");
    if (deleteEntry && shoppingEditor?.list === list) {
      const id = deleteEntry.closest("[data-shopping-edit-entry]").dataset
        .shoppingEditEntry;
      const entry = shoppingEditor.entries.find((entry) => entry.id === id);
      entry.removed = !entry.removed;
      renderShoppingList();
      [...list.querySelectorAll("[data-shopping-edit-entry]")]
        .find((node) => node.dataset.shoppingEditEntry === id)
        ?.querySelector("[data-shopping-delete-entry]")
        ?.focus();
      return;
    }
    const edit = event.target.closest(".shopping-edit");
    if (edit) {
      shoppingItems = readShoppingItems() ?? shoppingItems;
      const row = edit.closest("[data-shopping-item]");
      const sources = shoppingRowIds(row)
        .map((id) => shoppingItems.get(id))
        .filter(Boolean);
      if (!sources.length) {
        renderShoppingList();
        return;
      }
      shoppingEditor = {
        id: sources[0].id,
        list,
        owner: shoppingOwner(),
        position: [...row.parentElement.children].indexOf(row),
        originalText: sources[0].customText || sources[0].text,
        department: row.closest("[data-shopping-department]")?.dataset
          .shoppingDepartment,
        entries: sources.map((item) => ({
          id: item.id,
          text: shoppingText(item),
          note: item.note || "",
          initialText: shoppingText(item),
          initialNote: item.note || "",
        })),
      };
      renderShoppingList();
      const input = list.querySelector('[data-shopping-edit] [name="text"]');
      input.focus();
      input.select();
      return;
    }
    if (event.target.closest("[data-shopping-cancel]")) {
      finishShoppingEdit(list);
      return;
    }
    const remove = event.target.closest(".shopping-remove");
    if (!remove) return;
    const row = remove.closest("[data-shopping-item]");
    const index = [...list.querySelectorAll("[data-shopping-item]")].indexOf(
      row,
    );
    shoppingItems = readShoppingItems() ?? shoppingItems;
    const changes = shoppingRowIds(row)
      .filter((id) => shoppingItems.has(id))
      .map((id) => {
        shoppingItems.delete(id);
        return { kind: "remove", id };
      });
    if (changes.length) saveShoppingItems(changes);
    renderShoppingList();
    const buttons = list.querySelectorAll(".shopping-remove");
    (
      buttons[Math.min(index, buttons.length - 1)] ??
      shoppingListFocus(list.closest("[data-shopping-list]"))
    ).focus();
  });
});

document.querySelectorAll("[data-shopping-add]").forEach((form) => {
  form.addEventListener("input", () =>
    form.elements.text.setCustomValidity(""),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (shoppingReadOnly()) {
      renderShoppingList();
      return;
    }
    const text = form.elements.text.value.trim();
    if (!text) {
      form.elements.text.setCustomValidity("Skriv en vara.");
      form.elements.text.reportValidity();
      return;
    }
    shoppingItems = readShoppingItems() ?? shoppingItems;
    const id = `manual:${crypto.randomUUID()}`;
    const item = {
      id,
      text,
      recipe: "",
      checked: false,
      note: form.elements.note.value.trim(),
    };
    shoppingRecipeFilter = null;
    shoppingItems.set(id, item);
    saveShoppingItems([{ kind: "add", id, item }]);
    renderShoppingList();
    form.reset();
    form.querySelector("details").open = false;
    form.elements.text.focus();
    showToast("Varan är tillagd i inköpslistan.");
  });
});

// The "Recept" menus in the header and footer and the footer's "Samlingar" (layouts/base.njk) are <details>, so they open and
// close on their own. Here they also close on Escape, on a click outside, when focus leaves them,
// and when the visitor comes back to the page with Back.
const navMenus = [...document.querySelectorAll(".nav-menu")];
for (const menu of navMenus) {
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    menu.querySelector("summary").focus({ preventScroll: true });
  });
  menu.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget))
      menu.open = false;
  });
}
document.addEventListener("click", (event) => {
  for (const menu of navMenus)
    if (menu.open && !menu.contains(event.target)) menu.open = false;
});
window.addEventListener("pageshow", () => {
  for (const menu of navMenus) menu.open = false;
});

// The sun/moon buttons in the header: beside the logo from 960px, at the end of the menu row below
// that (kitchen.css). applyTheme (layouts/base.njk) sets when css/dark.css applies; the buttons are
// pressed while it does. A choice that matches the device's setting is forgotten, so the site
// follows the device again until the visitor picks the other theme.
const themeToggles = document.querySelectorAll(".theme-toggle");
if (themeToggles.length && typeof applyTheme === "function") {
  const darkSheet = document.getElementById("dark-theme");
  const deviceDark = matchMedia("(prefers-color-scheme: dark)");
  const isDark = () => matchMedia(darkSheet.media).matches;
  const showTheme = () => {
    const dark = isDark();
    for (const toggle of themeToggles) {
      toggle.setAttribute("aria-pressed", String(dark));
      toggle.title = dark ? "Byt till ljust läge" : "Byt till mörkt läge";
    }
  };
  const switchTheme = () => {
    const dark = !isDark();
    const choice = dark === deviceDark.matches ? null : dark ? "dark" : "light";
    try {
      if (choice) localStorage.setItem("restfest-theme", choice);
      else localStorage.removeItem("restfest-theme");
    } catch {}
    applyTheme(choice);
    showTheme();
  };
  for (const toggle of themeToggles)
    toggle.addEventListener("click", switchTheme);
  deviceDark.addEventListener("change", showTheme);
  // A choice made in another tab.
  window.addEventListener("storage", (event) => {
    if (event.key !== "restfest-theme") return;
    applyTheme(event.newValue);
    showTheme();
  });
  showTheme();
  for (const toggle of themeToggles) toggle.hidden = false;
}

// On a recipe's own page (recept/<id>.html) the recipe is part of the page.
const pageRecipe = $("main .recipe-view");
if (pageRecipe) enhanceRecipe(pageRecipe);

// Long card grids show 12 at a time (load-more.js).
renderMorePage();
document.querySelectorAll("[data-load-more]").forEach((grid) => pagedGrid(grid).update());
refreshSavedViews();
updateShoppingButtons();
renderShoppingList();
