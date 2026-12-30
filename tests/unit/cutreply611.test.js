import { describe, it, expect } from 'vitest';
import { answers, AUTO_WITHIN, CLOSED_ERROR, howToGoOn, mayGoOnAlone } from '../../src/cutreply.js';

const chat = (m, more = {}) => ({ messages: [{ role: 'user', content: 'hi', at: 5 }, m], ...more });
const cut = (m = {}) => ({ role: 'assistant', content: '', cut: { reason: 'closed' }, ...m });

describe('a reply the closed app cut off (decision 611)', () => {
  it('goes on the way that keeps the most', () => {
    const go = (m, o, more) => howToGoOn(chat(m, more), m, o);
    expect(go(cut({ content: 'Once upon' }))).toBe('continue');
    expect(go(cut({ content: 'Now the tests:', rounds: [{}] }), { resumable: true })).toBe('resume');
    expect(go(cut({ content: 'x'.repeat(2000), rounds: [{}] }), { resumable: true })).toBe('continue');
    expect(go({ role: 'assistant', content: '', error: CLOSED_ERROR })).toBe('retry');
    // Claude Code: its session goes on, also when it was at a step and had written nothing
    expect(go(cut({ acpParts: [{ t: 'tool' }] }), {}, { acp: {} })).toBe('continue');
    expect(go(cut({ reviewOf: '', content: '' }))).toBe('retry');
  });
  it('is not offered for anything else', () => {
    const m = cut({ content: 'a' });
    expect(howToGoOn({ messages: [m, { role: 'user' }] }, m)).toBe(''); // you went on already
    for (const x of [{ role: 'assistant', content: 'a', cut: { reason: 'length' } }, { role: 'assistant', content: 'a', error: 'No network' }, cut({ streaming: true }), cut({ shellOut: true }), cut({ proactive: true }), { role: 'assistant', content: 'a' }]) expect(howToGoOn(chat(x), x)).toBe('');
  });
  it('/council with answers to merge: from its own button, not as one model’s reply (decision 732)', () => {
    const of = (...answers) => ({ role: 'assistant', content: '', error: CLOSED_ERROR, council: { answers } });
    const go = (m) => howToGoOn(chat(m), m);
    expect(go(of({ text: 'Tea.' }, { text: 'Coffee.' }))).toBe('');
    expect(go(of({ text: 'Tea.' }, { text: '' }))).toBe('retry');
    expect(go(of({ text: 'Tea.' }, { text: 'Cof', error: 'No network' }))).toBe('retry');
  });
  it('by itself: once for a message of yours, and only soon after', () => {
    const m = cut({ content: 'a' });
    const c = chat(m);
    expect(mayGoOnAlone(c, m, 1000, 2000)).toBe(true);
    expect(mayGoOnAlone(c, m, 1000, 1000 + AUTO_WITHIN)).toBe(false);
    c.wentOn = answers(c);
    expect(mayGoOnAlone(c, m, 1000, 2000)).toBe(false);
    c.messages.push({ role: 'user', content: 'next', at: 9 }, m);
    expect(mayGoOnAlone(c, m, 1000, 2000)).toBe(true);
  });
});
