// A nearly full phone: Merge newest whose settings do not fit, and the keys when they do not. The real store.js, backup.js
// and autobackup.js; the database write of the settings fails on purpose.
import { afterEach, expect, it, vi } from 'vitest';
import { ctl } from './helpers/fakeidb.js';

const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
const H = vi.hoisted(() => ({ hooks: {}, writer: null, said: [], els: {}, parsed: null, native: false, disk: null, set: null, state: { settings: {} } }));
vi.mock('@capacitor/core', async (orig) => {
  const real = await orig();
  const store = { get: async () => ({ value: H.disk }), set: (o) => H.set(o) };
  return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => H.native, getPlatform: () => 'web', isPluginAvailable: () => false }, registerPlugin: (n) => (n === 'SecureStore' ? store : new Proxy({}, { get: () => async () => ({}) })) };
});
vi.mock('../../src/app/core.js', () => ({ $: (q) => (H.els[q] ||= {}), hooks: H.hooks, state: H.state, toast: (t) => H.said.push(t) }));
vi.mock('../../src/app/settings.js', () => ({ stopForRestore: async () => {} }));
vi.mock('../../src/app/extras.js', () => ({ freeSpace: async () => 1e12 }));
vi.mock('../../src/phonefolder.js', async (o) => ({ ...(await o()), canCopyToCache: () => false, canUsePhoneFolder: () => true, openPhoneWriter: () => H.writer, removePhoneFile: async () => {}, listFolder: async () => [{ name: 'chronicle-backup-2026-01-01-1000.zip' }], readPhoneFile: async () => new Uint8Array(1) }));
vi.mock('../../src/backup.js', async (o) => ({ ...(await o()), readBackup: () => H.parsed }));

const db = () => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => res(q.result); });
const saved = async () => {
  const q = (await db()).transaction(['kv'], 'readonly').objectStore('kv').get('settings');
  return new Promise((res) => (q.onsuccess = () => res(q.result)));
};
let back;
/** Writing the settings fails the first n times. */
async function full(n) {
  const P = Object.getPrototypeOf((await db()).transaction(['kv'], 'readwrite').objectStore('kv'));
  const { put } = P;
  P.put = function (v, k) {
    if (k === 'settings' && n-- > 0) throw new Error('quota full');
    return put.call(this, v, k);
  };
  back = () => (P.put = put);
}
afterEach(() => { back?.(); back = null; H.native = false; });

it('Merge newest: the settings do not fit. It says so, and the app starts again – its page still has the chats of before', async () => {
  globalThis.document = { addEventListener() {}, hidden: false };
  globalThis.confirm = () => true;
  globalThis.alert = (t) => H.said.push(t);
  globalThis.location = { reload: () => H.said.push('RELOAD') };
  vi.resetModules();
  const st = await import('../../src/store.js');
  H.state.settings = { autoBackup: { folder: { name: 'F' }, every: 'off' }, theme: 'phone', personas: [] };
  await st.saveSettings(H.state.settings);
  const msg = (content) => ({ role: 'user', content });
  await st.conversations.put({ id: 'c1', title: 't', updatedAt: 1, messages: [msg('old')] });
  H.parsed = { data: { settings: { theme: 'backup', personas: [] }, conversations: [{ id: 'c1', title: 't', updatedAt: 100, messages: [msg('old'), msg('from the other phone')] }] }, ws: {} };
  await full(1e9);
  await import('../../src/app/autobackup.js');
  await H.els['#ab-sync'].onclick();
  await vi.waitFor(() => expect(H.said).toContain('RELOAD'), 3000);
  expect(H.said.join('\n')).toContain('The chats were merged, but the settings');
  expect(H.said.join('\n')).not.toContain('Merge failed');
  expect((await st.conversations.get('c1')).messages).toHaveLength(2);
});

it('Merge newest: one of the chats does not fit. The app starts again: its page would save the old chat over the merged one', async () => {
  H.said.length = 0;
  vi.resetModules();
  const st = await import('../../src/store.js');
  H.state.settings = { autoBackup: { folder: { name: 'F' }, every: 'off' }, personas: [] };
  const msg = (content) => ({ role: 'user', content });
  for (const id of ['c1', 'c2']) await st.conversations.put({ id, title: 't', updatedAt: 1, messages: [msg('old')] });
  H.parsed = { data: { settings: { personas: [] }, conversations: ['c1', 'c2'].map((id) => ({ id, title: 't', updatedAt: 100, messages: [msg('old'), msg(`${id} from the other phone`)] })) }, ws: {} };
  const P = Object.getPrototypeOf((await db()).transaction(['kv'], 'readwrite').objectStore('kv'));
  const { put } = P;
  back = () => (P.put = put);
  P.put = function (v, k) {
    if (JSON.stringify(v ?? '').includes('c2 from the other phone')) ctl.fail = 1;
    return put.call(this, v, k);
  };
  await import('../../src/app/autobackup.js');
  await H.els['#ab-sync'].onclick();
  expect((await st.conversations.get('c1')).messages).toHaveLength(2);
  expect(H.said.join('\n')).toMatch(/Merge failed: [\s\S]*Some chats may be merged already[\s\S]*The app starts again now\.\nRELOAD$/);
});

it('a backup into a folder that does not answer holds up a restore for 10 seconds, not for ever', async () => {
  H.said.length = 0;
  vi.resetModules();
  H.state.settings = { autoBackup: { folder: { name: 'F', uri: 'u' }, every: 'daily' }, personas: [] };
  let asked;
  const began = new Promise((r) => (asked = r));
  H.writer = { write: () => (asked(), new Promise(() => {})) };
  const { backupNow } = await import('../../src/app/autobackup.js');
  backupNow({ quiet: true });
  await began;
  vi.useFakeTimers();
  try {
    let over = false;
    H.hooks.stopBackup().then(() => (over = true));
    await vi.advanceTimersByTimeAsync(9000);
    expect(over).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    expect(over).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

const key = (id, apiKey) => ({ id, apiKey });
for (const [what, keysFail, times] of [
  ['the settings do not fit', () => false, 9],
  ['nor do the keys, once', (n) => n === 1, 9],
  ['nor do the keys, once, and the settings fit at the second write', (n) => n === 1, 1],
])
  it(`keys: ${what}: after the start this phone's own, none in plain text`, async () => {
    H.native = true;
    H.disk = null;
    H.set = async ({ value }) => void (H.disk = value);
    vi.resetModules();
    const st = await import('../../src/store.js');
    await st.initSettings();
    await st.saveSettings({ theme: 'phone', apiKey: 'PHONE', providers: [key('both', 'PH-both'), key('mine', 'PH-only')] });
    let n = 0;
    H.set = async ({ value }) => {
      H.disk = value; // Android keeps it in memory even when it could not be written
      if (keysFail(++n)) throw new Error('write failed');
    };
    await full(times);
    await expect(st.saveRestoredSettings({ theme: 'backup', apiKey: 'BACKUP', providers: [key('both', 'BK-both'), key('theirs', 'BK-only')] })).rejects.toThrow('quota full');
    expect(JSON.stringify(await saved())).not.toMatch(/PHONE|PH-|BACKUP|BK-/);
    vi.resetModules();
    const s = await (await import('../../src/store.js')).initSettings();
    expect([s.theme, s.apiKey, ...s.providers.map((p) => p.apiKey)]).toEqual(['phone', 'PHONE', 'PH-both', 'PH-only']);
  });
