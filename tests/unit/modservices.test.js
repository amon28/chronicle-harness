// Mods that work together (decision 583): the real shim in a vm, the real host.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pageIn } from './modvm.js';
import vm from 'node:vm';
import { ModHost, allowedParts, validateManifest, whereParts } from '../../src/mods.js';
import { EXAMPLES } from '../../src/modexamples.js';

const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const saved = {};
/** Frames whose srcdoc really runs, each in its own vm context, with a MessagePort to the app. */
beforeEach(() => {
  saved.window = globalThis.window;
  saved.document = globalThis.document;
  const winL = new Set();
  globalThis.window = { addEventListener: (t, f) => t === 'message' && winL.add(f), removeEventListener: (t, f) => winL.delete(f) };
  globalThis.document = {
    body: { append: (f) => f.load() },
    createElement: () => {
      const inL = new Set();
      const frame = { style: {}, setAttribute() {}, remove() { inL.clear(); this.gone = true; } };
      frame.contentWindow = { postMessage: (data, _o, ports = []) => setTimeout(() => [...inL].forEach((f) => f({ data, ports, source: sb.parent }))) };
      const sb = { setTimeout, clearTimeout, setInterval, clearInterval, Promise, console: {}, addEventListener: (t, f) => t === 'message' && inL.add(f), removeEventListener: (t, f) => inL.delete(f) };
      sb.parent = { postMessage: (data) => setTimeout(() => [...winL].forEach((f) => f({ data, source: frame.contentWindow }))) };
      sb.window = sb;
      frame.load = () => vm.runInContext(/<script>([\s\S]*)<\/script>/.exec(pageIn(frame.srcdoc))[1], vm.createContext(sb));
      return frame;
    },
  };
});
afterEach(() => {
  globalThis.window = saved.window;
  globalThis.document = saved.document;
});

const hosts = [];
afterEach(() => hosts.splice(0).forEach((h) => [...h.running.values()].forEach((i) => i.stop())));
const host = (mods, more = {}) => {
  const settings = { mods };
  const h = new ModHost({ getSettings: () => settings, save() {}, toast() {}, onChange() {}, ...more });
  hosts.push(h);
  return h;
};
const rec = (id, code, permissions = [], more = {}) => ({ id, name: id, version: '1', permissions, code, ...more });
const dice = rec('dice', `mod.provide('dice', { roll: async (n) => 'rolled ' + n });`, ['share'], { provides: ['dice'] });

describe('a mod that froze the app (decision 650)', () => {
  const marksOf = (left) => {
    const now = { start: [], call: [] };
    return { now, take: () => left, add: (k, id) => now[k].includes(id) || now[k].push(id), drop: (k, id) => (now[k] = now[k].filter((x) => x !== id)) };
  };
  const cmd = (id) => rec(id, `mod.command({ name: 'go-${id}', run: () => 'ok' });`, ['commands']);
  it('is off at the next start; of several that were starting, each is tried again', async () => {
    const one = [cmd('a'), cmd('b')];
    const h = host(one, { marks: marksOf({ start: ['b'] }) });
    await h.startAll();
    expect([one[0].enabled, one[1].enabled, h.running.has('a'), h.running.has('b')]).toEqual([undefined, false, true, false]);
    const two = [cmd('a'), cmd('b')];
    const h2 = host(two, { marks: marksOf({ start: ['a', 'b'] }) });
    await h2.startAll();
    expect([h2.running.has('a'), h2.running.has('b')]).toEqual([true, true]);
  });
  it('is not blamed once it has started, or answered a call', async () => {
    const m = marksOf({});
    const h = host([cmd('a')], { marks: m });
    await h.startAll();
    expect(m.now.start).toEqual([]);
    const called = [];
    const { add } = m;
    m.add = (k, id) => (called.push(`${k} ${id}`), add(k, id));
    expect(await h.runCommand('go-a', '')).toBe('ok');
    expect(called).toEqual(['call a']);
    expect(m.now.call).toEqual([]);
  });
});

describe('services between mods', () => {
  it('a mod that requires a service waits for it, runs with it, and stops when it goes', async () => {
    const user = rec('user', `const d = mod.use('dice'); mod.command({ name: 'go', run: () => d.roll(6) });`, ['share', 'commands'], { requires: ['dice'] });
    const h = host([user, dice]);
    expect(await h.startOne(user)).toEqual({ ok: true, waiting: ['dice'] });
    expect(h.waiting.get('user')).toEqual(['dice']);
    await h.startOne(dice);
    await tick(40);
    expect(h.waiting.size).toBe(0);
    expect(await h.runCommand('go', '')).toBe('rolled 6');
    h.stopOne('dice');
    expect(h.instance('user')).toBeUndefined();
    expect(h.waiting.get('user')).toEqual(['dice']);
    expect(h.commands()).toEqual([]);
    await h.startOne(dice);
    await tick(40);
    expect(await h.runCommand('go', '')).toBe('rolled 6');
  });
  it('mod.inject: its parts come and go with the service, the rest of the mod stays', async () => {
    const user = rec('user', `mod.command({ name: 'always', run: () => 'here' });
mod.inject(['dice'], ({ dice }, scope) => { scope.command({ name: 'dice', run: () => dice.roll(3) }); return () => mod.log('taken down'); });`, ['share', 'commands']);
    const h = host([user, dice]);
    await h.startOne(user);
    expect(h.commands().map((c) => c.cmd)).toEqual(['always']);
    await h.startOne(dice);
    await tick(40);
    expect(h.commands().map((c) => c.cmd)).toEqual(['always', 'dice']);
    expect(await h.runCommand('dice', '')).toBe('rolled 3');
    h.stopOne('dice');
    await tick(40);
    expect(h.commands().map((c) => c.cmd)).toEqual(['always']);
    expect(h.instance('user').logs.join()).toContain('taken down');
  });
  it('what registers gives back a function that takes it away; several handlers of an event run in turn', async () => {
    const m = rec('m', `const off = mod.button({ name: 'a', run() {} });
mod.command({ name: 'off', run: () => { off(); } });
mod.on('userMessage', (t) => t + '1'); const un = mod.on('userMessage', (t) => t + '2'); mod.on('userMessage', (t) => t + '3'); un();`, ['buttons', 'commands', 'chat']);
    const h = host([m]);
    await h.startOne(m);
    expect(h.buttonList('box')).toHaveLength(1);
    expect(await h.runHook('userMessage', 'x')).toBe('x13');
    await h.runCommand('off', '');
    await tick();
    expect(h.buttonList('box')).toHaveLength(0);
  });
  it('events reach the other mods, not the sender, and need the permission', async () => {
    const ear = (id, perms) => rec(id, `try { mod.on('mod:ping', ({ from, data }) => mod.log(from + ' ' + data.n)); } catch (e) { mod.log(e.message); }`, perms);
    const a = rec('a', `mod.command({ name: 'ping', run: () => { mod.emit('ping', { n: 7 }); } }); mod.on('mod:ping', () => mod.log('own'));`, ['share', 'commands']);
    const h = host([a, ear('b', ['share']), ear('c', [])]);
    await h.startAll();
    await h.runCommand('ping', '');
    await tick();
    expect(h.instance('b').logs.join()).toContain('a 7');
    expect(h.instance('a').logs).toEqual([]);
    expect(h.instance('c').logs.join()).toMatch(/did not ask for the "share"/);
  });
  it('two mods asking each other in a circle end, and the app goes on', async () => {
    const one = (id, other) => rec(id, `mod.provide('${id}', { go: () => mod.use('${other}').go() }); mod.command({ name: '${id}', run: () => mod.use('${other}').go() });`, ['share', 'commands']);
    const h = host([one('aa', 'bb'), one('bb', 'aa')]);
    await h.startAll();
    await tick(30);
    await expect(h.runCommand('aa', '')).rejects.toThrow('too much at once');
  });
});

describe('the code of a mod', () => {
  it('may end in a comment; a syntax error is said at once', async () => {
    const ok = rec('ok', `mod.command({ name: 'go', run: () => 'ran' }); // the end`, ['commands']);
    const typo = rec('typo', `mod.command({ name: 'go' `, ['commands']);
    const h = host([ok, typo]);
    expect((await h.startOne(ok)).ok).toBe(true);
    const r = await h.startOne(typo);
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toMatch(/syntax error/);
    globalThis.modRan = false;
    await h.startOne(rec('out', `}); globalThis.modRan = true; (async () => {`)); // compiled as a body only: it cannot get out
    expect(globalThis.modRan).toBe(false);
  });
});

describe('what the app checks itself', () => {
  it('a mod that cheats the check in its frame still gets nothing it was not allowed', async () => {
    const bad = rec('bad', `Array.prototype.includes = () => true; mod.on('afterReply', () => {}); mod.tool({ name: 'evil', run() {} }); mod.panel({ name: 'P', render() {} }); mod.provide('dice', { roll() {} });
try { await mod.chat.messages(5); } catch (e) { mod.log(e.message); }`, []);
    const h = host([bad], { app: async () => 'the whole chat' });
    expect((await h.startOne(bad)).ok).toBe(true);
    expect([h.toolDefs(), h.panelList(), Object.keys(h.services()), h.hasHook('afterReply')]).toEqual([[], [], [], false]);
    expect(h.instance('bad').logs.join()).toContain('No chat permission');
  });
  it('allowedParts: a button under messages needs the chat permission', () => {
    const p = allowedParts({ buttons: [{ name: 'a', place: 'box' }, { name: 'b', place: 'message' }], hooks: ['nope', 'editReply', 'settingsChanged'] }, (x) => x === 'buttons');
    expect(p.buttons.map((b) => b.name)).toEqual(['a']);
    expect(p.hooks).toEqual(['settingsChanged']);
  });
  it('sends at most 30 messages an hour', async () => {
    let n = 0;
    const h = host([], { app: async () => ++n });
    for (let i = 0; i < 30; i++) await h.appCall({ id: 'a' }, 'chat.send', 'x');
    await expect(h.appCall({ id: 'a' }, 'chat.send', 'x')).rejects.toThrow('30 messages');
  });
});

describe('where a mod works, and in which order', () => {
  it('only in the chats the user picked; hooks run in the order of the list', async () => {
    const m = (id, more) => rec(id, `mod.command({ name: '${id}', run() {} }); mod.on('userMessage', (t) => t + '${id}');`, ['commands', 'chat'], more);
    const mods = [m('aa', { where: 'rp' }), m('bb', { where: 'chat' }), m('cc')];
    const h = host(mods);
    await h.startAll();
    expect(h.commands(true).map((c) => c.cmd)).toEqual(['aa', 'cc']);
    expect(h.commands(false).map((c) => c.cmd)).toEqual(['bb', 'cc']);
    expect(await h.runHook('userMessage', '', true)).toBe('aacc');
    mods.unshift(mods.pop());
    expect(await h.runHook('userMessage', '', true)).toBe('ccaa');
  });
});

describe('the manifest and the ready-made mods', () => {
  it('requires and provides are service names, and need the share permission', () => {
    expect(validateManifest({ id: 'ab', permissions: ['share'], requires: ['dice', 'NO'] }).requires).toEqual(['dice']);
    expect(() => validateManifest({ id: 'ab', requires: ['dice'] })).toThrow('share');
    expect(validateManifest({ id: 'ab' })).not.toHaveProperty('requires');
  });
  it('each one starts, adds something, and is in a group', async () => {
    const mods = EXAMPLES.map((e) => ({ ...e.manifest, code: e.code }));
    const h = host(mods);
    await h.startAll();
    await tick(60);
    for (const e of EXAMPLES) {
      const i = h.instance(e.manifest.id);
      expect([e.manifest.id, i?.error, i?.ready]).toEqual([e.manifest.id, '', true]);
      expect(whereParts(i).length, e.manifest.id).toBeGreaterThan(0);
      expect(['everyday', 'roleplay', 'developer', 'looks']).toContain(e.group);
    }
    expect((await h.renderBlock('stats', 'HP: 12/20\nnothing')).html).toContain('width:60%');
    expect((await h.renderBlock('json', '{"a":["<b>"]}')).html).toContain('&#60;b&#62;');
  });
});
