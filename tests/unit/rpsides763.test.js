import { describe, it, expect } from 'vitest';
import { buildChatExport, parseChatExport, planChatImport } from '../../src/chatexport.js';

// Decision 763: a group chat goes to another phone, which has the same characters under ids of its own
describe('a group chat from a file', () => {
  const card = (id, name) => ({ id, name, rp: true, cardMode: true, prompt: `${name}.`, card: { name, description: `${name} is here.`, first_mes: '' } });
  const conv = { id: 'c1', title: 'Harbour', personaId: 'p_a', group: { members: ['p_a', 'p_b', 'p_c'], mode: 'auto', name: '', scenario: '', mainId: 'p_b', sceneId: 'p_c' }, messages: [{ role: 'user', content: 'Hello.' }] };
  const file = JSON.stringify(buildChatExport(conv, { personas: [card('p_a', 'Avery'), card('p_b', 'Bo'), card('p_c', 'The harbour')] }));
  let n = 0;
  const ids = { newId: () => `n${++n}-0000000`, newPersonaId: () => `p_n${++n}`, newMemoryId: () => `m${++n}` };
  it('its main character and its scenario card are still those', () => {
    const { conv: c } = planChatImport(parseChatExport(file), { personas: [card('q_a', 'Avery'), card('q_b', 'Bo'), card('q_c', 'The harbour')], ...ids });
    expect(c.group).toMatchObject({ members: ['q_a', 'q_b', 'q_c'], mainId: 'q_b', sceneId: 'q_c' });
  });
  it('none chosen stays none', () => {
    const none = parseChatExport(file);
    none.chat.group.mainId = null;
    delete none.chat.group.sceneId;
    const { group } = planChatImport(none, { personas: [], ...ids }).conv;
    expect(group.mainId).toBe(null);
    expect('sceneId' in group).toBe(false);
  });
});
