import { describe, expect, it } from 'vitest';
import { IDLE_MS, idleSessions } from '../../src/ccidle.js';

// decision 404: a Claude Code chat you left lets its session (a Claude Code process) go after a while
describe('idleSessions', () => {
  const convs = { s1: { id: 'a' }, s2: { id: 'b' }, s3: { id: 'c' } };
  const owner = (sid) => convs[sid] || null;
  const now = 1_000_000;

  it('closes the sessions of chats left long enough ago, and says when the next one is due', () => {
    const usedAt = new Map([['s1', now - IDLE_MS - 1], ['s2', now - 1000], ['s3', now - IDLE_MS]]);
    const r = idleSessions({ live: ['s1', 's2', 's3'], usedAt, owner, keep: () => false, now });
    expect(r.close).toEqual(['s1', 's3']);
    expect(r.next).toBe(IDLE_MS - 1000);
  });

  it('keeps the open chat, a busy chat and a session no chat owns', () => {
    const usedAt = new Map([['s1', 0], ['s2', 0], ['job', 0]]);
    const r = idleSessions({ live: ['s1', 's2', 'job'], usedAt, owner, keep: (c) => c.id === 'a', now });
    expect(r.close).toEqual(['s2']);
    expect(r.next).toBe(null);
  });

  it('counts a session it has not seen before from now', () => {
    const r = idleSessions({ live: ['s1'], usedAt: new Map(), owner, keep: () => false, now, ms: 5000 });
    expect(r).toEqual({ close: [], next: 5000 });
  });
});
