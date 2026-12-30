// The second copy (decision 758), the database's side: each change and each deletion leaves its mark in the same transaction, and a lost database comes back before the start reads anything.
import { beforeEach, expect, it, vi } from 'vitest';
import { ctl } from './helpers/fakeidb.js';

const m = new Map();
let S, files, calls, broken, installed, stuck, deaf;
/** The worker without packing: one thing of the database as text, and back. */
class FakeWorker {
  postMessage({ id, op, key, data }) {
    const done = (x) => setTimeout(() => this.onmessage({ data: { id, ...x } }), 1);
    if (op === 'unpack') return void (data === 'damaged' ? done({ error: 'not gzip', bad: true }) : done({ value: JSON.parse(data) }));
    const q = indexedDB.open('chronicle', 5);
    q.onsuccess = () => {
      const t = q.result.transaction(['conversations', 'messages', 'kv']);
      const chat = key.startsWith('chat:') && key.slice(5);
      const [a, b, s] = [chat ? t.objectStore('conversations').get(chat) : t.objectStore('kv').get(key), chat ? t.objectStore('messages').get(chat) : null, t.objectStore('kv').get('cp:' + key)];
      t.oncomplete = () => {
        const text = JSON.stringify(chat ? { rec: a.result, messages: b.result } : a.result);
        done({ value: a.result === undefined ? null : { stamp: Math.max(0, s.result || 0), size: text.length, data: text } });
      };
    };
  }
  terminate() {}
}
const phone = {
  list: async () => {
    if (broken-- > 0) throw new Error('no answer');
    return { files: [...files].map(([name, d]) => ({ name, size: d.length })), free: 9e10, total: 1e11, installed };
  },
  get: async ({ name }) => {
    if (deaf?.(name)) throw new Error('not now');
    return { data: files.get(name) };
  },
  put: async ({ name, data }) => {
    calls.push('put ' + name);
    files.set(name, data);
    for (const n of [...files.keys()]) if (n !== name && n.startsWith(name.slice(0, name.lastIndexOf('.') + 1))) files.delete(n);
    return {};
  },
  remove: async ({ keys = [], names = [] }) => {
    calls.push('remove ' + keys.join());
    if (stuck) throw new Error('1 files could not be deleted');
    for (const n of [...files.keys()]) if (names.includes(n) || keys.includes(n.slice(0, n.lastIndexOf('.'))) || keys.includes(n.slice(0, n.indexOf('.')))) files.delete(n);
    return {};
  },
};
const start = async () => {
  vi.resetModules();
  S = await import('../../src/store.js');
  return S.initSettings();
};
const open = () => new Promise((r) => { const q = indexedDB.open('chronicle', 5); q.onsuccess = () => r(q.result); });
const mark = async (key) => { const s = (await open()).transaction('kv').objectStore('kv').get('cp:' + key); return new Promise((r) => (s.onsuccess = () => r(s.result))); };
const empty = async () => { const t = (await open()).transaction(['conversations', 'messages', 'kv', 'workspaces', 'wsfiles'], 'readwrite'); for (const n of ['conversations', 'messages', 'kv']) t.objectStore(n).clear(); await new Promise((r) => (t.oncomplete = r)); };
const chat = (id, text = 'hi') => ({ id, title: id, createdAt: 1, updatedAt: 5, messages: [{ role: 'user', content: text }] });
const copy = async () => { const C = await import('../../src/secondcopy.js'); await C.startCopy({}); await vi.waitFor(() => expect([...files.keys()].filter((n) => n.startsWith('c.')).length).toBeGreaterThan(0)); return C; };

beforeEach(async () => {
  await new Promise((r) => setTimeout(r, 80)); // (the page before still copies)
  m.clear();
  [files, calls, broken, installed, stuck, deaf] = [new Map(), [], 0, 100, false, null];
  ctl.puts.length = 0;
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  globalThis.document ??= { addEventListener() {}, hidden: false };
  globalThis.Worker = FakeWorker;
  globalThis.__ocmSecondCopy = phone;
  globalThis.__ocmCopySoon = 0;
  await start();
  await empty();
  await start();
});

it('a save leaves a later mark each time, a deletion -1, "Delete all" one for all', async () => {
  await S.conversations.put(chat('a'));
  const first = await mark('chat:a');
  await S.conversations.putHead({ ...chat('a'), pinned: true });
  expect(await mark('chat:a')).toBeGreaterThan(first);
  await S.conversations.put({ ...chat('t'), temp: true });
  expect(await mark('chat:t')).toBeUndefined();
  await S.conversations.remove('a');
  expect(await mark('chat:a')).toBe(-1);
  await S.conversations.put(chat('b'));
  await S.conversations.clear();
  expect(await mark('chat:b')).toBeUndefined();
  expect(await mark('*')).toBeGreaterThan(first);
  expect(calls).toEqual(expect.arrayContaining(['remove c.a,p.a', 'remove c,p']));
  await S.art.put('p', 'data:x');
  expect(await mark('art:p')).toBeGreaterThan(0);
  await S.pics.put('q', new Blob(['x']));
  expect(await mark('pic:q')).toBeUndefined();
});
it('a deletion the database refuses: the chat goes into the copy again', async () => {
  await S.conversations.put(chat('a'));
  await copy();
  ctl.fail = 1;
  await S.conversations.remove('a').catch(() => {});
  ctl.fail = 0;
  await vi.waitFor(() => expect([...files.keys()].filter((n) => n.startsWith('c.'))).toHaveLength(1));
});
it('the database is empty at the start: settings and chats are there before the app reads them; Android gave no answer the first time', async () => {
  await S.saveSettings({ personas: [{ id: 'p', name: 'Mira' }] });
  await S.conversations.put(chat('a', 'the words'));
  await copy();
  await vi.waitFor(() => expect([...files.keys()].some((n) => n.startsWith('s.'))).toBe(true));
  await empty();
  broken = 1;
  const s = await start();
  expect(s.personas[0].name).toBe('Mira');
  expect(S.settingsWere()).toBe('copy');
  expect((await S.conversations.get('a')).messages[0].content).toBe('the words');
  expect(S.cameBack()).toMatchObject({ of: 1, chats: 1, bad: 0, waiting: [], settings: true });
  expect(files.has('c.a.' + (await mark('chat:a')).toString(36))).toBe(true); // the mark of its file: it is not copied again
  // closed before you were told: the next start knows it still
  await start();
  expect(S.settingsWere()).toBe('there');
  expect(await S.copyNote.get()).toMatchObject({ of: 1, chats: 1, settings: true });
});
it('no copy, or no database that lost anything: nothing comes', async () => {
  expect(S.settingsWere()).toBe('none');
  expect(S.cameBack()).toBe(null);
});
it('one damaged file: the others come, and the settings of a damaged one begin anew', async () => {
  await S.saveSettings({ personas: [{ id: 'p', name: 'Mira' }] });
  await S.conversations.put(chat('a'));
  await S.conversations.put(chat('b'));
  await copy();
  await vi.waitFor(() => expect(files.size).toBe(3));
  for (const n of [...files.keys()]) if (/^(s\.|c\.a)/.test(n)) files.set(n, 'damaged');
  await empty();
  await start();
  expect(S.cameBack()).toMatchObject({ of: 2, chats: 1, bad: 1, settings: false });
  expect((await S.conversations.ids())).toEqual(['b']);
});
it('Replace (a deletion for each chat, and its own put in): what it took away stays away; a lock comes back with its chat', async () => {
  await S.conversations.put(chat('old'));
  await S.conversations.put({ ...chat('b'), locked: true });
  await copy();
  await vi.waitFor(() => expect([...files.keys()].filter((n) => n.startsWith('c.'))).toHaveLength(2));
  await S.conversations.remove('old');
  await S.conversations.put(chat('new'));
  await vi.waitFor(() => expect([...files.keys()].map((n) => n.split('.').slice(0, 2).join('.')).filter((n) => n[0] === 'c').sort()).toEqual(['c.b', 'c.new']));
  await empty();
  await start();
  expect((await S.conversations.ids()).sort()).toEqual(['b', 'new']);
  expect((await S.conversations.get('b')).locked).toBe(true);
});
it('emptied while the app runs: only what the page did not have comes, and what it saved again stays', async () => {
  await S.saveSettings({ personas: [] });
  await S.conversations.put(chat('open', 'before'));
  await S.conversations.put(chat('shut', 'not open'));
  const C = await copy();
  await vi.waitFor(() => expect(files.size).toBe(3));
  await empty();
  await S.saveSettings({ personas: [] });
  await S.conversations.put(chat('open', 'newer words'));
  expect(await C.bringRest()).toMatchObject({ of: 1, chats: 1, bad: 0, waiting: [] });
  expect((await S.conversations.get('open')).messages[0].content).toBe('newer words');
  expect((await S.conversations.get('shut')).messages[0].content).toBe('not open');
});
it('chats that wait in the copy for room: an older one from a backup does not take the place of the newer; Replace drops the others', async () => {
  await S.saveSettings({ personas: [] });
  await S.conversations.put({ ...chat('a', 'newest words'), updatedAt: 9 });
  await S.conversations.put({ ...chat('b', 'b'), updatedAt: 9 });
  await copy();
  await vi.waitFor(() => expect(files.size).toBe(3));
  await empty();
  ctl.fail = 20;
  await start();
  expect(S.cameBack()).toMatchObject({ of: 2, chats: 0, waiting: ['chat:b', 'chat:a'] });
  ctl.fail = 0;
  await S.saveSettings({ personas: [] });
  await S.conversations.put({ ...chat('a', 'from an old backup'), updatedAt: 3 });
  const C = await import('../../src/secondcopy.js');
  await C.copyReplaced(new Set(['a']));
  await C.startCopy({});
  expect((await S.conversations.get('a')).messages[0].content).toBe('newest words');
  expect(await S.conversations.ids()).toEqual(['a']);
});
it('the settings are there and chats are gone, and the app is closed while they come back: the next start knows it still', async () => {
  await S.saveSettings({ personas: [] });
  await S.conversations.put(chat('a'));
  await copy();
  await vi.waitFor(() => expect(files.size).toBe(2));
  await empty();
  await S.saveSettings({ personas: [] });
  await start();
  expect(S.settingsWere()).toBe('there');
  const C = await import('../../src/secondcopy.js');
  const get = phone.get;
  phone.get = () => new Promise(() => {}); // here it is closed
  void C.startCopy({});
  await vi.waitFor(async () => expect(await S.copyNote.get()).toMatchObject({ of: 1 }));
  phone.get = get;
  await start();
  await (await import('../../src/secondcopy.js')).startCopy({}, () => {});
  expect(await S.conversations.ids()).toEqual(['a']);
  expect(await S.copyNote.get()).toMatchObject({ of: 1 }); // until you are told
});

// ---------- the review: what comes back must not be what you deleted, nor an old thing over a new one ----------
const C = () => import('../../src/secondcopy.js');
const looked = async (back = () => {}) => (await C()).startCopy({}, back);
const kinds = (k) => [...files.keys()].filter((n) => n.startsWith(k + '.')).map((n) => n.split('.')[1]).sort();
const fileOf = (key) => JSON.parse([...files].find(([n]) => n.startsWith(key + '.'))[1]);
/** Written as an earlier version of the app does it: without a mark. */
const unmarked = async (fn) => {
  const t = (await open()).transaction(['conversations', 'messages', 'kv'], 'readwrite');
  fn(t.objectStore('conversations'), t.objectStore('messages'), t.objectStore('kv'));
  await new Promise((r) => (t.oncomplete = r));
};
const kv = async (key) => { const r = (await open()).transaction('kv').objectStore('kv').get(key); return new Promise((ok) => (r.onsuccess = () => ok(r.result))); };
/** Two chats and the settings, all of it in the copy. */
const two = async () => {
  await S.saveSettings({ personas: [{ id: 'p', name: 'Mira' }] });
  await S.conversations.put(chat('a', 'the words of a'));
  await S.conversations.put(chat('b', 'the words of b'));
  await looked();
  await vi.waitFor(() => expect([kinds('c'), kinds('s')]).toEqual([['a', 'b'], ['']]));
  await new Promise((r) => setTimeout(r, 30));
};
it('review: an earlier version of the app was installed over this one, and deleted a chat, went on in another, changed the settings: nothing comes back, and the copy has it all', async () => {
  await two();
  await unmarked((c, w, k) => {
    for (const s of [c, w]) s.delete('a');
    c.put({ id: 'b', title: 'b', split: 1, updatedAt: 9 });
    w.put([{ role: 'user', content: 'the words of b, and more' }], 'b');
    k.put({ personas: [{ id: 'p', name: 'Mira Alma' }] }, 'settings');
  });
  installed = 300; // …and this one again
  await start();
  await looked();
  await vi.waitFor(() => expect(kinds('c')).toEqual(['b']));
  expect(await S.conversations.ids()).toEqual(['b']);
  await vi.waitFor(() => expect(fileOf('c.b').messages[0].content).toBe('the words of b, and more'));
  await vi.waitFor(() => expect(fileOf('s.').personas[0].name).toBe('Mira Alma'));
  // a loss after that still brings all back
  await empty();
  await start();
  expect(await S.conversations.ids()).toEqual(['b']);
});
it('review: chats that wait in the copy for room are not taken for deleted by an earlier version when the app is updated', async () => {
  await two();
  await empty();
  ctl.fail = 20;
  await start();
  ctl.fail = 0;
  await S.saveSettings({ personas: [] });
  installed = 300;
  await start();
  await looked();
  expect(await S.conversations.ids()).toHaveLength(2);
});
it('review: Android could not delete the file of a chat, at that moment and at the next start: it is not back at the one after', async () => {
  await two();
  stuck = true;
  await S.conversations.remove('a');
  for (let i = 0; i < 2; i++) {
    await start();
    await looked();
    await new Promise((r) => setTimeout(r, 30));
    expect(await S.conversations.ids()).toEqual(['b']);
  }
  stuck = false;
  await start();
  await looked();
  expect(await S.conversations.ids()).toEqual(['b']);
  expect(kinds('c')).toEqual(['b']);
});
it('review: the clock was set back: a later mark is still the later one, and "Delete all" is after all chats', async () => {
  await two();
  const before = await mark('chat:a');
  await start();
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    await S.conversations.put(chat('a', 'later words'));
    expect(await mark('chat:a')).toBeGreaterThan(before);
    stuck = true;
    await start();
    await S.conversations.clear();
    await start();
    now.mockRestore();
    await looked();
    expect(await S.conversations.ids()).toEqual([]);
  } finally {
    now.mockRestore();
  }
});
it('review: "Delete all" while the chats are being brought back: none comes after it', async () => {
  await two();
  await empty();
  await S.saveSettings({ personas: [] });
  await start();
  const get = phone.get;
  let go;
  const held = new Promise((r) => (go = r));
  phone.get = async (m) => (await held, get({ name: m.name }).then((r) => (r.data ? r : { data: JSON.stringify({ rec: { id: 'a', title: 'a', updatedAt: 5 }, messages: [] }) })));
  const done = looked();
  await vi.waitFor(async () => expect(await kv('copynews')).toBeTruthy());
  await new Promise((r) => setTimeout(r, 20));
  await S.conversations.clear();
  go();
  await done;
  phone.get = get;
  expect(await S.conversations.ids()).toEqual([]);
});
it('review: deleted between the reading and the writing of what comes back: the database itself says no', async () => {
  await two();
  const C1 = await C();
  await empty();
  await S.saveSettings({ personas: [] });
  // the write of the first chat waits for room to be looked at; meanwhile all are deleted
  const real = S.conversations.clear;
  const get = phone.get;
  phone.get = async (m) => { const r = await get(m); setTimeout(() => void real(), 0); return r; };
  await C1.bringRest();
  phone.get = get;
  await new Promise((r) => setTimeout(r, 60));
  expect(await S.conversations.ids()).toEqual([]);
});
it('review: a backup is being put back: nothing of the copy comes in between, and the newer words come at the start after it', async () => {
  await S.saveSettings({ personas: [] });
  await S.conversations.put({ ...chat('a', 'the newer words'), updatedAt: 9 });
  await looked();
  await vi.waitFor(() => expect(files.size).toBe(2));
  await empty();
  await S.saveSettings({ personas: [] });
  await start();
  S.holdChats(); // Restore › Merge has begun, and read which chats are here
  const run = looked();
  await run;
  expect(await S.conversations.ids()).toEqual([]);
  await S.conversations.put({ ...chat('a', 'from an old backup'), updatedAt: 3 }, 'backup');
  await new Promise((r) => setTimeout(r, 30));
  await start(); // the app starts again after a restore
  let news = null;
  await looked((n) => (news = n));
  expect((await S.conversations.get('a')).messages[0].content).toBe('the newer words');
  expect(news).toMatchObject({ over: 1, chats: 0 }); // (the page has the older one: it starts again)
  await new Promise((r) => setTimeout(r, 30));
  expect(fileOf('c.a').messages[0].content).toBe('the newer words');
});
it('review: the phone went off before the last save reached the disk, and the copy has it: the older one does not take its place', async () => {
  await two();
  const old = [...files].find(([n]) => n.startsWith('c.a.'));
  const was = await mark('chat:a');
  await S.conversations.put({ ...chat('a', 'the words of a, and the last ones'), updatedAt: 9 });
  await vi.waitFor(() => expect(files.has(old[0])).toBe(false));
  await vi.waitFor(() => expect(kinds('c')).toEqual(['a', 'b']));
  await unmarked((c, w, k) => {
    c.put({ id: 'a', title: 'a', split: 1, updatedAt: 5 });
    w.put([{ role: 'user', content: 'the words of a' }], 'a');
    k.put(was, 'cp:chat:a');
  });
  await start();
  await looked();
  await new Promise((r) => setTimeout(r, 30));
  expect((await S.conversations.get('a')).messages[0].content).toBe('the words of a, and the last ones');
  expect(fileOf('c.a').messages[0].content).toBe('the words of a, and the last ones');
});

/** The settings in the database cannot be read, as when Chromium misses a file of its own (760). */
const unreadable = async () => {
  const proto = Object.getPrototypeOf((await open()).transaction('kv').objectStore('kv'));
  const was = proto.get;
  proto.get = function (k) {
    if (k !== 'settings') return was.call(this, k);
    const q = { error: new DOMException('Failed to read large IndexedDB value', 'DataError') };
    setTimeout(() => q.onerror?.());
    return q;
  };
  return () => (proto.get = was);
};
const app = () => S.saveSettings({ ...S.loadSettings(), personas: [{ id: 'default' }] }); // what a start without settings does at once
it('review: Android gives the chats and not the settings: the new ones never take the place of yours in the copy, and yours are back once it does', async () => {
  await two();
  await empty();
  deaf = (n) => n.startsWith('s.');
  await start();
  expect(S.cameBack()).toMatchObject({ chats: 2, waiting: ['settings'] });
  await app();
  await S.saveSettings({ ...S.loadSettings(), personas: [{ id: 'default' }, { id: 'n', name: 'New one' }] });
  void looked();
  await new Promise((r) => setTimeout(r, 700));
  expect(fileOf('s.').personas[0].name).toBe('Mira');
  deaf = null;
  const s = await start();
  expect(s.personas.map((p) => p.name)).toEqual(['Mira', 'New one']);
  await vi.waitFor(async () => expect(await kv('settings:new')).toBeUndefined());
}, 20000);
it('review: Android gives no list at the start: later in the same run the settings come, the page is told to start again, and nothing went over them', async () => {
  await two();
  await empty();
  m.set('ocm_hadChats', '{"n":2}');
  broken = 2;
  await start();
  expect([S.settingsWere(), S.settingsWait()]).toEqual(['none', true]);
  await app();
  let news = null;
  await looked((n) => (news = n));
  expect(news).toMatchObject({ chats: 2, yours: true });
  await app();
  const s = await start();
  expect(s.personas.map((p) => p.id)).toEqual(['p']);
  expect([S.settingsWere(), S.settingsWait()]).toEqual(['there', false]);
  await looked();
  await new Promise((r) => setTimeout(r, 30));
  expect(fileOf('s.').personas[0].name).toBe('Mira');
  expect(await S.copyNote.get()).toBeTruthy(); // you are told
}, 20000);
it('review: no list at the start, and the copy has no settings after all: the new ones are kept in their own place', async () => {
  await S.conversations.put(chat('a'));
  await looked();
  await vi.waitFor(() => expect(kinds('c')).toEqual(['a']));
  await empty();
  m.set('ocm_hadChats', '{"n":1}');
  broken = 2;
  await start();
  await app();
  expect(await kv('settings')).toBeUndefined();
  await looked();
  await vi.waitFor(async () => expect((await kv('settings'))?.personas).toEqual([{ id: 'default' }]));
  await vi.waitFor(async () => expect(await kv('settings:new')).toBeUndefined());
  expect(S.settingsWait()).toBe(false);
}, 20000);
it('review: Android never answers: the app starts all the same, and on a new phone nothing waits', async () => {
  globalThis.__ocmCopyAnswer = 20;
  globalThis.__ocmSecondCopy = { ...phone, list: () => new Promise(() => {}) };
  try {
    await start();
    expect([S.settingsWere(), S.settingsWait()]).toEqual(['none', false]);
  } finally {
    delete globalThis.__ocmCopyAnswer;
  }
}, 4000);
it('review: a restore (Replace) while your settings wait in the copy: the backup\'s stay; a merge goes beside, and into yours when they come', async () => {
  for (const mode of ['replace', 'merge']) {
    globalThis.__ocmCopySoon = 0;
    await two();
    await empty();
    deaf = (n) => n.startsWith('s.');
    await start();
    await app();
    await S.saveRestoredSettings({ personas: [{ id: 'b', name: 'Of the backup' }] }, mode);
    deaf = null;
    const s = await start();
    expect(s.personas.map((p) => p.name)).toEqual(mode === 'replace' ? ['Of the backup'] : ['Mira', 'Of the backup']);
    await looked();
    await vi.waitFor(() => expect(fileOf('s.').personas.map((p) => p.name)).toContain('Of the backup'));
    [files] = [new Map()];
    await empty();
    await start();
  }
}, 40000);
it('review: 760 and 758: settings that are there and cannot be read: the copy is not put over them, and not written over by the empty ones', async () => {
  await two();
  const put = calls.length;
  const again = await unreadable();
  try {
    await start();
    expect(S.settingsWere()).toBe('unread');
    await app();
    expect(await kv('settings:new')).toBeTruthy();
    let news = null;
    await looked((n) => (news = n));
    await new Promise((r) => setTimeout(r, 60));
    expect(news).toBe(null);
    expect(calls.slice(put).filter((c) => c.startsWith('put s.'))).toEqual([]);
    expect(fileOf('s.').personas[0].name).toBe('Mira');
  } finally {
    again();
  }
  expect((await kv('settings')).personas[0].name).toBe('Mira');
}, 40000);
it('review: 760 and 758: the database thrown away while new settings stand beside the unreadable ones: yours come from the copy', async () => {
  await two();
  const again = await unreadable();
  await start();
  await app();
  again();
  await empty();
  const s = await start();
  expect([S.settingsWere(), s.personas.map((p) => p.name)]).toEqual(['copy', ['Mira']]);
  expect(await S.conversations.ids()).toHaveLength(2);
}, 40000);
it('review: only the settings are gone, the chats are there: they come from the copy, once', async () => {
  await two();
  await unmarked((c, w, k) => (k.delete('settings'), k.delete('cp:settings')));
  let s = await start();
  expect([S.settingsWere(), s.personas[0].name]).toEqual(['copy', 'Mira']);
  s = await start();
  expect([S.settingsWere(), s.personas[0].name, S.settingsKept()]).toEqual(['there', 'Mira', true]);
});
it('review: a character\'s picture that waits in the copy for room is not thrown away to make some', async () => {
  await two();
  await S.art.put('face', 'x'.repeat(3e6));
  await vi.waitFor(() => expect(kinds('a')).toEqual(['face']));
  await empty();
  globalThis.__ocmModelStore = { free: async () => ({ freeBytes: 2048 * 1048576 - 1e6 }) };
  try {
    ctl.fail = 40;
    await start();
    await looked();
    ctl.fail = 0;
    expect(await S.art.read('face')).toBe(null);
    await S.conversations.put(chat('z', 'one more'));
    await vi.waitFor(() => expect(kinds('c')).toContain('z'));
    await new Promise((r) => setTimeout(r, 60));
    expect(kinds('a')).toEqual(['face']);
  } finally {
    ctl.fail = 0;
    delete globalThis.__ocmModelStore;
  }
});
