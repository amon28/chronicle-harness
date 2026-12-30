import { describe, it, expect, afterAll } from 'vitest';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { startMark } from '../../src/procs.js';

const linux = process.platform === 'linux';
const kids = [];
const mark = startMark('chat:rg-test');
afterAll(() => {
  kids.forEach((k) => k.kill('SIGKILL'));
  rmSync(/> (\S+)/.exec(mark)[1], { force: true });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('rg in a chat shell, whose own input is a pipe that stays open', () => {
  // a stand-in for ripgrep, with its rule: without a path it searches an input that is a pipe or a file, else the folder
  const setup = (withRg = true) => {
    const dir = mkdtempSync(tmpdir() + '/rg-');
    mkdirSync(dir + '/bin');
    mkdirSync(dir + '/work');
    writeFileSync(dir + '/work/a.txt', 'a needle in the folder\n');
    for (const p of ['grep', 'cat', 'sh']) symlinkSync(execFileSync('sh', ['-c', 'command -v ' + p], { encoding: 'utf8' }).trim(), `${dir}/bin/${p}`);
    if (withRg) writeFileSync(dir + '/bin/rg', '#!/bin/sh\nif [ $# -lt 2 ] && { [ -p /dev/stdin ] || [ -f /dev/stdin ]; }; then exec grep -- "$1"; fi\nexec grep -r -- "$1" "${2:-.}"\n', { mode: 0o755 });
    return dir;
  };
  // as ShellPlugin does it: a long-lived sh under a parent with the same input (proot; here the shell in brackets), the
  // command written into it, then a line that says it is over. `cat |` for a real pipe: node's own is a socket
  const run = async (dir, first, cmd, ms = 5000) => {
    const s = spawn('sh', ['-c', 'cat | (sh; :)'], { cwd: dir + '/work', env: { PATH: dir + '/bin' }, stdio: ['pipe', 'pipe', 'pipe'] });
    kids.push(s);
    let out = '';
    s.stdout.on('data', (d) => (out += d));
    s.stderr.resume();
    s.stdin.write(`${first}\n${cmd}\necho "@@END $?"\n`);
    for (let i = 0; i < ms / 25 && !out.includes('@@END'); i++) await wait(25);
    s.stdin.destroy(); // the end of the input ends them all
    rmSync(dir, { recursive: true, force: true });
    return out;
  };
  const without = mark.slice(0, mark.indexOf('if [ -z "${ocm_rg'));

  it.runIf(linux)('`rg word` searches the folder and ends; without the function it waits for ever', async () => {
    expect(await run(setup(), mark, 'rg needle')).toBe('./a.txt:a needle in the folder\n@@END 0\n');
    expect(await run(setup(), mark, '( rg needle ); rg nothing')).toBe('./a.txt:a needle in the folder\n@@END 1\n');
    expect(await run(setup(), without, 'rg needle', 700)).not.toContain('@@END');
  }, 20000);
  it.runIf(linux)('an input that was given is still searched: a pipe, also inside a loop', async () => {
    expect(await run(setup(), mark, 'echo "a needle in the pipe" | rg needle')).toBe('a needle in the pipe\n@@END 0\n');
    expect(await run(setup(), mark, 'cat a.txt | cat | rg needle | cat')).toBe('a needle in the folder\n@@END 0\n');
    expect(await run(setup(), mark, "echo 'a needle further in' | while read l; do echo \"$l\" | rg needle; done")).toBe('a needle further in\n@@END 0\n');
  }, 20000);
  it.runIf(linux)('an input given with < is still searched: a file, a here-document', async () => {
    expect(await run(setup(), mark, 'echo "a needle elsewhere" > ../b.txt; rg needle < ../b.txt')).toBe('a needle elsewhere\n@@END 0\n');
    expect(await run(setup(), mark, 'rg needle <<X\na needle typed here\nX')).toBe('a needle typed here\n@@END 0\n');
  }, 20000);
  it.runIf(linux)('where rg is not installed, `command -v rg` still says so', async () => {
    const out = await run(setup(false), 'set -eu; ' + mark, 'command -v rg || echo missing; set +e; rg needle');
    expect(out).toBe('missing\n@@END 127\n');
  });
});
