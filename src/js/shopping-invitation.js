// inbjudan/: an invitation to someone's shopping list (supabase/migrations/…_shared_shopping_lists.sql).
// The link is inbjudan/#<22-character code>, made by js/shopping-lists.js (…_short_invitation_links.sql).
// The fragment never reaches a server with the page. It is taken out of the address at once and kept in
// this browser (js/invitation-code.js), so it survives signing in without staying in the history: Google's
// round trip, and the new tab that the mail confirming a new account opens. Any signed-in account can
// accept: the invitation is for whoever the owner gave the link to, and works once. Once the invitation
// says which list it is, the page's drawing is that list's icon.
import { forgetInvitation, takeInvitation } from './invitation-code.js';
import { listIconUrl } from './list-icons.js';

const account = window.restfestAccount;
const shopping = window.restfestShopping;
const text = document.querySelector('[data-invitation-text]');
const who = document.querySelector('[data-invitation-who]');
const actions = document.querySelector('[data-invitation-actions]');
const picture = document.querySelector('[data-invitation-icon]');
const roleText = role => role === 'editor' ? 'lägga till, bocka av och ändra varor' : 'läsa listan, men inte ändra den';
// The list by the name its owner gave it, else by its owner.
const listName = offer => offer.title ? `”${offer.title}”` : offer.owner ? `${offer.owner}s lista` : 'listan';
// Answers that end the invitation for this visitor: what to say, and nothing to keep.
const endings = {
  used: owner => `Inbjudan har redan använts. Be ${owner ?? 'den som bjöd in dig'} om en ny länk.`,
  cancelled: () => 'Inbjudan har återkallats.',
  expired: owner => `Inbjudan har gått ut. Be ${owner ?? 'den som bjöd in dig'} om en ny länk.`,
  invalid: () => 'Inbjudan finns inte, eller så är länken ofullständig. Be om en ny länk.',
  members_full: () => 'Listan har redan så många personer som får vara med.',
};
// No code on the page, as in another browser than the one the link was opened in. The link may well
// still work: opening it again shows the invitation.
const noLink = 'Öppna länken du fick igen, så visas inbjudan här.';

function storage() {
  try { return localStorage; } catch { return null; }
}
// Whether the last link opened here was cut short. It lasts after the address is cleaned, for the
// later calls to show().
let cutShort = false;
// The link's code: from the address the first time, then from this browser's storage.
function invitation() {
  const fresh = location.hash.slice(1);
  if (fresh) history.replaceState(history.state, '', location.pathname + location.search);
  const found = takeInvitation(fresh, storage());
  if (fresh) cutShort = found.incomplete;
  return found.code;
}
const forget = () => forgetInvitation(storage());

function say(message, ...buttons) {
  text.textContent = message;
  actions.replaceChildren(...buttons);
  actions.hidden = !buttons.length;
}
function link(label, href, primary = false) {
  const anchor = document.createElement('a');
  anchor.className = primary ? 'button primary' : 'button';
  anchor.href = href;
  anchor.textContent = label;
  return anchor;
}
function button(label, onclick) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'button primary';
  node.textContent = label;
  node.addEventListener('click', onclick);
  return node;
}
const toList = () => link('Till inköpslistan', assetUrl('inkopslista.html'));

async function rpc(name, args) {
  if (!navigator.onLine) throw Object.assign(new Error('offline'), { offline: true });
  const result = await (await account.client()).rpc(name, args);
  if (result.error) throw Object.assign(new Error(result.error.message), { hint: result.error.hint });
  return result.data;
}
function trouble(error, retry) {
  say(error.offline ? 'Du är offline. Inbjudan öppnas när du är online igen.' : 'Inbjudan kunde inte öppnas just nu.',
    button('Försök igen', retry));
}

// Opens the shared list on the shopping page.
async function open(list) {
  forget();
  await shopping?.refreshLists();
  shopping?.choose(list);
  location.href = assetUrl('inkopslista.html');
}

// With the code the offer was shown for: another tab may have joined and forgotten it meanwhile, and
// the database answers someone already on the list with the list.
async function join(code, offer) {
  actions.querySelector('button')?.setAttribute('disabled', '');
  text.textContent = 'Går med i listan …';
  try {
    const joined = await rpc('accept_shopping_invitation', { code });
    await open(joined.list);
  } catch (error) {
    if (endings[error.hint]) {
      forget();
      say(endings[error.hint](offer.owner), toList());
    } else trouble(error, () => join(code, offer));
  }
}

async function show() {
  const current = invitation();
  if (!account) {
    say('Inbjudningar fungerar bara med konto, och konton är inte påslagna på den här sidan.');
    return;
  }
  if (!current) {
    say(cutShort ? endings.invalid() : noLink, toList());
    return;
  }
  if (!account.signedIn()) {
    who.hidden = true;
    say('Någon vill dela sin inköpslista med dig. Logga in eller skapa ett konto, så ser du vem och kan gå med.',
      link('Logga in', account.loginUrl(location.pathname), true));
    return;
  }
  // Signed in as the person they expect? Any account can take the invitation.
  let name = '';
  try { name = JSON.parse(localStorage.getItem('restfest-account'))?.name ?? ''; } catch {}
  who.textContent = name ? `Du är inloggad som ${name}.` : '';
  who.hidden = !name;
  say('Hämtar inbjudan …');
  let offer;
  try {
    offer = await rpc('shopping_invitation', { code: current });
  } catch (error) {
    trouble(error, show);
    return;
  }
  if (offer.icon && picture) picture.src = listIconUrl(offer.icon);
  if (offer.status === 'pending') {
    say(`${offer.owner ?? 'Någon'} vill dela sin inköpslista${offer.title ? ` ”${offer.title}”` : ''} med dig. Du kommer att kunna ${roleText(offer.role)}.`,
      button('Gå med i listan', () => join(current, offer)));
  } else if (offer.status === 'member') {
    say(`Du är redan med i ${listName(offer)}.`, button('Öppna listan', () => open(offer.list)));
  } else if (offer.status === 'own') {
    forget();
    say('Det här är en inbjudan till din egen lista. Skicka länken till den du vill bjuda in.', toList());
  } else {
    forget();
    say((endings[offer.status] ?? endings.invalid)(offer.owner), toList());
  }
}

document.addEventListener('restfest:account', show);
// Another invitation opened in the same tab changes only the fragment, which reloads nothing.
window.addEventListener('hashchange', () => { if (location.hash.length > 1) show(); });
window.addEventListener('online', () => { if (!actions.querySelector('[disabled]')) show(); });
show();
