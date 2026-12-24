import { describe, it, expect } from 'vitest';
import { visibleMemories } from '../../src/memory.js';
import { parseSkillMd, skillToMd } from '../../src/skills.js';

describe('decision 650', () => {
  it('a skill description with a quoted word survives Export then Import', () => {
    const description = 'Fill forms. Use when asked to "fill in"';
    const back = parseSkillMd(skillToMd({ name: 'pdf-forms', description, instructions: 'Do it.' }));
    expect(back.description).toBe(description);
  });
  it('a memory you wrote for a character is known in every roleplay with it; a learned one only in its own', () => {
    const m = [
      { id: 'a', text: 'mine', scope: 'p', source: 'manual' },
      { id: 'b', text: 'learned here', scope: 'p', source: 'learned', conv: 'c1' },
      { id: 'c', text: 'learned there', scope: 'p', source: 'learned', conv: 'c2' },
      { id: 'd', text: 'learned as an assistant', scope: 'p', source: 'learned' },
      { id: 'e', text: 'another one', scope: 'q', source: 'manual' },
    ];
    expect(visibleMemories(m, 'p', 'c1', true).map((x) => x.id)).toEqual(['a', 'b']);
    expect(visibleMemories(m, 'p', 'c1', false).map((x) => x.id)).toEqual(['a', 'd']);
  });
});
