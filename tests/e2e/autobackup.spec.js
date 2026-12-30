import { test, expect } from './helpers.js';

const fake = () => {
  const disk = {};
  globalThis.__disk = disk;
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  void b64;
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
    list: async () => ({ entries: Object.keys(disk).map((path) => ({ path, name: path, isDir: false, size: disk[path].length })) }),
    read: async () => ({ base64: '' }),
    write: async ({ path, base64 }) => ((disk[path] = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))), { existed: false }),
    remove: async ({ path }) => (delete disk[path], { ok: true }),
    exists: async ({ path }) => ({ exists: !!disk[path], isDir: false, size: 0 }),
  };
};

test('automatic backup writes a zip into the chosen phone folder and keeps only the newest few known to be whole', async ({ app }) => {
  await app.addInitScript(fake);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  // old backups (ours) and an unrelated file in the folder
  await app.evaluate(() => {
    for (const d of ['2024-01-01-0900', '2024-01-02-0900', '2024-01-03-0900', '2024-01-04-0900']) globalThis.__disk[`chronicle-backup-${d}.zip`] = new Uint8Array(3);
    globalThis.__disk['my-notes.txt'] = new Uint8Array(3);
  });
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await expect(app.locator('#autobackup-box')).toBeVisible();
  await app.click('#ab-pick');
  await expect(app.locator('#ab-folder')).toContainText('Backups');
  await app.selectOption('#ab-keep', '3');
  await app.click('#ab-now');
  await expect(app.locator('#ab-status')).toContainText('Last backup');
  // the ones from before are not whole: they do not count, and stay until there are three that are
  expect(await app.evaluate(() => Object.keys(globalThis.__disk).length)).toBe(6);
  for (let i = 0; i < 2; i++) expect(await app.evaluate(() => globalThis.__ocmAutoBackup.backupNow())).toBe(true);
  const names = await app.evaluate(() => Object.keys(globalThis.__disk).sort());
  expect(names).toContain('my-notes.txt'); // never touched
  const mine = names.filter((n) => n.startsWith('chronicle-backup-'));
  expect(mine).toHaveLength(3);
  expect(mine.filter((n) => n.includes('-2024-'))).toEqual([]);
  const newest = mine.at(-1);
  expect(await app.evaluate((n) => globalThis.__disk[n].length, newest)).toBeGreaterThan(100); // a real zip
});

// decision 410: the automatic backup is made in a worker. It read every message of every chat at once, and turned them
// into JSON and compressed them, on the screen's thread – a 7.6 s freeze after pressing send, gone with auto backup off.
const appendingFolder = () => {
  const disk = {};
  globalThis.__disk = disk;
  globalThis.__workers = [];
  const W = globalThis.Worker;
  globalThis.Worker = class extends W {
    constructor(url, o) {
      super(url, o);
      globalThis.__workers.push(String(url));
    }
  };
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
    list: async () => ({ entries: Object.keys(disk).map((path) => ({ path, name: path, isDir: false, size: disk[path].length })) }),
    read: async () => ({ base64: '' }),
    write: async ({ path, base64, append }) => {
      const add = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const old = append && disk[path] ? disk[path] : new Uint8Array(0);
      const both = new Uint8Array(old.length + add.length);
      both.set(old);
      both.set(add, old.length);
      disk[path] = both;
      return { existed: !!old.length };
    },
    remove: async ({ path }) => (delete disk[path], { ok: true }),
    exists: async ({ path }) => ({ exists: !!disk[path], isDir: false, size: 0 }),
  };
};
const seed = (n) =>
  new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const t = r.result.transaction(['conversations', 'messages', 'workspaces', 'wsfiles'], 'readwrite');
      const big = 'word '.repeat(1600);
      for (let i = 0; i < n; i++) {
        const messages = Array.from({ length: 120 }, (_, k) => ({ role: k % 2 ? 'assistant' : 'user', content: `chat ${i} message ${k} ${big}`, at: k }));
        // the way chats are saved now (messages apart, decision 260) and the way an older version saved them
        if (i % 2) t.objectStore('conversations').put({ id: 'bk' + i, title: 'Backup chat ' + i, createdAt: i, updatedAt: 1000 + i, personaId: 'general', messages });
        else {
          t.objectStore('conversations').put({ id: 'bk' + i, title: 'Backup chat ' + i, createdAt: i, updatedAt: 1000 + i, personaId: 'general', split: 1 });
          t.objectStore('messages').put(messages, 'bk' + i);
        }
      }
      // a chat's files: one record each (decision 259), and an older whole record
      t.objectStore('workspaces').put({ id: 'bk0', split: 1 });
      t.objectStore('wsfiles').put({ data: new TextEncoder().encode('print("hi")\n'), mtime: Date.UTC(2026, 0, 2) }, ['bk0', 'src/main.py']);
      t.objectStore('workspaces').put({ id: 'bk1', files: { 'notes.md': { data: new TextEncoder().encode('# notes\n'), mtime: Date.UTC(2026, 0, 3) } } });
      t.oncomplete = res;
    };
  });

test('the automatic backup is made in a worker: every chat (both ways of saving) and file in it, no long freeze (decision 410)', async ({ app }) => {
  const { unzipSync, strFromU8 } = await import('fflate');
  await app.addInitScript(appendingFolder);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(seed, 40); // about 40 MB of chats
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#ab-pick');
  // the longest stretch the screen's thread was busy while it ran
  // (a 10 ms timer: the biggest gap between its ticks is how long the thread could not answer a tap)
  await app.evaluate(() => {
    globalThis.__long = 0;
    let last = performance.now();
    globalThis.__probe = setInterval(() => {
      const now = performance.now();
      globalThis.__long = Math.max(globalThis.__long, now - last - 10);
      last = now;
    }, 10);
  });
  await app.click('#ab-now');
  await expect(app.locator('#ab-status')).toContainText('Last backup', { timeout: 30000 });
  const long = await app.evaluate(() => (clearInterval(globalThis.__probe), globalThis.__long));
  console.log(`longest busy stretch on the screen's thread during the backup: ${Math.round(long)} ms`);
  expect(await app.evaluate(() => globalThis.__workers.some((u) => /backup\.worker/.test(u)))).toBe(true);
  expect(long).toBeLessThan(250); // 6–9 ms here; 36 ms the old way on this fast machine (phones are many times slower)
  const b64 = await app.evaluate(() => {
    const n = Object.keys(globalThis.__disk).find((k) => k.startsWith('chronicle-backup-'));
    const u8 = globalThis.__disk[n];
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const zip = unzipSync(new Uint8Array(Buffer.from(b64, 'base64')));
  const data = JSON.parse(strFromU8(zip['backup.json']));
  const mine = data.conversations.filter((c) => c.id.startsWith('bk'));
  expect(mine).toHaveLength(40);
  expect(mine.map((c) => c.id).slice(0, 3)).toEqual(['bk39', 'bk38', 'bk37']); // the newest first, as before
  expect(mine.every((c) => c.messages.length === 120 && !('split' in c))).toBe(true);
  expect(mine.find((c) => c.id === 'bk0').messages[5].content).toMatch(/^chat 0 message 5 /);
  expect(data.settings.personas.length).toBeGreaterThan(0);
  expect(strFromU8(zip['workspaces/bk0/src/main.py'])).toBe('print("hi")\n');
  expect(strFromU8(zip['workspaces/bk1/notes.md'])).toBe('# notes\n');
  expect(JSON.parse(strFromU8(zip['workspaces.json'])).bk0['src/main.py'].mtime).toBe(Date.UTC(2026, 0, 2));
  await expect(app.locator('#ab-status')).toContainText(`${data.conversations.length} chats`);
});

// a backup that Android cuts in the middle: the file used to count as a good one and to push the good ones out
test('a backup cut off by closing the app is said, deleted at the next one, and costs no good backup', async ({ app }) => {
  const { zipSync, unzipSync, strToU8 } = await import('fflate');
  const good = zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', version: 1, settings: {}, conversations: [] })) });
  // the folder outlives the page, as the phone's does
  const disk = new Map([1, 2, 3, 4, 5].map((d) => [`chronicle-backup-2024-01-0${d}-0900.zip`, Buffer.from(good)]));
  disk.set('my-notes.txt', Buffer.from('mine'));
  let writes = 0;
  let stopAt = 2;
  await app.exposeFunction('__disk', (op, path, base64, append) => {
    if (op === 'list') return { entries: [...disk].map(([n, b]) => ({ path: n, name: n, isDir: false, size: b.length })) };
    if (op === 'read') return { base64: disk.get(path).toString('base64') };
    if (op === 'remove') return { ok: disk.delete(path) };
    if (++writes === stopAt) return new Promise(() => {}); // the app is closed here
    const b = Buffer.from(base64, 'base64');
    disk.set(path, append ? Buffer.concat([disk.get(path), b]) : b);
    return {};
  });
  await app.addInitScript(() => {
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
      list: () => globalThis.__disk('list'),
      read: ({ path }) => globalThis.__disk('read', path),
      write: ({ path, base64, append }) => globalThis.__disk('write', path, base64, append),
      remove: ({ path }) => globalThis.__disk('remove', path),
      exists: async () => ({ exists: false }),
    };
  });
  const dataPage = async () => {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="data"]');
  };
  await dataPage();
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
  await app.click('#ab-pick');
  await app.selectOption('#ab-keep', '3');
  await app.click('#ab-now');
  await expect.poll(() => writes).toBe(2);
  expect(disk.size).toBe(7);
  const cut = [...disk.keys()].at(-1);
  await dataPage();
  await expect(app.locator('#ab-status')).toContainText('The last backup was cut off before it was done');
  // Merge takes the newest that opens
  let asked = '';
  app.once('dialog', (d) => ((asked = d.message()), d.dismiss()));
  await app.click('#ab-sync');
  await expect.poll(() => asked).toContain('Merge “chronicle-backup-2024-01-05-0900.zip”');
  await expect.poll(() => disk.has(cut)).toBe(false);
  stopAt = 0;
  await app.click('#ab-now');
  await expect(app.locator('#ab-status')).toContainText('Last backup');
  // the old ones were read and are whole, so they count: the two newest of them, the new one, and the file that is not ours
  await expect.poll(() => disk.size).toBe(4); // looked at after the new one is written
  expect([...disk.keys()].slice(0, 3)).toEqual(['chronicle-backup-2024-01-04-0900.zip', 'chronicle-backup-2024-01-05-0900.zip', 'my-notes.txt']);
  for (const [n, b] of disk) if (n.endsWith('.zip')) expect(Object.keys(unzipSync(new Uint8Array(b)))).toContain('backup.json');
  expect(disk.get('my-notes.txt').toString()).toBe('mine');
});
