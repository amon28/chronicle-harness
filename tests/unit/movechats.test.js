// The chats' Linux folders in "Export everything": packed and brought back with the real commands – this computer's sh, Perl,
// tar and git in place of the phone's Linux.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { git, commits } from './helpers/replacescene.js';
import { diskFs } from './helpers/diskfs.js';
import { linux } from './helpers/movescene.js';
import { CHATS_TAR, beginChats, chatsCutOff, chatsJob, chatsStatusCmd, cleanChats, folderOf, importQuestion, importSaid, isChatsFile, packQuestion, parseChatsStatus } from '../../src/movechats.js';

vi.setConfig({ testTimeout: 60000 });
let root;
let phones; // two phones: each its own app folder and Linux
let on; // the one the app runs on
const MOVE = '/var/tmp/chronicle-move';
const tmp = () => path.join(root, on, 'linux-tmp');
const real = (guest) => guest.replace(MOVE, tmp());
const work = (...p) => path.join(root, on, 'shell/work', ...p);
const put = (p, s) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, s));
const read = (p) => fs.readFileSync(p, 'utf8');
const use = (name) => {
  on = name;
  fs.mkdirSync(work(), { recursive: true });
  fs.mkdirSync(tmp(), { recursive: true });
  phones[name] ||= diskFs(path.join(root, name));
  phones[name].install();
};
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'movechats-'));
  phones = {};
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  use('old');
  globalThis.__ocmShell = {
    exec: async ({ cmd, mounts }) => {
      expect(mounts).toBe(`${work().replace(/\/$/, '')}:/mnt`);
      return { output: linux(path.join(root, on), cmd, mounts), exit: 0 };
    },
    kill: async () => {},
  };
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  for (const k of ['__ocmShell', '__ocmFiles', '__ocmMode', '__ocmModelStore']) delete globalThis[k];
});
const job = (mode, here, o = {}) => chatsJob(mode, here, { wait: 40, ...o });
const names = (dir) => execFileSync('find', ['.', '-mindepth', '1', '-not', '-path', '*/.git/*'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').sort();
const FILE = `${MOVE}/import.tar.gz`;
/** Pack these chats on the old phone, and go to the new one with the file picked. */
async function move(here) {
  const s = await job('pack', here);
  expect(s.code).toBe(0);
  const file = path.join(root, 'file.tar.gz');
  fs.copyFileSync(real(CHATS_TAR), file);
  await cleanChats();
  use('new');
  fs.copyFileSync(file, real(FILE));
  return s;
}
/** A made-up file: entries written with Python's tarfile, which writes any name. */
function madeUp(entries) {
  use('new');
  const py = `import tarfile,io,json,sys
t=tarfile.open(sys.argv[1],'w:gz')
for n,kind,x in json.loads(sys.argv[2]):
  i=tarfile.TarInfo(n); i.mode=0o755
  i.type={'f':tarfile.REGTYPE,'d':tarfile.DIRTYPE,'l':tarfile.SYMTYPE,'h':tarfile.LNKTYPE,'p':tarfile.FIFOTYPE}[kind]
  if kind in 'lh': i.linkname=x
  b=x.encode() if kind=='f' else b''
  i.size=len(b); t.addfile(i,io.BytesIO(b))
t.close()`;
  execFileSync('python3', ['-I', '-c', py, real(FILE), JSON.stringify(entries)]);
}
const T = 'chronicle-linux-chats/';
/** Everything under a folder with its bytes: to see that nothing changed. */
const all = (dir) => execFileSync('sh', ['-c', 'find . -printf "%y %p %l\\n" | sort; find . -type f -exec sha1sum {} + | sort'], { cwd: dir, encoding: 'utf8' });

describe('packing and bringing back', () => {
  it('a git project arrives as it was: commits, a staged file, two stashes, hooks, branches with any name, a submodule', async () => {
    const c1 = work('c1');
    fs.mkdirSync(c1, { recursive: true });
    git(c1, 'init', '-q');
    put(path.join(c1, 'a.txt'), 'one');
    git(c1, 'add', '.');
    git(c1, 'commit', '-qm', 'one');
    for (const b of ['target', 'node_modules', 'venv/x']) git(c1, 'branch', b); // names of folders that are left out elsewhere
    for (const t of ['two', 'three']) (put(path.join(c1, 'a.txt'), t), git(c1, 'stash', '-q'));
    put(path.join(c1, 'staged.txt'), 'staged');
    git(c1, 'add', 'staged.txt');
    put(path.join(c1, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 0\n');
    fs.mkdirSync(work('lib'));
    git(work('lib'), 'init', '-q');
    git(work('lib'), 'commit', '-q', '--allow-empty', '-m', 'lib');
    git(c1, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', work('lib'), 'sub');
    fs.mkdirSync(work('empty'));
    git(work('empty'), 'init', '-q'); // no commit yet: a bundle of it fails
    const say = (d) => [git(d, 'log', '--all', '--format=%H %D'), git(d, 'status', '--short'), git(d, 'stash', 'list'), git(d, 'branch', '-a'), git(d, 'submodule', 'status')].join('\n--\n');
    const was = say(c1);
    const s = await move(['c1', 'empty', 'gone']);
    expect(s.chats.map((c) => [c.folder, c.gits])).toEqual([['c1', 1], ['empty', 1]]);
    expect(s.others).toBe(1); // lib: no chat's
    const l = await job('list', [], { file: FILE });
    expect(l).toMatchObject({ code: 0, here: [], bad: '' });
    expect(l.chats.map((c) => [c.folder, c.gits])).toEqual([['c1', 1], ['empty', 1]]);
    const r = await job('put', ['c1', 'empty'], { file: FILE });
    expect(r).toMatchObject({ code: 0, brought: ['c1', 'empty'], kept: [], diffs: 0, linked: 0 });
    expect(say(work('c1'))).toBe(was);
    expect(read(work('c1/.git/hooks/pre-commit'))).toBe('#!/bin/sh\nexit 0\n');
    expect(git(work('empty'), 'status', '--short')).toBe('');
    expect(fs.existsSync(real(FILE))).toBe(false); // its space is free again before the moving begins
    await cleanChats();
    expect(fs.existsSync(tmp())).toBe(false);
  });

  it('files over 32 MB and odd names come; node_modules, virtual environments, caches and builds do not, nor a sign-in, nor a lock of git', async () => {
    put(work("c1/it's a\nname.txt"), 'odd');
    put(work('c1/-T'), 'dash');
    put(work('c1/big.bin'), '');
    fs.truncateSync(work('c1/big.bin'), 33 * 1024 * 1024);
    fs.symlinkSync('big.bin', work('c1/link'));
    fs.symlinkSync('/workspace/big.bin', work('c1/abs')); // as the chat sees it
    fs.linkSync(work('c1/-T'), work('c1/hard'));
    put(work('c1/.l2s.x0001'), 'x');
    put(work('c1/node_modules/x/index.js'), 'x');
    put(work('c1/sub/__pycache__/x.pyc'), 'x');
    put(work('c1/venv/pyvenv.cfg'), 'x');
    put(work('c1/env/pyvenv.cfg'), 'x');
    put(work('c1/rust/Cargo.toml'), 'x');
    put(work('c1/rust/target/debug/x'), 'x');
    put(work('c1/target/mine.txt'), 'a folder of one\'s own');
    put(work('c1/.claude/.credentials.json'), 'x');
    git(work('c1'), 'init', '-q');
    put(work('c1/.git/index.lock'), '');
    execFileSync('mkfifo', [work('c1/pipe')]);
    const s = await move(['c1']);
    expect(s.size).toBeLessThan(1024 * 1024);
    expect((await job('put', ['c1'], { file: FILE })).code).toBe(0);
    expect(names(work('c1'))).toEqual(['./-T', './.claude', './.git', './abs', './big.bin', './hard', "./it's a", './link', './rust', './rust/Cargo.toml', './sub', './target', './target/mine.txt', 'name.txt'].sort());
    expect(fs.statSync(work('c1/big.bin')).size).toBe(33 * 1024 * 1024);
    expect(read(work('c1/hard'))).toBe('dash');
    expect(fs.statSync(work('c1/hard')).nlink).toBe(1); // under proot a hard link is a link to a path that would not be there
    expect(fs.existsSync(work('c1/.git/index.lock'))).toBe(false);
    expect(fs.readlinkSync(work('c1/abs'))).toBe('/workspace/big.bin');
  });

  it('a commit made while it packs: the project in the file is whole, before or after that commit', async () => {
    const dir = work('c1/proj');
    put(path.join(dir, 'a.txt'), 'one');
    git(dir, 'init', '-q');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'one');
    git(work('c1'), 'init', '-q', '--bare', 'x.git');
    // the moment when everything was looked at and tar has read nothing yet: a tar of our own that commits first
    const bin = path.join(root, 'bin');
    put(path.join(bin, 'tar'), `#!/bin/sh\ncase "$1" in -czf) export HOME=/nowhere; echo two > '${dir}/b.txt'; G="git -c user.name=t -c user.email=t@t -C ${dir}"; $G add . ; $G checkout -q -b later; $G commit -qm two; $G push -q ../x.git HEAD:refs/heads/main;; esac\nexec /usr/bin/tar "$@"\n`);
    fs.chmodSync(path.join(bin, 'tar'), 0o755);
    const exec = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = (o) => exec({ ...o, cmd: `PATH=${bin}:$PATH; ${o.cmd}` });
    await move(['c1']);
    globalThis.__ocmShell.exec = exec;
    expect((await job('put', ['c1'], { file: FILE })).code).toBe(0);
    for (const p of ['c1/proj', 'c1/x.git']) {
      expect(git(work(p), 'fsck', '--no-dangling')).toBe('');
      expect(git(work(p), 'log', '--format=%s', p === 'c1/proj' ? 'HEAD' : 'main')).toBe('two\none');
    }
    // (b.txt was not there yet when the files were looked at)
    expect(git(work('c1/proj'), 'status', '--short')).toBe('D b.txt');
  });

  it('a git project made with a tool that makes folders to be left out is not left out', async () => {
    for (const [dir, file] of [['venv-in-it', 'pyvenv.cfg'], ['tagged', 'CACHEDIR.TAG'], ['.cache', 'x'], ['rust/target', 'x']]) {
      put(work('c1', dir, file), 'x');
      git(work('c1', dir), 'init', '-q');
      git(work('c1', dir), 'commit', '-q', '--allow-empty', '-m', 'one');
    }
    put(work('c1/rust/Cargo.toml'), 'x');
    put(work('c1/env/pyvenv.cfg'), 'x');
    expect((await job('look', ['c1'])).chats).toMatchObject([{ folder: 'c1', gits: 4 }]);
    await move(['c1']);
    await job('put', ['c1'], { file: FILE });
    for (const dir of ['venv-in-it', 'tagged', '.cache', 'rust/target']) expect(commits(work('c1', dir))).toBe(1);
    expect(fs.existsSync(work('c1/env'))).toBe(false);
  });

  it('the file itself: told from a Linux home file, and a cut-short one is refused', async () => {
    put(work('c1/a'), 'x'.repeat(5000));
    git(work('c1'), 'init', '-q');
    await move(['c1']);
    expect(await isChatsFile(FILE)).toBe(true);
    const bytes = fs.readFileSync(real(FILE));
    fs.writeFileSync(real(FILE), bytes.subarray(0, bytes.length - 400));
    expect(await job('list', [], { file: FILE })).toMatchObject({ code: 3, bad: 'it is damaged or not whole' });
    execFileSync('tar', ['-czf', real(FILE), '-C', work(), '.']);
    expect(await isChatsFile(FILE)).toBe(false);
  });
});

describe('what a chat has already', () => {
  it('is never written over: a file of the same name, a git project with other commits', async () => {
    for (const p of ['old', 'new']) {
      use(p);
      put(work('c1/same.txt'), 'same');
      put(work('c1/note.txt'), p);
      put(work('c1/dir/both.txt'), p);
      put(work('c1', `only-${p}.txt`), p);
      put(work('c1/dir', `only-${p}.txt`), p);
      git(work('c1'), 'init', '-q', 'proj');
      put(work('c1/proj/x.txt'), p);
      git(work('c1/proj'), 'add', '.');
      git(work('c1/proj'), 'commit', '-qm', p);
      if (p === 'old') put(work('c1/proj/late.txt'), p);
      git(work('c1'), 'init', '-q', '--bare', 'x.git');
      put(work('c1/x.git/description'), p);
    }
    use('old');
    fs.utimesSync(work('c1/note.txt'), 1, 1);
    fs.utimesSync(work('c1/dir/both.txt'), 3e9, 3e9);
    git(work('c1'), 'init', '-q', 'fresh');
    git(work('c1/fresh'), 'commit', '-q', '--allow-empty', '-m', 'fresh');
    await move(['c1']);
    const l = await job('list', [], { file: FILE });
    expect(l.here).toEqual([{ folder: 'c1', path: 'proj/', more: '' }]);
    const r = await job('put', ['c1'], { file: FILE });
    expect(r).toMatchObject({ code: 0, diffs: 2, brought: ['c1'] });
    expect(r.kept.map((k) => k.path).sort()).toEqual(['proj/', 'x.git/']);
    expect(['note.txt', 'dir/both.txt', 'proj/x.txt', 'x.git/description'].map((f) => read(work('c1', f)))).toEqual(['new', 'new', 'new', 'new']);
    expect(['only-old.txt', 'only-new.txt', 'dir/only-old.txt', 'dir/only-new.txt'].map((f) => read(work('c1', f)))).toEqual(['old', 'new', 'old', 'new']);
    expect(fs.existsSync(work('c1/proj/late.txt'))).toBe(false); // the project here is left alone as a whole
    expect(git(work('c1/proj'), 'log', '--format=%s')).toBe('new');
    expect(git(work('c1/fresh'), 'log', '--format=%s')).toBe('fresh');
    const said = importSaid(r, () => 'My chat');
    expect(said).toContain('2 git projects were already here and stay as they are: “My chat” (proj), “My chat” (x.git).');
    expect(said).toMatch(/2 files here differ from the imported ones and stay\. The imported ones are in the folder “imported-files” of the chat – look which you want: “My chat” \(dir\/both\.txt\), “My chat” \(note\.txt\)\./);
    expect(['note.txt', 'dir/both.txt'].map((f) => read(work('c1/imported-files', f)))).toEqual(['old', 'old']);
  });

  it('the file\'s version of what differs goes beside, once; never through a link, nor over what is there', async () => {
    put(work('c1/a/x.txt'), 'from the file');
    put(work('c1/thing/in it'), 'a folder in the file');
    await move(['c1']);
    const file = path.join(root, 'file.tar.gz');
    const away = path.join(root, 'phone-download');
    fs.mkdirSync(away);
    put(work('c1/a/x.txt'), 'here');
    put(work('c1/thing'), 'a file here');
    fs.symlinkSync(away, work('c1/imported-files')); // the chat's own link: not a folder to write to
    put(work('c1/imported-files2/a/x.txt'), 'something else');
    for (let i = 0; i < 2; i++) {
      fs.mkdirSync(tmp(), { recursive: true });
      fs.copyFileSync(file, real(FILE));
      const r = await job('put', ['c1'], { file: FILE });
      expect(r).toMatchObject({ code: 0, diffs: 2, diff: [{ path: 'a/x.txt', more: 'imported-files3' }, { path: 'thing', more: 'imported-files2' }] });
    }
    expect(fs.readdirSync(away)).toEqual([]);
    expect(names(work('c1'))).toEqual(['./a', './a/x.txt', './imported-files', './imported-files2', './imported-files2/a', './imported-files2/a/x.txt', './imported-files2/thing', './imported-files2/thing/in it', './imported-files3', './imported-files3/a', './imported-files3/a/x.txt', './thing']);
    expect([read(work('c1/a/x.txt')), read(work('c1/imported-files2/a/x.txt')), read(work('c1/imported-files3/a/x.txt'))]).toEqual(['here', 'something else', 'from the file']);
  });

  it('a bare repository the zip brought without its big pack gets the objects it lacks; its branches stay', async () => {
    const bare = work('c1/x.git');
    fs.mkdirSync(work('c1'), { recursive: true });
    git(work('c1'), 'init', '-q', '--bare', 'x.git');
    git(work('c1'), 'clone', '-q', 'x.git', 'proj');
    put(work('c1/proj/a'), 'one');
    git(work('c1/proj'), 'add', '.');
    git(work('c1/proj'), 'commit', '-qm', 'one');
    git(work('c1/proj'), 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    git(bare, 'repack', '-qad');
    put(work('c1/proj/a'), 'two');
    git(work('c1/proj'), 'commit', '-qam', 'two');
    git(work('c1/proj'), 'push', '-q', 'origin', 'HEAD:refs/heads/main'); // as loose objects
    await move(['c1']);
    const file = path.join(root, 'file.tar.gz');
    const half = () => {
      fs.rmSync(work('c1'), { recursive: true, force: true });
      fs.mkdirSync(work('c1'));
      fs.cpSync(path.join(root, 'old/shell/work/c1/x.git'), work('c1/x.git'), { recursive: true });
      for (const f of fs.readdirSync(work('c1/x.git/objects/pack'))) if (f.endsWith('.pack')) fs.rmSync(work('c1/x.git/objects/pack', f), { force: true });
      fs.rmSync(work('c1/x.git/refs/tags'), { recursive: true }); // an empty folder is in no zip
    };
    half();
    expect(() => git(work('c1/x.git'), 'fsck')).toThrow();
    const r = await job('put', ['c1'], { file: FILE });
    expect(r).toMatchObject({ code: 0, kept: [], diffs: 0, brought: ['c1'] });
    expect(git(work('c1/x.git'), 'fsck')).toBe('');
    expect(git(work('c1/x.git'), 'log', '--format=%s', 'main')).toBe('two\none');
    // one that went on here: whole again too, with its own branches
    half();
    put(work('c1/x.git/description'), 'mine');
    fs.mkdirSync(tmp(), { recursive: true });
    fs.copyFileSync(file, real(FILE));
    expect(await job('put', ['c1'], { file: FILE })).toMatchObject({ code: 0, kept: [{ path: 'x.git/' }] });
    expect(read(work('c1/x.git/description'))).toBe('mine');
    expect(git(work('c1/x.git'), 'fsck')).toBe('');
  });

  it('a submodule: the zip brought its .git, which is a file, and that is no git project that is here already', async () => {
    fs.mkdirSync(work('lib'), { recursive: true });
    git(work('lib'), 'init', '-q');
    put(work('lib/l.txt'), 'lib');
    git(work('lib'), 'add', '.');
    git(work('lib'), 'commit', '-qm', 'lib');
    fs.mkdirSync(work('c1'));
    git(work('c1'), 'init', '-q');
    git(work('c1'), '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', work('lib'), 'sub');
    put(work('c1/sub/big.bin'), 'not in the zip');
    await move(['c1']);
    put(work('c1/sub/.git'), read(path.join(root, 'old/shell/work/c1/sub/.git')));
    put(work('c1/sub/l.txt'), 'lib');
    expect(await job('put', ['c1'], { file: FILE })).toMatchObject({ code: 0, kept: [], diffs: 0 });
    expect(read(work('c1/sub/big.bin'))).toBe('not in the zip');
    expect(git(work('c1/sub'), 'log', '--format=%s')).toBe('lib');
  });

  it('a link in the chat is not followed: a folder of the file does not go to where it leads', async () => {
    put(work('c1/dl/x.txt'), 'from the file');
    await move(['c1']);
    fs.mkdirSync(path.join(root, 'phone-download'));
    fs.mkdirSync(work('c1'));
    fs.symlinkSync(path.join(root, 'phone-download'), work('c1/dl'));
    const r = await job('put', ['c1'], { file: FILE });
    expect(r).toMatchObject({ code: 0, diffs: 1 });
    expect(fs.readdirSync(path.join(root, 'phone-download'))).toEqual([]);
  });

  it('only the chats asked for are unpacked: another phone\'s stay out', async () => {
    put(work('c1/a'), '1');
    put(work('stranger/a'), '2');
    await move(['c1', 'stranger']);
    expect((await job('put', ['c1'], { file: FILE })).brought).toEqual(['c1']);
    expect(fs.readdirSync(work())).toEqual(['c1']);
  });

  it('a shell that is in the chat\'s folder stays in it: the folder itself is not replaced', async () => {
    put(work('c1/a'), '1');
    await move(['c1']);
    fs.mkdirSync(work('c1'));
    const { ino } = fs.statSync(work('c1'));
    await job('put', ['c1'], { file: FILE });
    expect(fs.statSync(work('c1')).ino).toBe(ino);
    expect(read(work('c1/a'))).toBe('1');
  });
});

describe('a file somebody made up', () => {
  const outside = () => all(root).split('\n').filter((l) => !l.includes('linux-tmp')).join('\n');
  for (const [what, entries, why] of [
    ['a path with ..', [[T + 'c1/ok', 'f', 'x'], [T + 'c1/../../../out', 'f', 'x']], /a path that leaves its folder/],
    ['the folder above as a chat', [[T + '../x', 'f', 'x']], /a path that leaves its folder/],
    ['an absolute path', [['/' + T + 'c1/x', 'f', 'x']], /a path that leaves its folder/],
    ['files outside the chats', [[T + 'c1/ok', 'f', 'x'], ['root/.profile', 'f', 'x']], /other files than/],
    ['a hard link', [[T + 'c1/x', 'h', '/etc/passwd']], /a kind of file the app never packs/],
    ['a pipe', [[T + 'c1/x', 'p', '']], /a kind of file the app never packs/],
  ])
    it(`${what} ends the import before anything is unpacked`, async () => {
      madeUp(entries);
      const was = outside();
      const l = await job('list', [], { file: FILE });
      expect(l.code).toBe(3);
      expect(l.bad).toMatch(why);
      // and if it were unpacked all the same
      madeUp(entries);
      await job('put', ['c1'], { file: FILE });
      expect(fs.existsSync(work('c1/x'))).toBe(false);
      expect(fs.existsSync(path.join(root, 'out'))).toBe(false);
      const others = (t) => t.split('\n').filter((l) => !l.includes('/new/shell/work/c1')).join('\n'); // (an ordinary file beside it may come into c1)
      expect(others(outside())).toBe(others(was));
    });

  it('links that lead out of the chat are left out, in whatever steps they lead there; a file does not go through one', async () => {
    const secret = path.join(root, 'secret');
    put(path.join(secret, 'x'), 'mine');
    madeUp([
      [T + 'c1/', 'd', ''],
      [T + 'c1/d/e/', 'd', ''],
      [T + 'c1/d/e/top', 'l', '../..'], // the chat's folder itself: inside
      [T + 'c1/good', 'l', 'd/e/f'],
      [T + 'c1/ws', 'l', '/workspace/d/e'],
      [T + 'c1/up', 'l', '../c2/a'],
      [T + 'c1/abs', 'l', secret],
      [T + 'c1/steps', 'l', 'd/e/top/../c2'], // looks as if it stayed inside
      [T + 'c1/ws2', 'l', '/workspace/../x'],
      [T + 'c1/ws3', 'l', '/workspaces'],
      [T + 'c1/loop', 'l', 'loop'],
      [T + 'c1/via', 'l', 'abs/x'],
      [T + 'c1/abs/new', 'f', 'through the link'],
    ]);
    const l = await job('list', [], { file: FILE });
    if (l.code === 0) {
      const r = await job('put', ['c1'], { file: FILE });
      if (r.code === 0) {
        const links = fs.readdirSync(work('c1')).filter((n) => fs.lstatSync(work('c1', n)).isSymbolicLink());
        expect(links.sort()).toEqual(['good', 'ws']);
        expect(fs.readlinkSync(work('c1/d/e/top'))).toBe('../..');
      }
    }
    expect(fs.readdirSync(secret)).toEqual(['x']);
    // without the file that goes through a link, tar takes it: only the links that stay inside come
    madeUp([[T + 'c1/d/e/', 'd', ''], [T + 'c1/d/e/top', 'l', '../..'], [T + 'c1/good', 'l', 'd/e/f'], [T + 'c1/ws', 'l', '/workspace/d/e'], [T + 'c1/up', 'l', '../c2/a'], [T + 'c1/abs', 'l', secret], [T + 'c1/steps', 'l', 'd/e/top/../c2'], [T + 'c1/ws2', 'l', '/workspace/../x'], [T + 'c1/ws3', 'l', '/workspaces'], [T + 'c1/loop', 'l', 'loop'], [T + 'c1/via', 'l', 'abs/x']]);
    const r = await job('put', ['c1'], { file: FILE });
    expect(r).toMatchObject({ code: 0, linked: 7 });
    expect(fs.readdirSync(work('c1')).sort()).toEqual(['d', 'good', 'ws']);
    expect(fs.readlinkSync(work('c1/d/e/top'))).toBe('../..');
  });
});

describe('closed or full in the middle', () => {
  // (PROOT: there each command is a proot of its own here, which ends only with the job; on the phone one shell stays open)
  it.skipIf(process.env.PROOT)('a full phone while it packs or unpacks: the job is stopped, its files go, the chats are as they were', async () => {
    put(work('c1/a'), '1');
    put(work('c1/sub/b'), '2');
    const df = (cmd) => cmd.replace('df -Pk "$D"', 'echo "x 1 1 90000 1% /"');
    const exec = globalThis.__ocmShell.exec;
    const full = () => (globalThis.__ocmShell.exec = (o) => exec({ ...o, cmd: df(o.cmd).replace('perl "$0/job.pl"', 'sleep 30; perl "$0/job.pl"') }));
    const was = all(work());
    beginChats();
    full();
    await expect(job('pack', ['c1'])).rejects.toThrow(/not enough free space/);
    expect(chatsCutOff()).toBeTruthy(); // until it is cleaned
    const pid = read(real(`${MOVE}/chats/pid`)).trim();
    await cleanChats();
    expect([chatsCutOff(), fs.existsSync(tmp()), all(work())]).toEqual(['', false, was]);
    // and it does not run any more (a zombie nobody waits for is over too)
    const alive = () => execFileSync('ps', ['-eo', 'pgid,stat'], { encoding: 'utf8' }).split('\n').some((l) => l.trim().startsWith(pid + ' ') && !/Z/.test(l));
    await vi.waitFor(() => expect(alive()).toBe(false), 5000);
    globalThis.__ocmShell.exec = exec;
    fs.mkdirSync(tmp());
    await move(['c1']);
    full();
    await expect(job('put', ['c1'], { file: FILE })).rejects.toThrow(/not enough free space/);
    await cleanChats();
    expect([fs.existsSync(tmp()), fs.readdirSync(work())]).toEqual([false, []]);
  });

  it('unpacking that fails half way moves nothing into a chat', async () => {
    put(work('c1/a'), 'x'.repeat(100));
    put(work('c1/b'), execFileSync('head', ['-c', '300000', '/dev/urandom']));
    await move(['c1']);
    put(work('c1/a'), 'here');
    const bytes = fs.readFileSync(real(FILE));
    fs.writeFileSync(real(FILE), bytes.subarray(0, 200000));
    expect((await job('put', ['c1'], { file: FILE })).code).toBe(4);
    expect(names(work('c1'))).toEqual(['./a']);
    expect(read(work('c1/a'))).toBe('here');
  });

  it('cut off while the files are moved in: the next import brings the rest, since .git comes last', async () => {
    put(work('c1/big.bin'), 'big');
    put(work('c1/z/last'), 'z');
    git(work('c1'), 'init', '-q');
    git(work('c1'), 'commit', '-q', '--allow-empty', '-m', 'one');
    await move(['c1']);
    const file = path.join(root, 'file.tar.gz');
    // what cannot be moved in stands for the cut: the project's .git must wait for it
    fs.mkdirSync(work('c1'));
    const exec = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = (o) => exec({ ...o, cmd: o.cmd.replace(/printf '%s' '([\w+/=]{3000,})'/, (_, b) => `printf '%s' '${btoa(atob(b).replace('sub put { my ($s, $t) = @_;', 'sub put { my ($s, $t) = @_; if ($t =~ m{/z$}) { $why = "cut"; return 0 }'))}'`) });
    const r = await job('put', ['c1'], { file: FILE });
    expect(r).toMatchObject({ code: 5, brought: [], stuck: [{ folder: 'c1', path: 'z', more: 'cut' }] });
    expect(names(work('c1'))).toEqual(['./big.bin']);
    globalThis.__ocmShell.exec = exec;
    fs.copyFileSync(file, real(FILE));
    expect(await job('put', ['c1'], { file: FILE })).toMatchObject({ code: 0, brought: ['c1'], diffs: 0 });
    expect(commits(work('c1'))).toBe(1);
    expect(read(work('c1/z/last'))).toBe('z');
  });

  it('the end is looked for before the size: a job that ends in between is not done with the size of before', () => {
    const cmd = chatsStatusCmd();
    expect(cmd.indexOf('job.exit')).toBeLessThan(cmd.indexOf('wc -c'));
    expect(parseChatsStatus('@@SIZE 5\n@@FREE 9\n@@RUN\n')).toMatchObject({ done: false, size: 5, free: 9 * 1024 });
  });

  it.skipIf(process.env.PROOT)('a job Android stopped is not waited for', async () => {
    put(work('c1/a'), '1');
    const exec = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = (o) => exec({ ...o, cmd: o.cmd.replace('perl "$0/job.pl"', () => 'kill -9 $$; perl "$0/job.pl"') });
    await expect(job('pack', ['c1'])).rejects.toThrow(/Android stopped it/);
  });

  it('a Linux that does not answer, or where the job never began, is not waited for', async () => {
    const exec = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = async () => ({ output: '' });
    await expect(job('look', ['c1'])).rejects.toThrow(/does not answer/);
    globalThis.__ocmShell.exec = (o) => (/@@STARTED/.test(o.cmd) ? { output: '' } : exec(o));
    await expect(job('look', ['c1'])).rejects.toThrow(/does not answer/);
  });

  it('a Linux without Perl says what it needs', async () => {
    globalThis.__ocmShell.exec = async () => ({ output: '@@SIZE 0\n@@FREE 9\n@@EXIT 127\n@@OUT\n@@LOG\n' });
    globalThis.__ocmFiles = { ...globalThis.__ocmFiles, getUri: async () => ({ uri: 'file:///x' }) };
    await expect(job('look', ['c1'])).rejects.toThrow(/Debian/);
  });
});

describe('the questions', () => {
  const size = (b) => `${b} B`;
  const name = (f) => 'chat ' + f;
  it('before the export: how many, how big, what stays out, the sign-ins', () => {
    const q = packQuestion({ chats: [{ folder: 'a', files: 3, bytes: 10, gits: 1 }, { folder: 'b', files: 3, bytes: 90, gits: 1 }], others: 1, free: 1e12 }, name, size);
    expect(q).toContain('2 chats, 2 git projects, 100 B before packing (the biggest: “chat b”, 90 B).');
    expect(q).toContain('Left out: node_modules, virtual environments, caches and build folders, and 1 git project of deleted chats.');
    expect(q).toMatch(/can hold a sign-in/);
    expect(q).not.toMatch(/may not fit/);
    expect(packQuestion({ chats: [{ folder: 'a', files: 3, bytes: 1e9, gits: 0 }], others: 0, free: 1e9 }, name, size)).toMatch(/It may not fit/);
  });
  it('before the import: what happens to what is here, and to chats that are not', () => {
    const mine = [{ folder: 'a', files: 3, bytes: 10, gits: 2 }];
    const q = importQuestion({ chats: [...mine, { folder: 'x', files: 1, bytes: 1, gits: 1 }], here: [{ folder: 'a', path: 'proj/' }, { folder: 'x', path: '' }] }, mine, name, size);
    expect(q).toContain('Import the Linux folders of 1 chat (10 B, 2 git projects)?');
    expect(q).toContain('1 git project is already here and stays as it is: the one in the file is left out, with its files – “chat a” (proj).');
    expect(q).toContain('1 chat of the file is not on this phone and left out.');
  });
  it('a chat\'s folder has the name the app gives it', () => expect([folderOf('a b'), folderOf('..')]).toEqual(['a_b', '__']));
});
