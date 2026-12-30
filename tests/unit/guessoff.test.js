// guess-count and fair-speed-test together: a count of 1 measured with the switch on cost 4 runs of the head with it off
import { beforeAll, expect, it } from 'vitest';
const kept = new Map();
const subs = {};
const calls = [];
let mod, od, setSpeed;
beforeAll(async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) } });
  globalThis.__ocmLlama = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    unload: async () => {},
    chat: async (o) => { calls.push(o); setTimeout(() => subs.done.forEach((f) => f({ id: o.id, text: 'A fridge moves heat from inside to outside.', prefillTps: 120, decodeTps: { 0: 10, 1: 14, 2: 12, 3: 11, 4: 9 }[o.draft || 0], backend: 'cpu', threads: o.threads || 4, fastCores: 4, accepted: 3, drafted: 4 })), 1); },
  };
  mod = await import('../../src/localllm.js');
  od = await import('../../src/ondevice.js');
  ({ setSpeed } = await import('../../src/speedswitch.js'));
});
it('1 ahead is sent only while the head then runs once', async () => {
  const id = 'qwen3.5-2b-mtp';
  const r = await mod.llamaSpeedTest(od.textModelById(id));
  expect(r.draft).toBe(1);
  od.setDraftChoices({ [id]: r });
  const say = () => new Promise((onDone, onError) => mod.streamLocal({ model: od.modelIdOf(od.textModelById(id)), messages: [{ role: 'user', content: 'hi there' }] }, { onDone, onError }));
  const sent = [];
  for (const on of [true, false]) {
    setSpeed('guess-count', on);
    await say();
    sent.push([calls.at(-1).draft, calls.at(-1).draftExact]);
  }
  expect(sent).toEqual([[1, true], [2, false]]);
}, 20000);
