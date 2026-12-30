import { describe, it, expect, beforeEach } from 'vitest';
import { CARRIED, carriedWords, forgetChat, rememberChat, recallChat } from '../../src/chatstate.js';

const mem = {};
globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => void (mem[k] = String(v)), removeItem: (k) => delete mem[k] };

// decision 750: a new chat put by on its side is in no list, but its words are its own
describe('the words of a new chat on the other side', () => {
  beforeEach(() => Object.keys(mem).forEach((k) => delete mem[k]));
  it('stay when every chat is deleted, as those for the next new chat do', () => {
    rememberChat('old', { draft: 'of a deleted chat' });
    rememberChat('new-one', { draft: 'typed on the other side' });
    rememberChat(CARRIED, { draft: 'for the next' });
    forgetChat(null, ['new-one']);
    expect(recallChat('old').draft).toBe('');
    expect(recallChat('new-one').draft).toBe('typed on the other side');
    expect(carriedWords()).toBe('for the next');
  });
});
