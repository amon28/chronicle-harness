// Round 10, a third look at decision 768: patches as models write them, and the words "[key …]" in a file.
import { afterEach, describe, expect, it } from 'vitest';
import { runCodeTool } from '../../src/codetools.js';
import { applyHunks, parsePatch } from '../../src/patch.js';
import { setAgentKeys, unmaskIn } from '../../src/agentkeys.js';
import { setGithubAuth } from '../../src/github.js';
import { fileMap } from '../../src/sandbox.js';
import { runTool } from '../../src/tools.js';

const mk = (o) => {
  const w = { id: 'c', files: fileMap() };
  for (const [k, v] of Object.entries(o)) w.files[k] = { data: new TextEncoder().encode(v), mtime: 1 };
  return w;
};
const text = (w, p) => Buffer.from(w.files[p].data).toString('utf8');
const codex = (t, body) => applyHunks(t, parsePatch(`*** Begin Patch\n*** Update File: a\n${body}\n*** End Patch`)[0].hunks, 'a');
const diff = (t, body) => applyHunks(t, parsePatch(`--- a/a\n+++ b/a\n${body}\n`)[0].hunks, 'a');

describe('apply_patch: headers a model writes a little wrong', () => {
  const js = 'function one(a) {\n  if (a) {\n    return 1;\n  }\n}\n\nfunction two(a, b) {\n  if (a) {\n    return 1;\n  }\n}\n';
  const body = '   if (a) {\n-    return 1;\n+    return 9;';
  const at = (n) => js.split('\n').map((l, i) => (i === n - 1 ? '    return 9;' : l)).join('\n');
  it('other parameters, only the name, a name in a name', () => {
    for (const [head, line] of [['@@ function one(x)', 3], ['@@ one()', 3], ['@@ function two(x) {', 9], ['@@ two()', 9], ['@@ in function two', 9], ['@@ line 8 @@', 9], ['@@ -8,3 @@', 9]]) expect(codex(js, `${head}\n${body}`), head).toBe(at(line));
    const py = 'class A:\n  def r(self):\n    x = 1\n    return x\nclass B:\n  def r(self):\n    x = 1\n    return x\n';
    for (const head of ['@@ B.r', '@@ class B: def r(self):', '@@ class B > r()']) expect(codex(py, `${head}\n     x = 1\n-    return x\n+    return 9`), head).toBe(py.slice(0, -2) + '9\n');
  });
  it('a name that is only called or spoken of there is no place', () => {
    const t = `// two is below\nconst q = await two(() => {\n});\n${js}`;
    expect(codex(t, `@@ two()\n${body}`)).toBe(t.slice(0, -js.length) + at(9));
    expect(() => codex(js, `@@ three()\n${body}`)).toThrow(/2 places/);
  });
  it('line numbers wrong by the same in every hunk: what the first shows helps the next', () => {
    const t = Array.from({ length: 12 }, (_, i) => `s${i}:\n  a: 1\n  b: 2\n`).join('');
    const want = t.replace('s2:\n  a: 1', 's2:\n  a: 7').replace('s5:\n  a: 1\n  b: 2', 's5:\n  a: 1\n  b: 9');
    // s2 stands in line 7, the header says 12; the "b" of s5 in line 18, the header says 23, which is nearer to that of s7 (24)
    expect(diff(t, '@@ -12,2 +12,2 @@\n s2:\n-  a: 1\n+  a: 7\n@@ -23 +23 @@\n-  b: 2\n+  b: 9')).toBe(want);
  });
  it('lines only added: at the end of the file when that is said, and not after the first of several of that name', () => {
    expect(codex('a\nb\n', '@@ zz\n+N\n*** End of File')).toBe('a\nb\nN\n');
    expect(() => codex('class A:\n  def r():\n    p\nclass B:\n  def r():\n    p\n', '@@ def r():\n+    N')).toThrow(/does not say after which one/);
  });
});

describe('apply_patch: what was "applied" and was not', () => {
  const run = async (patch, files) => ((w) => runCodeTool('apply_patch', { patch }, {}, w).then((r) => ({ r, w })))(mk(files));
  it('a diff without any "@@"', async () => {
    const { w } = await run('--- a/x\n+++ b/x\n a\n-b\n+B\n', { x: 'a\nb\nc\n' });
    expect(text(w, 'x')).toBe('a\nB\nc\n');
  });
  it('an empty file git adds or deletes, and a file whose ---/+++ lines were left out', async () => {
    const { w } = await run('diff --git a/p/__init__.py b/p/__init__.py\nnew file mode 100644\nindex 0000000..e69de29\ndiff --git a/old b/old\ndeleted file mode 100644\nindex e69de29..0000000\ndiff --git a/x b/x\nindex 1..2 100644\n@@ -1,2 +1,2 @@\n a\n-b\n+B\n', { old: '', x: 'a\nb\n' });
    expect(Object.keys(w.files).sort()).toEqual(['p/__init__.py', 'x']);
    expect(text(w, 'x')).toBe('a\nB\n');
  });
  it('a section that changes nothing is not called an update', async () => {
    const { r } = await run('*** Begin Patch\n*** Update File: x\n@@\n a\n*** Update File: y\n@@\n-a\n+b\n*** End Patch', { x: 'a\n', y: 'a\n' });
    expect(r.result).toMatch(/nothing to change in x\nupdated y/);
  });
  it('one of several places, taken because it comes next: the answer says which', async () => {
    const f = 'def a():\n  x\n  return 0\ndef b():\n  x\n  return 0\ndef c():\n  x\n  return 0\n';
    const { r, w } = await run('*** Begin Patch\n*** Update File: f.txt\n@@\n-def a():\n+def a(q):\n@@\n   x\n-  return 0\n+  return q\n*** End Patch', { 'f.txt': f });
    expect(text(w, 'f.txt')).toBe(f.replace('a()', 'a(q)').replace('return 0', 'return q'));
    expect(r.result).toMatch(/f\.txt, hunk 2: its lines stand in several places; the first after hunk 1 was changed \(line 2\), not line 5, 8\./);
  });
});

describe('the words "[key …]" in a file', () => {
  const token = 'ghp_madeUpForThisTest0123456789abcd';
  const K = 'made/up+secret=value~42';
  const b64 = Buffer.from(K).toString('base64');
  const key = (o = {}) => ({ id: '1', name: 'shop', kind: 'env', value: K, ...o });
  const call = (w, name, args) => runTool({ name, arguments: JSON.stringify(args) }, { workspace: w, settings: {} });
  afterEach(() => (setAgentKeys([]), setGithubAuth({})));

  it('a key in two forms: every line keeps its own, and a line that is not clear is refused, not written over the key', async () => {
    setAgentKeys([key()]);
    const env = `RAW=${K}\nB64=${b64}\nPORT=1\n`;
    const w = mk({ '.env': env });
    const shown = (await call(w, 'read_file', { path: '.env' })).result.replace(/\n+\[surface=.*$/s, '\n');
    expect(shown).toBe('RAW=[key shop]\nB64=[key shop]\nPORT=1\n');
    expect((await call(w, 'write_file', { path: '.env', content: shown.replace('PORT=1', 'PORT=2') })).ok).toBe(true);
    expect(text(w, '.env')).toBe(env.replace('PORT=1', 'PORT=2'));
    const r = await call(w, 'write_file', { path: '.env', content: 'B65=[key shop]\nPORT=3\n' });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/not clear what belongs in the line "B65=\[key shop\]"/);
    expect(JSON.stringify(r)).not.toContain(K);
    expect(text(w, '.env')).toBe(env.replace('PORT=1', 'PORT=2'));
    expect((await call(w, 'edit_file', { path: '.env', old_text: 'B64=[key shop]\nPORT=2', new_text: 'PORT=2\nB64=[key shop]' })).ok).toBe(true);
    expect(text(w, '.env')).toBe(`RAW=${K}\nPORT=2\nB64=${b64}\n`);
  });
  it('a file that has the key and also the words themselves: the words stay words', async () => {
    setGithubAuth({ githubToken: token });
    const doc = `Write [GitHub token] here:\nT=${token}\nend\n`;
    const w = mk({ 'a.md': doc, 'b.md': 'Write [GitHub token] here:\nend\n' });
    const line = 'Write [GitHub token] here:';
    expect((await call(w, 'apply_patch', { patch: `*** Begin Patch\n*** Update File: a.md\n@@\n ${line}\n T=[GitHub token]\n-end\n+END\n*** Update File: b.md\n@@\n ${line}\n-end\n+END\n*** End Patch` })).ok).toBe(true);
    expect(text(w, 'a.md')).toBe(doc.replace('end', 'END'));
    expect(text(w, 'b.md')).toBe(`${line}\nEND\n`);
    expect((await call(w, 'write_file', { path: 'a.md', content: `${line}\nT=[GitHub token]\n` })).ok).toBe(true);
    expect(text(w, 'a.md')).toBe(`${line}\nT=${token}\n`);
  });
  it('a key renamed, given another value or a token renewed after the model read the file', () => {
    const env = `A=${K}\n`;
    setAgentKeys([key()]);
    unmaskIn('[key shop]', env);
    setAgentKeys([key({ name: 'store' })]);
    expect(unmaskIn('A=[key shop]\nB', env)).toBe(`A=${K}\nB`);
    expect(unmaskIn('A=[key store]\nB', env)).toBe(`A=${K}\nB`);
    setAgentKeys([key({ value: 'another-value' })]);
    expect(unmaskIn('A=[key shop]\nB', env)).toBe(`A=${K}\nB`);
    expect(unmaskIn('A=[key shop]\n', 'A=1\n')).toBe('A=[key shop]\n');
  });
  it('a value that only stands inside a longer one is not a second thing', () => {
    setAgentKeys([key({ value: 'secret-part' }), key({ id: '2', name: 'long', value: 'secret-part-and-more' })]);
    expect(unmaskIn('A=[key long]\nB=[key shop]', 'A=secret-part-and-more\n')).toBe('A=secret-part-and-more\nB=[key shop]');
  });
  it('a part of a file, a long line, a match and a diff that end inside a key do not show the rest of it', async () => {
    setGithubAuth({ githubToken: token });
    const half = [token.slice(0, 12), token.slice(-12)];
    const at = (n) => 'x'.repeat(n - 10) + token + 'y'.repeat(400) + '\n';
    const w = mk({ 'a.txt': at(12000), 'l.txt': at(2000), 'g.js': `const Q = "${at(300).trim()}"\n`, 'd.txt': `${at(300)}1\n`, 'm.py': `def f(a="${'z'.repeat(80)}${token}"):\n  pass\n` });
    const out = [];
    for (const [name, args] of [['read_file', { path: 'a.txt' }], ['read_file', { path: 'a.txt', offset: 12005 }], ['read_file', { path: 'l.txt', start_line: 1 }], ['grep_files', { pattern: 'Q = ', context: 1 }], ['grep_files', { pattern: '^1', context: 1 }], ['edit_file', { path: 'd.txt', old_text: '1\n', new_text: '2\n' }], ['repo_map', {}]]) out.push([name, args, await call(w, name, args)]);
    for (const [name, args, r] of out) {
      expect(r.ok, name).toBe(true);
      for (const h of half) expect(JSON.stringify(r), `${name} ${JSON.stringify(args)}`).not.toContain(h);
    }
  });
  it('git’s "new file" over one that holds the key keeps it', async () => {
    setAgentKeys([key()]);
    const w = mk({ '.env': `A=${K}\n` });
    await call(w, 'apply_patch', { patch: '--- /dev/null\n+++ b/.env\n@@ -0,0 +1,2 @@\n+A=[key shop]\n+B=1\n' });
    expect(text(w, '.env')).toBe(`A=${K}\nB=1\n`);
  });
  it('a key of several lines: whole it comes back, and with Windows line ends in the file nothing is guessed', async () => {
    const pem = ['-----BEGIN PRIVATE KEY-----', 'QWxleEFsZXhBbGV4QWxleEFsZXg', 'QXZlcnlBdmVyeUF2ZXJ5QXZlcnk', '-----END PRIVATE KEY-----'].join('\n');
    setAgentKeys([key({ name: 'pem', value: pem, kind: 'env' })]);
    expect(unmaskIn('# mine\n[key pem]\nB=1\n', `${pem}\n`)).toBe(`# mine\n${pem}\nB=1\n`);
    const crlf = pem.replace(/\n/g, '\r\n') + '\r\nB=1\r\n';
    const w = mk({ 'k.pem': crlf });
    const r = await call(w, 'write_file', { path: 'k.pem', content: '[key pem]\n[key pem]\n[key pem]\n[key pem]\nB=2\n' }).catch((e) => ({ ok: false, result: String(e) }));
    expect(r.ok).toBe(false);
    expect(text(w, 'k.pem')).toBe(crlf);
    const e = await call(w, 'edit_file', { path: 'k.pem', edits: [{ old_text: 'B=1', new_text: 'B=2' }] });
    expect(e.ok, e.result).toBe(true);
    expect(text(w, 'k.pem')).toBe(crlf.replace('B=1', 'B=2'));
  });
  it('the words lead a key into no other file, address or command', async () => {
    setAgentKeys([key()]);
    const w = mk({ '.env': `A=${K}\n`, 'pub/x.html': '<p>\n' });
    await call(w, 'write_file', { path: 'pub/x.html', content: '[key shop]' });
    await call(w, 'apply_patch', { patch: '*** Begin Patch\n*** Update File: .env\n@@\n+B=1\n*** Add File: pub/new.html\n+[key shop]\n*** Update File: pub/new.html\n@@\n+[key shop]\n*** End Patch' });
    expect([text(w, 'pub/x.html'), text(w, 'pub/new.html')]).toEqual(['[key shop]', '[key shop]\n[key shop]\n']);
    expect(text(w, '.env')).toBe(`A=${K}\nB=1\n`);
  });
});
