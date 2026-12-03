// Checks Namn, Kön and Ålder on profil.html in a browser, against the stand-in backend: what's saved,
// what's refused and where the problem shows, and that the dropdown's answers don't look greyed out.
// supabase/migrations/…_profile_gender_age.sql; README.md, "Supabase and AI features".
//
// Like check-account-pages.js, a function for the Playwright tool (browser_run_code_unsafe with this
// file), not a script for node. Start the stand-in (tools/standin/server.mjs) and serve a build made
// against it on port 8765, as tools/standin/server.mjs says at its top. It answers {name: 'ok'} or
// {name: {FAIL: what it saw}}.
async (page) => {
  const site = 'http://localhost:8765';
  const api = 'http://localhost:54399';
  const control = async body => (await page.request.post(`${api}/__control`, { data: body })).json();
  const profile = async () => Object.values((await (await page.request.get(`${api}/__state`)).json()).profiles)[0];
  const results = {};
  const check = (name, ok, detail) => { results[name] = ok ? 'ok' : { FAIL: detail }; };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const open = async () => {
    await page.reload();
    await page.waitForSelector('[data-profile-form]:not([hidden])');
  };
  const save = async () => {
    await page.click('.profile-save button[type=submit]');
    await page.waitForTimeout(600);
  };

  await control({ reset: true, users: [{ email: 'alder@example.se', password: 'hemligt-lösen-1', confirmed: true }] });
  const { link } = await control({ link: { email: 'alder@example.se', to: `${site}/profil.html`, type: 'magiclink' } });
  await page.setViewportSize({ width: 375, height: 800 });
  // A sign-in left from an earlier run belongs to a user the reset has removed, and the offline
  // worker would serve that run's scripts and styles.
  await page.goto(`${site}/offline.html`);
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
    for (const key of await caches.keys()) await caches.delete(key);
  });
  await page.goto(link);
  // A first sign-in may go on to the recipe book; the profile is opened from there.
  await page.waitForLoadState('networkidle');
  await page.goto(`${site}/profil.html`);
  await page.waitForSelector('[data-profile-form]:not([hidden])');

  // Saved as a birth year, shown again as the age, and cleared to null.
  await page.selectOption('#profile-gender', 'woman');
  await page.fill('#profile-age', '36');
  await save();
  let row = await profile();
  check('1 Kön and Ålder are saved, the age as a birth year',
    row.gender === 'woman' && row.birth_year === new Date().getFullYear() - 36, row);
  await open();
  check('2 the saved age and gender show again',
    (await page.inputValue('#profile-age')) === '36' && (await page.inputValue('#profile-gender')) === 'woman');
  await page.selectOption('#profile-gender', '');
  await page.fill('#profile-age', '');
  await save();
  row = await profile();
  check('3 clearing them saves null', row.gender === null && row.birth_year === null, row);

  // An age the form doesn't take: nothing saved, and the problem shows beside the field, where the
  // keyboard goes, not at the bottom of the form, out of sight on a phone.
  for (const typed of ['200', '12', '3e', '34,5']) {
    await page.fill('#profile-age', '');
    await page.focus('#profile-age');
    await page.keyboard.type(typed);
    await save();
    const seen = await page.evaluate(() => {
      const field = document.querySelector('#profile-age');
      const ids = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      const box = ids.map(id => document.getElementById(id)).find(element => element?.getAttribute('role') === 'alert');
      const rect = box?.getBoundingClientRect();
      return {
        text: box?.textContent ?? null,
        inPanel: Boolean(box?.closest('.profile-about-panel')),
        onScreen: Boolean(rect && !box.hidden && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight),
        focused: document.activeElement === field,
        invalid: field.getAttribute('aria-invalid'),
      };
    });
    check(`4 "${typed}" is refused beside the field`,
      /mellan 13 och 110 år/.test(seen.text ?? '') && seen.inPanel && seen.onScreen && seen.focused && seen.invalid === 'true', seen);
    check(`5 "${typed}" saves nothing`, (await profile()).birth_year === null);
  }
  await page.fill('#profile-age', '70');
  await save();
  const fixed = await page.evaluate(() => ({
    describedBy: document.querySelector('#profile-age').getAttribute('aria-describedby'),
    shown: [...document.querySelectorAll('.profile-about-panel [role=alert]')].filter(box => !box.hidden).length,
  }));
  check('6 a good age takes the problem away', (await profile()).birth_year === new Date().getFullYear() - 70 && !fixed.describedBy && fixed.shown === 0, fixed);

  // "Välj" is grey like a placeholder; the answers in the open list are not.
  await page.selectOption('#profile-gender', '');
  const colours = await page.evaluate(() => ({
    select: getComputedStyle(document.querySelector('#profile-gender')).color,
    option: getComputedStyle(document.querySelector('#profile-gender option[value="woman"]')).color,
    text: getComputedStyle(document.querySelector('#profile-name')).color,
  }));
  check('7 the answers are not greyed while Välj is chosen', colours.option === colours.text && colours.select !== colours.text, colours);

  return results;
}
