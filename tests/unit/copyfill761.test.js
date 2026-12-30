// What fills the second copy, and what goes when it is full (decision 761): the real worker, files as text.
import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/fakeidb.js';
import { GONE, LIMIT, PHOTOS, PICS, compare, copyLine, fits, inOrder, readName, shed, somePics } from '../../src/copyrule.js';

const m = new Map(), MB = 1 << 20;
let S, C, files, calls, fail, installed;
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
    if (x.op === 'pack') calls.push('pack ' + x.key);
    (await this.ready)({ data: x });
  }
  terminate() {}
}
let sizes = null; // name begins with → bytes Android says the file has
const sizeOf = (name, d) => sizes?.(name) ?? Buffer.byteLength(d, 'base64');
const phone = {
  list: async () => ({ files: [...files].map(([name, d]) => ({ name, size: sizeOf(name, d) })), free: 9e10, total: 1e11, installed }),
  get: async ({ name }) => {
    if (fail && name.startsWith(fail)) throw new Error('EIO');
    return { data: files.get(name) };
  },
  put: async ({ name, data }) => {
    if (fail && name.startsWith(fail)) throw new Error('EIO');
    calls.push('put ' + name.slice(0, name.lastIndexOf('.')));
    for (const n of [...files.keys()]) if (n.startsWith(name.slice(0, name.lastIndexOf('.') + 1))) files.delete(n);
    files.set(name, data);
    return {};
  },
  remove: async ({ keys = [], names = [] }) => {
    for (const n of [...files.keys()]) if (names.includes(n) || keys.includes(n.slice(0, n.lastIndexOf('.'))) || keys.includes(n.slice(0, n.indexOf('.')))) files.delete(n);
    return {};
  },
};
const start = async () => {
  vi.resetModules();
  S = await import('../../src/store.js');
  C = await import('../../src/secondcopy.js');
  return S.initSettings();
};
const open = () => new Promise((r) => { const q = indexedDB.open('chronicle', 5); q.onsuccess = () => r(q.result); });
const empty = async () => { const t = (await open()).transaction(['conversations', 'messages', 'kv'], 'readwrite'); for (const n of ['conversations', 'messages', 'kv']) t.objectStore(n).clear(); await new Promise((r) => (t.oncomplete = r)); };
const chat = (id, messages = [{ role: 'user', content: 'hi ' + id }], updatedAt = 5) => ({ id, title: id, createdAt: 1, updatedAt, messages });
const photo = (n = 30000) => 'data:image/jpeg;base64,' + randomBytes(n).toString('base64');
const names = (kind) => [...files.keys()].filter((n) => n.startsWith(kind + '.')).map((n) => n.split('.')[1]).sort();
const quiet = async () => { for (let n = -1; n !== calls.length; ) { n = calls.length; await new Promise((r) => setTimeout(r, 250)); } };
const settings = async () => { await S.saveSettings({ personas: [] }); await vi.waitFor(() => expect(names('s')).toHaveLength(1), 5000); };

beforeEach(async () => {
  await new Promise((r) => setTimeout(r, 80));
  m.clear();
  [files, calls, sizes, fail, installed] = [new Map(), [], null, '', 100];
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  globalThis.document = { addEventListener() {}, hidden: false };
  globalThis.Worker = RealWorker;
  globalThis.__ocmSecondCopy = phone;
  globalThis.__ocmModelStore = { free: async () => ({ freeBytes: 9e10, totalBytes: 1e11 }) };
  globalThis.__ocmCopySoon = 0;
  await start();
  await empty();
  await start();
});

describe('photos in chats', () => {
  it('an edited message has its photo again in each version: it is in the copy once, and back in every place', async () => {
    const p = photo(60000), v = (content, tail) => ({ content, images: [p], at: 1, tail });
    const list = [{ role: 'user', content: 'three', images: [p], versions: [v('one', [{ role: 'assistant', content: 'so', at: 2 }]), v('two', []), v('three', null)], vIndex: 2, at: 1 }];
    await S.conversations.put(chat('a', list));
    await C.startCopy({});
    await quiet();
    const size = [...files.values()].reduce((n, d) => n + d.length * 0.75, 0);
    expect(size).toBeLessThan(65000); // before: four times 60,000
    await settings();
    await empty();
    await start();
    expect((await S.conversations.get('a')).messages).toEqual(list);
  }, 20000);
  it('going on in the chat writes its words, not its photos again; a new photo does; a chat without photos any more has no file of them', async () => {
    const list = [{ role: 'user', content: 'look', images: [photo()], at: 1 }];
    await S.conversations.put(chat('a', list));
    await C.startCopy({});
    await quiet();
    expect(calls.filter((x) => x.startsWith('put'))).toEqual(['put p.a', 'put c.a']); // (closed between the two: the words are still due, and both are looked at again)
    calls.length = 0;
    list.push({ role: 'assistant', content: 'nice', at: 2 });
    await S.conversations.put(chat('a', list, 6));
    await quiet();
    expect(calls).toEqual(['pack chat:a', 'put c.a']);
    calls.length = 0;
    await new Promise((r) => setTimeout(r, 700)); // (a chat's photos are not written more often than their size allows)
    list.push({ role: 'user', content: 'and this', images: [photo()], at: 3 });
    await S.conversations.put(chat('a', list, 7));
    await quiet();
    expect(calls).toEqual(['pack chat:a', 'put p.a', 'put c.a']);
    await S.conversations.put(chat('a', [{ role: 'user', content: 'only words' }], 8));
    await quiet();
    expect([names('c'), names('p')]).toEqual([['a'], []]);
  }, 20000);
  it('deleted with their chat: one, and all; photos whose chat is gone go at the start', async () => {
    for (const id of ['a', 'b']) await S.conversations.put(chat(id, [{ role: 'user', content: 'look', images: [photo()] }]));
    await C.startCopy({});
    await quiet();
    expect(names('p')).toEqual(['a', 'b']);
    await S.conversations.remove('a');
    await quiet();
    expect([names('c'), names('p')]).toEqual([['b'], ['b']]);
    await S.conversations.clear();
    await quiet();
    expect([names('c'), names('p')]).toEqual([[], []]);
    files.set('p.x.5', 'left over');
    await start();
    await C.startCopy({});
    await quiet();
    expect(names('p')).toEqual([]);
  }, 20000);
  it('photos that are damaged, or that Android cannot read, cost only themselves; one it does not write leaves the words', async () => {
    const list = [{ role: 'user', content: 'look', images: [photo()], at: 1 }];
    for (const id of ['a', 'b']) await S.conversations.put(chat(id, list));
    await C.startCopy({});
    await quiet();
    await settings();
    files.set([...files.keys()].find((n) => n.startsWith('p.a.')), 'bm90IHBhY2tlZA==');
    fail = 'p.b.';
    await empty();
    await start();
    for (const id of ['a', 'b']) expect((await S.conversations.get(id)).messages).toEqual([{ ...list[0], images: [GONE] }]);
    fail = 'p.c.';
    await C.startCopy({});
    await S.conversations.put(chat('c', list));
    await quiet();
    expect(names('c')).toContain('c');
    expect(names('p')).not.toContain('c');
  }, 20000);
  it('files of the version before (photos inside the words, twice) come back as they are, and get smaller by themselves after the update', async () => {
    const p = photo(60000), list = [{ role: 'user', content: 'two', images: [p], versions: [{ content: 'one', images: [p] }, { content: 'two', images: [p] }], vIndex: 1, at: 1 }];
    await S.conversations.put(chat('a', list));
    await C.startCopy({});
    await quiet();
    await settings();
    const zip = async (v) => Buffer.from(await new Response(new Blob([JSON.stringify(v)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()).toString('base64');
    const name = [...files.keys()].find((n) => n.startsWith('c.a.')), { messages, ...rec } = { ...chat('a', list), split: 1 };
    files.set(name, await zip({ v: 1, key: 'chat:a', value: { messages, rec } }));
    files.delete([...files.keys()].find((n) => n.startsWith('p.a.')));
    const old = files.get(name).length;
    await empty();
    await start();
    expect((await S.conversations.get('a')).messages).toEqual(list);
    await C.startCopy({});
    await quiet();
    installed = 200; // the update
    await start();
    await C.startCopy({});
    await quiet();
    expect([names('c'), names('p')]).toEqual([['a'], ['a']]);
    expect([...files].filter(([n]) => /^[cp]\./.test(n)).reduce((n, [, d]) => n + d.length, 0)).toBeLessThan(old / 2.5);
  }, 20000);
  it('the newest of a chat go along, and one shown again counts as new', () => {
    const big = (c) => c.repeat(PICS / 2 - 10), found = new Map([['old', big('a')], ['mid', big('b')], ['new', big('c')]]);
    expect(Object.keys(somePics(found).pics)).toEqual(['new', 'mid']);
    expect(somePics(new Map())).toEqual({ stamp: 0, pics: {} });
    const { stamp } = somePics(found);
    expect(readName('p.x.' + stamp.toString(36))).toEqual({ key: 'pics:x', stamp });
  });
});

describe('a full copy', () => {
  const at = { 'chat:1': 1, 'chat:2': 2, 'chat:3': 3 };
  const newest = (k) => at[k.replace('pics:', 'chat:')];
  const f = (o) => new Map(Object.entries(o).map(([k, size]) => [k, { size: size * MB, stamp: 1 }]));
  const far = { free: 9e10, total: 1e11 };
  it('photos have a limit of their own, and the chats used last keep theirs', () => {
    const files = f({ 'chat:1': 1, 'chat:2': 1, 'pics:1': 30, 'pics:2': 30, 'art:1': 50 });
    expect(fits('pics:3', 4 * MB, files, newest, far)).toEqual({ ok: true, drop: [] });
    expect(fits('pics:3', 5 * MB, files, newest, far)).toEqual({ ok: true, drop: ['pics:1'] });
    expect(fits('pics:1', 35 * MB, files, newest, far)).toEqual({ ok: false, drop: [] });
    expect(PHOTOS).toBe(64 * MB);
  });
  it('for words the photos go first, then pictures of characters, then the oldest chat', () => {
    const files = f({ 'chat:1': 100, 'chat:2': 100, 'pics:1': 20, 'pics:2': 20, 'art:1': 40, settings: 20 });
    expect(LIMIT).toBe(300 * MB);
    expect(fits('chat:3', 10 * MB, files, newest, far).drop).toEqual(['pics:1']);
    expect(fits('chat:3', 30 * MB, files, newest, far).drop).toEqual(['pics:1', 'pics:2']);
    expect(fits('chat:3', 60 * MB, files, newest, far).drop).toEqual(['pics:1', 'pics:2', 'art:1']);
    expect(fits('chat:3', 81 * MB, files, newest, far).drop).toEqual(['pics:1', 'pics:2', 'art:1', 'chat:1']);
    expect(inOrder(files.keys(), newest)).toEqual(['settings', 'chat:2', 'chat:1', 'art:1', 'pics:2', 'pics:1']);
  });
  it('photos are never the reason that Chromium deletes the database, and go before pictures of characters', () => {
    const GB = 1024 * MB, room = (free) => ({ used: 3 * GB, free: 2 * GB + free * MB, total: 100 * GB });
    const files = f({ 'chat:1': 40, 'art:1': 10, 'pics:1': 10, 'pics:2': 10 });
    expect(shed(files, room(-5), newest)).toEqual(['pics:1']);
    expect(shed(files, room(-25), newest)).toEqual(['pics:1', 'pics:2', 'art:1']);
    expect(fits('pics:3', 5 * MB, files, newest, room(60)).ok).toBe(false);
  });
  it('photos are neither lost nor new by themselves: they go with their chat', () => {
    const files = f({ 'chat:1': 1, 'pics:1': 1, 'chat:2': 1, 'pics:2': 1, 'pics:3': 1 });
    expect(compare({ files, have: new Set(['chat:1']), marks: new Map([['chat:1', 1], ['chat:2', -1]]) })).toEqual({ write: [], drop: ['chat:2', 'pics:2', 'pics:3'], lost: [], check: [] });
    expect(compare({ files, have: new Set(), marks: new Map() })).toMatchObject({ drop: ['pics:3'], lost: ['chat:1', 'chat:2'] });
  });
  it('the chats used longest ago are left out, it is said, and the next start does not read and pack each of them for nothing', async () => {
    const when = new Map();
    for (let i = 0; i < 12; i++) await S.conversations.put(chat('c' + i, undefined, 100 - i)), when.set('chat:c' + i, 100 - i);
    const go = async () => { await C.startCopy({ newest: () => (k) => when.get(k) || 0 }); await quiet(); };
    await go();
    expect(names('c')).toHaveLength(12);
    // the five newest fill it, as Android says
    for (const n of [...files.keys()]) if (+n.split('.')[1].slice(1) >= 5) files.delete(n);
    sizes = (n) => (n.startsWith('c.') ? 60 * MB - 5 : 1);
    await start();
    calls.length = 0;
    await go();
    expect(names('c')).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
    expect(calls).toEqual([]); // (before: all seven, at every start)
    expect(C.copyGood()).toBe(false);
    expect(C.copySays((n) => `${Math.round(n / MB)} MB`)).toBe('The copy: words of the chats 300 MB. It is full (300 MB): 7 of the chats you used longest ago are not in it.');
    // one of them is used again: it goes in, and the oldest of the others goes
    when.set('chat:c9', 200);
    await S.conversations.put(chat('c9', [{ role: 'user', content: 'again' }], 200));
    await quiet();
    expect(names('c')).toEqual(['c0', 'c1', 'c2', 'c3', 'c9']);
  }, 30000);
  it('what the Storage page says', () => {
    const mb = (n) => `${Math.round(n / MB)} MB`;
    const files = f({ settings: 1, 'chat:1': 30, 'pics:1': 20, 'art:1': 38 });
    expect(copyLine(files, new Map(), true, mb)).toBe('The copy: words of the chats 30 MB, photos in them 20 MB, characters’ pictures 38 MB, settings 1 MB.');
    expect(copyLine(files, new Map([['chat:2', 'full'], ['chat:3', 'big'], ['art:2', 'full']]), false, mb)).toMatch(/It is full \(300 MB\): 1 of the chats you used longest ago is not in it\. 1 chat is too big for it\. There is no place in it for 1 character’s picture\.$/);
    expect(copyLine(files, new Map(), false, mb, true)).toMatch(/The copy is being brought up to date\.$/); // (the first copy, or after an update)
    expect(copyLine(files, new Map(), false, mb)).toMatch(/not up to date: too little room, or Android gives no answer\.$/);
  });
});

describe('review of 761', () => {
  const back = async (id) => { await settings(); await empty(); await start(); return S.conversations.get(id); };
  it('words that begin with the address of a picture are words: with a quote in them the whole chat was damaged and thrown away, line ends came back as \\n, and without room for photos they were a grey square', async () => {
    const pic = 'data:image/png;base64,' + 'A'.repeat(5000);
    const list = [`${pic}" alt="x"> what is this?`, `${pic}\nWhat is this?`, `${pic} what is this?`, `data:image/svg+xml;utf8,<svg a='${'b'.repeat(5000)}' c="d">`, `ocm-pic:x`].map((content, at) => ({ role: 'user', content, at }));
    list.push({ role: 'user', content: 'x', at: 9, seen: { [pic]: 1 }, m: new Map([['k', pic]]), s: new Set([pic]), images: [pic, 'data:image/png;base64,QUJD'] }, null);
    await S.conversations.put(chat('a', list));
    await C.startCopy({});
    await quiet();
    expect((await back('a')).messages).toEqual(list);
    fail = 'p.';
    await C.startCopy({});
    await S.conversations.put(chat('b', list));
    await quiet();
    expect((await back('b')).messages.slice(0, 5)).toEqual(list.slice(0, 5));
  }, 20000);
  /** The files of the copy are those of c0…: Android says that they fill it but for so much. */
  const fill = async (n, less, more = {}) => {
    const when = new Map(), go = async () => { await C.startCopy({ newest: () => (k) => when.get(k) || 0 }); await quiet(); };
    for (let i = 0; i < n; i++) await S.conversations.put(chat('c' + i, more[i], 100 - i)), when.set('chat:c' + i, 100 - i);
    await go();
    for (const f of [...files.keys()]) if (f !== [...files.keys()].find((x) => x.startsWith('c.c0.'))) files.delete(f);
    sizes = (f) => (f.startsWith('c.c0.') ? LIMIT - less : undefined);
    await start();
    calls.length = 0;
    await go();
    return go;
  };
  const noise = (n) => photo(n).slice(30); // (does not pack)
  it('a chat for which there is no place does not keep the smaller, older ones out', async () => {
    await fill(5, 300000, { 1: [{ role: 'user', content: noise(400000), images: [photo()] }] });
    expect(names('c')).toEqual(['c0', 'c2', 'c3', 'c4']);
    expect(calls).not.toContain('put p.c1'); // (nor are its photos written without it, and thrown away at the next start)
    expect(C.copySays(String)).toMatch(/1 of the chats you used longest ago is not in it\.$/);
  }, 20000);
  it('a character’s picture goes in although the copy is full, when it is full of photos', async () => {
    await S.conversations.put(chat('a', [{ role: 'user', content: 'look', images: [photo()] }]));
    await C.startCopy({});
    await quiet();
    sizes = (f) => (f.startsWith('p.') ? LIMIT - 9000 : undefined);
    await start();
    await C.startCopy({});
    await S.art.put('mira', photo(9000));
    await quiet();
    expect([names('a'), names('p')]).toEqual([['mira'], []]);
  }, 20000);
  it('photos for which there was no place, or that Android did not write, come in later, at the start too; and are not looked at again before there is room', async () => {
    for (const id of ['a', 'b']) await S.conversations.put(chat(id, [{ role: 'user', content: 'look', images: [photo()] }], id === 'a' ? 5 : 6));
    const go = async () => { await C.startCopy({ newest: () => (k) => ({ 'chat:b': 6, 'chat:a': 5 })[k] || 0 }); await quiet(); };
    fail = 'p.a.';
    await go();
    expect([names('c'), names('p')]).toEqual([['a', 'b'], ['b']]);
    fail = '';
    sizes = (f) => (f.startsWith('p.b.') ? PHOTOS - 1000 : undefined);
    calls.length = 0;
    await start();
    await go();
    expect(calls).toEqual([]);
    sizes = null;
    await start();
    await go();
    expect(calls).toEqual(['pack chat:a', 'put p.a']);
    calls.length = 0;
    await start();
    await go();
    expect(calls).toEqual([]);
    // closed between the new file of photos and the end of the old one: which is the new one is looked up
    files.set('p.b.2gosa7pa2gv', files.get([...files.keys()].find((n) => n.startsWith('p.b.'))));
    await start();
    await go();
    expect(calls).toEqual(['pack chat:b', 'put p.b']);
    // those of a chat used later take the place of an older one's
    fail = 'p.b.';
    await S.conversations.put(chat('b', [{ role: 'user', content: 'look', images: [photo()] }], 6));
    await quiet();
    fail = '';
    sizes = (f) => (f.startsWith('p.a.') ? PHOTOS - 1000 : f.startsWith('p.b.') ? 9 : undefined);
    calls.length = 0;
    await start();
    await go();
    expect(calls).toEqual(['pack chat:b', 'put p.b']);
    expect(names('p')).toEqual(['b']);
  }, 20000);
  it('closed in the middle of the look after an update: the next start goes on with it', async () => {
    for (let i = 0; i < 3; i++) await S.conversations.put(chat('c' + i));
    await C.startCopy({});
    await quiet();
    await start();
    await C.startCopy({});
    await quiet();
    // an older version of the app changed c2, and left no mark
    const t = (await open()).transaction(['messages'], 'readwrite');
    t.objectStore('messages').put([{ role: 'user', content: 'changed there, and longer than before' }], 'c2');
    await new Promise((r) => (t.oncomplete = r));
    installed = 200;
    await start();
    globalThis.__ocmModelStore = { free: async () => ({ freeBytes: 6e7, totalBytes: 1e11 }) }; // (nothing is looked at in this run)
    calls.length = 0;
    await C.startCopy({});
    await quiet();
    expect(calls).toEqual([]);
    globalThis.__ocmModelStore = { free: async () => ({ freeBytes: 9e10, totalBytes: 1e11 }) };
    await start();
    await C.startCopy({});
    await quiet();
    expect(calls).toContain('put c.c2');
    calls.length = 0;
    await start();
    await C.startCopy({});
    await quiet();
    expect(calls).toEqual([]); // once
  }, 20000);
  it('a picture at each step: the photos of the chat are not written each time, its words are; and all of it when you leave the app', async () => {
    const list = [{ role: 'user', content: 'go on', images: [photo(100000)], at: 1 }];
    await S.conversations.put(chat('a', list));
    await C.startCopy({});
    await quiet();
    calls.length = 0;
    list.push({ role: 'assistant', content: 'one', images: [photo(20000)], at: 2 });
    await S.conversations.put(chat('a', list, 6));
    await quiet();
    expect(calls).toEqual(['pack chat:a', 'put c.a']);
    globalThis.document.hidden = true;
    list.push({ role: 'assistant', content: 'two', images: [photo(20000)], at: 3 });
    await S.conversations.put(chat('a', list, 7));
    await quiet();
    expect(calls.slice(2)).toEqual(['pack chat:a', 'put p.a', 'put c.a']);
    expect((await back('a')).messages).toEqual(list);
  }, 20000);
  it('photos that Android could not read once are asked for once more', async () => {
    const list = [{ role: 'user', content: 'look', images: [photo()], at: 1 }];
    await S.conversations.put(chat('a', list));
    await C.startCopy({});
    await quiet();
    await settings();
    await empty();
    fail = 'p.';
    setTimeout(() => (fail = ''), 250);
    await start();
    expect((await S.conversations.get('a')).messages).toEqual(list);
  }, 20000);
  it('photos that cannot be written do not make the words out of date', async () => {
    fail = 'p.';
    await S.conversations.put(chat('a', [{ role: 'user', content: 'look', images: [photo()] }]));
    await C.startCopy({});
    await settings();
    await quiet();
    expect(names('c')).toEqual(['a']);
    const now = Date.now(), clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 20 * 60000);
    const good = C.copyGood();
    clock.mockRestore();
    expect(good).toBe(true);
  }, 20000);
  it('Android gives no answer: the Storage page says so', async () => {
    const { list } = phone;
    phone.list = async () => { throw new Error('EIO'); };
    await C.startCopy({}).catch(() => {});
    phone.list = list;
    expect(C.copySays(String)).toMatch(/not up to date/);
  });
});
