// Decision 604: a chat file may come from anyone, and a copy must not reach into the original: what was allowed in the
// chat it was made from is not taken over, and its living lorebook and memories are its own.
import { describe, it, expect } from 'vitest';
import { buildChatExport, parseChatExport, planChatImport } from '../../src/chatexport.js';
import { chatBook, hideLivingChanges } from '../../src/livinglore.js';
import { diffMemories, revertMemoryLog } from '../../src/memory.js';

let n = 0;
const ctx = (o = {}) => ({ personas: [], userPersonas: [], lorebooks: [], newId: () => `new${++n}xxxxxx`, newPersonaId: () => 'p' + ++n, newMemoryId: () => 'm_new' + ++n, ...o });
const read = (o) => parseChatExport(JSON.stringify(o));
const file = (chat) => read({ format: 'chronicle-chat', version: 1, chat: { id: 'OLD', messages: [{ role: 'user', content: 'hi' }], ...chat } });

describe('importing a chat file', () => {
  it('does not switch on ⚡ Bypass, nor bring what was allowed in the chat, nor a workspace of this phone', () => {
    const { conv } = planChatImport(file({ permMode: 'bypass', agentMode: 'auto', keyOks: ['k1'], deviceOks: ['calendar'], lanGrant: { ips: ['192.168.1.1'] }, allowedTools: ['shell'], workspace: 'ws-mine' }), ctx());
    for (const k of ['permMode', 'agentMode', 'keyOks', 'deviceOks', 'lanGrant', 'allowedTools', 'workspace']) expect(conv[k]).toBeUndefined();
    // and a mode that is made up is none
    expect(planChatImport(file({ permMode: ['bypass'] }), ctx()).conv.permMode).toBeUndefined();
  });
  it('keeps what asks more than usual: 🛡 Ask first, a phone folder to review or only read', () => {
    expect(planChatImport(file({ permMode: 'ask', agentMode: 'readonly' }), ctx()).conv).toMatchObject({ permMode: 'ask', agentMode: 'readonly' });
  });
  it('an export does not carry them in the first place', () => {
    const { chat } = buildChatExport({ id: 'c', messages: [], permMode: 'bypass', keyOks: ['k'], workspace: 'w', temp: true, noMemory: true });
    expect(chat).toEqual({ id: 'c', messages: [], noMemory: true });
  });
  it('a temporary chat’s file is an ordinary chat (a temporary one is never saved: it was nowhere)', () => {
    const { conv } = planChatImport(file({ temp: true, noMemory: true }), ctx());
    expect(conv.temp).toBeUndefined();
    expect(conv.noMemory).toBe(true);
  });
});

describe('a chat with a living lorebook, imported', () => {
  const setup = () => {
    const entry = { id: 'e1', name: 'Daniel', keys: ['daniel'], content: 'A guard.' };
    const book = { id: 'lb_live', name: 'Story – living lore', chatId: 'OLD', living: true, entries: [entry] };
    const memories = [{ id: 'm_1', text: 'Alex likes tea', scope: 'x', conv: 'OLD' }];
    const reply = { role: 'assistant', content: 'm_1 lb_live', memoryLog: diffMemories(new Map(), memories), loreChanges: [{ op: 'add', id: 'e1', name: 'Daniel', book: 'lb_live', entry }] };
    const conv = { id: 'OLD', title: 'Story', personaId: 'x', lorebookIds: ['lb_live'], messages: [{ role: 'user', content: 'hi' }, { ...reply, alts: [reply] }] };
    return JSON.parse(JSON.stringify({ book, memories, conv, out: buildChatExport(conv, { personas: [{ id: 'x', name: 'X' }], lorebooks: [book], memories }) }));
  };
  it('beside the original: a book and memories of its own, undone without touching the original’s', () => {
    const { book, memories, out } = setup();
    const p = planChatImport(read(out), ctx({ personas: [{ id: 'x', name: 'X' }], lorebooks: [book] }));
    expect(p.addLorebooks).toHaveLength(1);
    const own = p.addLorebooks[0];
    expect(own.id).not.toBe('lb_live');
    expect(own.chatId).toBe(p.conv.id);
    expect(p.conv.lorebookIds).toEqual([own.id]);
    const m = p.conv.messages[1];
    for (const r of [m, m.alts[0]]) {
      expect(r.loreChanges[0]).toMatchObject({ op: 'add', id: 'e1', book: own.id });
      expect(r.memoryLog.added[0]).toMatchObject({ id: p.memories[0].id, conv: p.conv.id, scope: 'x' });
    }
    expect(m.content).toBe('m_1 lb_live'); // what was written stays as written
    const all = [...memories, ...p.memories];
    revertMemoryLog(all, m.memoryLog);
    expect(all.map((x) => x.id)).toEqual(['m_1']);
    const books = [book, own];
    hideLivingChanges(books.find((b) => b.id === m.loreChanges[0].book), m.loreChanges);
    expect([book.entries.length, own.entries.length]).toEqual([1, 0]);
  });
  it('on another phone: the book it came with goes on, no second one is begun', () => {
    const p = planChatImport(read(setup().out), ctx());
    const books = [...p.addLorebooks];
    const { book, made } = chatBook(books, p.conv, 'Story');
    expect(made).toBe(false);
    expect(book.entries).toHaveLength(1);
  });
});
