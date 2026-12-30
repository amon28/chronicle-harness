// Lighter backups in the app (decision 740): the real autobackup.js with a stand-in folder whose Android can copy parts and read
// a zip to its end. What counts as whole was read; a damaged last backup costs time, not the new one; and closing the app anywhere leaves the good ones.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FOLDER, phone } from './backupphone.mjs';
import { writeBackupZip } from '../../src/backupzip.js';
import { openOld } from '../../src/backupold.js';
import { bytesFromB64, b64FromBytes } from '../../src/bytes64.js';
import { checkZip, native } from './helpers/backupnative.js';

const DAY = 24 * 3600e3;
const big = [1, 2, 3, 4].map(() => crypto.getRandomValues(new Uint8Array(60000)));
let n = 0;
const source = () => ({
  chatIds: async () => ['c1', 'c2'],
  chat: async (id) => ({ id, title: 'Chat ' + id, updatedAt: 1, messages: [{ role: 'user', content: id === 'c1' ? `now ${n}` : btoa(String.fromCharCode(...big[0].subarray(0, 3000))) }] }),
  wsIds: async () => ['c1'],
  ws: async () => ({ files: { ...Object.fromEntries(big.map((data, i) => [`${i}.zip`, { data, mtime: 1 }])), 'n.txt': { data: new TextEncoder().encode(`now ${n}`), mtime: 1 } } }),
  artKeys: async () => [],
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(2026, 11, 1, 9, 0) });
  globalThis.document = { hidden: false, addEventListener: () => {} };
  n = 0;
});
afterEach(() => {
  vi.useRealTimers();
  for (const k of ['document', 'localStorage', '__ocmPhoneFolder']) delete globalThis[k];
});
function newPhone(o) {
  const p = phone(o);
  p.settings = JSON.stringify({ autoBackup: { every: 'daily', keep: 3, folder: FOLDER, last: 0 } });
  p.log = {};
  const api = native({ get: (x) => p.files.get(x), add: (path, b, append) => p.api.write({ path, base64: b.toString('base64'), append }), log: p.log });
  Object.assign(p.api, api);
  p.api.checkZip = async (o) => (p.log.checks.push(o.path), await p.checking?.(o), p.says ? p.says(o) : checkZip(Buffer.from(p.files.get(o.path))));
  return p;
}
async function start(p) {
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  const local = p.local;
  globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => void local.set(k, String(v)) };
  globalThis.__ocmPhoneFolder = p.api;
  const els = {};
  const state = { settings: JSON.parse(p.settings) };
  const me = { alive: true };
  const hooks = { localWork: (k, x) => p.holds.push([k, x]), pcCopy: async (f) => void (p.copied = f) };
  const saveSettings = async (s) => void (me.alive && (p.settings = JSON.stringify(s)));
  vi.resetModules();
  vi.doMock('../../src/app/core.js', () => ({ $: (s) => (els[s] ||= { textContent: '', value: '' }), hooks, state, toast: (t) => p.toasts.push(t) }));
  vi.doMock('../../src/app/extras.js', () => ({ freeSpace: async () => p.free }));
  vi.doMock('../../src/app/settings.js', () => ({ stopForRestore: async () => {} }));
  vi.doMock('../../src/store.js', () => ({ saveSettings, saveRestoredSettings: saveSettings }));
  vi.doMock('../../src/personas.js', () => ({ ensurePersonas: () => {} }));
  vi.doMock('../../src/backup.js', () => ({
    // the worker's part, without the worker
    streamBackupOffThread: async (s, o, sink) => {
      const blob = (from, to) => ({ size: to - from, slice: (a, b) => blob(from + a, from + Math.min(b, to - from)), arrayBuffer: async () => bytesFromB64(await o.old.read(from, to - from)).buffer });
      const old = o.old ? await openOld(blob(0, o.old.size)) : null;
      const r = await writeBackupZip(source(), { head: { app: 'chronicle', settings: s }, breathe: async () => {}, pieces: o.pieces, old }, (c) => (c instanceof Uint8Array ? sink(c, b64FromBytes(c)) : o.old.copy(c.map((x) => (x instanceof Uint8Array ? { b64: b64FromBytes(x), len: x.length } : x)))));
      return { ...r, odd: !!o.old && (!old || old.odd) };
    },
  }));
  await import('../../src/app/autobackup.js');
  p.pieces = 0;
  return { ...globalThis.__ocmAutoBackup, els, hooks, me, state };
}
async function backup(p, cut = null) {
  vi.setSystemTime(Date.now() + DAY);
  n++;
  const app = await start(p);
  p.cut = cut;
  if (!cut) return app.backupNow();
  const gone = new Promise((r) => (p.gone = r));
  app.backupNow();
  await gone;
  app.me.alive = false;
  p.cut = null;
}
const names = (p) => [...p.files.keys()].sort();
const marks = (p) => JSON.parse(p.local.get('ocm.backupMarks'));
const whole = (p, x) => checkZip(Buffer.from(p.files.get(x))).whole;

it('the second one takes the big files from the first, is read back before it counts, and says how much of it is new', async () => {
  const p = newPhone();
  expect(await backup(p)).toBe(true);
  expect(p.log.parts).toBe(0);
  expect(p.log.checks).toEqual([names(p)[0]]);
  expect(marks(p).whole).toHaveLength(1);
  expect(await backup(p)).toBe(true);
  expect(p.log.parts).toBeGreaterThanOrEqual(5); // four files and a chat
  expect(p.log.copied).toBeGreaterThan(240000);
  expect(names(p).every((x) => whole(p, x))).toBe(true);
  expect(JSON.parse(p.settings).autoBackup.lastInfo).toMatch(/^2 chats, 2\d\d KB, [\d.]+ KB of it new$/);
  expect(p.log.checks).toEqual(names(p)); // each once
  expect(p.holds.at(-1)).toEqual(['backup', 0]);
  for (let i = 0; i < 4; i++) await backup(p);
  expect(names(p)).toHaveLength(3);
});

it('the last one is damaged where its list does not show it: made anew, whole, and the damaged one does not count', async () => {
  const p = newPhone();
  for (let i = 0; i < 3; i++) await backup(p);
  const last = names(p).at(-1);
  const b = Buffer.from(p.files.get(last));
  b[b.length >> 1] ^= 4;
  p.files.set(last, b);
  expect(await backup(p)).toBe(true);
  expect(whole(p, names(p).at(-1))).toBe(true);
  expect(marks(p).broken.map((x) => x.name)).toEqual([last]);
  expect(marks(p).whole.map((x) => x.name)).not.toContain(last);
  expect(names(p)).toHaveLength(4); // three that are whole, and the damaged one between them
  expect(names(p).filter((x) => whole(p, x))).toHaveLength(3);
  p.log.parts = 0;
  await backup(p);
  expect(p.log.parts).toBeGreaterThan(0); // from the good one now
});

it('the last one is cut, or its lists are damaged: it does not count any more, and no good one goes for it', async () => {
  for (const hurt of [(b) => b.subarray(0, b.length >> 1), (b) => ((b[b.readUInt32LE(b.length - 6)] ^= 4), b), (b) => ((b[b.indexOf('pieces.json') + 40] ^= 4), b)]) {
    const p = newPhone();
    for (let i = 0; i < 3; i++) await backup(p);
    const last = names(p).at(-1);
    p.files.set(last, hurt(Buffer.from(p.files.get(last))));
    expect(whole(p, last)).toBe(false);
    expect(await backup(p)).toBe(true);
    expect(names(p).filter((x) => whole(p, x))).toHaveLength(3);
    expect(marks(p).broken.map((x) => x.name)).toEqual([last]);
  }
});

it('what is not whole when it is read back does not count: nothing goes for it, it is not copied to a computer, and nothing is taken from there again', async () => {
  const p = newPhone();
  for (let i = 0; i < 3; i++) await backup(p);
  const before = names(p);
  delete p.copied;
  p.says = () => ({ whole: false, badCount: 1, bad: [], entries: 1 });
  expect(await backup(p)).toBe(false);
  expect(before.every((x) => p.files.has(x))).toBe(true);
  expect(p.copied).toBeUndefined();
  expect(JSON.parse(p.settings).autoBackup.error).toContain('not whole');
  expect(marks(p).odd.map((x) => x.name)).toContain(before.at(-1));
  p.says = null;
  vi.setSystemTime(Date.now() + DAY);
  expect(await backup(p)).toBe(true);
  expect(names(p).filter((x) => whole(p, x)).length).toBeGreaterThanOrEqual(3);
});

it('closed at each write, also in the middle of what is copied, and while it is read back: the good ones stay, the next is whole', async () => {
  const q = newPhone();
  await backup(q);
  await backup(q);
  const last = q.pieces;
  expect(last).toBeGreaterThan(1);
  for (let piece = 1; piece <= last; piece++)
    for (const part of [0, 0.5, 1]) {
      const p = newPhone();
      for (let i = 0; i < 3; i++) await backup(p);
      const good = names(p);
      await backup(p, { piece, part });
      expect(good.every((x) => whole(p, x))).toBe(true);
      expect(await backup(p)).toBe(true);
      expect(names(p).every((x) => whole(p, x))).toBe(true);
      expect(names(p)).toHaveLength(3);
    }
  // all of it is written, and the app is closed while it is read back: it is read at the next one
  const p = newPhone();
  await backup(p);
  const gone = new Promise((ok) => (p.checking = async () => (ok(), new Promise(() => {}))));
  vi.setSystemTime(Date.now() + DAY);
  const app = await start(p);
  app.backupNow();
  await gone;
  app.me.alive = false;
  delete p.checking;
  const mid = names(p).at(-1);
  expect(marks(p).whole.map((x) => x.name)).not.toContain(mid);
  p.log.checks.length = 0;
  await backup(p);
  expect(p.log.checks).toContain(mid);
  expect(marks(p).whole.map((x) => x.name)).toContain(mid);
}, 60000);

it('a restore that begins while it is read back does not wait for it, and it is read at another time', async () => {
  const p = newPhone();
  await backup(p);
  let stop;
  p.api.checkStop = async () => stop(new Error('Stopped'));
  p.checking = () => new Promise((_, no) => (stop = no));
  vi.setSystemTime(Date.now() + DAY);
  const app = await start(p);
  const run = app.backupNow();
  while (!stop) await new Promise((r) => setImmediate(r));
  await app.hooks.stopBackup();
  await run;
  const mid = names(p).at(-1);
  expect(marks(p).writing.map((x) => x.name)).toEqual([mid]);
  delete p.checking;
  await backup(p);
  expect(marks(p).whole.map((x) => x.name)).toContain(mid);
});

it('a cloud folder: every backup is made anew, nothing is fetched again when its size is right, and the oldest go, as before', async () => {
  const p = newPhone();
  const asked = [];
  const far = async (o) => (asked.push(o.near), Promise.reject(Object.assign(new Error('its app gives it from its start only'), { code: 'FAR' })));
  Object.assign(p.api, { readAt: far, checkZip: far });
  for (let i = 0; i < 5; i++) expect(await backup(p)).toBe(true);
  expect(p.log.parts).toBe(0);
  expect(names(p)).toHaveLength(3);
  expect(names(p).every((x) => whole(p, x))).toBe(true);
  expect(p.reads).toEqual([]);
  expect(new Set(asked)).toEqual(new Set([true])); // only in the phone's own storage
});

it('one that cannot be read back is neither whole nor broken: no older one goes for it, it is not copied to a computer, and that is said', async () => {
  const p = newPhone();
  for (let i = 0; i < 3; i++) await backup(p);
  const good = names(p);
  const check = p.api.checkZip;
  p.api.checkZip = async () => Promise.reject(new Error('Could not read the file: I/O error'));
  p.copied = null;
  for (let i = 0; i < 4; i++) {
    expect(await backup(p)).toBe(true);
    expect(names(p)).toEqual(expect.arrayContaining(good));
    expect(names(p)).toHaveLength(4 + i);
    expect(JSON.parse(p.settings).autoBackup.note).toMatch(/^⚠ It could not be read back to its end, so nobody knows whether it is whole: no older backup is deleted for it\./);
    expect(p.toasts.at(-1)).toContain('nobody knows whether it is whole');
  }
  expect(p.copied).toBe(null);
  expect(marks(p).broken).toEqual([]);
  expect(marks(p).whole.map((x) => x.name)).toEqual(good);
  // the card can be read again: they are looked at, and the oldest go
  p.api.checkZip = check;
  await backup(p);
  await backup(p);
  expect(names(p)).toHaveLength(3);
  expect(p.copied).toBeTruthy();
  expect(JSON.parse(p.settings).autoBackup.note).toBe('');
});

it('closed before it was read back, and then it cannot be read: its size does not make it whole', async () => {
  const p = newPhone();
  await backup(p);
  p.checking = async () => new Promise(() => {}); // closed while it is read
  vi.setSystemTime(Date.now() + DAY);
  void (await start(p)).backupNow();
  await vi.waitFor(() => expect(p.log.checks).toHaveLength(2));
  delete p.checking;
  const name = names(p).at(-1);
  const check = p.api.checkZip;
  p.api.checkZip = async (o) => (o.path === name ? Promise.reject(new Error('I/O error')) : check(o));
  await backup(p);
  expect(marks(p).writing).toEqual([]);
  expect(marks(p).whole.map((x) => x.name)).not.toContain(name);
  expect(names(p)).toContain(name);
});

it('Android keeps the app going from the first piece until it was read back, without a gap', async () => {
  const p = newPhone();
  let then;
  p.checking = async () => void (then = p.holds.at(-1));
  await backup(p);
  expect(then).toEqual(['backup', 1]);
  expect(p.holds).toEqual([['backup', 1], ['backup', 0]]);
});

it('a full phone while parts are copied is a failure, not the last backup’s fault', async () => {
  const p = newPhone();
  await backup(p);
  p.room = [...p.files.values()].reduce((x, b) => x + b.length, 0) + 100000;
  expect(await backup(p)).toBe(false);
  expect(names(p)).toHaveLength(1);
  expect(marks(p).odd).toEqual([]);
  expect(JSON.parse(p.settings).autoBackup.error).toContain('No space left');
});

it('five in one minute: the newest is always the last by its name', async () => {
  const p = newPhone();
  const app = await start(p);
  for (let i = 0; i < 5; i++) {
    n++;
    expect(await app.backupNow()).toBe(true);
    expect(JSON.parse(p.settings).autoBackup.lastFile.name).toBe(names(p).at(-1));
  }
  expect(names(p)).toHaveLength(3);
});
