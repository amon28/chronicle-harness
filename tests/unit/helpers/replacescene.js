// Chats with real git projects in their Linux folders, backed up, worked on after the backup, then restored on the same
// phone. Used by tests/unit/replace-keeps-git.test.js and research/bench/replace-keeps-git (old app against new).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { diskFs } from './diskfs.js';

export const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }).trim();
/** How many commits a repository has that git can still read; 0 when there is none. */
export function commits(cwd) {
  try {
    if (!fs.existsSync(path.join(cwd, '.git'))) return 0;
    git(cwd, 'fsck', '--no-dangling');
    return Number(git(cwd, 'rev-list', '--all', '--count'));
  } catch {
    return 0;
  }
}
export const MB33 = 33 * 1024 * 1024;

/** app: { store, sandbox, bridge, backup } – the modules of the app to try. */
export async function scene(app, opts) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'replace-'));
  const disk = diskFs(root, opts);
  disk.install();
  const { store, sandbox, bridge, backup } = app;
  for (const id of await store.workspaces.ids()) await sandbox.deleteWorkspace(id);
  await store.conversations.clear();
  const work = (id, ...p) => path.join(root, 'shell/work', id, ...p);
  const phone = (id, ...p) => path.join(root, 'shell/phone', id, ...p);
  const write = (p, s) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, s));
  const big = (p) => (fs.writeFileSync(p, ''), fs.truncateSync(p, MB33));
  const commit = (dir, file, text) => (write(path.join(dir, file), text), git(dir, 'add', '-A', '.'), git(dir, 'commit', '-qm', text));
  const sync = async (id) => bridge.syncWork(await sandbox.getWorkspaceById(id), id);
  const saved = (id) => sandbox.workspaceSaved(id);
  const chat = (id, more = {}) => store.conversations.put({ id, title: 'chat ' + id, updatedAt: 1, messages: [{ role: 'user', content: 'before the backup' }], ...more });
  /** Every file under shell/ that is not inside a .git: 'work/c1/src/a.js', … */
  const files = (dir = 'shell') => {
    const out = [];
    const walk = (d, at) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.name !== '.git') e.isDirectory() ? walk(path.join(d, e.name), at + e.name + '/') : out.push(at + e.name);
    };
    walk(path.join(root, dir), '');
    return out.sort();
  };
  return { root, disk, work, phone, write, big, commit, sync, saved, chat, files, git, drop: () => fs.rmSync(root, { recursive: true, force: true }), read: (p) => fs.readFileSync(p, 'utf8'), parsed: async (settings = { personas: [] }) => backup.readBackup((await backup.buildBackup(settings)).zip) };
}

/**
 * c1: a project with files, a big file, an install; c2: only git, nothing the app holds; c3 works in the workspace of a
 * chat that is gone (old); c4 is made after the backup. After the backup each gets one more commit. → the read backup
 */
export async function fourChats(s) {
  const repo = async (id) => {
    fs.mkdirSync(s.work(id), { recursive: true });
    git(s.work(id), 'init', '-q');
  };
  for (const id of ['c1', 'c2', 'old']) await repo(id);
  s.write(s.work('c1', '.gitignore'), 'node_modules\n*.bin\n');
  s.commit(s.work('c1'), 'src/a.js', 'one');
  git(s.work('c2'), 'commit', '--allow-empty', '-qm', 'one');
  s.commit(s.work('old'), 'shared.txt', 'one');
  s.big(s.work('c1', 'model.bin'));
  s.write(s.work('c1', 'node_modules/x/index.js'), 'x');
  await s.chat('c1');
  await s.chat('c2');
  await s.chat('c3', { workspace: 'old' });
  for (const id of ['c1', 'c2', 'old']) await s.sync(id);
  for (const id of ['c1', 'c2', 'old']) await s.saved(id);
  const parsed = await s.parsed();
  // the phone goes on
  s.commit(s.work('c1'), 'src/a.js', 'two');
  s.commit(s.work('c1'), 'src/later.js', 'three');
  git(s.work('c2'), 'commit', '--allow-empty', '-qm', 'two');
  s.commit(s.work('old'), 'shared.txt', 'two');
  await repo('c4');
  s.commit(s.work('c4'), 'new.txt', 'one');
  await s.chat('c4');
  await s.chat('c1', { updatedAt: 9, messages: [{ role: 'user', content: 'after the backup' }] });
  for (const id of ['c1', 'c2', 'old', 'c4']) await s.sync(id);
  for (const id of ['c1', 'c2', 'old', 'c4']) await s.saved(id);
  return parsed;
}

/**
 * Replace with n chats of one 10 MB file each; the phone's hold ones, the backup's `theirs` (1: nothing differs).
 * → { held: the MB in memory just before each chat is written, aside: the MB put aside in the database }
 */
export async function heldInReplace({ store, backup }, { n = 8, theirs = 1 }) {
  v8.setFlagsFromString('--expose_gc');
  const gc = vm.runInNewContext('gc');
  const MB = 1024 * 1024;
  const { conversations, workspaces } = store;
  for (let i = 0; i < n; i++) {
    await conversations.put({ id: 'm' + i, title: 'm', updatedAt: 1, messages: [] });
    await workspaces.put({ id: 'm' + i, files: { 'data.bin': { data: new Uint8Array(10 * MB).fill(1), mtime: 1 } } });
  }
  const data = { settings: {}, conversations: await conversations.all() };
  const ws = async () => ({ 'data.bin': { data: new Uint8Array(10 * MB).fill(theirs), mtime: theirs } }); // read one chat at a time
  const now = async () => {
    for (let i = 0; i < 4; i++) (await new Promise((r) => setTimeout(r, 5)), gc());
    return process.memoryUsage().arrayBuffers / MB;
  };
  const { put } = workspaces;
  const putChat = conversations.put;
  // the stand-in for the database is in memory too: what is put aside there is not counted (a spy would keep every file)
  let aside = 0;
  workspaces.put = (w) => ((aside += w.id.startsWith('\0undo:') ? Object.values(w.files).reduce((t, f) => t + f.data.byteLength / MB, 0) : 0), put(w));
  const held = [];
  const base = await now();
  conversations.put = async (c) => (held.push(Math.round((await now()) - base - aside)), putChat(c));
  try {
    await backup.applyBackup({ data, ws }, 'replace', {});
  } finally {
    Object.assign(workspaces, { put });
    Object.assign(conversations, { put: putChat });
  }
  return { held, aside };
}
