import { describe, it, expect } from 'vitest';
import { askThatFits } from '../../src/continuefit.js';

const size = (l) => Math.ceil(l.reduce((n, m) => n + 4 + (typeof m.content === 'string' ? m.content.length / 3.6 : m.content.reduce((k, p) => k + (p.type === 'text' ? p.text.length / 3.6 : 1100), 0)), 0));
const ask = { role: 'user', content: `START ${'word '.repeat(1000)}END` }; // about 1,400 tokens

describe('Continue keeps the message the cut reply answers', () => {
  it('whole where there is room', () => {
    expect(askThatFits(ask, { size, used: 1000, budget: 3000, tokens: 4000 })).toBe(ask);
    expect(askThatFits(null, { size, used: 0, budget: 3000, tokens: 4000 })).toBe(null);
  });
  it('shortened in the middle where not, and the request is never longer than the room', () => {
    for (const used of [2000, 2700, 2990, 3000, 3500, 3850, 3900, 3990, 4100]) {
      const m = askThatFits(ask, { size, used, budget: 3000, tokens: 4000 });
      if (used <= 3900) {
        expect(m.content.startsWith('START'), `${used}`).toBe(true);
        expect(m.content.endsWith('END')).toBe(true);
        expect(used + size([m])).toBeLessThanOrEqual(Math.max(3000, Math.min(4000, used + 180)));
      } else expect(m).toBe(null); // nothing useful would be left of it
    }
  });
  it('without its pictures where only those are too much', () => {
    const m = askThatFits({ role: 'user', content: [{ type: 'text', text: 'what is this?' }, { type: 'image_url' }] }, { size, used: 2500, budget: 3000, tokens: 4000 });
    expect(m).toEqual({ role: 'user', content: 'what is this?' });
  });
  it('a model on the phone gets all of it: its own code shortens what is too long', () => {
    expect(askThatFits(ask, { size, used: 5000, budget: 3000, tokens: 4000, onPhone: true })).toBe(ask);
  });
});
