import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILTIN_PERSONAS, addNewBuiltins } from '../../src/personas.js';

const old = readFileSync('tests/fixtures/mod-builder-prompt-2026-11-09.txt', 'utf8');
const b = BUILTIN_PERSONAS.find((x) => x.id === 'mod-builder');
const phone = (more = {}) => ({ personas: [{ ...b, builtin: true, prompt: old, name: 'My builder', model: 'm1', ...more }], seenBuiltins: BUILTIN_PERSONAS.map((x) => x.id) });

describe('built-in assistants are updated (decision 641)', () => {
  it('the Mod Builder of 9 November gets the current prompt; name and model stay; done once', () => {
    const s = phone();
    expect(addNewBuiltins(s)).toBe(true);
    expect(s.personas).toHaveLength(1);
    expect([s.personas[0].prompt, s.personas[0].name, s.personas[0].model]).toEqual([b.prompt, 'My builder', 'm1']);
    expect(addNewBuiltins(s)).toBe(false);
  });
  it('a prompt you changed is kept', () => {
    const s = phone({ prompt: old + '\nAlways answer in rhymes.' });
    addNewBuiltins(s);
    expect(s.personas[0].prompt).toMatch(/rhymes\.$/);
  });
  it('a later change of any built-in prompt arrives without being listed', () => {
    const s = { personas: [], seenBuiltins: [] };
    addNewBuiltins(s);
    const g = BUILTIN_PERSONAS.find((x) => x.id === 'general');
    const now = g.prompt;
    g.prompt = 'A newer prompt.';
    try {
      expect(addNewBuiltins(s)).toBe(true);
      expect(s.personas.find((p) => p.id === 'general').prompt).toBe('A newer prompt.');
    } finally {
      g.prompt = now;
    }
  });
});
