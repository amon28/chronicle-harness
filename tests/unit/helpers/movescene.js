// Two phones for "Export everything": each with its app folder and its Linux temporary folder, on this computer's disk. The
// app's shell runs the real commands – in this computer's sh, or, with PROOT=<a proot with --link2symlink>, in proot as on
// the phone. Used by tests/unit/movechats-sync.test.js and research/bench/move-the-git-too.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MB33, git, scene } from './replacescene.js';

const MOVE = '/var/tmp/chronicle-move';
const { PROOT } = process.env;
/** Run a command as the app's shell on this phone would. */
export function linux(root, cmd, mounts = '') {
  const tmp = path.join(root, 'linux-tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const work = path.join(root, 'shell/work');
  const env = { PATH: '/usr/bin:/bin', HOME: '/root', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', PROOT_NO_SECCOMP: '1' };
  if (!PROOT) return execFileSync('/bin/sh', ['-c', cmd.replaceAll(MOVE, tmp).replaceAll("'/mnt'", `'${work}'`)], { encoding: 'utf8', env });
  const binds = ['-b', `${tmp}:${MOVE}`, ...mounts.split(';').filter(Boolean).flatMap((m) => ['-b', m])];
  return execFileSync(PROOT, ['--link2symlink', '-0', '-r', '/', ...binds, '-w', '/root', '/bin/sh', '-c', cmd], { encoding: 'utf8', env });
}
/** git as the chat's own shell runs it: under proot each object is a hard link first, a hidden .l2s. file. */
const chatGit = (s, id, script) => linux(s.root, PROOT ? `cd /workspace && ${script}` : `cd '${s.work(id)}' && ${script}`, `${s.work(id)}:/workspace`);
const ME = 'git config user.name t; git config user.email t@t; git config commit.gpgsign false;';

/** One of the phones is the one the app runs on now. */
export function shellOf(s) {
  s.disk.install();
  globalThis.__ocmShell = { exec: async ({ cmd, mounts }) => ({ output: linux(s.root, cmd, mounts), exit: 0 }), kill: async () => {} };
}
/** What a chat's project is like: what git says of it, and what is there beside it. */
export function lookAt(dir) {
  const has = (p) => fs.existsSync(path.join(dir, p));
  if (!has('.git')) return { commits: 0, branches: 0, stashes: 0, staged: 0, hook: false, big: has('model.bin') ? fs.statSync(path.join(dir, 'model.bin')).size : 0 };
  git(dir, 'fsck', '--no-dangling');
  const lines = (...a) => git(dir, ...a).split('\n').filter(Boolean).length;
  return { commits: lines('log', '--branches', '--format=%H'), branches: lines('branch', '--format=%(refname)'), stashes: lines('stash', 'list'), staged: lines('diff', '--cached', '--name-only'), hook: has('.git/hooks/pre-commit'), big: has('model.bin') ? fs.statSync(path.join(dir, 'model.bin')).size : 0 };
}

/**
 * A chat with a project (3 commits, 2 branches, 2 stashes, a staged file, a hook, a 33 MB file, an install) goes to
 * a new phone: exported, restored with Replace, and – with `chats` – the chats' Linux folders too. → what is where, with sizes
 */
export async function moveChat(app, movechats, { chats = true, settle = true } = {}) {
  const a = await scene(app);
  shellOf(a);
  let b;
  try {
    await a.chat('c1');
    fs.mkdirSync(a.work('c1'), { recursive: true });
    const install = Buffer.alloc(200000, 'x');
    chatGit(a, 'c1', `git init -q -b main . && ${ME} printf 'node_modules\\n*.bin\\n' > .gitignore; echo one > a.txt; git add . ; git commit -qm one; echo two > a.txt; git commit -qam two; git checkout -q -b other; echo x > o.txt; git add o.txt; git commit -qm three; git checkout -q main; echo s1 > a.txt; git stash -q; echo s2 > a.txt; git stash -q; echo staged > staged.txt; git add staged.txt; printf '#!/bin/sh\\nexit 0\\n' > .git/hooks/pre-commit; chmod +x .git/hooks/pre-commit`);
    a.write(a.work('c1', 'node_modules/x/index.js'), install);
    a.big(a.work('c1', 'model.bin'));
    await a.sync('c1');
    await a.saved('c1');
    const before = lookAt(a.work('c1'));
    const zip = await a.parsed();
    const out = { before, tar: 0, conflicts: [], notes: [] };
    let file = null;
    if (chats) {
      const s = await movechats.chatsJob('pack', ['c1'], { wait: 50 });
      if (s.code) throw new Error(s.log);
      out.tar = s.size;
      file = path.join(a.root, 'linux-tmp/chats/chats.tar.gz');
    }
    b = await scene(app); // a new phone: nothing there
    if (file) (fs.mkdirSync(path.join(b.root, 'linux-tmp')), fs.renameSync(file, path.join(b.root, 'linux-tmp/import.tar.gz')));
    shellOf(b);
    await app.backup.applyBackup(zip, 'replace', {});
    if (file) {
      if (settle) await movechats.chatsIntoLinux(['c1']);
      out.put = await movechats.chatsJob('put', ['c1'], { file: `${MOVE}/import.tar.gz`, wait: 50 });
      await movechats.cleanChats();
    }
    for (let i = 0; i < 2; i++) {
      const r = await b.sync('c1');
      out.conflicts.push(...r.conflicts);
      out.notes.push(r.note);
    }
    out.after = lookAt(b.work('c1'));
    out.files = b.files('shell/work/c1').filter((f) => !f.startsWith('.l2s.')); // as the chat sees them
    out.inApp = Object.keys((await app.sandbox.getWorkspaceById('c1')).files).sort();
    out.a = b.read(b.work('c1', 'a.txt'));
    out.leftOver = [...fs.readdirSync(a.root), ...fs.readdirSync(b.root)].includes('import.tar.gz') || fs.existsSync(path.join(b.root, 'linux-tmp/import.tar.gz'));
    return out;
  } finally {
    a.drop();
    b?.drop();
    delete globalThis.__ocmShell;
  }
}
export { MB33 };
