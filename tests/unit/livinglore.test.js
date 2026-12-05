import { describe, expect, it } from 'vitest';
import { applyLivingChanges, buildLivingRequest, chatBook, livingSummary, parseLivingChanges, undoLivingChanges } from '../../src/livinglore.js';

// decision 290: the living lorebook
describe('the living lorebook', () => {
  const own = [{ name: 'Daniel', keys: ['Daniel', 'Dan'], content: 'Daniel is a teacher at the school.' }];

  it('adds what the story introduced and updates what changed; never the main characters or what is elsewhere', () => {
    const text = 'Sure! {"changes": [' +
      '{"op":"add","name":"Patricia","keys":["Patricia","Pat"],"content":"Patricia is the new neighbour."},' +
      '{"op":"update","name":"daniel","keys":[],"content":"Daniel is a teacher. He just moved to Cebu."},' +
      '{"op":"add","name":"Emily Carter","keys":["Emily"],"content":"The main character."},' +
      '{"op":"add","name":"Old Mill","keys":["mill"],"content":"In the character lorebook already."},' +
      '{"op":"update","name":"Ghost","keys":["ghost"],"content":"not ours"}]}';
    const out = parseLivingChanges(text, { own, elsewhere: ['Old Mill'], main: ['Emily Carter', 'Alex'] });
    expect(out).toEqual([
      { op: 'add', name: 'Patricia', keys: ['Patricia', 'Pat'], content: 'Patricia is the new neighbour.' },
      { op: 'update', name: 'Daniel', keys: ['Daniel', 'Dan'], content: 'Daniel is a teacher. He just moved to Cebu.' },
      { op: 'add', name: 'Ghost', keys: ['ghost'], content: 'not ours' },
    ]);
  });

  it('an "add" of an entry the story has is an update; nothing new is nothing; junk is nothing', () => {
    expect(parseLivingChanges('{"changes":[{"op":"add","name":"Daniel","keys":["Daniel"],"content":"Daniel is a teacher at the school."}]}', { own })).toEqual([]);
    expect(parseLivingChanges('{"changes":[{"op":"add","name":"Daniel","keys":["Daniel"],"content":"Daniel quit."}]}', { own })[0].op).toBe('update');
    expect(parseLivingChanges('no json here', { own })).toEqual([]);
    expect(parseLivingChanges('{"changes": []}', { own })).toEqual([]);
  });

  it('at most four changes', () => {
    const many = { changes: Array.from({ length: 9 }, (_, i) => ({ op: 'add', name: `P${i}`, keys: [`p${i}`], content: 'x' })) };
    expect(parseLivingChanges(JSON.stringify(many))).toHaveLength(4);
  });

  it("the chat's own book is made once, put on the chat, and changes apply and undo", () => {
    const books = [];
    const conv = { id: 'c1', lorebookIds: ['lb_char'] };
    const { book, made } = chatBook(books, conv, 'Emily');
    expect(made).toBe(true);
    expect(chatBook(books, conv, 'Emily').made).toBe(false);
    expect(conv.lorebookIds).toEqual(['lb_char', book.id]);
    book.entries.push({ id: 'le_d', name: 'Daniel', keys: ['Daniel'], content: 'A teacher.' });
    const done = applyLivingChanges(book, [{ op: 'add', name: 'Patricia', keys: ['Pat'], content: 'Neighbour.' }, { op: 'update', name: 'Daniel', keys: ['Daniel', 'Dan'], content: 'A teacher in Cebu.' }]);
    expect(book.entries.map((e) => e.name)).toEqual(['Daniel', 'Patricia']);
    expect(book.entries[0].content).toBe('A teacher in Cebu.');
    expect(livingSummary(done)).toBe('added Patricia · updated Daniel');
    undoLivingChanges(book, done);
    expect(book.entries).toEqual([{ id: 'le_d', name: 'Daniel', keys: ['Daniel'], content: 'A teacher.', updatedAt: expect.any(Number) }]);
  });

  it('the request lists what may change and what must not be repeated', () => {
    const r = buildLivingRequest({ recent: 'Alex: hi', own, elsewhere: ['Old Mill'], charName: 'Emily', userName: 'Alex' });
    expect(r).toContain('- Daniel [keys: Daniel, Dan]: Daniel is a teacher');
    expect(r).toContain('- Old Mill');
    expect(r).toContain('NEWEST MESSAGES:\nAlex: hi');
  });
});
