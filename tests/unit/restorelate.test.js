import { it, expect, beforeAll, afterEach, vi } from 'vitest';
import './helpers/fakeidb.js';
import { fourChats, scene } from './helpers/replacescene.js';
import * as store from '../../src/store.js';
import * as sandbox from '../../src/sandbox.js';
import * as bridge from '../../src/bridge.js';
import * as backup from '../../src/backup.js';
import { pickFileToCache } from '../../src/phonefolder.js';
vi.setConfig({ testTimeout: 60000 });
const app = { store, sandbox, bridge, backup };
const { conversations, workspaces } = store;
const enc = (t) => new TextEncoder().encode(t);
let s;
beforeAll(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
});
afterEach(async () => {
  vi.restoreAllMocks(); sandbox.cancelReplace(); await sandbox.dropReplace(); s?.drop();
  for (const k of ['__ocmFiles', '__ocmMode', '__ocmModelStore', '__ocmPhoneFolder']) delete globalThis[k];
});
/** The app's one picked.bin (FolderPlugin.java): gone, or another file, once `gone` is set. */
function picked(zip) {
  const p = { bytes: zip };
  globalThis.__ocmPhoneFolder = {
    addListener: async () => ({ remove() {} }),
    pickToCache: async () => ({ path: 'cache/import/picked.bin', size: zip.length, name: 'b.zip' }),
    readCached: async ({ offset, length }) => {
      if (!p.bytes) throw new Error('Could not read the file: picked.bin: open failed: ENOENT (No such file or directory)');
      return { data: Buffer.from(p.bytes.subarray(offset, offset + length)).toString('base64') };
    },
    dropCached: async () => {},
  };
  return p;
}
async function three() {
  s = await scene(app);
  for (const id of ['c1', 'c2', 'c3']) {
    await s.chat(id);
    await workspaces.put({ id, files: { 'work.txt': { data: enc('text of ' + id), mtime: 1000 } } });
    await s.sync(id); await s.saved(id);
  }
  return (await backup.buildBackup({ personas: [] })).zip;
}
for (const mode of ['replace', 'merge'])
it(`${mode}: the picked copy goes away in the middle: fails, nothing is lost`, async () => {
  const zip = await three();
  if (mode === 'merge') for (const id of ['c1', 'c2', 'c3']) { await conversations.put({ id, title: 'x', updatedAt: 0, messages: [] }); await sandbox.deleteWorkspace(id); }
  const p = picked(zip);
  const parsed = await backup.readBackupFile(await pickFileToCache());
  const put = conversations.put;
  vi.spyOn(conversations, 'put').mockImplementation(async (c, by) => { await put(c, by); p.bytes = null; }); // after the first chat
  await backup.applyBackup(parsed, mode, { personas: [] }).then((x) => x, (e) => e);
  vi.restoreAllMocks();
  const inDb = {};
  for (const id of ['c1', 'c2', 'c3']) inDb[id] = Object.keys((await workspaces.get(id))?.files || {});
  if (mode === 'merge') {
    p.bytes = zip; // merged again, as the message says
    await backup.applyBackup(await backup.readBackupFile(await pickFileToCache()), 'merge', { personas: [] });
    for (const id of ['c1', 'c2', 'c3']) inDb[id] = Object.keys((await workspaces.get(id))?.files || {});
  }
  expect(inDb).toEqual({ c1: ['work.txt'], c2: ['work.txt'], c3: ['work.txt'] });
});
it('Replace: a sync that still holds a chat’s old files and ends just after the restore', async () => {
  const zip = await three();
  const parsed = backup.readBackup(zip);
  const w = await sandbox.getWorkspaceById('c1'); // held by a run that did not end in 4 s
  await backup.applyBackup(parsed, 'replace', { personas: [] });
  await bridge.syncWork(w, 'c1', { prefer: 'b' }).catch(() => {}); // its last sync (engine.js 4929), before the reload 600 ms later
  await new Promise((r) => setTimeout(r, 450));
  expect(Object.keys((await workspaces.get('c1')).files)).toEqual(['work.txt']);
});
it('a folder that could not be cleared, of the chat that is open at the start, is said', async () => {
  s = await scene(app);
  const parsed = await fourChats(s);
  await new Promise((res) => {
    vi.spyOn(s.disk.files, 'deleteFile').mockImplementation(() => (res(), new Promise(() => {})));
    backup.applyBackup(parsed, 'replace', {}).catch(() => {});
  });
  vi.restoreAllMocks(); vi.resetModules();
  const sb = await import('../../src/sandbox.js');
  vi.spyOn(s.disk.files, 'deleteFile').mockRejectedValue(new Error('EPERM'));
  await sb.getWorkspaceById('c1'); // the chat on screen
  expect((await sb.finishReplace()).stuck).toContain('c1');
});
