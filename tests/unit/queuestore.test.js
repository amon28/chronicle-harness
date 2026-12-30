import { describe, it, expect, beforeEach } from 'vitest';
import { forgetWaiting, keepWaiting, toKeep, waitingWords } from '../../src/queuestore.js';

const mem = {};
globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => (mem[k] = String(v)), removeItem: (k) => delete mem[k] };

describe('messages waiting for a reply, kept for when the app is closed', () => {
  beforeEach(forgetWaiting);
  it('keeps your words, the names of files, and which message an edit is of', () => {
    const msg = { at: 5 };
    keepWaiting('a', [{ id: 1, text: 'one', pending: [{ kind: 'image', name: 'cat.jpg', src: 'data:…' }, { kind: 'image' }] }, { text: 'two', edit: { msg, index: 3, conv: {} } }]);
    expect(waitingWords()).toEqual({ a: [{ text: 'one', files: ['cat.jpg', 'a picture'] }, { text: 'two', edit: { index: 3, at: 5 } }] });
    // what was read back is kept the same again
    const back = waitingWords().a;
    keepWaiting('a', back);
    expect(waitingWords().a).toEqual(back);
  });
  it('not what the app or a schedule put there, and your own words of a translated message', () => {
    expect(toKeep({ text: 'a job ended', fromApp: true })).toBe(null);
    expect(toKeep({ text: '⏰', scheduled: true })).toBe(null);
    expect(toKeep({ text: 'continue', button: true })).toBe(null);
    expect(toKeep({ text: ' ' })).toBe(null);
    expect(toKeep({ text: 'hola', own: 'hello' })).toEqual({ text: 'hello' });
  });
  it('nothing waits: nothing is left in the storage', () => {
    keepWaiting('a', [{ text: 'one' }]);
    keepWaiting('b', [{ text: 'two' }]);
    keepWaiting('a', []);
    expect(waitingWords()).toEqual({ b: [{ text: 'two' }] });
    keepWaiting('b', []);
    expect(mem.ocm_queues).toBeUndefined();
  });
});
