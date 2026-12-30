import { describe, expect, it } from 'vitest';
import { paragraphsOf, soonUpto } from '../../src/readsoon.js';
import { madeUp, random, readAsWritten } from './voicereplies.js';

describe('a narrator begins before the paragraph is finished', () => {
  const soon = (t) => t.slice(0, soonUpto(t));
  it('the sentences before the first quote, and no further', () => {
    expect(soon('She waits. The rain falls. "Come')).toBe('She waits. The rain falls. ');
    expect(soon('She waits. The rain')).toBe('She waits. ');
    expect(soon('She waits')).toBe('');
    expect(soon('"Come in," she says. She waits. ')).toBe('');
    expect(soon('A paragraph.\nShe waits. “Come')).toBe('A paragraph.\nShe waits. ');
  });
  it('not where the words could still be read in another way', () => {
    for (const t of ['_She waits. Nobody', '![Mira](imagine: Mira. Rain', 'So. [the map. Torn', '<!-- a note. Not', String.raw`So \(a. b`, 'Then $x = 1. y', 'See `x. y', 'Mira: a name. No', '```\ncode. more']) expect(soon(t)).toBe('');
    expect(soon('*She waits. Nobody comes')).toBe('');
    expect(soon('*She waits. Nobody comes.* Rain')).toBe('*She waits. Nobody comes.* ');
  });
  it('a code block is not begun before its last line is done', () => {
    const t = 'She waits.\n```\ncode. more.\n```';
    expect(t.slice(0, paragraphsOf(t))).toBe('She waits.\n');
    expect(soon(t)).toBe('She waits.\n');
    expect(soon(t + '\nDr. Voss')).toBe(t + '\nDr. ');
  });
  // what is said cannot be taken back: each word once, in the voice it has when the finished reply is read
  for (const opts of [{}, { skipActions: true }, { dialogueOnly: true }])
    it(`says the same words in the same voices as the finished reply, ${JSON.stringify(opts)}`, () => {
      const rnd = random(7);
      let before = 0;
      let now = 0;
      for (let k = 0; k < 1500; k++) {
        const full = madeUp(rnd);
        const step = 1 + rnd(9);
        const a = readAsWritten(full, paragraphsOf, step, opts);
        const b = readAsWritten(full, soonUpto, step, opts);
        const all = readAsWritten(full, () => 0, step, opts); // read once it is complete
        expect(a.said, full).toEqual(all.said);
        expect(b.said, full).toEqual(all.said);
        before += a.first;
        now += b.first;
      }
      if (opts.dialogueOnly) expect(now).toBe(before);
      else expect(now).toBeLessThan(before * 0.85);
    }, 60000);
});
