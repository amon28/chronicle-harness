import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { checkable, checkNote, checkScript, kindOf, parseCheck } from '../../src/codecheck.js';

function project(files) {
  const root = mkdtempSync(join(tmpdir(), "chk '"));
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
    if (t.startsWith('#!')) chmodSync(join(root, p), 0o755);
  }
  return root;
}
// PATH without this computer's own ruff, mypy…: only what a test puts there
const run = (root, files, o = {}) => parseCheck(execFileSync('sh', ['-c', checkScript(files, { root, tmp: join(root, '.tmp'), ...o })], { encoding: 'utf8', env: { ...process.env, PATH: `${root}/bin:${dirname(process.execPath)}:/usr/bin:/bin` } }), { root });

describe('the code checker (decision 592)', () => {
  it('looks only at code', () => {
    expect(['a.ts', 'b.py', 'c.md', 'node_modules/x/a.js', 'd.sh', 'e.png'].map(kindOf)).toEqual(['ts', 'py', '', '', 'sh', '']);
    expect(checkable(['a.ts', 'a.ts', 'x.md'])).toEqual(['a.ts']);
  });
  it("runs the project's own tsc once, from its tsconfig, and reads its errors", () => {
    const root = project({
      'app/tsconfig.json': '{}',
      'app/src/a.ts': '',
      'app/src/b.ts': '',
      'app/node_modules/.bin/tsc': '#!/bin/sh\necho "$PWD $*" >> "$PWD/ran"\necho "src/a.ts(3,5): error TS2322: Type \'string\' is not assignable to type \'number\'."\necho "  more words"\necho "src/z.ts(1,1): error TS2304: Cannot find name \'q\'."\nexit 2',
    });
    const r = run(root, ['app/src/a.ts', 'app/src/b.ts']);
    expect(r.done).toBe(true);
    expect(r.tools).toEqual(['tsc']);
    expect(r.errors[0]).toEqual({ run: `tsc|${root}/app`, tool: 'tsc', file: 'app/src/a.ts', line: 3, col: 5, msg: "TS2322: Type 'string' is not assignable to type 'number'." });
    expect(execFileSync('cat', [join(root, 'app/ran')], { encoding: 'utf8' }).trim().split('\n')).toHaveLength(1);
    expect(run(root, ['app/src/a.ts'], { whole: false }).tools).toEqual([]); // the slow ones left out
  });
  it('the real eslint: errors only, with the rule; a config that does not load is no finding', () => {
    const root = project({ 'eslint.config.mjs': "export default [{ rules: { 'no-undef': 'error', 'no-unused-vars': 'warn' } }];", 'src/a.js': 'const b = 1;\nfoo();\n', 'src/ok.js': 'export default 1;\n' });
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    symlinkSync(resolve('node_modules/eslint/bin/eslint.js'), join(root, 'node_modules/.bin/eslint'));
    expect(run(root, ['src/a.js', 'src/ok.js'])).toMatchObject({ tools: ['eslint'], errors: [{ file: 'src/a.js', line: 2, col: 1, msg: "no-undef 'foo' is not defined." }] });
    writeFileSync(join(root, 'eslint.config.mjs'), "import x from 'not-there'; export default [x];");
    expect(run(root, ['src/a.js'])).toMatchObject({ done: true, tools: [], errors: [] });
  });
  it('python, go and shell scripts, each with what is there', () => {
    const root = project({
      'pyproject.toml': '[tool.mypy]\n',
      'a.py': '',
      'bin/ruff': '#!/bin/sh\necho "a.py:1:8: F401 [*] \\`os\\` imported but unused"\necho "Found 1 error."\nexit 1',
      'bin/mypy': '#!/bin/sh\necho "a.py:4:2: error: Incompatible types  [assignment]"\necho "a.py:4:2: note: x"\nexit 1',
      'go.mod': 'module x',
      'g/m.go': '',
      'bin/go': '#!/bin/sh\necho "vet: ./m.go:7:3: undefined: y" >&2\nexit 1',
      's.sh': 'if true; then\n',
      'bin/shellcheck': '#!/bin/sh\necho "$5:1:1: error: Couldn\'t parse this if expression. [SC1073]"\nexit 1',
    });
    expect(run(root, ['a.py', 'g/m.go', 's.sh']).errors.map((e) => `${e.tool} ${e.file}:${e.line} ${e.msg}`)).toEqual(['ruff a.py:1 F401 `os` imported but unused', 'mypy a.py:4 Incompatible types  [assignment]', 'go g/m.go:7 undefined: y', "shellcheck s.sh:1 Couldn't parse this if expression. [SC1073]"]);
  });
  it('a long report: the changed file comes first, and other files are not called new', () => {
    const root = project({ 'tsconfig.json': '{}', 'src/a.ts': '', 'node_modules/.bin/tsc': "#!/bin/sh\nfor i in $(seq 200); do echo \"src/o$i.ts(1,1): error TS1: x$i\"; done; echo \"src/a.ts(9,1): error TS2: mine\"; exit 2" });
    const r = run(root, ['src/a.ts']);
    expect(r.cut).toBe(true);
    expect(r.errors).toHaveLength(60);
    expect(r.errors[0]).toMatchObject({ file: 'src/a.ts', line: 9 });
    expect(checkNote(r, ['src/a.ts'], { known: { [r.runs[0]]: new Set() } })).not.toContain('new');
  });
  it('nothing there: nothing said', () => {
    const root = project({ 'a.ts': '', 'b.js': '' });
    const r = run(root, ['a.ts', 'b.js']);
    expect(r).toEqual({ done: true, cut: false, tools: [], runs: [], errors: [] });
    expect(checkNote(r, ['a.ts'], {})).toBe('');
  });
  it('the note: the changed files first, other files only when their errors are new, and when they are gone', () => {
    const E = (file, msg) => ({ run: 'tsc|/w', tool: 'tsc', file, line: 1, col: 2, msg });
    const st = {};
    const f = (...errors) => ({ tools: ['tsc'], runs: ['tsc|/w'], errors });
    const one = checkNote(f(E('a.ts', 'bad'), E('old.ts', 'was there')), ['a.ts'], st);
    expect(one).toContain('1 error in the file you changed');
    expect(one).toContain('a.ts:1:2 bad');
    expect(one).not.toContain('was there');
    const two = checkNote(f(E('old.ts', 'was there'), E('user.ts', 'now broken')), ['a.ts'], st);
    expect(two).toContain('⚠ tsc: 1 new error in other files since the last check:\nuser.ts:1:2 now broken');
    expect(two).not.toContain('was there');
    expect(checkNote(f(E('old.ts', 'was there')), ['a.ts'], st)).toBe('✓ tsc: the errors are gone.');
    expect(checkNote(f(), ['a.ts'], st)).toBe('✓ tsc: no errors in it.');
    expect(checkNote(f(...Array.from({ length: 20 }, (_, i) => E('a.ts', 'm' + i))), ['a.ts'], {})).toContain('… and 5 more');
  });
  it('"gone" only from the tool that found them; two projects in a repo do not mix (decision 596)', () => {
    const E = (tool, dir, file, msg) => ({ run: `${tool}|${dir}`, tool, file, line: 1, col: 2, msg });
    const f = (runs, ...errors) => ({ tools: [...new Set(runs.map((r) => r.split('|')[0]))], runs, errors });
    const st = {};
    checkNote(f(['tsc|/w', 'eslint|/w'], E('tsc', '/w', 'a.ts', 'bad')), ['a.ts'], st);
    expect(checkNote(f(['eslint|/w']), ['a.ts'], st)).toBe('✓ eslint: no errors in it.');
    expect(checkNote(f(['tsc|/w']), ['a.ts'], st)).toBe('✓ tsc: the errors are gone.');
    const two = {};
    const A = f(['tsc|/w/a'], E('tsc', '/w/a', 'a/old.ts', 'old a'));
    checkNote(A, ['a/x.ts'], two);
    expect(checkNote(f(['tsc|/w/b'], E('tsc', '/w/b', 'b/old.ts', 'old b')), ['b/x.ts'], two)).not.toContain('new');
    expect(checkNote(A, ['a/x.ts'], two)).not.toContain('⚠');
  });
  it('a tsconfig that only points to others: its package one is used, or nothing is said (decision 596)', () => {
    const tsc = '#!/bin/sh\necho "$*" > "$PWD/ran"\nexit 0';
    const root = project({ 'tsconfig.json': '{\n  "files": [ ],\n  "references": [{ "path": "./tsconfig.lib.json" }]\n}', 'tsconfig.lib.json': '{}', 'a.ts': '', 'node_modules/.bin/tsc': tsc });
    expect(run(root, ['a.ts']).tools).toEqual(['tsc']);
    expect(execFileSync('cat', [join(root, 'ran')], { encoding: 'utf8' })).toContain('-p tsconfig.lib.json');
    expect(run(project({ 'tsconfig.json': '{"files":[],"references":[]}', 'a.ts': '', 'node_modules/.bin/tsc': tsc }), ['a.ts'])).toMatchObject({ done: true, tools: [] });
  });
});
