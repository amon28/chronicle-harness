import { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { hooksFor, hookScript, runHooks, withPostHooks } from '../../src/hooks.js';

const list = [
  { name: 'fmt', event: 'post_tool', matcher: 'write_file|edit_file', command: 'prettier -w .' },
  { name: 'guard', event: 'pre_tool', matcher: 'shell', command: 'echo no' },
  { name: 'tests', event: 'stop', command: 'npm test' },
  { name: 'off', event: 'stop', command: 'x', enabled: false },
];
describe('hooks', () => {
  it('pick by event and tool name', () => {
    expect(hooksFor(list, 'post_tool', 'edit_file').map((h) => h.name)).toEqual(['fmt']);
    expect(hooksFor(list, 'post_tool', 'read_file')).toEqual([]);
    expect(hooksFor(list, 'stop').map((h) => h.name)).toEqual(['tests']);
  });
  it('the script exports the tool data safely quoted', () => {
    const s = hookScript(list[0], { event: 'post_tool', toolName: 'edit_file', args: { path: "it's.js" } });
    expect(s).toContain(`export TOOL_ARGS='{"path":"it'\\''s.js"}'`);
    expect(s).toContain('cd /workspace; prettier -w .');
  });
  it('exit 2 blocks, other failures and output are notes', async () => {
    const run = async (script) => (script.includes('echo no') ? { exit: 2, output: 'rm -rf is not allowed' } : script.includes('prettier') ? { exit: 0, output: 'formatted 2 files' } : { exit: 1, output: 'boom' });
    const pre = await runHooks(hooksFor(list, 'pre_tool', 'shell'), { event: 'pre_tool' }, run);
    expect(pre.blocked).toEqual({ hook: 'guard', output: 'rm -rf is not allowed' });
    const post = await runHooks(hooksFor(list, 'post_tool', 'write_file'), { event: 'post_tool' }, run);
    expect(post.notes[0]).toContain('formatted 2 files');
    const stop = await runHooks(hooksFor(list, 'stop'), { event: 'stop' }, run);
    expect(stop.notes[0]).toContain('exited 1');
  });
});

// decision 602: the hook shares the chat's own shell – driven here through one real sh that stays open, as on the phone
describe('hooks in the chat’s shell', () => {
  const shell = () => {
    const p = spawn('sh', { stdio: 'pipe' });
    let buf = '';
    let done = null;
    let closed = false;
    const feed = (d) => {
      buf += d;
      const m = /@@M(\d+)__/.exec(buf);
      if (!m || !done) return;
      const r = { output: buf.slice(0, m.index), exit: +m[1] };
      buf = '';
      done(r);
    };
    p.stdout.on('data', feed);
    p.stderr.on('data', feed);
    p.on('exit', (exit) => ((closed = true), done?.({ output: buf, exit, ended: true })));
    return { run: (s) => new Promise((r) => ((done = r), p.stdin.write(s + '\necho @@M$?__\n'))), closed: () => closed, end: () => p.kill() };
  };
  const long = { path: 'a.txt', content: 'FORBIDDEN' + 'x'.repeat(140000) };
  const pre = (sh, command, args) => runHooks([{ name: 'words', event: 'pre_tool', command }], { event: 'pre_tool', toolName: 'write_file', args }, sh.run);
  let sh;
  beforeEach(() => (sh = shell()));
  afterEach(() => sh.end());

  it('exit 2 refuses the call and leaves the shell open, where it was, with its variables', async () => {
    await sh.run('cd /tmp; X=1');
    const r = await pre(sh, 'if printf "%s" "$TOOL_ARGS" | grep -q FORBIDDEN; then echo no; exit 2; fi # words', { content: 'FORBIDDEN' });
    expect(r.blocked.output).toBe('no');
    expect(sh.closed()).toBe(false);
    expect(await sh.run('echo "$PWD $X [$TOOL_ARGS]"')).toEqual({ output: '/tmp 1 []\n', exit: 0 });
  });
  it('sees a write longer than one variable may be: in the shell and as a file', async () => {
    expect((await pre(sh, 'if printf "%s" "$TOOL_ARGS" | grep -q FORBIDDEN; then echo no; exit 2; fi', long)).blocked.output).toBe('no');
    expect((await pre(sh, 'grep -q FORBIDDEN "$TOOL_ARGS_FILE" && exit 2; exit 0', long)).blocked).toBeTruthy();
    expect((await pre(sh, 'grep -q ELSE "$TOOL_ARGS_FILE" && exit 2; exit 0', long)).blocked).toBe(null);
  });
  it('one that cannot start its program blocks the call instead of letting it through, and the next command runs', async () => {
    const r = await pre(sh, "env | grep -q FORBIDDEN && exit 2; env >/dev/null", long);
    expect(r.blocked.output).toMatch(/could not check this call \(exit 126\)[\s\S]*TOOL_ARGS_FILE/);
    expect((await sh.run('ls -d /tmp; ls /tmp/.chronicle-hook-* 2>/dev/null')).output).toBe('/tmp\n'); // and its file is gone
  });
  it('after a long write a formatter still starts', async () => {
    const r = await runHooks([{ name: 'fmt', event: 'post_tool', command: 'env >/dev/null && echo formatted' }], { event: 'post_tool', toolName: 'write_file', args: long }, sh.run);
    expect(r.notes).toEqual(['[hook "fmt"]\nformatted']);
  });
});

// decision 608: the hooks also run for the Chronicle tools Claude Code, Antigravity and Codex call
describe('hooks on a tool an agent calls', () => {
  it('a call known under two names is matched by either one, once', () => {
    const l = [{ name: 'a', event: 'pre_tool', matcher: 'ask_model', command: 'x' }, { name: 'd', event: 'pre_tool', matcher: 'delegate', command: 'x' }, { name: 'both', event: 'pre_tool', matcher: 'delegate|ask_model', command: 'x' }, { name: 'other', event: 'pre_tool', matcher: 'shell', command: 'x' }];
    expect(hooksFor(l, 'pre_tool', ['delegate', 'ask_model']).map((h) => h.name)).toEqual(['a', 'd', 'both']);
  });
  it('what a post-tool hook prints, its refusal and its failure to run are added to the result', async () => {
    const seen = [];
    const add = (r) => withPostHooks({ ok: true, result: 'saved', display: { path: 'x' } }, [{ name: 'fmt', command: 'x' }], { toolName: 'memory', args: '{}' }, async (script) => (seen.push(script), r()));
    expect(await add(() => ({ exit: 0, output: '' }))).toEqual({ ok: true, result: 'saved', display: { path: 'x' } });
    expect((await add(() => ({ exit: 0, output: 'two lines' }))).result).toBe('saved\n\n[hook "fmt"]\ntwo lines');
    expect((await add(() => ({ exit: 2, output: 'bad' }))).result).toContain('[hook "fmt" exited 2 – treat this as a problem to fix]\nbad');
    expect((await add(() => { throw new Error('Linux is not installed yet.'); })).result).toContain('could not run: Linux is not installed yet.');
    expect(seen[0]).toContain("export TOOL_RESULT='saved'");
  });
});
