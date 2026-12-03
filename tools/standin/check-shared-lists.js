// Checks shared shopping lists in a browser, against the stand-in backend: an invitation link from the
// owner's dialog, signing in from it and joining, both people's changes reaching each other, naming
// the list, picking its icon and describing it, a role lowered to reading only, removal, and leaving; then a second
// list of the owner's, with an icon of its own, shared, renamed and deleted; last, a new account
// confirmed from its mail in a tab of its own. The two people are two hosts, localhost and 127.0.0.1,
// so each has a browser storage of their own.
//
// A function for the Playwright tool (browser_run_code_unsafe with this file), not a script for node.
// First start the two servers, as tools/standin/server.mjs says at its top:
//   node tools/standin/server.mjs
//   RESTFEST_SUPABASE_URL=http://localhost:54399 RESTFEST_PUBLISHABLE_KEY=sb_publishable_test \
//     npx @11ty/eleventy --serve --port 8765 --output=<a folder outside the project>
// It answers {name: 'ok'} or {name: {FAIL: what it saw}}.
async (page) => {
  const anna = 'http://localhost:8765';
  const boSite = 'http://127.0.0.1:8765';
  const api = 'http://localhost:54399';
  const control = async body => (await page.request.post(`${api}/__control`, { data: body })).json();
  const state = async () => (await page.request.get(`${api}/__state`)).json();
  const results = {};
  const check = (name, ok, detail) => { results[name] = ok ? 'ok' : { FAIL: detail }; };
  const bo = await page.context().newPage();
  for (const tab of [page, bo]) {
    const cdp = await tab.context().newCDPSession(tab);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  }
  const settle = async tab => { await tab.waitForLoadState('networkidle'); await tab.waitForTimeout(400); };
  const signIn = async (tab, email) => {
    await tab.click('[data-email-open]');
    await tab.fill('#auth-email', email);
    await tab.fill('#auth-password', 'hemligt123');
    await tab.click('[data-auth-submit]');
    await tab.waitForURL(url => !url.pathname.endsWith('logga-in.html'));
    await settle(tab);
  };
  const text = (tab, selector) => tab.locator(selector).first().textContent().catch(() => null);
  // The icon shown in an element: the file name, or null.
  const iconIn = (tab, selector) => tab.locator(`${selector} img.list-icon`).first().getAttribute('src', { timeout: 2000 })
    .then(src => src?.match(/\/assets\/icons\/picker\/([a-z-]+)\.svg$/)?.[1] ?? null, () => null);
  const items = tab => tab.locator('[data-shopping-page-list] [data-shopping-items="pending"] .shopping-item label span').allTextContents();
  // Waits for `test` in the tab, polling every 5 seconds at most (js/shopping-account.js).
  const until = (tab, test, arg) => tab.waitForFunction(test, arg, { timeout: 15000 }).then(() => true, () => false);

  await control({ reset: true, users: [
    { email: 'anna@example.se', password: 'hemligt123', name: 'Anna' },
    { email: 'bo@example.se', password: 'hemligt123', name: 'Bo' },
  ] });
  for (const [tab, site] of [[page, anna], [bo, boSite]]) {
    await tab.goto(`${site}/integritet.html`);
    await tab.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  }

  // 1. Anna's own list, shared with no one.
  await page.goto(`${anna}/logga-in.html?till=${encodeURIComponent('/inkopslista.html')}`);
  await signIn(page, 'anna@example.se');
  await page.fill('[data-shopping-page-list] [data-shopping-add] [name="text"]', '2 l mjölk');
  await page.click('[data-shopping-page-list] [data-shopping-add] [type="submit"]');
  await settle(page);
  check('1 the own list says no one else sees it, and offers a new list but none to choose', await page.locator('[data-shopping-list-choice]').count() === 0
    && await page.locator('[data-shopping-list-new]').isVisible()
    && /Bara du ser/.test(await text(page, '[data-shopping-list-about]')) && !await page.locator('[data-shopping-delete]').count(), await text(page, '[data-shopping-list-about]'));
  check('1 the list has the basket beside its name', await iconIn(page, '#shopping-panel-title') === 'shopping-basket', await iconIn(page, '#shopping-panel-title'));
  const built = await (await page.request.get(`${anna}/inkopslista.html`)).text();
  check('1 the page as built has none of the 25 icons, so the offline worker doesn\'t keep them', !built.includes('assets/icons/picker/') && built.includes('data-list-icons'));

  // 2. The invitation link.
  await page.click('[data-shopping-invite]');
  // The radio itself is hidden (sr-only): people click its label, which looks like a button.
  await page.click('[data-invite-form] label[for="shopping-role-editor"]');
  await page.click('[data-invite-form] [type="submit"]');
  await page.waitForFunction(() => document.querySelector('[data-invite-link]').value);
  const link = await page.inputValue('[data-invite-link]');
  check('2 the owner gets a short link, its code in the fragment', /^http:\/\/localhost:8765\/inbjudan\/#[A-Za-z0-9_-]{22}$/.test(link), link);
  const waiting = await page.locator('[data-members-list] .mini-badge').count();
  const rows = await page.locator('[data-members-list] .shopping-person-name').allTextContents();
  check('2 the list of people starts with the owner and ends with the waiting invitation', waiting === 1
    && rows[0] === 'Du' && /^Inbjudan/.test(rows.at(-1)), rows);
  await page.click('[data-members-close]');

  // 3. Bo opens it signed out, signs in from it and joins.
  await bo.goto(link.replace(anna, boSite));
  await settle(bo);
  const hashGone = await bo.evaluate(() => location.hash === '' && Boolean(localStorage.getItem('restfest-invitation')));
  check('3 the secret leaves the address at once and is kept for the sign-in', hashGone, await bo.evaluate(() => location.href));
  check('3 signed out, the page asks Bo to sign in', /Logga in eller skapa ett konto/.test(await text(bo, '[data-invitation-text]')), await text(bo, '[data-invitation-text]'));
  await bo.click('[data-invitation-actions] a');
  await signIn(bo, 'bo@example.se');
  check('3 back on the invitation, Bo sees who invites him and what he may do', bo.url().endsWith('/inbjudan/')
    && /Anna vill dela sin inköpslista med dig. Du kommer att kunna lägga till/.test(await text(bo, '[data-invitation-text]')), [bo.url(), await text(bo, '[data-invitation-text]')]);
  await bo.click('[data-invitation-actions] button');
  await bo.waitForURL(url => url.pathname.endsWith('inkopslista.html'));
  await settle(bo);
  const picker = await bo.locator('[data-shopping-list-choice]').allTextContents();
  const pressed = await text(bo, '[data-shopping-list-choice][aria-pressed="true"]');
  check('3 joined, Anna\'s list is open with Bo\'s own beside it', JSON.stringify(picker) === '["Din lista","Annas lista"]' && pressed === 'Annas lista'
    && await text(bo, '#shopping-panel-title') === 'Annas lista', { picker, pressed });
  check('3 Bo sees Anna\'s items', (await items(bo)).includes('2 l mjölk'), await items(bo));
  check('3 the invitation is spent', await bo.evaluate(() => localStorage.getItem('restfest-invitation')) === null);

  // 4. Changes reach both.
  await bo.fill('[data-shopping-page-list] [data-shopping-add] [name="text"]', 'Bröd');
  await bo.click('[data-shopping-page-list] [data-shopping-add] [type="submit"]');
  await settle(bo);
  let s = await state();
  check('4 what Bo adds is on Anna\'s list', s.shopping['anna@example.se'].some(item => item.text === 'Bröd')
    && !s.shopping['bo@example.se']?.some(item => item.text === 'Bröd'), s.shopping);
  check('4 and shows on Anna\'s page without a reload', await until(page, () => [...document.querySelectorAll('[data-shopping-page-list] .shopping-item span')].some(span => span.textContent === 'Bröd')));
  await page.reload();
  await settle(page);
  check('4 Anna\'s page says the list is shared', /delar listan med 1 person/.test(await text(page, '[data-shopping-list-about]')), await text(page, '[data-shopping-list-about]'));

  // 4. Anna names the list and picks an icon: both pages use them, and a copy starts with the name.
  await page.click('[data-shopping-edit]');
  await page.waitForSelector('[data-shopping-list-dialog][open]');
  check('4 "Ändra" opens the list\'s dialog, its icon picked', await text(page, '[data-list-dialog-title]') === 'Ändra listan'
    && await page.locator('[data-list-icons] input:checked').getAttribute('value') === 'shopping-basket'
    && await page.inputValue('#shopping-list-name') === '' && await page.locator('#shopping-list-name:invalid').count() === 0);
  await page.fill('#shopping-list-name', '  Stugan ');
  await page.click('[data-list-icons] label:has(input[value="house"])');
  await page.click('[data-list-form] [type="submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-shopping-list-dialog]').open);
  check('4 the owner names the list and picks its icon', await text(page, '#shopping-panel-title') === 'Stugan'
    && await iconIn(page, '#shopping-panel-title') === 'house'
    && /Listan heter nu Stugan/.test(await text(page, '[data-shopping-list-notice]'))
    && await page.evaluate(() => document.activeElement?.matches('[data-shopping-edit]')), [await text(page, '#shopping-panel-title'), await text(page, '[data-shopping-list-notice]')]);
  check('4 and Bo\'s open page takes the name and the icon', await until(bo, () => document.querySelector('#shopping-panel-title').textContent === 'Stugan'
    && /picker\/house\.svg$/.test(document.querySelector('#shopping-panel-title img')?.src ?? '')
    && [...document.querySelectorAll('[data-shopping-list-choice]')].some(button => button.textContent === 'Stugan'
      && /picker\/house\.svg$/.test(button.querySelector('img')?.src ?? ''))));
  // 4. Anna writes a description: it shows under the name on both pages, in her lines, and goes again.
  check('4 a list has no description at first', await page.locator('[data-shopping-list-description]').isHidden()
    && await bo.locator('[data-shopping-list-description]').isHidden());
  await page.click('[data-shopping-edit]');
  await page.waitForSelector('[data-shopping-list-dialog][open]');
  check('4 the dialog has an empty description', await page.inputValue('#shopping-list-description') === '');
  await page.fill('#shopping-list-description', '  Till   helgen.\n\n\n\nHandla på fredag.  ');
  await page.click('[data-list-form] [type="submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-shopping-list-dialog]').open);
  const describedAs = 'Till helgen.\n\nHandla på fredag.';
  check('4 the description shows under the title', await page.evaluate(() => {
    const shown = document.querySelector('[data-shopping-list-description]');
    return !shown.hidden && shown.previousElementSibling?.id === 'shopping-panel-title' && shown.textContent;
  }) === describedAs && /Beskrivningen är sparad/.test(await text(page, '[data-shopping-list-notice]'))
    && await page.locator('[data-shopping-list-description]').evaluate(node => getComputedStyle(node).whiteSpace) === 'pre-line',
  [await text(page, '[data-shopping-list-description]'), await text(page, '[data-shopping-list-notice]')]);
  check('4 Bo\'s open page takes it too', await until(bo, expected => {
    const shown = document.querySelector('[data-shopping-list-description]');
    return !shown.hidden && shown.textContent === expected;
  }, describedAs), await text(bo, '[data-shopping-list-description]'));
  await page.click('[data-shopping-edit]');
  await page.waitForSelector('[data-shopping-list-dialog][open]');
  check('4 and the dialog shows it again to change', await page.inputValue('#shopping-list-description') === describedAs);
  await page.fill('#shopping-list-description', '');
  await page.click('[data-list-form] [type="submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-shopping-list-dialog]').open);
  check('4 emptied, the description goes', await page.locator('[data-shopping-list-description]').isHidden()
    && /ingen beskrivning längre/.test(await text(page, '[data-shopping-list-notice]'))
    && await until(bo, () => document.querySelector('[data-shopping-list-description]').hidden), await text(page, '[data-shopping-list-notice]'));
  await page.click('[data-shopping-page-list] [data-shopping-share]');
  await page.waitForSelector('.shopping-share-dialog[open]');
  check('4 a copy of the list starts with its name', await page.inputValue('.shopping-share-dialog [name="title"]') === 'Stugan', await page.inputValue('.shopping-share-dialog [name="title"]'));
  await page.click('.shopping-share-dialog .dialog-close');

  // 5. Anna makes Bo a reader.
  await page.click('[data-shopping-invite]');
  await page.waitForSelector('[data-member-role]');
  check('5 the dialog shows Bo as an editor, after the owner', await page.inputValue('[data-member-role]') === 'editor'
    && JSON.stringify(await page.locator('[data-members-list] .shopping-person-name').allTextContents()) === '["Du","Bo"]');
  await page.selectOption('[data-member-role]', 'viewer');
  await page.waitForFunction(() => /Ändrat/.test(document.querySelector('[data-members-status]').textContent));
  await page.click('[data-members-close]');
  const readOnly = await until(bo, () => document.querySelector('[data-shopping-page-list] [data-shopping-add]').hidden);
  check('5 Bo\'s page turns read-only: no adding, checking, editing or removing', readOnly
    && await bo.locator('[data-shopping-page-list] input[type="checkbox"]:not([disabled])').count() === 0
    && await bo.locator('[data-shopping-page-list] .shopping-edit, [data-shopping-page-list] .shopping-remove').count() === 0
    && /kan läsa den men inte ändra/.test(await text(bo, '[data-shopping-list-about]')), await text(bo, '[data-shopping-list-about]'));

  // 6. Anna removes Bo: his page drops the list.
  await page.click('[data-shopping-invite]');
  await page.waitForSelector('[data-member-remove]');
  await page.click('[data-member-remove]');
  await page.click('[data-confirm-ok]');
  await page.waitForFunction(() => !document.querySelector('[data-member-remove]'));
  await page.click('[data-members-close]');
  const dropped = await until(bo, () => document.querySelector('#shopping-panel-title').textContent === 'Din inköpslista');
  check('6 a removed Bo gets his own list back, and is told why', dropped
    && /inte längre tillgång till Stugan/.test(await text(bo, '[data-shopping-list-notice]'))
    && await bo.locator('[data-shopping-list-choice]').count() === 0, await text(bo, '[data-shopping-list-notice]'));
  check('6 and nothing of Anna\'s list is left in his browser', !(await items(bo)).includes('2 l mjölk')
    && await bo.evaluate(() => !Object.keys(localStorage).some(key => /^restfest-shopping:[^:]+\//.test(key))), await items(bo));

  // 7. A new invitation, which Bo accepts and then leaves.
  await page.click('[data-shopping-invite]');
  await page.click('[data-invite-form] [type="submit"]');
  await page.waitForFunction(() => document.querySelector('[data-invite-link]').value);
  const second = await page.inputValue('[data-invite-link]');
  await page.click('[data-members-close]');
  await bo.goto(second.replace(anna, boSite));
  await settle(bo);
  check('7 signed in, a new link is answered at once with the list\'s name and the role', /inköpslista ”Stugan” med dig.*kunna läsa listan/.test(await text(bo, '[data-invitation-text]')), await text(bo, '[data-invitation-text]'));
  await bo.click('[data-invitation-actions] button');
  await bo.waitForURL(url => url.pathname.endsWith('inkopslista.html'));
  await settle(bo);
  await bo.click('[data-shopping-leave]');
  await bo.click('[data-confirm-ok]');
  await settle(bo);
  s = await state();
  check('7 leaving closes the list and says so', await text(bo, '#shopping-panel-title') === 'Din inköpslista'
    && /Du har lämnat Stugan/.test(await text(bo, '[data-shopping-list-notice]'))
    && Object.keys(s.lists['anna@example.se'].members).length === 0, { notice: await text(bo, '[data-shopping-list-notice]'), lists: s.lists });
  await bo.goto(second.replace(anna, boSite));
  await settle(bo);
  check('7 a used link says so', /redan använts/.test(await text(bo, '[data-invitation-text]')), await text(bo, '[data-invitation-text]'));

  // 8. Anna makes a second list, with an icon of its own, which opens empty beside the first.
  await page.click('[data-shopping-list-new]');
  await page.waitForSelector('[data-shopping-list-dialog][open]');
  const tiles = await page.locator('[data-list-icons] input[type="radio"]').evaluateAll(inputs => inputs.map(input => input.labels[0]?.textContent.trim()));
  check('8 the new list\'s dialog has the 25 icons, each with a Swedish name, the basket picked', tiles.length === 25 && new Set(tiles).size === 25
    && tiles.every(Boolean) && await text(page, '[data-list-dialog-title]') === 'Ny lista'
    && await page.locator('[data-list-icons] input:checked').getAttribute('value') === 'shopping-basket', tiles);
  await page.focus('[data-list-icons] input:checked');
  await page.keyboard.press('ArrowRight');
  check('8 the arrow keys move between the icons', await page.evaluate(() => document.activeElement?.value === 'shopping-bag'
    && document.activeElement.checked));
  await page.click('[data-list-form] [type="submit"]');
  check('8 a new list needs a name', await page.locator('[data-shopping-list-dialog]').evaluate(dialog => dialog.open)
    && await page.locator('#shopping-list-name:invalid').count() === 1);
  await page.fill('#shopping-list-name', '  Fest ');
  await page.click('[data-list-icons] label:has(input[value="cake"])');
  await page.click('[data-list-form] [type="submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-shopping-list-dialog]').open);
  await settle(page);
  let choices = await page.locator('[data-shopping-list-choice]').allTextContents();
  check('8 the new list opens, after the first in the row', JSON.stringify(choices) === '["Stugan","Fest"]'
    && await text(page, '[data-shopping-list-choice][aria-pressed="true"]') === 'Fest' && await text(page, '#shopping-panel-title') === 'Fest'
    && (await items(page)).length === 0 && await page.evaluate(() => document.activeElement?.name === 'text'), { choices, items: await items(page) });
  check('8 each list in the row has its own icon, and the open one is in the title', await iconIn(page, '[data-shopping-list-choice]:text-is("Stugan")') === 'house'
    && await iconIn(page, '[data-shopping-list-choice]:text-is("Fest")') === 'cake' && await iconIn(page, '#shopping-panel-title') === 'cake'
    && (await state()).extra['anna@example.se'][0]?.icon === 'cake');
  await page.fill('[data-shopping-page-list] [data-shopping-add] [name="text"]', 'Tårta');
  await page.click('[data-shopping-page-list] [data-shopping-add] [type="submit"]');
  await settle(page);
  s = await state();
  check('8 what is added goes to the new list only', s.extra['anna@example.se'][0]?.items.some(item => item.text === 'Tårta')
    && !s.shopping['anna@example.se'].some(item => item.text === 'Tårta'), s.extra);
  check('8 a list beside the first can be deleted', await page.locator('[data-shopping-delete]').count() === 1);
  await page.click('[data-shopping-list-choice]:text-is("Stugan")');
  await settle(page);
  check('8 the first list is as it was', (await items(page)).includes('2 l mjölk') && !(await items(page)).includes('Tårta'), await items(page));
  await page.click('[data-shopping-list-choice]:text-is("Fest")');
  await settle(page);

  // 9. Anna shares it with Bo, who sees only that list of hers.
  await page.click('[data-shopping-invite]');
  check('9 the sharing dialog is for the open list', await text(page, '[data-members-title]') === 'Dela Fest.', await text(page, '[data-members-title]'));
  await page.click('[data-invite-form] label[for="shopping-role-editor"]');
  await page.click('[data-invite-form] [type="submit"]');
  await page.waitForFunction(() => document.querySelector('[data-invite-link]').value);
  const party = await page.inputValue('[data-invite-link]');
  await page.click('[data-members-close]');
  await bo.goto(party.replace(anna, boSite));
  await settle(bo);
  check('9 the invitation names the list', /inköpslista ”Fest” med dig/.test(await text(bo, '[data-invitation-text]')), await text(bo, '[data-invitation-text]'));
  check('9 and shows its icon', /\/assets\/icons\/picker\/cake\.svg$/.test(await bo.getAttribute('[data-invitation-icon]', 'src')), await bo.getAttribute('[data-invitation-icon]', 'src'));
  await bo.click('[data-invitation-actions] button');
  await bo.waitForURL(url => url.pathname.endsWith('inkopslista.html'));
  await settle(bo);
  choices = await bo.locator('[data-shopping-list-choice]').allTextContents();
  check('9 Bo has Fest, not Stugan', JSON.stringify(choices) === '["Din lista","Fest"]' && (await items(bo)).includes('Tårta'), { choices, items: await items(bo) });
  check('9 with the icon Anna picked, and his own list the basket', await iconIn(bo, '[data-shopping-list-choice]:text-is("Fest")') === 'cake'
    && await iconIn(bo, '[data-shopping-list-choice]:text-is("Din lista")') === 'shopping-basket' && await iconIn(bo, '#shopping-panel-title') === 'cake');
  check('9 Bo can\'t change Anna\'s list', await bo.locator('[data-shopping-edit]').count() === 0);
  // The count comes with the list index, which a page asks for at most every 30 seconds.
  await page.reload();
  await settle(page);
  check('9 Anna\'s page says Fest is shared', /delar listan med 1 person/.test(await text(page, '[data-shopping-list-about]')), await text(page, '[data-shopping-list-about]'));

  // 10. Anna renames it; then deletes it, and it leaves Bo's page too.
  await page.click('[data-shopping-edit]');
  await page.waitForSelector('[data-shopping-list-dialog][open]');
  check('10 the dialog has the list\'s name and icon', await page.inputValue('#shopping-list-name') === 'Fest'
    && await page.locator('[data-list-icons] input:checked').getAttribute('value') === 'cake');
  await page.fill('#shopping-list-name', '');
  await page.click('[data-list-form] [type="submit"]');
  check('10 a list beside the first keeps a name', await page.locator('#shopping-list-name:invalid').count() === 1);
  await page.fill('#shopping-list-name', 'Kalas');
  await page.click('[data-list-form] [type="submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-shopping-list-dialog]').open);
  s = await state();
  check('10 the name is the new list\'s, not the first one\'s', s.extra['anna@example.se'][0]?.title === 'Kalas' && s.lists['anna@example.se'].title === 'Stugan'
    && s.extra['anna@example.se'][0].icon === 'cake' && s.lists['anna@example.se'].icon === 'house', { extra: s.extra, lists: s.lists });
  check('10 Bo\'s page takes the name', await until(bo, () => document.querySelector('#shopping-panel-title').textContent === 'Kalas'));
  await page.click('[data-shopping-delete]');
  // The page counts the people on the list again before it asks.
  await page.waitForSelector('[data-shopping-confirm][open]');
  check('10 deleting asks first, and says who else loses it', /också för den du delar den med/.test(await text(page, '[data-confirm-text]')), await text(page, '[data-confirm-text]'));
  await page.click('[data-confirm-ok]');
  await settle(page);
  s = await state();
  choices = await page.locator('[data-shopping-list-choice]').allTextContents();
  check('10 the list is deleted and the first one opens', s.extra['anna@example.se'].length === 0 && choices.length === 0
    && await text(page, '#shopping-panel-title') === 'Stugan' && /Kalas är borttagen/.test(await text(page, '[data-shopping-list-notice]')), { choices, notice: await text(page, '[data-shopping-list-notice]') });
  check('10 Bo loses it, and is told', await until(bo, () => document.querySelector('#shopping-panel-title').textContent === 'Din inköpslista')
    && /inte längre tillgång till Kalas/.test(await text(bo, '[data-shopping-list-notice]')), await text(bo, '[data-shopping-list-notice]'));

  // 11. Cilla, who has no account, opens a link in the same browser after Bo signs out, and creates an
  // account from it. The mail confirming it opens the site in a new tab, which has the invitation too.
  await page.click('[data-shopping-invite]');
  await page.click('[data-invite-form] [type="submit"]');
  await page.waitForFunction(() => document.querySelector('[data-invite-link]').value);
  const mailed = await page.inputValue('[data-invite-link]');
  await page.click('[data-members-close]');
  await bo.evaluate(() => window.restfestAccount.signOut());
  await bo.waitForURL(url => !url.pathname.endsWith('inkopslista.html'));
  await settle(bo);
  await bo.goto(mailed.replace(anna, boSite));
  await settle(bo);
  await bo.click('[data-invitation-actions] a');
  await bo.waitForURL(url => url.pathname.endsWith('logga-in.html'));
  await settle(bo);
  await bo.click('[data-email-open]');
  await bo.click('[data-email-part] [data-mode="skapa"]');
  await bo.fill('#auth-name', 'Cilla');
  await bo.fill('#auth-email', 'cilla@example.se');
  await bo.fill('#auth-password', 'hemligt123');
  await bo.click('[data-auth-submit]');
  await bo.waitForSelector('[data-auth-sent]:not([hidden])');
  const { link: confirmation } = await control({ confirm: 'cilla@example.se',
    link: { email: 'cilla@example.se', to: `${boSite}/logga-in.html?till=${encodeURIComponent('/inbjudan/')}` } });
  const mail = await bo.context().newPage();
  await mail.goto(confirmation);
  await mail.waitForURL(url => url.pathname.endsWith('/inbjudan/'));
  await settle(mail);
  check('11 the tab the mail opens shows the invitation, with no code in its address', mail.url() === `${boSite}/inbjudan/`
    && /Anna vill dela sin inköpslista ”Stugan” med dig/.test(await text(mail, '[data-invitation-text]')), [mail.url(), await text(mail, '[data-invitation-text]')]);
  check('11 the first tab comes to the invitation by itself', await until(bo, () => location.pathname.endsWith('/inbjudan/')
    && /vill dela sin inköpslista/.test(document.querySelector('[data-invitation-text]')?.textContent)), [bo.url(), await text(bo, '[data-invitation-text]')]);
  await mail.click('[data-invitation-actions] button');
  await mail.waitForURL(url => url.pathname.endsWith('inkopslista.html'));
  await settle(mail);
  s = await state();
  check('11 Cilla is on the list, and the invitation is spent', s.lists['anna@example.se'].members['cilla@example.se'] === 'viewer'
    && await mail.evaluate(() => localStorage.getItem('restfest-invitation')) === null, s.lists['anna@example.se'].members);
  if (bo.url().endsWith('/inbjudan/')) {
    await bo.click('[data-invitation-actions] button');
    await bo.waitForURL(url => url.pathname.endsWith('inkopslista.html'), { timeout: 5000 }).catch(() => {});
    check('11 "Gå med" in the other tab too just opens the list', bo.url().endsWith('inkopslista.html'), [bo.url(), await text(bo, '[data-invitation-text]')]);
  }
  await mail.goto(`${boSite}/inbjudan/`);
  await settle(mail);
  check('11 without a code, the page says to open the link again', /Öppna länken du fick igen/.test(await text(mail, '[data-invitation-text]')), await text(mail, '[data-invitation-text]'));
  await mail.goto(`${boSite}/inbjudan/#${'x'.repeat(21)}`);
  await settle(mail);
  check('11 a link cut short says so', /länken ofullständig/.test(await text(mail, '[data-invitation-text]')), await text(mail, '[data-invitation-text]'));
  await mail.close();
  await bo.close();
  return results;
}
