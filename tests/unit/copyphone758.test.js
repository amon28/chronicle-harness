// Review of the second copy (decision 758) as a phone may treat it: Android gives no answer, cannot delete, is full for months; a chat full of photos.
import { beforeEach, expect, it, vi } from 'vitest';
import { ctl } from './helpers/fakeidb.js';
import { GONE, noPics } from '../../src/copyrule.js';
import { downloadWords, roomLine, roomWords } from '../../src/roomwarn.js';

const m = new Map();
let S, C, files, calls, dead, free, hidden, worker;
const never = () => new Promise(() => {});
/** The real worker, in this thread. */
class RealWorker {
  constructor() {
    this.ready = (async () => {
      globalThis.self = { postMessage: (x) => this.onmessage({ data: x }) };
      vi.resetModules();
      await import('../../src/secondcopy.worker.js');
      return self.onmessage;
    })();
  }
  async postMessage(x) {
    worker.push(x);
    (await this.ready)({ data: x });
  }
  terminate() {}
}
const phone = {
  list: async () => (calls.push('list'), dead.has('list') ? never() : { files: [...files].map(([name, d]) => ({ name, size: d.length * 0.75 })), free: 9e10, total: 1e11 }),
  get: async ({ name }) => (calls.push('get ' + name), dead.has('get') ? never() : { data: files.get(name) }),
  put: async ({ name, data }) => {
    calls.push('put ' + name);
    const key = name.slice(0, name.lastIndexOf('.') + 1);
    for (const n of [...files.keys()]) if (n.startsWith(key)) files.delete(n);
    files.set(name, data);
    return {};
  },
  remove: async ({ keys = [], names = [] }) => {
    if (dead.has('remove')) throw new Error('1 files could not be deleted');
    for (const n of [...files.keys()]) if (names.includes(n) || keys.includes(n.slice(0, n.lastIndexOf('.'))) || keys.includes(n.slice(0, n.indexOf('.')))) files.delete(n);
    return {};
  },
};
const start = async (step) => {
  vi.resetModules();
  S = await import('../../src/store.js');
  C = await import('../../src/secondcopy.js');
  return S.initSettings(step);
};
const open = () => new Promise((r) => { const q = indexedDB.open('chronicle', 5); q.onsuccess = () => r(q.result); });
const empty = async () => { const t = (await open()).transaction(['conversations', 'messages', 'kv'], 'readwrite'); for (const n of ['conversations', 'messages', 'kv']) t.objectStore(n).clear(); await new Promise((r) => (t.oncomplete = r)); };
const chat = (id, messages = [{ role: 'user', content: 'hi ' + id }]) => ({ id, title: id, createdAt: 1, updatedAt: 5, messages });
const has = (kind) => [...files.keys()].filter((n) => n.startsWith(kind + '.')).length;
const unpacked = async (name) => JSON.parse(await new Response(new Blob([Buffer.from(files.get(name), 'base64')]).stream().pipeThrough(new DecompressionStream('gzip'))).text()).value;

beforeEach(async () => {
  await new Promise((r) => setTimeout(r, 80));
  m.clear();
  [files, calls, dead, free, hidden, worker] = [new Map(), [], new Set(), 9e10, false, []];
  ctl.fail = 0;
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  globalThis.document = { addEventListener() {}, get hidden() { return hidden; } };
  globalThis.Worker = RealWorker;
  globalThis.__ocmSecondCopy = phone;
  globalThis.__ocmModelStore = { free: async () => ({ freeBytes: free, totalBytes: 1e11 }) };
  globalThis.__ocmCopySoon = 0;
  globalThis.__ocmCopyAnswer = 300;
  await start();
  await empty();
  calls.length = 0;
  await start();
});

it('review: Android never says what is in the copy: the app starts all the same, and says that it looks', async () => {
  dead.add('list');
  const said = [];
  globalThis.__ocmCopyAnswer = 1800;
  const r = await Promise.race([start((n, of) => said.push([n, of])), new Promise((r) => setTimeout(r, 8000, 'the page is still empty'))]);
  expect(r).not.toBe('the page is still empty');
  expect(said[0]).toEqual([0, 0]);
}, 15000);
it('review: Android stops answering in the middle of it: the app starts, the rest waits in the copy, and nothing gets the value of another', async () => {
  await S.saveSettings({ personas: [{ id: 'p', name: 'Mira' }] });
  for (let i = 0; i < 6; i++) await S.conversations.put(chat('c' + i));
  await C.startCopy({});
  await vi.waitFor(() => expect(files.size).toBe(7), 5000);
  await empty();
  dead.add('get');
  const r = await Promise.race([start(), new Promise((r) => setTimeout(r, 4000, 'the page is still empty'))]);
  expect(r).not.toBe('the page is still empty');
  expect(S.cameBack().waiting).toHaveLength(7);
  expect(files.size).toBe(7);
  expect(calls.filter((c) => c.startsWith('get')).length).toBeLessThan(8); // not each of them waited for
}, 15000);
it('review: Android could not delete a file: a deleted chat does not come back as a lost one, at the start after the next either', async () => {
  await S.conversations.put(chat('a'));
  await S.conversations.put(chat('b'));
  await C.startCopy({});
  await vi.waitFor(() => expect(has('c')).toBe(2), 5000);
  dead.add('remove');
  await S.conversations.remove('a');
  await start();
  await C.startCopy({}); // it tries again, in vain
  dead.clear();
  for (let i = 0; i < 2; i++) {
    await start();
    await C.startCopy({});
    expect(await S.conversations.ids()).toEqual(['b']);
  }
  expect(has('c')).toBe(1);
}, 15000);
it('review: a chat full of attached photos is copied with the newest of them (761), a small one with all; and the same chat in a backup takes its place', async () => {
  const photo = (n) => 'data:image/jpeg;base64,' + Buffer.from(crypto.getRandomValues(new Uint8Array(50000))).toString('base64').repeat(n);
  const own = photo(1), said = 'I wrote "data:image/png;base64,' + 'A'.repeat(5000) + '" myself, and ocm-pic:x-1';
  const many = Array.from({ length: 4 }, (_, i) => ({ role: 'user', content: 'look ' + i, images: [photo(20)] })), tool = photo(1);
  const all = [...many, { role: 'assistant', content: said, rounds: [{ calls: [{ name: 'view_images', images: [tool], bytes: new Uint8Array([1, 2]) }] }] }];
  await S.conversations.put(chat('few', [{ role: 'user', content: 'one', images: [own] }, { role: 'assistant', content: said }]));
  await S.conversations.put(chat('many', all));
  await C.startCopy({});
  await vi.waitFor(() => expect([has('c'), has('p')]).toEqual([2, 2]), 8000);
  const name = (id) => [...files.keys()].find((n) => n.startsWith(`c.${id}.`));
  for (const id of ['few', 'many']) expect(files.get(name(id)).length).toBeLessThan(5000); // the words alone
  await S.saveSettings({ personas: [] });
  await vi.waitFor(() => expect(has('s')).toBe(1), 5000);
  await empty();
  await start();
  const [few, back] = [await S.conversations.get('few'), await S.conversations.get('many')];
  expect(few.messages).toEqual([{ role: 'user', content: 'one', images: [own] }, { role: 'assistant', content: said }]);
  expect(few.updatedAt).toBe(5);
  expect(back.messages).toEqual([{ ...many[0], images: [GONE] }, ...all.slice(1)]);
  expect(back.updatedAt).toBe(4); // a moment older: “Merge newest backup” brings it whole
  expect(back.pics).toBeUndefined();
}, 30000);
it('review: pictures are found in the JSON only where they are a value of their own', () => {
  const pic = 'data:image/png;base64,' + 'B'.repeat(5000);
  const v = { a: pic, b: `\\"${pic}\\"`, c: `"${pic}"`, d: ['data:image/gif;base64,QUJD', pic], e: 'end "data:image/' };
  const r = noPics(JSON.stringify(v));
  expect(JSON.parse(r.text)).toEqual({ ...v, a: GONE, d: [v.d[0], GONE] });
  expect(r.bytes).toBeGreaterThan(10000);
});
it('review: the copy is called good only while it is: not in a browser, not before it was looked at, not when nothing was written for lack of room', async () => {
  expect(C.copyGood()).toBe(null);
  await S.conversations.put(chat('a'));
  free = 60 * 1048576; // under 96 MB: nothing is written
  await C.startCopy({});
  expect(C.copyGood()).toBe(false); // it has never been in it
  await start();
  await C.startCopy({});
  expect(C.copyGood()).toBe(false);
  free = 9e10;
  await start();
  await C.startCopy({});
  await vi.waitFor(() => expect(C.copyGood()).toBe(true), 5000);
  await S.conversations.put(chat('a', [{ role: 'user', content: 'new' }]));
  expect(C.copyGood()).toBe(true); // a moment behind
  // …and full for a month: the copy is a month old
  free = 60 * 1048576;
  await S.conversations.put(chat('a', [{ role: 'user', content: 'newer' }]));
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 30 * 864e5);
  expect(C.copyGood()).toBe(false);
  await start();
  await C.startCopy({});
  expect(C.copyGood()).toBe(false);
  clock.mockRestore();
  delete globalThis.__ocmSecondCopy;
  expect(C.copyGood()).toBe(false);
}, 20000);
it('review: Android gives no list at all: the copy is not called good', async () => {
  dead.add('list');
  await C.startCopy({}).catch(() => {});
  expect(C.copyGood()).toBe(false);
});
it('review: what is said about a full phone is as calm as the copy deserves', () => {
  const GB = 2 ** 30;
  const s = { level: 'soon', free: 2.6 * GB, from: 2 * GB, need: 0.4 * GB };
  const all = /all your chats, characters and settings/;
  for (const good of [false, null, undefined]) {
    expect(roomWords(s, good).text).toMatch(all);
    expect(downloadWords(4 * GB, { free: 5 * GB, total: 200 * GB }, 'After it', good)).toMatch(all);
    expect(roomLine(s, good)).toContain('can delete all your chats');
  }
  for (const text of [roomWords(s, true).text, roomWords({ ...s, level: 'now' }, true).text, roomLine(s, true), downloadWords(4 * GB, { free: 5 * GB, total: 200 * GB }, 'After it', true)]) {
    expect(text).not.toMatch(/all your chats/);
    expect(text).toMatch(/come back by themselves/);
    expect(text).toMatch(/pictures and files/);
  }
});
it('review: words of the copy over an older record (the phone went off before the save was on the disk): the photos that the copy left out stay', async () => {
  const photo = 'data:image/jpeg;base64,' + Buffer.from(crypto.getRandomValues(new Uint8Array(50000))).toString('base64').repeat(90);
  const old = [{ role: 'user', content: 'look', images: [photo] }];
  await S.conversations.put(chat('a', old));
  await C.startCopy({});
  await vi.waitFor(() => expect(has('c')).toBe(1), 8000);
  const d = await open();
  const before = await new Promise((r) => { const t = d.transaction(['conversations', 'messages', 'kv']); const q = [t.objectStore('conversations').get('a'), t.objectStore('messages').get('a'), t.objectStore('kv').get('cp:chat:a')]; t.oncomplete = () => r(q.map((x) => x.result)); });
  await S.conversations.put({ ...chat('a', [...old, { role: 'assistant', content: 'seen' }]), updatedAt: 9 });
  await vi.waitFor(async () => expect((await unpacked([...files.keys()].find((n) => n.startsWith('c.a.')))).messages).toHaveLength(2), 8000);
  const t = d.transaction(['conversations', 'messages', 'kv'], 'readwrite');
  t.objectStore('conversations').put(before[0]);
  t.objectStore('messages').put(before[1], 'a');
  t.objectStore('kv').put(before[2], 'cp:chat:a');
  await new Promise((r) => (t.oncomplete = r));
  await start();
  await C.startCopy({});
  const now = (await S.conversations.get('a')).messages;
  expect(now.map((x) => x.content)).toEqual(['look', 'seen']);
  expect(now[0].images[0] === photo).toBe(true);
}, 30000);
