import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// decision 298 (review): the model in memory – keep-loaded, the memory line, and what the phone says
const subs = {};
let unloads = 0;
let phoneHas = 'qwen3.5-2b-mtp.gguf';
let mod;
let ondevice;
beforeAll(async () => {
  globalThis.__ocmLlama = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => setTimeout(() => (subs.done || []).forEach((f) => f({ id: o.id, text: 'ok' })), 1),
    cancel: async () => {},
    unload: async () => unloads++,
    status: async () => ({ loaded: phoneHas }),
  };
  globalThis.__ocmLocalLlm = { addListener: async () => ({ remove() {} }), unload: async () => {}, status: async () => ({ loaded: null }) };
  mod = await import('../../src/localllm.js');
  ondevice = await import('../../src/ondevice.js');
});
afterAll(() => vi.useRealTimers());
const reply = () => new Promise((resolve) => mod.streamLocal({ model: 'local:qwen3.5-2b-mtp', sessionId: 'k1', messages: [{ role: 'user', content: 'x' }] }, { onDone: resolve, onError: resolve }));

describe('the model in memory', () => {
  it('says when it changes; a new keep-loaded choice counts from now, and "until needed" stops the timer', async () => {
    const seen = [];
    const off = mod.onLocalChange(() => seen.push(mod.loadedLocal()?.id || null));
    await reply();
    expect(mod.loadedLocal()).toMatchObject({ id: 'qwen3.5-2b-mtp', engine: 'llama' });
    expect(seen).toContain('qwen3.5-2b-mtp');
    vi.useFakeTimers();
    const before = unloads;
    mod.syncOnDevice({ keepLoaded: 1 }); // chosen after the reply: the timer starts now
    vi.advanceTimersByTime(61000);
    expect(unloads).toBeGreaterThan(before);
    expect(mod.loadedLocal()).toBe(null);
    expect(seen.at(-1)).toBe(null);
    vi.useRealTimers();
    await reply();
    vi.useFakeTimers();
    const n = unloads;
    mod.syncOnDevice({ keepLoaded: 0 }); // back to "until the phone needs it": nothing lets go
    vi.advanceTimersByTime(120000);
    expect(unloads).toBe(n);
    expect(mod.loadedLocal()).not.toBe(null);
    vi.useRealTimers();
    off();
  });
  it('what the phone says wins: memory taken back by Android is shown as gone', async () => {
    expect(await mod.checkLoaded()).not.toBe(null);
    phoneHas = null;
    expect(await mod.checkLoaded()).toBe(null);
    expect(mod.loadedLocal()).toBe(null);
  });
  it("a model's settings: Top-K is a whole number; a GGUF trained on 2K is not offered more", () => {
    ondevice.setModelSettings({ 'qwen3.5-2b-mtp': { topK: 20.6 } });
    expect(ondevice.tuned(ondevice.textModelById('qwen3.5-2b-mtp')).samplers.topK).toBe(21);
    ondevice.setModelSettings({});
    expect(ondevice.ctxChoices({ engine: 'llama', custom: true, ctx: 2048 })).toEqual([2048]);
  });
});
