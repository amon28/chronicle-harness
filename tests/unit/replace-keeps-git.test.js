// Restore › Replace on the same phone: the git history of a chat's Linux folder and its files over 32 MB are in no backup,
// so Replace must leave them; and a Replace that fails must leave everything as it was. With real git on a real folder.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import './helpers/fakeidb.js';
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { MB33, commits, fourChats, git, heldInReplace, scene } from './helpers/replacescene.js';
import * as store from '../../src/store.js';
import * as sandbox from '../../src/sandbox.js';
import * as bridge from '../../src/bridge.js';
import * as backup from '../../src/backup.js';

vi.setConfig({ testTimeout: 60000 }); // real git and real files: slow on a busy computer
const app = { store, sandbox, bridge, backup };
const { conversations, workspaces } = store;
const enc = (s) => new TextEncoder().encode(s);
let s;
const start = async (o) => (s = await scene(app, o));
const replace = (parsed, last) => backup.applyBackup(parsed, 'replace', {}, last);
const inApp = async (id) => Object.keys((await sandbox.getWorkspaceById(id)).files).sort();
beforeAll(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
});
afterEach(async () => {
  vi.restoreAllMocks();
  sandbox.cancelReplace(); // of an app that was "closed" in the middle
  await sandbox.dropReplace();
  s?.drop();
  for (const k of ['__ocmFiles', '__ocmMode', '__ocmModelStore']) delete globalThis[k];
});

describe('Replace', () => {
  it('keeps the commits, the big files and the installs of the chats the backup has, and the files are the backup’s', async () => {
    await start();
    const parsed = await fourChats(s);
    const { stats } = await replace(parsed);
    expect(stats.linuxLeft).toBeUndefined();
    expect(['c1', 'c2', 'old', 'c4'].map((id) => commits(s.work(id)))).toEqual([3, 2, 2, 0]); // c4 is not in the backup
    expect(fs.existsSync(s.work('c4'))).toBe(false);
    expect(fs.statSync(s.work('c1', 'model.bin')).size).toBe(MB33);
    // the next command: the backup's files come into Linux, and nothing that was made after the backup comes back
    const r = [await s.sync('c1'), await s.sync('old')];
    expect(r.map((x) => x.conflicts)).toEqual([[], []]);
    expect(s.files('shell/work/c1')).toEqual(['.gitignore', 'model.bin', 'node_modules/x/index.js', 'src/a.js']);
    expect(s.read(s.work('c1', 'src/a.js'))).toBe('one');
    expect(s.read(s.work('old', 'shared.txt'))).toBe('one'); // the workspace of a deleted chat that c3 works in
    expect(await inApp('c1')).toEqual(['.gitignore', 'src/a.js']);
    // the newer work is one command away
    git(s.work('c1'), 'checkout', '-q', '.');
    expect(s.read(s.work('c1', 'src/later.js'))).toBe('three');
  });

  it('phone changes that waited for your review go with the replies they were of', async () => {
    await start();
    const parsed = await fourChats(s);
    await s.chat('c4');
    const { phoneReviews } = store;
    for (const id of ['c1', 'c4']) for (const p of ['a.txt', 'b/c.txt']) await phoneReviews.put(id, 5, p, { at: 5, path: p, st: { kind: 'new' } });
    expect((await phoneReviews.of('c1')).map((x) => x.path)).toEqual(['a.txt', 'b/c.txt']);
    await replace(parsed);
    expect([await phoneReviews.of('c1'), await phoneReviews.of('c4')]).toEqual([[], []]);
  });

  it('takes the files of a chat the backup has without files, not its git', async () => {
    await start();
    const parsed = await fourChats(s);
    s.commit(s.work('c2'), 'later.txt', 'later');
    await s.sync('c2');
    await s.saved('c2');
    await replace(parsed);
    await s.sync('c2');
    expect(s.files('shell/work/c2')).toEqual([]);
    expect(await inApp('c2')).toEqual([]);
    expect(commits(s.work('c2'))).toBe(3);
  });

  it('a submodule’s .git file and proot’s .l2s. files stay, and those do not come into the chat', async () => {
    await start();
    await s.chat('c1');
    s.write(s.work('c1', 'sub/.git'), 'gitdir: ../.git/modules/sub');
    s.write(s.work('c1', 'sub/a.txt'), 'a');
    const parsed = await s.parsed();
    s.write(s.work('c1', '.l2s.a0001.0002'), 'the bytes of a hard link');
    fs.symlinkSync('.l2s.a0001.0002', s.work('c1', 'hard'));
    await s.sync('c1');
    await s.saved('c1');
    await replace(parsed);
    await s.sync('c1');
    expect(s.files('shell/work/c1')).toEqual(['.l2s.a0001.0002', 'hard']); // (.git is not listed by the helper)
    expect(fs.existsSync(s.work('c1', 'sub/.git'))).toBe(true);
    expect(s.read(s.work('c1', 'hard'))).toBe('the bytes of a hard link');
    expect(await inApp('c1')).toEqual([]);
  });

  it('a file the sync had refused stays in Linux, and still does not come into the chat', async () => {
    await start();
    await s.chat('c1');
    const parsed = await s.parsed();
    for (let i = 0; i < 5; i++) s.write(s.work('c1', `data${i}.bin`), Buffer.alloc(30 * 1024 * 1024, i)); // 150 MB: one is over the limit of a sync
    const [refused] = (await s.sync('c1')).skipped;
    expect(refused).toBeTruthy();
    await s.saved('c1');
    await replace(parsed);
    expect(s.files('shell/work/c1')).toEqual([refused]);
    await s.sync('c1');
    expect(await inApp('c1')).toEqual([]);
  });

  it('a file that grew over the limit since the backup stays in Linux, the backup’s is in the chat, and no sync complains', async () => {
    await start();
    await s.chat('c1');
    s.write(s.work('c1', 'data.db'), 'small');
    await s.sync('c1');
    await s.saved('c1');
    const parsed = await s.parsed();
    s.big(s.work('c1', 'data.db'));
    await s.sync('c1');
    await s.saved('c1');
    await replace(parsed);
    for (let i = 0; i < 2; i++) expect((await s.sync('c1')).note).toBe('');
    expect(fs.statSync(s.work('c1', 'data.db')).size).toBe(MB33);
    expect(new TextDecoder().decode((await sandbox.getWorkspaceById('c1')).files['data.db'].data)).toBe('small');
  });

  it('a folder with more files than one listing gives is cleared to the end; one that cannot be cleared is said', async () => {
    await start({ max: 50 });
    await s.chat('c1');
    const parsed = await s.parsed();
    fs.mkdirSync(s.work('c1'), { recursive: true });
    git(s.work('c1'), 'init', '-q');
    for (let i = 0; i < 120; i++) s.write(s.work('c1', `d${i % 7}`, `f${i}.txt`), 'x');
    expect((await replace(parsed)).stats.linuxLeft).toBeUndefined();
    expect(fs.readdirSync(s.work('c1'))).toEqual(['.git']);
    // a file that cannot be deleted
    s.write(s.work('c1', 'stuck.txt'), 'x');
    vi.spyOn(s.disk.files, 'deleteFile').mockRejectedValue(new Error('EPERM'));
    expect((await replace(parsed)).stats.linuxLeft).toEqual([{ id: 'c1', why: 'could not delete stuck.txt' }]);
  });

  it('says before how many chats have a git project, and which go', async () => {
    await start();
    const parsed = await fourChats(s);
    const { stay, go } = await backup.gitBefore(parsed.data);
    expect(stay.sort()).toEqual(['c1', 'c2', 'old']);
    expect(go).toEqual(['c4']);
  });
});

describe('a Replace that fails', () => {
  const everything = async () => {
    const out = { files: s.files(), git: ['c1', 'c2', 'old', 'c4'].map((id) => commits(s.work(id))), texts: s.files('shell/work').filter((f) => !f.endsWith('.bin')).map((f) => s.read(path.join(s.root, 'shell/work', f))), chats: (await conversations.all()).map((c) => [c.id, c.messages[0].content]).sort(), ws: [] };
    for (const id of (await workspaces.ids()).sort()) {
      const w = await workspaces.get(id);
      out.ws.push([id, Object.entries(w.files).map(([p, f]) => [p, new TextDecoder().decode(f.data), f.mtime]).sort(), Object.keys(w.shellState || {}).sort(), w.checkpoints?.length || 0]);
    }
    return out;
  };
  const steps = [
    ...[1, 2, 3].map((n) => [`at chat ${n}`, conversations, 'put', n]),
    ...[1, 2, 3, 4].map((n) => [`reading workspace record ${n}`, workspaces, 'get', n]),
    ...[1, 2, 3].map((n) => [`writing the files of workspace ${n}`, workspaces, 'putChanged', n]),
    ['deleting the first chat that goes', conversations, 'remove', 1],
  ];
  for (const [name, o, m, n] of steps)
    it(`${name} leaves everything as it was`, async () => {
      await start();
      const parsed = await fourChats(s);
      const w = await sandbox.getWorkspaceById('c1');
      const edit = { data: enc('the last edit, not saved yet'), mtime: Date.now(), exec: false, by: 'the app' };
      w.files['src/a.js'] = edit;
      w.checkpoints = [{ id: 'k', changes: [], steps: [] }];
      await workspaces.put(w);
      const was = await everything();
      await workspaces.put({ ...w, files: { ...w.files, 'src/a.js': { data: enc('two'), mtime: 1 } } });
      // made only now: its save (0.3 s later) must still be waiting when Replace begins, however long the look above took. undo() must have it too
      sandbox.wsPut(w, 'src/a.js', edit.data, { mtime: edit.mtime, exact: true });
      const real = o[m];
      let k = 0;
      vi.spyOn(o, m).mockImplementation((...a) => (++k === n ? Promise.reject(new Error('full')) : real(...a)));
      await expect(replace(parsed)).rejects.toThrow('full');
      vi.restoreAllMocks();
      await s.saved('c1');
      expect(await everything()).toEqual(was);
      // and the chat goes on: what is in Linux and what is in the app still agree
      const r = await s.sync('c1');
      expect(r.conflicts).toEqual([]);
      expect(s.read(s.work('c1', 'src/a.js'))).toBe('the last edit, not saved yet');
    });

  it('says when something could not be put back', async () => {
    await start();
    const parsed = await fourChats(s);
    const real = conversations.put;
    let k = 0;
    vi.spyOn(conversations, 'put').mockImplementation((...a) => (++k >= 2 ? Promise.reject(new Error('full')) : real(...a)));
    await expect(replace(parsed)).rejects.toMatchObject({ message: 'full', notBack: 1 });
    expect(commits(s.work('c1'))).toBe(3);
  });
});

it('the look at the start of the app does not take a Replace that just begins for one that was cut off', async () => {
  await start();
  const parsed = await fourChats(s);
  const { put } = workspaces;
  const seen = [];
  vi.spyOn(workspaces, 'put').mockImplementationOnce(async (w) => (await put(w), seen.push(await sandbox.finishReplace())));
  await replace(parsed);
  expect(seen).toEqual([null]);
  // and one that cannot even begin leaves the app as it was: its saves go on
  vi.spyOn(workspaces, 'put').mockRejectedValueOnce(new Error('full'));
  await expect(replace(parsed)).rejects.toThrow('full');
  sandbox.wsPut(await sandbox.getWorkspaceById('c1'), 'new.txt', 'x');
  await s.saved('c1');
  expect((await workspaces.get('c1')).files['new.txt']).toBeTruthy();
});

it('Merge takes nothing out of the Linux folders', async () => {
  await start();
  const parsed = await fourChats(s);
  const was = s.files();
  await backup.applyBackup(parsed, 'merge', {});
  expect(s.files()).toEqual(was);
  expect(['c1', 'c2', 'old', 'c4'].map((id) => commits(s.work(id)))).toEqual([3, 2, 2, 1]);
});

describe('the phone’s own folder', () => {
  const phoneCtx = (saved) => ({ phone: { folder: () => ({ uri: 'f', name: 'Docs' }), mode: () => 'auto' }, saved });

  it('nothing of /phone’s copy is sent to the phone after a Replace, and what came from the phone is read again', async () => {
    await start();
    await s.chat('c1');
    const parsed = await s.parsed();
    // /phone's copy: a file from the phone, one the shell changed there but that was not saved, one only made there, git
    const w = await sandbox.getWorkspaceById('c1');
    s.write(s.phone('c1', 'from-phone.txt'), 'changed in Linux, not saved');
    s.write(s.phone('c1', 'only-here.txt'), 'made in Linux');
    fs.mkdirSync(s.phone('c1', 'repo'), { recursive: true });
    git(s.phone('c1', 'repo'), 'init', '-q');
    git(s.phone('c1', 'repo'), 'commit', '--allow-empty', '-qm', 'one');
    w.phoneState = { in: { 'from-phone.txt': { size: 1, mtime: 1, skipped: false }, 'repo/.git/HEAD': { size: 21, mtime: 5, skipped: false } }, out: {} };
    await workspaces.put(w);
    await replace(parsed);
    expect(s.files('shell/phone/c1')).toEqual(['only-here.txt']);
    expect(commits(s.phone('c1', 'repo'))).toBe(1);
    const after = await sandbox.getWorkspaceById('c1');
    expect(Object.keys(after.phoneState.in)).toEqual(['repo/.git/HEAD']); // not written over with the phone's
    const r = await bridge.syncPhoneOut({ uri: 'f', name: 'Docs' }, 'c1', after, phoneCtx());
    expect([r.saved, r.staged]).toEqual([0, 0]);
    expect(r.note).toMatch(/^never saved to the phone, .*: repo\/\.git$/); // said once
  });

  for (const mode of ['replace', 'merge'])
    it(`${mode}: a folder of the backup that is a link in Linux now is not written through`, async () => {
      await start();
      const download = path.join(s.root, 'sdcard/Download');
      s.write(path.join(download, 'photo.jpg'), 'the user’s');
      s.write(s.work('c1', 'dl/report.txt'), 'old');
      s.write(s.work('c1', 'a.txt'), 'a');
      await s.chat('c1', { updatedAt: 5 });
      await s.sync('c1');
      await s.saved('c1');
      const parsed = await s.parsed();
      fs.rmSync(s.work('c1', 'dl'), { recursive: true });
      fs.symlinkSync(download, s.work('c1', 'dl'));
      await s.sync('c1');
      await s.saved('c1');
      await s.chat('c1', { updatedAt: 2 });
      await backup.applyBackup(parsed, mode, {});
      for (let i = 0; i < 2; i++) await s.sync('c1');
      expect(fs.readdirSync(download)).toEqual(['photo.jpg']);
      expect(await inApp('c1')).toEqual(['a.txt', 'dl/report.txt']); // still in the chat
      expect(s.read(s.work('c1', 'a.txt'))).toBe('a');
    });

  it('deleting a chat, by hand or because the backup does not have it, removes all of its folder and never goes into a link', async () => {
    await start();
    const download = path.join(s.root, 'sdcard/Download');
    s.write(path.join(download, 'photo.jpg'), 'the user’s');
    for (const id of ['hand', 'gone']) {
      s.commit((fs.mkdirSync(s.work(id), { recursive: true }), git(s.work(id), 'init', '-q'), s.work(id)), 'a.txt', 'a');
      fs.symlinkSync(download, s.work(id, 'dl'));
      s.write(s.phone(id, 'b.txt'), 'b');
    }
    await sandbox.deleteWorkspace('hand');
    const parsed = await s.parsed();
    await s.chat('gone');
    await replace(parsed);
    expect(fs.readdirSync(path.join(s.root, 'shell/work'))).toEqual([]);
    expect(fs.readdirSync(path.join(s.root, 'shell/phone'))).toEqual([]);
    expect(fs.readdirSync(download)).toEqual(['photo.jpg']);
  });
});

it('a workspace saved whole by an old version is restored and put back too', async () => {
  await start();
  await s.chat('c1');
  await s.chat('c2');
  await workspaces.put({ id: 'c1', files: { 'a.txt': { data: enc('backup'), mtime: 1 } } });
  const parsed = await s.parsed();
  const old = { id: 'c1', files: { 'a.txt': { data: enc('phone'), mtime: 2 } }, checkpoints: [{ id: 'k', changes: [], steps: [] }] };
  const get = workspaces.get;
  vi.spyOn(workspaces, 'get').mockImplementation((id) => (id === 'c1' ? Promise.resolve(old) : get(id))); // no .stored
  const put = conversations.put;
  vi.spyOn(conversations, 'put').mockImplementation((c) => (c.id === 'c2' ? Promise.reject(new Error('full')) : put(c)));
  await replace(parsed).catch(() => {});
  vi.restoreAllMocks();
  const w = await workspaces.get('c1');
  expect(new TextDecoder().decode(w.files['a.txt'].data)).toBe('phone');
  expect(w.checkpoints.length).toBe(1);
  await replace(parsed);
  const now = await workspaces.get('c1');
  expect(new TextDecoder().decode(now.files['a.txt'].data)).toBe('backup');
  expect(now.checkpoints).toBeUndefined();
});

describe('memory: one chat’s files at a time, not every chat’s until the end', () => {
  const MB = 1024 * 1024;
  async function peak(theirs) {
    await start();
    const { held, aside } = await heldInReplace(app, { theirs });
    // nothing put aside is left behind, in the database either
    for (const id of await workspaces.ids()) {
      expect((await workspaces.get(id)).files['data.bin'].data[5]).toBe(theirs);
      expect(await workspaces.get(`\0undo:${id}\0ck`)).toBeUndefined();
      await workspaces.remove(id);
    }
    expect(held).toHaveLength(8);
    expect(aside > 0).toBe(theirs !== 1);
    return Math.max(...held);
  }
  it('nothing differs: nothing is held', async () => expect(await peak(1)).toBeLessThan(15));
  it('everything differs: at most 32 MB, the rest waits in the database', async () => expect(await peak(2)).toBeLessThan(45));

  it('what waits in the database is put back when the restore fails, and is gone after', async () => {
    await start();
    for (const id of ['a', 'b']) {
      await s.chat(id);
      await workspaces.put({ id, files: { 'big.bin': { data: new Uint8Array(20 * MB).fill(7), mtime: 1 }, 'gone.txt': { data: enc('mine'), mtime: 1 } }, note: id });
    }
    const data = { settings: {}, conversations: await conversations.all() };
    const ws = async () => ({ 'big.bin': { data: enc('theirs'), mtime: 2 }, 'new.txt': { data: enc('n'), mtime: 2 } });
    const real = conversations.put;
    vi.spyOn(conversations, 'put').mockImplementation((c) => (c.id === 'b' ? Promise.reject(new Error('full')) : real(c)));
    const stash = vi.spyOn(workspaces, 'put');
    await expect(backup.applyBackup({ data, ws }, 'replace', {})).rejects.toThrow('full');
    expect(stash.mock.calls.some(([w]) => w.id.startsWith('\0undo:'))).toBe(true);
    vi.restoreAllMocks();
    for (const id of ['a', 'b']) {
      const w = await workspaces.get(id);
      expect([w.note, w.restored, Object.keys(w.files).sort(), w.files['big.bin'].data.byteLength]).toEqual([id, undefined, ['big.bin', 'gone.txt'], 20 * MB]);
      expect(await workspaces.get(`\0undo:${id}\0ck`)).toBeUndefined();
    }
    expect((await workspaces.ids()).sort()).toEqual(['a', 'b']);
  });
});

describe('a file of the backup that is a link in Linux now', () => {
  const text = async (p) => new TextDecoder().decode((await sandbox.getWorkspaceById('c1')).files[p]?.data);
  /** a.txt backed up as "backup"; then link(dir) changes the folder, with newer text behind the link. */
  async function linked(link) {
    await start();
    await s.chat('c1');
    s.write(s.work('c1', 'a.txt'), 'backup');
    await s.sync('c1');
    await s.saved('c1');
    const parsed = await s.parsed();
    link(s.work('c1'));
    await s.sync('c1');
    await s.saved('c1');
    expect((await replace(parsed)).stats.linuxLeft).toBeUndefined();
    for (let i = 0; i < 3; i++) {
      expect((await s.sync('c1')).note).not.toMatch(/deleted|replaced|different/);
      expect(await text('a.txt')).toBe('backup');
      expect(s.read(s.work('c1', 'a.txt'))).toBe('backup');
    }
  }
  it('a hard link made after the backup (under proot: two links to a hidden file)', async () => {
    await linked((dir) => {
      fs.rmSync(path.join(dir, 'a.txt'));
      s.write(path.join(dir, '.l2s.a.txt0001.0002'), 'newer text');
      for (const n of ['a.txt', 'b.txt']) fs.symlinkSync('.l2s.a.txt0001.0002', path.join(dir, n));
    });
    expect(s.read(s.work('c1', 'b.txt'))).toBe('newer text'); // not in the backup: Linux's own, as before
    expect(await inApp('c1')).toEqual(['a.txt']);
  });
  it('a link to a file of the phone: that file stays as it is', async () => {
    let there;
    await linked((dir) => {
      there = path.join(s.root, 'sdcard/Download/a.txt');
      s.write(there, 'the user’s');
      fs.rmSync(path.join(dir, 'a.txt'));
      fs.symlinkSync(there, path.join(dir, 'a.txt'));
    });
    expect(s.read(there)).toBe('the user’s');
  });
  it('a link to nothing', () => linked((dir) => (fs.rmSync(path.join(dir, 'a.txt')), fs.symlinkSync('nowhere', path.join(dir, 'a.txt')))));
  it('a hard link that is in the backup gets the backup’s text back', async () => {
    await start();
    await s.chat('c1');
    s.write(s.work('c1', '.l2s.a.txt0001.0002'), 'backup');
    for (const n of ['a.txt', 'b.txt']) (fs.symlinkSync('.l2s.a.txt0001.0002', s.work('c1', n)));
    await s.sync('c1');
    await s.saved('c1');
    const parsed = await s.parsed();
    s.write(s.work('c1', 'a.txt'), 'newer text');
    await s.sync('c1');
    await s.saved('c1');
    await replace(parsed);
    for (let i = 0; i < 2; i++) await s.sync('c1');
    expect(['a.txt', 'b.txt'].map((n) => s.read(s.work('c1', n)))).toEqual(['backup', 'backup']);
  });
});

/** The app started again: new modules, the same database and Linux folders. */
async function restart() {
  vi.restoreAllMocks();
  vi.resetModules();
  const [st, sb, br] = await Promise.all([import('../../src/store.js'), import('../../src/sandbox.js'), import('../../src/bridge.js')]);
  return {
    st,
    sb,
    sync: async (id) => {
      const r = await br.syncWork(await sb.getWorkspaceById(id), id);
      await sb.workspaceSaved(id);
      return r;
    },
    text: async (id, p) => new TextDecoder().decode((await sb.getWorkspaceById(id)).files[p]?.data),
  };
}
/** What finishReplace gives when nothing is left to do. */
const DONE = { open: false, tries: 0, beside: 0, left: [], kept: [], stuck: [] };
/** Replace, until the n-th call of o[m], which never answers. */
const until = (parsed, o, m, n = 1, last) =>
  new Promise((res) => {
    const real = o[m].bind(o);
    let k = 0;
    vi.spyOn(o, m).mockImplementation((...a) => (++k === n ? (res(), new Promise(() => {})) : k > n ? new Promise(() => {}) : real(...a)));
    replace(parsed, last).catch(() => {});
  });

describe('Android closes the app in the middle of a Replace', () => {
  const folders = () => s.files('shell/work');

  for (const [name, first] of [['the next command goes on from there', false], ['the next start goes on from there', true]])
    it(`${name}: the files are the backup’s, and what was made after it does not come back`, async () => {
      await start();
      const parsed = await fourChats(s);
      await until(parsed, s.disk.files, 'deleteFile');
      expect(s.files('shell/work/c1')).toContain('src/later.js');
      let a = await restart();
      if (first) await a.sb.finishReplace();
      for (let i = 0; i < 2; i++)
        for (const id of ['c1', 'old']) {
          const r = await a.sync(id);
          expect([r.conflicts, r.down, r.deleted]).toEqual([[], 0, []]);
        }
      await a.sb.finishReplace();
      // and once more: what the syncs have put into Linux since is not cleared again
      a = await restart();
      await a.sb.finishReplace();
      for (const id of ['c1', 'old']) expect((await a.sync(id)).deleted).toEqual([]);
      expect(await a.text('c1', 'src/a.js')).toBe('one');
      expect(await a.text('old', 'shared.txt')).toBe('one');
      expect(folders()).toEqual(['c1/.gitignore', 'c1/model.bin', 'c1/node_modules/x/index.js', 'c1/src/a.js', 'old/shared.txt']); // c4, not in the backup, is gone
      expect(['c1', 'c2', 'old', 'c4'].map((id) => commits(s.work(id)))).toEqual([3, 2, 2, 0]);
      expect((await a.st.workspaces.ids()).includes('c4')).toBe(false);
    });

  it('a file written after the restart, before the folder was done, stays', async () => {
    await start();
    const parsed = await fourChats(s);
    await until(parsed, s.disk.files, 'deleteFile');
    await new Promise((r) => setTimeout(r, 20));
    s.write(s.work('c1', 'since.txt'), 'new work');
    const a = await restart();
    await a.sync('c1');
    expect(await a.text('c1', 'since.txt')).toBe('new work');
    expect(await a.text('c1', 'src/a.js')).toBe('one');
  });

  it('while the chats were still being written: no Linux folder is touched', async () => {
    await start();
    const parsed = await fourChats(s);
    const was = folders();
    await until(parsed, conversations, 'put', 2);
    const a = await restart();
    await a.sb.finishReplace();
    await a.sync('c1');
    expect(folders()).toEqual(was);
    expect(['c1', 'c2', 'old', 'c4'].map((id) => commits(s.work(id)))).toEqual([3, 2, 2, 1]);
    expect(await a.text('c1', 'src/later.js')).toBe('three');
  });
});

describe('pictures, art, git histories and settings', () => {
  const PIC = 'a'.repeat(32) + '.png';
  /** fourChats, and the rest a whole backup has. A locked chat with a picture in the picture history is here and not in the backup. */
  async function whole() {
    await start();
    const parsed = await fourChats(s);
    Object.assign(parsed, { pics: { [PIC]: enc('png') }, art: { c1: 'data:theirs' }, extra: { kv: { 'git:c1': JSON.stringify({ x: 1 }) }, local: { 'ocm.zz': '1' } } });
    for (const id of await store.pics.keys()) await store.pics.remove(id);
    await store.gitData.remove('c1');
    await store.art.remove('c1');
    await s.chat('secret', { locked: true });
    for (const [id, chat] of [['hidden', 'secret'], ['shown', 'c1']]) await store.pictures.put({ id, chat, at: 1 }, new Blob(['p']));
    return parsed;
  }
  const rest = async (st) => [!!(await st.pics.get(PIC)), await st.art.read('c1'), await st.gitData.get('c1'), (await st.pictures.ids()).join()];
  const ALL = [true, 'data:theirs', { x: 1 }, 'shown'];
  const NONE = [false, null, null, 'hidden,shown'];
  const old = () => s.files('shell/work').filter((f) => /later|new\.txt/.test(f));

  it('are all there before the first Linux folder is touched; closed after that, the next start ends it and says so', async () => {
    const parsed = await whole();
    const saved = [];
    await until(parsed, s.disk.files, 'deleteFile', 1, async (settings) => void saved.push(settings, old().length));
    expect(saved).toEqual([expect.objectContaining(parsed.data.settings), 2]);
    const a = await restart();
    expect(await rest(a.st)).toEqual(ALL);
    expect(old()).toHaveLength(2);
    expect(await a.sb.finishReplace()).toEqual({ cut: false, settled: true, ...DONE });
    expect(old()).toEqual([]);
    await a.sb.dropReplace(); // it was said
    expect(await a.sb.finishReplace()).toBe(null);
  });

  // closed at each of its writes: [what, the object, its method, the call, what is there after the next start]
  for (const [name, o, m, n, there] of [
    ['the first picture', store.pics, 'put', 1, [false, 'data:theirs', null, 'shown']],
    ['the git history', store.kvMove, 'put', 1, [true, 'data:theirs', null, 'shown']],
    ['the settings', null, '', 1, ALL],
  ])
    it(`closed at ${name}: the Linux folders are done at the next start, and it says that something may be missing`, async () => {
      const parsed = await whole();
      if (o) await until(parsed, o, m, n);
      else await new Promise((res) => replace(parsed, () => (res(), new Promise(() => {}))));
      expect(old()).toHaveLength(2);
      const a = await restart();
      expect(await a.sb.finishReplace()).toEqual({ cut: false, settled: false, ...DONE });
      expect(await rest(a.st)).toEqual(there);
      expect(old()).toEqual([]);
      for (const id of ['c1', 'old']) expect((await a.sync(id)).conflicts).toEqual([]);
      expect(await a.text('c1', 'src/a.js')).toBe('one');
      expect(['c1', 'c2', 'old', 'c4'].map((id) => commits(s.work(id)))).toEqual([3, 2, 2, 0]);
    });

  it('closed before a locked chat’s pictures were deleted: the next start deletes them', async () => {
    const parsed = await whole();
    await until(parsed, store.pictures, 'remove');
    const a = await restart();
    expect(await a.st.pictures.ids()).toEqual(['hidden', 'shown']);
    await a.sb.finishReplace();
    expect(await a.st.pictures.ids()).toEqual(['shown']);
  });

  it('closed while the chats were still being written: the next start says so', async () => {
    const parsed = await whole();
    await until(parsed, conversations, 'put', 1);
    const a = await restart();
    // the same again at every start, until the message was seen
    for (let i = 0; i < 4; i++) expect(await a.sb.finishReplace()).toEqual({ cut: true, settled: false, ...DONE });
    expect(await rest(a.st)).toEqual(NONE);
    expect(old()).toHaveLength(2);
    await a.sb.dropReplace();
    expect(await a.sb.finishReplace()).toBe(null);
  });

  it('a Replace that fails writes none of them', async () => {
    const parsed = await whole();
    vi.spyOn(conversations, 'put').mockRejectedValueOnce(new Error('full'));
    const last = vi.fn();
    await expect(replace(parsed, last)).rejects.toThrow('full');
    expect(last).not.toHaveBeenCalled();
    expect(await rest(store)).toEqual(NONE);
    expect(await sandbox.finishReplace()).toBe(null);
  });

  it('one that cannot be written is tried again when the folders gave their space back, and is counted when that fails too', async () => {
    const parsed = await whole();
    const { put } = store.pics;
    vi.spyOn(store.pics, 'put').mockImplementation((...a) => (old().length ? Promise.reject(new Error('full')) : put(...a)));
    expect((await replace(parsed)).stats.lost).toBeUndefined();
    expect(await rest(store)).toEqual(ALL);
    await store.pics.remove(PIC);
    vi.spyOn(store.pics, 'put').mockRejectedValue(new Error('full'));
    vi.spyOn(store.kvMove, 'put').mockRejectedValue(new Error('full'));
    expect((await replace(parsed)).stats.lost).toBe(2);
  });

  it('settings that cannot be saved: said, and the Linux folders are the backup’s all the same', async () => {
    const parsed = await whole();
    const last = vi.fn(() => Promise.reject(new Error('no settings')));
    await expect(replace(parsed, last)).rejects.toMatchObject({ message: 'no settings', written: true });
    expect(last).toHaveBeenCalledTimes(2);
    expect(old()).toEqual([]);
    expect(await sandbox.finishReplace()).toBe(null);
  });

  it('a sync while pictures are put back does not bring the newer files into the chat for good', async () => {
    const parsed = await whole();
    await replace(parsed, async () => {
      await s.sync('c1');
      await new Promise((r) => setTimeout(r, 600)); // longer than a save waits
    });
    expect(Object.keys((await workspaces.get('c1')).files).sort()).toEqual(['.gitignore', 'src/a.js']);
    await s.sync('c1');
    expect(await inApp('c1')).toEqual(['.gitignore', 'src/a.js']);
    expect(old()).toEqual([]);
  });
});

describe('the question before Replace', () => {
  async function many(name, link) {
    await start({ max: 40 });
    await s.chat('keep');
    const parsed = await s.parsed();
    await s.chat('goes');
    for (let i = 0; i < 60; i++) s.write(s.work('goes', '#' + i), 'x'); // listed before .git
    if (name) link(s.work('goes', name));
    return backup.gitBefore(parsed.data);
  }
  const init = (dir) => (fs.mkdirSync(dir, { recursive: true }), git(dir, 'init', '-q'));
  it('finds a project the listing did not get to', async () => {
    expect(await many('.', init)).toMatchObject({ stay: [], go: ['goes'], unsure: [] });
  });
  it('finds one in a folder of the workspace', async () => expect((await many('app', init)).go).toEqual(['goes']));
  it('says when it could not look everywhere', async () => {
    expect(await many('a/b/app', init)).toMatchObject({ stay: [], go: [], unsure: ['goes'] });
    s.drop();
    expect(await many()).toMatchObject({ stay: [], go: [], unsure: ['goes'] });
  });
});

describe('a file over 32 MB in Linux, small in the backup, that no sync has seen', () => {
  for (const [name, date] of [['with an older date', 1e9], ['with a newer date', 0]])
    it(`${name}: each side keeps its own, without a word`, async () => {
      await start();
      await s.chat('c1');
      s.write(s.work('c1', 'data.db'), 'small');
      await s.sync('c1');
      await s.saved('c1');
      const parsed = await s.parsed();
      s.big(s.work('c1', 'data.db'));
      if (date) fs.utimesSync(s.work('c1', 'data.db'), date, date);
      await replace(parsed);
      for (let i = 0; i < 3; i++) expect((await s.sync('c1')).note).toBe('');
      expect(fs.statSync(s.work('c1', 'data.db')).size).toBe(MB33);
      expect(new TextDecoder().decode((await sandbox.getWorkspaceById('c1')).files['data.db'].data)).toBe('small');
    });
});

it('finishing at the next start holds no chat’s files when it is done', async () => {
  await start();
  const MB = 1024 * 1024;
  v8.setFlagsFromString('--expose_gc');
  const gc = vm.runInNewContext('gc');
  const files = (x) => ({ d: { data: new Uint8Array(10 * MB).fill(x), mtime: 1 } });
  for (let i = 0; i < 8; i++) {
    await s.chat('m' + i);
    await workspaces.put({ id: 'm' + i, files: files(1) });
    s.write(s.work('m' + i, 'x.txt'), 'x');
  }
  await until({ data: { settings: {}, conversations: await conversations.all() }, ws: async () => files(1) }, s.disk.files, 'deleteFile');
  const a = await restart();
  const now = async () => {
    for (let i = 0; i < 5; i++) (await new Promise((r) => setTimeout(r, 5)), gc());
    return process.memoryUsage().arrayBuffers / MB;
  };
  const base = await now();
  expect(await a.sb.finishReplace()).toMatchObject({ left: [] });
  expect((await now()) - base).toBeLessThan(15);
  expect(s.files('shell/work')).toEqual([]);
  for (let i = 0; i < 8; i++) await a.st.workspaces.remove('m' + i);
});

it('what the next start could not clear is said; what it could not write is tried again at the one after', async () => {
  await start();
  const parsed = await fourChats(s);
  await until(parsed, s.disk.files, 'deleteFile');
  let a = await restart();
  vi.spyOn(a.st.workspaces, 'putChanged').mockRejectedValue(new Error('full'));
  expect(await a.sb.finishReplace()).toMatchObject({ settled: true, open: true, tries: 1, left: ['c1', 'old'], stuck: [] });
  s.write(s.work('c1', 'src/a.js'), 'two');
  fs.utimesSync(s.work('c1', 'src/a.js'), 1e9, 1e9);
  a = await restart();
  vi.spyOn(s.disk.files, 'deleteFile').mockRejectedValue(new Error('EPERM'));
  expect(await a.sb.finishReplace()).toMatchObject({ settled: true, open: false, left: [], stuck: ['c1'] });
});

it('a workspace opened while its folder is being finished waits for it', async () => {
  await start();
  const parsed = await fourChats(s);
  await until(parsed, s.disk.files, 'deleteFile');
  const a = await restart();
  // its first listing is slow: what a sync wrote into the folder meanwhile looked old, went, and the next sync took it for deleted
  const { modes } = s.disk.mode;
  let first = true;
  const opened = new Promise((res) => {
    s.disk.mode.modes = async (x) => {
      if (first) (first = false), res(a.sync('c1')), await new Promise((r) => setTimeout(r, 700));
      return modes(x);
    };
  });
  await a.sb.finishReplace();
  for (const r of [await opened, await a.sync('c1')]) expect([r.conflicts, r.down, r.deleted]).toEqual([[], 0, []]);
  expect(await a.text('c1', 'src/a.js')).toBe('one');
  expect(s.files('shell/work/c1')).toEqual(['.gitignore', 'model.bin', 'node_modules/x/index.js', 'src/a.js']);
});

describe('what could not be put back', () => {
  const MB = 1024 * 1024;
  /** a's only big file is in the database, not in Linux; the restore fails at chat b, and there is no space to put a back. */
  async function full() {
    await start();
    for (const id of ['a', 'b']) {
      await s.chat(id);
      await workspaces.put({ id, files: { 'big.bin': { data: new Uint8Array(33 * MB).fill(7), mtime: 1 }, 'both.txt': { data: enc('mine'), mtime: 1 } } });
    }
    const data = { settings: {}, conversations: await conversations.all() };
    const ws = async () => ({ 'both.txt': { data: enc('theirs'), mtime: 2 } });
    const put = conversations.put;
    const { put: putWs, putChanged } = workspaces;
    let isFull = false;
    const fits = (w) => !isFull || !Object.values(w.files || {}).some((f) => f.data.byteLength > MB);
    vi.spyOn(conversations, 'put').mockImplementation((c) => (c.id === 'b' ? ((isFull = true), Promise.reject(new Error('full'))) : put(c)));
    vi.spyOn(workspaces, 'putChanged').mockImplementation((w, o) => (fits(w) ? putChanged(w, o) : Promise.reject(new Error('full'))));
    vi.spyOn(workspaces, 'put').mockImplementation((w) => (fits(w) ? putWs(w) : Promise.reject(new Error('full'))));
    const run = () => backup.applyBackup({ data, ws }, 'replace', {});
    await expect(run()).rejects.toMatchObject({ message: 'full', notBack: 2, again: true });
    return run;
  }
  it('keeps its copy, and the next start puts it back beside the backup’s', async () => {
    await full();
    const a = await restart();
    expect(await a.sb.finishReplace()).toMatchObject({ cut: true, open: false, kept: [], beside: 2 });
    for (const id of ['a', 'b']) {
      const { files } = await a.st.workspaces.get(id);
      expect(files['big.bin'].data.byteLength).toBe(33 * MB);
      expect([await a.text(id, 'both.txt'), await a.text(id, 'both.conflict-other.txt')]).toEqual(['theirs', 'mine']);
      expect(await a.st.workspaces.get(`\0undo:${id}\0ck`)).toBeUndefined();
    }
  });
  it('still no space: the copy stays, and another Replace does not write over it', async () => {
    const run = await full();
    await expect(run()).rejects.toMatchObject({ message: expect.stringMatching(/^an earlier restore that failed could not be put back yet/), kept: ['a', 'b'] });
    expect((await workspaces.get('\0undo:a\0ck')).files['big.bin'].data.byteLength).toBe(33 * MB);
    vi.restoreAllMocks();
    expect(await sandbox.finishReplace()).toMatchObject({ kept: [] });
    expect((await workspaces.get('a')).files['big.bin'].data.byteLength).toBe(33 * MB);
  });

  const undo = (id) => `\0undo:${id}\0ck`;
  it('a chat deleted since, before the next start, a Merge or a Replace, does not come back', async () => {
    await full();
    let a = await restart();
    await a.st.conversations.remove('a');
    await a.sb.deleteWorkspace('a');
    expect(await a.st.workspaces.get(undo('a'))).toBeUndefined(); // its space is free at once
    a = await restart();
    expect(await a.sb.finishReplace()).toMatchObject({ open: false, beside: 1 });
    expect(await a.st.workspaces.ids()).toEqual(['b']);
  });
  it('nor when its copy could not be deleted with it', async () => {
    await full();
    let a = await restart();
    const { remove } = a.st.workspaces;
    vi.spyOn(a.st.workspaces, 'remove').mockImplementation((id) => (id === undo('a') ? Promise.reject(new Error('busy')) : remove(id)));
    await a.sb.deleteWorkspace('a');
    a = await restart();
    await a.sb.finishReplace();
    expect(await a.st.workspaces.ids()).toEqual(['b']);
    expect(await a.st.workspaces.get(undo('a'))).toBeUndefined();
  });

  it('closed after it was put back, before the copy was deleted: no second equal file beside', async () => {
    await full();
    for (let i = 0; i < 2; i++) {
      const a = await restart();
      await new Promise((res) => {
        vi.spyOn(a.st.workspaces, 'remove').mockImplementation(() => (res(), new Promise(() => {})));
        a.sb.finishReplace();
      });
    }
    const a = await restart();
    await a.sb.finishReplace();
    for (const id of ['a', 'b']) expect(Object.keys((await a.st.workspaces.get(id)).files).sort()).toEqual(['big.bin', 'both.conflict-other.txt', 'both.txt']);
  });

  it('a copy that can never be read: tried at 3 starts, then only when Replace is asked for, and the user can throw it away', async () => {
    const run = await full();
    const bad = (ws) => {
      const { get } = ws;
      return vi.spyOn(ws, 'get').mockImplementation((id) => (id === undo('a') ? Promise.reject(new Error('Failed to read large IndexedDB value')) : get(id)));
    };
    for (const tries of [1, 2, 3]) {
      const a = await restart();
      bad(a.st.workspaces);
      expect(await a.sb.finishReplace()).toMatchObject({ open: true, tries, kept: ['a'], beside: tries === 1 ? 1 : 0 });
    }
    // nobody saw what the third start said: one more
    let a = await restart();
    bad(a.st.workspaces);
    expect(await a.sb.finishReplace()).toMatchObject({ tries: 4, kept: ['a'] });
    await a.sb.quietReplace(); // "Delete them for good?" – Cancel
    a = await restart();
    const spy = bad(a.st.workspaces);
    expect(await a.sb.finishReplace()).toBe(null);
    expect(spy).toHaveBeenCalledTimes(1); // the mark
    vi.restoreAllMocks();
    bad(workspaces);
    await expect(run()).rejects.toMatchObject({ kept: ['a'] });
    await sandbox.dropReplace(); // "Delete them for good?" – OK
    await run();
    vi.restoreAllMocks();
    expect(await workspaces.get(undo('a'))).toBeUndefined();
    expect(Object.keys((await workspaces.get('a')).files)).toEqual(['both.txt']);
  });
});

it('one workspace that cannot be read: the next starts look at that one only, and one that can finishes it', async () => {
  await start();
  const parsed = await fourChats(s);
  await until(parsed, s.disk.files, 'deleteFile');
  for (const [tries, read] of [[1, ['c1', 'c2', 'c3', 'old']], [2, ['c1']], [3, ['c1']]]) {
    const a = await restart();
    const { get } = a.st.workspaces;
    const spy = vi.spyOn(a.st.workspaces, 'get').mockImplementation((id) => (id === 'c1' ? Promise.reject(new Error('unreadable')) : get(id)));
    expect(await a.sb.finishReplace()).toMatchObject({ settled: true, open: true, tries, left: ['c1'] });
    expect(spy.mock.calls.map(([id]) => id).filter((id) => !id.startsWith('\0'))).toEqual(read);
  }
  expect(await (await restart()).sb.finishReplace()).toMatchObject({ open: false, left: [] });
});

describe('settings on a nearly full phone', () => {
  /** kv.put of the settings fails while no() is true. → give it back */
  async function noSpace(no) {
    const db = await new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => res(q.result); });
    const kv = () => db.transaction(['kv'], 'readwrite').objectStore('kv');
    const P = Object.getPrototypeOf(kv());
    const { put } = P;
    P.put = function (v, k) {
      if (k === 'settings' && no()) throw new Error('quota full');
      return put.call(this, v, k);
    };
    return { back: () => (P.put = put), theme: () => new Promise((res) => { const q = kv().get('settings'); q.onsuccess = () => res(q.result?.theme); }) };
  }
  async function phone() {
    await start();
    const parsed = await fourChats(s);
    parsed.data.settings = { theme: 'backup', personas: [] };
    const a = await restart(); // store.js of its own: after a restore it saves no other settings
    const bk = await import('../../src/backup.js');
    const mine = { theme: 'phone', personas: [] };
    await a.st.saveSettings(mine);
    const errs = [];
    a.st.setSaveErrorHandler((e) => errs.push(e.message));
    return { a, mine, errs, go: (mode) => bk.applyBackup(parsed, mode, mine, a.st.saveRestoredSettings) };
  }
  it('are saved once the Linux folders gave their space back', async () => {
    const { a, mine, errs, go } = await phone();
    const kv = await noSpace(() => fs.existsSync(s.work('c1', 'src/later.js')));
    try {
      await go('replace');
      expect(await kv.theme()).toBe('backup');
      expect(errs).toEqual([]);
      await a.st.saveSettings(mine); // the app starts again after this: nothing old is saved over them
      expect(await kv.theme()).toBe('backup');
    } finally {
      kv.back();
    }
  });
  it('written at the first try, not at the second: they stay the backup’s', async () => {
    const { a, mine } = await phone();
    let n = 0;
    const kv = await noSpace(() => ++n > 1);
    try {
      for (let i = 0; i < 2; i++) await a.st.saveRestoredSettings({ theme: 'backup', personas: [] });
      kv.back();
      await a.st.saveSettings(mine);
      expect(await kv.theme()).toBe('backup');
    } finally {
      kv.back();
    }
  });
  for (const mode of ['replace', 'merge'])
    it(`${mode}: no space for them at all is an error, and the app can go on saving its own`, async () => {
      const { a, mine, go } = await phone();
      let full = true;
      const kv = await noSpace(() => full);
      try {
        await expect(go(mode)).rejects.toThrow('quota full');
        expect(s.files('shell/work').some((f) => f.endsWith('later.js'))).toBe(mode === 'merge');
        expect(await kv.theme()).toBe('phone');
        full = false;
        await a.st.saveSettings({ ...mine, theme: 'mine again' });
        expect(await kv.theme()).toBe('mine again');
      } finally {
        kv.back();
      }
    });
});

it('a program that keeps making files does not keep Replace from ending', async () => {
  await start();
  await s.chat('c1');
  const parsed = await s.parsed();
  s.write(s.work('c1', 'old.txt'), 'x');
  let n = 0;
  const { modes } = s.disk.mode;
  s.disk.mode.modes = async (a) => {
    const r = await modes(a); // each listing is followed by a new file
    if (fs.existsSync(s.work('c1'))) s.write(s.work('c1', `log-${++n}.txt`), 'x');
    if (n > 200) throw new Error('it never ends');
    return r;
  };
  expect((await replace(parsed)).stats.linuxLeft).toBeUndefined();
  expect(n).toBeLessThan(10);
  expect(fs.existsSync(s.work('c1', 'old.txt'))).toBe(false);
});

for (const id of ['..', '.'])
  it(`a made-up backup with a chat called “${id}” clears no other chat’s folder`, async () => {
    await start();
    await s.chat('mine');
    s.write(s.work('mine', 'a.txt'), 'my work');
    await s.sync('mine');
    await s.saved('mine');
    const parsed = await s.parsed();
    parsed.data.conversations.push({ id, title: 'x', updatedAt: 1, messages: [] });
    s.big(s.work('mine', 'big.bin'));
    s.write(s.work('mine', '.git/HEAD'), 'x');
    s.write(path.join(s.root, 'shell/other.txt'), 'x');
    s.write(path.join(s.root, 'shell/work/other/b.txt'), 'x');
    await replace(parsed);
    await sandbox.deleteWorkspace(id);
    expect(s.files('shell')).toEqual(['other.txt', 'work/mine/big.bin', 'work/other/b.txt']);
    expect(fs.existsSync(s.work('mine', '.git/HEAD'))).toBe(true);
  });
