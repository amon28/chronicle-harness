import { expect, it, beforeAll } from 'vitest';

// a chat whose memory the engine kept and brought back: said with the reply's other figures
const subs = {};
const calls = [];
let mod;
beforeAll(async () => {
  globalThis.__ocmLlama = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => calls.push(o),
    cancel: async () => {},
    unload: async () => {},
  };
  mod = await import('../../src/localllm.js');
});
const reply = (figures) =>
  new Promise((resolve, reject) => {
    mod.streamLocal({ model: 'local:qwen3.5-2b-mtp', sessionId: 'c1', messages: [{ role: 'user', content: 'x' }] }, { onDone: (r, x) => resolve(x), onError: reject });
    setTimeout(() => subs.done.forEach((f) => f({ id: calls.at(-1).id, text: 'y', ...figures })), 20);
  });

it('a chat brought back is said, and one read from its start is not', async () => {
  expect(await reply({ broughtBack: true, reused: 900 })).toMatchObject({ broughtBack: true, reused: 900 });
  expect(await reply({ reused: 0 })).not.toHaveProperty('broughtBack');
});
