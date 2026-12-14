import { describe, it, expect } from 'vitest';
import { closedUpto, speechText as st509 } from '../../src/speech.js';
describe('voice mode reads a growing reply filtered as one (decision 509)', () => {
  it('stops where a quote or an *action* is still open', () => {
    const s = '*She walks to the door. She sighs.* "Fine. Suit yourself." He';
    expect(s.slice(0, closedUpto(s))).toBe('*She walks to the door. She sighs.* "Fine. Suit yourself." ');
    expect(closedUpto('*She walks to the door. She')).toBe(0); // the action is still open
    expect(closedUpto('"Fine. Suit')).toBe(0); // so is the quote
    expect(closedUpto('**Bold.** Next')).toBe(10); // **bold** is no action
  });
  it('strict dialogue-only says nothing for narration alone', () => {
    expect(st509('She walks to the door and sighs.', { dialogueOnly: true, strict: true })).toBe('');
    expect(st509('She walks to the door and sighs.', { dialogueOnly: true })).toBe('She walks to the door and sighs.');
    expect(st509('She sighs. "Fine, suit yourself."', { dialogueOnly: true, strict: true })).toBe('Fine, suit yourself.');
  });
});
