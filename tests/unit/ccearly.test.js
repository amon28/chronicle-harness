import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_FREE, EarlySession, enoughFree } from '../../src/ccearly.js';

// One Claude Code session opened while the first message of a new chat is typed, beside the chat until it is sent
const a = { id: 'a' };
const b = { id: 'b' };
let client, n, wait, wanted, early;
const flush = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => {
  vi.useFakeTimers();
  n = 0;
  wait = null;
  wanted = () => true;
  client = { closed: false, live: new Set(), most: 0, closeSession: vi.fn(async (sid) => void client.live.delete(sid)) };
  early = new EarlySession({
    wanted: (c) => wanted(c),
    open: vi.fn(async (one) => {
      if (one.gone) throw new Error('gone');
      one.client = client;
      one.key = 'k:' + one.conv.id;
      await wait;
      const sid = 's' + ++n;
      client.live.add(sid);
      client.most = Math.max(client.most, client.live.size);
      return sid;
    }),
  });
});
afterEach(() => vi.useRealTimers());

describe('EarlySession', () => {
  it('opens one at the first key, not one for each', async () => {
    for (let i = 0; i < 5; i++) early.typed(a);
    await flush();
    early.typed(a);
    expect(early.open).toHaveBeenCalledTimes(1);
    const one = early.take(a);
    expect(EarlySession.fits(one, client, 'k:a')).toBe(true);
    expect(await one.opening).toBe('s1');
    // it is the send's now: no timer closes it
    await vi.advanceTimersByTimeAsync(10 * 60000);
    expect(client.closeSession).not.toHaveBeenCalled();
  });

  it('does not fit another setup, another connection, or before it was asked for', async () => {
    early.typed(a);
    expect(EarlySession.fits(early.one, client, '')).toBe(false); // still being got ready
    await flush();
    const one = early.take(a);
    expect(EarlySession.fits(one, client, 'k:other')).toBe(false);
    expect(EarlySession.fits(one, { closed: false }, 'k:a')).toBe(false);
    client.closed = true;
    expect(EarlySession.fits(one, client, 'k:a')).toBe(false);
    expect(EarlySession.fits(null, client, 'k:a')).toBe(false);
  });

  it('closes it after two minutes unused – counted from the last key', async () => {
    early.typed(a);
    await vi.advanceTimersByTimeAsync(100000);
    early.typed(a);
    await vi.advanceTimersByTimeAsync(100000);
    expect(client.live.size).toBe(1);
    await vi.advanceTimersByTimeAsync(21000);
    expect(client.closeSession).toHaveBeenCalledWith('s1');
    expect(early.take(a)).toBe(null);
    early.typed(a); // you go on writing: again one
    await flush();
    expect([...client.live]).toEqual(['s2']);
  });

  it('never keeps two: a key in another chat closes the first before the second opens', async () => {
    let let1;
    wait = new Promise((r) => (let1 = r));
    early.typed(a);
    await flush();
    early.typed(b); // the first one is still opening
    await flush();
    expect(early.open).toHaveBeenCalledTimes(1);
    let1();
    await flush();
    expect(early.open).toHaveBeenCalledTimes(2);
    expect([...client.live]).toEqual(['s2']);
    expect(client.most).toBe(1);
    expect(early.take(a)).toBe(null);
  });

  it('lets go when the chat no longer goes to Claude Code, within seconds and without a key', async () => {
    early.typed(a);
    await flush();
    wanted = () => false;
    await vi.advanceTimersByTimeAsync(5100);
    expect(client.live.size).toBe(0);
  });

  it('dropped while it is still being got ready: nothing is opened', async () => {
    early.typed(a);
    early.drop();
    await flush();
    expect(n).toBe(0);
    expect(client.closeSession).not.toHaveBeenCalled();
  });

  it('a failure is quiet and not repeated with each key; after a stop of Claude Code it is tried again', async () => {
    early.open.mockRejectedValueOnce(new Error('low on memory'));
    early.typed(a);
    await flush();
    early.typed(a);
    await flush();
    expect(early.open).toHaveBeenCalledTimes(1);
    early.typed(b);
    await flush();
    client.closed = true; // stopped: what was open in it is gone, nothing to close
    const was = client;
    client = { ...client, closed: false, live: new Set(), closeSession: vi.fn() };
    early.typed(b);
    await flush();
    expect(early.open).toHaveBeenCalledTimes(3);
    expect(was.closeSession).not.toHaveBeenCalled();
    expect(early.one.client).toBe(client);
  });
});

describe('enoughFree', () => {
  it('says no when Android is short of memory or little is free, yes when it cannot be asked', () => {
    expect(enoughFree(null)).toBe(true);
    expect(enoughFree({ availBytes: EARLY_FREE * 2, low: false })).toBe(true);
    expect(enoughFree({ availBytes: EARLY_FREE - 1, low: false })).toBe(false);
    expect(enoughFree({ availBytes: EARLY_FREE * 2, low: true })).toBe(false);
  });
});
