import { describe, expect, it } from 'vitest';
import { folderRows, inParts } from '../../src/folderrows.js';

const chats = (n) => Array.from({ length: n }, (_, i) => ({ id: i }));
const ids = (r) => r.rows.map((c) => c.id);
const must = (...l) => (c) => l.includes(c.id);

describe('an open folder shows its newest 5 (decision 749)', () => {
  it('shows all of up to 6 chats, without a button', () => {
    for (const n of [0, 1, 5, 6]) {
      expect(folderRows(chats(n))).toEqual({ rows: chats(n), button: '' });
      expect(folderRows(chats(n), { all: true })).toEqual({ rows: chats(n), button: '' });
    }
  });
  it('from 7 chats on: 5 and the button', () => {
    for (const n of [7, 100]) {
      const r = folderRows(chats(n));
      expect(ids(r)).toEqual([0, 1, 2, 3, 4]);
      expect(r.button).toBe('all');
      expect(folderRows(chats(n), { all: true })).toEqual({ rows: chats(n), button: 'less' });
    }
  });
  it('chats that need you come besides the 5, in the order of the list', () => {
    expect(ids(folderRows(chats(100), { must: must(60, 9) }))).toEqual([0, 1, 2, 3, 4, 9, 60]);
    expect(ids(folderRows(chats(100), { must: must(2) }))).toEqual([0, 1, 2, 3, 4]); // it is one of the 5 already
  });
  it('never a button for one chat', () => {
    expect(folderRows(chats(7), { must: must(6) })).toEqual({ rows: chats(7), button: '' });
    expect(folderRows(chats(8), { must: must(6) }).button).toBe('all');
  });
  it('a long list comes in parts, a usual one whole', () => {
    expect(inParts(chats(150)).length).toBe(1);
    const p = inParts(chats(1003));
    expect(p.length).toBe(21);
    expect(p.flat()).toEqual(chats(1003));
  });
});
