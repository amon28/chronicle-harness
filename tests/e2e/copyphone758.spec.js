import { test, expect, send, closeSheets } from './helpers.js';

// Review of decision 758: what the owner reads about a nearly full phone goes with what the second copy has, and a start does not hang on Android.
test.use({ appSettings: { apiKey: 'good-key-758' } });
const GB = 1024 ** 3;
const fakes = (mode) => {
  if (window !== top) return;
  const GB = 1024 ** 3;
  globalThis.__ocmCopySoon = 0;
  navigator.storage.estimate = async () => ({ usage: 1.2 * GB, quota: 9 * GB });
  globalThis.__ocmSecondCopy = Object.fromEntries(['list', 'get', 'put', 'remove'].map((op) => [op, (m) => globalThis.__copy758(op, m)]));
  globalThis.__ocmModelStore = {
    free: async () => ({ freeBytes: Number(localStorage.getItem('free758')) || 90 * GB, totalBytes: 128 * GB }),
    usage: async () => ({ total: 3 * GB, free: Number(localStorage.getItem('free758')), webview: 0.4 * GB, linux: { installed: false }, areas: { other: [{ name: 'no_backup', bytes: 84 * 1048576 }] } }),
    addListener: async () => ({ remove() {} }), list: async () => ({ models: [], partial: [] }), temp: async () => ({ bytes: 0, items: [] }),
  };
};
async function phone(app) {
  const p = { files: new Map(), says: [], silent: false };
  await app.exposeFunction('__copy758', (op, m) => {
    if (p.silent) return new Promise(() => {});
    if (op === 'list') return { files: [...p.files].map(([name, d]) => ({ name, size: d.length })), total: 128 * GB };
    if (op === 'get') return { data: p.files.get(m.name) };
    const [keys, names] = op === 'put' ? [[m.name.slice(0, m.name.lastIndexOf('.'))], []] : [m.keys || [], m.names || []];
    for (const n of [...p.files.keys()]) if (names.includes(n) || keys.includes(n.slice(0, n.lastIndexOf('.'))) || keys.includes(n.slice(0, n.indexOf('.')))) p.files.delete(n);
    if (op === 'put') p.files.set(m.name, m.data);
    return {};
  });
  await app.addInitScript(fakes);
  app.on('dialog', (d) => (p.says.push(d.message()), d.dismiss()));
  await start(app);
  return p;
}
const start = async (app, ms = 30000) => {
  await app.goto('/');
  await app.waitForSelector('body[data-ready="1"]', { timeout: ms });
};
const free = (app, gb) => app.evaluate((n) => (localStorage.setItem('free758', String(n)), document.dispatchEvent(new Event('visibilitychange'))), gb * GB);
const inFiles = (p, kind) => [...p.files.keys()].filter((n) => n.startsWith(kind + '.')).length;
const note = (app) => app.locator('.room-note');

test('review: with a second copy that has everything the warning says what comes back by itself; without one it says that all can go', async ({ app }) => {
  const p = await phone(app);
  await send(app, 'A message worth keeping');
  await expect.poll(() => [inFiles(p, 'c'), inFiles(p, 's')]).toEqual([1, 1]);
  await free(app, 90); // (it counts the first seconds from here)
  await app.waitForTimeout(8500);
  await free(app, 2.6);
  await expect(note(app)).toContainText('With less than 2 GB, Android’s browser part can delete the app’s database. Your chats’ words, characters and settings come back by themselves; most pictures and files in chats do not. Make about 410 MB of room.');
  await note(app).getByText('Not now').click();
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="storage"]');
  await expect(app.locator('#stg-room')).toContainText('of room: with less than 2 GB Android’s browser part can delete most pictures and files in your chats. Words, characters and settings come back by themselves.');
  await expect(app.locator('#stg-groups')).toContainText('Second copy of your chats and settings');
  await closeSheets(app);
  // Android gives no answer any more: nobody knows what is in it
  p.silent = true;
  await app.evaluate(() => localStorage.removeItem('ocm_roomSaid'));
  await app.addInitScript(() => (globalThis.__ocmCopyAnswer = 500));
  await start(app);
  await free(app, 90);
  await app.waitForTimeout(8500);
  await free(app, 1.5);
  await expect(note(app)).toContainText('can now delete the app’s database: all your chats, characters and settings.');
});

test('review: the settings are gone and Android never says what is in the copy: the app starts, and says meanwhile what it waits for', async ({ app }) => {
  const p = await phone(app);
  await send(app, 'A message worth keeping');
  await expect.poll(() => inFiles(p, 'c')).toBe(1);
  await app.route('**/empty758.html', (r) => r.fulfill({ contentType: 'text/html', body: 'nothing' }));
  await app.goto('/empty758.html');
  await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
    const d = e.target.result, t = d.transaction([...d.objectStoreNames], 'readwrite');
    for (const n of d.objectStoreNames) t.objectStore(n).clear();
    t.oncomplete = () => (d.close(), res());
  })));
  p.silent = true;
  await app.addInitScript(() => (globalThis.__ocmCopyAnswer = 4000));
  await app.goto('/');
  await expect(app.locator('.bringing')).toHaveText('Looking for your chats…');
  await app.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
  await expect(app.locator('.bringing')).toHaveCount(0);
  expect(inFiles(p, 'c')).toBe(1);
});
