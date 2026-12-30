import { describe, expect, it, beforeAll } from 'vitest';

// decisions 292/295: a model on the phone through the LocalLlm plugin (a stand-in here)
const calls = [];
const subs = {};
let mod;
beforeAll(async () => {
  globalThis.__ocmLocalLlm = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => calls.push(o),
    cancel: async () => {},
    unload: async () => {},
  };
  mod = await import('../../src/localllm.js');
});
const emit = (n, e) => (subs[n] || []).forEach((f) => f(e));
const run = (opts) =>
  new Promise((resolve) => {
    let text = '';
    const h = mod.streamLocal({ model: 'local:gemma-4-e2b', temperature: 0.7, ...opts }, { onContent: (t) => (text += t), onDone: (r, x) => resolve({ r, x, text }), onError: (e) => resolve({ error: e.message }) });
    setTimeout(() => opts.after?.(h, calls.at(-1)), 20);
  });

describe('the phone model', () => {
  it("a chat turn: instructions, this turn's context apart, the draft head asked for", async () => {
    const p = run({ sessionId: 'c1', messages: [{ role: 'system', content: 'Card.' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'system', content: '[Scene] mill' }, { role: 'user', content: 'c' }], after: (h, c) => (emit('token', { id: c.id, text: 'Hi' }), emit('done', { id: c.id, text: 'Hi', backend: 'gpu+draft', decodeTps: 60, tokens: 2, prefillTokens: 31 })) });
    const r = await p;
    // the reply's figures, the prompt's token count among them (353 review)
    expect(r).toMatchObject({ r: 'stop', text: 'Hi', x: { backend: 'gpu+draft', decodeTps: 60, tokens: 2, prompt: 31 } });
    expect(calls.at(-1)).toMatchObject({ key: 'c1', oneShot: false, system: 'Card.', context: '[Scene] mill', prompt: 'c', draft: true, name: 'gemma-4-e2b.litertlm' });
    expect(calls.at(-1).history).toEqual([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]);
  });
  it('thinking (decision 300): asked of LiteRT-LM when the chip says on; its thought channel goes to the reasoning panel', async () => {
    const r = await new Promise((resolve) => {
      let text = '';
      let thought = '';
      mod.streamLocal({ model: 'local:gemma-4-e2b', sessionId: 'c3', reasoningEffort: 'on', messages: [{ role: 'user', content: 'why?' }] }, { onContent: (t) => (text += t), onReasoning: (t) => (thought += t), onDone: () => resolve({ text, thought }) });
      setTimeout(() => {
        const c = calls.at(-1);
        emit('thinking', { id: c.id, text: 'Hmm.' });
        emit('token', { id: c.id, text: 'Because.' });
        emit('done', { id: c.id, text: 'Because.' });
      }, 20);
    });
    expect(r).toEqual({ text: 'Because.', thought: 'Hmm.' });
    expect(calls.at(-1).thinking).toBe(true);
    await run({ sessionId: 'c3', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y' }) });
    expect(calls.at(-1).thinking).toBe(false);
  });
  it('a title or a memory note runs beside the chat (one-shot)', async () => {
    const p = run({ sessionId: 'c1-title', messages: [{ role: 'user', content: 'name this' }], after: (h, c) => emit('done', { id: c.id, text: 'T' }) });
    await p;
    expect(calls.at(-1).oneShot).toBe(true);
  });
  it('stopped by its limit reads as a cut reply; stopped by you as cancelled', async () => {
    const cut = await run({ sessionId: 'c2', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'par', stopped: 'max tokens' }) });
    expect(cut.r).toBe('length');
    const stopped = await run({ sessionId: 'c2', messages: [{ role: 'user', content: 'x' }], after: (h, c) => (h.cancel(), emit('done', { id: c.id, text: '', stopped: 'cancelled' })) });
    expect(stopped.r).toBe('cancelled');
  });
  it('stopped before a word came – it waits, or the model loads –: over at once, and the next one is asked for (decision 722)', async () => {
    let late;
    const stopped = await run({ sessionId: 'c2', messages: [{ role: 'user', content: 'x' }], after: (h, c) => ((late = c), h.cancel()) });
    expect(stopped.r).toBe('cancelled');
    const p = run({ sessionId: 'c2', messages: [{ role: 'user', content: 'y' }], after: (h, c) => (emit('token', { id: late.id, text: 'old' }), emit('done', { id: late.id, text: 'old' }), emit('token', { id: c.id, text: 'new' }), emit('done', { id: c.id, text: 'new' })) });
    expect(await p).toMatchObject({ r: 'stop', text: 'new' });
  });
  it('an image being made keeps the text model from loading beside it', async () => {
    mod.setBeforeNative(() => {
      throw new Error('an image is being made on this phone');
    });
    const r = await run({ sessionId: 'c3', messages: [{ role: 'user', content: 'x' }] });
    expect(r.error).toMatch(/an image is being made/);
    mod.setBeforeNative(null);
  });
});
