// Decision 636: the ready-made mods for developers – Read before edit, Checked commits, Shorter results – as they run.
import { describe, expect, it } from 'vitest';
import { host, rec } from './modvm.js';
import { EXAMPLES } from '../../src/modexamples.js';
import { whereParts } from '../../src/mods.js';
import { keepState, midOf, stateAt } from '../../src/modstate.js';

const EV = (exit) => `\n[surface=shell ok=${exit ? 0 : 1} bytes=1 ms=2 exit=${exit} proof=x]`;
/** The mod over a chat: tool(name, args, result) = what the app does around a call → the block, the question or the result. */
async function chat(id) {
  const e = EXAMPLES.find((x) => x.manifest.id === id);
  const conv = { id: 'c', messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: '' }] };
  const h = host([rec(id, e.code, e.manifest.permissions)], { app: async (m, what, v, at) => (what === 'state.get' ? stateAt(conv, m.id, at?.reply) : keepState(conv, m.id, v, at?.reply)) });
  await h.startAll();
  expect(h.instance(id).error).toBe('');
  const tool = async (name, args, result = 'done', { by = 'main', ok = true } = {}) => {
    const about = { chat: { id: 'c' }, reply: { id: midOf(conv.messages.at(-1)) }, by };
    const g = await h.guard(name, args, false, about);
    if (g?.block) return `BLOCK ${g.block}`;
    if (g?.asks) return `ASK ${g.asks[0].text}`;
    return h.afterTool(name, args, result, false, about, ok);
  };
  return { tool, conv, h, set: (key, v) => ((h.settings.modPrefs ||= {})[id] = { ...h.settings.modPrefs[id], [key]: v }) };
}

describe('Read before edit', () => {
  it('a file has to be read, or written, in this chat before it is changed', async () => {
    const { tool } = await chat('read-first');
    const edit = (path) => tool('edit_file', { path, old_text: 'a', new_text: 'b' });
    expect(await edit('src/a.js')).toBe('BLOCK read src/a.js first (read_file), then make the change');
    // two reads side by side: both are noted
    await Promise.all([tool('read_file', { path: '/workspace/src/a.js' }), tool('read_file', { path: './b.js' })]);
    expect(await edit('src/a.js')).toBe('done');
    expect(await edit('b.js')).toBe('done');
    await tool('write_file', { path: 'new.js', content: '1' });
    expect(await edit('new.js')).toBe('done');
    await tool('read_file', { path: 'gone.js' }, 'Error: Not found', { ok: false });
    expect(await edit('gone.js')).toMatch(/^BLOCK/);
    await tool('shell', { command: "cd /workspace && cat 'c.js' d.js | head -5" });
    expect(await edit('d.js')).toBe('done');
    // reading is never held up, nor are other tools
    expect(await tool('grep_files', { pattern: 'x' })).toBe('done');
  });
  it('a patch, the PC, a helper’s own reading, and Retry', async () => {
    const { tool, conv } = await chat('read-first');
    const patch = '*** Begin Patch\n*** Add File: n.js\n+1\n*** Update File: a.js\n@@\n-1\n+2\n*** End Patch';
    expect(await tool('apply_patch', { patch })).toContain('BLOCK read a.js first');
    await tool('read_file', { path: 'a.js' }, 'x', { by: 'helper' });
    expect(await tool('apply_patch', { patch })).toContain('BLOCK');
    expect(await tool('apply_patch', { patch }, 'ok', { by: 'helper' })).toBe('ok');
    await tool('read_file', { path: 'a.js' });
    expect(await tool('apply_patch', { patch })).toBe('done');
    expect(await tool('edit_file', { path: 'n.js' })).toBe('done');
    expect(await tool('pc_edit', { path: 'C:\\x\\a.js' })).toBe('BLOCK read C:/x/a.js first (pc_read), then make the change');
    await tool('pc_read', { path: 'C:\\x\\a.js' });
    expect(await tool('pc_edit', { path: 'C:/x/a.js' })).toBe('done');
    conv.messages[1] = { role: 'assistant', content: '' }; // Retry: nothing was read yet
    expect(await tool('edit_file', { path: 'a.js' })).toMatch(/^BLOCK/);
  });
});

describe('Checked commits', () => {
  const sh = (c) => (command, exit = 0, out = 'ok') => c.tool('shell', { command }, out + EV(exit));
  it('holds a commit from a change until a check passes', async () => {
    const c = await chat('checked-commit');
    const run = sh(c);
    expect(await run('git commit -m "yours"')).toContain('ok'); // nothing was changed here
    await c.tool('edit_file', { path: 'README.md' });
    expect(await run('git add -A && git commit -m docs')).toContain('ok'); // notes need no check
    await c.tool('edit_file', { path: 'a.js' });
    expect(await run('git add -A; git commit -m x')).toContain('BLOCK files changed and no check ran since');
    expect(await run('git -C app push origin main')).toContain('BLOCK');
    expect(await run('git status')).toContain('ok');
    await run('npm test', 1);
    expect(await run('git commit -am x')).toContain('BLOCK the last check failed (npm test)');
    await run('npm test');
    expect(await run('git commit -am x')).toContain('ok');
    await c.tool('apply_patch', { patch: '*** Begin Patch\n*** Update File: a.js\n@@' });
    expect(await run('git commit -am x')).toContain('BLOCK');
  });
  it('a check in the same command counts only where its failure would stop the commit', async () => {
    const c = await chat('checked-commit');
    const run = sh(c);
    await c.tool('write_file', { path: 'a.js' });
    expect(await run('npm test; git commit -am x')).toContain('BLOCK');
    expect(await run('npm test | tail -3 && git commit -am x')).toContain('BLOCK');
    expect(await run('echo hi && git commit -am x')).toContain('BLOCK');
    expect(await run('npm test && git add -A && git commit -am x')).toContain('ok');
  });
  it('a hidden exit code, a check that still runs, and asking instead of refusing', async () => {
    const c = await chat('checked-commit');
    const run = sh(c);
    await c.tool('write_file', { path: 'a.js' });
    await run('npm test 2>&1 | tail -5', 0, 'Tests  2 failed | 10 passed');
    expect(await run('git commit -am x')).toContain('the last check failed');
    await run('npm test 2>&1 | tail -5', 0, 'Tests  12 passed, 0 failed');
    expect(await run('git commit -am x')).toContain('ok');
    await c.tool('write_file', { path: 'a.js' });
    await c.tool('shell', { command: 'npm test' }, 'still running\n[surface=shell ok=1 bytes=1 ms=2 job=job_1]');
    expect(await run('git commit -am x')).toContain('the check has not finished yet (npm test)');
    await c.tool('shell_job', { action: 'wait', job_id: 'job_1' }, 'done' + EV(1));
    c.set('when', 'Ask me');
    expect(await run('git commit -am x')).toBe('ASK The last check failed (npm test).');
    c.set('push', false);
    expect(await run('git push')).toContain('ok');
  });
});

describe('Shorter results', () => {
  it('keeps the start, the end, errors and the app’s own last line; files that are read stay whole', async () => {
    const c = await chat('short-results');
    const long = ['START', ...Array.from({ length: 900 }, (_, i) => `line ${i} of the build output`), 'Error: cannot find module "x"', ...Array.from({ length: 900 }, (_, i) => `more ${i} of it`), 'END'].join('\n') + EV(1);
    const r = await c.tool('shell', { command: 'make' }, long);
    expect(r.length).toBeLessThan(4600);
    for (const t of ['START', 'Error: cannot find module "x"', 'END', 'characters left out by the mod', 'exit=1 proof=x]']) expect(r).toContain(t);
    expect(await c.tool('read_file', { path: 'a' }, long)).toBe(long);
    expect(await c.tool('mcp_docs_search', {}, long)).not.toBe(long);
    expect(await c.tool('shell', {}, 'short')).toBe('short');
    expect(c.h.instance('short-results').status).toMatch(/^✂ ~\d+(\.\d)?K tokens$/);
  });
  it('repeated lines, colours and progress bars go; where the full text was saved stays', async () => {
    const c = await chat('short-results');
    const noisy = `\x1b[32mgreen\x1b[0m\n${'10%\r20%\r100% done\n'}${'waiting for the server\n'.repeat(400)}ready` + EV(0);
    expect(await c.tool('shell', {}, noisy)).toBe('green\n100% done\nwaiting for the server\n(the line above 399 more times)\nready' + EV(0));
    const spilled = `${'abc def\nghi jkl\n'.repeat(400)}… [9000 chars not shown. The full output is saved in .out/shell-1.txt – read parts of it] …\n${'x y\nz w\n'.repeat(400)}` + EV(0);
    expect(await c.tool('shell', {}, spilled)).toContain('saved in .out/shell-1.txt');
  });
});

describe('a theme says what it left out (decision 638)', () => {
  it('a gradient, a key that is no colour and a wrong shape are named, in the log and in the answer to the install', async () => {
    const h = host([rec('rgb', `mod.theme({ dark: { bg: 'linear-gradient(red, blue)', accent: '#ff00aa', glow: '#ffffff' }, bg: '#000000' });`, ['theme'])]);
    await h.startAll();
    const i = h.instance('rgb');
    expect(h.themeCss()).toContain('--accent:#ff00aa');
    const said = whereParts(i).join('\n');
    for (const s of ['dark.bg is "linear-gradient(red, blue)", and only one colour as #rrggbb works', 'dark.glow is no colour of the app', '"bg" is not used']) {
      expect(said).toContain(s);
      expect(i.logs.join('\n')).toContain(s);
    }
    const ok = host([rec('fine', `mod.theme({ dark: { bg: '#101010' }, light: null });`, ['theme'])]);
    await ok.startAll();
    expect(whereParts(ok.instance('fine'))).toEqual(['Colours of the whole app, in the dark look only']);
  });
});
