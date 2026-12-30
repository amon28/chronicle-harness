// Decision 751: does a backup fit on the phone, what is said when it does not, and no save on a phone that is full (Chromium throws the database away then).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import './helpers/fakeidb.js';

const MB = 1 << 20;
const GB = 1024 * MB;
const FULL = 48 * MB; // (FLOOR)
let free = 0;
let asked = 0;
let R;
let F;
beforeEach(async () => {
  asked = 0;
  globalThis.__ocmModelStore = { free: async () => (asked++, { freeBytes: free }) };
  vi.resetModules();
  F = await import('../../src/freeroom.js');
  R = await import('../../src/restoreroom.js');
});
afterEach(() => {
  delete globalThis.__ocmModelStore;
  vi.useRealTimers();
});
const chat = (id, updatedAt, mb = 0) => ({ id, updatedAt, messages: [{ role: 'user', content: 'x'.repeat(mb * MB) }] });
const parsed = (conversations, ws, more = {}) => ({ data: { conversations, settings: {} }, sizes: { json: { plain: 100, comp: 50 }, ws: Object.fromEntries(Object.entries(ws).map(([k, n]) => [k, { plain: n, comp: n, n: 1 }])), pics: {}, history: {}, kv: {}, ...more } });
const none = { heads: [], pics: new Set(), made: new Set() };
const about = (n, mb) => expect(Math.abs(n / MB - mb), `${n / MB} is not about ${mb}`).toBeLessThan(0.1);

it('what a merge needs: only the chats that are new or newer, and the pictures that are not here', () => {
  const p = parsed([chat('new', 5, 2), chat('same', 5, 100), chat('newer', 9, 4)], { new: 30 * MB, same: 3000 * MB, newer: 10 * MB }, { pics: { a: 5 * MB, b: 7 * MB }, history: { 'pictures/1': 3 * MB, 'pictures/2': 9 * MB } });
  const n = R.restoreNeed(p, 'merge', { heads: [{ id: 'same', updatedAt: 5 }, { id: 'newer', updatedAt: 5 }], pics: new Set(['b']), made: new Set(['pictures/2']) });
  about(n.most, 1.5 * 2 + 30 + 1.5 * 4 + 10 + 5 + 3);
  about(n.least, 2 / 2 + 30 + 5); // surely written: the new chat, as small as it is in the zip, and the picture
});
it('what Replace needs: all chats again; surely only what is not here', () => {
  const p = parsed([chat('new', 5, 2), chat('same', 5, 100)], { new: 30 * MB, same: 300 * MB, shared: 20 * MB });
  p.data.conversations[0].workspace = 'shared';
  const n = R.restoreNeed(p, 'replace', { ...none, heads: [{ id: 'same', updatedAt: 5 }] });
  about(n.most, 1.5 * 2 + 30 + 20 + 1.5 * 100 + 300);
  about(n.least, 2 / 2 + 30);
});
it('this phone\'s own backup put back: what is here already takes no room again', () => {
  const p = { ...parsed([chat('same', 5, 2)], { same: 300 * MB, w: 40 * MB }, { kv: { 'git%3Asame': 90 * MB, 'git%3Anew': 5 * MB } }), art: { a: 'x'.repeat(3 * MB), b: 'x'.repeat(MB) } };
  p.data.settings.workspaces = [{ id: 'w' }];
  const here = { ...none, heads: [{ id: 'same', updatedAt: 5 }], art: new Set(['a']), kv: new Set(['git:same']), ws: new Map([['same', { n: 1, size: 300 * MB }], ['w', { n: 2, size: 40 * MB }]]) };
  about(R.restoreNeed(p, 'replace', here).most, 1.5 * 2 + 40 + 95 + 4);
  about(R.restoreNeed(p, 'merge', here).most, 40 + 5 + 1);
});
it('go on, ask, or no – and not known is never a reason', () => {
  const big = { least: 3 * GB, most: 3.2 * GB };
  expect(R.roomAnswer(0, big, 'merge')).toBe(null);
  expect(R.roomAnswer(4 * GB, big, 'merge')).toBe(null);
  expect(R.roomAnswer(3.1 * GB, big, 'merge').ask).toBeTruthy();
  expect(R.roomAnswer(2 * GB, big, 'merge').no).toBeTruthy();
  // a nearly full phone, and a small backup or one whose chats are here already
  expect(R.roomAnswer(60 * MB, { least: 1 * MB, most: 3 * MB }, 'merge')).toBe(null);
  expect(R.roomAnswer(58 * MB, { least: 1 * MB, most: 3 * MB }, 'replace')).toBe(null);
  expect(R.roomAnswer(900 * MB, { least: 0, most: 6 * GB }, 'replace').no).toBe(undefined);
});
it('with the room it names it does not ask again', () => {
  for (const mode of ['merge', 'replace'])
    for (const mb of [3, 20, 63, 200, 3000]) {
      const need = { least: mb * MB, most: mb * MB };
      const said = /Needed: about ([\d.]+) (MB|GB)/.exec(R.roomAnswer(49 * MB, need, mode).no);
      expect(R.roomAnswer(Number(said[1]) * (said[2] === 'GB' ? 1.02 * GB : MB), need, mode), `${mode} ${mb}`).toBe(null);
    }
});
it('Replace leaves more, as it may have to take all of it back; a small backup still goes into a nearly full phone', () => {
  expect(R.restOf(62 * MB)).toBe(48 * MB);
  expect(R.restOf(62 * MB, 3 * MB)).toBe(51 * MB);
  expect(R.restOf(62 * MB, 3 * GB)).toBe(55 * MB); // half of what is left above the least
  expect(R.restOf(9 * GB, 3 * GB)).toBe(88 * MB);
  expect(R.roomAnswer(64 * MB, { least: 12 * MB, most: 24 * MB }, 'replace').ask).toBeTruthy();
  expect(R.roomAnswer(58 * MB, { least: 12 * MB, most: 24 * MB }, 'replace').no).toBeTruthy();
  expect(R.roomAnswer(84 * MB, { least: 0, most: 200 * MB }, 'replace').ask).toBeTruthy(); // its own backup: it may well fit
});
it('the words', () => {
  expect(R.roomAnswer(2 * GB, { least: 3 * GB, most: 3 * GB }, 'merge').no).toBe('This backup does not fit on the phone. Nothing was changed.\n\nFree: 2.0 GB\nNeeded: about 3.3 GB\n\nWhat to do: make 1.3 GB more room, then restore again. Settings › Storage shows what can go.');
  expect(R.roomAnswer(900 * MB, { least: 0, most: 1 * GB }, 'replace').ask).toBe('This backup may not fit on the phone.\n\nFree: 900 MB\nNeeded: up to 1.2 GB\n\nIf it does not fit, the restore stops before the phone is full, and this phone’s chats stay. Settings › Storage shows what can go.\n\nRestore anyway?');
  expect(R.roomAnswer(900 * MB, { least: 0, most: 1 * GB }, 'merge').ask).toMatch(/Some chats are merged then, and nothing is deleted\. Settings[^]*Merge anyway\?$/);
});
it('the sizes come from the list of the zip; one that lies does not make a backup too big', async () => {
  const { readBackupFile } = await import('../../src/backup.js');
  const z = zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', conversations: [chat('c', 1)], settings: {} })), 'workspaces/c/a.txt': new Uint8Array(5000), 'workspaces/c/b.bin': [new Uint8Array(700), { level: 0 }], 'extra/kv/git%3Ac.json': strToU8('{"v":1}') });
  const at = z.findIndex((_, i) => z[i] === 0x50 && z[i + 1] === 0x4b && z[i + 2] === 1 && z[i + 3] === 2 && String.fromCharCode(...z.subarray(i + 46, i + 64)) === 'workspaces/c/a.txt');
  const ok = await readBackupFile(new Blob([z]));
  expect(ok.sizes.ws.c.plain).toBe(5700);
  expect(ok.sizes.ws.c.comp).toBeLessThan(800);
  expect(ok.sizes.kv).toEqual({ 'git%3Ac': 7 });
  expect(ok.sizes.ws.c.n).toBe(2);
  z.set([0xf0, 0xff, 0xff, 0xff], at + 24); // “4 GB”
  expect((await readBackupFile(new Blob([z]))).sizes.ws.c.plain).toBeLessThan(100000);
});
it('while it runs: it stops before too little is left, and Android is asked only now and then', { timeout: 20000 }, async () => {
  free = 200 * MB;
  const room = await R.roomWatch();
  for (let i = 0; i < 1000; i++) await room(1000);
  expect(asked).toBe(1);
  free = 70 * MB; // something else filled the phone meanwhile
  await room(9 * MB);
  await expect(room(9 * MB)).rejects.toThrow('the phone is almost full (70 MB free, and the next part has about 9 MB)');
  expect(asked).toBe(5); // it looks once more a moment later: Chromium's tidying up takes room only for a moment
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) await room(9 * MB).catch(() => {});
  expect(Date.now() - t0).toBeLessThan(1000); // a moment was waited for once, not for each picture that is left
  free = -1; // not known any more
  await room(9 * MB);
  free = -1;
  const none = await R.roomWatch();
  await none(1e15);
});
it('a full phone: nothing is written into the database, deleting still works, and it goes on once there is room', async () => {
  const s = await import('../../src/store.js');
  const c = { id: 'c1', title: 't', updatedAt: 1, messages: [{ role: 'user', content: 'kept' }] };
  free = 500 * MB;
  await s.conversations.put(c);
  await s.conversations.put({ ...c, id: 'c2' });
  await s.workspaces.put({ id: 'c1', files: { a: { data: new Uint8Array(9) } } });
  free = 10 * MB;
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5000 }); // the next save asks
  await s.conversations.put(c);
  const said = [];
  s.setSaveErrorHandler((e) => said.push(e.message));
  await expect(s.conversations.put({ ...c, title: 'new' })).rejects.toThrow("the phone's storage is full (10 MB free)");
  await expect(s.conversations.putHead({ ...c, title: 'new' })).rejects.toThrow('full');
  await expect(s.gitData.put('c1', { git: {} })).rejects.toThrow('full');
  await expect(s.workspaces.put({ id: 'c3', files: {} })).rejects.toThrow('full');
  expect(said[0]).toMatch(/storage is full/); // core.js says it
  expect((await s.conversations.get('c1')).title).toBe('t');
  await s.conversations.remove('c2');
  await s.workspaces.putChanged({ id: 'c1', files: {} }, { del: ['a'] });
  expect(await s.conversations.get('c2')).toBe(null);
  free = 500 * MB;
  vi.setSystemTime(Date.now() + 5000);
  await s.conversations.put({ ...c, title: 'new' }).catch(() => {});
  await new Promise((r) => setTimeout(r, 5));
  await s.conversations.put({ ...c, title: 'new' });
  expect((await s.conversations.get('c1')).title).toBe('new');
});
it('a file bigger than the room is not begun; on a phone that does not say, everything is as before', async () => {
  const s = await import('../../src/store.js');
  free = 50 * MB;
  await s.gitData.put('x', 1);
  await new Promise((r) => setTimeout(r, 5));
  await expect(s.workspaces.put({ id: 'w', files: { big: { data: { byteLength: 40 * MB } } } })).rejects.toThrow('full');
  await s.workspaces.put({ id: 'w', files: { small: { data: new Uint8Array(5) } } });
  for (const f of [-1, undefined]) {
    free = f;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 1e6 });
    await s.gitData.put('x', 2);
    await new Promise((r) => setTimeout(r, 5));
    await s.gitData.put('x', 3);
    expect(await s.gitData.get('x')).toBe(3);
  }
});

// ---------- the review ----------
const later = (ms) => new Promise((r) => setTimeout(r, ms));
/** The number of now, as after a quiet moment: Android is asked by the first save, and has answered before the next. */
const look = async (s, n) => {
  free = n;
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 1e6 });
  await s.gitData.remove('nothing');
  F.noRoom()?.catch(() => {});
  await later(5);
};
it('no byte left at all (0) is a full phone, not an unknown one', async () => {
  const s = await import('../../src/store.js');
  await look(s, 0);
  await expect(s.gitData.put('x', 1)).rejects.toThrow('full');
  await expect(s.gitData.put('x', 1)).rejects.toMatchObject({ full: true });
});
it('what is written is counted: git data, undo points and pictures are not nothing', async () => {
  const s = await import('../../src/store.js');
  await look(s, FULL + 20 * MB);
  const big = { byteLength: 40 * MB };
  await expect(s.gitData.put('x', { git: { a: big } })).rejects.toThrow('full');
  await expect(s.workspaces.putChanged({ id: 'w', files: { a: { data: new Uint8Array(1) } }, checkpoints: [{ changes: [{ before: { data: big } }] }] }, { put: ['a'], ck: true })).rejects.toThrow('full');
  await s.workspaces.putChanged({ id: 'w', files: { a: { data: new Uint8Array(1) } } }, { put: ['a'] });
  expect(F.weight({ a: new Blob(['12345']) })).toBe(13);
  await look(s, 600 * MB); // three big files in one second
  const save = () => s.workspaces.putChanged({ id: 'w', files: { a: { data: { byteLength: 200 * MB } } } }, { put: ['a'] });
  await Promise.all([save(), save()]);
  await expect(save()).rejects.toThrow('full');
});
it('room again: what was refused is written by itself, the newest of each, and nothing that was deleted meanwhile', async () => {
  const s = await import('../../src/store.js');
  s.setSaveErrorHandler(() => {});
  await look(s, 1 * MB);
  const bad = (p) => expect(p).rejects.toThrow('full');
  await s.saveSettings({ model: 'old' });
  await s.saveSettings({ model: 'new' });
  expect(s.settingsKept()).toBe(false);
  await bad(s.gitData.put('a', 1));
  await bad(s.gitData.put('a', 2));
  await bad(s.gitData.put('b', 1));
  await s.gitData.remove('b');
  await bad(s.conversations.put({ id: 'gone', messages: [] }));
  await bad(s.conversations.put({ id: 'c', messages: [] }));
  await s.conversations.remove('gone');
  expect(s.chatsRefused().map((c) => c.id)).toEqual(['c']);
  let last = 0;
  const order = [];
  F.onRoom(() => (order.push('said'), void last++), true);
  F.onRoom(() => void order.push('saved')); // (given later, as chatlist.js after core.js)
  free = 500 * MB;
  await expect.poll(() => last, { timeout: 5000 }).toBe(1); // nobody saved anything: it looks by itself
  expect(order).toEqual(['saved', 'said']);
  expect(s.settingsKept()).toBe(true);
  expect(await s.gitData.get('a')).toBe(2);
  expect(await s.gitData.get('b')).toBe(null);
});
it('a line of the Voice Studio can be deleted on a full phone', async () => {
  const s = await import('../../src/store.js');
  await look(s, 500 * MB);
  await s.voiceLines.add({ id: 'l1' }, new Uint8Array(5));
  await look(s, 1 * MB);
  await s.voiceLines.remove('l1');
  expect(await s.voiceLines.list()).toEqual([]);
});
it('another program fills the phone fast: nothing is begun that would meet the last byte; tidying up alone is no such thing', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  const at = async (mb, sec) => {
    vi.setSystemTime(Date.now() + sec * 1000);
    free = mb * MB;
    F.lookAtRoom();
    await later(5);
    return F.noRoom()?.catch((e) => e.name) ?? null;
  };
  expect(await at(700, 0)).toBe(null);
  expect(await at(300, 2)).toBe('QuotaExceededError'); // 200 MB a second: soon it is full
  expect(await at(300, 2)).toBe(null);
  expect(await at(255, 1)).toBe(null); // Chromium took 45 MB for a moment
});
it('Android is asked by itself now and then while the app is on the screen, often when it is nearly full, never when it does not say', async () => {
  vi.useFakeTimers();
  for (const [mb, times] of [[9000, 6], [60, 30], [-1 / MB, 0]]) {
    vi.resetModules();
    const f = await import('../../src/freeroom.js');
    free = mb * MB;
    f.noRoom();
    await vi.advanceTimersByTimeAsync(10);
    asked = 0;
    await vi.advanceTimersByTimeAsync(60000);
    expect(asked, `${mb} MB`).toBe(times);
    vi.clearAllTimers();
  }
});
