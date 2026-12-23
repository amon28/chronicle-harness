import { describe, expect, it } from 'vitest';
import { failText, guardPluginCalls, openCalls } from '../../src/pluginguard.js';

const fail = (target, o) => target.dispatchEvent(Object.assign(new Event('ocmPluginFailed'), o));

describe('a call into Java that failed there (decision 610)', () => {
  it('is turned down instead of waiting for good, and says what failed', async () => {
    const target = new EventTarget();
    const cap = { nativePromise: () => new Promise(() => {}) };
    const calls = guardPluginCalls(cap, target);
    const p = cap.nativePromise('Clip', 'copyImage', {});
    const other = cap.nativePromise('Clip', 'paste', {});
    fail(target, { plugin: 'Clip', method: 'copyImage', why: 'NullPointerException: x', at: Date.now() });
    await expect(p).rejects.toMatchObject({ code: 'PLUGIN_FAILED', message: 'The phone could not do this: Clip.copyImage failed (NullPointerException: x)' });
    expect(await Promise.race([other.catch(() => 'turned down'), Promise.resolve('still open')])).toBe('still open');
    expect(calls.size()).toBe(2);
  });
  it('answers go through as they came, and an answered call is forgotten', async () => {
    const target = new EventTarget();
    const no = Object.assign(new Error('no'), { code: 'X' });
    const cap = { nativePromise: async (p, m, o) => (m === 'bad' ? Promise.reject(no) : { p, m, o }) };
    const calls = guardPluginCalls(cap, target);
    expect(await cap.nativePromise('A', 'b', 1)).toEqual({ p: 'A', m: 'b', o: 1 });
    await expect(cap.nativePromise('A', 'bad')).rejects.toBe(no);
    expect(calls.size()).toBe(0);
  });
  it('a command that has been running for long is not the one that failed', () => {
    let t = 0;
    const calls = openCalls(() => t);
    calls.add('Shell', 'exec', 'long');
    t = 60000;
    calls.add('Shell', 'exec', 'b');
    t = 60500;
    calls.add('Shell', 'exec', 'c');
    calls.add('Shell', 'stop', 'd');
    expect(calls.failed('Shell', 'exec', 60600).map((c) => c.reject)).toEqual(['b', 'c']);
    expect(calls.failed('Shell', 'exec', 60200).map((c) => c.reject)).toEqual(['b']); // c was sent after it
    expect(calls.failed('Shell', 'exec', 90000).map((c) => c.reject)).toEqual(['c']); // the newest at least
    expect(calls.failed('Nope', 'exec', 90000)).toEqual([]);
  });
  it('does nothing in a browser', () => {
    expect(guardPluginCalls({}, new EventTarget())).toBe(null);
    expect(failText({ plugin: 'A', method: 'b' })).toBe('The phone could not do this: A.b failed');
  });
});
