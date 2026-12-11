import { describe, it, expect } from 'vitest';
import { applyToolset, toolsetFrom, TOOLSET_PRESETS } from '../../src/toolset.js';

describe('persona toolset', () => {
  const base = { web: true, python: true, files: true, shell: true, skills: [{ name: 'x' }], autonomy: true };
  it('switched-off groups are removed, everything else stays', () => {
    const r = applyToolset(base, { shell: false, skills: false, mcp: false });
    expect(r).toMatchObject({ web: true, python: true, shell: false, skills: [], mcp: false });
    expect(applyToolset(base, undefined)).toBe(base);
  });
  it('presets store only what is off', () => {
    expect(toolsetFrom(TOOLSET_PRESETS.all)).toBeUndefined();
    expect(toolsetFrom(TOOLSET_PRESETS.roleplay)).toMatchObject({ python: false, shell: false, mcp: false });
    expect(toolsetFrom(TOOLSET_PRESETS.roleplay).web).toBeUndefined();
  });
});

import { cleanKit, kitsOf, personaToolset } from '../../src/toolset.js';
describe('tool kits (decision 453)', () => {
  const coder = cleanKit({ id: 'k1', name: 'coder', groups: ['web', 'python', 'files', 'shell', 'nonsense'], off: ['screenshot_page'] });
  const drawing = cleanKit({ id: 'k2', name: ' drawing ', groups: ['image'], on: ['memory', 'bad name!'] });
  const kits = [coder, drawing];
  it('a kit keeps its name, known groups and tool names', () => {
    expect(coder.groups).toEqual(['web', 'python', 'files', 'shell']);
    expect(drawing).toMatchObject({ name: 'drawing', on: ['memory'], off: [] });
    expect(cleanKit({ name: '  ' })).toBeNull();
    expect(cleanKit({ name: 'x' }).id).toMatch(/^kit_/);
  });
  it('without kits the persona keeps its own tools', () => {
    const p = { toolset: { web: false }, toolPicks: { on: ['memory'] } };
    expect(personaToolset(p, kits)).toEqual({ toolset: p.toolset, toolPicks: p.toolPicks, kits: [] });
    // a kit that was deleted is skipped
    expect(personaToolset({ ...p, toolKits: ['gone'] }, kits).toolset).toBe(p.toolset);
  });
  it('kits put their groups together; a tool taken out by one stays out unless another adds it', () => {
    const r = personaToolset({ toolset: { image: false }, toolKits: ['k1', 'k2'] }, kits);
    const on = Object.keys(r.toolset).length;
    expect(r.toolset.web).toBeUndefined(); // on
    expect(r.toolset.image).toBeUndefined();
    expect(r.toolset.browser).toBe(false);
    expect(on).toBeGreaterThan(5);
    expect(r.toolPicks).toEqual({ on: ['memory'], off: ['screenshot_page'] });
    expect(r.kits.map((k) => k.name)).toEqual(['coder', 'drawing']);
    const given = cleanKit({ id: 'k3', name: 'shots', on: ['screenshot_page'] });
    expect(personaToolset({ toolKits: ['k1', 'k3'] }, [...kits, given]).toolPicks).toEqual({ on: ['screenshot_page'] });
    expect(kitsOf({ toolKits: ['k2', 'k1'] }, kits).map((k) => k.id)).toEqual(['k2', 'k1']);
  });
});
