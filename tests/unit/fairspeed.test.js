import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

// the speed test runs the settings there and back before it chooses (switch "fair-speed-test"). The old
// way is tested in llamanative.test.js; how often each way is right: research/bench/fair-speed-test
const kept = new Map();
const subs = {};
const calls = [];
let reply; // (request, how many before it) → what the stand-in answers
let mod;
let ondevice;
let setSpeed;
beforeAll(async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) } });
  globalThis.__ocmLlama = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    unload: async () => {},
    chat: async (o) => {
      const r = reply(o, calls.length);
      calls.push(o);
      setTimeout(() => subs.done.forEach((f) => f({ id: o.id, text: GOOD, prefillTps: 120, backend: 'cpu', threads: o.threads || 4, fastCores: 8, accepted: 3, drafted: 4, ...r })), 1);
    },
  };
  mod = await import('../../src/localllm.js');
  ondevice = await import('../../src/ondevice.js');
  ({ setSpeed } = await import('../../src/speedswitch.js'));
});
const GOOD = 'A refrigerator moves heat out of its box with a liquid that boils in the coils inside and turns back in the coils outside.';
const LOOP = 'It is cold. The door is closed. The door is closed. The door is closed. The door is closed. The door is cl';
const test = (mtp = false, more = {}) => mod.llamaSpeedTest({ ...ondevice.textModelById('qwen3.5-2b-mtp'), mtp, ...more });
/** The runs: threads, or "+" and the tokens guessed ahead; s: only a few words. */
const ran = () => calls.map((c) => (c.draft ? `+${c.draft}` : c.tryThreads || 0) + (c.maxOutput === 4 ? 's' : ''));
const speeds = (threads, guesses = {}) => (o) => ({ decodeTps: o.draft ? guesses[o.draft] : threads[o.tryThreads || 4] });
/** The same, by how often that setting ran before: a list is one speed a run. */
const listed = (lists) => {
  const n = {};
  return (o) => {
    const k = o.draft ? `+${o.draft}` : o.tryThreads || 0;
    if (o.maxOutput === 4) return { decodeTps: 99 }; // short runs count for nothing
    const l = [lists[k]].flat();
    const x = l[Math.min(l.length - 1, (n[k] = (n[k] ?? -1) + 1))];
    return typeof x === 'object' ? x : { decodeTps: x };
  };
};
beforeEach(() => {
  calls.length = 0;
  kept.clear();
});

describe('the speed test runs the settings there and back', () => {
  it('threads: 4, 6, 8, 8, 6, 4 – and says the mean of the two runs', async () => {
    reply = listed({ 0: 9, 4: [10, 11], 6: [12, 13], 8: [11, 11.5] });
    const r = await test();
    expect(ran()).toEqual(['0', '0s', '4', '6', '8', '8', '6', '4', '6']);
    expect(r).toMatchObject({ threads: 6, sweep: [{ threads: 4, tps: 10.5 }, { threads: 6, tps: 12.5 }, { threads: 8, tps: 11.25 }] });
  });
  it('no other count is near the default: nothing runs again', async () => {
    reply = speeds({ 4: 10, 6: 8.4, 8: 8 });
    const r = await test();
    expect(ran()).toEqual(['0', '0s', '4', '6', '8', '4']);
    expect(r).not.toHaveProperty('threads');
  });
  it('a count far behind the best is not run on the way back, and never chosen after that', async () => {
    reply = listed({ 0: 9, 4: [9, 9], 6: [10, 8], 8: [12, 8] });
    const r = await test();
    expect(ran()).toEqual(['0', '0s', '4', '6', '8', '8', '4', '8']);
    expect(r.sweep).toEqual([{ threads: 4, tps: 9 }, { threads: 6, tps: 10 }, { threads: 8, tps: 10 }]);
    expect(r.threads).toBe(8); // 6 ran once
  });
  it('a phone that slows down during the test: 8 threads, 12 % faster, is found; the old way kept 4', async () => {
    reply = (o, i) => ({ decodeTps: { 4: 10, 6: 10.2, 8: 11.2 }[o.tryThreads || 4] * (1 - 0.04 * i) });
    expect((await test()).threads).toBe(8);
    calls.length = 0;
    setSpeed('fair-speed-test', false);
    expect(await test()).not.toHaveProperty('threads');
    expect(ran()).toEqual(['0', '0s', '4', '6', '8', '4']);
  });
  it('and 4 ahead, run last, is found there among the guesses too', async () => {
    const slower = (o, i) => ({ decodeTps: (o.draft ? { 1: 10.2, 2: 10.8, 3: 11.6, 4: 12.2 }[o.draft] : 10) * (1 - 0.036 * i) });
    reply = slower;
    expect((await test(true)).draft).toBe(4);
    calls.length = 0;
    setSpeed('fair-speed-test', false);
    reply = slower;
    expect((await test(true)).draft).not.toBe(4);
  });
  it('one run held up counts for half', async () => {
    // the default was held up a little in its first run
    const odd = () => listed({ 0: 9, 4: [9.3, 10], 6: 10, 8: 8 });
    reply = odd();
    expect(await test()).not.toHaveProperty('threads');
    setSpeed('fair-speed-test', false);
    reply = odd();
    expect((await test()).threads).toBe(6); // the old way took it
  });
  it('a count below the present one in the list is run there and back too', async () => {
    reply = (o) => ({ decodeTps: { 0: 10, 4: 12, 6: 10, 8: 9 }[o.tryThreads || 0] }); // set to 6 in its ⚙
    expect((await test(false, { threads: 6 })).threads).toBe(4);
    expect(ran()).toEqual(['0', '0s', '4', '6', '8', '6', '4', '4']);
  });
  it('guesses: none, 1 to 4 ahead and back – a few words first where the model loads again', async () => {
    reply = listed({ 0: 9, 4: [9, 10, 11], 6: 8, 8: 8, '+1': [13, 14], '+2': 12, '+3': 11, '+4': 10 });
    const r = await test(true);
    expect(ran()).toEqual(['0', '0s', '4', '6', '8', '8', '6', '4', '4', '+2s', '+1', '+2', '+3', '+4', '+2', '+1', '4s', '4']);
    expect(r).toMatchObject({ draft: 1, mtp: 13.5, plain: 11, accepted: 6, drafted: 8, drafts: [{ draft: 1, tps: 13.5 }, { draft: 2, tps: 12 }, { draft: 3, tps: 11 }, { draft: 4, tps: 10 }] });
    expect(calls.slice(8).every((c) => c.temperature > 0 && c.side)).toBe(true); // as the chat writes
    // kept and used, also by the app before this one (it takes 0 to 4)
    mod.syncOnDevice({ draft: { 'qwen3.5-2b-mtp': r } });
    expect(ondevice.draftFor(ondevice.textModelById('qwen3.5-2b-mtp'))).toBe(1);
    mod.syncOnDevice({ draft: {} });
  });
  it('a helper that was not taken, or a head that ran elsewhere: not run again, not chosen', async () => {
    for (const more of [{ helper: false }, { helper: true, backend: 'gpu (Adreno)' }]) {
      calls.length = 0;
      reply = (o) => ({ decodeTps: o.draft ? 20 : { 4: 10, 6: 8, 8: 8 }[o.tryThreads || 4], ...(o.draft ? more : {}) });
      expect((await test(true, { helper: 'helper.gguf' })).draft).toBe(0);
      expect(ran()).toEqual(['0', '0s', '4', '6', '8', '4', '+2s', '+1', '+2', '+3', '+4']);
    }
  });
  it('1 ahead only where the head then runs once: not with the switch "guess-count" off', async () => {
    setSpeed('guess-count', false);
    reply = speeds({ 4: 10, 6: 8, 8: 8 }, { 1: 20, 2: 8, 3: 8, 4: 8 });
    const r = await test(true);
    expect(r.drafts.map((x) => x.draft)).toEqual([2, 3, 4]);
    expect(r.draft).toBe(0);
    expect(ran().slice(6)).toEqual(['+2s', '+2', '+3', '+4']); // none is near: nothing again
  });
  it('switched off: the runs and the choice of before', async () => {
    setSpeed('fair-speed-test', false);
    reply = (o) => ({ decodeTps: o.draft ? { 1: 20, 2: 13, 3: 15, 4: 14 }[o.draft] : 10, text: o.draft === 3 ? LOOP : GOOD });
    const r = await test(true);
    expect(ran()).toEqual(['0', '0s', '4', '6', '8', '4', '+2', '+2', '+3', '+4']);
    expect(r).toMatchObject({ draft: 3, mtp: 15, plain: 10 });
  });
});

describe('a reply that is empty or only repeats itself does not win', () => {
  for (const text of ['', ' \n', LOOP])
    it(`guesses: ${JSON.stringify(text.slice(0, 12))}`, async () => {
      reply = (o) => ({ decodeTps: o.draft ? { 1: 11, 2: 12, 3: 30, 4: 11 }[o.draft] : 10, text: o.draft === 3 ? text : GOOD });
      expect(await test(true)).toMatchObject({ draft: 2, mtp: 12, drafts: [{ tps: 11 }, { tps: 12 }, { tps: 0 }, { tps: 11 }] });
      // it wrote well the first time only
      let n = 0;
      reply = (o) => ({ decodeTps: o.draft ? { 1: 9, 2: 9, 3: 30, 4: 9 }[o.draft] : 10, text: o.draft === 3 && n++ ? text : GOOD });
      expect((await test(true)).draft).toBe(0);
    });
  it('threads: an empty reply, and one that repeats where the default does not', async () => {
    for (const text of ['', LOOP]) {
      reply = (o) => ({ decodeTps: { 4: 10, 6: 12, 8: 30 }[o.tryThreads || 4], text: o.tryThreads === 8 ? text : GOOD });
      expect((await test()).threads).toBe(6);
    }
    // a small model that always repeats itself: its threads are still measured
    reply = (o) => ({ decodeTps: { 4: 10, 6: 12, 8: 9 }[o.tryThreads || 4], text: LOOP });
    expect((await test()).threads).toBe(6);
  });
  it('without guesses the reply was empty: nothing to compare with, so no guesses', async () => {
    reply = (o) => ({ decodeTps: o.draft ? 12 : 10, text: o.draft ? GOOD : '' });
    expect(await test(true)).toMatchObject({ draft: 0, plain: 0 });
  });
  it('an engine that says no text is taken at its word', async () => {
    reply = (o) => ({ decodeTps: o.draft ? 12 : 10, text: undefined });
    expect((await test(true)).draft).toBe(1);
  });
  it('what counts as repeating', () => {
    for (const t of [LOOP, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'cold '.repeat(20), 'One line here.\nOne  line here.\nOne line here.\n', `Fine at first. ${'and so on, '.repeat(9)}and s`]) expect([t, mod.onlyRepeats(t)]).toEqual([t, true]);
    for (const t of ['', undefined, 'no no no', GOOD, `${GOOD} ${GOOD}`, `${GOOD}\n\n----------------`, '1. cold air sinks\n2. warm air rises\n3. the fan helps\n4. the door seals']) expect([t, mod.onlyRepeats(t)]).toEqual([t, false]);
  });
});
