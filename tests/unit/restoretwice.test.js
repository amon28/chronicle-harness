// "Merge newest" (autobackup.js) while Settings › Restore › Replace runs: neither looks at the other.
import { it, vi, expect } from 'vitest';
import './helpers/fakeidb.js';
const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
const H = vi.hoisted(() => ({ hooks: {}, els: {}, parsed: null, said: [], state: { settings: {} } }));
vi.mock('../../src/app/core.js', () => ({ $: (q) => (H.els[q] ||= {}), hooks: H.hooks, state: H.state, toast: (t) => H.said.push(t) }));
vi.mock('../../src/app/settings.js', () => ({ stopForRestore: async () => {} }));
vi.mock('../../src/app/extras.js', () => ({ freeSpace: async () => 1e12 }));
vi.mock('../../src/phonefolder.js', async (o) => ({ ...(await o()), canCopyToCache: () => false, canUsePhoneFolder: () => true, removePhoneFile: async () => {}, readPhoneFile: async () => new Uint8Array(), listFolder: async () => [{ name: 'chronicle-backup-2026-12-01-1200.zip', size: 1, isDir: false }] }));
vi.mock('../../src/backup.js', async (o) => ({ ...(await o()), readBackup: () => H.parsed }));
it('Merge newest tapped while Replace is at the Linux folders: the settings after it are the backup’s', async () => {
  globalThis.document = { addEventListener() {}, hidden: false };
  globalThis.confirm = () => true;
  globalThis.alert = (t) => H.said.push(t);
  globalThis.location = { reload: () => H.said.push('RELOAD') };
  const st = await import('../../src/store.js');
  const { applyBackup } = await import('../../src/backup.js');
  H.state.settings = { autoBackup: { folder: { name: 'F', uri: 'u' }, every: 'off' }, theme: 'phone', personas: [{ id: 'old', name: 'Old' }] };
  await st.saveSettings(H.state.settings);
  await st.conversations.put({ id: 'mine', title: 'mine', updatedAt: 1, messages: [{ role: 'user', content: 'old' }] });
  await import('../../src/app/autobackup.js');
  H.hooks.restoreRuns = () => true; // settings.js, while doRestore runs
  H.parsed = { data: { settings: { personas: [] }, conversations: [{ id: 'other', title: 'o', updatedAt: 5, messages: [] }] }, ws: {} };
  const replace = { data: { settings: { theme: 'backup', personas: [{ id: 'bk', name: 'Backup' }] }, conversations: [{ id: 'b1', title: 'b', updatedAt: 5, messages: [] }] }, ws: {} };
  let merged;
  await applyBackup(replace, 'replace', H.state.settings, async (s) => {
    await st.saveRestoredSettings(s);
    merged = H.els['#ab-sync'].onclick(); // your tap, while the rest of Replace goes on
    return 0;
  });
  await merged;
  expect.soft(H.said.filter((x) => /Merged/.test(x))).toEqual([]);
  vi.resetModules();
  const s = await (await import('../../src/store.js')).initSettings();
  expect.soft([s.theme, s.personas.map((p) => p.id).filter((x) => /old|bk/.test(x)), (await st.conversations.ids()).sort()]).toEqual(['backup', ['bk'], ['b1']]);
});
