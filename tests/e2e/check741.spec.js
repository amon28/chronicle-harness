// Settings › Data › “Check a backup…” (decision 741): a file from the browser's own picker, one in the phone's folder, and one on a
// computer (the real scripts/pc-files.py). Nothing is written, and the screen's thread stays free.
import { test, expect } from './helpers.js';
import { randomBytes } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkZip, native } from '../unit/helpers/backupnative.js';
import { computer, http } from '../unit/helpers/pcreal.js';

const make = (n, more = {}) => {
  const conversations = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, title: `Title ${i}`, locked: i === 1, messages: Array.from({ length: 40 }, (_, k) => ({ role: k % 2 ? 'assistant' : 'user', content: `message ${k} `.repeat(300) })) }));
  return Buffer.from(zipSync({
    'backup.json': strToU8(JSON.stringify({ app: 'chronicle', version: 1, build: 812, exportedAt: '2026-12-01T08:00:00.000Z', settings: { personas: [{}, {}], memories: [{}] }, conversations })),
    'workspaces/c0/notes.md': strToU8('# notes'), 'workspaces/c0/photo.png': [randomBytes(400000), { level: 0 }], 'workspaces.json': strToU8(JSON.stringify({ c0: { 'notes.md': {}, 'photo.png': {} } })), ...more,
  }));
};
const open = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
};
/** Everything in the app's own small store: the settings are there. */
const stored = (app) => app.evaluate(async () => {
  const db = await new Promise((ok) => (indexedDB.open('chronicle').onsuccess = (e) => ok(e.target.result)));
  const all = await new Promise((ok) => (db.transaction('kv').objectStore('kv').getAll().onsuccess = (e) => ok(e.target.result)));
  db.close();
  return JSON.stringify([all, { ...localStorage }]);
});
const before = (app) => app.evaluate(() => JSON.stringify([localStorage.getItem('ocm.backupMarks'), localStorage.getItem('ocm.backupPc')]));

test('a file: complete, and what is in it; a damaged one says what is wrong; the page stays free', async ({ app }, info) => {
  await open(app);
  await app.click('#ck-open');
  await expect(app.locator('#ck-which option')).toHaveCount(1); // no folder, no computer: a file
  const pick = async (buffer, name) => {
    const chooser = app.waitForEvent('filechooser');
    await app.click('#ck-go');
    await (await chooser).setFiles({ name, mimeType: 'application/zip', buffer });
    await expect(app.locator('#ck-out')).toBeVisible({ timeout: 30000 });
    await expect(app.locator('#ck-go')).toBeVisible();
  };
  const good = make(300); // 40 MB of chats
  await app.waitForTimeout(1500);
  const was = await stored(app);
  await app.evaluate(() => {
    globalThis.__long = 0;
    let last = performance.now();
    globalThis.__probe = setInterval(() => ((globalThis.__long = Math.max(globalThis.__long, performance.now() - last - 10)), (last = performance.now())), 10);
  });
  await pick(good, 'chronicle-backup-2026-12-01-0800.zip');
  const long = await app.evaluate(() => (clearInterval(globalThis.__probe), globalThis.__long));
  console.log(`longest time the page did not answer while 40 MB of chats were checked: ${Math.round(long)} ms`);
  expect(long).toBeLessThan(250);
  await expect(app.locator('#ck-head')).toContainText('✓ Complete – ');
  await expect(app.locator('#ck-lines')).toContainText('300 chats with 12,000 messages (1 locked), 2 files of 1 chat');
  await expect(app.locator('#ck-lines')).toContainText('by build #812');
  await expect(app.locator('#ck-lines')).toContainText('2 characters and personas, 1 memory');
  await expect(app.locator('#ck-out')).not.toContainText('Title');
  await app.waitForTimeout(1500); // (settings are saved a moment after a change)
  expect(await stored(app)).toBe(was);
  const bad = make(2);
  bad[bad.indexOf('photo.png') + 5000] ^= 1;
  await app.locator('#ck-box').scrollIntoViewIfNeeded();
  await app.screenshot({ path: info.outputPath('good.png') });
  await pick(bad, 'x.zip');
  await expect(app.locator('#ck-head')).toHaveText('✗ Not complete – x.zip');
  await expect(app.locator('#ck-lines li').first()).toHaveText('1 file in it is damaged: a chat’s file “photo.png”. A restore may leave it out.');
  await app.screenshot({ path: info.outputPath('bad.png') });
  await pick(Buffer.from('this is some text and no zip at all'), 'y.zip');
  await expect(app.locator('#ck-head')).toContainText('This is not a backup that can be restored');
  await expect(app.locator('#restore-sheet')).not.toHaveClass(/open/);
});

test('one in the phone’s folder: read where it is by Android, stopped, damaged, gone; nothing is written', async ({ app }) => {
  const NEW = 'chronicle-backup-2026-12-02-0800.zip';
  const OLD = 'chronicle-backup-2026-12-01-0800.zip';
  const disk = new Map([[OLD, make(3)], [NEW, make(5)], ['notes.txt', Buffer.from('x')]]);
  disk.get(OLD)[disk.get(OLD).indexOf('photo.png') + 5000] ^= 1;
  const was = new Map([...disk].map(([k, v]) => [k, Buffer.from(v)]));
  const log = [];
  const n = native({ get: (x) => disk.get(x), add: () => Promise.reject(new Error('written')) });
  let hold = null;
  const api = {
    readAt: (o) => n.readAt(o),
    checkZip: async (o) => {
      if (hold) await hold;
      if (!disk.has(o.path)) throw new Error('no such file: ' + o.path);
      return checkZip(disk.get(o.path));
    },
    checkStop: async () => {},
    writeParts: () => Promise.reject(new Error('written')),
    write: () => Promise.reject(new Error('written')),
    remove: () => Promise.reject(new Error('written')),
    list: async () => ({ entries: [...disk].map(([name, b]) => ({ path: name, name, isDir: false, size: b.length })) }),
    exists: async ({ path }) => ({ exists: disk.has(path), isDir: false, size: disk.get(path)?.length || 0 }),
    pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
    read: async () => ({ base64: '' }),
  };
  await app.exposeFunction('__folder', async (m, o) => {
    log.push(m);
    try {
      return { ok: await api[m](o) };
    } catch (e) {
      return { error: e.message };
    }
  });
  await app.addInitScript((names) => {
    globalThis.__ocmPhoneFolder = Object.fromEntries(names.map((m) => [m, async (o) => {
      const r = await globalThis.__folder(m, o || {});
      if (r.error) throw new Error(r.error);
      return r.ok;
    }]));
  }, Object.keys(api));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await open(app);
  await app.click('#ab-pick');
  await expect(app.locator('#ab-check')).toBeVisible();
  const marks = await before(app);
  await app.click('#ab-check');
  await expect(app.locator('#ck-which option')).toHaveCount(3);
  await app.click('#ck-go'); // the newest first
  await expect(app.locator('#ck-lines')).toContainText('5 chats with 200 messages', { timeout: 20000 });
  await expect(app.locator('#ck-head')).toContainText('✓ Complete');
  await app.locator('#ck-which').selectOption({ index: 1 });
  await app.click('#ck-go');
  await expect(app.locator('#ck-head')).toContainText('✗ Not complete');
  await expect(app.locator('#ck-lines')).toContainText('a chat’s file “photo.png”');
  let go;
  hold = new Promise((ok) => (go = ok));
  await app.click('#ck-go');
  await app.click('#ck-stop');
  go();
  await expect(app.locator('#ck-status')).toHaveText('Stopped. Nothing was changed.');
  hold = null;
  disk.delete(OLD);
  await app.click('#ck-go');
  await expect(app.locator('#ck-status')).toContainText('✗ It could not be checked: no such file');
  expect(log.filter((m) => /write|remove/.test(m))).toEqual([]);
  expect(disk.get(NEW).equals(was.get(NEW))).toBe(true);
  expect(await before(app)).toBe(marks);
});

const PC = (id, name, port) => ({ id, name, url: `http://127.0.0.1:${port}`, secret: 'a-secret-of-some-length', enabled: true, folders: ['proj'], write: false });
test.describe('on computers', () => {
  test.use({ appSettings: { pcFiles: [PC('p1', 'Desk', 1), PC('p2', 'Old one', 2), PC('p3', 'Asleep', 3)] } });
  test('its own copy, with its own words; an older pc-files.py and one that sleeps are said', async ({ app }, info) => {
    const w = await computer({ args: [] });
    try {
      const dir = join(w.share, 'Chronicle backups');
      mkdirSync(dir);
      writeFileSync(join(dir, 'chronicle-backup-2026-12-01-0800.zip'), make(3));
      const b = make(4, { 'workspaces.json': strToU8(JSON.stringify({ c0: { 'notes.md': {}, 'photo.png': {}, 'gone.txt': {} } })) });
      writeFileSync(join(dir, 'chronicle-backup-2026-12-02-0800.zip'), b);
      await app.exposeFunction('__ocmPcHttp', async (url, o) => {
        const u = new URL(url);
        if (u.port === '3') throw new Error('no route');
        if (u.port === '2') return { status: 200, headers: {}, body: JSON.stringify({ app: 'pc-files', version: 13, write: true, host: 'old', folders: [{ name: 'proj' }] }) };
        return http(`http://127.0.0.1:${w.port}${u.pathname}`, o);
      });
      await app.reload();
      await app.waitForSelector('body[data-ready="1"]');
      await open(app);
      const marks = await before(app);
      await app.click('#ck-open');
      const which = app.locator('#ck-which');
      await expect(which.locator('optgroup[label="On Desk"] option')).toHaveCount(2);
      await expect(which.locator('optgroup[label="On Old one"] option')).toHaveText('Its pc-files.py is version 13; this needs 14');
      await expect(which.locator('optgroup[label="On Asleep"] option')).toHaveText('It does not answer', { timeout: 30000 });
      const newest = await which.locator('optgroup[label="On Desk"] option').first().getAttribute('value');
      await which.selectOption(newest);
      await app.click('#ck-go');
      await expect(app.locator('#ck-head')).toContainText('✗ Not complete', { timeout: 20000 });
      await expect(app.locator('#ck-lines')).toContainText('4 chats with 160 messages');
      await expect(app.locator('#ck-lines li').first()).toHaveText('1 file of chats is on its list but not in it: a chat’s file “gone.txt”.');
      await app.screenshot({ path: info.outputPath('pc.png') });
      await which.selectOption({ index: 1 });
      await app.click('#ck-go');
      await expect(app.locator('#ck-head')).toContainText('✓ Complete', { timeout: 20000 });
      expect(readdirSync(dir)).toHaveLength(2);
      expect(await before(app)).toBe(marks);
    } finally {
      await w.end();
    }
  });
});
