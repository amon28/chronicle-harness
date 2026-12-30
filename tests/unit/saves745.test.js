// Decision 745: when a workspace's files reach the database, and what saveWorkspaceNow answers.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { ctl } from './helpers/fakeidb.js';
import { workspaces } from '../../src/store.js';
import { deleteWorkspace, getWorkspaceById, saveWorkspaceNow, wsPut } from '../../src/sandbox.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (f) => f && new TextDecoder().decode(f.data);
const stored = async (id, p) => text((await workspaces.get(id))?.files[p]);
let n = 0;
const fresh = () => getWorkspaceById('w' + ++n);
beforeAll(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
});
beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => (Object.assign(ctl, { delay: 0, fail: 0 }), vi.restoreAllMocks()));

describe('files that are written without a pause', () => {
  it('are saved all the same, every few seconds', async () => {
    const w = await fresh();
    for (let i = 0; i < 38; i++) wsPut(w, `n${i}.txt`, 'x' + i), await sleep(100);
    expect(Object.keys((await workspaces.get(w.id))?.files || {}).length).toBeGreaterThan(15);
  }, 10000);
  it('do not hold up what waits for the files as they are now (Undo, Git)', async () => {
    const w = await fresh();
    ctl.delay = 100; // a slow phone
    wsPut(w, 'a.txt', 'mine');
    const other = setInterval(() => wsPut(w, 'log.txt', String(Date.now())), 50); // another reply in the same workspace
    const from = Date.now();
    const ok = await Promise.race([saveWorkspaceNow(w.id), sleep(3000).then(() => 'still waiting')]);
    clearInterval(other);
    expect(ok).toBe(true);
    expect(Date.now() - from).toBeLessThan(1000);
    expect(await stored(w.id, 'a.txt')).toBe('mine');
  }, 10000);
});

describe('saveWorkspaceNow', () => {
  it('a change made while a save is under way is in the next one, and waited for', async () => {
    const w = await fresh();
    ctl.delay = 200;
    wsPut(w, 'a.txt', 'one');
    const first = saveWorkspaceNow(w.id);
    await sleep(50);
    wsPut(w, 'a.txt', 'two');
    expect(await Promise.all([saveWorkspaceNow(w.id), saveWorkspaceNow(w.id), first])).toEqual([true, true, true]);
    expect(await stored(w.id, 'a.txt')).toBe('two');
  });
  it('says so when the phone is full', async () => {
    const w = await fresh();
    wsPut(w, 'a.txt', 'one');
    await saveWorkspaceNow(w.id);
    ctl.fail = 1;
    wsPut(w, 'a.txt', 'two');
    expect(await saveWorkspaceNow(w.id)).toBe(false);
    expect(await stored(w.id, 'a.txt')).toBe('one');
    expect(await saveWorkspaceNow(w.id)).toBe(true); // …and it is tried again when asked again
    expect(await stored(w.id, 'a.txt')).toBe('two');
  });
  it('a workspace deleted while its save is under way does not come back', async () => {
    const w = await fresh();
    ctl.delay = 100;
    wsPut(w, 'a.txt', 'one');
    const p = saveWorkspaceNow(w.id);
    wsPut(w, 'a.txt', 'two');
    const q = saveWorkspaceNow(w.id);
    await deleteWorkspace(w.id);
    await Promise.all([p, q]);
    await sleep(500);
    expect(await workspaces.ids()).not.toContain(w.id);
  });
});
