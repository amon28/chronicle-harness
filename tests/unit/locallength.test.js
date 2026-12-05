import { describe, expect, it } from 'vitest';

// decision 307: a LiteRT-LM model at a longer chat than its own goes back to its own only when it did not load
const subs = {};
const chats = [];
let fail = null; // (o) => { message, load? } | null
globalThis.__ocmLocalLlm = {
  addListener: async (name, fn) => ((subs[name] ||= []).push(fn), { remove() {} }),
  chat: async (o) => {
    chats.push(o);
    const f = fail?.(o);
    setTimeout(() => {
      if (f) return subs.error.forEach((fn) => fn({ id: o.id, ...f }));
      subs.token.forEach((fn) => fn({ id: o.id, text: 'hi' }));
      subs.done.forEach((fn) => fn({ id: o.id, text: 'hi', backend: 'gpu' }));
    }, 5);
  },
  cancel: async () => {},
  unload: async () => {},
};
const { streamLocal, setOnLengthRefused } = await import('../../src/localllm.js');
const { setModelSettings } = await import('../../src/ondevice.js');

const run = () =>
  new Promise((resolve) => {
    const out = { text: '', error: null };
    streamLocal({ model: 'local:gemma-4-e2b', messages: [{ role: 'user', content: 'hello' }], sessionId: 'c1' }, { onContent: (t) => (out.text += t), onDone: () => resolve(out), onError: (e) => ((out.error = e), resolve(out)) });
  });

describe('a longer chat than the model’s own', () => {
  it('did not load: asked again at its own length, and the app is told', async () => {
    setModelSettings({ 'gemma-4-e2b': { ctx: 32768 } });
    const refused = [];
    setOnLengthRefused((m, n) => (refused.push([m.id, n]), setModelSettings({ 'gemma-4-e2b': { ctxRefused: n } })));
    fail = (o) => (o.maxTokens > 8192 ? { message: 'Failed to create engine', load: true } : null);
    chats.length = 0;
    const out = await run();
    expect(out).toMatchObject({ text: 'hi', error: null });
    expect(chats.map((c) => [c.maxTokens, c.ownTokens])).toEqual([[32768, 8192], [8192, undefined]]);
    expect(refused).toEqual([['gemma-4-e2b', 32768]]);
  });
  it('any other error (a failed turn): shown as it is, the setting kept', async () => {
    setModelSettings({ 'gemma-4-e2b': { ctx: 16384 } });
    const refused = [];
    setOnLengthRefused((m, n) => refused.push(n));
    fail = () => ({ message: 'conversation failed' });
    chats.length = 0;
    const out = await run();
    expect(out.error?.message).toMatch(/conversation failed/);
    expect(chats).toHaveLength(1);
    expect(refused).toEqual([]);
  });
});
