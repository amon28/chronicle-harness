import { describe, expect, it } from 'vitest';
import { namedMembers, withoutOwnName } from '../../src/group.js';
import { withEarlierTurns } from '../../src/ccmodels.js';

// Decision 622: group chats on Claude Code
const A = { name: 'Mira Voss' };
const B = { name: 'Tom' };

describe('who is named without an @', () => {
  it('by the whole or the first name, in the order named; not inside another word', () => {
    expect(namedMembers('Tom, ask Mira.', [A, B])).toEqual([B, A]);
    expect(namedMembers('tomorrow is fine', [A, B])).toEqual([]);
    expect(namedMembers('What is the time, Tom?', [{ name: 'The Narrator' }, B])).toEqual([B]);
    expect(namedMembers('will you come?', [{ name: 'Will' }])).toEqual([]);
    expect(namedMembers('ask mira voss', [A, B])).toEqual([A]);
    expect(namedMembers('', [A, B])).toEqual([]);
  });
});

describe("the speaker's own name in front of a reply", () => {
  it('is taken off as models write it, and nothing else is', () => {
    for (const t of ['Mira: Hi.', '**Mira:** Hi.', '**Mira**: Hi.', '[Mira]: Hi.', ' mira: Hi.', 'Mira:\nHi.']) expect(withoutOwnName(t, ['Mira', ''])).toBe('Hi.');
    for (const t of ['Mira looks up: “Hi.”', 'Tom: Hi.', 'Miranda: Hi.', '*Mira waves.* Hi.']) expect(withoutOwnName(t, ['Mira'])).toBe(t);
    expect(withoutOwnName('Mira: Hi.', [])).toBe('Mira: Hi.');
  });
});

describe('the chat so far for a new session', () => {
  it('names each speaker of a group', () => {
    const msgs = [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'One.', personaId: 'a' }, { role: 'assistant', content: 'Two.', personaId: 'b' }, { role: 'assistant', content: 'Three.', personaId: 'gone' }];
    const t = withEarlierTurns(msgs, 'now', undefined, { userName: 'Alex', charName: 'Mira', nameOf: (m) => ({ a: 'Mira', b: 'Tom' })[m.personaId] || '' });
    expect(t).toContain('Alex: Hello\n\nMira: One.\n\nTom: Two.\n\nMira: Three.');
  });
});
