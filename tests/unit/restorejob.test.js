// A shell job in the background (npm run…, up to 10 minutes) holds the workspace object it began with (shell.js: ctx.workspace).
// It ends after Replace is over and before the page starts again (0.6 s, and as long as an alert is on screen).
import { it, expect, beforeAll, afterEach, vi } from 'vitest';
import './helpers/fakeidb.js';
import { scene } from './helpers/replacescene.js';
import * as store from '../../src/store.js';
import * as sandbox from '../../src/sandbox.js';
import * as bridge from '../../src/bridge.js';
import * as backup from '../../src/backup.js';
vi.setConfig({ testTimeout: 60000 });
const app = { store, sandbox, bridge, backup };
let s;
beforeAll(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
});
afterEach(() => { s?.drop(); for (const k of ['__ocmFiles', '__ocmMode', '__ocmModelStore']) delete globalThis[k]; });
const inDb = async (id) => Object.fromEntries(Object.entries((await store.workspaces.get(id))?.files || {}).map(([p, f]) => [p, new TextDecoder().decode(f.data)]));

async function restoredWithJob() {
  s = await scene(app);
  await s.chat('c1');
  s.write(s.work('c1', 'story.md'), 'my story');
  s.write(s.work('c1', 'src/a.js'), 'one');
  await s.sync('c1');
  await s.saved('c1');
  const parsed = await s.parsed();
  const job = { workspace: await sandbox.getWorkspaceById('c1') }; // ctx of the job
  await s.chat('c1', { updatedAt: 9 });
  await backup.applyBackup(parsed, 'replace', {});
  return job;
}
it('control: no job – the restored files are in the chat after the start', async () => {
  await restoredWithJob();
  await new Promise((r) => setTimeout(r, 600));
  expect(await inDb('c1')).toEqual({ 'story.md': 'my story', 'src/a.js': 'one' });
});
it('a job that ends in the 0.6 s before the page starts again', async () => {
  const job = await restoredWithJob();
  await bridge.collectShell({ w: job.workspace, ctx: {}, convId: 'c1', mode: 'none' }); // shell.js onFinish
  await new Promise((r) => setTimeout(r, 600)); // settings.js: location.reload()
  expect(await inDb('c1')).toEqual({ 'story.md': 'my story', 'src/a.js': 'one' });
});
it('a job that ends while another chat’s Linux folder is still being cleared: old files are not written back into Linux', async () => {
  s = await scene(app);
  await s.chat('c1');
  await s.chat('c2');
  s.write(s.work('c1', 'story.md'), 'my story');
  s.write(s.work('c2', 'x.txt'), 'x');
  for (const c of ['c1', 'c2']) (await s.sync(c), await s.saved(c));
  const parsed = await s.parsed();
  const w = await sandbox.getWorkspaceById('c1');
  sandbox.wsPut(w, 'after-backup.txt', 'made after the backup'); // in the app only
  await s.saved('c1');
  const del = s.disk.files.deleteFile;
  let done = null;
  s.disk.files.deleteFile = async (o) => {
    if (/c2\/x\.txt$/.test(o.path)) done ||= bridge.collectShell({ w, ctx: {}, convId: 'c1', mode: 'none' });
    await done;
    return del.call(s.disk.files, o);
  };
  await backup.applyBackup(parsed, 'replace', {});
  await done;
  await new Promise((r) => setTimeout(r, 600));
  expect(done).toBeTruthy();
  const db = await inDb('c1');
  // the next start
  vi.resetModules();
  const b2 = await import('../../src/bridge.js');
  const s2 = await import('../../src/sandbox.js');
  const w2 = await s2.getWorkspaceById('c1');
  await b2.syncWork(w2, 'c1');
  expect([db, Object.keys(w2.files).sort()]).toEqual([{ 'story.md': 'my story' }, ['story.md']]);
});
