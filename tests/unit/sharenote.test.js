import { describe, it, expect } from 'vitest';
import { skippedNote } from '../../src/sharenote.js';

describe('shared files that could not be taken over (decision 606)', () => {
  it('are named with the reason', () => {
    expect(skippedNote([{ name: 'film.zip', why: 'more than 40 MB' }, { name: 'a.pdf' }])).toBe('Not taken over: film.zip (more than 40 MB), a.pdf (could not be read)');
    expect(skippedNote(Array.from({ length: 7 }, (_, i) => ({ name: `f${i}`, why: 'x' })))).toMatch(/f4 \(x\) and 2 more$/);
  });
  it('nothing skipped (also from an older app): nothing said', () => {
    expect(skippedNote([])).toBe('');
    expect(skippedNote(undefined)).toBe('');
  });
});
