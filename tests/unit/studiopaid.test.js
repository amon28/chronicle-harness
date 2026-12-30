// What ElevenLabs was paid for is asked for once, and is not lost when it cannot be saved.
import './helpers/fakeidb.js';
import { describe, expect, it, vi } from 'vitest';
import { paidParts } from '../../src/elevenstudio.js';
import { voiceLines } from '../../src/store.js';

const later = () => {
  const p = {};
  p.promise = new Promise((ok, no) => Object.assign(p, { ok, no }));
  return p;
};
const sound = (n) => ({ length: n });

describe('the parts of a script are paid for once', () => {
  it('a part on its way is not asked for again; one that failed is', async () => {
    const parts = paidParts();
    const way = later();
    const make = vi.fn(() => way.promise);
    parts.begin(['a']);
    const first = parts.get('a', make);
    expect(parts.has('a')).toBe(true);
    expect(parts.get('a', make)).toBe(first);
    expect(make).toHaveBeenCalledTimes(1);
    way.no(new Error('the line broke'));
    await expect(first).rejects.toThrow('the line broke');
    expect(parts.has('a')).toBe(false);
    expect(await parts.get('a', async () => sound(1))).toEqual(sound(1));
  });
  it('one that fails late does not take away the one asked for after it', async () => {
    const parts = paidParts();
    const old = later();
    parts.get('a', () => old.promise).catch(() => {});
    parts.done(['a']);
    parts.get('a', async () => sound(2));
    old.no(new Error('late'));
    await new Promise((r) => setTimeout(r));
    expect(parts.has('a')).toBe(true);
  });
  it('a part tells since when it is on its way, and one asked for anew is not touched by the late one', async () => {
    const parts = paidParts();
    const old = later();
    expect(parts.since('a')).toBe(0);
    parts.get('a', () => old.promise);
    expect(parts.since('a')).toBeGreaterThan(Date.now() - 5000);
    parts.done(['a']); // asked for anew, as it did not come
    expect(await parts.get('a', async () => sound(2))).toEqual(sound(2));
    old.ok(sound(1));
    await old.promise;
    expect(parts.since('a')).toBe(0);
    expect(await parts.get('a')).toEqual(sound(2));
  });
  it('done takes away its own parts alone', async () => {
    const parts = paidParts();
    for (const k of ['a', 'b', 'c']) await parts.get(k, async () => sound(1));
    parts.done(['c']);
    expect(['a', 'b', 'c'].map(parts.has)).toEqual([true, true, false]);
  });
  it('those of other scripts have a limit, the oldest go first; the one being said has none', async () => {
    const parts = paidParts(100);
    const keys = ['a', 'b', 'c', 'd'];
    parts.begin(keys);
    for (const k of keys) await parts.get(k, async () => sound(40));
    expect(keys.map(parts.has)).toEqual([true, true, true, true]);
    const way = later();
    parts.get('late', () => way.promise);
    parts.begin(['x']);
    expect(keys.map(parts.has)).toEqual([false, false, true, true]);
    way.ok(sound(30)); // it was on its way, and came after another script was begun
    await new Promise((r) => setTimeout(r));
    expect(['c', 'd', 'late'].map(parts.has)).toEqual([false, true, true]);
  });
});

describe('the lines in storage', () => {
  it('more is written to a line that is still there', async () => {
    await voiceLines.add({ id: 'a', seconds: 1 }, sound(1));
    await voiceLines.add({ id: 'b', seconds: 1 }, sound(1));
    await voiceLines.update('a', { seconds: 2, peaks: [1] });
    await voiceLines.update('gone', { seconds: 3 });
    expect(await voiceLines.list()).toEqual([{ id: 'b', seconds: 1 }, { id: 'a', seconds: 2, peaks: [1] }]);
  });
  it('a sound that the list could not take is not left behind', async () => {
    await expect(voiceLines.add({ id: 'c', no: () => {} }, sound(1))).rejects.toThrow();
    expect(await voiceLines.sound('c')).toBe(null);
    expect((await voiceLines.list()).map((l) => l.id)).toEqual(['b', 'a']);
  });
});
