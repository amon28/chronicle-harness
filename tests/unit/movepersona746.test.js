// Decision 746: a removed copy's chats, memories and places go to the copy that stays.
import { describe, expect, it } from 'vitest';
import { moveInSettings, swapId } from '../../src/movepersona.js';

describe('what belonged to a removed copy', () => {
  it('its id is changed wherever it stands, and once in a list', () => {
    const c = { personaId: 'p_a', group: { members: ['p_b', 'p_a', 'p_c'], picks: { p_a: 1 } }, messages: [{ personaId: 'p_a', content: 'p_a', alts: [{ personaId: 'p_a' }, { personaId: 'p_c' }] }], lorebookIds: ['lb_p_a'] };
    expect(swapId(c, 'p_a', 'p_b')).toBeGreaterThan(4);
    expect(c.group).toEqual({ members: ['p_b', 'p_c'], picks: { p_b: 1 } });
    expect(c.messages[0].alts.map((a) => a.personaId)).toEqual(['p_b', 'p_c']);
    expect(c.lorebookIds).toEqual(['lb_p_a']);
    expect(swapId(c, 'p_a', 'p_b')).toBe(0);
    expect(swapId(Object.freeze([]), 'p_a', 'p_b')).toBe(0);
  });
  it('memories (one both have is there once), folders, rules and the default', () => {
    const m = (id, scope, text, o = {}) => ({ id, scope, text, ...o });
    const s = { defaultRpPersonaId: 'p_a', personas: [{ id: 'p_a' }], folders: [{ personaId: 'p_a' }], regexScripts: [{ personaId: 'p_a' }], memories: [m(1, 'p_b', 'Likes tea.'), m(2, 'p_a', 'Likes tea.'), m(3, 'p_a', 'Has a dog.'), m(4, 'p_a', 'Likes tea.', { conv: 'c1' }), m(5, 'global', 'x')] };
    moveInSettings(s, 'p_a', 'p_b');
    expect(s.memories.map((x) => [x.id, x.scope])).toEqual([[1, 'p_b'], [3, 'p_b'], [4, 'p_b'], [5, 'global']]);
    expect([s.defaultRpPersonaId, s.folders[0].personaId, s.regexScripts[0].personaId, s.personas[0].id]).toEqual(['p_b', 'p_b', 'p_b', 'p_a']);
  });
});
