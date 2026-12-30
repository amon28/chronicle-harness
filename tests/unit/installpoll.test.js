import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installPollCmd, parseInstall } from '../../src/claudecode.js';
import { agyPollCmd } from '../../src/antigravity.js';
import { codexPollCmd } from '../../src/codex.js';

// Decision 724: an install that ends while it is asked how it goes. The log was read first, without its last line, and the
// exit code after it: a good install was called failed.
const T = mkdtempSync(join(tmpdir(), 'installpoll-'));
afterAll(() => rmSync(T, { recursive: true, force: true }));
const ask = (cmd, dir, bin) => parseInstall(execFileSync('sh', ['-c', cmd], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }));
const program = (file, text) => (writeFileSync(file, `#!/bin/sh\n${text}\n`), chmodSync(file, 0o755));

describe.each([['Claude Code', installPollCmd], ['Antigravity', agyPollCmd], ['Codex', codexPollCmd]])('%s', (name, poll) => {
  it('an install that ends right after its log was read still runs; the next look says done', () => {
    const dir = join(T, name.replace(' ', ''));
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(dir, 'install.log'), 'working\n');
    writeFileSync(join(dir, 'install.pid'), String(process.pid));
    program(join(bin, 'tail'), `/usr/bin/tail "$@"\n[ -f "${dir}/install.exit" ] || { echo @@DONE >> "${dir}/install.log"; echo 0 > "${dir}/install.exit"; }`);
    expect(ask(poll({ dir }), dir, bin).state).toBe('running');
    expect(ask(poll({ dir }), dir, bin).state).toBe('done');
  });
  it('one that ended between the two questions is not "none"; one that is dead is', () => {
    const dir = join(T, name.replace(' ', '') + '2');
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(dir, 'install.log'), '@@DONE\n');
    writeFileSync(join(dir, 'install.pid'), '4194999'); // above the highest number there is
    expect(ask(poll({ dir }), dir, bin).state).toBe('none');
    program(join(bin, 'cat'), `case "$1" in *install.pid) echo 0 > "${dir}/install.exit";; esac\n/bin/cat "$@"`);
    expect(ask(poll({ dir }), dir, bin).state).toBe('done');
  });
});
