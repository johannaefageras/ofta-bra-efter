// The code of an invitation to a shopping list, between opening the link and joining
// (src/js/invitation-code.js, used by js/shopping-invitation.js). It is kept for the whole browser, not
// one tab, because a new account's confirmation mail opens the site in a new tab.
import assert from 'node:assert/strict';
import test from 'node:test';
import { forgetInvitation, invitationKey, takeInvitation } from '../src/js/invitation-code.js';

const code = 'AbCdEfGhIjKlMnOpQrSt_-';
const other = 'zyxwvutsrqponmlkjihg01';
const day = 24 * 60 * 60 * 1000;
const start = Date.UTC(2026, 11, 2, 12);

// localStorage as far as these functions use it.
function storage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    values,
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}
// Private browsing, or storage turned off.
const refusing = {
  getItem() { throw new Error('SecurityError'); },
  setItem() { throw new Error('QuotaExceededError'); },
  removeItem() { throw new Error('SecurityError'); },
};

test('the code from the link is the invitation', () => {
  assert.deepEqual(takeInvitation(code, storage(), start), { code, incomplete: false });
});

test('a code from the link is still there without the link, as in the tab a confirmation mail opens', () => {
  const kept = storage();
  takeInvitation(code, kept, start);
  assert.deepEqual(takeInvitation('', kept, start + 60 * 60 * 1000), { code, incomplete: false });
});

test('a kept code lasts as long as an invitation can, 7 days, and is then forgotten', () => {
  const kept = storage();
  takeInvitation(code, kept, start);
  assert.equal(takeInvitation('', kept, start + 7 * day - 1).code, code);
  assert.deepEqual(takeInvitation('', kept, start + 7 * day), { code: null, incomplete: false });
  assert.equal(kept.values.has(invitationKey), false);
});

test('a newer link takes the place of the kept code', () => {
  const kept = storage();
  takeInvitation(code, kept, start);
  takeInvitation(other, kept, start + day);
  assert.equal(takeInvitation('', kept, start + 7 * day).code, other);
});

test('a link cut short says so, and forgets the code kept from before', () => {
  const kept = storage();
  takeInvitation(code, kept, start);
  for (const broken of [code.slice(0, 21), `${code}x`, 'AbCdEfGhIjKlMnOpQrSt+/']) {
    assert.deepEqual(takeInvitation(broken, kept, start), { code: null, incomplete: true }, broken);
    assert.equal(kept.values.has(invitationKey), false, broken);
  }
});

test('without a link or a kept code there is no invitation, and nothing says the link was cut short', () => {
  assert.deepEqual(takeInvitation('', storage(), start), { code: null, incomplete: false });
});

test('a joined invitation is forgotten', () => {
  const kept = storage();
  takeInvitation(code, kept, start);
  forgetInvitation(kept);
  assert.deepEqual(takeInvitation('', kept, start), { code: null, incomplete: false });
});

test('anything else under the key is no invitation and is cleared away', () => {
  for (const junk of ['not json', JSON.stringify(code), '{"code":"short","kept":0}', `{"code":"${code}"}`,
    `{"code":"${code}","kept":"yesterday"}`, 'null']) {
    const kept = storage({ [invitationKey]: junk });
    assert.deepEqual(takeInvitation('', kept, start), { code: null, incomplete: false }, junk);
    assert.equal(kept.values.has(invitationKey), false, junk);
  }
});

// null: a browser where even reading window.localStorage throws.
test('without storage the link still works for the page it opened', () => {
  for (const none of [refusing, null]) {
    assert.deepEqual(takeInvitation(code, none, start), { code, incomplete: false });
    assert.deepEqual(takeInvitation('', none, start), { code: null, incomplete: false });
    assert.deepEqual(takeInvitation(code.slice(1), none, start), { code: null, incomplete: true });
    assert.doesNotThrow(() => forgetInvitation(none));
  }
});
