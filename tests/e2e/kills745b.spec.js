import { test, expect, send, MOCK } from './helpers.js';
import { strToU8, zipSync } from 'fflate';

// The review of decision 745: a rewind while something else comes in, a check that had done something before it was cut off,
// and what a temporary chat leaves behind.
test.use({ appSettings: { prefs: { tools: true } } });
const calls = (list) => `DOCALLS ${JSON.stringify(list)}`;
const all = (app, store) =>
  app.evaluate((name) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const s = q.result.transaction(name).objectStore(name), k = s.getAllKeys(), v = s.getAll();
      v.onsuccess = () => (q.result.close(), res(k.result.map((x, i) => [x, v.result[i]?.data instanceof Uint8Array ? new TextDecoder().decode(v.result[i].data) : v.result[i]])));
    };
  }), store);
const again = async (app) => (await app.reload(), await app.waitForSelector('body[data-ready="1"]'));
/** The database lets nobody write for so long: a slow phone, or another chat's big save. */
const busyDb = (app, ms) =>
  app.evaluate((n) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const until = Date.now() + n, s = q.result.transaction('kv', 'readwrite').objectStore('kv');
      const more = () => { s.get('x').onsuccess = () => (Date.now() < until ? more() : q.result.close()); };
      more();
      res();
    };
  }), ms);

test('a message sent while a Rewind saves the files stays', async ({ app }) => {
  for (const t of ['one', 'two']) await send(app, calls([['write_file', { path: 'a.txt', content: t }]]));
  await app.waitForTimeout(800);
  await app.locator('.msg.user').nth(1).locator('.act-more').click();
  await app.click('#mm-rewind');
  await busyDb(app, 2500);
  await app.click('#mm-rewind-both');
  await app.fill('#input', 'a new thought');
  await app.click('#send-btn');
  await expect(app.locator('.msg.user', { hasText: 'a new thought' })).toHaveCount(1);
  await expect(app.locator('#toast')).toContainText('the messages were not removed', { timeout: 6000 });
  await app.waitForTimeout(1500);
  const list = (await all(app, 'messages'))[0][1];
  expect(list.filter((m) => m.role === 'user').at(-1).content).toBe('a new thought');
  expect(list).toHaveLength(6);
  expect((await all(app, 'wsfiles')).map(([, v]) => v)).toEqual(['one']);
});
test('Undo on a full phone: neither the files nor the chat say on the disk that they went back', async ({ app }) => {
  for (const t of ['one', 'two']) await send(app, calls([['write_file', { path: 'a.txt', content: t }]]));
  await app.waitForTimeout(1500);
  await app.evaluate(() => {
    const real = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v, key) {
      if (this.name === 'wsfiles' && globalThis.__full !== false) setTimeout(() => this.transaction.abort());
      return real.call(this, v, key);
    };
  });
  app.on('dialog', (d) => d.accept());
  await app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo' }).click();
  await app.waitForTimeout(1500);
  const now = async () => [(await all(app, 'wsfiles'))[0][1], !!(await all(app, 'messages'))[0][1].at(-1).checkpoint.undone];
  expect(await now()).toEqual(['two', false]);
  // there is room again, and the app goes out of sight: the files are tried once more
  await app.evaluate(() => {
    globalThis.__full = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(async () => (await now())[0], { timeout: 3000 }).toBe('one');
});
test('a cut check that had changed something is told so when it runs again', async ({ app, request }) => {
  test.setTimeout(90000);
  await send(app, 'hello');
  const prompt = calls([['write_file', { path: 'last.txt', content: '42' }], ['run_script', { code: 'await new Promise((r) => setTimeout(r, 20000));' }]]);
  await app.evaluate((p) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction(['conversations', 'kv'], 'readwrite'), o = t.objectStore('conversations');
      o.getAll().onsuccess = (e) => o.put({ ...e.target.result[0], schedules: [{ id: 'st_once', prompt: p, next: Date.now(), quiet: true, created: Date.now() }] });
      t.oncomplete = () => (q.result.close(), res());
    };
  }), prompt);
  await again(app);
  await expect.poll(async () => (await all(app, 'wsfiles')).length, { timeout: 30000 }).toBe(1);
  await app.waitForTimeout(1500);
  await request.post(MOCK + '/__reset');
  await again(app); // closed in it
  const asked = async () => (await (await request.get(MOCK + '/__requests')).json()).map((r) => JSON.stringify(r)).find((r) => r.includes('st_once')) || '';
  await expect.poll(asked, { timeout: 30000 }).toContain('had begun before');
  expect(await asked()).toMatch(/already called: write_file .*42.*do not do it a second time/);
});
test('what a temporary chat left goes at the next start, also when the browser part had not written its list yet', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await send(app, calls([['write_file', { path: 'secret.txt', content: 'private' }]]));
  await expect.poll(async () => (await all(app, 'wsfiles')).length).toBe(1);
  await app.evaluate(() => localStorage.removeItem('tempChats')); // killed now, it is not on the disk
  await again(app);
  await expect.poll(async () => (await all(app, 'wsfiles')).length, { timeout: 8000 }).toBe(0);
  await expect.poll(async () => (await all(app, 'kv')).filter(([k]) => k === 'temps').length).toBe(0);
});
test('a chat deleted while its commit is being made: the git history does not come back', async ({ app }) => {
  await send(app, calls([['write_file', { path: 'a.txt', content: 'one' }]]));
  await app.click('#files-btn');
  await app.click('#git-box summary');
  await app.check('#git-auto');
  await expect(app.locator('#git-log .git-row')).toHaveCount(1);
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.waitForTimeout(800);
  await app.evaluate(() => { // many files on a slow phone
    const real = crypto.subtle.digest;
    crypto.subtle.digest = async function (...a) {
      await new Promise((r) => setTimeout(r, 700));
      globalThis.__digests = (globalThis.__digests || 0) + 1;
      return real.apply(this, a);
    };
  });
  await app.fill('#input', calls([['write_file', { path: 'a.txt', content: 'two' }]]));
  await app.click('#send-btn');
  await app.waitForFunction(() => document.querySelectorAll('.msg.assistant .msg-actions').length === 2 && !document.body.classList.contains('streaming'));
  await app.waitForTimeout(400);
  app.on('dialog', (d) => d.accept());
  await app.evaluate(() => (document.querySelector('#chat-more-btn').click(), document.querySelector('#cm-delete').click()));
  await expect.poll(async () => (await all(app, 'conversations')).length, { timeout: 8000 }).toBe(0);
  await app.waitForTimeout(9000); // (the commit ends)
  expect(await app.evaluate(() => globalThis.__digests)).toBeGreaterThan(2);
  expect((await all(app, 'kv')).filter(([k]) => String(k).startsWith('git:')).length).toBe(0);
});
test('the app closed in the middle of a merge: the next start says so, once; a merge that ends says nothing', async ({ app }) => {
  const said = [];
  app.on('dialog', (d) => (said.push(d.message()), d.accept()));
  const at = Date.now() - 864e5;
  const conversations = Array.from({ length: 200 }, (_, i) => ({ id: 'b' + i, title: 'Backup ' + i, createdAt: at, updatedAt: at + i, personaId: 'general', messages: Array.from({ length: 20 }, (_, j) => ({ role: j % 2 ? 'assistant' : 'user', content: `${i}/${j} ` + 'word '.repeat(300), at })) }));
  const buffer = Buffer.from(zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', version: 1, exportedAt: new Date(at).toISOString(), settings: { memories: [{ id: 'm_1', text: 'My dog is called Rex', at: 1 }] }, conversations })) }));
  const merge = async () => {
    await app.setInputFiles('#backup-file', { name: 'b.zip', mimeType: 'application/zip', buffer });
    await app.waitForSelector('#restore-sheet.open');
    await app.evaluate(() => (globalThis.__old = 1));
    await app.click('#restore-merge');
  };
  const rex = async () => JSON.stringify((await all(app, 'kv')).find(([k]) => k === 'settings')?.[1]?.memories || []).includes('Rex');
  await merge();
  await expect.poll(async () => (await all(app, 'conversations')).length, { intervals: [5] }).toBeGreaterThan(0);
  await again(app); // closed here
  expect(await rex()).toBe(false);
  await expect.poll(() => said.filter((x) => x.startsWith('A merge of a backup did not get to its end')).length, { timeout: 8000 }).toBe(1);
  await again(app);
  await merge();
  await app.waitForFunction(() => !globalThis.__old && document.body.dataset.ready === '1', null, { timeout: 30000 });
  await app.waitForTimeout(3000);
  expect(await rex()).toBe(true);
  expect(said.filter((x) => x.startsWith('A merge of a backup did not')).length).toBe(1);
});
