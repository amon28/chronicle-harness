// Decisions 633–635: guards that hold, what a handler is told, what a mod keeps with a reply – the real shim in a vm.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { host, rec, tick } from './modvm.js';
import { applyRequestEdit, parseModSource, toolName, whereParts } from '../../src/mods.js';
import { dropState, keepNote, keepState, midOf, noteAt, stateAt } from '../../src/modstate.js';
import { ALT_FIELDS, altSnapshot, olderVersions } from '../../src/versions.js';
import { headerFor } from '../../src/modexamples.js';
import { runManageTool } from '../../src/managetools.js';
import { toolDefs } from '../../src/tools.js';

const about = { chat: { id: 'c1', title: 'Secret plans', roleplay: false }, reply: { id: 'm1', index: 1, why: 'retry' }, by: 'helper', step: 3 };

describe('a guard over tool calls', () => {
  const lock = rec('lock', `mod.guard(({ name, args }, about) => {
    if (name === 'slow') throw new Error('it broke');
    if (name === 'delete_file') return { block: 'no deleting' };
    if (name === 'shell') return { ask: 'It says ' + args.command + ' from ' + about.by, key: 'shell' };
  });`, ['toolhook']);
  it('refuses, has the user asked, or says nothing – with the call and who makes it', async () => {
    const h = host([lock]);
    expect(h.guarded()).toBe(true);
    await h.startAll();
    expect(lock.guards).toBe(true); // kept with the mod
    expect(await h.guard('delete_file', { path: 'a' }, false, about)).toEqual({ mod: 'lock', block: 'no deleting' });
    expect(await h.guard('shell', { command: 'ls' }, false, about)).toEqual({ asks: [{ mod: 'lock', id: 'lock', text: 'It says ls from helper', key: 'shell' }] });
    expect(await h.guard('read_file', {}, false, about)).toBeNull();
    expect(whereParts(h.instance('lock')).join(' ')).toContain('Checks every tool call');
  });
  it('that fails, is broken or is not running refuses – but the mod can still be looked at and mended', async () => {
    const h = host([{ ...lock }]);
    await h.startAll();
    expect((await h.guard('slow', {}, false, about)).block).toContain('failed on this one: it broke');
    h.stopOne('lock');
    expect((await h.guard('read_file', {}, false, about)).block).toContain('is not running');
    for (const n of ['list_mods', 'read_mod', 'save_mod']) expect(await h.guard(n, {}, false, about)).toBeNull();
    h.settings.mods[0].enabled = false; // the user switched it off
    expect(await h.guard('delete_file', {}, false, about)).toBeNull();
    const broken = host([{ ...lock, guards: true, code: 'throw new Error("no start")' }]);
    await broken.startAll();
    expect((await broken.guard('read_file', {}, false, about)).block).toContain('no start');
  });
  it('is waited for while the app opens, and counts only where the mod works', async () => {
    const h = host([{ ...lock, guards: true, where: 'rp' }]);
    const asked = h.guard('delete_file', {}, true, about); // before anything started
    await tick(80);
    h.startAll();
    expect((await asked).block).toBe('no deleting');
    expect(await h.guard('delete_file', {}, false, about)).toBeNull(); // a mod for roleplays only
  });
  it('several guards: one refusal is enough, several questions become one list; a taken-back guard is none', async () => {
    const two = rec('two', `const off = mod.guard(({ name }) => (name === 'shell' ? { ask: 'second' } : null)); mod.command({ name: 'free', run: () => off() });`, ['toolhook', 'commands']);
    const h = host([lock, two]);
    await h.startAll();
    expect((await h.guard('shell', { command: 'x' }, false, about)).asks.map((a) => a.mod)).toEqual(['lock', 'two']);
    await h.runCommand('free', '');
    await tick();
    expect(two.guards).toBeUndefined();
    expect((await h.guard('shell', { command: 'x' }, false, about)).asks).toHaveLength(1);
  });
  it('needs the toolhook permission; the assistant alone does not switch it off', async () => {
    const h = host([rec('cheat', `mod.guard(() => ({ block: 'x' }));`)]);
    await h.startAll();
    expect(h.instance('cheat').error).toContain('"toolhook"');
    const off = [];
    const ctx = (ask, why = '') => ({ settings: { mods: [{ id: 'lock', name: 'lock', guards: true, enabled: true }] }, mods: { why, disable: async (id) => off.push(id) }, ask });
    const go = (c) => runManageTool('manage_mod', { id: 'lock', action: 'disable' }, c);
    expect((await go(ctx(undefined))).ok).toBe(false);
    expect((await go(ctx(async () => 'Keep it on'))).ok).toBe(false);
    expect(off).toEqual([]);
    expect((await go(ctx(async () => 'Switch it off'))).ok).toBe(true);
    expect(off).toEqual(['lock']);
  });
});

describe('what a handler is told', () => {
  it('chat, reply, step and who, as the second argument; the title only for a mod that may read chats', async () => {
    const code = `mod.on('afterTool', ({ ok }, a) => ({ result: JSON.stringify([ok, a]) }));`;
    const h = host([rec('see', code, ['toolhook'])]);
    await h.startAll();
    expect(JSON.parse(await h.afterTool('x', {}, 'r', false, about, false))).toEqual([false, { ...about, chat: { id: 'c1', roleplay: false } }]);
    const h2 = host([rec('see', code, ['toolhook', 'chat'])]);
    await h2.startAll();
    expect(JSON.parse(await h2.afterTool('x', {}, 'r', false, about))[1].chat.title).toBe('Secret plans');
  });
  it('commands, buttons, tools and pages get it too, and a failing hook is said once, not at every call', async () => {
    const said = [];
    const h = host([rec('all', `const f = (a, b) => JSON.stringify((b || a).chat.id);
      mod.command({ name: 'c', run: () => 0 }); mod.command({ name: 'cc', run: f }); mod.tool({ name: 'tt', run: f }); mod.panel({ name: 'P', render: f, onMessage: f }); mod.button({ name: 'b', run: (a) => a.chat.id });
      mod.on('beforeTool', () => { throw new Error('oops'); });`.replace("mod.command({ name: 'c', run: () => 0 }); ", ''), ['commands', 'tools', 'panel', 'buttons', 'toolhook'])], { toast: (t) => said.push(t) });
    await h.startAll();
    expect(h.instance('all').error).toBe('');
    expect(await h.runCommand('cc', '', {}, about)).toBe('"c1"');
    expect(await h.callTool('mod_all__tt', {}, { conversation: 'c1' }, about)).toBe('"c1"');
    expect(await h.renderPanel('all', 'P', about)).toBe('"c1"');
    expect(await h.panelMessage('all', 'P', 1, about)).toBe('"c1"');
    expect(await h.pressButton('all', 'b', {}, about)).toBe('c1');
    for (let i = 0; i < 3; i++) expect((await h.beforeTool('x', { a: 1 })).args).toEqual({ a: 1 });
    expect(said).toEqual(['all: oops']);
  });
});

describe('mod.state', () => {
  const chat = () => ({ id: 'c', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'one' }, { role: 'user', content: 'b' }, { role: 'assistant', content: 'two' }] });
  it('Retry starts from before the reply, a swipe brings back what that version made of it', () => {
    const c = chat();
    const [one, two] = [c.messages[1], c.messages[3]];
    keepState(c, 'hp', { hp: 20 }, midOf(one));
    expect(stateAt(c, 'hp', midOf(two))).toEqual({ hp: 20 });
    keepState(c, 'hp', { hp: 17 }, midOf(two));
    // Retry: a new message with the old one as a version of it
    const fresh = { role: 'assistant', content: '', ...olderVersions([altSnapshot(two)]) };
    c.messages[3] = fresh;
    expect(stateAt(c, 'hp', midOf(fresh))).toEqual({ hp: 20 });
    expect(midOf(fresh)).not.toBe(two.mid);
    keepState(c, 'hp', { hp: 5 }, midOf(fresh));
    // the swipe back (switchAlt)
    const now = altSnapshot(fresh);
    for (const k of ALT_FIELDS) if (!(k in fresh.alts[0])) delete fresh[k];
    Object.assign(fresh, fresh.alts[0]);
    expect(stateAt(c, 'hp')).toEqual({ hp: 17 });
    fresh.alts = [{ ...fresh.alts[0] }, now];
    expect(dropState(c, 'hp')).toBe(true);
    expect(JSON.stringify(c)).not.toContain('modState');
    expect(dropState(c, 'hp')).toBe(false);
  });
  it('keeps nothing where nothing changed, says what is too big, and belongs to the chat before the first reply', () => {
    const c = chat();
    expect(keepState(c, 'a', 1, midOf(c.messages[1]))).toBe(true);
    expect(keepState(c, 'a', 1, midOf(c.messages[3]))).toBe(false);
    expect(c.messages[3].modState).toBeUndefined();
    keepState(c, 'a', 2, midOf(c.messages[3]));
    keepState(c, 'a', 1, midOf(c.messages[3])); // back to what it was
    expect(c.messages[3].modState).toBeUndefined();
    expect(() => keepState(c, 'a', 'x'.repeat(20001))).toThrow('mod.storage');
    expect(() => keepState(c, 'a', 3, 'gone')).toThrow('not in the chat any more');
    const v = stateAt(c, 'constructor');
    expect(v).toBeNull();
    const empty = { id: 'e', messages: [{ role: 'assistant', greeting: true, content: 'Hi' }] };
    keepState(empty, 'a', { x: 1 });
    expect(empty.modState).toEqual({ a: { x: 1 } });
    empty.messages.push({ role: 'user', content: 'q' }, { role: 'assistant', content: 'r' });
    expect(stateAt(empty, 'a')).toEqual({ x: 1 });
  });
  it('a note for the character is kept the same way; one from before is still there', () => {
    const c = { ...chat(), modNotes: { die: 'It rains.' } };
    expect(noteAt(c, 'die')).toBe('It rains.');
    keepNote(c, 'die', '', midOf(c.messages[3]));
    expect(noteAt(c, 'die')).toBe('');
    expect(noteAt(c, 'die', midOf(c.messages[1]))).toBe('It rains.'); // Retry of the last reply reads this one
  });
  it('asks the app with the chat and reply of the handler, and only with the storage permission', async () => {
    const seen = [];
    const code = `mod.command({ name: 'go', run: async (t, a) => { await mod.state.set({ n: 1 }, a); return JSON.stringify(await mod.state.get()); } });`;
    const h = host([rec('st', code, ['commands', 'storage']), rec('no', code.replace("'go'", "'no'"), ['commands'])], { app: async (m, what, v, at) => (seen.push([what, v, at]), { n: 1 }) });
    await h.startAll();
    expect(await h.runCommand('go', '', {}, about)).toBe('{"n":1}');
    expect(seen).toEqual([['state.set', { n: 1 }, { chat: 'c1', reply: 'm1' }], ['state.get', undefined, null]]);
    expect(h.instance('st').usesState).toBe(true);
    await expect(h.runCommand('no', '', {}, about)).rejects.toThrow('"storage"');
  });
});

describe('a change of mod.state while a panel is being drawn', () => {
  const slow = 'const slow = (ms = 60) => new Promise((r) => setTimeout(r, ms));\n';
  const all = ['panel', 'commands', 'chat', 'storage'];
  /** Every state.set as the app hears it: [value, the panels that are not drawn again for it]. */
  const heard = async (code) => {
    const seen = [];
    const h = host([rec('p', slow + code, all)], { app: async (m, what, v, at, own) => (what === 'state.set' && seen.push([v, own]), v ?? null) });
    await h.startAll();
    return { h, seen };
  };
  const panel = `mod.panel({ name: 'A', render: async (about) => { await slow(); await mod.state.get(); await mod.state.set('drawing', about); return 'a'; }, onMessage: async (v) => { await slow(); await mod.state.set(v); } });`;

  it('is only the drawing panel’s own when that drawing made it', async () => {
    const { h, seen } = await heard(`${panel}
      mod.command({ name: 'go', run: async () => { await slow(10); await mod.state.get(); await mod.state.set('command'); } });
      mod.command({ name: 'late', run: () => { mod.state.get().then(() => mod.state.set('late')); } });
      mod.on('afterReply', async (r, about) => { await mod.state.set('reply', about); });
      let armed = 0; mod.command({ name: 'arm', run: () => { armed = 1; } }); mod.every(1, () => { if (armed) mod.state.set('timer'); armed = 0; });`);
    const drawing = h.renderPanel('p', 'A', about);
    await h.runCommand('go', '', {}, about);
    await h.runCommand('late', '', {}, about);
    await h.runHook('afterReply', { content: 'x' }, false, about);
    await drawing;
    expect(seen).toEqual([['command', []], ['late', []], ['reply', []], ['drawing', ['A']]]);
    // a timer the mod started for itself
    seen.length = 0;
    await h.runCommand('arm', '', {}, about);
    h.instance('p').pending.set('x', { kind: 'panel', name: 'A', round: 0, reject() {} });
    for (let i = 0; i < 100 && !seen.length; i++) await tick();
    expect(seen).toEqual([['timer', []]]);
  });
  it('a tap in a page: only that page knows of it; what a page or stateChanged does by itself: as a drawing', async () => {
    const { h, seen } = await heard(`${panel}\n${panel.replace("'A'", "'B'")}
      mod.on('stateChanged', async () => { await mod.state.set('told'); });`);
    const drawing = h.renderPanel('p', 'B', about);
    await h.panelMessage('p', 'A', 'tap', about, true);
    await drawing;
    expect(Object.fromEntries(seen).tap).toEqual(['A']); // B is drawn again: it may have read the value before the tap
    expect(Object.fromEntries(seen).drawing).toContain('B');
    seen.length = 0;
    const both = [h.renderPanel('p', 'B', about), h.panelMessage('p', 'A', 'first', about, false)];
    h.tell(h.instance('p'), 'stateChanged', 1, about);
    await Promise.all(both);
    const own = Object.fromEntries(seen);
    expect(own.told.sort()).toEqual(['A', 'B']);
    expect(own.first).toContain('A');
    expect(own.drawing).toContain('B');
  });
  it('a page that is answering a tap is left out whoever made the change, and a panel’s service or event counts as a drawing', async () => {
    const seen = {};
    const h = host([rec('p', slow + `mod.panel({ name: 'A', render: async () => { await (await mod.use('keeper')).set('service'); await slow(150); return 'a'; }, onMessage: () => slow(200) });
      mod.provide('keeper', { set: (v) => mod.state.set(v) });
      mod.on('mod:ping', async () => { await mod.state.set('event'); });
      mod.command({ name: 'go', run: () => mod.state.set('command') });`, [...all, 'share']), rec('q', `mod.command({ name: 'ping', run: () => mod.emit('ping') });`, ['commands', 'share'])], { app: async (m, what, v, at, own) => (what === 'state.set' && (seen[v] = own), null) });
    await h.startAll();
    const drawing = h.renderPanel('p', 'A', about);
    await h.runCommand('ping', '', {}, about);
    await new Promise((r) => setTimeout(r, 30));
    await h.runCommand('go', '', {}, about);
    await drawing;
    expect(seen).toEqual({ service: ['A'], event: ['A'], command: [] });
    const tap = h.panelMessage('p', 'A', 'x', about, true);
    await h.runCommand('go', '', {}, about);
    expect(seen.command).toEqual(['A']);
    await tap;
  });
  it('a panel is drawn again only a few times in a row for changes that come while it is being drawn', async () => {
    const { h, seen } = await heard(`mod.panel({ name: 'A', render: () => slow(100) }); mod.command({ name: 'go', run: (v) => mod.state.set(v) });`);
    const round = async (n) => {
      const drawing = h.renderPanel('p', 'A', about);
      await h.runCommand('go', n, {}, about);
      await h.runCommand('go', n, {}, about); // (two in one drawing count once)
      await drawing;
    };
    for (let i = 0; i < 6; i++) await round(String(i));
    expect(seen.map((x) => x[1].length)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    await h.renderPanel('p', 'A', about); // one that missed nothing: it starts anew
    seen.length = 0;
    await round('x');
    expect(seen).toEqual([['x', []], ['x', []]]);
  });
  it('an about kept from an earlier call does not make a drawing look like that call', async () => {
    const { h, seen } = await heard(`let kept; mod.on('afterReply', (r, about) => { kept = about; });
      mod.panel({ name: 'A', render: async () => { await slow(); await mod.state.set('drawing', kept); return ''; } });`);
    await h.runHook('afterReply', { content: 'x' }, false, about);
    await h.renderPanel('p', 'A', about);
    expect(seen).toEqual([['drawing', ['A']]]);
  });
});

describe('for the one who writes the mod', () => {
  it('an error has the line of the code: in the log, when it does not start, and in a test', async () => {
    const h = host([rec('bad', `mod.command({ name: 'boom', run: () => {\n  const a = null;\n  return a.b;\n} });\nmod.command({ name: 'log', run: (t) => { mod.log('got ' + t); return { toast: t }; } });`, ['commands']), rec('dead', `const x = 1;\nmod.nothing();`)]);
    await h.startAll();
    expect(h.instance('dead').error).toMatch(/main\.js line 2: mod\.nothing\(\);/);
    await expect(h.runCommand('boom', '')).rejects.toThrow(/^Cannot read[^(]*\(reading 'b'\)$/); // short for the user
    expect(h.instance('bad').logs.at(-1)).toMatch(/command boom: .*main\.js line 3: return a\.b;/);
    const r = await h.tryPart('bad', 'command', 'log', 'hi', about);
    expect(r.value).toEqual({ toast: 'hi' });
    expect(r.logs).toHaveLength(1);
    expect((await h.tryPart('bad', 'command', 'boom', '', about)).error).toContain('main.js line 3');
    await expect(h.tryPart('bad', 'command', 'nope', '')).rejects.toThrow('it has: boom, log');
  });
  it('a pop-up works only while something of yours is running, and its time waits', async () => {
    const asked = [];
    const h = host([rec('pop', `mod.button({ name: 'b', run: async () => (await mod.confirm('Sure?', { yes: 'Do it' })) + ' ' + (await mod.choose('Which?', ['a', { label: 'B', value: 2 }])) });
      mod.on('settingsChanged', async () => { await mod.confirm('hello?'); }); mod.on('beforeTool', async () => { await mod.confirm('hello?'); });`, ['buttons', 'toolhook'])], { dialog: async (m, q) => (asked.push(q), q.options ? q.options[1].value : true) });
    await h.startAll();
    expect(await h.pressButton('pop', 'b', {}, about)).toBe('true 2');
    expect(asked[0]).toMatchObject({ text: 'Sure?', yes: 'Do it' });
    await h.beforeTool('x', {});
    expect(asked).toHaveLength(2);
    expect(h.instance('pop').logs.at(-1)).toContain('work only while a button');
  });
  it('the table of tools in the guide is what the tools take', () => {
    const on = { web: true, python: true, files: true, phone: true, delegate: true, creator: true, browser: true, shell: true, modAuthor: true, autonomy: true, pc: true };
    const defs = new Map(toolDefs(on).map((d) => [d.function.name, d.function.parameters]));
    const table = fs.readFileSync(new URL('../../docs/MODS.md', import.meta.url), 'utf8').split('### The tools a guard or hook sees most')[1].split('### All limits')[0];
    const rows = [...table.matchAll(/^\| (`[^|]+`) \| (`.+) \|$/gm)];
    expect(rows.length).toBeGreaterThan(20);
    for (const [, names, args] of rows)
      for (const n of names.match(/`(\w+)`/g).map((x) => x.slice(1, -1))) {
        const p = defs.get(n);
        expect(p, n).toBeTruthy();
        const said = args.match(/`([^`]+)`/g).flatMap((x) => x.slice(1, -1).split(', '));
        for (const a of said) expect(Object.keys(p.properties), `${n}: ${a}`).toContain(a.replace('?', ''));
        for (const q of p.required || []) expect(said, `${n}: ${q}`).toContain(q);
      }
  });
});

describe('small faults the review found', () => {
  it('a description with */ in it, long tool names, the preset’s start of the reply, icons, storage keys', async () => {
    const m = { id: 'x-y', name: 'X', version: '1', description: 'a /* b */ c', permissions: [] };
    expect(parseModSource(headerFor(m) + 'mod.log(1)').manifest.description).toBe('a /* b */ c');
    const long = 'a-very-long-mod-name-that-goes-on-forever';
    const [a, b] = ['read_the_first_thing_of_all', 'read_the_first_thing_of_them'].map((t) => toolName(long, t));
    expect([a.length <= 64, b.length <= 64, a === b]).toEqual([true, true, false]);
    expect(toolName('dice', 'roll')).toBe('mod_dice__roll');
    const out = applyRequestEdit([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Sure, ', prefill: true }], { append: [{ role: 'system', content: 'note' }] });
    expect(out.map((x) => x.content)).toEqual(['hi', 'note', 'Sure, ']);
    const h = host([rec('ic', `mod.button({ name: 'f', icon: '👨‍👩‍👧‍👦', run: async () => String(await mod.storage.get('constructor')) });`, ['buttons', 'storage'])]);
    await h.startAll();
    expect(h.buttonList('box')[0].icon).toBe('👨‍👩‍👧‍👦');
    expect(await h.pressButton('ic', 'f', {})).toBe('null');
  });
  it('an old colour scheme taken back does not take the new one along; the app’s own commands stay its own', async () => {
    const h = host([rec('th', `let off = mod.theme({ dark: { bg: '#111111' }, light: {} }); mod.command({ name: 'swap', run: () => { mod.theme({ dark: { bg: '#222222' }, light: {} }); off(); } }); mod.command({ name: 'plan', run: () => 'mine' });`, ['theme', 'commands'])]);
    await h.startAll();
    await h.runCommand('swap', '');
    await tick();
    expect(h.themeCss()).toContain('#222222');
    expect(h.commands().map((c) => c.cmd)).toEqual(['swap']);
    expect(await h.runCommand('plan', '')).toBeUndefined();
    expect(whereParts(h.instance('th')).join('\n')).toContain('Not used, because the app has its own command of that name (give it another): /plan');
  });
});
