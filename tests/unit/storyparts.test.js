import { describe, expect, it } from 'vitest';
import { llamaMessages, setModelSettings, textModelById } from '../../src/ondevice.js';
import { P } from '../../src/prompts.js';
import { phoneStoryRoom, storyParts } from '../../src/storyparts.js';

const lines = (n, size) => Array.from({ length: n }, (_, i) => ({ end: i + 1, text: `<${i}>${'x'.repeat(size)}` }));

describe('the story memory in parts', () => {
  it('cuts between messages, and says how far each part goes', () => {
    const parts = storyParts(lines(10, 1000), 3100);
    expect(parts.map((p) => p.upto)).toEqual([3, 6, 9, 10]);
    expect(parts.map((p) => p.text).join('\n\n')).toBe(lines(10, 1000).map((l) => l.text).join('\n\n'));
    expect(storyParts([], 3000)).toEqual([]);
  });
  it('a message longer than a part is read in pieces, and counts with its last', () => {
    const parts = storyParts([{ end: 1, text: 'a' }, { end: 2, text: 'b'.repeat(4500) }, { end: 3, text: 'c' }], 2000);
    expect(parts.map((p) => p.upto)).toEqual([1, null, null, 3]);
    expect(parts.map((p) => p.text).join('').replaceAll('\n', '')).toBe('a' + 'b'.repeat(4500) + 'c');
    expect(parts[1].rest).toHaveLength(2500);
  });
  it('what a phone model is given fits, at every chat length', () => {
    const m = textModelById('k2-horizon-3.7b');
    for (const maxOut of [0, 1024, 2048])
      for (const ctx of [2048, 4096, 8192, 16384]) {
        setModelSettings({ [m.id]: { ctx, maxOut } });
        const text = 'z'.repeat(phoneStoryRoom(m));
        const sent = llamaMessages([{ role: 'system', content: P('story') }, { role: 'user', content: text }], ctx, maxOut ? Math.min(maxOut, ctx / 2) : Math.min(1024, ctx / 4));
        expect(sent.at(-1).content, `${ctx} ${maxOut}`).toHaveLength(text.length);
        expect(phoneStoryRoom(m)).toBeGreaterThan(ctx * 0.8); // and it is not a small part of it
      }
    setModelSettings({});
  });
});
