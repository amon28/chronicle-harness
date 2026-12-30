import { test, expect } from './helpers.js';

// A big file (a long sound, a video) is handed to Android in pieces: as one message it does not fit into the app's memory

const SIZE = 9 * 1024 * 1024 + 7;

async function open(app) {
  await app.evaluate(async (n) => {
    const data = new Uint8Array(n);
    for (let i = 0; i < n; i += 101) data[i] = i % 251;
    const put = (store, v) => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const t = r.result.transaction(store, 'readwrite'); t.objectStore(store).put(v); t.oncomplete = res; }; });
    await put('conversations', { id: 'wc1', title: 'Big chat', createdAt: 1, updatedAt: 5, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: 1 }] });
    await put('workspaces', { id: 'wc1', files: { 'mix.bin': { data, mtime: Date.now() } } });
  }, SIZE);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  // the phone: its own Folder and Share plugins; its Filesystem is the browser's stand-in (a database), and every piece is a put
  await app.evaluate(() => {
    const g = (globalThis.__phone = { pieces: [], shared: [], saved: [], free: 10e9 });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v, ...more) {
      if (v?.type === 'file' && /\/share\//.test(v.path)) g.pieces.push(v.content.length);
      return put.call(this, v, ...more);
    };
    const disc = (how, path) => new Promise((res) => { const r = indexedDB.open('Disc'); r.onsuccess = () => { const q = r.result.transaction('FileStorage', 'readwrite').objectStore('FileStorage')[how](path); q.onsuccess = () => (r.result.close(), res(q.result)); }; });
    g.left = () => disc('getAllKeys').then((l) => l.filter((k) => /\/share\/save\/./.test(k)));
    g.whole = async (path) => {
      const s = atob((await disc('get', '/CACHE/' + path)).content);
      let right = true;
      for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) !== (i % 101 ? 0 : i % 251)) right = false;
      return { n: s.length, right };
    };
    globalThis.__ocmModelStore = { device: async () => ({ freeBytes: g.free }) };
    globalThis.__ocmPhoneFolder = {
      saveCached: async (o) => (g.saved.push({ ...o, ...(await g.whole(o.path)) }), await disc('delete', '/CACHE/' + o.path), o.how === 'as' ? { saved: true, name: 'my ' + o.name } : { name: o.name, folder: 'Download/Chronicle' }),
    };
    // from here on the page takes itself for the app on a phone (Share is loaded at its first use)
    globalThis.androidBridge = {};
    globalThis.Capacitor.PluginHeaders = [{ name: 'Share', methods: [{ name: 'share', rtype: 'promise' }] }];
    globalThis.Capacitor.nativePromise = async (plugin, how, o) => (g.shared.push([plugin, how, o]), { activityType: '' });
  });
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.locator('#wsm-list .wsm-row', { hasText: 'Big chat' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'mix.bin' }).locator('.wsm-open').click();
}
const phone = (app, f) => app.evaluate(f);

test('Download, Save as and Share of a big file: pieces of 4 MB, and it arrives whole', async ({ app }) => {
  await open(app);
  await app.click('#preview-download');
  await expect(app.locator('.toast').last()).toContainText('Saved to Download/Chronicle/mix.bin');
  await app.click('#preview-saveas');
  await expect(app.locator('.toast').last()).toContainText('Saved my mix.bin');
  expect(await phone(app, () => globalThis.__phone.saved)).toMatchObject([
    { how: 'download', name: 'mix.bin', size: SIZE, n: SIZE, right: true },
    { how: 'as', name: 'mix.bin', size: SIZE, n: SIZE, right: true },
  ]);
  expect(await phone(app, () => globalThis.__phone.left())).toEqual([]);

  await app.click('#preview-share');
  await expect.poll(() => phone(app, () => globalThis.__phone.shared)).toEqual([['Share', 'share', { title: 'mix.bin', files: ['/CACHE/share/mix.bin'] }]]);
  expect(await phone(app, () => globalThis.__phone.whole('share/mix.bin'))).toEqual({ n: SIZE, right: true });
  const pieces = await phone(app, () => globalThis.__phone.pieces); // how long the text of the file is after each
  expect(pieces).toHaveLength(9); // three for each of the three
  for (let i = 0; i < 9; i++) expect(pieces[i] - (i % 3 ? pieces[i - 1] : 0)).toBeLessThan(5.6e6);
});

test('a big file is not begun when the phone has no room for it', async ({ app }) => {
  await open(app);
  await phone(app, () => (globalThis.__phone.free = 30e6)); // once fits, twice does not
  await app.click('#preview-download');
  await expect(app.locator('.toast').last()).toContainText('not enough room on the phone');
  expect(await phone(app, () => globalThis.__phone.pieces)).toEqual([]);
  await app.click('#preview-saveas'); // maybe onto a card
  await expect(app.locator('.toast').last()).toContainText('Saved my mix.bin');
  await phone(app, () => ((globalThis.__phone.free = 20e6), (globalThis.__phone.pieces.length = 0)));
  await app.click('#preview-share');
  await expect(app.locator('.toast').last()).toContainText('Could not share: not enough room on the phone');
  expect(await phone(app, () => globalThis.__phone.pieces)).toEqual([]);
});
