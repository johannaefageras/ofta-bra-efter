// The icons a signed-in visitor's shopping list can have (supabase/migrations/…_shopping_list_icons.sql),
// in the order the picker shows them, each with the name a screen reader says. Its owner picks one in
// js/shopping-lists.js; a list has the basket until they do. The files are assets/icons/picker/<name>.svg,
// fetched only when an icon is shown: none of them is in a page's HTML, so the offline worker doesn't
// keep all 25 for every visitor.
export const defaultListIcon = 'shopping-basket';

export const listIcons = [
  { name: 'shopping-basket', label: 'Korg' },
  { name: 'shopping-bag', label: 'Kasse' },
  { name: 'house', label: 'Hus' },
  { name: 'car', label: 'Bil' },
  { name: 'briefcase', label: 'Portfölj' },
  { name: 'calendar', label: 'Kalender' },
  { name: 'cooking-pot', label: 'Gryta' },
  { name: 'whisk', label: 'Visp' },
  { name: 'grill', label: 'Grill' },
  { name: 'taco', label: 'Taco' },
  { name: 'strawberry', label: 'Jordgubbe' },
  { name: 'leaf', label: 'Löv' },
  { name: 'tea-cup', label: 'Tekopp' },
  { name: 'wine-glass', label: 'Vinglas' },
  { name: 'cake', label: 'Tårta' },
  { name: 'party-popper', label: 'Konfetti' },
  { name: 'gift-box', label: 'Present' },
  { name: 'bouquet', label: 'Bukett' },
  { name: 'christmas-tree', label: 'Julgran' },
  { name: 'easter-egg', label: 'Påskägg' },
  { name: 'pumpkin', label: 'Pumpa' },
  { name: 'snowflake', label: 'Snöflinga' },
  { name: 'baby-bottle', label: 'Nappflaska' },
  { name: 'paw-print', label: 'Tass' },
  { name: 'spray-bottle', label: 'Sprayflaska' },
];

const known = new Set(listIcons.map(icon => icon.name));

// The icon to show for what a list says it has: one of the 25, else the basket. Nothing else, from a
// server or a cache, reaches an address.
export const listIcon = name => known.has(name) ? name : defaultListIcon;

// The icon's file, found from this script's own address, so it is right on every page.
export const listIconUrl = name => new URL(`../assets/icons/picker/${listIcon(name)}.svg`, import.meta.url).href;

// The icon beside a list's name. The name says which list it is, so the image says nothing.
export function listIconImage(name, size = 24) {
  const image = document.createElement('img');
  image.className = 'list-icon';
  image.src = listIconUrl(name);
  image.alt = '';
  image.width = size;
  image.height = size;
  image.decoding = 'async';
  return image;
}
