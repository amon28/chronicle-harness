// Decision 756, review: opening the database after a full phone must never cost a phone with room anything, never wait for ever, and nothing slips in before the new log.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ctl } from './helpers/fakeidb.js';

const MB = 1 << 20;
const m = new Map();
const realOpen = indexedDB.open;
let free, F, S, dbs;
const page = async () => { // the app is started (again)
  vi.resetModules();
  F = await import('../../src/freeroom.js');
  S = await import('../../src/store.js');
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** What the new log leaves in the database. */
const marks = () => new Promise((r) => { const q = dbs.at(-1).transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => r(q.result.filter((k) => /^(junk|logtorn)/.test(k))); });
const chat = (id) => ({ id, title: id, createdAt: 1, updatedAt: 5, messages: [{ role: 'user', content: 'hi' }] });
beforeEach(async () => {
  m.clear();
  ctl.puts.length = 0;
  ctl.hold = null;
  dbs = [];
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  globalThis.__ocmModelStore = { free: async () => ({ freeBytes: free }) };
  indexedDB.open = (...a) => {
    const r = realOpen(...a);
    let ok;
    Object.defineProperty(r, 'onsuccess', { set: (fn) => (ok = fn), get: () => () => (a[0] === 'chronicle' && dbs.push(r.result), ok?.()) });
    return r;
  };
  free = 900 * MB;
  await page();
  await S.conversations.put(chat('first'));
});
afterEach(() => {
  indexedDB.open = realOpen;
  delete globalThis.__ocmModelStore;
});

it('the mark in the database goes with the new log: with room again not every start makes one', async () => {
  free = 300 * MB;
  F.lookAtRoom();
  await vi.waitFor(() => expect(F.torn()).toBe('low'));
  await wait(50);
  m.clear(); // closed before localStorage reached the disk
  free = 900 * MB;
  await page();
  await S.conversations.all();
  await wait(100);
  m.clear();
  await page();
  await S.conversations.all();
  await wait(50);
  expect(await marks()).toEqual([]);
});
it('a save asked for while the database is being opened does not slip in before the new log', async () => {
  m.set('ocm_logtorn', 'torn');
  free = 5 * MB;
  await page();
  const put = S.tagList.remove(); // (a delete: no look at the room stops it)
  const chatPut = S.conversations.remove('first');
  await expect(put).rejects.toMatchObject({ full: true });
  await expect(chatPut).rejects.toMatchObject({ full: true });
  expect((await S.conversations.all()).map((c) => c.id)).toContain('first'); // read, it can be
});
it('the free number is not known for once: it is asked for again, and what waits is saved', async () => {
  await S.initSettings();
  vi.useFakeTimers();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    free = -1; // (Android does not say, or too late)
    dbs.at(-1).onclose();
    await vi.advanceTimersByTimeAsync(1000);
    await expect(S.conversations.put(chat('second'))).rejects.toMatchObject({ full: true });
    free = 900 * MB;
    await vi.advanceTimersByTimeAsync(60000);
    const put = S.conversations.put(chat('second'));
    await Promise.all([put, vi.advanceTimersByTimeAsync(5000)]);
  } finally {
    vi.useRealTimers();
  }
});
it('Chromium closes the database just as the start wants to read the settings: it does not wait for ever, and nothing is written over them', async () => {
  await S.initSettings();
  await S.saveSettings({ ...S.loadSettings(), memories: [{ id: 'm', text: 'the lighthouse' }] });
  await page();
  const real = indexedDB.open;
  indexedDB.open = (...a) => { // (this connection answers once: is the mark there? Then it is closed)
    indexedDB.open = real;
    const r = real(...a);
    const ok = () => { const d = r.result, tx = d.transaction; let n = 0; d.transaction = (...b) => { if (++n < 2) return tx.apply(d, b); setTimeout(() => d.onclose?.()); throw new DOMException('The database connection is closing.', 'InvalidStateError'); }; };
    return { set onsuccess(fn) { r.onsuccess = () => (ok(), fn()); }, set onerror(fn) { r.onerror = fn; }, set onupgradeneeded(fn) { r.onupgradeneeded = fn; }, get result() { return r.result; } };
  };
  const s = await S.initSettings();
  expect(S.settingsWere()).toBe('unread');
  await wait(100);
  await S.saveSettings(s).catch(() => {});
  await wait(100);
  await page();
  expect((await S.initSettings()).memories?.[0]?.text).toBe('the lighthouse');
});
it('the second write of the new log is refused with “error” only: the start goes on', async () => {
  m.set('ocm_logtorn', 'torn');
  await page();
  ctl.closing = 2; // of the database's next writes, this one
  await S.conversations.all();
}, 3000);
it('killed while there was not a byte, and no mark reached the disk: a start with little room makes the new log all the same', async () => {
  free = 300 * MB;
  m.clear();
  globalThis.__ocmModelStore = { free: async () => (await wait(30), { freeBytes: free }) }; // (Android answers after the database is open)
  await page();
  ctl.puts.length = 0;
  await S.conversations.all();
  expect(ctl.puts.filter((s) => s === 'kv').length).toBeGreaterThan(80);
  free = 5000 * MB;
  await wait(50);
  m.clear();
  await page();
  await S.conversations.all();
  ctl.puts.length = 0;
  await page();
  await S.conversations.all();
  expect(ctl.puts).toEqual([]); // plenty of room: nothing is written at a start
});
it('a start with hardly any room: saves wait for the new log, a delete does not, and it is made when the room comes back', async () => {
  free = 30 * MB;
  await page();
  await S.initSettings();
  await expect(S.saveSettings({ ...S.loadSettings(), a: 1 }).then(() => S.settingsKept())).resolves.toBe(false);
  await expect(S.conversations.put(chat('third'))).rejects.toMatchObject({ full: true });
  await S.conversations.remove('first');
  expect((await S.conversations.all()).map((c) => c.id)).not.toContain('first');
  free = 60 * MB;
  ctl.puts.length = 0;
  await vi.waitFor(() => expect(S.settingsKept()).toBe(true), { timeout: 9000 });
  expect(ctl.puts.filter((s) => s === 'kv').length).toBeGreaterThan(80);
}, 12000);
it('…and a restore does not begin: it could delete, and not write', async () => {
  const said = [];
  globalThis.alert = (t) => void said.push(t);
  const parsed = { data: { settings: {}, conversations: [chat('theirs')] }, ws: {} };
  free = 30 * MB;
  await page();
  await S.conversations.all();
  let R = await import('../../src/restoreroom.js');
  expect(await R.fitsHere(parsed, 'replace')).toBe(false);
  expect(said[0]).toMatch(/30 MB free.*Nothing was changed.*make 26 MB more room/s);
  free = 200 * MB; // (room was made just now)
  expect(await R.fitsHere(parsed, 'replace')).toBe(true);
  expect(said).toHaveLength(1);
});
it('…nor does the app itself write there at such a start: its own note went behind the torn end, and cost everything', async () => {
  free = 30 * MB;
  m.clear(); // closed before localStorage reached the disk
  ctl.puts.length = 0;
  await page();
  const early = S.conversations.put(chat('second'));
  await expect(early).rejects.toMatchObject({ full: true });
  await S.conversations.all();
  await wait(100);
  expect(ctl.puts).toEqual([]);
  expect(await marks()).toEqual([]);
  expect(F.torn()).toBe('low');
});
