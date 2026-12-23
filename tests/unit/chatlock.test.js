import { describe, expect, it } from 'vitest';
import { isShut, keepsToItself, lockNameOf, lockedNotice, toolChats } from '../../src/chatlock.js';
import { episodesFor, setLockedChats } from '../../src/memory.js';
import { wakePlan } from '../../src/wakeplan.js';

const diary = { id: 'd', title: 'My diary', locked: true, lockName: 'Recipes' };
const plain = { id: 'p', title: 'Groceries' };

describe('locked chats (decision 610)', () => {
  it('is shut unless it is on the screen, just opened, or this device cannot ask', () => {
    expect(isShut(diary)).toBe(true);
    expect(isShut(diary, { current: 'd' })).toBe(false);
    expect(isShut(diary, { current: 'p' })).toBe(true);
    expect(isShut(diary, { open: new Set(['d']) })).toBe(false);
    expect(isShut(diary, { can: false })).toBe(false); // a browser: a chat from a backup must not be lost there
    expect(isShut(plain)).toBe(false);
    expect(isShut(undefined)).toBe(false);
  });
  it('is called what you called it', () => {
    expect(lockNameOf(diary)).toBe('Recipes');
    expect(lockNameOf({ locked: true, lockName: '  ' })).toBe('Locked chat');
  });
  it('is not among the chats other chats’ tools read, but its own assistant still finds it', () => {
    expect(toolChats([diary, plain], 'p')).toEqual([plain]);
    expect(toolChats([diary, plain])).toEqual([plain]);
    expect(toolChats([diary, plain], 'd')).toEqual([diary, plain]);
    expect(toolChats(null)).toEqual([]);
  });
  it('a notification says only that there is something', () => {
    const n = { id: 'd', kind: 'reply', title: 'Mia · My diary', body: 'I read what you wrote', uri: 'chronicle://open?conv=d', reply: true, quiet: true, person: { name: 'Mia' } };
    const out = lockedNotice(diary, n);
    expect(out).toEqual({ id: 'd', kind: 'reply', title: 'A locked chat', body: 'New reply', uri: 'chronicle://open?conv=d', quiet: true });
    expect(lockedNotice(plain, n)).toBe(n);
    const ask = lockedNotice(diary, { id: 'd', kind: 'ask', title: '❓ My diary', body: 'Run rm -rf?', actions: ['Allow', 'Deny'], reply: true, replyLabel: 'Answer', ongoing: true });
    expect(ask).toEqual({ id: 'd', kind: 'ask', title: 'A locked chat', body: 'Has a question for you', ongoing: true });
    expect(lockedNotice(diary, { kind: 'reply', failed: true, title: 'x', body: 'secret' }).body).toBe('The reply failed');
    expect(lockedNotice(diary, { kind: 'ci', title: '❌ alex/diary · main', body: 'x', actions: ['Fix'] })).toEqual({ kind: 'ci', title: 'A locked chat', body: 'A GitHub Actions run ended' });
  });
  it('what Android says about a missed task does not quote it', () => {
    const now = 1e12;
    const c = { ...diary, schedules: [{ prompt: 'ask about the operation', next: now + 9e5 }] };
    const [x] = wakePlan([c], { now, name: () => 'A locked chat' });
    expect(x.title + x.body).not.toMatch(/operation|diary/);
    expect(wakePlan([{ ...c, locked: false }], { now })[0].body).toMatch(/operation/);
  });
  it('its notes are not used in the persona’s other chats', () => {
    const notes = [
      { id: 'a', kind: 'event', scope: 'mia', conv: 'd', text: '- the operation' },
      { id: 'b', kind: 'event', scope: 'mia', conv: 'p', text: '- milk' },
    ];
    setLockedChats((id) => id === 'd');
    expect(episodesFor(notes, 'mia', 'x').map((m) => m.id)).toEqual(['b']);
    setLockedChats(() => false);
    expect(episodesFor(notes, 'mia', 'x').map((m) => m.id)).toEqual(['a', 'b']);
  });
  it('teaches the persona nothing for other chats; a roleplay’s memory is its own anyway', () => {
    expect(keepsToItself(diary)).toBe(true);
    expect(keepsToItself(diary, true)).toBe(false);
    expect(keepsToItself(plain)).toBe(false);
  });
});
