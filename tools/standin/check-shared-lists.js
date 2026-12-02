// Checks shared shopping lists in a browser, against the stand-in backend: an invitation link from the
// owner's dialog, signing in from it and joining, both people's changes reaching each other, naming
// the list, a role lowered to reading only, removal, and leaving. The two people are two hosts, localhost and 127.0.0.1,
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
  check('1 the own list says no one else sees it, and offers no list to choose', await page.locator('[data-shopping-list-picker]').isHidden()
    && /Bara du ser/.test(await text(page, '[data-shopping-list-about]')), await text(page, '[data-shopping-list-about]'));

  // 2. The invitation link.
  await page.click('[data-shopping-invite]');
  // The radio itself is hidden (sr-only): people click its label, which looks like a button.
  await page.click('[data-invite-form] label:has(input[value="editor"])');
  await page.click('[data-invite-form] [type="submit"]');
  await page.waitForFunction(() => document.querySelector('[data-invite-link]').value);
  const link = await page.inputValue('[data-invite-link]');
  check('2 the owner gets a link with the invitation in its fragment', /\/inbjudan\.html#i=[0-9a-f-]{36}&s=[A-Za-z0-9_-]{43}$/.test(link), link);
  const waiting = await page.locator('[data-invitations-list] li').count();
  check('2 the dialog lists the waiting invitation', waiting === 1, waiting);
  await page.click('[data-members-close]');

  // 3. Bo opens it signed out, signs in from it and joins.
  await bo.goto(link.replace(anna, boSite));
  await settle(bo);
  const hashGone = await bo.evaluate(() => location.hash === '' && Boolean(sessionStorage.getItem('restfest-invitation')));
  check('3 the secret leaves the address at once and is kept for the sign-in', hashGone, await bo.evaluate(() => location.href));
  check('3 signed out, the page asks Bo to sign in', /Logga in eller skapa ett konto/.test(await text(bo, '[data-invitation-text]')), await text(bo, '[data-invitation-text]'));
  await bo.click('[data-invitation-actions] a');
  await signIn(bo, 'bo@example.se');
  check('3 back on the invitation, Bo sees who invites him and what he may do', bo.url().endsWith('/inbjudan.html')
    && /Anna vill dela sin inköpslista med dig. Du kommer att kunna lägga till/.test(await text(bo, '[data-invitation-text]')), [bo.url(), await text(bo, '[data-invitation-text]')]);
  await bo.click('[data-invitation-actions] button');
  await bo.waitForURL(url => url.pathname.endsWith('inkopslista.html'));
  await settle(bo);
  const picker = await bo.locator('[data-shopping-list-choice]').allTextContents();
  const pressed = await text(bo, '[data-shopping-list-choice][aria-pressed="true"]');
  check('3 joined, Anna\'s list is open with Bo\'s own beside it', JSON.stringify(picker) === '["Din lista","Annas lista"]' && pressed === 'Annas lista'
    && await text(bo, '#shopping-panel-title') === 'Annas lista', { picker, pressed });
  check('3 Bo sees Anna\'s items', (await items(bo)).includes('2 l mjölk'), await items(bo));
  check('3 the invitation is spent', await bo.evaluate(() => sessionStorage.getItem('restfest-invitation')) === null);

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

  // 4. Anna names the list: both pages use the name, and a copy starts with it.
  await page.click('[data-shopping-rename]');
  await page.fill('[data-list-rename] [name="title"]', '  Stugan ');
  await page.click('[data-list-rename] [type="submit"]');
  await page.waitForSelector('[data-shopping-rename]');
  check('4 the owner names the list', await text(page, '#shopping-panel-title') === 'Stugan'
    && /Listan heter nu Stugan/.test(await text(page, '[data-shopping-list-notice]')), [await text(page, '#shopping-panel-title'), await text(page, '[data-shopping-list-notice]')]);
  check('4 and Bo\'s open page takes the name', await until(bo, () => document.querySelector('#shopping-panel-title').textContent === 'Stugan'
    && [...document.querySelectorAll('[data-shopping-list-choice]')].some(button => button.textContent === 'Stugan')));
  await page.click('[data-shopping-page-list] [data-shopping-share]');
  await page.waitForSelector('.shopping-share-dialog[open]');
  check('4 a copy of the list starts with its name', await page.inputValue('.shopping-share-dialog [name="title"]') === 'Stugan', await page.inputValue('.shopping-share-dialog [name="title"]'));
  await page.click('.shopping-share-dialog .dialog-close');

  // 5. Anna makes Bo a reader.
  await page.click('[data-shopping-invite]');
  await page.waitForSelector('[data-member-role]');
  check('5 the dialog shows Bo as an editor', await page.inputValue('[data-member-role]') === 'editor' && await text(page, '[data-members-list] .shopping-member-name') === 'Bo');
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
    && await bo.locator('[data-shopping-list-picker]').isHidden(), await text(bo, '[data-shopping-list-notice]'));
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
  await bo.close();
  return results;
}
