// A reply being written: where its finished part ends. The single pass must cut exactly where a search back from the end does.
import { describe, expect, it, vi } from 'vitest';
import { finishedUpTo } from '../../src/streamcut.js';

const fences = (s) => (s.match(/^\s*(```|~~~)/gm) || []).length;
const dollars = (s) => (s.match(/\$\$/g) || []).length;
/** Back from the newest blank line, counting all before it anew: slow in an open code box, and easy to see that it is right. */
function backwards(text, from) {
  for (let i = text.lastIndexOf('\n\n'); i > from; i = text.lastIndexOf('\n\n', i - 1)) {
    const head = text.slice(from, i);
    if (fences(head) % 2 === 0 && dollars(head) % 2 === 0) return i + 2;
  }
  return from;
}

describe.each([['in the app', finishedUpTo], ['in this test', backwards]])('the finished part, the search %s', (_name, find) => {
  const cut = (text, from = 0) => text.slice(from, find(text, from));
  it('ends behind the newest blank line outside code and maths', () => {
    expect(cut('one\n\ntwo\n\nthr')).toBe('one\n\ntwo\n\n');
    expect(cut('one\n\n```js\na\n\nb\n\nc')).toBe('one\n\n');
    expect(cut('one\n\n```js\na\n\nb\n```\n\nc')).toBe('one\n\n```js\na\n\nb\n```\n\n');
    expect(cut('one\n\n$$\na\n\nb')).toBe('one\n\n');
    expect(cut('no blank line yet')).toBe('');
    expect(cut('')).toBe('');
    expect(cut('one\n\ntwo\n\nthree', 5)).toBe('two\n\n');
    expect(cut('one\n\n```\na\n\nb', 5)).toBe('');
  });
});

describe('both ways', () => {
  // a small generator, so that a failure can be run again
  let s = 7;
  const rnd = (n) => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0), (s >>> 8) % n);
  const BITS = ['\n', '\n', '\n\n', '\n\n\n', '```', '```js\n', '~~~', '````', '$$', '$', '$$$', ' ', '   ', '\t', '\r\n', 'a', 'word ', '`', '- ', '> '];
  it('cut 200,000 random texts in the same place, from the start and from a place reached before', () => {
    let inBox = 0;
    for (let n = 0; n < 200_000; n++) {
      let text = '';
      for (let i = rnd(24); i >= 0; i--) text += BITS[rnd(BITS.length)];
      const from = rnd(3) ? 0 : rnd(text.length + 1);
      const a = finishedUpTo(text, from);
      const b = backwards(text, from);
      if (a !== b) expect({ text, from, cut: a }).toEqual({ text, from, cut: b });
      if (a === from && text.indexOf('\n\n', from + 1) > 0) inBox++;
    }
    expect(inBox).toBeGreaterThan(5000); // (many had a blank line, but only inside code or maths)
  }, 60_000);
  it('in an open code box the text is read once, not again for every blank line', () => {
    const text = '```js\n' + 'const a = 1;\n\n'.repeat(1000);
    const read = (find) => {
      const match = vi.spyOn(String.prototype, 'match');
      find(text, 0);
      const n = match.mock.contexts.reduce((sum, t) => sum + String(t).length, 0);
      match.mockRestore();
      return n;
    };
    expect(read(finishedUpTo)).toBeLessThanOrEqual(text.length * 2); // for the fences, and for the $$
    expect(read(backwards)).toBeGreaterThan(text.length * 500);
  });
});
