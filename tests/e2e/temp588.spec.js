import { test, expect, send } from './helpers.js';

const waitIdle = (app) => expect(app.locator('.msg.assistant').last().locator('[aria-label="More"]')).toBeVisible({ timeout: 10000 });
const stored = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction(['conversations', 'workspaces']);
          const a = t.objectStore('conversations').getAllKeys();
          const b = t.objectStore('workspaces').getAllKeys();
          t.oncomplete = () => res({ chats: a.result, files: b.result });
        };
      }),
  );
const temp = async (app) => {
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await expect(app.locator('#temp-bar')).toBeVisible();
};
test.describe('a temporary chat', () => {
  test.use({ appSettings: { prefs: { tools: true, toolWeb: false, toolPython: false, autoTitle: false } } });
  test('works over several messages, is never saved, and is gone with its files when you leave it', async ({ app }) => {
    const before = await stored(app);
    await temp(app);
    await send(app, 'one\nDOCALLS [["write_file",{"path":"note.txt","content":"hi"}]]');
    await waitIdle(app);
    await send(app, 'two');
    await waitIdle(app);
    await expect(app.locator('.msg.user')).toHaveCount(2);
    await expect.poll(async () => (await stored(app)).files.length).toBeGreaterThan(before.files.length);
    expect((await stored(app)).chats).toEqual(before.chats);
    await app.click('#menu-btn');
    await expect(app.locator('#conv-list .conv-item')).toHaveCount(before.chats.length);
    await app.click('#drawer-new');
    await expect(app.locator('#temp-bar')).toBeHidden();
    await expect.poll(() => stored(app)).toEqual(before);
    // an ordinary chat is saved as always
    await send(app, 'three');
    await waitIdle(app);
    await expect.poll(async () => (await stored(app)).chats.length).toBe(before.chats.length + 1);
  });
  test('Keep it: an ordinary chat from then on', async ({ app }) => {
    await temp(app);
    await send(app, 'worth keeping');
    await waitIdle(app);
    await app.click('#temp-keep');
    await expect(app.locator('#temp-bar')).toBeHidden();
    await expect.poll(async () => (await stored(app)).chats.length).toBe(1);
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await app.waitForTimeout(300);
    expect((await stored(app)).chats).toHaveLength(1);
  });
  test('closed by the phone: its files are cleared at the next start', async ({ app }) => {
    await temp(app);
    await send(app, 'one\nDOCALLS [["write_file",{"path":"note.txt","content":"hi"}]]');
    await waitIdle(app);
    await expect.poll(async () => (await stored(app)).files.length).toBeGreaterThan(0);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await expect.poll(async () => stored(app), { timeout: 9000 }).toEqual({ chats: [], files: [] });
  });
});
test('bookmarks: marked in the message menu, found in the drawer, opened at the message, removed', async ({ app }) => {
  await send(app, 'the first chat');
  await waitIdle(app);
  await app.locator('.msg.assistant').last().locator('[aria-label="More"]').click();
  await app.click('#mm-star');
  await expect(app.locator('.msg.assistant.starred')).toHaveCount(1);
  await app.reload(); // kept, and found though the chat has not been opened
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await app.click('#menu-btn');
  await app.click('#open-marks');
  await expect(app.locator('.mark-row')).toHaveCount(1);
  await app.click('.mark-row .search-hit-item');
  await expect(app.locator('.msg.user')).toContainText('the first chat');
  await expect(app.locator('.msg.assistant.starred')).toHaveClass(/flash/);
  await app.click('#menu-btn');
  await app.click('#open-marks');
  await app.click('.mark-row [aria-label="Remove the bookmark"]');
  await expect(app.locator('.mark-row')).toHaveCount(0);
  await expect(app.locator('.msg.starred')).toHaveCount(0);
});
test('mods: a newer version at its link is found, shown, and installed only through the install screen', async ({ app }) => {
  let version = '1.0.0';
  let perms = [];
  await app.route('https://mods.example/dice.js', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'text/javascript', body: `/* @mod ${JSON.stringify({ id: 'dice-x', name: 'Dice X', version, description: 'd', permissions: perms })} */\napp.log('v${version}');` }));
  const open = () => app.evaluate(() => (document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()), document.querySelector('#open-mods').click()));
  await open();
  await app.evaluate(() => (document.querySelector('#mod-link').closest('details').open = true));
  await app.fill('#mod-link', 'https://mods.example/dice.js');
  await app.click('#mod-link-go');
  await app.click('#mi-go');
  await expect(app.locator('#mod-list')).toContainText('v1.0.0');
  await app.click('#mod-check');
  await expect(app.locator('#toast')).toContainText('No newer versions');
  version = '1.10.0';
  perms = ['send'];
  await app.click('#mod-check');
  await expect(app.locator('.mod-new')).toHaveText('v1.10.0 is out');
  await expect(app.locator('#mod-install-sheet')).not.toHaveClass(/open/); // looking installs nothing
  await app.locator('#mod-list summary').first().click();
  await app.click('text=Update to v1.10.0');
  await expect(app.locator('#mi-perms .new')).toHaveCount(1);
  await app.click('#mi-go');
  await expect(app.locator('.mod-new')).toHaveCount(0);
  await expect(app.locator('#mod-list')).toContainText('v1.10.0');
});

// ---------- decision 596 ----------
test('what was typed in a temporary chat goes with it', async ({ app }) => {
  await send(app, 'an ordinary chat');
  await waitIdle(app);
  await app.fill('#input', 'its own draft');
  await temp(app);
  await expect(app.locator('#input')).toHaveValue('');
  await app.fill('#input', 'a secret');
  await app.waitForTimeout(1000); // drafts are saved after 0.8 s
  expect(await app.evaluate(() => localStorage.getItem('ocm_draft'))).toBe(null);
  await app.click('#menu-btn');
  await app.click('#conv-list .conv-item >> nth=0');
  await expect(app.locator('#input')).toHaveValue('its own draft');
  await temp(app);
  await app.fill('#input', 'a secret');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('#input')).toHaveValue('');
});
test('a bookmark far up opens there; one on a version you retried away is found, and shown again', async ({ app }) => {
  const t = Date.now();
  await app.evaluate(async (t) => {
    const messages = Array.from({ length: 80 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `line ${i}`, at: t + i, ...(i === 5 ? { star: t } : {}) }));
    const db = await new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => res(r.result); });
    await new Promise((res) => { const x = db.transaction('conversations', 'readwrite'); x.objectStore('conversations').put({ id: 'long1', title: 'A long one', createdAt: t, updatedAt: t, messages }); x.oncomplete = res; });
  }, t);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-marks');
  await app.click('.mark-row .search-hit-item');
  await expect(app.locator('.msg[data-mi="5"]')).toHaveClass(/flash/);
  await expect(app.locator('.msg[data-mi="5"]')).toBeInViewport();
  // the last reply marked, then asked again
  await app.evaluate(() => document.querySelector('.msg[data-mi="79"] [aria-label="More"]').click());
  await app.click('#mm-star');
  await app.evaluate(() => document.querySelector('.msg[data-mi="79"] :is([aria-label*="egenerate"], [title*="egenerate"], [aria-label*="etry"], [title*="etry"])').click());
  await expect(app.locator('.msg[data-mi="79"]')).not.toContainText('line 79');
  await waitIdle(app);
  await expect(app.locator('.msg[data-mi="79"]')).not.toHaveClass(/starred/);
  await app.click('#menu-btn');
  await app.click('#open-marks');
  await app.click('.mark-row:has-text("line 79") .search-hit-item');
  await expect(app.locator('.msg[data-mi="79"]')).toContainText('line 79');
  await expect(app.locator('.msg[data-mi="79"]')).toHaveClass(/starred/);
});
test.describe('tools off', () => {
  test.use({ appSettings: { prefs: { tools: false } } });
  test('a model that calls a tool all the same is told, and the reply goes on', async ({ app }) => {
    await send(app, 'STEPSTHENTEXT');
    await waitIdle(app);
    await expect(app.locator('.msg.assistant').last()).toContainText('Answer paragraph 39');
    await expect(app.locator('.msg.assistant').last()).not.toContainText('Cannot read');
  });
});
