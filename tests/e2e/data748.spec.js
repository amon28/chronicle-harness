import { test, expect } from './helpers.js';

// Settings › Data (decision 748): what is used most comes first, and the speed switches wait in one closed box at the end.
const fake = () => {
  globalThis.__ocmPhoneFolder = { pick: async () => null, list: async () => ({ entries: [] }), read: async () => ({ base64: '' }) };
  globalThis.__ocmLock = { state: async () => ({ possible: true, on: false, after: 60000, secret: true, locked: false }), set: async () => ({}), ask: async () => ({ ok: true }), chat: async () => {}, addListener: async () => ({ remove() {} }) };
};
const settings = (app) => app.evaluate(() => document.querySelector('#open-settings').click());
const stored = (app) => app.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('speed:'))));

test('Settings › Data: the order, the box of speed switches, and the search that opens it', async ({ app }) => {
  await app.addInitScript(fake);
  await app.evaluate(() => {
    localStorage.setItem('speed:files-by-size', '0'); // set by hand, not at its default
    localStorage.setItem('speed:cache-prefix', '1');
    localStorage.setItem('speed:keep-math', '1'); // by hand too, as it is by default
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await settings(app);
  await app.click('.set-item[data-page="data"]');

  // the order, top to bottom
  const at = await app.evaluate(() =>
    ['#backup-export', '#backup-status', '#ab-pick', '#backup-import', '#st-import', '#move-export', '#lock-on', '#storage-show', '#open-usage', '#update-check', '#clear-all', '#speed-box'].map((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [s, r.height > 0, r.top];
    }),
  );
  expect(at.filter(([, shown]) => !shown)).toEqual([]);
  expect(at.map(([s]) => s)).toEqual([...at].sort((a, b) => a[2] - b[2]).map(([s]) => s));
  await expect(app.locator('#ab-pick')).toBeInViewport(); // without scrolling

  // closed, with its line, and nothing built yet
  const box = app.locator('#speed-box');
  const row = (id) => app.locator(`#speed-list .toggle:has([data-speed="${id}"])`);
  await expect(box).not.toHaveAttribute('open');
  await expect(app.locator('#speed-sum')).toHaveText(/^2 of \d+ are not at their default$/);
  await expect(app.locator('#speed-list > *')).toHaveCount(0);

  // open: by subject, and those that were changed say so
  await app.click('#speed-box > summary');
  const n = Number((await app.locator('#speed-sum').textContent()).match(/of (\d+)/)[1]);
  await expect(app.locator('#speed-list [data-speed]')).toHaveCount(n);
  await expect(app.locator('#speed-list .speed-group:visible .label')).toHaveText([/Chats/, /Files/, /Models/, /Voice/, /Agents/]);
  await expect(app.locator('#speed-list .speed-changed:visible')).toHaveCount(2);
  await expect(row('files-by-size').locator('.speed-changed')).toHaveText('changed: on by default');
  // the box's own search
  await app.fill('#speed-search', '100 mb of the');
  await expect(app.locator('#speed-list .toggle:visible')).toHaveCount(1);
  await expect(app.locator('#speed-list .speed-group:visible')).toHaveCount(1);
  await expect(row('files-by-size')).toBeVisible();
  await app.fill('#speed-search', 'zzqx');
  await expect(app.locator('#speed-list')).toContainText('Nothing found');
  await expect(app.locator('#speed-list .toggle:visible')).toHaveCount(0);

  // the search of Settings: opens the box at the switch, also with other words left in the box's own search
  await app.click('#set-back');
  await app.fill('#set-search', 'take old messages off');
  const hit = app.locator('#set-results .set-result', { hasText: 'Take old messages off the page when you are back at the end of a chat' });
  await expect(hit).toHaveCount(1);
  await expect(hit).toContainText('Data › Speed switches (advanced)');
  await hit.click();
  await expect(app.locator('#speed-list .set-flash')).toHaveCount(1);
  await expect(row('trim-top')).toBeInViewport();
  // as long as Settings is open the box stays open; opened anew it is closed, and the search finds it from there too
  await app.click('#set-back');
  await app.fill('#set-search', '');
  await app.click('.set-item[data-page="data"]');
  await expect(box).toHaveAttribute('open', '');
  await app.evaluate(() => document.querySelector('#settings-sheet [data-close]').click());
  await settings(app);
  await expect(box).not.toHaveAttribute('open');
  await app.fill('#set-search', 'files in memory');
  await app.locator('#set-results .set-result', { hasText: 'Keep at most about 100 MB of the chats’ files in memory' }).click();
  await expect(row('files-by-size')).toBeInViewport();

  // back to defaults: asked, and only what was not at its default goes
  const asked = app.locator('#choose-sheet.open');
  await app.click('#speed-reset');
  await expect(asked).toContainText('Set 2 speed switches back to their defaults?');
  await expect(asked).toContainText('“Keep at most about 100 MB of the chats’ files in memory”');
  await asked.getByText('Cancel').click();
  expect(await stored(app)).toEqual({ 'speed:files-by-size': '0', 'speed:cache-prefix': '1', 'speed:keep-math': '1' });
  await app.click('#speed-reset');
  await asked.getByText('Back to defaults').click();
  await expect(app.locator('#speed-sum')).toHaveText(`All ${n} are at their default`);
  expect(await stored(app)).toEqual({ 'speed:keep-math': '1' });
  await expect(row('files-by-size').locator('input')).toBeChecked();
  await expect(row('cache-prefix').locator('input')).not.toBeChecked();
  await expect(app.locator('#speed-reset')).toBeDisabled();
  await row('files-by-size').locator('input').uncheck();
  await expect(app.locator('#speed-sum')).toHaveText(`1 of ${n} is not at its default`);
  expect((await stored(app))['speed:files-by-size']).toBe('0');
});

// what a review of 748 looked at: each switch by its name, the assistant's way in, and the switch Android keeps too
test.describe('with the app tools on', () => {
  test.use({ appSettings: { prefs: { tools: true, toolCreate: true } } });
  test('speed switches: the search finds every one, the assistant can open the box at one, Faster Linux goes back as a tap would', async ({ app }) => {
    await app.addInitScript(() => {
      globalThis.__modes = [];
      globalThis.__ocmShell = { status: async () => ({ installed: false, seccomp: localStorage.getItem('speed:proot-seccomp') !== '0' }), exec: async () => ({ code: 0, output: '' }), kill: async () => ({}), prootMode: async (o) => (globalThis.__modes.push(o.on), { state: 'new' }) };
    });
    await app.evaluate(() => (localStorage.setItem('speed:proot-seccomp', '0'), localStorage.setItem('speed:call-order', '0')));
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');

    // app_settings: shows the switch, changes nothing
    await app.fill('#input', `DOCALLS ${JSON.stringify([['app_settings', { action: 'open', id: 'Keep drawn formulas while a reply is written' }]])}`);
    await app.click('#send-btn');
    await expect(app.locator('#speed-box')).toHaveAttribute('open', '');
    await expect(app.locator('#speed-list .toggle:has([data-speed="keep-math"])')).toBeInViewport();
    expect(await stored(app)).toEqual({ 'speed:proot-seccomp': '0', 'speed:call-order': '0' });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));

    // each switch by its own name, from the closed box
    const all = await app.evaluate(() => [...document.querySelectorAll('#speed-list [data-speed]')].map((b) => [b.dataset.speed, (b.getAttribute('aria-label') || b.nextElementSibling.firstChild.textContent).trim()]));
    expect(all.length).toBeGreaterThan(24); // Faster Linux too
    await app.evaluate(() => document.querySelector('#settings-sheet [data-close]').click());
    await settings(app);
    const lost = await app.evaluate((list) => {
      const q = document.querySelector('#set-search');
      return list.filter(([, name]) => {
        q.value = name;
        q.dispatchEvent(new Event('input', { bubbles: true }));
        return ![...document.querySelectorAll('#set-results .set-result b')].some((b) => b.textContent === name.slice(0, 90).trim() || b.textContent === name.slice(0, 90));
      });
    }, all);
    expect(lost).toEqual([]);

    // a changed switch with a hint says so to TalkBack
    await app.fill('#set-search', 'Faster Linux');
    await app.locator('#set-results .set-result', { hasText: 'Faster Linux' }).first().click();
    const linux = app.locator('[data-speed="proot-seccomp"]');
    await expect(linux).toHaveAccessibleDescription(/changed: on by default/);
    // the keyboard shuts and opens the box
    await app.focus('#speed-box > summary');
    await app.keyboard.press('Enter');
    await expect(app.locator('#speed-box')).not.toHaveAttribute('open');
    await app.keyboard.press('Enter');
    await expect(linux).toBeVisible();

    await app.evaluate(() => (globalThis.__modes.length = 0));
    await app.click('#speed-reset');
    await app.locator('#choose-sheet.open').getByText('Back to defaults').click();
    await expect(linux).toBeChecked();
    await expect(linux).not.toHaveAccessibleDescription(/changed/);
    expect(await app.evaluate(() => globalThis.__modes)).toEqual([true]);
    expect(await stored(app)).toEqual({});
  });
});
