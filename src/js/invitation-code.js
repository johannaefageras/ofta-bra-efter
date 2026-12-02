// The code of an invitation to a shopping list, from inbjudan/#<code> until the visitor joins
// (js/shopping-invitation.js, test/invitation-code.test.js). It is kept in localStorage, for the whole
// browser, because signing in can leave the tab: the mail that confirms a new account opens the site
// in a new one. It is kept no longer than an invitation lasts, 7 days
// (…_shared_shopping_lists.sql), and only on this device: the fragment never reaches a server.

export const invitationKey = 'restfest-invitation';
const lasts = 7 * 24 * 60 * 60 * 1000;
const valid = code => typeof code === 'string' && /^[A-Za-z0-9_-]{22}$/.test(code);

// The invitation the page has to go on: {code, incomplete}. `fragment` is the address's part after the
// #, empty when there is none. A link's code is kept and wins over the one kept from before; a link cut
// short gives no code and `incomplete`; without a link, the kept code, if it is still fresh.
export function takeInvitation(fragment, storage, now = Date.now()) {
  if (fragment) {
    if (!valid(fragment)) {
      forgetInvitation(storage);
      return { code: null, incomplete: true };
    }
    try { storage.setItem(invitationKey, JSON.stringify({ code: fragment, kept: now })); } catch {}
    return { code: fragment, incomplete: false };
  }
  let kept = null;
  try { kept = storage.getItem(invitationKey); } catch {}
  if (kept == null) return { code: null, incomplete: false };
  let entry = null;
  try { entry = JSON.parse(kept); } catch {}
  if (valid(entry?.code) && Number.isFinite(entry.kept) && now - entry.kept < lasts)
    return { code: entry.code, incomplete: false };
  forgetInvitation(storage);
  return { code: null, incomplete: false };
}

export function forgetInvitation(storage) {
  try { storage.removeItem(invitationKey); } catch {}
}
