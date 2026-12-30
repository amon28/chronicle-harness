import { beforeEach, describe, expect, it, vi } from 'vitest';

// Decision 722, after its review: a reply that is stopped while it waits for the phone model leaves the model of the chat
// it waited for in memory, and the app says what is there. Both engines as their plugins are: one worker, one model.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let log, words, mod;
function engine(tag) {
  const subs = {};
  const queued = new Set();
  const cancelled = new Set();
  let line = Promise.resolve();
  let now = '';
  let stop = false;
  let has = '';
  const emit = (n, e) => (subs[n] || []).forEach((f) => f(e));
  const work = (fn) => (line = line.then(fn));
  return {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => {
      queued.add(o.id);
      const said = o.prompt ?? o.messages.at(-1).content;
      work(async () => {
        const end = (x) => (queued.delete(o.id), cancelled.delete(o.id), (now = ''), emit('done', { id: o.id, ...x }));
        now = o.id;
        if (cancelled.has(o.id)) return end({ stopped: 'cancelled' });
        if (has !== o.name) log.push(`${tag} load`), await wait(20), (has = o.name);
        stop = false;
        if (cancelled.has(o.id)) return end({ stopped: 'cancelled' });
        log.push(`write ${said}`);
        for (let i = 0; i < words && !stop; i++) emit('token', { id: o.id, text: `${said}${i} ` }), await wait(5);
        end(stop ? { stopped: 'cancelled' } : {});
      });
    },
    cancel: async ({ id }) => {
      if (queued.has(id)) cancelled.add(id);
      if (now === id) stop = true;
    },
    unload: async () => {
      if (tag === 'slow') await wait(40);
      return work(() => (has && log.push(`${tag} unload`), (has = '')));
    },
    status: async () => ({ loaded: has, busy: !!now }),
  };
}
const [G, G2, L, L2] = ['k2-horizon-3.7b', 'spark-x2.6-4b', 'gemma-4-e2b', 'gemma-4-e4b'];
function ask(model, sessionId, text) {
  const r = { text: '' };
  r.over = new Promise((res) => (r.h = mod.streamLocal({ model: `local:${model}`, sessionId, messages: [{ role: 'user', content: text }] }, { onContent: (t) => (r.text += t), onDone: res, onError: (e) => res(e.message) })));
  return r;
}
beforeEach(async () => {
  vi.resetModules();
  log = [];
  words = 12;
  globalThis.__ocmLlama = engine('llama');
  globalThis.__ocmLocalLlm = engine('litert');
  mod = await import('../../src/localllm.js');
});

describe('stopped while it waits behind another chat', () => {
  it.each([
    ['the other engine', G, L, 'llama'],
    ['the other engine, the other way round', L, G, 'litert'],
    ['another GGUF', G, G2, 'llama'],
    ['another model of LiteRT-LM', L, L2, 'litert'],
  ])('%s: the first model stays, by name too, and writes on without a load', async (_, first, second, tag) => {
    const a = ask(first, 'a', 'a');
    await wait(50);
    const b = ask(second, 'b', 'b');
    await wait(5);
    expect(mod.loadedLocal().id).toBe(first); // it is what writes
    b.h.cancel();
    expect(await b.over).toBe('cancelled');
    expect(await a.over).toBe('stop');
    await wait(20);
    expect(mod.loadedLocal()?.id).toBe(first);
    expect(mod.localBusy()).toBe(false);
    expect(await ask(first, 'a', 'c').over).toBe('stop');
    expect(log).toEqual([`${tag} load`, 'write a', 'write c']);
  });
  it('not stopped, each has its turn: both are whole, and the name follows', async () => {
    for (const second of [G2, L]) {
      const [a, b] = [ask(G, 'a', 'a'), (await wait(1), ask(second, 'b', 'b'))];
      await wait(1);
      const c = ask(G, 'a', 'c');
      expect(await Promise.all([a.over, b.over, c.over])).toEqual(['stop', 'stop', 'stop']);
      expect([a, b, c].map((x) => x.text.trim().split(' ').length)).toEqual([12, 12, 12]);
      expect(mod.loadedLocal().id).toBe(G);
      expect(mod.localBusy()).toBe(false);
    }
  });
  it('stopped while the first model is let go for it: nothing is named that is not there', async () => {
    globalThis.__ocmLlama = engine('slow');
    vi.resetModules();
    mod = await import('../../src/localllm.js');
    await ask(G, 'a', 'a').over;
    const b = ask(L, 'b', 'b');
    await wait(15);
    b.h.cancel();
    await b.over;
    await wait(60);
    expect(mod.loadedLocal()).toBe(null);
    expect(await ask(G, 'a', 'c').over).toBe('stop');
    expect(mod.loadedLocal().id).toBe(G);
  });
});

describe('the memory is needed for a picture', () => {
  it.each([['another GGUF', G2], ['the other engine', L]])('what writes and what waits (%s) goes first: no model loads beside the picture', async (_, second) => {
    const a = ask(G, 'a', 'a');
    await wait(40);
    const b = ask(second, 'b', 'b');
    await wait(5);
    await mod.unloadLocal('a picture');
    log.push('picture');
    await Promise.all([a.over, b.over]);
    await wait(60);
    expect(log.at(-1)).toBe('picture');
    expect(log.filter((x) => x.startsWith('write'))).toEqual(['write a', 'write b']);
    expect(mod.loadedLocal()).toBe(null);
  });
});
it('twelve rounds of four models, two engines, Stops and unloads mixed: each reply ends once, with its own words', async () => {
  let x = 7919;
  const rnd = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  words = 3;
  for (let round = 0; round < 12; round++) {
    const all = [];
    for (let i = 0; i < 10; i++) {
      const said = `r${round}q${i}w`;
      const r = ask([G, G2, L, L2][Math.floor(rnd() * 4)], ['a', 'b', 'a-title', 'c'][Math.floor(rnd() * 4)], said);
      all.push({ r, said });
      if (rnd() < 0.35) setTimeout(() => r.h.cancel(), rnd() * 40);
      if (rnd() < 0.1) mod.unloadLocal('x');
      if (rnd() < 0.6) await wait(rnd() * 12);
    }
    await Promise.all(all.map((y) => y.r.over));
    for (const { r, said } of all) expect(r.text.split(' ').filter(Boolean).every((w) => w.startsWith(said))).toBe(true);
    await wait(25);
    expect(mod.localBusy()).toBe(false);
  }
}, 60000);
