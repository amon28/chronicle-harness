import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

// which thread counts the speed test tries, and that another one is kept only when it is more than 5 percent faster. The
// rest of the speed test is tested in llamanative.test.js and fairspeed.test.js
const kept = new Map();
const subs = {};
const calls = [];
let tps; // how fast the stand-in writes, by thread count
let mod;
let ondevice;
beforeAll(async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) } });
  const emit = (n, e) => (subs[n] || []).forEach((f) => f(e));
  globalThis.__ocmLlama = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    unload: async () => {},
    chat: async (o) => {
      calls.push(o);
      const own = o.threads || (o.backend === 'cpu' ? 4 : o.gpuThreads || 2); // as the plugin picks them
      const n = o.tryThreads || own;
      setTimeout(() => emit('done', { id: o.id, decodeTps: tps[n], prefillTps: 120, backend: { cpu: 'cpu', gpu: 'gpu (Adreno 830)', npu: 'npu (HTP0)' }[o.backend], threads: own, fastCores: 8 }), 1);
    },
  };
  mod = await import('../../src/localllm.js');
  ondevice = await import('../../src/ondevice.js');
});
const id = 'qwen3.5-2b-mtp';
const test = (more = {}) => mod.llamaSpeedTest({ ...ondevice.textModelById(id), mtp: false, ...more });
const tried = (r) => r.sweep.map((x) => x.threads);
beforeEach(() => {
  calls.length = 0;
  mod.syncOnDevice({ draft: {} });
});

describe('the thread counts of the speed test', () => {
  it('on the CPU 4, 6 and 8: 2 is not tried', async () => {
    tps = { 2: 45, 4: 37, 6: 35, 8: 33 };
    const r = await test();
    expect(tried(r)).toEqual([4, 6, 8]);
    expect(calls.map((c) => c.tryThreads || 0)).toEqual([0, 0, 4, 6, 8, 8, 6, 4, 4]);
    expect(r).not.toHaveProperty('threads');
    expect(mod.CPU_COUNTS).toEqual([4, 6, 8]);
  });
  it('more than 5 percent faster than the default 4: kept, and used', async () => {
    tps = { 4: 10, 6: 10.6, 8: 8 };
    const r = await test();
    expect(r).toMatchObject({ threads: 6, plain: 10.6 });
    expect(calls.at(-1).tryThreads).toBe(6);
    mod.syncOnDevice({ draft: { [id]: r } });
    expect(ondevice.tuned(ondevice.textModelById(id)).threads).toBe(6);
    expect(ondevice.speedLines(ondevice.textModelById(id), r)[0]).toMatch(/^With 6 threads: 10\.6 tokens/);
  });
  it('within 5 percent: the default 4 stays, and is not written down', async () => {
    for (const six of [10.4, 10, 9.7]) {
      tps = { 4: 10, 6: six, 8: 9 };
      const r = await test();
      expect(r).toMatchObject({ plain: 10 });
      expect(r).not.toHaveProperty('threads');
    }
  });
  it('a 2 that is set in the ⚙ is tried beside them', async () => {
    tps = { 2: 12, 4: 10, 6: 9, 8: 9 };
    const r = await test({ threads: 2 });
    expect(tried(r)).toEqual([2, 4, 6, 8]);
    expect(r).toMatchObject({ threads: 2 });
  });
  for (const backend of ['gpu', 'npu'])
    it(`on the ${backend.toUpperCase()} 1, 2 and 4`, async () => {
      tps = { 1: 10, 2: 10, 4: 12 };
      const r = await test({ backend });
      expect(r).toMatchObject({ backend, threads: 4 });
      expect(tried(r)).toEqual([1, 2, 4]);
    });
});
