// Round 10, a second look at decision 768: what a model writes a little wrong must still work, and where the place is
// not clear nothing is changed.
import { describe, expect, it } from 'vitest';
import { runCodeTool } from '../../src/codetools.js';
import { applyHunks, parsePatch } from '../../src/patch.js';
import { applyEdits } from '../../src/codeedit.js';
import { fileMap } from '../../src/sandbox.js';
import { runTool } from '../../src/tools.js';
import { scrubToken, setGithubAuth } from '../../src/github.js';
import { runRalph } from '../../src/autonomy.js';
import { pcDanger } from '../../src/pcfiles.js';
import { shellDanger } from '../../src/shellguard.js';

const enc = (s) => new TextEncoder().encode(s);
const mk = (o) => {
  const w = { id: 'c', files: fileMap() };
  for (const [k, v] of Object.entries(o)) w.files[k] = { data: typeof v === 'string' ? enc(v) : v, mtime: 1 };
  return w;
};
const text = (w, p) => Buffer.from(w.files[p].data).toString('utf8');
const codex = (t, body) => applyHunks(t, parsePatch(`*** Begin Patch\n*** Update File: a\n${body}\n*** End Patch`)[0].hunks, 'a');
const diff = (t, body) => applyHunks(t, parsePatch(`--- a/a\n+++ b/a\n${body}\n`)[0].hunks, 'a');

describe('a diff of several files', () => {
  const run = (patch, files) => ((w) => runCodeTool('apply_patch', { patch }, {}, w).then(() => w))(mk(files));
  const first = '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n';
  it('a new, a deleted and a changed file after a changed one, without the "@@" git writes or with an empty line before it', async () => {
    const w = await run(`${first}--- a/y\n+++ /dev/null\n--- /dev/null\n+++ b/n\n+hello\n--- a/z\n+++ b/z\n\n@@ -1 +1 @@\n-a\n+c\n`, { x: 'a\n', y: 'q\n', z: 'a\n' });
    expect(Object.keys(w.files).sort()).toEqual(['n', 'x', 'z']);
    expect([text(w, 'x'), text(w, 'n'), text(w, 'z')]).toEqual(['b\n', 'hello\n', 'c\n']);
  });
  it('a file git only renames is renamed, not left out without a word', async () => {
    const w = await run(`diff --git a/o b/n\nsimilarity index 100%\nrename from o\nrename to n\ndiff --git a/p b/q\nrename from p\nrename to q\n--- a/p\n+++ b/q\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/x b/x\n${first}`, { o: 'o\n', p: 'a\n', x: 'a\n' });
    expect(Object.keys(w.files).sort()).toEqual(['n', 'q', 'x']);
    expect([text(w, 'n'), text(w, 'q'), text(w, 'x')]).toEqual(['o\n', 'b\n', 'b\n']);
  });
  it('an empty line whose space was lost is still a line of the file; one between two hunks is not', () => {
    expect(diff('a\n\nb\nc\nd\n', '@@ -1,3 +1,3 @@\n a\n\n-b\n+B\n\n@@ -5 +5 @@\n-d\n+D\n')).toBe('a\n\nB\nc\nD\n');
    expect(diff('a\nb\n', '@@ -1,2 +1,2 @@\n a\n\n-b\n+B\n')).toBe('a\nB\n');
  });
  it('an empty file and one that becomes empty', () => {
    expect(diff('', '@@ -0,0 +1 @@\n+N')).toBe('N\n');
    expect(codex('', '@@\n+N')).toBe('N\n');
    expect(diff('a\n', '@@ -1 +0,0 @@\n-a')).toBe('');
  });
});

describe('the same lines in several places', () => {
  const two = 'class A:\n    def run(self):\n        x = 1\n        return x\n\nclass B:\n    def run(self):\n        x = 1\n        return x\n';
  const body = '         x = 1\n-        return x\n+        return 2';
  const inB = two.slice(0, -2) + '2\n';
  it('a header written short, one with a wrong line number but the right name, one that names a line of the hunk', () => {
    expect(codex(two, `@@ class B\n${body}`)).toBe(inB);
    expect(diff(two, `@@ -1,2 +1,2 @@ class B:\n${body}`)).toBe(inB);
    expect(diff(two, `@@ -9,2 +9,2 @@\n${body}`)).toBe(inB);
    expect(codex('q = 1\na\nk\nq = 2\na\nk\n', '@@ q = 1\n q = 1\n a\n-k\n+K')).toBe('q = 1\na\nK\nq = 2\na\nk\n');
  });
  it('not clear: said, and nothing changed', () => {
    for (const head of ['@@', '@@ class Z', '@@ def run(self):']) expect(() => codex(two, `${head}\n${body}`), head).toThrow(/nothing was changed: its lines stand in 2 places \(line 3, 8\)/);
    expect(() => diff(two, `@@ -5,2 +5,2 @@\n${body}`)).toThrow(/2 places/);
    expect(() => diff('a\nb\nc\nd\ne\n', '@@ -2,3 +2,4 @@\n+N')).toThrow(/only adds lines/);
  });
  it('clear without a name: one hunk for each place, the next after the hunk before, the end of the file', () => {
    const each = '-        return x\n+        return 2';
    expect(codex(two, `@@\n${each}\n@@\n${each}`)).toBe(two.replaceAll('return x', 'return 2'));
    expect(codex(two, `@@\n-class B:\n+class C:\n@@\n${body}`)).toBe(inB.replace('class B', 'class C'));
    expect(codex(two, `@@\n${body}\n*** End of File`)).toBe(inB);
  });
  it('hunks out of order: the line one names, not the next after the hunk before', () => {
    expect(diff('x\na\nb\nc\nd\nx\ny\nx\n', '@@ -3 +3 @@\n-b\n+B\n@@ -1 +1 @@\n-x\n+X')).toBe('X\na\nB\nc\nd\nx\ny\nx\n');
  });
});

it('edit_file: a file with both kinds of line ends can be changed in both parts', () => {
  const mixed = 'a\r\nb\r\nc\nd\n';
  expect(applyEdits(mixed, [{ old_text: 'c\nd', new_text: 'C\nD' }]).text).toBe('a\r\nb\r\nC\nD\n');
  expect(applyEdits(mixed, [{ old_text: 'a\nb', new_text: 'A\nB' }]).text).toBe('A\r\nB\r\nc\nd\n');
});

it('a log with one bad byte is read, and the way out that a refused change names keeps every byte', async () => {
  const log = new Uint8Array([...enc('größe ok\n'), 0x81, 0xff, ...enc('\r\nend\n')]);
  const w = mk({ 'a.log': log });
  await expect(runCodeTool('edit_file', { path: 'a.log', old_text: 'end', new_text: 'END' }, {}, w)).rejects.toThrow(/surrogateescape/);
});

describe('a file that holds a saved key: the model only saw "[GitHub token]" there', () => {
  const token = 'ghp_madeUpForThisTest0123456789abcd';
  const env = `GITHUB_TOKEN=${token}\nPORT=1\n`;
  const run = async (name, args) => {
    setGithubAuth({ githubToken: token });
    const w = mk({ '.env': env, 'other.txt': 'x\n' });
    try {
      const shown = (await runTool({ name: 'read_file', arguments: '{"path":".env"}' }, { workspace: w, settings: {} })).result;
      expect(shown).toContain('[GitHub token]');
      const r = await runTool({ name, arguments: JSON.stringify(args) }, { workspace: w, settings: {} });
      return { r, w };
    } finally {
      setGithubAuth({});
    }
  };
  it('saved again, edited or patched, the key stays in it, and the answer does not show it', async () => {
    const line = 'GITHUB_TOKEN=[GitHub token]';
    for (const [name, args] of [
      ['write_file', { path: '.env', content: `${line}\nPORT=2\n` }],
      ['edit_file', { path: '.env', old_text: `${line}\nPORT=1`, new_text: `${line}\nPORT=2` }],
      ['apply_patch', { patch: `*** Begin Patch\n*** Update File: .env\n@@\n ${line}\n-PORT=1\n+PORT=2\n*** End Patch` }],
    ]) {
      const { r, w } = await run(name, args);
      expect(text(w, '.env'), name).toBe(env.replace('PORT=1', 'PORT=2'));
      expect(JSON.stringify(r), name).not.toContain(token);
    }
  });
  it('it is put into no file that did not hold it', async () => {
    const { w } = await run('write_file', { path: 'other.txt', content: 'GITHUB_TOKEN=[GitHub token]\n' });
    expect(text(w, 'other.txt')).toBe('GITHUB_TOKEN=[GitHub token]\n');
  });
  it('a renewed token: the one before stays hidden', () => {
    setGithubAuth({ githubToken: token });
    setGithubAuth({ githubToken: token.replace('ghp_', 'gho_') });
    try {
      expect(scrubToken(`x ${token}`)).not.toContain(token);
    } finally {
      setGithubAuth({});
    }
  });
});

it('ralph_loop: the words after an emoji, a tick or in quotes end it as well', async () => {
  for (const [line, done] of [['✅ STATUS: DONE', true], ['- [x] STATUS: DONE', true], ['"STATUS: DONE"', true], ['- [ ] STATUS: DONE', false], ['1. STATUS: DONE at the end', false], ['Status: done with the first piece', false]]) {
    const w = mk({});
    const r = await runRalph({ task: 't', max_rounds: 1 }, { workspace: w, delegate: async () => ((w.files['PROGRESS.md'] = { data: enc(`${line}\n`) }), { text: 'x', steps: [] }) });
    expect(/^Done/.test(r.result), line).toBe(done);
  }
});

describe('ordinary work is not asked about', () => {
  it('pc_shell: such words in quotes delete nothing', () => {
    for (const c of ['git commit -m "fix: { remove-item x } goes"', 'git log --format="%H {del x}"', "docker inspect -f '{{ format \"x\" }}' a", "awk '{ rm += $1 } END { print rm }' x", 'grep -rn "File]::Delete(" src', 'Select-String "\\$_.Delete()" *.ps1', "echo '{ kill it }'", 'start "" "C:\\a\\format.html"', 'start "dev" cmd /k npm run dev']) expect(pcDanger(c), c).toBe('');
  });
  it('…and what deletes still asks', () => {
    for (const c of ['gci "C:\\x"|%{del "$_"}', 'powershell -c "gci|%{del $_}"', 'if exist "a b" del "a b"', 'cmd /c "if not exist x del y"', 'start "" /b cmd /c del x', 'start "title" cmd /c "rd /s /q x"', "Start-Process cmd -Args '/c','del x'", '$a[0].Delete()', 'ssh win "gci|%{del x}"']) expect(pcDanger(c), c).not.toBe('');
  });
  it('the shell: a script that tidies up its own temporary folder', () => {
    const asks = (c) => shellDanger(c, { cwd: '/root' })?.reason || '';
    for (const c of ['tmp=$(mktemp -d); trap \'rm -rf "$tmp"\' EXIT; cd "$tmp"; make', 'T="$(mktemp -d)" && cd x && rm -rf "${T}"']) expect(asks(c), c).toBe('');
    for (const c of ['tmp=$(mktemp -d); tmp=/sdcard/x; rm -rf "$tmp"', 'tmp=$(mktemp -d /sdcard/x.XXX); rm -rf $tmp', 'tmp=$(mktemp -d); for tmp in /sdcard/*; do rm -rf $tmp; done', 'tmp=$(mktemp -d); rm -rf $tmpx', 'tmp=$(mktemp -d); rm -rf "$tmp/../../sdcard/x"', 'trap \'rm -rf "$tmp"\' EXIT']) expect(asks(c), c).not.toBe('');
  });
});
