import { describe, expect, it } from 'vitest';
import { applyLivingChanges, buildLivingRequest, chatBook, hideLivingChanges, livingSummary, parseLivingChanges, showLivingChanges, undoLivingChanges } from '../../src/livinglore.js';

// decision 290: the living lorebook
describe('the living lorebook', () => {
  const own = [{ name: 'Daniel', keys: ['Daniel', 'Dan'], content: 'Daniel is a teacher at the school.' }];

  it('adds what the story introduced and updates what changed; never the main characters or what is elsewhere', () => {
    const text = 'Sure! {"changes": [' +
      '{"op":"add","name":"Patricia","keys":["Patricia","Pat"],"content":"Patricia is the new neighbour."},' +
      '{"op":"update","name":"daniel","keys":[],"content":"Daniel is a teacher. He just moved to Cebu."},' +
      '{"op":"add","name":"Emily Carter","keys":["Emily"],"content":"The main character."},' +
      '{"op":"add","name":"Old Mill","keys":["mill"],"content":"In the character lorebook already."}]}';
    const out = parseLivingChanges(text, { own, elsewhere: ['Old Mill'], main: ['Emily Carter', 'Alex'] });
    expect(out).toEqual([
      { op: 'add', name: 'Patricia', keys: ['Patricia', 'Pat'], content: 'Patricia is the new neighbour.' },
      { op: 'update', name: 'Daniel', keys: ['Daniel', 'Dan'], content: 'Daniel is a teacher. He just moved to Cebu.' },
    ]);
    expect(parseLivingChanges('{"changes":[{"op":"update","name":"Ghost","keys":["ghost"],"content":"not ours"}]}', { own })).toEqual([{ op: 'add', name: 'Ghost', keys: ['ghost'], content: 'not ours' }]);
  });

  it('an "add" of an entry the story has is an update; nothing new is nothing; junk is nothing', () => {
    expect(parseLivingChanges('{"changes":[{"op":"add","name":"Daniel","keys":["Daniel"],"content":"Daniel is a teacher at the school."}]}', { own })).toEqual([]);
    expect(parseLivingChanges('{"changes":[{"op":"add","name":"Daniel","keys":["Daniel"],"content":"Daniel quit."}]}', { own })[0].op).toBe('update');
    expect(parseLivingChanges('no json here', { own })).toEqual([]);
    expect(parseLivingChanges('{"changes": []}', { own })).toEqual([]);
  });

  it('at most two changes at a time (567)', () => {
    const many = { changes: Array.from({ length: 9 }, (_, i) => ({ op: 'add', name: `P${i}`, keys: [`p${i}`], content: 'x' })) };
    expect(parseLivingChanges(JSON.stringify(many))).toHaveLength(2);
    const long = parseLivingChanges(JSON.stringify({ changes: [{ op: 'add', name: 'Mill', keys: ['mill'], content: 'It stands by the river. '.repeat(60) }] }))[0].content;
    expect(long.length).toBeLessThanOrEqual(700);
    expect(long.endsWith('river.')).toBe(true);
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
    expect(r).not.toContain('THE STORY MEMORY KEEPS');
    expect(buildLivingRequest({ recent: 'x', story: 'They met at the fair.', charName: 'Emily', userName: 'Alex' })).toContain('THE STORY MEMORY KEEPS (events – not for the lorebook):\nThey met at the fair.');
  });
});

// decision 558: the lorebook follows the reply you see
describe('living lorebook changes of a reply out and back in', () => {
  it('an added entry goes and comes back whole; an update is put back, then again', () => {
    const book = { entries: [{ id: 'd', name: 'Daniel', keys: ['Daniel'], content: 'Daniel is a teacher.' }] };
    const done = applyLivingChanges(book, [{ op: 'add', name: 'Pat', keys: ['Pat'], content: 'Pat is the neighbour.' }, { op: 'update', name: 'Daniel', keys: ['Daniel'], content: 'Daniel moved to Cebu.' }]);
    expect(hideLivingChanges(book, done)).toBe(true);
    expect(book.entries.map((e) => e.content)).toEqual(['Daniel is a teacher.']);
    expect(hideLivingChanges(book, done)).toBe(false); // already out
    expect(showLivingChanges(book, done)).toBe(true);
    expect(book.entries.map((e) => e.content)).toEqual(['Daniel moved to Cebu.', 'Pat is the neighbour.']);
    expect(done.some((c) => c.off)).toBe(false);
  });
  it('an entry changed since is left as it is', () => {
    const book = { entries: [{ id: 'd', name: 'Daniel', keys: ['Daniel'], content: 'Daniel is a teacher.' }] };
    const done = applyLivingChanges(book, [{ op: 'update', name: 'Daniel', keys: ['Daniel'], content: 'Daniel moved to Cebu.' }]);
    book.entries[0].content = 'Daniel moved to Cebu. Typed by hand.';
    hideLivingChanges(book, done);
    expect(book.entries[0].content).toBe('Daniel moved to Cebu. Typed by hand.');
    showLivingChanges(book, done);
    expect(book.entries[0].content).toBe('Daniel moved to Cebu. Typed by hand.');
  });
  // decision 560
  it('an added entry you changed stays when its reply goes; one you deleted stays deleted', () => {
    const book = { entries: [] };
    const done = applyLivingChanges(book, [{ op: 'add', name: 'Pat', keys: ['Pat'], content: 'Pat is the neighbour.' }]);
    book.entries[0].keys = ['Pat', 'Patty'];
    expect(hideLivingChanges(book, done)).toBe(false);
    showLivingChanges(book, done);
    expect(book.entries.map((e) => e.keys)).toEqual([['Pat', 'Patty']]);
    book.entries.length = 0; // deleted in the editor
    hideLivingChanges(book, done);
    expect(showLivingChanges(book, done)).toBe(false);
    expect(book.entries).toEqual([]);
    hideLivingChanges(book, done); // and again
    showLivingChanges(book, done);
    expect(book.entries).toEqual([]);
  });
});
