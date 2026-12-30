import { test, expect, send } from './helpers.js';

// Decision 756: Chromium closes the app's database after a save that met a phone without a byte left. The numbers and the closing are made up here
// (real ones: research/bench/kills-745/closed756.mjs).
const watch = (page) => page.addInitScript(() => {
  if (globalThis.origin === 'null') return; // (a sandboxed frame)
  const real = IDBFactory.prototype.open, all = (globalThis.__dbs = []);
  IDBFactory.prototype.open = function (...a) { const r = real.apply(this, a); r.addEventListener('success', () => all.push(r.result)); return r; };
  /** All its connections are closed, as Chromium does it. */
  globalThis.__shut = () => { for (const d of all.splice(0)) (d.close(), d.dispatchEvent(new Event('close'))); };
  if (sessionStorage.__free) globalThis.__ocmModelStore = { free: async () => ({ freeBytes: sessionStorage.__free * 1048576 }) };
});
const free = async (app, mb) => {
  await app.evaluate((mb) => { sessionStorage.__free = mb; globalThis.__ocmModelStore = { free: async () => ({ freeBytes: sessionStorage.__free * 1048576 }) }; document.dispatchEvent(new Event('visibilitychange')); }, mb);
  await app.waitForTimeout(300);
};
const start = async (app) => { await watch(app); await app.reload(); await app.waitForSelector('body[data-ready="1"]'); };
const chats = (app) => app.evaluate(() => new Promise((res) => { globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result.map((c) => c.messages.map((m) => m.content).join('|')).join()); }));
const kv = (app) => app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const s = q.result.transaction('kv').objectStore('kv'), k = s.getAllKeys(), v = s.getAll(); v.onsuccess = () => (q.result.close(), res(Object.fromEntries(k.result.map((x, i) => [x, v.result[i]])))); }; }));
const mark = (app) => app.evaluate(() => localStorage.getItem('ocm_logtorn'));

test('the database was closed under the app: it is opened again once there is room, and what you wrote meanwhile is saved', async ({ app }) => {
  await start(app);
  await free(app, 900);
  await send(app, 'before');
  await free(app, 5);
  await app.evaluate(() => globalThis.__shut());
  await send(app, 'while it was full');
  await app.fill('#input', 'a draft');
  await app.waitForTimeout(1500);
  expect(await chats(app)).not.toContain('while it was full');
  expect(await mark(app)).toBe('torn');
  await free(app, 900);
  await expect.poll(() => chats(app), { timeout: 15000 }).toContain('while it was full');
  await expect.poll(async () => JSON.stringify((await kv(app)).unsent)).toContain('a draft');
  expect(await mark(app)).toBe(null);
  expect(Object.keys(await kv(app)).filter((k) => k.startsWith('junk'))).toEqual([]);
  await send(app, 'and after it');
  await expect.poll(() => chats(app)).toContain('and after it');
});
test('closed before there was room: nothing is written until the next start has seen to the log', async ({ app }) => {
  await start(app);
  await send(app, 'before');
  await free(app, 25);
  await app.evaluate(() => globalThis.__shut());
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(800);
  expect(await chats(app)).toContain('before');
  await app.evaluate(async () => { const { value } = await new Promise((r) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('settings'); g.onsuccess = () => r({ value: g.result }); }; }); globalThis.__was = JSON.stringify(value); });
  await send(app, 'on the full phone');
  expect(await chats(app)).not.toContain('on the full phone');
  expect(await mark(app)).toBe('torn');
  await free(app, 900);
  await expect.poll(() => chats(app), { timeout: 15000 }).toContain('on the full phone');
  expect(await mark(app)).toBe(null);
});
test('the database was thrown away while the app ran: the settings and the chats that were open are saved again, and it says what is gone', async ({ app }) => {
  const said = [];
  app.on('dialog', (d) => (said.push(d.message()), d.accept()));
  await start(app);
  await free(app, 900);
  await send(app, 'the open one');
  // one more, that this page has not read
  await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction(['conversations', 'messages', 'kv'], 'readwrite'); for (const i of [1, 2, 3, 4, 5, 6, 7, 8]) { t.objectStore('conversations').put({ id: 'other' + i, title: 'other ' + i, createdAt: 1, updatedAt: i, personaId: 'general', split: 1 }); t.objectStore('messages').put([{ role: 'user', content: 'not read ' + i }], 'other' + i); } const g = t.objectStore('kv').get('settings'); g.onsuccess = () => t.objectStore('kv').put({ ...g.result, memories: [{ id: 'm1', text: 'the lighthouse burns oil' }] }, 'settings'); t.oncomplete = () => (q.result.close(), res()); }; }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('.conv-item', { hasText: 'the open one' }).click();
  await expect(app.locator('.msg.user')).toContainText('the open one');
  await app.evaluate(() => { globalThis.__same = true; document.dispatchEvent(new Event('visibilitychange')); });
  await Promise.all([
    app.waitForEvent('load', { timeout: 20000 }),
    app.evaluate(() => new Promise((res) => { sessionStorage.__free = 5; const all = [...globalThis.__dbs]; for (const d of globalThis.__dbs.splice(0)) d.close(); const q = indexedDB.deleteDatabase('chronicle'); q.onsuccess = () => { for (const d of all) d.dispatchEvent(new Event('close')); sessionStorage.__free = 900; document.dispatchEvent(new Event('visibilitychange')); res(); }; })),
  ]);
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(3000);
  await expect.poll(() => said.length, { timeout: 15000 }).toBe(1);
  expect(said[0]).toMatch(/Your settings, your characters and (all 9|\d of the 9) chats could be saved again\./);
  expect(await chats(app)).toContain('the open one');
  expect(JSON.stringify((await kv(app)).settings)).toContain('the lighthouse burns oil');
});
