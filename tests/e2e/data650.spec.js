// Decision 650 (audit of every feature): the chat list and the user’s data.
import { test, expect, send } from './helpers.js';
import { zipSync, strToU8 } from 'fflate';

const lock = () => {
  globalThis.__ocmLock = { state: async () => ({ possible: true, on: false, after: 60000, locked: false }), set: async (o) => o, ask: async () => ({ ok: true }), chat: async () => {}, addListener: async () => ({ remove() {} }) };
};
const ready = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const saved = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
const kvKeys = (app, prefix) =>
  app.evaluate(
    (p) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const r = q.result.transaction('kv').objectStore('kv').getAllKeys();
          r.onsuccess = () => res(r.result.map(String).filter((k) => k.startsWith(p)));
        };
      }),
    prefix,
  );
const dataPage = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
};

test('Delete all chats takes a locked chat’s pictures out of the Image Studio’s history, as deleting that chat does', async ({ app }) => {
  await app.addInitScript(lock);
  await ready(app);
  await send(app, 'a private thing');
  await expect.poll(async () => (await saved(app))[0]?.messages.length).toBe(2);
  // the chat is locked, and a picture made in it (before the lock) is in the history
  await app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction(['conversations', 'kv'], 'readwrite');
          const all = t.objectStore('conversations').getAll();
          all.onsuccess = () => {
            const c = all.result[0];
            t.objectStore('conversations').put({ ...c, locked: true, lockName: 'Private' });
            t.objectStore('kv').put(new Blob(['x'], { type: 'image/png' }), 'pic:p1');
            t.objectStore('kv').put({ id: 'p1', at: 1, type: 'image/png', bytes: 1, kind: 'made', chat: c.id, params: { prompt: 'secret words' } }, 'picm:p1');
          };
          t.oncomplete = () => res();
        };
      }),
  );
  await ready(app);
  await dataPage(app);
  app.on('dialog', (d) => d.accept());
  await app.click('#clear-all');
  await expect.poll(async () => (await saved(app)).length).toBe(0);
  await expect.poll(() => kvKeys(app, 'picm:'), { timeout: 4000 }).toEqual([]);
});

const folder = () => {
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
    list: async () => ({ entries: [{ path: 'chronicle-backup-2030-01-01-0900.zip', name: 'chronicle-backup-2030-01-01-0900.zip', isDir: false, size: 1 }] }),
    read: async () => ({ base64: localStorage.getItem('test.zip') }),
    write: async () => ({ existed: false }),
    remove: async () => ({ ok: true }),
    exists: async () => ({ exists: false }),
  };
};

test('Merge newest backup while a reply is being written keeps what the backup brought', async ({ app }) => {
  await app.addInitScript(folder);
  await ready(app);
  await send(app, 'hello there');
  await expect.poll(async () => (await saved(app))[0]?.messages.length).toBe(2);
  const c = (await saved(app))[0];
  // the same chat, carried on later on another phone
  const theirs = { ...c, updatedAt: Date.now() + 3600e3, messages: [...c.messages, { role: 'user', content: 'SAID ON THE OTHER PHONE', at: Date.now() }] };
  const zip = zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', version: 1, exportedAt: new Date().toISOString(), settings: {}, conversations: [theirs] })) });
  await app.evaluate((b) => localStorage.setItem('test.zip', b), Buffer.from(zip).toString('base64'));
  await dataPage(app);
  await app.click('#ab-pick');
  await app.locator('#settings-sheet [data-close]').first().click();
  await app.fill('#input', 'STEPSTHENSLOW');
  await app.click('#send-btn');
  await expect(app.locator('#send-btn')).toHaveClass(/stop/, { timeout: 5000 }).catch(() => {});
  await app.waitForTimeout(1500); // the reply is being written
  await dataPage(app);
  app.on('dialog', (d) => d.accept());
  const nav = app.waitForEvent('load');
  await app.click('#ab-sync');
  await nav;
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(500);
  const words = (await saved(app)).find((x) => x.id === c.id).messages.map((m) => m.content);
  expect(words).toContain('SAID ON THE OTHER PHONE');
});

test('Sharing something into the open chat keeps what you had typed there', async ({ app }) => {
  await send(app, 'hello');
  await app.fill('#input', 'my half written question');
  await app.evaluate(() => globalThis.__ocmOnShare({ text: 'a line shared from another app', files: [] }));
  await app.check('#share-here');
  await app.click('#share-actions .menu-item:has-text("Just open it in a chat")');
  await expect(app.locator('#input')).toHaveValue(/a line shared from another app/);
  await expect(app.locator('#input')).toHaveValue(/my half written question/);
});

test('A damaged chat file with a number for a message’s text is refused, or imports as a chat that opens', async ({ app }) => {
  await dataPage(app);
  const bad = { format: 'chronicle-chat', version: 1, chat: { title: 'damaged', messages: [{ role: 'user', content: 5 }, { role: 'assistant', content: { a: 1 } }] } };
  await app.setInputFiles('#st-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
  await app.waitForTimeout(1500); // helpers.js fails the test on any uncaught page error
});

const gpt = (i) => ({ conversation_id: `conv-0000000${i}`, title: `G${i}`, create_time: 1000 + i, update_time: 1000 + i, current_node: 'a', mapping: { r: { id: 'r', parent: null, children: ['u'] }, u: { id: 'u', parent: 'r', message: { author: { role: 'user' }, content: { content_type: 'text', parts: [`hi ${i}`] } } }, a: { id: 'a', parent: 'u', message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: [`yo ${i}`] } } } } });
test('An import of another app’s export that fails part of the way lists the chats it did bring', async ({ app }) => {
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let n = 0;
    IDBObjectStore.prototype.put = function (v, k) {
      if (this.name === 'conversations' && v?.importedFrom && ++n === 3) throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, v, k);
    };
  });
  await dataPage(app);
  await app.locator('#st-file').setInputFiles({ name: 'conversations.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([gpt(1), gpt(2), gpt(3), gpt(4)])) });
  await app.locator('#many-all').click();
  await app.locator('#many-sheet button', { hasText: 'Import' }).last().click();
  await expect.poll(async () => (await saved(app)).length).toBe(2);
  await expect(app.locator('#conv-list')).toContainText('G1', { timeout: 4000 });
});

test('A second backup in the same minute that fails keeps the first one', async ({ app }) => {
  await app.addInitScript(() => {
    const files = (globalThis.__files = new Map());
    globalThis.__calls = 0;
    globalThis.__failAt = 0;
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
      list: async () => ({ entries: [...files].map(([n, v]) => ({ path: n, name: n, isDir: false, size: v.length })) }),
      write: async ({ path, base64, append }) => {
        if (++globalThis.__calls === globalThis.__failAt) throw new Error('No space left');
        files.set(path, append ? files.get(path) + atob(base64) : atob(base64));
        return { name: path };
      },
      remove: async ({ path }) => (files.delete(path), { ok: true }),
      exists: async ({ path }) => ({ exists: files.has(path) }),
    };
    // one minute for both backups
    const Real = Date;
    globalThis.Date = class extends Real {
      constructor(...a) {
        super(...(a.length ? a : [Real.UTC(2030, 0, 1, 9, 0)]));
      }
    };
    globalThis.Date.now = Real.now;
  });
  await ready(app);
  await send(app, 'keep me');
  await dataPage(app);
  await app.click('#ab-pick');
  await app.evaluate(
    () =>
      new Promise((res) => {
        const big = new Uint8Array(3 << 20);
        for (let i = 0; i < big.length; i += 65536) crypto.getRandomValues(big.subarray(i, i + 65536));
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('workspaces', 'readwrite');
          t.objectStore('workspaces').put({ id: 'w1', files: { 'big.bin': { data: big, mtime: 1 } } });
          t.oncomplete = () => res();
        };
      }),
  );
  const run = () => app.evaluate(() => globalThis.__ocmAutoBackup.backupNow());
  expect(await run()).toBe(true);
  await app.evaluate(() => (globalThis.__failAt = globalThis.__calls + 2)); // the second piece of the next one
  expect(await run()).toBe(false);
  expect(await app.evaluate(() => globalThis.__files.size)).toBe(1);
});

test('A recap cut off by closing the app does not offer to go on without the chats it was made from', async ({ app }) => {
  await app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('conversations', 'readwrite');
          const at = Date.now() - 60000;
          t.objectStore('conversations').put({ id: 'c1', title: 'Garden plans', createdAt: at, updatedAt: at, messages: [{ role: 'user', content: 'SLOWCODE When do I plant tulips?', at }, { role: 'assistant', content: 'In autumn.', at }] });
          t.oncomplete = () => res();
        };
      }),
  );
  await ready(app);
  await app.fill('#input', '/recap week');
  await app.click('#send-btn');
  await app.click('#recap-go');
  await expect(app.locator('#messages > .msg.assistant').last()).toContainText('value3');
  await app.waitForTimeout(2500);
  await ready(app);
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-title', { hasText: 'Recap ' }).click();
  await expect(app.locator('#messages > .msg.assistant').last()).toContainText('value0');
  await expect(app.locator('#messages button', { hasText: 'Continue' })).toHaveCount(0);
});

test('Storage: moving a chat out keeps its files’ git history somewhere (copied with it)', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__written = [];
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }),
      temp: async () => ({ bytes: 0, items: [] }),
      device: async () => ({}),
      addListener: async () => ({ remove() {} }),
      usage: async () => ({ total: 1e9, free: 5e8, linux: { installed: false }, areas: { models: [], cache: [], claude: [], chatFolders: [], other: [] } }),
      removeUsage: async () => ({ freed: 0, kept: [] }),
    };
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://sdcard', name: 'Card' }),
      write: async ({ path }) => (globalThis.__written.push(path), { name: path.split('/').pop() }),
      remove: async () => ({}),
      list: async () => ({ entries: [] }),
    };
  });
  await ready(app);
  await send(app, 'work on the code');
  await expect.poll(async () => (await saved(app))[0]?.messages.length).toBe(2);
  const id = (await saved(app))[0].id;
  await app.evaluate(
    (id) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction(['kv', 'workspaces'], 'readwrite');
          t.objectStore('kv').put({ git: { HEAD: new TextEncoder().encode('ref: refs/heads/main') } }, `git:${id}`);
          t.objectStore('workspaces').put({ id, files: { 'a.txt': { data: new Uint8Array([65]), mtime: 1 } } });
          t.oncomplete = () => res();
        };
      }),
    id,
  );
  await ready(app);
  await dataPage(app);
  await app.click('#storage-show');
  const group = app.locator('.storage-group', { has: app.locator('summary', { hasText: 'Chats (' }) });
  await group.locator('summary').click();
  await group.locator('input[type=checkbox]').last().check();
  app.on('dialog', (d) => d.accept());
  await app.click('#stg-move');
  await expect.poll(async () => (await saved(app)).length).toBe(0);
  const written = await app.evaluate(() => globalThis.__written);
  const kept = await kvKeys(app, `git:${id}`);
  expect(kept.length > 0 || written.some((p) => /git/i.test(p))).toBe(true);
});
