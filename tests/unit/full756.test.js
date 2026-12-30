// Decision 756: after a save that met a phone without a byte left, nothing is written to the database before it has a new log; a merge brings files back to chats that were saved again without them.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ctl } from './helpers/fakeidb.js';

const MB = 1 << 20;
const m = new Map();
let free, F, S;
beforeEach(async () => {
  m.clear();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  globalThis.__ocmModelStore = { free: async () => ({ freeBytes: free }) };
  vi.useFakeTimers();
  vi.resetModules();
  F = await import('../../src/freeroom.js');
});
afterEach(() => {
  delete globalThis.__ocmModelStore;
  vi.useRealTimers();
});
const ask = async () => (F.lookAtRoom(), await vi.advanceTimersByTimeAsync(5000));

it('what must come first does, with as much room as a chat needs, and until then not even small things or a delete are written', async () => {
  free = 5 * MB;
  await ask();
  const order = [];
  F.onRoom(() => void order.push('chats'));
  F.beforeAll(async () => (order.push('log'), true));
  await vi.advanceTimersByTimeAsync(20000);
  expect(order).toEqual([]);
  free = 47 * MB;
  await vi.advanceTimersByTimeAsync(20000);
  expect(order).toEqual([]);
  await expect(F.noRoom(10, true)).rejects.toMatchObject({ full: true });
  await expect(F.waitsForRoom()).rejects.toMatchObject({ full: true });
  free = 60 * MB; // (it was 80 MB: with 64 of the app's own given back, nothing was saved)
  await vi.advanceTimersByTimeAsync(20000);
  expect(order).toEqual(['log', 'chats']);
  expect(F.waitsForRoom()).toBe(null);
  expect(F.noRoom(10)).toBe(null);
});
it('it is tried again when it failed, and not on a number of before the phone was full', async () => {
  free = 900 * MB;
  await ask();
  free = 1;
  let n = 0;
  F.beforeAll(async () => { if (++n < 2) throw new Error('no'); return true; });
  await vi.advanceTimersByTimeAsync(20000);
  expect(n).toBe(0);
  free = 900 * MB;
  await vi.advanceTimersByTimeAsync(40000);
  expect(n).toBe(2);
});
it('a phone that was nearly full is remembered, a save that met the end more strongly', async () => {
  free = 900 * MB;
  await ask();
  expect(F.torn()).toBe('');
  free = 300 * MB;
  await ask();
  expect(F.torn()).toBe('low');
  F.torn('torn');
  await ask();
  expect(F.torn()).toBe('torn');
  F.torn('');
  expect(m.size).toBe(0);
});
it('…also in the database: localStorage may not have reached the disk when the app was closed', async () => {
  vi.useRealTimers();
  free = 300 * MB;
  S = await import('../../src/store.js');
  await S.conversations.all();
  F.lookAtRoom();
  await vi.waitFor(() => expect(F.torn()).toBe('low'));
  await new Promise((r) => setTimeout(r, 50));
  free = 900 * MB;
  m.clear(); // closed: this never came to the disk
  vi.resetModules();
  F = await import('../../src/freeroom.js');
  S = await import('../../src/store.js');
  ctl.puts.length = 0;
  await S.conversations.all();
  expect(ctl.puts.filter((s) => s === 'kv').length).toBeGreaterThan(80); // the new log: more than 4 MB in pieces of 50 KB
});
it('merge with filesToo: the files of a chat that is here without any', async () => {
  vi.useRealTimers();
  delete globalThis.__ocmModelStore;
  S = await import('../../src/store.js');
  const { applyBackup } = await import('../../src/backup.js');
  const chat = (id) => ({ id, title: id, createdAt: 1, updatedAt: 5, messages: [{ role: 'user', content: 'hi' }] });
  const file = (t) => ({ data: new TextEncoder().encode(t), mtime: 1 });
  for (const id of ['a', 'b']) await S.conversations.put(chat(id));
  await S.workspaces.put({ id: 'b', files: { 'x.txt': file('mine') } });
  const parsed = () => ({ data: { settings: {}, conversations: [chat('a'), chat('b')] }, ws: { a: { 'x.txt': file('theirs') }, b: { 'x.txt': file('theirs') } } });
  const text = async (id) => { const w = await S.workspaces.get(id); return w?.files?.['x.txt'] ? new TextDecoder().decode(w.files['x.txt'].data) : null; };
  await applyBackup(parsed(), 'merge', { personas: [] });
  expect(await text('a')).toBe(null);
  await applyBackup(parsed(), 'merge', { personas: [] }, null, { filesToo: true });
  expect([await text('a'), await text('b')]).toEqual(['theirs', 'mine']);
});
