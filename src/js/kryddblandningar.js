// kryddblandningar.html (src/pages/kryddblandningar.njk): the filter over the spice-blend cards. Without
// this script the filter stays hidden and the cards are plain links to the recipes; with or without it,
// a card opens its recipe in the recipe dialog (data-open, app.js).
//
// The filter's choices live in the address, kryddblandningar.html?hetta=Mild&passar=kyckling, so they
// can be linked to (a blend's recipe page links to its dishes this way), and Back and Forward follow
// them. It works like the one on tartor.html (tartor.js).
(() => {
  const form = document.getElementById("spice-filter");
  const grid = document.getElementById("spice-grid");
  if (!form || !grid) return;

  const cards = [...grid.querySelectorAll(".spice-card")];
  const search = form.elements.q;
  const region = setupArchivePicker(document.getElementById("spice-region"), value => choose({ region: value }));
  const buttons = [...form.querySelectorAll("[data-hetta], [data-passar]")];
  const filterCount = form.querySelector(".archive-filter-count");
  const count = document.getElementById("spice-count");
  const reset = document.getElementById("spice-reset");
  const empty = document.getElementById("spice-empty");
  // The fields the cards are compared on: each is a data attribute on the cards (spice-blend-card.njk).
  // `passar` is a list separated by spaces, what a blend goes with: a choice matches any one.
  const fields = ["hetta", "passar", "region"];
  const nothingChosen = { q: "", hetta: "", passar: "", region: "" };
  let chosen = { ...nothingChosen };

  form.hidden = false;
  document.getElementById("spice-region-field").hidden = false;

  // The button field a heat or dish button sets.
  const fieldOf = (button) => ("hetta" in button.dataset ? "hetta" : "passar");

  // The values each field offers, to leave out one the filter doesn't have (an old link, a typo).
  const offered = {
    hetta: (value) => buttons.some((button) => button.dataset.hetta === value),
    passar: (value) => buttons.some((button) => button.dataset.passar === value),
    region: region.hasValue,
  };

  // Lower case without accents or apostrophes, so "sazon" finds Sazón, "mocambique" Moçambique and
  // "zaatar" Za'atar.
  const plain = (text) =>
    text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").trim();

  // The controls show what is chosen, and the Filter button on phones how many filters are on.
  function showChoices() {
    if (search.value.trim() !== chosen.q) search.value = chosen.q;
    region.setValue(chosen.region);
    for (const button of buttons) {
      const field = fieldOf(button);
      button.setAttribute("aria-pressed", button.dataset[field] === chosen[field]);
    }
    // The region menu sits beside the count, outside the panel, so it isn't counted on the button.
    const on = ["hetta", "passar"].filter((name) => chosen[name]).length;
    filterCount.textContent = on;
    filterCount.hidden = !on;
  }

  function applyFilter() {
    const query = plain(chosen.q);
    let shown = 0;
    for (const card of cards) {
      const match =
        (!chosen.hetta || card.dataset.hetta === chosen.hetta) &&
        (!chosen.passar || card.dataset.passar.split(" ").includes(chosen.passar)) &&
        (!chosen.region || card.dataset.region === chosen.region) &&
        (!query || plain(card.dataset.search).includes(query));
      card.hidden = !match;
      if (match) shown++;
    }
    const filtered = Object.values(chosen).some(Boolean);
    count.textContent = filtered
      ? `Visar ${shown} av ${cards.length} kryddblandningar`
      : `${cards.length} kryddblandningar`;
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
  // A heat or dish button turns its choice on, and off again; one of each at a time.
  for (const button of buttons) {
    const field = fieldOf(button);
    button.addEventListener("click", () =>
      choose({ [field]: chosen[field] === button.dataset[field] ? "" : button.dataset[field] }),
    );
  }
  document.querySelectorAll("[data-spice-clear]").forEach((button) =>
    button.addEventListener("click", () => {
      choose(nothingChosen);
      search.focus({ preventScroll: true });
    }),
  );

  // Back and Forward between filtered addresses. The recipe dialog (app.js) adds steps of its own,
  // with a recipe's address; those are its business.
  function sync() {
    if (history.state?.recipe) return;
    readFilter();
    applyFilter();
  }
  window.addEventListener("popstate", sync);
  sync();
})();
