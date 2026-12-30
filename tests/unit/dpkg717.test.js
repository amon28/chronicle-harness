import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pkgInstall } from '../../src/pkg.js';
import { installScript } from '../../src/claudecode.js';
import { agyInstallScript } from '../../src/antigravity.js';
import { codexInstallScript } from '../../src/codex.js';

// Decision 717: the app closed while Linux installs something. From then on apt refused every package ("dpkg was
// interrupted, you must manually run 'dpkg --configure -a'", tried with the real one), and nobody told the user.
const linux = (cut) => {
  const dir = mkdtempSync(join(tmpdir(), 'dpkg-'));
  mkdirSync(join(dir, 'updates'));
  if (cut) writeFileSync(join(dir, 'updates/0000'), 'Package: git\n');
  const bin = (name, text) => (writeFileSync(join(dir, name), '#!/bin/sh\n' + text), chmodSync(join(dir, name), 0o755));
  bin('apt-get', `[ "$1" != install ] || [ -z "$(ls -A '${dir}/updates')" ] || { echo "E: dpkg was interrupted" >&2; exit 100; }\n[ "$1" != install ] || echo INSTALLED >> '${dir}/did'\n`);
  bin('dpkg', `[ "$*" = "--configure -a" ] && rm -f '${dir}'/updates/*; echo "$*" >> '${dir}/did'\n`);
  for (const n of ['curl', 'apk', 'node', 'npm']) bin(n, 'exit 1\n');
  const run = (cmd) => spawnSync('/bin/sh', ['-c', cmd.replaceAll('/var/lib/dpkg', dir).replaceAll('/root', dir).replace(/^.*chmod 1777.*$/m, '')], { env: { PATH: `${dir}:/usr/bin:/bin` }, encoding: 'utf8' });
  return { dir, run };
};
const noApk = (cmd) => cmd.replaceAll('command -v apk', 'false');

describe('installing after an install that was cut off', () => {
  for (const [name, cmd] of [['a package', pkgInstall({ apt: 'git', apk: 'git' })], ['Claude Code', installScript()], ['Antigravity', agyInstallScript().replace(/command -v (curl|python3)/g, 'false')], ['Codex', codexInstallScript()]]) {
    it(name, () => {
      const l = linux(true);
      const r = l.run(noApk(cmd));
      expect(r.stdout + r.stderr).not.toContain('@@FAIL apt');
      expect(readdirSync(join(l.dir, 'updates'))).toEqual([]);
    });
  }
  it('and nothing more is done when none was', () => {
    const l = linux(false);
    expect(l.run(pkgInstall({ apt: 'git', apk: 'git' })).status).toBe(0);
    expect(readdirSync(l.dir)).toContain('did');
    expect(l.run(`cat ${l.dir}/did`).stdout).toBe('INSTALLED\n');
  });
});
