import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The log of when a model on this phone was loaded or let go, and why (src/modellog.js), and what localllm.js,
// neutts.js and the app's end write into it.
const store = new Map();
let full = false;
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => {
    if (full) throw new Error('QuotaExceededError');
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
};
const subs = {};
const emit = (n, e) => (subs[n] || []).forEach((f) => f(e));
const listen = async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} });
let answer = () => ({}); // what the engine says with its next reply
let phone = {};
const engine = () => ({
  addListener: listen,
  chat: async (o) => setTimeout(() => {
    const { error, ...e } = answer(o);
    emit(error ? 'error' : 'done', { id: o.id, text: 'ok', ...(error ? { message: error } : { backend: 'cpu (llama.cpp)' }), ...e });
  }, 1),
  cancel: async () => {},
  unload: async () => {},
  status: async () => phone,
});
globalThis.__ocmLlama = engine();
globalThis.__ocmLocalLlm = engine();
globalThis.__ocmNeu = { addListener: listen, status: async () => ({ engine: true, ready: true }), warm: async () => {}, say: async () => {}, stop: async () => {} };
const log = await import('../../src/modellog.js');
const mod = await import('../../src/localllm.js');
await import('../../src/neutts.js');

const QWEN = 'local:qwen3.5-2b-mtp';
const SPARK = 'local:spark-x2.6-4b';
const GEMMA = 'local:gemma-4-e2b'; // on LiteRT-LM
const reply = (model = QWEN, sessionId = 'c1', more = {}) => new Promise((done) => mod.streamLocal({ model, sessionId, messages: [{ role: 'user', content: 'a secret of Alex' }], ...more }, { onDone: done, onError: done }));
const lines = () => log.readModelLog().reverse().map((e) => `${e.what}: ${e.text}`);
const took = (ms = 4200, because = '') => ({ loadLog: { at: Date.now(), because, ms } });
const none = () => ({ loadLog: {} });

beforeEach(async () => {
  await mod.unloadLocal('test');
  log._resetModelLogForTest();
  store.clear();
  full = false;
  answer = none;
  phone = {};
});
afterEach(() => vi.useRealTimers());

describe('text models', () => {
  it('a load for a reply: where, how long, for what; the next reply loads nothing', async () => {
    answer = () => ({ ...took(), backend: 'gpu (Adreno 830) (llama.cpp)', helper: true });
    await reply();
    answer = none;
    await reply();
    await reply(QWEN, 'c1-title');
    expect(lines()).toEqual([expect.stringMatching(/^loaded: Qwen.* · on gpu \(Adreno 830\) · with its helper model · took 4\.2 s · for: a chat reply$/)]);
  });
  it('another model, a side request, the other engine: what went, for what', async () => {
    store.set('speed:side-on-loaded', '0'); // else the model in memory writes the title (tests/unit/noreload.test.js)
    answer = () => took(900);
    await reply();
    await reply(SPARK, '3f0c-title');
    await reply(GEMMA, 'c2');
    const l = lines();
    expect(l).toHaveLength(5);
    expect(l[1]).toMatch(/^let go: .*was in memory for .* · why: .* was needed \(side request: a chat’s title\)$/);
    expect(l[2]).toMatch(/^loaded: .* · for: side request: a chat’s title$/);
    expect(l[3]).toMatch(/^let go: .* · why: Gemma 4 E2B on the other text engine was needed$/);
    expect(l[4]).toMatch(/^loaded: Gemma 4 E2B .* · for: a chat reply$/);
  });
  it('the same model again, because something was not the same – only the engine knew', async () => {
    answer = () => took();
    await reply();
    answer = () => took(3000, 'chat length 4096 → 8192');
    await reply();
    expect(lines()[1]).toMatch(/took 3\.0 s · for: a chat reply · loaded again because: chat length 4096 → 8192$/);
    // and one nobody can explain is said to be unknown
    answer = () => took(3000);
    await reply();
    expect(lines()[2]).toContain('loaded again because: it was no longer in memory, nobody said why (unknown)');
  });
  it('Android took the memory: learnt with the next reply, or when the phone is asked; said once', async () => {
    answer = () => took();
    await reply();
    await new Promise((r) => setTimeout(r, 15));
    const gone = { at: Date.now() - 5, name: 'x.gguf', why: 'Android asked for memory while the app was in the background (level 40)' };
    answer = () => ({ ...took(), gone });
    await reply();
    await reply(QWEN, 'c1', {}); // told again with every reply
    const l = lines();
    expect(l[1]).toMatch(/^let go: .*why: Android asked for memory while the app was in the background \(level 40\)$/);
    expect(l[2]).toMatch(/^loaded: .* for: a chat reply · \d+ ms after it was let go$/);
    expect(l.filter((x) => x.startsWith('let go'))).toHaveLength(1);
    phone = { loaded: '', gone: { at: Date.now() + 1, why: 'Android said the phone is short of memory' } };
    await mod.checkLoaded();
    expect(lines().at(-1)).toMatch(/^let go: .*why: Android said the phone is short of memory$/);
  });
  it('gone before another model was asked for: not put down to that one', async () => {
    answer = () => took();
    await reply();
    await new Promise((r) => setTimeout(r, 15));
    const gone = { at: Date.now() - 5, why: 'Android said the phone is short of memory' };
    answer = () => ({ ...took(), gone });
    await reply(SPARK);
    expect(lines()[1]).toMatch(/why: Android said the phone is short of memory$/);
    expect(lines()).toHaveLength(3);
  });
  it('asked for while the one before still wrote: in memory until its own load began', async () => {
    const t0 = Date.now();
    const a = log.modelAsked({ kind: 'text', model: 'A', why: 'a chat reply' });
    const b = log.modelAsked({ kind: 'text', model: 'B', why: 'side request: a recap' });
    log.modelAnswered(a, { loadLog: { at: t0 + 10, ms: 5 } });
    log.modelAnswered(b, { loadLog: { at: t0 + 9010, ms: 5 } });
    expect(lines()).toEqual(['loaded: A · took 5 ms · for: a chat reply', 'let go: A · was in memory for 9.0 s · why: B was needed (side request: a recap)', 'loaded: B · took 5 ms · for: side request: a recap']);
  });
  it('a load that failed, with the engine’s words but no folders; then nothing is in memory', async () => {
    answer = () => ({ error: 'cannot open /data/user/0/dev.chronicle.app/files/models/a.gguf: out of memory', loadLog: { at: Date.now(), because: '' } });
    await reply();
    expect(lines()[0]).toMatch(/^did not load: .*error: cannot open a\.gguf: out of memory$/);
    await mod.unloadLocal('you tapped “Let it go”');
    expect(lines()).toHaveLength(1); // there was nothing to let go
    // an error after the load is no failed load
    answer = () => ({ error: 'too long', ...took() });
    await reply();
    expect(lines()[1]).toMatch(/^loaded: /);
  });
  it('stopped before it loaded: nothing happened, nothing is written', async () => {
    answer = () => took();
    await reply();
    answer = () => ({ stopped: 'cancelled', loadLog: {} });
    await reply(SPARK);
    expect(lines()).toHaveLength(1);
    expect(log.modelIn('text')).not.toContain('Spark');
  });
  it('let go by you, by the time set, and mid-reply', async () => {
    answer = () => took();
    await reply();
    await mod.unloadLocal('you tapped “Let it go”');
    await mod.unloadLocal('you tapped “Let it go”');
    expect(lines().slice(1)).toEqual([expect.stringMatching(/^let go: .*why: you tapped “Let it go”$/)]);
    await reply();
    vi.useFakeTimers();
    mod.syncOnDevice({ keepLoaded: 1 });
    vi.advanceTimersByTime(61000);
    mod.syncOnDevice({ keepLoaded: 0 });
    vi.useRealTimers();
    expect(lines().at(-1)).toMatch(/was in memory for 1 min · why: not used for 1 min/);
    // while it still writes: the load is told after the let-go, and stays before it
    log.clearModelLog();
    const at = Date.now();
    answer = () => (mod.unloadLocal('you tapped “Let it go”'), { loadLog: { at, ms: 0, because: '' } });
    await reply();
    expect(lines().map((x) => x.split(':')[0])).toEqual(['loaded', 'let go']);
    expect(log.modelIn('text')).toBe('');
  });
  it('who asked: every kind of request in words, never a chat’s id', () => {
    const why = (id, o) => log.requestWhy(id, o);
    expect(why('3f0c1c62-0000')).toBe('a chat reply');
    expect(why('x', { outside: true })).toBe('a program in Linux asked');
    expect(why('x-translate-12', { side: 'translate-12' })).toBe('side request: a translation');
    expect(why('x-mod-my.mod', { side: 'mod-my.mod' })).toBe('side request: a mod');
    expect(why('talk-3f')).toBe('the interpreter');
    expect(why('')).toMatch(/unknown/);
  });
});

describe('the ring', () => {
  const load = (i) => log.modelAnswered(log.modelAsked({ kind: 'text', model: `m${i}`, why: 'a chat reply' }), { loadLog: { at: Date.now(), ms: 1 } });
  it('keeps the newest 200, written a moment later, once', () => {
    vi.useFakeTimers();
    const set = vi.spyOn(globalThis.localStorage, 'setItem');
    for (let i = 0; i < 300; i++) load(i);
    expect(set).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(set).toHaveBeenCalledTimes(1);
    set.mockRestore();
    expect(JSON.parse(store.get('ocm.modellog'))).toHaveLength(log.MODEL_MAX);
    expect(log.readModelLog()[0].text).toContain('m299');
    expect(store.get('ocm.modellog').length).toBeLessThan(60000);
  });
  it('a full disk or a broken store changes nothing for the load', async () => {
    full = true;
    answer = () => took();
    expect(await reply()).toBe('stop');
    expect(() => log.flushModelLog()).not.toThrow();
    expect(lines()).toHaveLength(1);
    log._resetModelLogForTest();
    store.set('ocm.modellog', '{broken');
    expect(await reply()).toBe('stop');
    // nor does anything odd it is handed
    for (const x of [null, undefined, 5, { loadLog: 'x', gone: 'y' }]) expect(() => (log.modelAnswered(x, x), log.phoneFreed('text', x), log.appEnded(x), log.modelAsked(x || undefined))).not.toThrow();
  });
  it('after a restart: what was in memory went with the app, and why, once Android said so', async () => {
    const { lastEnd } = await import('../../src/exits.js');
    const past = Date.now() - 3600e3;
    store.set('ocm.modellog', JSON.stringify([{ at: past, kind: 'text', what: 'load', model: 'Gemma', why: 'a chat reply', open: true }]));
    expect(lines()[1]).toBe('let go: Gemma · why: the app was closed or ended before its first answer was there');
    log.appEnded(lastEnd({ exits: [{ at: past + 60e3, reason: 3 }, { at: past + 90e3, reason: 4, process: 'dev.chronicle.app:hear' }, { at: past - 1, reason: 4 }] }));
    expect(lines()[1]).toBe('let go: Gemma · was in memory for 1 min · why: the app was closed or ended before its first answer was there: Android closed it to free memory');
    log.flushModelLog();
    log._resetModelLogForTest();
    expect(lines()).toHaveLength(2); // not again at the start after
    expect(lastEnd({ exits: [{ at: 5, reason: 10 }] })).toEqual({ at: 5, why: 'you closed it' });
    expect(lastEnd(null)).toBe(null);
  });
  it('nothing of the chat is in it', async () => {
    answer = () => took();
    await reply(QWEN, 'c1-title');
    log.flushModelLog();
    expect(store.get('ocm.modellog')).not.toMatch(/Alex|secret|c1/);
    expect(log.formatModelLog()).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d {2}Text +loaded +\S/);
  });
});

describe('what the review found', () => {
  const line = () => log.readModelLog().map((e) => `${e.what}: ${e.text}`);
  const t0 = () => Date.now() + 1000;
  const load = (kind, model) => log.modelAnswered(log.modelAsked({ kind, model, why: 'a chat reply' }), { loadLog: { at: Date.now(), ms: 5 }, backend: 'cpu' });
  it('Android let it go first, the app noticed later: Android’s reason counts', () => {
    vi.useFakeTimers({ now: t0() });
    try {
      load('text', 'Gemma');
      vi.advanceTimersByTime(60000);
      const gone = { at: Date.now(), why: 'Android asked for memory' };
      vi.advanceTimersByTime(600000);
      log.modelFreed('text', 'not used for 10 min');
      vi.advanceTimersByTime(60000);
      const t = log.modelAsked({ kind: 'text', model: 'Gemma', why: 'a chat reply' });
      log.modelAnswered(t, { gone, loadLog: { at: Date.now(), ms: 5 }, backend: 'cpu' });
      expect(line()[1]).toContain('was in memory for 1 min · why: Android asked for memory');
      expect(line().join()).not.toContain('not used');
      expect(line()).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
  it('it stayed in the background, then went: both are said, with when', () => {
    vi.useFakeTimers({ now: t0() + 5e6 });
    try {
      const t = Date.now();
      load('text', 'Gemma');
      vi.advanceTimersByTime(20 * 60000);
      const free = 2.7 * 1024 ** 3;
      log.phoneKept('text', { at: t + 60000, free });
      log.phoneKept('text', { at: t + 60000, free }); // told with every answer
      expect(lines()).toEqual(['loaded: Gemma · on cpu · took 5 ms · for: a chat reply', 'kept: Gemma · in the background · 2.7 GB free']);
      expect(log.readModelLog()[0].at).toBe(t + 60000);
      log.phoneKept('text', { at: t + 120000, free });
      log.phoneFreed('text', { at: t + 660000, why: 'not used for 10 min in the background' });
      expect(lines().slice(1)).toEqual(['kept: Gemma · in the background · 2.7 GB free · 2 times, this was the last', 'let go: Gemma · was in memory for 11 min · why: not used for 10 min in the background']);
    } finally {
      vi.useRealTimers();
    }
  });
  it('kept, and the app closed by Android meanwhile: the model went with it', () => {
    const t = t0() - 60000;
    store.set('ocm.modellog', JSON.stringify([{ at: t, kind: 'text', what: 'load', model: 'Gemma', why: 'a chat reply' }, { at: t + 1000, kind: 'text', what: 'keep', model: 'Gemma', free: 3 * 1024 ** 3 }]));
    log._resetModelLogForTest();
    expect(lines().at(-1)).toContain('let go: Gemma · why: the app was closed or ended');
  });
  it('the app let it go before: its own reason stays', () => {
    vi.useFakeTimers({ now: t0() + 5e6 });
    try {
      load('text', 'Gemma');
      vi.advanceTimersByTime(1000);
      log.modelFreed('text', 'not used for 10 min');
      vi.advanceTimersByTime(1000);
      log.phoneFreed('text', { at: Date.now(), why: 'Android asked for memory' });
      expect(line()[0]).toContain('why: not used for 10 min');
    } finally {
      vi.useRealTimers();
    }
  });
  it('a model that cannot load does not fill the log', () => {
    load('text', 'Gemma');
    for (let i = 0; i < 220; i++) log.modelAnswered(log.modelAsked({ kind: 'memory', model: 'Smart', why: 'search' }), {}, 'offline');
    expect(line()).toHaveLength(2);
    expect(line().join()).toContain('error: offline (220 times in a row)');
  });
});

it('the voice on the phone: loaded when used, gone after 5 minutes unused', () => {
  vi.useFakeTimers();
  emit('neuDone', { id: 'other', how: 'done', loadMs: 310, firstMs: 80 });
  emit('neuDone', { id: 'other', how: 'done', loadMs: 0, firstMs: 80 });
  vi.advanceTimersByTime(20 * 60000);
  emit('neuDone', { id: 'other', how: 'done', loadMs: 290, firstMs: 80 });
  expect(lines()).toEqual([
    'loaded: NeuTTS Mini 1 · took 310 ms · for: words said aloud',
    'let go: NeuTTS Mini 1 · was in memory for 5 min · why: not used for 5 minutes',
    'loaded: NeuTTS Mini 1 · took 290 ms · for: words said aloud · 15 min after it was let go',
  ]);
});
