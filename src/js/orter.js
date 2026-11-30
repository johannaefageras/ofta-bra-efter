// orter.html (src/pages/orter.njk): the filter over the herb cards, and the dialog that shows one herb.
// Without this script the cards are plain links to the herbs' pages. It works like the one on
// pastasorter.html (pasta.js).
//
// The filter's choices live in the address, orter.html?passar=fisk&typ=mjuk, and the open herb in its
// hash, orter.html#dill, so both can be linked to; a link with a hash opens that herb when the page
// loads. The dialog shows the herb's own page (orter/<slug>.html): it fetches the page and takes its
// .ort-view, the way app.js shows a recipe. The arrows step through the cards the filter shows, also
// with ← and → on the keyboard. Esc, a click outside, × and the browser's Back close it. Recipe links
// and cards inside it open the recipe dialog on top (data-open, app.js).
(() => {
  const form = document.getElementById("ort-filter");
  const grid = document.getElementById("ort-grid");
  const dialog = document.getElementById("ort-dialog");
  if (!form || !grid || typeof dialog?.showModal !== "function") return;

  const cards = [...grid.querySelectorAll(".ort-card")];
  const bySlug = new Map(cards.map((card) => [card.dataset.slug, card]));
  const linkOf = (slug) => bySlug.get(slug).querySelector("a").href;
  const content = document.getElementById("ort-dialog-content");
  const pageLink = dialog.querySelector(".pasta-dialog-page");
  const steps = [...dialog.querySelectorAll("[data-step]")];
  const grounds = ["pink", "lavender", "butter"]; // the cards' grounds in turn, as in kitchen.css

  // ---------- The filter ----------

  // The controls: the search, the Smak, Typ and Hitta menus (like the archive's category menu in
  // app.js), and the dish buttons.
  const search = form.elements.q;
  const pickers = [...form.closest(".ort-list").querySelectorAll("details[data-picker]")].map(picker => {
    const name = picker.dataset.picker;
    return [name, setupArchivePicker(picker, value => choose({ [name]: value }))];
  });
  const dishButtons = [...form.querySelectorAll("[data-passar]")];
  const filterCount = form.querySelector(".archive-filter-count");
  const count = document.getElementById("ort-count");
  const reset = document.getElementById("ort-reset");
  const empty = document.getElementById("ort-empty");
  // The fields the cards are compared on: each is a data attribute on the cards (ort-card.njk).
  // `smak` and `passar` are lists separated by spaces: a choice matches any one.
  const fields = ["smak", "typ", "passar", "hitta"];
  const lists = ["smak", "passar"];
  const nothingChosen = { q: "", smak: "", typ: "", passar: "", hitta: "" };
  let chosen = { ...nothingChosen };

  form.hidden = false;
  document.getElementById("ort-hitta-field").hidden = false;

  // The values each field offers, to leave out one the filter doesn't have (an old link, a typo).
  const offered = {
    passar: (value) => dishButtons.some((button) => button.dataset.passar === value),
  };
  for (const [name, picker] of pickers) offered[name] = picker.hasValue;

  // Lower case without accents, so "grasl" finds Gräslök.
  const plain = (text) =>
    text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

  // The controls show what is chosen: the menus their option's icon and name, the dish its button
  // pressed, and the Filter button on phones how many filters are on.
  function showChoices() {
    if (search.value.trim() !== chosen.q) search.value = chosen.q;
    for (const [name, picker] of pickers) picker.setValue(chosen[name]);
    for (const button of dishButtons)
      button.setAttribute("aria-pressed", button.dataset.passar === chosen.passar);
    const on = fields.filter((name) => chosen[name]).length;
    filterCount.textContent = on;
    filterCount.hidden = !on;
  }

  function applyFilter() {
    const query = plain(chosen.q);
    let shown = 0;
    for (const card of cards) {
      const match =
        fields.every(
          (name) =>
            !chosen[name] ||
            (lists.includes(name)
              ? card.dataset[name].split(" ").includes(chosen[name])
              : card.dataset[name] === chosen[name]),
        ) &&
        (!query || plain(card.dataset.search).includes(query));
      card.hidden = !match;
      if (match) shown++;
    }
    const filtered = Object.values(chosen).some(Boolean);
    count.textContent = filtered
      ? `Visar ${shown} av ${cards.length} örter`
      : `${cards.length} örter`;
    reset.hidden = !filtered;
    empty.hidden = shown > 0;
    grid.hidden = shown === 0;
    // 12 at a time (load-more.js). New choices start again at 12; the same ones, e.g. when Back
    // runs the filter again, keep the cards already loaded.
    pagedGrid(grid).update(JSON.stringify(chosen), { filtered });

    // The choices go into the address in place of the old ones, so Back leaves the page as usual.
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(chosen))
      if (value) params.set(name, value);
    const address = params.toString() ? `?${params}` : "";
    if (address !== location.search)
      history.replaceState(history.state, "", location.pathname + address + location.hash);
  }

  function choose(changes) {
    chosen = { ...chosen, ...changes };
    showChoices();
    applyFilter();
  }

  function readFilter() {
    const params = new URLSearchParams(location.search);
    chosen = { ...nothingChosen, q: params.get("q") ?? "" };
    for (const name of fields) {
      const value = params.get(name) ?? "";
      if (value && offered[name](value)) chosen[name] = value;
    }
    showChoices();
  }

  form.addEventListener("submit", (event) => event.preventDefault());
  search.addEventListener("input", () => choose({ q: search.value.trim() }));
  // A dish button turns its dish on, and off again; one dish at a time.
  for (const button of dishButtons)
    button.addEventListener("click", () =>
      choose({ passar: chosen.passar === button.dataset.passar ? "" : button.dataset.passar }),
    );
  document.querySelectorAll("[data-ort-clear]").forEach((button) =>
    button.addEventListener("click", () => {
      choose(nothingChosen);
      search.focus({ preventScroll: true });
    }),
  );

  // ---------- The dialog ----------

  let open = null; // the slug of the herb the dialog shows
  let opener = null; // the card that opened it, to return focus to
  let previousTitle = document.title;
  let request = 0;
  let closingFromHistory = false;
  const pages = new Map(); // slug → {article, title}, each page fetched once

  // The herb's article, with its links and pictures resolved against its own page (orter/<slug>.html),
  // as it is shown here, one folder up. The recipe cards' srcset is resolved too.
  async function fetchHerb(slug) {
    if (pages.has(slug)) return pages.get(slug);
    const response = await fetch(linkOf(slug));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const article = page.querySelector(".ort-view");
    if (!article) throw new Error("No herb on the page");
    for (const attribute of ["href", "src"])
      article.querySelectorAll(`[${attribute}]`).forEach((element) =>
        element.setAttribute(
          attribute,
          new URL(element.getAttribute(attribute), response.url).href,
        ),
      );
    article.querySelectorAll("[srcset]").forEach((element) =>
      element.setAttribute(
        "srcset",
        element
          .getAttribute("srcset")
          .split(",")
          .map((entry) => {
            const [url, width] = entry.trim().split(/\s+/);
            return `${new URL(url, response.url).href} ${width ?? ""}`.trim();
          })
          .join(", "),
      ),
    );
    const herb = { article, title: page.title };
    pages.set(slug, herb);
    return herb;
  }

  const visibleCards = () => [...grid.children].filter((card) => !card.hidden);

  // Shows a herb. `push` adds a step to the history, so Back closes the dialog; stepping with the
  // arrows or following a "Byt mot" link replaces it, so Back still closes it in one go.
  async function show(slug, { push = false } = {}) {
    if (!bySlug.has(slug)) return;
    const current = ++request;
    let herb;
    try {
      herb = await fetchHerb(slug);
    } catch {
      // Opened from disk (file://) or offline: go to the herb's page itself.
      if (current === request) location.href = linkOf(slug);
      return;
    }
    if (current !== request) return;

    content.replaceChildren(document.importNode(herb.article, true));
    // The cover on its card's ground: the cards take pink, lavender and butter in turn (kitchen.css),
    // and the list may have been shuffled since the page was built.
    const place = [...grid.children].indexOf(bySlug.get(slug));
    content.querySelector(".ort-view-art").dataset.ground = grounds[place % grounds.length];
    pageLink.href = linkOf(slug);
    const shown = visibleCards();
    const index = shown.indexOf(bySlug.get(slug));
    steps[0].disabled = index <= 0;
    steps[1].disabled = index < 0 || index >= shown.length - 1;
    if (!dialog.open) {
      previousTitle = document.title;
      dialog.showModal();
      document.body.style.overflow = "hidden";
    }
    open = slug;
    document.title = herb.title;
    dialog.scrollTop = 0;
    // Start at the top, with the close button focused, also when stepping to another herb.
    dialog.querySelector(".dialog-close").focus({ preventScroll: true });

    const url = location.pathname + location.search + "#" + slug;
    if (push) history.pushState({ ort: slug, pushed: true }, "", url);
    else history.replaceState({ ...history.state, ort: slug }, "", url);
  }

  function step(direction) {
    const shown = visibleCards();
    const next = shown[shown.indexOf(bySlug.get(open)) + direction];
    if (next) show(next.dataset.slug);
  }

  dialog.addEventListener("close", () => {
    document.body.style.overflow = "";
    document.title = previousTitle;
    const card = bySlug.get(open);
    const target = opener?.isConnected ? opener : card?.querySelector("a");
    // Opened from the address, focus goes to the herb's card: load the list down to it first.
    showPagedCard(target);
    target?.focus({ preventScroll: true });
    open = null;
    opener = null;
    request++;
    // Closed with ×, Esc or a click outside: a step this page added goes back, so the address is
    // the list again; a herb that was in the address from the start only loses its hash.
    if (closingFromHistory) closingFromHistory = false;
    else if (history.state?.pushed) history.back();
    else history.replaceState(null, "", location.pathname + location.search);
  });

  dialog.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
  steps.forEach((button) =>
    button.addEventListener("click", () => step(Number(button.dataset.step))),
  );
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      dialog.close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
  });

  // The cards, and the "Byt mot" links inside the dialog, open the herb here, unless the visitor asks
  // for a new tab or window.
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-ort]");
    if (
      !link ||
      !bySlug.has(link.dataset.ort) ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    if (!dialog.open) opener = link;
    show(link.dataset.ort, { push: !dialog.open });
  });

  // Back and Forward: the dialog follows the hash. The recipe dialog (app.js) adds steps of its own,
  // with a recipe's address; those are its business.
  function sync() {
    if (history.state?.recipe) return;
    readFilter();
    applyFilter();
    const slug = decodeURIComponent(location.hash.slice(1));
    if (bySlug.has(slug)) {
      if (slug !== open) show(slug);
    } else if (dialog.open) {
      closingFromHistory = true;
      dialog.close();
    }
  }
  window.addEventListener("popstate", sync);
  sync();
})();
