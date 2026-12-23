import { readFileSync } from 'node:fs';
// The built-in skills keep up with the tools (decision 580): a new tool must be named in one of them.
import { describe, it, expect } from 'vitest';
import { BUILTIN_SKILLS, addBuiltinSkills, newerBuiltin, runSkillTool, useNewerBuiltin } from '../../src/skills.js';
import { ccSkill } from '../../src/ccskills.js';
import { TOOL_LABELS, runTool } from '../../src/tools.js';
import { ON_DEMAND, LEAN_DEMAND } from '../../src/deferred.js';

// not tools an agent picks: the old name of a tool in saved chats, and the label for Claude Code's own steps
const NOT_OFFERED = new Set(['send_voice', 'agent_tool']);
const text = BUILTIN_SKILLS.map((k) => k.instructions).join('\n');
const named = (n) => new RegExp(`\`${n}\\b`).test(text) || new RegExp(`\\*\\*${n}\\*\\*`).test(text);

describe('built-in skills', () => {
  it('name every tool the app has', () => {
    const tools = [...new Set([...Object.keys(TOOL_LABELS), ...ON_DEMAND, ...LEAN_DEMAND])].filter((n) => !NOT_OFFERED.has(n));
    expect(tools.length).toBeGreaterThan(70);
    // a tool listed here: say in docs/PLAYBOOK.md when to use it (or in HARNESS.md how it behaves)
    expect(tools.filter((n) => !named(n))).toEqual([]);
  });
  it('do not name pc_ tools the app does not have', () => {
    const pc = [...new Set(text.match(/`pc_[a-z]+/g).map((s) => s.slice(1)))];
    expect(pc.filter((n) => !TOOL_LABELS[n])).toEqual([]);
  });
  it('a copy from an older app gets the new text and summary, one the user edited is kept', () => {
    const settings = { agentSkills: [], seenBuiltinSkills: [] };
    addBuiltinSkills(settings);
    const [mods, harness] = settings.agentSkills;
    const now = harness.instructions;
    // the hash a copy of an older text carries: made by adding that text
    const old = { ...BUILTIN_SKILLS[1] };
    BUILTIN_SKILLS[1].instructions = 'older text';
    BUILTIN_SKILLS[1].description = 'older summary';
    addBuiltinSkills(settings);
    expect(harness.instructions).toBe('older text');
    Object.assign(BUILTIN_SKILLS[1], old);
    mods.instructions = 'my own text';
    addBuiltinSkills(settings);
    expect(harness.instructions).toBe(now);
    expect(harness.description).toBe(old.description);
    expect(mods.instructions).toBe('my own text');
  });
  it('a skill too long to give whole lists its sections, each at its line in the saved copy', async () => {
    const settings = { agentSkills: [], seenBuiltinSkills: [], prefs: {} };
    addBuiltinSkills(settings);
    const workspace = { files: {} };
    const r = await runTool({ name: 'use_skill', arguments: JSON.stringify({ name: 'chronicle-harness' }) }, { settings, workspace, enabled: { skills: settings.agentSkills } });
    expect(r.ok).toBe(true);
    const path = Object.keys(workspace.files).find((p) => p.startsWith('.out/'));
    const line = Number(/(\d+): The user's computer/.exec(r.result)?.[1]);
    const saved = workspace.files[path];
    const full = typeof saved.data === 'string' ? saved.data : new TextDecoder().decode(saved.data ?? saved.bytes ?? saved);
    expect(full.split('\n')[line - 1]).toMatch(/^## The user's computer/);
    // a short one comes whole, without a list
    const short = await runTool({ name: 'use_skill', arguments: JSON.stringify({ name: 'chronicle-playbook' }) }, { settings, workspace, enabled: { skills: settings.agentSkills } });
    expect(short.result).toContain('## Finishing');
    expect(short.result).not.toContain('not shown');
  });
});

describe('a built-in guide does not stay behind (decision 638)', () => {
  const b = BUILTIN_SKILLS[0];
  const now = b.instructions;
  const update = (touch) => {
    const s = {};
    b.instructions = 'Mods cannot change the screens.\n';
    try {
      addBuiltinSkills(s);
      touch(s.agentSkills[0]);
    } finally {
      b.instructions = now;
    }
    addBuiltinSkills(s);
    return s.agentSkills[0];
  };
  it('saved without a change, or from an app that kept no hash: updated', () => {
    expect(update((k) => Object.assign(k, { instructions: k.instructions.trim(), updatedAt: k.updatedAt + 60000 })).instructions).toBe(now);
    expect(update((k) => delete k.builtinHash).instructions).toBe(now);
  });
  it('edited: kept, and the assistant gets the current text next to it, in Claude Code too, until you take the new one', async () => {
    for (const touch of [(k) => (k.instructions += 'My rule.'), (k) => (Object.assign(k, { instructions: k.instructions + 'My rule.', updatedAt: k.createdAt + 60000 }), delete k.builtinHash)]) {
      const k = update(touch);
      expect(k.instructions).toBe('Mods cannot change the screens.\nMy rule.');
      const cc = await ccSkill(k);
      expect(cc.files.find((f) => f.path === 'CURRENT.md').text).toBe(now);
      expect(cc.files[0].text).toContain('comes from an older version of the app');
      expect(cc.files[0].text).toContain('My rule.');
      const w = { id: 'c', files: {} };
      const r = await runSkillTool('use_skill', { name: k.name }, { settings: { agentSkills: [k] }, workspace: w });
      expect(r.result).toMatch(/older version of the app[\s\S]*My rule\.[\s\S]*skills\/chronicle-mods\/CURRENT\.md/);
      expect(k.files).toEqual({}); // the copy itself is as you left it
      useNewerBuiltin(k);
      expect([k.instructions, newerBuiltin(k)]).toEqual([now, null]);
      expect((await ccSkill(k)).files.map((f) => f.path)).toEqual(['SKILL.md']);
    }
  });
  it('the guide of 9 November, from before the app kept a hash: updated whatever else the copy says (decision 640)', () => {
    const old = readFileSync('tests/fixtures/mods-guide-2026-11-09.md', 'utf8');
    const copy = (more) => ({ id: 'a', name: b.name, description: 'x', instructions: old, files: {}, enabled: true, source: 'builtin', createdAt: 1, updatedAt: 1, ...more });
    for (const more of [{}, { updatedAt: 99999999 }, { instructions: old.trim(), updatedAt: 99999999 }, { source: 'user' }, { builtinHash: 'zzz' }]) {
      const s = { agentSkills: [copy(more)], seenBuiltinSkills: BUILTIN_SKILLS.map((x) => x.name) };
      expect(addBuiltinSkills(s)).toBe(true);
      expect([s.agentSkills.length, s.agentSkills[0].instructions, s.agentSkills[0].description, s.agentSkills[0].source]).toEqual([1, now, b.description, 'builtin']);
      expect(addBuiltinSkills(s)).toBe(false);
    }
    // a skill of your own with that name is left alone
    const mine = { agentSkills: [copy({ source: 'user', instructions: 'Mine.' })], seenBuiltinSkills: [b.name] };
    addBuiltinSkills(mine);
    expect(mine.agentSkills[0].instructions).toBe('Mine.');
  });
  it('an edit of the current text is not called old', () => {
    const s = {};
    addBuiltinSkills(s);
    s.agentSkills[0].instructions += 'x';
    expect(newerBuiltin(s.agentSkills[0])).toBe(null);
    expect(newerBuiltin({ source: 'user', name: b.name, instructions: 'x' })).toBe(null);
  });
});
