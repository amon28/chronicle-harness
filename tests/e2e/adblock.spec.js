import { test, expect } from './helpers.js';

// decision 533: "The browser tool in the harness. Can we add adblocking like brave browser"
const settingsNow = (app) =>
  app.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const q = r.result.transaction('kv').objectStore('kv').get('settings');
      q.onsuccess = () => res(q.result);
    };
  }));
const fakePhone = () => {
  globalThis.__adCalls = [];
  let ver = '';
  globalThis.__ocmBrowser = {
    open: async () => {},
    eval: async () => ({ value: '{}' }),
    close: async () => {},
    adblockState: async () => ({ ready: !!ver, version: ver }),
    adblockSet: async (o) => globalThis.__adCalls.push(['set', o]),
    adblockLoad: async (o) => (globalThis.__adCalls.push(['load', JSON.parse(o.json).counts]), (ver = o.version)),
  };
  // the lists as their makers would send them (a test never downloads from the internet)
  globalThis.__ocmAdHttp = async (url) => ({ status: 200, body: `[Adblock Plus 2.0]\n${'! comment\n'.repeat(25)}||ads-from-${url.split('/').pop().replace('.txt', '')}.example^\n##.ad-box` });
};

test('Settings › Tools & agent: the ad blocker – on by default, the lists, sites it is off for; the browser follows', async ({ app }) => {
  await app.addInitScript(fakePhone);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  // at start the phone's browser is told it is on, and gets the built-in list
  await expect.poll(() => app.evaluate(() => globalThis.__adCalls.map((c) => c[0]).join())).toBe('set,load');
  expect(await app.evaluate(() => globalThis.__adCalls[0][1])).toEqual({ on: true, off: [] });
  expect(await app.evaluate(() => globalThis.__adCalls[1][1].hosts)).toBeGreaterThan(100);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  await app.click('#adblock-box > summary');
  await expect(app.locator('#pref-adblock')).toBeChecked();
  const rows = app.locator('#adblock-lists .adlist-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText('EasyList');
  await expect(rows.first()).toContainText('not downloaded yet');
  expect(await rows.locator('.adlist-on').evaluateAll((l) => l.map((x) => x.checked))).toEqual([true, true, true, false]);
  // ↻ downloads the lists that are on, and the browser gets them
  await app.click('#adblock-update');
  await expect(rows.first()).toContainText(/min ago/);
  await expect(rows.nth(3)).toContainText('not downloaded yet'); // off: not downloaded
  await expect(app.locator('#adblock-status')).toContainText('hiding rules');
  expect(await app.evaluate(() => globalThis.__adCalls.filter((c) => c[0] === 'load').length)).toBe(2);
  // switched off for a site, one list off – Done
  await app.fill('#pref-ad-off', 'https://www.Example.com/page');
  await rows.nth(1).locator('.adlist-on').uncheck({ force: true });
  await app.click('#save-settings');
  await expect.poll(async () => (await settingsNow(app)).prefs.adOffSites).toBe('https://www.Example.com/page');
  const p = (await settingsNow(app)).prefs;
  expect(p.adLists).toEqual({ easylist: true, easyprivacy: false, cookies: true, annoyances: false });
  await expect.poll(() => app.evaluate(() => JSON.stringify(globalThis.__adCalls.filter((c) => c[0] === 'set').at(-1)[1]))).toBe(JSON.stringify({ on: true, off: ['example.com'] }));
  // off: the browser is told, nothing more is compiled
  const loads = await app.evaluate(() => globalThis.__adCalls.filter((c) => c[0] === 'load').length);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  await app.locator('#pref-adblock').uncheck({ force: true });
  await app.click('#save-settings');
  await expect.poll(() => app.evaluate(() => globalThis.__adCalls.filter((c) => c[0] === 'set').at(-1)[1].on)).toBe(false);
  expect(await app.evaluate(() => globalThis.__adCalls.filter((c) => c[0] === 'load').length)).toBe(loads);
});
