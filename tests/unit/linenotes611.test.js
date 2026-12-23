import { describe, it, expect } from 'vitest';
import { lineSpots, noteAt, notesMessage, withNote } from '../../src/linenotes.js';
import { collapseDiff, lineDiff } from '../../src/diff.js';

describe('comments on lines of a diff (decision 611)', () => {
  const a = Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join('\n');
  const ops = collapseDiff(lineDiff(a, a.replace('l8\n', 'new\n')), 1);
  it('knows the line in the file each row stands for', () => {
    expect(lineSpots(ops)).toEqual([null, { line: 7, t: ' ', text: 'l7' }, { line: 8, t: '-', text: 'l8' }, { line: 8, t: '+', text: 'new' }, { line: 9, t: ' ', text: 'l9' }, null]);
  });
  it('one comment per line, changed or taken out, and all of them as one message', () => {
    const s = (path, i) => ({ path, ...lineSpots(ops)[i] });
    let l = withNote([], s('b.js', 3), ' why not `old`? ');
    l = withNote(l, s('b.js', 1), 'first\nand more');
    l = withNote(l, s('a.js', 2), 'keep this');
    l = withNote(l, s('b.js', 3), 'why?');
    expect(l).toHaveLength(3);
    expect(noteAt(l, s('b.js', 3)).note).toBe('why?');
    expect(noteAt(l, s('b.js', 2))).toBeNull(); // the removed line 8 is another one
    expect(notesMessage(l)).toBe('My comments on your changes:\n\na.js\n- line 8 (removed): `l8`\n  keep this\n\nb.js\n- line 7: `l7`\n  first\n  and more\n- line 8: `new`\n  why?');
    l = withNote(l, s('b.js', 3), '  ');
    expect(l).toHaveLength(2);
    expect(notesMessage([{ path: 'n.md', line: 1, t: '+', text: 'a `b`', note: 'x' }], { where: 'the phone folder “Notes”' })).toContain('My comment on your changes in the phone folder “Notes”:\n\nn.md\n- line 1: `` a `b` ``');
  });
});
