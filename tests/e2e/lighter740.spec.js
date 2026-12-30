// Lighter backups in the browser (decision 740): the second one takes the unchanged from the first, the screen's thread stays free,
// and what is in the folder is a whole zip each time. The folder is node's, with Android's part played (helpers/backupnative.js).
import { test, expect } from './helpers.js';
import { unzipSync, strFromU8 } from 'fflate';
import { checkZip, native } from '../unit/helpers/backupnative.js';

const seed = (n) =>
  new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const t = r.result.transaction(['conversations', 'messages', 'workspaces', 'wsfiles'], 'readwrite');
      let x = 7;
      const words = () => Array.from({ length: 900 }, () => ((x = (x * 48271) % 2147483647), x.toString(36))).join(' ');
      for (let i = 0; i < n; i++) {
        t.objectStore('conversations').put({ id: 'bk' + i, title: 'Backup chat ' + i, createdAt: i, updatedAt: 1000 + i, personaId: 'general', split: 1 });
        t.objectStore('messages').put(Array.from({ length: 80 }, (_, k) => ({ role: k % 2 ? 'assistant' : 'user', content: words(), at: k })), 'bk' + i);
      }
      t.objectStore('workspaces').put({ id: 'bk0', split: 1 });
      for (let i = 0; i < 30; i++) t.objectStore('wsfiles').put({ data: crypto.getRandomValues(new Uint8Array(60000)), mtime: Date.UTC(2026, 0, 2) }, ['bk0', `p${i}.png`]);
      t.oncomplete = () => (r.result.close(), res());
    };
  });

test('the second backup takes the unchanged from the first; no long freeze; both are whole', async ({ app }) => {
  const disk = new Map();
  const log = {};
  const add = async (n, b, append) => void disk.set(n, append ? Buffer.concat([disk.get(n), b]) : Buffer.from(b));
  const api = {
    ...native({ get: (n) => disk.get(n), add, log }),
    write: async ({ path, base64, append }) => (await add(path, Buffer.from(base64, 'base64'), append), {}),
    list: async () => ({ entries: [...disk].map(([name, b]) => ({ path: name, name, isDir: false, size: b.length })) }),
    remove: async ({ path }) => (disk.delete(path), { ok: true }),
    exists: async ({ path }) => ({ exists: disk.has(path), isDir: false, size: disk.get(path)?.length || 0 }),
    pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
    read: async () => ({ base64: '' }),
  };
  await app.exposeFunction('__folder', async (m, o) => {
    try {
      return { ok: await api[m](o) };
    } catch (e) {
      return { error: e.message, code: e.code };
    }
  });
  await app.addInitScript((names) => {
    globalThis.__ocmPhoneFolder = Object.fromEntries(names.map((m) => [m, async (o) => {
      const r = await globalThis.__folder(m, o || {});
      if (r.error) throw Object.assign(new Error(r.error), { code: r.code });
      return r.ok;
    }]));
  }, Object.keys(api));
  await app.evaluate(seed, 30);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#ab-pick');
  const run = async (n) => {
    await app.evaluate(() => {
      globalThis.__long = 0;
      let last = performance.now();
      globalThis.__probe = setInterval(() => ((globalThis.__long = Math.max(globalThis.__long, performance.now() - last - 10)), (last = performance.now())), 10);
    });
    const t = Date.now();
    await app.click('#ab-now');
    await expect.poll(() => log.checks.length, { timeout: 60000 }).toBe(n);
    await expect(app.locator('#ab-now')).toBeEnabled({ timeout: 60000 });
    await expect(app.locator('#ab-status')).toContainText('Last backup');
    return { ms: Date.now() - t, long: Math.round(await app.evaluate(() => (clearInterval(globalThis.__probe), globalThis.__long))), parts: log.parts, copied: log.copied };
  };
  const a = await run(1);
  await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
    const t = e.target.result.transaction('messages', 'readwrite');
    t.objectStore('messages').put([{ role: 'user', content: 'another one', at: 1 }], 'bk5');
    t.oncomplete = () => (e.target.result.close(), res());
  })));
  const b = await run(2);
  console.log('first', JSON.stringify(a), 'second', JSON.stringify(b));
  expect(a.parts).toBe(0);
  expect(b.parts).toBeGreaterThan(55); // 29 chats and 30 pictures
  expect(Math.max(a.long, b.long)).toBeLessThan(250);
  const [first, second] = [...disk.keys()].sort().map((n) => disk.get(n));
  expect(b.copied).toBeGreaterThan(second.length * 0.9);
  for (const z of [first, second]) expect(checkZip(z)).toMatchObject({ whole: true });
  const chats = (z) => JSON.parse(strFromU8(unzipSync(new Uint8Array(z))['backup.json'])).conversations.filter((c) => c.id.startsWith('bk'));
  const [one, two] = [chats(first), chats(second)];
  expect(two).toHaveLength(30);
  expect(two.find((c) => c.id === 'bk5').messages[0].content).toBe('another one');
  expect(two.filter((c) => c.id !== 'bk5')).toEqual(one.filter((c) => c.id !== 'bk5'));
});
