import { test, expect, send } from './helpers.js';

// Decision 745: what the app says is saved, done or kept is on the disk before it says so. (The kills themselves:
// research/bench/kills-745. Here the order of the writes is looked at, or the page loaded anew.)
test.use({ appSettings: { prefs: { tools: true } } });
const write = (path, content) => `DOCALLS ${JSON.stringify([['write_file', { path, content }]])}`;
const all = (app, store) =>
  app.evaluate((name) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const s = q.result.transaction(name).objectStore(name), k = s.getAllKeys(), v = s.getAll();
      v.onsuccess = () => (q.result.close(), res(k.result.map((x, i) => [x, v.result[i]?.data instanceof Uint8Array ? new TextDecoder().decode(v.result[i].data) : v.result[i]])));
    };
  }), store);
/** Every write to the chat database from here on, in its order: file:<name>=<text>, chat:<messages>[ undone], history. */
const watchWrites = (app) =>
  app.evaluate(() => {
    globalThis.__writes = [];
    const real = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v, key) {
      if (this.name === 'wsfiles') globalThis.__writes.push(`file:${key[1]}=${new TextDecoder().decode(v.data)}`);
      if (this.name === 'messages') globalThis.__writes.push(`chat:${v.length}${v.some((m) => m.checkpoint?.undone) ? ' undone' : ''}`);
      if (this.name === 'kv' && String(key).startsWith('git:')) globalThis.__writes.push('history');
      return real.call(this, v, key);
    };
  });
const writes = (app) => app.evaluate(() => globalThis.__writes);

test('a file a reply wrote is saved while you type on', async ({ app }) => {
  await send(app, write('a.txt', 'one'));
  await watchWrites(app); // (the save is due, and typing put it off by up to 15 s)
  await app.focus('#input');
  for (let i = 0; i < 12; i++) await app.keyboard.press('x', { delay: 100 }), await app.waitForTimeout(100);
  expect((await all(app, 'wsfiles')).map(([, v]) => v)).toEqual(['one']);
});
test('a big one waits for a pause in your typing, but not once the app is out of sight', async ({ app }) => {
  await app.setInputFiles('#file-input', { name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(5 * 1024 * 1024, 1) });
  await expect(app.locator('#attachments')).toContainText('big.bin');
  await send(app, 'here');
  // the one you send goes before the chat that names it
  await expect.poll(async () => (await all(app, 'wsfiles')).length).toBe(1);
  await app.evaluate(() => void setInterval(() => document.querySelector('#input').dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true })), 100));
  await app.fill('#input', `DOCALLS ${JSON.stringify([['run_script', { code: 'await tools.write_file({ path: "made.txt", content: "zzzz zzz\\n".repeat(500000) });' }]])}`);
  await app.click('#send-btn');
  await app.waitForFunction(() => document.querySelectorAll('.msg.assistant .msg-actions').length === 2 && !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await app.waitForTimeout(1500);
  const waits = (await all(app, 'wsfiles')).length;
  await app.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(async () => (await all(app, 'wsfiles')).length, { timeout: 2500 }).toBe(2);
  expect(waits).toBe(1);
});
test('Undo and Rewind: the files go back on the disk before the chat says so', async ({ app }) => {
  for (const t of ['one', 'two', 'three']) await send(app, write('a.txt', t));
  await app.waitForTimeout(2500);
  await watchWrites(app);
  app.on('dialog', (d) => d.accept());
  await app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo' }).click();
  await expect.poll(() => writes(app)).toContain('chat:6 undone');
  expect((await writes(app)).slice(0, 2)).toEqual(['file:a.txt=two', 'chat:6 undone']);
  await app.waitForTimeout(500);
  await app.evaluate(() => (globalThis.__writes.length = 0));
  await app.locator('.msg.user').nth(1).locator('.act-more').click();
  await app.click('#mm-rewind');
  await app.click('#mm-rewind-both');
  await expect.poll(() => writes(app)).toContain('chat:2');
  expect((await writes(app)).slice(0, 2)).toEqual(['file:a.txt=one', 'chat:2']);
});
test('Git › Restore: the files before the history that has them', async ({ app }) => {
  await send(app, write('a.txt', 'one'));
  await app.click('#files-btn');
  await app.click('#git-box summary');
  await app.check('#git-auto');
  await expect(app.locator('#git-log .git-row')).toHaveCount(1);
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, write('a.txt', 'two'));
  await app.waitForTimeout(2500);
  await app.click('#files-btn');
  await expect(app.locator('#git-log .git-row')).toHaveCount(2);
  await watchWrites(app);
  app.once('dialog', (d) => d.accept());
  await app.locator('#git-log .git-row').nth(1).locator('.act').click();
  await expect.poll(() => writes(app)).toContain('history');
  expect((await writes(app)).slice(0, 2)).toEqual(['file:a.txt=one', 'history']);
});
test('“Keep it” on a temporary chat holds when the app is killed right after it', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await send(app, 'worth keeping');
  const list = await app.evaluate(() => localStorage.getItem('tempChats'));
  expect(JSON.parse(list)).toHaveLength(1);
  await app.click('#temp-keep');
  await expect.poll(async () => (await all(app, 'conversations')).length).toBe(1);
  // the browser part writes localStorage to the disk seconds late: the next start finds the list as it was
  await app.evaluate((l) => localStorage.setItem('tempChats', l), list);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(() => app.evaluate(() => localStorage.getItem('tempChats')), { timeout: 8000 }).toBeNull();
  await app.waitForTimeout(500);
  expect(await all(app, 'conversations')).toHaveLength(1);
});
test('a one-time quiet check the app was closed in runs once more, and only once', async ({ app }) => {
  test.setTimeout(120000);
  await send(app, 'hello');
  await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction(['conversations', 'kv'], 'readwrite'), o = t.objectStore('conversations');
      o.getAll().onsuccess = (e) => o.put({ ...e.target.result[0], schedules: [{ id: 'st_once', prompt: 'SLOWTOOL is the parcel here?', next: Date.now(), quiet: true, created: Date.now() }] });
      t.oncomplete = () => (q.result.close(), res());
    };
  }));
  const begun = () => expect.poll(async () => JSON.stringify(await all(app, 'messages')).includes('st_once'), { timeout: 30000 }).toBe(true);
  const conv = async () => (await all(app, 'conversations'))[0][1];
  const again = async () => (await app.reload(), await app.waitForSelector('body[data-ready="1"]'));
  await again();
  await begun();
  await again(); // closed in it
  await begun(); // it was gone for good
  await again(); // …and once more
  await expect.poll(async () => (await conv()).schedDone?.map((x) => x.result), { timeout: 30000 }).toEqual(['the app was closed while it ran, twice']);
  expect((await conv()).schedules).toEqual([]);
  expect((await conv()).schedGoing).toBeUndefined();
});
