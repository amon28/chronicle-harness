import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let told, seen, state;
beforeEach(() => {
  const m = new Map();
  told = [];
  seen = [];
  state = { loaded: 'x' };
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  globalThis.document = { hidden: false, addEventListener: (n, fn) => n === 'visibilitychange' && seen.push(fn) };
  const subs = {};
  globalThis.__ocmLlama = {
    keepLoaded: async (o) => void told.push(o),
    addListener: async (n, fn) => void (subs[n] = fn),
    chat: async (o) => setTimeout(() => subs.done({ id: o.id, text: 'ok', backend: 'cpu', loadLog: {} })),
    status: async () => state,
    unload: async () => {},
  };
  vi.resetModules();
});
afterEach(() => {
  for (const k of ['localStorage', 'document', '__ocmLlama']) delete globalThis[k];
});

test('the phone is told of the switch at each start and change, and of the chosen minutes', async () => {
  const { syncOnDevice } = await import('../../src/localllm.js');
  const { setSpeed, speedSwitches } = await import('../../src/speedswitch.js');
  expect(speedSwitches().find((s) => s.id === 'keep-in-background')).toMatchObject({ at: true, on: true });
  expect(told).toEqual([{ on: true }]);
  syncOnDevice({});
  syncOnDevice({});
  syncOnDevice({ keepLoaded: 5 });
  syncOnDevice({ keepLoaded: 0 });
  expect(told.slice(1)).toEqual([{ minutes: 0 }, { minutes: 5 }, { minutes: 0 }]);
  setSpeed('keep-in-background', false);
  expect(told.at(-1)).toEqual({ on: false });
  vi.resetModules();
  await import('../../src/localllm.js');
  expect(told.at(-1)).toEqual({ on: false });
});

test('back in the app: a model the phone let go meanwhile is no longer shown as loaded', async () => {
  const mod = await import('../../src/localllm.js');
  await new Promise((done) => mod.streamLocal({ model: 'local:qwen3.5-2b-mtp', sessionId: 'c1', messages: [{ role: 'user', content: 'hi' }] }, { onDone: done, onError: done }));
  expect(mod.loadedLocal()).toBeTruthy();
  const back = () => (seen.forEach((f) => f()), new Promise((r) => setTimeout(r, 5)));
  await back();
  expect(mod.loadedLocal()).toBeTruthy();
  state = { loaded: '', gone: { at: Date.now(), why: 'not used for 10 min in the background' } };
  await back();
  expect(mod.loadedLocal()).toBe(null);
});
