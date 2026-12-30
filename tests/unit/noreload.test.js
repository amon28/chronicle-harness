import { beforeEach, describe, expect, it } from 'vitest';

// decision 685: what must not load a model again. The two engines here know what they hold, as the plugins do: a request
// for another file is a load
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const loads = [];
const unloads = [];
const asked = [];
let answer = () => ({});
let hold = false; // the replies wait for go()
let waiting = [];
const go = () => waiting.splice(0).forEach((fn) => fn());
const engine = (kind) => {
  const subs = {};
  const e = {
    has: '',
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => {
      asked.push({ kind, ...o });
      const load = e.has !== o.name;
      if (load) loads.push(o.name);
      e.has = o.name;
      const say = () => {
        const { error, says, ...x } = answer(o);
        if (says) (subs.token || []).forEach((f) => f({ id: o.id, text: `by ${says}` }));
        (subs[error ? 'error' : 'done'] || []).forEach((f) => f({ id: o.id, text: 'ok', loadLog: load ? { at: Date.now(), because: '', ms: 900 } : {}, ...(error ? { message: error } : {}), ...x }));
      };
      setTimeout(() => (hold ? waiting.push(say) : say()), 1);
    },
    cancel: async () => {},
    unload: async () => {
      if (e.has) unloads.push(e.has);
      e.has = '';
    },
    status: async () => ({ loaded: e.has }),
  };
  return e;
};
const llama = (globalThis.__ocmLlama = engine('llama'));
const litert = (globalThis.__ocmLocalLlm = engine('litert'));
const mod = await import('../../src/localllm.js');
const ondevice = await import('../../src/ondevice.js');
const log = await import('../../src/modellog.js');
const { setSpeed, speedSwitches } = await import('../../src/speedswitch.js');

const QWEN = 'local:qwen3.5-2b-mtp';
const SPARK = 'local:spark-x2.6-4b';
const GEMMA = 'local:gemma-4-e2b'; // on LiteRT-LM
const file = (id) => ondevice.fileName(ondevice.textModelById(id));
const ask = (model, sessionId, more = {}) => new Promise((done) => mod.streamLocal({ model, sessionId, messages: [{ role: 'user', content: 'x' }], ...more }, { onDone: (r) => done(r), onError: (e) => done(e.message) }));

beforeEach(async () => {
  hold = false;
  go();
  answer = () => ({});
  await mod.unloadLocal('test');
  ondevice.setModelSettings({});
  for (const l of [loads, unloads, asked]) l.length = 0;
  store.clear();
  log._resetModelLogForTest();
});

describe("a title or a note on another phone model than the chat's", () => {
  it('is written by the model in memory: one load, not three', async () => {
    await ask(QWEN, 'c1');
    for (const kind of ['title', 'memory', 'tracker', 'story', 'group', 'livinglore', 'goalcheck']) expect(await ask(SPARK, `c1-${kind}`)).toBe('stop');
    await ask(QWEN, 'c1');
    expect(loads).toEqual([file(QWEN)]);
    expect(asked.slice(1, 8).every((o) => o.side && o.name === file(QWEN))).toBe(true);
  });
  it('also over the two engines, and while the chat still writes', async () => {
    await ask(GEMMA, 'c1');
    hold = true;
    const reply = ask(GEMMA, 'c1');
    await new Promise((r) => setTimeout(r, 20));
    const title = ask(QWEN, 'c1-title');
    await new Promise((r) => setTimeout(r, 20));
    hold = false;
    go();
    expect(await Promise.all([reply, title])).toEqual(['stop', 'stop']);
    expect(loads).toEqual([file(GEMMA)]);
    expect(unloads).toEqual([]);
    expect(asked.at(-1)).toMatchObject({ kind: 'litert', oneShot: true });
  });
  it('off: as before', async () => {
    expect(speedSwitches().find((s) => s.id === 'side-on-loaded')).toMatchObject({ name: 'Titles and notes use the phone model that is already loaded', on: true });
    setSpeed('side-on-loaded', false);
    await ask(QWEN, 'c1');
    await ask(SPARK, 'c1-title');
    await ask(QWEN, 'c1');
    expect(loads).toEqual([file(QWEN), file(SPARK), file(QWEN)]);
  });
  it('what was asked of a model on purpose goes to that model', async () => {
    for (const [id, more] of [['c1-helper'], ['c1-advisor'], ['c1-btw'], ['c1-translate-1'], ['c1-mod-x'], ['c1-vision'], ['c1-compact'], ['c1-polish'], ['test-1'], ['c1-council'], ['c2'], ['c2-title'], ['c2-memory'], ['-title'], ['', { outside: true }], ['c1-title', { outside: true }]]) {
      await ask(QWEN, 'c1');
      await ask(SPARK, id, more);
      expect([id, asked.at(-1).name]).toEqual([id, file(SPARK)]);
    }
  });
  it('so does one with a picture, or one longer than the chat\'s model can read', async () => {
    await ask(QWEN, 'c1');
    await ask(SPARK, 'c1-memory', { messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }] });
    expect(asked.at(-1).name).toBe(file(SPARK));
    await ask(QWEN, 'c1');
    await ask(SPARK, 'c1-memory', { messages: [{ role: 'user', content: 'word '.repeat(4000) }] });
    expect(asked.at(-1).name).toBe(file(SPARK));
  });
  it('the engine says it is too long, or cannot: the model chosen for it is asked, once, with all of it', async () => {
    await ask(QWEN, 'c1');
    answer = (o) => (o.name === file(QWEN) ? { error: 'too long', tooLong: true } : {});
    expect(await ask(SPARK, 'c1-title')).toBe('stop');
    expect(asked.slice(1).map((o) => o.name)).toEqual([file(QWEN), file(SPARK)]);
    expect(asked[2].messages).toEqual(asked[1].messages);
  });
  it('the engine no longer holds it (Android took it, or it never loaded), or does not say: the model chosen for it', async () => {
    const { status } = llama;
    for (const says of [async () => ({ loaded: '' }), async () => ({ loaded: file(GEMMA) }), async () => Promise.reject(new Error('no')), undefined]) {
      await ask(QWEN, 'c1');
      llama.status = says;
      expect(await ask(SPARK, 'c1-title')).toBe('stop');
      llama.status = status;
      expect(asked.at(-1).name).toBe(file(SPARK));
    }
  });
  it('it has the room for the answer that the model chosen for it would have', async () => {
    const last = async (settings, more = {}) => {
      ondevice.setModelSettings(settings);
      await ask(QWEN, 'c1');
      await ask(SPARK, 'c1-memory', more);
      ondevice.setModelSettings({});
      return [asked.at(-1).name, asked.at(-1).maxOutput];
    };
    const [qwen, spark] = ['qwen3.5-2b-mtp', 'spark-x2.6-4b'];
    expect(await last({ [qwen]: { maxOut: 256 } })).toEqual([file(QWEN), 1024]); // its own “Longest reply” is short
    expect(await last({ [spark]: { maxOut: 2048 } })).toEqual([file(QWEN), 2048]);
    expect(await last({ [spark]: { maxOut: 2048 } }, { samplers: { max_tokens: 700 } })).toEqual([file(QWEN), 700]);
    // no room for that in its chat length, alone or with what is read: as before
    expect((await last({ [qwen]: { ctx: 2048 }, [spark]: { maxOut: 2048 } }))[0]).toBe(file(SPARK));
    const long = { messages: [{ role: 'user', content: 'x'.repeat(8100) }] }; // 2700 tokens
    expect((await last({}, long))[0]).toBe(file(QWEN));
    expect((await last({ [spark]: { maxOut: 2048 } }, long))[0]).toBe(file(SPARK));
  });
  it('cut at its length, or broken off: nothing of it is used, the model chosen for it writes it', async () => {
    for (const [model, chat] of [[QWEN, SPARK], [GEMMA, QWEN]].map(([a, b]) => [b, a])) {
      for (const bad of [{ stopped: 'length' }, { error: 'broken' }, { stopped: 'the context is full' }]) {
        answer = () => ({});
        await ask(chat, 'c1');
        answer = (o) => ({ ...(o.name === file(chat) ? bad : {}), says: o.name });
        let text = '';
        const n = asked.length;
        const why = await new Promise((done) => mod.streamLocal({ model, sessionId: 'c1-memory', messages: [{ role: 'user', content: 'x' }] }, { onContent: (t) => (text += t), onDone: done, onError: done }));
        expect([why, text]).toEqual(['stop', `by ${file(model)}`]);
        expect(asked.slice(n).map((o) => o.name)).toEqual([file(chat), file(model)]);
      }
    }
  });
  it('only a model a chat uses now: not one another request loaded, nor one left from long ago', async () => {
    await ask(QWEN, 'c1-title');
    await ask(SPARK, 'c1-title');
    expect(asked.at(-1).name).toBe(file(SPARK));
    await ask(QWEN, 'c1');
    const now = Date.now;
    try {
      Date.now = () => now() + 11 * 60000;
      await ask(SPARK, 'c1-title');
    } finally {
      Date.now = now;
    }
    expect(asked.at(-1).name).toBe(file(SPARK));
  });
  it('the model log names the model that wrote it, and the one it stood in for', async () => {
    await ask(QWEN, 'c1');
    await ask(SPARK, 'c1-title');
    const lines = () => log.readModelLog().map((e) => `${e.what}: ${e.text}`);
    expect(lines()).toHaveLength(1);
    const { status } = llama;
    llama.status = async () => ((llama.has = ''), { loaded: file(QWEN) }); // Android took it just after the engine was asked
    await ask(SPARK, 'c1-title');
    llama.status = status;
    expect(lines()).toHaveLength(2);
    expect(lines()[0]).toMatch(/^loaded: Qwen.*for: side request: a chat’s title, instead of Spark/);
  });
  it('Stop stops it, and nothing else is asked', async () => {
    await ask(QWEN, 'c1');
    hold = true;
    answer = () => ({ stopped: 'cancelled' });
    let run;
    const end = new Promise((done) => (run = mod.streamLocal({ model: SPARK, sessionId: 'c1-title', messages: [{ role: 'user', content: 'x' }] }, { onDone: done, onError: done })));
    await new Promise((r) => setTimeout(r, 20));
    run.cancel();
    go();
    expect(await end).toBe('cancelled');
    expect(asked).toHaveLength(2);
  });
});

describe('a deleted file', () => {
  it('lets the model in memory go only when it is one of its own', async () => {
    ondevice.setHelpersOnPhone([ondevice.HELPERS[0].file]);
    await ask(QWEN, 'c1');
    await mod.unloadFile(file(SPARK), 'deleted');
    await mod.unloadFile(file(GEMMA), 'deleted');
    await mod.unloadFile(ondevice.HELPERS[0].file, 'deleted');
    expect(unloads).toEqual([]);
    expect(mod.loadedLocal()?.id).toBe('qwen3.5-2b-mtp');
    await mod.unloadFile(file(QWEN), 'deleted');
    expect(unloads).toEqual([file(QWEN)]);
    expect(mod.loadedLocal()).toBe(null);
  });
  it('its helper or its vision file, also when a later reply went without it', async () => {
    const m = { ...ondevice.textModelById(QWEN), helper: 'guess.gguf', vision: 'eyes.gguf' };
    for (const f of ['guess.gguf', 'eyes.gguf', file(QWEN), `${file(QWEN)}.part`]) {
      unloads.length = 0;
      await mod.llamaSpeedTest(m); // asks with its helper
      await ask(QWEN, 'c1');
      await mod.unloadFile('other.gguf', 'deleted');
      expect(unloads).toEqual([]);
      await mod.unloadFile(f, 'deleted');
      expect([f, unloads.length]).toEqual([f, 1]);
    }
  });
  it('not sure what is in memory: it goes, as before', async () => {
    const status = llama.status;
    try {
      for (const says of [async () => ({ loaded: 'something-else.gguf' }), async () => Promise.reject(new Error('no')), async () => ({ loaded: llama.has, busy: true }), undefined]) {
        await ask(QWEN, 'c1');
        unloads.length = 0;
        llama.status = says;
        await mod.unloadFile(file(SPARK), 'deleted');
        expect(unloads).toEqual([file(QWEN)]);
      }
    } finally {
      llama.status = status;
    }
    // a page that started anew does not know: the phone may hold one
    llama.has = file(QWEN);
    unloads.length = 0;
    await mod.unloadFile(file(SPARK), 'deleted');
    expect(unloads).toEqual([file(QWEN)]);
    expect(litert.has).toBe('');
  });
});
