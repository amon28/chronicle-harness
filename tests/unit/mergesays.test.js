// Merge newest: pictures that did not fit are not said. (harness of restorefullphone.test.js)
import { expect, it, vi } from 'vitest';
import './helpers/fakeidb.js';
const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
const H = vi.hoisted(() => ({ hooks: {}, said: [], els: {}, parsed: null, state: { settings: {} }, stop: 0 }));
vi.mock('../../src/app/core.js', () => ({ $: (q) => (H.els[q] ||= {}), hooks: H.hooks, state: H.state, toast: (t) => H.said.push(t) }));
vi.mock('../../src/app/settings.js', () => ({ stopForRestore: async () => {} }));
vi.mock('../../src/app/extras.js', () => ({ freeSpace: async () => 1e12 }));
vi.mock('../../src/phonefolder.js', async (o) => ({ ...(await o()), canCopyToCache: () => false, canUsePhoneFolder: () => true, removePhoneFile: async () => {}, listFolder: async () => [{ name: 'chronicle-backup-2026-01-01-1000.zip' }], readPhoneFile: async () => (H.read = true, new Uint8Array(1)) }));
vi.mock('../../src/backup.js', async (o) => ({ ...(await o()), readBackup: () => H.parsed }));
globalThis.document = { addEventListener() {}, hidden: false };
globalThis.confirm = () => true;
globalThis.alert = (t) => H.said.push(t);
globalThis.location = { reload: () => H.said.push('RELOAD') };
const id = 'a'.repeat(64);
async function go() {
  H.said.length = 0; vi.resetModules();
  const st = await import('../../src/store.js');
  H.state.settings = { autoBackup: { folder: { name: 'F', uri: 'u' }, every: 'off' }, personas: [] };
  H.parsed = { data: { settings: { personas: [] }, conversations: [{ id: 'c1', title: 't', updatedAt: 100, messages: [] }] }, ws: {}, pics: { [id]: new Uint8Array([1, 2, 3]) } };
  vi.spyOn(st.pics, 'put').mockRejectedValue(new Error('quota full'));
  await import('../../src/app/autobackup.js');
  await H.els['#ab-sync'].onclick();
}
it('Merge newest says that pictures could not be saved', async () => {
  await go();
  expect(H.said.join('\n')).toMatch(/picture/);
});
it('Merge newest does not begin while Settings > Restore runs', async () => {
  H.hooks.restoreRuns = () => true;
  H.read = false;
  await go();
  expect(H.read).toBe(false); // on the phone this read replaces picked.bin, which Replace is reading
});
