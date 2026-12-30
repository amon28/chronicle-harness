import { describe, it, expect, beforeEach } from 'vitest';
import { CARRIED, carriedWords, carryWords, forgetChat, keepOnly, rememberChat, recallChat, unseenDrafts } from '../../src/chatstate.js';

const mem = {};
let room = Infinity; // letters the storage takes before it is full
globalThis.localStorage = {
  getItem: (k) => mem[k] ?? null,
  setItem: (k, v) => {
    if (String(v).length > room) throw new Error('QuotaExceededError');
    mem[k] = String(v);
  },
  removeItem: (k) => delete mem[k],
};
const stored = () => JSON.parse(mem.ocm_chatstate || '{}');

describe('per-chat draft and reading position', () => {
  beforeEach(() => {
    room = Infinity;
    forgetChat();
    carriedWords();
    Object.keys(mem).forEach((k) => delete mem[k]);
  });
  it('keeps each chat’s own draft and place, and forgets when both are empty', () => {
    rememberChat('a', { draft: 'half a thought', at: 12 });
    rememberChat('b', { draft: '' , at: null });
    expect(recallChat('a')).toEqual({ draft: 'half a thought', at: 12 });
    expect(recallChat('b')).toEqual({ draft: '', at: null });
    rememberChat('a', {});
    expect(recallChat('a')).toEqual({ draft: '', at: null });
  });
  it('keeps the places of the 60 most recent chats, and every draft', () => {
    rememberChat('words', { draft: 'x' }, 0);
    for (let i = 0; i < 70; i++) rememberChat('c' + i, { at: 3 }, i + 1);
    expect(recallChat('c0').at).toBe(null);
    expect(recallChat('c69').at).toBe(3);
    expect(recallChat('words').draft).toBe('x'); // looking at 60 other chats threw it away
    expect(Object.keys(stored())).toHaveLength(60);
    for (let i = 0; i < 70; i++) rememberChat('d' + i, { draft: 'x' }, i + 100);
    expect(recallChat('d0').draft).toBe('x');
  });
  it('a long draft keeps its end', () => {
    const long = 'a'.repeat(30000) + 'END';
    expect(rememberChat('a', { draft: long })).toBe(true);
    expect(recallChat('a').draft).toBe(long);
  });
  it('words carried from a new chat come back once, and not twice', () => {
    carryWords('typed in a new chat');
    carryWords('and more');
    carryWords('typed in a new chat\n\nand more'); // the same again: not twice
    expect(carriedWords()).toBe('typed in a new chat\n\nand more');
    expect(carriedWords()).toBe('');
    expect(stored()[CARRIED]).toBeUndefined();
  });
  it('a full storage: nobody’s stored draft makes room, not for a place in another chat and not for other words', () => {
    for (let i = 0; i < 5; i++) rememberChat('c' + i, { draft: 'x'.repeat(100) }, i);
    room = JSON.stringify(stored()).length;
    rememberChat('b', { at: 7 }, 98);
    rememberChat('new one', { draft: 'y'.repeat(200) }, 99);
    for (let i = 0; i < 5; i++) expect(stored()['c' + i].draft).toHaveLength(100);
    expect(recallChat('b').at).toBe(7);
    expect(recallChat('new one').draft).toHaveLength(200);
  });
  it('a draft put there at a start is said until you have seen it', () => {
    rememberChat('a', { draft: 'one', line: ['notes.txt'] }, 5);
    rememberChat('b', { draft: 'two' });
    expect(unseenDrafts()).toEqual([['a', ['notes.txt']]]);
    expect(recallChat('a')).toEqual({ draft: 'one', at: null, line: ['notes.txt'], t: 5 });
    rememberChat('a', { draft: 'one' });
    expect(unseenDrafts()).toEqual([]);
  });
  it('chats that are gone take their drafts with them; the words of a new chat stay', () => {
    rememberChat('a', { draft: 'one' });
    rememberChat('b', { draft: 'two' });
    carryWords('new');
    keepOnly(new Set(['b']));
    expect(Object.keys(stored()).sort()).toEqual(['b', CARRIED].sort());
  });
  it('a storage that stays full: says so, keeps what it had, and the words last until the app closes', () => {
    rememberChat('a', { draft: 'first' }, 1);
    room = 60;
    expect(rememberChat('b', { draft: 'z'.repeat(500) }, 2)).toBe(false);
    expect(stored().a.draft).toBe('first');
    expect(recallChat('b').draft).toHaveLength(500);
    room = Infinity;
    expect(rememberChat('b', { draft: 'short' }, 3)).toBe(true);
    expect(recallChat('b').draft).toBe('short');
  });
  it('a deleted chat’s draft goes; all chats deleted: only the words of a new chat stay', () => {
    rememberChat('a', { draft: 'one' });
    rememberChat('b', { draft: 'two' });
    carryWords('new');
    forgetChat('a');
    expect(recallChat('a').draft).toBe('');
    expect(recallChat('b').draft).toBe('two');
    forgetChat();
    expect(Object.keys(stored())).toEqual([CARRIED]);
  });
});
