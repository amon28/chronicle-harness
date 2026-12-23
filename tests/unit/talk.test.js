import { describe, expect, it } from 'vitest';
import { isTalk, talkChat, talkers, withShared } from '../../src/talk.js';

const rp = (c) => c.rp;
const chats = [
  { id: 'old', rp: true, personaId: 'mia', updatedAt: 1 },
  { id: 'new', rp: true, personaId: 'mia', updatedAt: 5 },
  { id: 'archived', rp: true, personaId: 'mia', updatedAt: 9, archived: true },
  { id: 'locked', rp: true, personaId: 'mia', updatedAt: 8, locked: true },
  { id: 'group', rp: true, personaId: 'mia', updatedAt: 7, group: { members: ['mia', 'leo'] } },
  { id: 'lockedleo', rp: true, personaId: 'leo', updatedAt: 7, locked: true },
  { id: 'work', rp: false, personaId: 'helper', updatedAt: 7 },
];

describe('a character’s conversation (decision 610)', () => {
  it('is a roleplay with one character that is not locked, temporary or a coding agent’s', () => {
    expect(chats.filter((c) => isTalk(c, rp)).map((c) => c.id)).toEqual(['old', 'new', 'archived']);
    expect(isTalk({ rp: true, temp: true }, rp)).toBe(false);
    expect(isTalk({ rp: true, acp: {} }, rp)).toBe(false);
    expect(isTalk(null, rp)).toBe(false);
  });
  it('opens the chat you last had with them, never a locked or archived one', () => {
    expect(talkChat(chats, 'mia', rp).id).toBe('new');
    expect(talkChat(chats, 'leo', rp)).toBe(null);
    expect(talkChat([], 'mia', rp)).toBe(null);
  });
  it('Android keeps only the characters with such a chat', () => {
    expect(talkers(chats, rp)).toEqual(['mia']);
  });
  it('what is shared goes under what you had typed', () => {
    expect(withShared('Look: ', ' https://example.com ')).toBe('Look:\n\nhttps://example.com');
    expect(withShared('', 'x')).toBe('x');
    expect(withShared('draft', '')).toBe('draft');
  });
});
