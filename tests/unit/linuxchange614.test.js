// Decision 614: Files › Linux – a folder as one .tar.gz, delete and rename under /root. The commands run in a real sh.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KEPT, changeProblem, deleteCmd, packFolderCmd, packLeftCmd, renameCmd, renamePath, sections, weighCmd } from '../../src/linuxfiles.js';
import { homeStatusCmd, parseHomeStatus } from '../../src/movedata.js';

const sh = (cmd) => execFileSync('sh', ['-c', cmd], { encoding: 'utf8' });
let T, home, H;
const put = (p, text = 'x') => {
  fs.mkdirSync(join(home, p, '..'), { recursive: true });
  fs.writeFileSync(join(home, p), text);
};
const is = (p) => fs.existsSync(join(home, p));
beforeEach(() => {
  T = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'lc-')));
  home = T + '/root';
  H = home + '/.config/chronicle';
  put('.config/chronicle/gh-token', 'gho_thetokenitself1234');
  put('.ssh/id_ed25519', 'k');
  put('.claude/projects/a.jsonl', '{}');
  put('.config/other/a.txt', 'a');
  put(`app/it's $(touch x) "q".txt`, 'odd');
  put('app/-rf', 'dash');
  put('app/line\nbreak.txt', 'nl');
  put('app/src/main.js', 'console.log(1)');
  put('app/.git/config', 'url = https://x:gho_thetokenitself1234@github.com/a/b');
  put('app/deploy.pem', '-----BEGIN RSA PRIVATE KEY-----\nabc');
  put('app/id_rsa', 'whatever');
});
afterEach(() => fs.rmSync(T, { recursive: true, force: true }));

describe('what may be changed', () => {
  it('only inside /root, never the kept folders, what is in them, or a folder that holds one', () => {
    for (const p of ['/', '/root', '/etc/passwd', '/root/../etc', '/rootx/a', '/tmp/a']) expect(changeProblem(p), p).toBe('outside');
    for (const p of [...KEPT.map((k) => '/root/' + k), '/root/.config', '/root/.local', '/root/.ssh/known_hosts', '/root/.claude.json', '/root/.claude.json.backup.1', '/root/x/../.codex/auth.json', '/root/.gemini/antigravity-cli']) expect(changeProblem(p), p).toBe('protected');
    for (const p of ['/root/a', '/root/.config/other', '/root/.sshx', '/root/app/.ssh', '/root/.cache']) expect(changeProblem(p), p).toBe('');
  });
  it('names', async () => {
    for (const n of ['', '.', '..', 'a/b', 'a\nb', 'x'.repeat(300)]) expect(await renamePath('/root/a', n), n).toEqual({ error: 'badname' });
    expect(await renamePath('/root/a', '.ssh')).toEqual({ error: 'protected' });
  });
});

describe('delete and rename, by the shell itself', () => {
  const del = (p) => sections(sh(deleteCmd(p, { home })));
  const ren = (p, n) => sections(sh(renameCmd(p, n, { home })));
  it('a file and a folder with odd names go, and nothing else', () => {
    expect(del(home + `/app/it's $(touch x) "q".txt`).DONE).toBeTruthy();
    expect(del(home + '/app/line\nbreak.txt').DONE).toBeTruthy();
    expect(del(home + '/app/-rf').DONE).toBeTruthy();
    expect(is('app/src/main.js')).toBe(true);
    expect(del(home + '/app').DONE).toBeTruthy();
    expect(is('app')).toBe(false);
    expect(is('.ssh/id_ed25519')).toBe(true);
    expect(del(home + '/app').error).toBe('missing');
  });
  it('the shell refuses the kept folders also through a link, and a link goes without what it leads to', () => {
    fs.symlinkSync(home + '/.ssh', home + '/door');
    fs.symlinkSync(T, home + '/out');
    fs.writeFileSync(T + '/system', 'x');
    expect(del(home + '/door/id_ed25519').error).toBe('protected');
    expect(del(home + '/out/system').error).toBe('outside');
    for (const p of ['/.ssh', '/.config', '/.claude/projects', '/.local']) expect(del(home + p).error, p).toBe('protected');
    expect(del(home).error).toBe('outside');
    expect(del(home + '/door').DONE).toBeTruthy();
    expect(is('.ssh/id_ed25519')).toBe(true);
    expect(fs.existsSync(T + '/system')).toBe(true);
  });
  it('rename, never over something', () => {
    expect(ren(home + '/app/src', "new $(x) 'n'").DONE).toBeTruthy();
    expect(is("app/new $(x) 'n'/main.js")).toBe(true);
    expect(ren(home + '/app/-rf', 'id_rsa').error).toBe('exists');
    expect(ren(home + '/app/-rf', '-n').DONE).toBeTruthy();
    expect(ren(home + '/app', '.codex').error).toBe('protected');
    expect(ren(home + '/.ssh', 'x').error).toBe('protected');
  });
  it('says how much it is', () => {
    const s = sections(sh(weighCmd(home + '/app', { home })));
    expect(Number(s.N[0])).toBe(7);
    expect(Number(s.GIT[0])).toBe(1);
    expect(Number(s.DU[0])).toBeGreaterThan(0);
  });
});

describe('a folder as one .tar.gz', () => {
  const pack = async (p) => {
    const dir = T + '/pack';
    const s = sections(sh(packFolderCmd(p, { hidden: H, dir })));
    if (s.error) return s;
    let st;
    do {
      await new Promise((r) => setTimeout(r, 50));
      st = parseHomeStatus(sh(homeStatusCmd({ dir })));
    } while (!st.done);
    return { st, names: execFileSync('tar', ['-tzf', dir + '/linux-home.tar.gz', '--quoting-style=literal'], { encoding: 'utf8' }), left: sections(sh(packLeftCmd({ dir }))) };
  };
  it('everything in it but keys and files with the GitHub token', async () => {
    const { st, names, left } = await pack(home + '/app');
    expect(st.ok, st.log).toBe(true);
    for (const n of ['app/src/main.js', 'app/-rf', 'line\nbreak.txt', `it's $(touch x) "q".txt`]) expect(names).toContain(n);
    for (const n of ['.git/config', 'deploy.pem', 'id_rsa']) expect(names).not.toContain(n);
    expect(left.LEFT[0]).toBe('3');
    expect(left.NAMES.join()).toContain('deploy.pem');
  });
  it('the home folder without the private places; not the folders Linux makes up', async () => {
    const { names } = await pack(home);
    expect(names).toContain('root/.config/other/a.txt');
    expect(names).not.toContain('chronicle');
    expect((await pack(H)).error).toBe('hidden');
    expect((await pack('/proc')).error).toBe('system');
  });
});
