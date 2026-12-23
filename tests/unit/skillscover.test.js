// The built-in skills keep up with the tools (decision 580): a new tool must be named in one of them.
import { describe, it, expect } from 'vitest';
import { BUILTIN_SKILLS, addBuiltinSkills } from '../../src/skills.js';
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
