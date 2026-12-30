import { zipSync, strToU8 } from 'fflate';
import { test, expect } from './helpers.js';

// Decision 751: does a backup fit on the phone? Asked before a restore changes anything, and while it runs. The free number is made up.
const MB = 1 << 20;
const chat = (id, text, updatedAt) => ({ id, title: id, createdAt: 1, updatedAt, personaId: 'general', messages: [{ role: 'user', content: text }] });
const news = [chat('ff1', 'from the other phone', 9e12), chat('n1', 'one', 5), chat('n2', 'two', 5), chat('n3', 'three', 5)];
const file = new Uint8Array(3 * MB).map((_, i) => (i * 7919) ^ (i >> 5));
const backup = { name: 'b.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', version: 1, exportedAt: new Date().toISOString(), settings: { personas: [], memories: [] }, conversations: news })), ...Object.fromEntries(['n1', 'n2', 'n3'].map((id) => [`workspaces/${id}/f.bin`, [file, { level: 0 }]])) })) };
/** All chats, messages, files and settings that are in the database. */
const all = (app) => app.evaluate(() => new Promise((res) => {
  const q = indexedDB.open('chronicle');
  q.onsuccess = () => {
    const t = q.result.transaction(['conversations', 'messages', 'workspaces', 'wsfiles', 'kv']), out = {};
    for (const n of t.objectStoreNames) {
      const s = t.objectStore(n), k = s.getAllKeys(), v = s.getAll();
      v.onsuccess = () => (out[n] = k.result.map((x, i) => [String(x), n === 'wsfiles' ? v.result[i].data.length : JSON.stringify(v.result[i])]));
    }
    t.oncomplete = () => (q.result.close(), res(out));
  };
}));
/** …once the app's own saves after its start are over. */
const settled = async (app) => { for (let was = null; ; ) { const now = await all(app); if (JSON.stringify(now) === was) return now; was = JSON.stringify(now); await app.waitForTimeout(1500); } };
const ids = async (app) => (await all(app)).conversations.map(([k]) => k).filter((k) => /^(ff|n)\d/.test(k)).join(' ');
const free = (app, ...mb) => app.evaluate((l) => { let i = 0; globalThis.__ocmModelStore = { free: async () => { const n = l[Math.min(i++, l.length - 1)]; if (n === null) throw new Error('no answer'); return { freeBytes: n * 1048576 }; } }; }, mb);
/** …and the app has asked, as it does when it comes back to the screen. */
const full = async (app, mb) => (await free(app, mb), await app.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))), await app.waitForTimeout(300));
async function open(app) {
  await app.evaluate((cs) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => { const t = r.result.transaction('conversations', 'readwrite'); cs.forEach((c) => t.objectStore('conversations').put(c)); t.oncomplete = () => (r.result.close(), res()); };
  }), [chat('ff1', 'old', 1), chat('ff2', 'only here', 1)]);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.setInputFiles('#backup-file', backup);
  await expect(app.locator('#restore-merge')).toBeVisible();
}
const dialogs = (app, yes = () => true) => { const said = []; app.on('dialog', (d) => (said.push(d.message()), (yes(d.message()) ? d.accept() : d.dismiss()).catch(() => {}))); return said; };

test('too little room: Merge and Replace say so, and nothing on the phone is changed', async ({ app }) => {
  await open(app);
  const said = dialogs(app);
  await app.evaluate(() => (globalThis.__same = true));
  const before = await settled(app);
  await free(app, 54);
  for (const how of ['merge', 'replace']) {
    await app.click('#restore-' + how);
    await expect.poll(() => said.length).toBe(how === 'merge' ? 1 : 2);
    expect(said.at(-1)).toMatch(/^This backup does not fit on the phone\. Nothing was changed\.\n\nFree: 54 MB\nNeeded: about \d+ MB\n\nWhat to do: make \d+ MB more room, then restore again\. Settings › Storage shows what can go\.$/);
  }
  await app.waitForTimeout(800);
  expect(await all(app)).toEqual(before);
  expect(await app.evaluate(() => globalThis.__same)).toBe(true);
});
for (const [name, n] of [['enough', 500], ['not known (-1)', -1], ['no answer', null]])
  test(`room ${name}: the merge goes on as always, without a question`, async ({ app }) => {
    await open(app);
    const said = dialogs(app);
    await free(app, n);
    await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-merge')]);
    await app.waitForSelector('body[data-ready="1"]');
    expect(await ids(app)).toBe('ff1 ff2 n1 n2 n3');
    expect(said).toEqual([]);
  });
test('it may not fit: a question; No changes nothing, Yes restores', async ({ app }) => {
  await open(app);
  let yes = false;
  const said = dialogs(app, () => yes);
  const before = await settled(app);
  await free(app, 57.5);
  await app.click('#restore-merge');
  await expect.poll(() => said.length).toBe(1);
  expect(said[0]).toMatch(/^This backup may not fit on the phone\.[^]*Merge anyway\?$/);
  await app.waitForTimeout(500);
  expect(await all(app)).toEqual(before);
  yes = true;
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-merge')]);
  await app.waitForSelector('body[data-ready="1"]');
  expect(await ids(app)).toBe('ff1 ff2 n1 n2 n3');
});
test('the phone fills up while it runs: Replace puts this phone\'s chats back, Merge ends between two chats', async ({ app }) => {
  await open(app);
  const said = dialogs(app);
  const before = await settled(app);
  await free(app, 80, 80, 80, 55); // (asked again once a chat would leave too little)
  await app.evaluate(() => { let n = 0; const real = Date.now; const { free } = globalThis.__ocmModelStore; globalThis.__ocmModelStore.free = async () => (n++, free()); Date.now = () => real() + n * 1e5; });
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-replace')]);
  await app.waitForSelector('body[data-ready="1"]');
  expect(said.join('\n')).toMatch(/Restore failed: the phone is almost full \(\d+ MB free[^]*No chat of this phone was deleted\./);
  const after = await all(app);
  for (const s of ['conversations', 'workspaces', 'wsfiles']) expect(after[s]).toEqual(before[s]);
  expect(after.messages.map(([, v]) => v).join()).toContain('old');
  expect(after.messages.map(([, v]) => v).join()).not.toContain('from the other phone');
});
test('the picked file does not even fit beside: said as it is, not as a damaged backup', async ({ app }) => {
  await open(app);
  const said = dialogs(app);
  const fresh = [];
  await app.exposeFunction('__fresh', (o) => fresh.push(o));
  await app.evaluate(() => {
    globalThis.__ocmPhoneFolder = { pickToCache: async (o) => { globalThis.__fresh(o); throw Object.assign(new Error('There is not enough room on the phone for this file.'), { code: 'NOROOM' }); } };
    document.querySelector('#restore-sheet [data-close]').click();
    document.querySelector('#backup-import').click();
  });
  await expect.poll(() => said).toEqual(['There is not enough room on the phone for this file.']);
  expect(fresh).toEqual([{ fresh: false }]);
});
test('a phone that is full: a chat is not saved into it, and it says so', async ({ app }) => {
  await full(app, 10);
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant .msg-actions').first()).toBeVisible({ timeout: 15000 });
  await expect(app.locator('#toast')).toContainText('Phone storage is full', { timeout: 10000 });
});

test('a full phone that has room again: the chats, files and settings that were only on the screen are saved by themselves, and it says so once', async ({ app }) => {
  await full(app, 10);
  const send = async (text) => {
    await app.fill('#input', text);
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant .msg-actions').first()).toBeVisible({ timeout: 15000 });
  };
  const mine = async () => (await all(app)).messages.map(([, v]) => v).join();
  await app.waitForTimeout(500);
  await send('first words');
  await expect(app.locator('#toast')).toContainText('could not be saved yet', { timeout: 10000 });
  await expect(app.locator('#toast')).toHaveAttribute('data-kind', 'bad'); // (it had a green tick)
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await send('second words');
  expect(await mine()).not.toContain('words');
  await free(app, 500);
  await expect(app.locator('#toast')).toContainText('There is room on the phone again', { timeout: 15000 });
  const saved = await mine();
  expect(saved).toContain('first words');
  expect(saved).toContain('second words');
  await app.reload(); // (nothing of it needs the page that was open)
  await app.waitForSelector('body[data-ready="1"]');
  expect(await mine()).toContain('first words');
});
test('a nearly full phone: a chat can be deleted', async ({ app }) => {
  await app.fill('#input', 'goes away');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant .msg-actions').first()).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => (await all(app)).messages.length).toBe(1);
  await full(app, 0);
  app.on('dialog', (d) => d.accept());
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await app.click('#cm-delete');
  await expect.poll(async () => (await all(app)).messages.length).toBe(0);
});
