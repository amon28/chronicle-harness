import { describe, it, expect } from 'vitest';
import { ModHost, cleanModSettings, modSettingValue, validateManifest, whereParts } from '../../src/mods.js';
import { themeCss } from '../../src/modtheme.js';
import { EXAMPLES } from '../../src/modexamples.js';

const mod = (id, more = {}) => ({ manifest: { id, name: id, permissions: more.permissions || [] }, ready: true, hooks: [], buttons: [], logs: [], has(p) { return this.manifest.permissions.includes(p); }, ...more });
describe('mods: colours, settings, buttons, model (578)', () => {
  it('a theme is colours and nothing else', () => {
    const css = themeCss({ dark: { bg: '#101010', text: 'red', accent: '#ffffff;} body{display:none', evil: '#000000' }, light: { 'rp-quote': '#123456' } });
    expect(css).toContain('--bg:#101010');
    expect(css).toContain('--rp-quote-def:#123456');
    expect(css).not.toMatch(/red|display|evil|accent/);
    expect(themeCss(null)).toBe('');
  });
  it('settings are cleaned, and a value that does not fit is the default', () => {
    const l = cleanModSettings([{ key: 'a', type: 'switch', default: true }, { key: 'b', type: 'choice', options: ['x', 'y'] }, { key: '__proto__' }, { key: 'a' }, { key: 'c', type: 'choice' }, { key: 'n', type: 'number', default: 3 }]);
    expect(l.map((s) => [s.key, s.default])).toEqual([['a', true], ['b', 'x'], ['n', 3]]);
    expect(modSettingValue(l[1], 'zz')).toBe('x');
    expect(modSettingValue(l[2], 'nope')).toBe(3);
    expect(modSettingValue(l[0], false)).toBe(false);
  });
  it('a button sees the message only when the mod may read the chat', async () => {
    const h = new ModHost({ getSettings: () => ({}) });
    const got = [];
    const invoke = async (k, n, p) => got.push(p.args);
    h.running.set('a', mod('a', { invoke, permissions: ['buttons'], buttons: [{ name: 'x', place: 'box' }] }));
    h.running.set('b', mod('b', { invoke, permissions: ['buttons', 'chat'], buttons: [{ name: 'x', place: 'message' }] }));
    await h.pressButton('a', 'x', { draft: 'secret' });
    await h.pressButton('b', 'x', { text: 'hi' });
    expect(got).toEqual([{}, { text: 'hi' }]);
    expect(h.buttonList('message').map((b) => b.id)).toEqual(['b']);
  });
  it('asks a model at most 30 times an hour', async () => {
    let n = 0;
    const h = new ModHost({ getSettings: () => ({}), ask: async () => ++n });
    for (let i = 0; i < 30; i++) await h.askModel({ id: 'a' }, 'p', '');
    await expect(h.askModel({ id: 'a' }, 'p', '')).rejects.toThrow('30 times');
    expect(await h.askModel({ id: 'b' }, 'p', '')).toBe(31);
  });
  it('editReply changes the text for the next mod too; an empty answer or an error leaves it', async () => {
    const h = new ModHost({ getSettings: () => ({}), toast: () => {} });
    h.running.set('a', mod('a', { hooks: ['editReply'], invoke: async (k, n, p) => p.payload.content + '!' }));
    h.running.set('b', mod('b', { hooks: ['editReply'], invoke: async () => '' }));
    h.running.set('c', mod('c', { hooks: ['editReply'], invoke: async () => { throw new Error('x'); } }));
    h.running.set('d', mod('d', { hooks: ['editReply'], invoke: async (k, n, p) => p.payload.content + '?' }));
    expect(await h.runHook('editReply', { content: 'hi', roleplay: true })).toEqual({ content: 'hi!?', roleplay: true });
  });
  it('says where each part is (582)', () => {
    const l = whereParts(mod('a', { hooks: ['afterReply', 'settingsChanged'], commands: [{ name: 'hack' }], tools: [], panels: [{ name: 'Notes', icon: '📝' }], buttons: [{ name: 'x', label: 'Go', icon: '⚡', place: 'box' }, { name: 'y', label: 'Why', place: 'message', on: 'assistant' }] }));
    expect(l).toEqual(['Button beside the message box (the row of chips under it): ⚡ Go', "Button under each of the assistant's messages: Why", 'Typed in the message box, also in its “/” menu: /hack', "Page at the chat's ⋮ › More › Mod panels: 📝 Notes", 'Works by itself, nothing to tap: afterReply']);
    expect(whereParts({})).toEqual([]);
  });
  it('the ready-made mods ask only for permissions there are', () => {
    for (const e of EXAMPLES) expect(validateManifest(e.manifest).permissions).toEqual(e.manifest.permissions);
  });
});
