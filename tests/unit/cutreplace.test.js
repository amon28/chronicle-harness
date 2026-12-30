// A Replace that Android closed the app in: the automatic backup saved the mixed state and deleted the oldest good one,
// perhaps the very backup to restore again
import { it, vi, expect } from 'vitest';
import './helpers/fakeidb.js';
const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
const H = vi.hoisted(() => ({ hooks: { restoreRuns: () => false /* a new page: settings.js `let restoring = false` */ }, els: {}, files: new Map(), gone: [], saved: [], state: { settings: { autoBackup: { folder: { name: 'F', uri: 'u' }, every: 'weekly', keep: 5, last: 1 }, personas: [] } }, said: [] }));
vi.mock('../../src/app/core.js', () => ({ $: (q) => (H.els[q] ||= {}), hooks: H.hooks, state: H.state, toast: (t) => H.said.push(t) }));
vi.mock('../../src/app/settings.js', () => ({ stopForRestore: async () => {} }));
vi.mock('../../src/app/extras.js', () => ({ freeSpace: async () => 1e12 }));
vi.mock('../../src/phonefolder.js', async (o) => ({ ...(await o()), canUsePhoneFolder: () => true,
  listFolder: async () => [...H.files].map(([name, size]) => ({ name, size, isDir: false })),
  openPhoneWriter: (_, name) => ({ write: async (b) => void H.files.set(name, (H.files.get(name) || 0) + b.length) }),
  removePhoneFile: async (_, name) => void (H.gone.push(name), H.files.delete(name)) }));
const old = ['01', '08', '15', '22', '29'].map((d) => `chronicle-backup-2026-11-${d}-1200.zip`);
it('Replace cut off, the app opened again: a due automatic backup', async () => {
  globalThis.document = { addEventListener() {}, hidden: false };
  for (const n of old) H.files.set(n, 1000);
  m.set('ocm.backupMarks', JSON.stringify({ whole: old.map((name) => ({ uri: 'u', name, size: 1000 })) }));
  const S1 = await import('../../src/store.js');
  await S1.conversations.put({ id: 'c1', title: 'mine 1', updatedAt: 1, messages: [{ role: 'user', content: 'my chat 1' }] });
  await S1.conversations.put({ id: 'c2', title: 'mine 2', updatedAt: 1, messages: [{ role: 'user', content: 'my chat 2' }] });
  // Replace with the OLDEST backup of the folder: it began, wrote one of its two chats, and Android closed the app
  const B1 = await import('../../src/sandbox.js');
  await B1.beginReplace(1e6);
  await S1.conversations.put({ id: 'c1', title: 'backup 1', updatedAt: 1, messages: [{ role: 'user', content: 'from the backup' }] });
  vi.resetModules(); // the next start: a new page
  const B2 = await import('../../src/sandbox.js');
  await import('../../src/app/autobackup.js');
  const r = await B2.finishReplace(); // settings.js, 1.5 s after the start
  expect(r.cut).toBe(true);
  H.hooks.halfRestored(true); // what settings.js does then (tests/e2e/replacegit.spec.js)
  await new Promise((x) => setTimeout(x, 13500)); // autobackup.js looks 12 s after the start
  expect([H.gone, [...H.files.keys()]]).toEqual([[], old]);
  expect(H.els['#ab-status'].textContent).toContain('a restore was cut off');
  // your own tap: asked first
  let yes = false;
  const asked = [];
  globalThis.confirm = (t) => (asked.push(t), yes);
  H.els['#ab-now'].onclick();
  await new Promise((x) => setTimeout(x, 200));
  expect([asked.length, H.files.size]).toEqual([1, old.length]);
  yes = true;
  H.els['#ab-now'].onclick();
  await vi.waitFor(() => expect(H.gone).toEqual([old[0]]), 5000);
  expect(H.els['#ab-status'].textContent).not.toContain('a restore was cut off');
}, 30000);
