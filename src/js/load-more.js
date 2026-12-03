// Long card grids show 12 cards, a faded glimpse of the next row, "Visa fler …" and a count, the way the
// recipe archive does. Used by the category, type and tag pages (listing.njk), Pastasorter (pasta.js),
// Tårtor (tartor.js), Mer än mat (app.js) and the recipe book (recipe-book.js); a grid asks for it with
// data-load-more="<noun>", e.g. "recept" or "sorter". The archive itself builds only the cards it shows
// (renderArchivePage() in app.js) and uses the count and focus helpers here.
//
// Cards past the current depth get data-paged-out. The pasta and cake filters hide cards with
// `hidden`, and paging counts only the cards a filter left. Grids with data-random-order get one
// shuffle per visit, used whenever there is no filter; cards with their own ground are then dealt so
// that matching colours don't touch (spreadGrounds). Without JavaScript every card shows.
//
// The block under a grid is the same as #archive-more in receptarkiv.njk: change the two together.

const loadMorePageSize = 12;
// Copies in the faded row: four for the four-across pasta grid. CSS hides the ones a narrower grid
// has no room for.
const loadMorePreviewSize = 4;
// A card's drawing tilt and, on the recipe grids, its ground follow its place in the grid (nth-child
// in lists.css): the grounds repeat every four cards and the tilt every two, so every 12 places look
// the same. The collections' cards carry their own ground (data-ground).
const loadMorePlaceCycle = 12;
const loadMorePagers = new WeakMap();
let loadMoreGridCount = 0;

function shuffledCopy(items) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// The collections' cards carry their own ground (data-ground), and a plain shuffle nearly always puts
// two of one colour side by side or one above the other. So the shuffled cards are dealt again, place
// by place: each place takes the first card left in the shuffle whose ground differs from the one
// beside it and the one above it. The shuffle still decides the order; the last few cards may have no
// other ground left.
function spreadGrounds(cards, columns) {
  if (!cards.some((card) => card.dataset.ground)) return cards;
  const left = [...cards];
  const dealt = [];
  while (left.length) {
    const place = dealt.length;
    const beside = place % columns ? dealt[place - 1].dataset.ground : undefined;
    const above = dealt[place - columns]?.dataset.ground;
    const index = left.findIndex((card) => card.dataset.ground !== beside && card.dataset.ground !== above);
    dealt.push(...left.splice(Math.max(index, 0), 1));
  }
  return dealt;
}

// How many cards across the grid is now (1 where that can't be told).
function gridColumns(grid) {
  if (typeof getComputedStyle !== "function") return 1;
  return getComputedStyle(grid).gridTemplateColumns.split(" ").length || 1;
}

function loadMoreCount(shown, total, noun) {
  return `${shown} av ${total} ${noun}`;
}

// What a paged grid shows at a depth: of the cards a filter left visible, the first `depth`, the rest,
// and the first few of the rest for the faded row.
function loadMoreView(cards, depth) {
  const visible = [...cards].filter((card) => !card.hidden);
  const later = visible.slice(depth);
  return {
    shown: visible.slice(0, depth),
    later,
    preview: later.slice(0, loadMorePreviewSize),
  };
}

// The first card of a new batch takes focus without moving the page. Pressed from the keyboard
// (no click detail), the page also scrolls just enough to show it.
function focusFirstNew(card, event) {
  const link =
    card?.querySelector(".recipe-main-link") ?? card?.querySelector("a[href]");
  link?.focus({ preventScroll: true });
  if (event.detail === 0)
    link?.scrollIntoView({ block: "nearest", behavior: "instant" });
}

// Focus is about to return to `element`, e.g. a card's link when a dialog closes: if it sits in a card
// further down than its grid has loaded, load the grid down to that card first.
function showPagedCard(element) {
  const card = element?.closest("[data-paged-out]");
  if (card) pagedGrid(card.parentElement).revealThrough(card);
}

// The pager for a grid whose cards are all in the page. The same grid always gets the same pager.
//   update(view, {filtered})  Shows the cards again. A different `view` starts again at 12.
//                             Filtered results use the original card order.
//   loadMore(event)     Shows 12 more and focuses the first of them.
//   revealThrough(card) Shows whole pages until `card` is shown, e.g. to return focus to it.
function pagedGrid(grid) {
  if (loadMorePagers.has(grid)) return loadMorePagers.get(grid);

  const noun = grid.dataset.loadMore || "recept";
  if (!grid.id) grid.id = `paged-grid-${++loadMoreGridCount}`;

  const block = document.createElement("div");
  block.className = "archive-more";
  block.hidden = true;
  const preview = document.createElement("div");
  preview.className = `${grid.className} archive-preview`;
  preview.setAttribute("aria-hidden", "true");
  preview.setAttribute("inert", "");
  const controls = document.createElement("div");
  controls.className = "archive-more-controls";
  const button = document.createElement("button");
  button.className = "text-button";
  button.type = "button";
  button.setAttribute("aria-controls", grid.id);
  button.textContent = `Visa fler ${noun}`;
  const count = document.createElement("p");
  count.className = "archive-page-count";
  controls.append(button, count);
  block.append(preview, controls);
  grid.after(block);

  let depth = loadMorePageSize;
  let lastView;
  const originalOrder = grid.hasAttribute("data-random-order") ? [...grid.children] : null;
  const randomOrder = originalOrder && spreadGrounds(shuffledCopy(originalOrder), gridColumns(grid));
  let order = originalOrder;

  const view = () => loadMoreView(grid.children, depth);
  const render = () => {
    const { shown, later, preview: upcoming } = view();
    const out = new Set(later);
    for (const card of grid.children)
      card.toggleAttribute("data-paged-out", out.has(card));
    // Each copy sits at its card's place, counted in twelves, so it looks like the card it
    // previews also when a filter has hidden cards before it. Hidden spacers fill the gaps.
    const places = [...grid.children];
    const row = [];
    for (const card of upcoming) {
      const place = places.indexOf(card) % loadMorePlaceCycle;
      while (row.length % loadMorePlaceCycle !== place) {
        const spacer = document.createElement("span");
        spacer.hidden = true;
        row.push(spacer);
      }
      const copy = card.cloneNode(true);
      copy.removeAttribute("data-paged-out");
      row.push(copy);
    }
    preview.replaceChildren(...row);
    block.hidden = later.length === 0;
    count.textContent = loadMoreCount(
      shown.length,
      shown.length + later.length,
      noun,
    );
  };

  const pager = {
    update(nextView = "", { filtered = false } = {}) {
      const nextOrder = filtered ? originalOrder : randomOrder;
      if (nextOrder !== order) {
        grid.replaceChildren(...nextOrder);
        order = nextOrder;
      }
      if (nextView !== lastView) depth = loadMorePageSize;
      lastView = nextView;
      render();
    },
    loadMore(event) {
      const firstNew = view().later[0];
      depth += loadMorePageSize;
      render();
      focusFirstNew(firstNew, event);
    },
    revealThrough(card) {
      const index = view().later.indexOf(card);
      if (index < 0) return;
      depth += Math.ceil((index + 1) / loadMorePageSize) * loadMorePageSize;
      render();
    },
  };

  button.addEventListener("click", (event) => pager.loadMore(event));
  grid.setAttribute("data-paging", "");
  loadMorePagers.set(grid, pager);
  return pager;
}
