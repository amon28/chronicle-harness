import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { placesScript, parsePlaces, placesDelta, outsideNote } from '../../src/outside.js';

const H1 = 'a'.repeat(40);
const H2 = 'b'.repeat(40);

describe('clones outside /workspace (decision 402)', () => {
  it('reads the look: one part per clone, changed and deleted files', () => {
    const now = parsePlaces(`noise\n\u001e/root/proj\n${H1} src/a.js\n- old.txt\n${H2} with space.md\n\u001e/root/two\n`);
    expect(now).toEqual({ '/root/proj': { 'src/a.js': H1, 'old.txt': '-', 'with space.md': H2 }, '/root/two': {} });
  });
  it('a change is a file that is new to the list or has other content; one that is clean again is not', () => {
    const before = { '/root/proj': { 'a.js': H1, 'b.js': H1, 'gone.js': H1 } };
    const now = { '/root/proj': { 'a.js': H1, 'b.js': H2, 'c.js': H1 } };
    expect(placesDelta(before, now)).toEqual(['/root/proj/b.js', '/root/proj/c.js']);
    expect(placesDelta({}, { '/root/x/': { 'f': '-' } })).toEqual(['/root/x/f']);
  });
  it('tells the model there is no undo for them', () => {
    const n = outsideNote(Array.from({ length: 14 }, (_, i) => `/root/p/f${i}`));
    expect(n).toContain('/root/p/f0');
    expect(n).toContain('and 2 more');
    expect(n).toContain('Undo does not bring them back');
  });
  const hasGit = (() => {
    try {
      execSync('git --version', { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();
  it.skipIf(!hasGit)('the script finds edits, new and deleted files in a real clone, and leaves the shell where it was', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ocm-outside-'));
    const repo = join(dir, 'proj');
    const sh = (c, cwd = dir) => execSync(c, { cwd, shell: '/bin/bash', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: dir } }).toString();
    try {
      mkdirSync(repo);
      writeFileSync(join(repo, 'a.txt'), 'a\n');
      writeFileSync(join(repo, 'b c.txt'), 'b\n');
      sh('git init -q && git add . && git -c user.name=t -c user.email=t@t commit -qm init', repo);
      const look = () => parsePlaces(sh(`${placesScript([repo, join(dir, 'missing')])}; pwd`));
      const clean = look();
      expect(clean).toEqual({ [repo]: {} });
      appendFileSync(join(repo, 'a.txt'), 'more\n');
      rmSync(join(repo, 'b c.txt'));
      mkdirSync(join(repo, 'd'));
      writeFileSync(join(repo, 'd', 'new.js'), 'x\n');
      const one = look();
      expect(placesDelta(clean, one).sort()).toEqual([`${repo}/a.txt`, `${repo}/b c.txt`, `${repo}/d/new.js`]);
      expect(placesDelta(one, look())).toEqual([]);
      expect(sh(`${placesScript([repo])}; pwd`).trim().split('\n').at(-1)).toBe(dir); // the subshell's cd stays in it
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
