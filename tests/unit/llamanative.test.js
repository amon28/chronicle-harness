import { describe, expect, it, beforeAll } from 'vitest';

// decision 296: a GGUF model on the phone through the Llama plugin (a stand-in here)
const calls = [];
const unloaded = [];
const log = []; // the order of loads, unloads and chats over both engines
const subs = {};
const lsubs = {};
let mod;
let ondevice;
beforeAll(async () => {
  // the speed test here is the one with its switches off, as it was; its thread counts: tests/unit/speedcounts.test.js,
  // with the best setting run twice: tests/unit/fairspeed.test.js; a title takes the model chosen for it (side-on-loaded
  // off): on, tests/unit/noreload.test.js
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => (['speed:fair-speed-test', 'speed:side-on-loaded'].includes(k) ? '0' : null), setItem() {} } });
  globalThis.__ocmLlama = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => (log.push('llama chat'), calls.push(o)),
    cancel: async (o) => calls.push({ cancel: o.id }),
    unload: async () => (log.push('llama unload'), unloaded.push('llama')),
  };
  globalThis.__ocmLocalLlm = {
    addListener: async (n, fn) => ((lsubs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => (log.push('litert chat'), calls.push({ litert: o.id })),
    cancel: async () => {},
    unload: async () => (log.push('litert unload'), unloaded.push('litert')),
  };
  mod = await import('../../src/localllm.js');
  ondevice = await import('../../src/ondevice.js');
});
const calls_ = () => calls.filter((x) => x.id && x.messages);
const emit = (n, e) => (subs[n] || []).forEach((f) => f(e));
const run = (opts) =>
  new Promise((resolve) => {
    let text = '';
    const h = mod.streamLocal({ model: 'local:qwen3.5-2b-mtp', temperature: 0.7, ...opts }, { onContent: (t) => (text += t), onDone: (r, x) => resolve({ r, x, text }), onError: (e) => resolve({ error: e.message }) });
    setTimeout(() => opts.after?.(h, calls.filter((c) => c.id).at(-1)), 20);
  });

describe('a GGUF model on llama.cpp', () => {
  it('gets the chat as messages, with its samplers, and lets the LiteRT engine go first', async () => {
    const r = await run({
      sessionId: 'c1',
      samplers: { min_p: 0.1, repetition_penalty: 1.1, top_k: 30, max_tokens: 300 },
      messages: [{ role: 'system', content: 'Card.' }, { role: 'assistant', content: 'Hello!' }, { role: 'user', content: 'a' }, { role: 'system', content: '[Scene] mill' }, { role: 'user', content: 'c' }],
      after: (h, c) => (emit('token', { id: c.id, text: 'Hi' }), emit('done', { id: c.id, text: 'Hi', backend: 'cpu (llama.cpp)', decodeTps: 12, reused: 40, prompt: 44 })),
    });
    expect(r).toMatchObject({ r: 'stop', text: 'Hi', x: { decodeTps: 12, reused: 40, prompt: 44 } });
    const c = calls.filter((x) => x.id).at(-1);
    expect(c).toMatchObject({ name: 'qwen3.5-2b-mtp.gguf', ctx: 4096, minP: 0.1, repeatPenalty: 1.1, topK: 30, maxOutput: 300, side: false, draft: 0 });
    expect(c.messages).toEqual([
      { role: 'system', content: 'Card.' },
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: 'a\n\nc\n\n[Note: [Scene] mill]' }, // the notes after the turn's own words
    ]);
    expect(log.indexOf('litert unload')).toBeGreaterThan(-1);
    expect(log.indexOf('litert unload')).toBeLessThan(log.indexOf('llama chat')); // let go of before the chat starts
  });
  it('a title or a memory note is a side request (the chat keeps its memory)', async () => {
    await run({ sessionId: 'c1-title', messages: [{ role: 'user', content: 'name this' }], after: (h, c) => emit('done', { id: c.id, text: 'T' }) });
    expect(calls.filter((x) => x.id).at(-1).side).toBe(true);
  });
  it('a begun reply stays last, for the model to continue', async () => {
    await run({ sessionId: 'c4', messages: [{ role: 'user', content: 'count' }, { role: 'assistant', content: 'one, two,' }], after: (h, c) => emit('done', { id: c.id, text: ' three' }) });
    expect(calls.filter((x) => x.id).at(-1).messages.at(-1)).toEqual({ role: 'assistant', content: 'one, two,' });
  });
  it('too long for the model: sent again with less of the chat', async () => {
    const long = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i} ` + 'x'.repeat(200) }));
    let first;
    const r = await run({
      sessionId: 'c5',
      messages: long,
      after: (h, c) => {
        first = c;
        emit('error', { id: c.id, message: 'too long', tooLong: true });
        setTimeout(() => {
          const again = calls.filter((x) => x.id).at(-1);
          emit('done', { id: again.id, text: 'ok' });
        }, 10);
      },
    });
    const again = calls.filter((x) => x.id).at(-1);
    expect(r.r).toBe('stop');
    expect(again.id).not.toBe(first.id);
    expect(first.messages.length).toBe(40); // it fitted the first time by the estimate
    expect(again.messages.length).toBeLessThan(first.messages.length);
    expect(again.messages.at(-1).content).toContain('turn 39');
  });
  it('stopped by its limit reads as a cut reply; Stop reads as cancelled', async () => {
    const cut = await run({ sessionId: 'c2', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'par', stopped: 'length' }) });
    expect(cut.r).toBe('length');
    // Stop: whatever the engine says it stopped for (it may have reached its limit at that moment)
    const stopped = await run({ sessionId: 'c2', messages: [{ role: 'user', content: 'x' }], after: (h, c) => (h.cancel(), emit('done', { id: c.id, text: '', stopped: 'length' })) });
    expect(stopped.r).toBe('cancelled');
    expect(calls.some((x) => x.cancel)).toBe(true);
    // stopped for another reason: said, not taken for a cut reply (which would be continued, and fail the same way)
    const broke = await run({ sessionId: 'c2', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'a', stopped: 'the model ran out of room' }) });
    expect(broke.error).toMatch(/ran out of room/);
  });
  it('Stop before it starts, or while it is sent again, ends as cancelled; a failed retry is an error', async () => {
    const n = calls.filter((x) => x.id).length;
    const early = await new Promise((resolve) => {
      const h = mod.streamLocal({ model: 'local:qwen3.5-2b-mtp', sessionId: 'c7', messages: [{ role: 'user', content: 'x' }] }, { onDone: (r) => resolve(r), onError: (e) => resolve(e.message) });
      h.cancel();
    });
    expect(early).toBe('cancelled');
    expect(calls.filter((x) => x.id).length).toBe(n); // never sent
    const mid = await run({ sessionId: 'c7', messages: [{ role: 'user', content: 'x' }], after: (h, c) => (h.cancel(), emit('error', { id: c.id, message: 'too long', tooLong: true })) });
    expect(mid.r).toBe('cancelled');
    const chat = globalThis.__ocmLlama.chat;
    const failed = await run({
      sessionId: 'c7',
      messages: [{ role: 'user', content: 'x' }],
      after: (h, c) => {
        globalThis.__ocmLlama.chat = async () => {
          throw new Error('plugin gone');
        };
        emit('error', { id: c.id, message: 'too long', tooLong: true });
      },
    });
    globalThis.__ocmLlama.chat = chat;
    expect(failed.error).toMatch(/plugin gone/);
  });
  it('a title on the LiteRT engine waits for the GGUF reply, then takes over; both are never loaded at once', async () => {
    log.length = 0;
    let gguf;
    const first = new Promise((resolve) => {
      gguf = mod.streamLocal({ model: 'local:qwen3.5-2b-mtp', sessionId: 'c8', messages: [{ role: 'user', content: 'x' }] }, { onDone: (r) => resolve(r) });
    });
    await new Promise((r) => setTimeout(r, 10));
    const title = new Promise((resolve) => mod.streamLocal({ model: 'local:gemma-4-e2b', sessionId: 'c8-title', messages: [{ role: 'user', content: 'name it' }] }, { onDone: (r) => resolve(r), onError: (e) => resolve(e.message) }));
    await new Promise((r) => setTimeout(r, 10));
    expect(log).toEqual(['llama chat']); // the title waits: the GGUF is not unloaded under its reply
    emit('done', { id: calls.filter((x) => x.id).at(-1).id, text: 'y' });
    expect(await first).toBe('stop');
    await new Promise((r) => setTimeout(r, 10));
    expect(log).toEqual(['llama chat', 'llama unload', 'litert chat']);
    (lsubs.done || []).forEach((f) => f({ id: calls.filter((x) => x.litert).at(-1).litert, text: 'T' }));
    expect(await title).toBe('stop');
    void gguf;
  });
  it('a phone model it does not know is an error, not the small offline model instead', async () => {
    const r = await new Promise((resolve) => mod.streamLocal({ model: 'local:hf-0123456789ab', messages: [{ role: 'user', content: 'x' }] }, { onDone: (x) => resolve(x), onError: (e) => resolve(e.message) }));
    expect(r).toMatch(/not on this phone/);
  });
  it('tools (decision 299): listed in the instructions; a call in the reply goes to onToolCalls, never shown', async () => {
    const tools = [{ type: 'function', function: { name: 'web_search', description: 'Search the web.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } }];
    const r = await new Promise((resolve) => {
      let text = '';
      let calls = null;
      mod.streamLocal(
        { model: 'local:qwen3.5-2b-mtp', sessionId: 'c9', tools, messages: [{ role: 'user', content: 'news today?' }] },
        { onContent: (t) => (text += t), onToolCalls: (c) => (calls = c), onDone: (reason) => resolve({ reason, text, calls }) },
      );
      setTimeout(() => {
        const c = calls_().at(-1);
        for (const p of ['Checking. ', '<tool_', 'call>{"name": "web_search", ', '"arguments": {"query": "news"}}</tool_call>']) emit('token', { id: c.id, text: p });
        emit('done', { id: c.id, text: 'Checking. <tool_call>{"name": "web_search", "arguments": {"query": "news"}}</tool_call>' });
      }, 20);
    });
    expect(r.reason).toBe('tool_calls');
    expect(r.text).toBe('Checking. ');
    expect(r.calls).toMatchObject([{ name: 'web_search', arguments: '{"query":"news"}' }]);
    const sent = calls_().at(-1).messages;
    expect(sent[0]).toMatchObject({ role: 'system' });
    expect(sent[0].content).toMatch(/^## Tools\nTo use a tool, write exactly this[\s\S]*\nTools:\n- web_search\(query\) – Search the web\.$/);
  });
  it('no tools for a side request (a title)', async () => {
    const tools = [{ type: 'function', function: { name: 'web_search', description: 'Search.', parameters: { type: 'object', properties: {} } } }];
    await run({ sessionId: 'c9-title', tools, messages: [{ role: 'user', content: 'name it' }], after: (h, c) => emit('done', { id: c.id, text: 'T' }) });
    expect(JSON.stringify(calls_().at(-1).messages)).not.toMatch(/## Tools/);
  });
  it('thinking (decision 300): off unless the chip says on; the thought goes to the reasoning panel', async () => {
    await run({ sessionId: 'c10', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y' }) });
    expect(calls_().at(-1).thinking).toBe(false);
    const r = await new Promise((resolve) => {
      let text = '';
      let thought = '';
      mod.streamLocal(
        { model: 'local:qwen3.5-2b-mtp', sessionId: 'c10', reasoningEffort: 'on', messages: [{ role: 'user', content: 'why?' }] },
        { onContent: (t) => (text += t), onReasoning: (t) => (thought += t), onDone: (reason) => resolve({ reason, text, thought }) },
      );
      setTimeout(() => {
        const c = calls_().at(-1);
        for (const p of ['<think>', 'Let me ', 'see.</thi', 'nk>\n\n', 'Because.']) emit('token', { id: c.id, text: p });
        emit('done', { id: c.id, text: '' });
      }, 20);
    });
    expect(r).toEqual({ reason: 'stop', text: 'Because.', thought: 'Let me see.' });
    expect(calls_().at(-1)).toMatchObject({ thinking: true, maxOutput: 2048 }); // room for the thought: half of a 4K chat
    // a title never thinks
    await run({ sessionId: 'c10-title', reasoningEffort: 'on', messages: [{ role: 'user', content: 'name it' }], after: (h, c) => emit('done', { id: c.id, text: 'T' }) });
    expect(calls_().at(-1).thinking).toBe(false);
  });
  it('guesses from the chat (decision 349): on by default, sent with a chat, not with the speed test; off in ⚙', async () => {
    const id = 'qwen3.5-2b-mtp';
    expect(ondevice.tuned(ondevice.textModelById(id)).ngram).toBe(16);
    await run({ sessionId: 'c12', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y' }) });
    expect(calls_().at(-1).ngram).toBe(16);
    ondevice.setModelSettings({ [id]: { ngram: 'off' } });
    expect(ondevice.tuned(ondevice.textModelById(id)).ngram).toBe(0);
    await run({ sessionId: 'c12', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y' }) });
    expect(calls_().at(-1).ngram).toBe(0);
    ondevice.setModelSettings({});
    // the speed test measures without them (its text repeats nothing, and a guess would only blur the counts)
    globalThis.__ocmLlama.chat = async (o) => {
      calls.push(o);
      setTimeout(() => emit('done', { id: o.id, decodeTps: 10, prefillTps: 100, backend: 'cpu', threads: 4, fastCores: 4 }), 1);
    };
    const before = calls.length;
    await mod.llamaSpeedTest(ondevice.tuned(ondevice.textModelById(id)));
    expect(calls.slice(before).length).toBeGreaterThan(0);
    expect(calls.slice(before).every((x) => !x.ngram)).toBe(true);
    globalThis.__ocmLlama.chat = async (o) => calls.push(o); // the reply as each test says it
  });
  it('a thinking budget (decision 348): sent only with thinking on, room for the thought and the answer', async () => {
    const id = 'qwen3.5-2b-mtp';
    ondevice.setModelSettings({ [id]: { thinkBudget: 2048, ctx: 8192 } });
    expect(ondevice.tuned(ondevice.textModelById(id)).thinkBudget).toBe(2048);
    const r = await run({ sessionId: 'c11', reasoningEffort: 'on', messages: [{ role: 'user', content: 'why?' }], after: (h, c) => emit('done', { id: c.id, text: '', thoughtCut: true }) });
    expect(calls_().at(-1)).toMatchObject({ thinking: true, thinkBudget: 2048, maxOutput: 3584 }); // the thought's 2K and 1.5K more
    expect(r.x.thoughtCut).toBe(true); // the engine says the thought was cut
    // thinking off, or a title: no budget
    await run({ sessionId: 'c11', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y' }) });
    expect(calls_().at(-1)).toMatchObject({ thinking: false, thinkBudget: -1 });
    await run({ sessionId: 'c11-title', reasoningEffort: 'on', messages: [{ role: 'user', content: 'name it' }], after: (h, c) => emit('done', { id: c.id, text: 'T' }) });
    expect(calls_().at(-1)).toMatchObject({ thinking: false, thinkBudget: -1 });
    // no setting, or one not offered: no limit
    ondevice.setModelSettings({ [id]: { thinkBudget: 300 } });
    expect(ondevice.tuned(ondevice.textModelById(id)).thinkBudget).toBe(0);
    await run({ sessionId: 'c11', reasoningEffort: 'on', messages: [{ role: 'user', content: 'why?' }], after: (h, c) => emit('done', { id: c.id, text: '' }) });
    expect(calls_().at(-1)).toMatchObject({ thinking: true, thinkBudget: -1, maxOutput: 2048 });
    // 2K in a 4K chat (room 2048): 512 kept for the answer (348 review – it had none, and no answer came)
    ondevice.setModelSettings({ [id]: { thinkBudget: 2048 } });
    await run({ sessionId: 'c11', reasoningEffort: 'on', messages: [{ role: 'user', content: 'why?' }], after: (h, c) => emit('done', { id: c.id, text: '' }) });
    expect(calls_().at(-1)).toMatchObject({ thinking: true, thinkBudget: 1536, maxOutput: 2048 });
    // a short longest reply set: the thought gets what is left, at least 64
    ondevice.setModelSettings({ [id]: { thinkBudget: 512, maxOut: 512 } });
    await run({ sessionId: 'c11', reasoningEffort: 'on', messages: [{ role: 'user', content: 'why?' }], after: (h, c) => emit('done', { id: c.id, text: '' }) });
    expect(calls_().at(-1)).toMatchObject({ thinkBudget: 64, maxOutput: 512 });
    ondevice.setModelSettings({});
  });
  it('the splitter: tags split anywhere, no tags at all, a thought cut off', () => {
    const go = (pieces) => {
      let a = '';
      let t = '';
      const s = mod.thinkSplitter((x) => (a += x), (x) => (t += x));
      pieces.forEach((p) => s.push(p));
      s.flush();
      return [a, t];
    };
    expect(go(['<', 'th', 'ink>a', 'b<', '/', 'think>', 'c'])).toEqual(['c', 'ab']);
    expect(go(['Just ', 'an answer <b>'])).toEqual(['Just an answer <b>', '']);
    expect(go(['<think>still thinking</th'])).toEqual(['', 'still thinking</th']);
  });
  it("Gemma 4's thought channel (decision 341): <|channel>thought…<channel|>, split anywhere, markers never shown", () => {
    const go = (pieces) => {
      let a = '';
      let t = '';
      const s = mod.thinkSplitter((x) => (a += x), (x) => (t += x));
      pieces.forEach((p) => s.push(p));
      s.flush();
      return [a, t];
    };
    // as the owner's phone showed it
    expect(go(['<|channel>thought\nThinking Process:\n1. hello', '\nI will generate the image now.\n<channel|>', "I'll create a scene for you."])).toEqual(["I'll create a scene for you.", 'Thinking Process:\n1. hello\nI will generate the image now.\n']);
    expect(go(['<|cha', 'nnel>thou', 'ght\nx', 'y<chan', 'nel|>', 'z'])).toEqual(['z', 'xy']);
    // the other kind of tag inside a thought is its text; an answer with neither is left alone
    expect(go(['<|channel>thought\na <think> b<channel|>c'])).toEqual(['c', 'a <think> b']);
    expect(go(['a <| b'])).toEqual(['a <| b', '']);
    // 341 review: the line break after the opening tag in a piece of its own; a closing tag with no opening (the
    // template opened the thought) is dropped
    expect(go(['<|channel>thought', ' ', '\n', 'x<channel|>y'])).toEqual(['y', 'x']);
    expect(go(['Answer.<channel|>\n', 'More.'])).toEqual(['Answer.More.', '']);
  });
  it('withoutThoughts: titles and picture prompts lose both kinds of thought (341 review)', () => {
    expect(mod.withoutThoughts('<think>hm</think>Trip plans')).toBe('Trip plans');
    expect(mod.withoutThoughts('<|channel>thought\nhm<channel|>Trip plans')).toBe('Trip plans');
    expect(mod.withoutThoughts('<|channel>thought\ncut off')).toBe('');
    expect(mod.withoutThoughts('x<channel|>Trip')).toBe('xTrip');
  });
  it('the measured MTP choice is passed; off by default', async () => {
    ondevice.setDraftChoices({ 'qwen3.5-2b-mtp': { draft: 2 } });
    await run({ sessionId: 'c6', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y' }) });
    expect(calls.filter((x) => x.id).at(-1).draft).toBe(2);
    ondevice.setDraftChoices({});
  });
  it('the speed test keeps the MTP head only when it is faster', async () => {
    // the first run, the long chat, the threads (no more fast cores said: just 4), plain, a warm-up with the head, then
    // 2, 3 and 4 tokens ahead (decision 346)
    const replies = [{ decodeTps: 9 }, { prefillTps: 200 }, { decodeTps: 10 }, { decodeTps: 10 }, { decodeTps: 12 }, { decodeTps: 13, accepted: 20, drafted: 40 }, { decodeTps: 15, accepted: 30, drafted: 45 }, { decodeTps: 14, accepted: 31, drafted: 60 }];
    globalThis.__ocmLlama.chat = async (o) => {
      calls.push(o);
      const r = replies.shift();
      setTimeout(() => emit('done', { id: o.id, ...r }), 1);
    };
    const m = ondevice.textModelById('qwen3.5-2b-mtp');
    const r = await mod.llamaSpeedTest(m);
    expect(r).toMatchObject({ plain: 10, mtp: 15, draft: 3, accepted: 30, drafted: 45, read: 200, drafts: [{ draft: 2, tps: 13 }, { draft: 3, tps: 15 }, { draft: 4, tps: 14 }] });
    const runs = calls.filter((x) => x.id?.startsWith('t')).slice(-8);
    expect(runs.map((x) => x.draft)).toEqual([0, 0, 0, 0, 2, 2, 3, 4]);
    expect(ondevice.speedLines(m, r).join(' ')).toContain('MTP head: on, guessing 3 ahead – 15.0 tokens/s with it, 10.0 without (30 of 45 guesses taken). Guesses tried: 2 ahead → 13.0, 3 ahead → 15.0, 4 ahead → 14.0.');
    expect(runs[1].messages[0].content.length).toBeGreaterThan(2000);
    expect(runs[1].maxOutput).toBe(4);
    expect(runs.every((x) => x.side)).toBe(true);
    // the threads greedy; without and with guesses, the model's own samplers (decision 440)
    expect(runs.slice(0, 3).every((x) => x.temperature === 0 && x.topK === 1)).toBe(true);
    expect(runs.slice(3).map((x) => [x.temperature, x.topK])).toEqual(Array(5).fill([mod.localSamplers(m).temperature, mod.localSamplers(m).topK]));
    expect(mod.localSamplers(m).temperature).toBeGreaterThan(0);
    // none clearly faster than without (10.4 is not 5 % over 10): off
    replies.push({ decodeTps: 9 }, {}, { decodeTps: 10 }, { decodeTps: 10 }, { decodeTps: 9 }, { decodeTps: 9.5 }, { decodeTps: 10.4 }, { decodeTps: 9 });
    expect((await mod.llamaSpeedTest(m)).draft).toBe(0);
  });
  // decision 344: the threads that write fastest on this phone, the GPU against the CPU, a model without MTP
  // the plugin's defaults: 4 threads on the CPU, 2 on the GPU (decision 346)
  const fakeSpeeds = ({ tps = { 4: 10, 6: 12, 8: 11 }, mtp = 15, gpu = 8, gpuTps = {}, cpuOnGpuPhone = 14 } = {}) => {
    globalThis.__ocmLlama.chat = async (o) => {
      calls.push(o);
      const onGpu = o.backend === 'gpu';
      const own = o.threads || (onGpu ? o.gpuThreads || 2 : 4); // as the plugin picks them
      const t = o.tryThreads || own;
      const g = gpuTps[t] || gpu;
      const decodeTps = onGpu ? (o.draft ? g * 1.2 : g) : o.draft ? mtp : o.threads === 0 && o.backend === 'cpu' && cpuOnGpuPhone ? cpuOnGpuPhone : tps[t];
      setTimeout(() => emit('done', { id: o.id, decodeTps, prefillTps: onGpu ? 300 : 120, backend: onGpu ? 'gpu (Adreno 830)' : 'cpu', threads: own, fastCores: 8, accepted: 1, drafted: 2 }), 1);
    };
  };
  it('the speed test tries 4, 6 and 8 threads and keeps the fastest – only when clearly faster', async () => {
    fakeSpeeds({ cpuOnGpuPhone: 0 });
    const m = ondevice.textModelById('qwen3.5-2b-mtp');
    const r = await mod.llamaSpeedTest(m);
    expect(r).toMatchObject({ threads: 6, backend: 'cpu', read: 120, sweep: [{ threads: 4, tps: 10 }, { threads: 6, tps: 12 }, { threads: 8, tps: 11 }] });
    const runs = calls.filter((x) => x.id?.startsWith('t')).slice(-10);
    expect(runs.map((x) => x.tryThreads || 0)).toEqual([0, 0, 4, 6, 8, 6, 6, 6, 6, 6]); // the counted runs with the 6 it chose
    // 6 is not clearly faster than the 4 it runs with: 4 stays
    fakeSpeeds({ tps: { 4: 10, 6: 10.3, 8: 9 }, cpuOnGpuPhone: 0 });
    // (the phone's default is not written down: the model does not load again for the same count)
    const same = await mod.llamaSpeedTest(m);
    expect(same.threads).toBeUndefined();
    expect(same.sweep).toHaveLength(3);
    expect(ondevice.speedLines(m, same)[0]).toMatch(/^With the default threads: /);
    // a model that already runs with a measured count keeps it
    expect((await mod.llamaSpeedTest({ ...m, threads: 6 })).threads).toBe(6);
    // a short context: no long chat to read
    const before0 = calls.length;
    expect((await mod.llamaSpeedTest({ ...m, ctx: 1024 })).read).toBe(0);
    expect(calls.slice(before0).every((x) => x.messages[0].content.length < 500)).toBe(true);
    // a model without an MTP head: no runs with it
    const plainModel = { ...m, mtp: false };
    const before = calls.length;
    const p = await mod.llamaSpeedTest(plainModel);
    expect(calls.slice(before).every((x) => !x.draft)).toBe(true);
    expect(p).toMatchObject({ mtp: 0, draft: 0 });
  });
  it('a model set to the GPU is measured on the CPU too, and 1, 2 and 4 threads are tried on the GPU', async () => {
    fakeSpeeds();
    const m = { ...ondevice.textModelById('qwen3.5-2b-mtp'), backend: 'gpu' };
    const r = await mod.llamaSpeedTest(m);
    expect(r).toMatchObject({ backend: 'gpu', plain: 8, read: 300, cpu: { tps: 14, read: 120, threads: 4 }, sweep: [{ threads: 1 }, { threads: 2 }, { threads: 4 }] });
    // the CPU first, so the test ends with the model on the GPU
    const last = calls.filter((x) => x.id?.startsWith('t')).slice(-13);
    expect(last.map((x) => x.backend)).toEqual(['cpu', 'cpu', 'cpu', ...Array(10).fill('gpu')]);
    expect(last.slice(5, 8).map((x) => x.tryThreads)).toEqual([1, 2, 4]);
    // a CPU that cannot take it: the GPU's figures are still kept
    const chat = globalThis.__ocmLlama.chat;
    globalThis.__ocmLlama.chat = async (o) => (o.backend === 'cpu' ? setTimeout(() => emit('error', { id: o.id, message: 'out of memory' }), 1) : chat(o));
    const g = await mod.llamaSpeedTest(m);
    expect(g).toMatchObject({ backend: 'gpu', plain: 8 });
    expect(g.cpu).toBeUndefined();
    expect(r.threads).toBeUndefined(); // the default (2) won: not written down
    const lines = ondevice.speedLines(m, r).join(' ');
    expect(lines).toContain('On the GPU with the default threads: 9.6 tokens/s writing, 300 reading the chat.');
    expect(lines).toContain('On the CPU: 14.0 tokens/s writing, 120 reading.');
    expect(lines).toContain('The CPU writes faster here – choose it in ⚙ Settings › Runs on (the GPU still reads a long chat faster).');
  });
  it('on the GPU one thread writes fastest here: it is kept, and used only on the GPU (decision 346)', async () => {
    fakeSpeeds({ gpuTps: { 1: 10, 2: 8, 4: 7 } });
    const m = { ...ondevice.textModelById('qwen3.5-2b-mtp'), backend: 'gpu' };
    const r = await mod.llamaSpeedTest(m);
    expect(r).toMatchObject({ backend: 'gpu', threads: 1, plain: 10 });
    expect(ondevice.speedLines(m, r)[0]).toBe('On the GPU with 1 CPU thread: 12.0 tokens/s writing, 300 reading the chat.');
    ondevice.setDraftChoices({ [m.id]: r });
    ondevice.setModelSettings({ [m.id]: { backend: 'gpu' } });
    // sent apart from the setting (346 review): a model the GPU does not take after all runs with the CPU's own count
    expect(ondevice.tuned(m)).toMatchObject({ threads: 0, gpuThreads: 1 });
    expect(ondevice.draftFor(m)).toBe(2);
    await run({ sessionId: 'c7', messages: [{ role: 'user', content: 'x' }] });
    expect(calls.filter((x) => x.id && !x.id.startsWith('t')).at(-1)).toMatchObject({ threads: 0, gpuThreads: 1, backend: 'gpu' });
    // a model that runs with it is measured with it, and keeps it when nothing is clearly faster
    fakeSpeeds({ gpuTps: { 1: 10, 2: 10, 4: 9 } });
    expect((await mod.llamaSpeedTest({ ...m, gpuThreads: 1 })).threads).toBe(1);
    ondevice.setModelSettings({});
    expect(ondevice.tuned(m)).toMatchObject({ threads: 0, gpuThreads: 0 }); // measured on the GPU: not for the CPU
    ondevice.setModelSettings({ [m.id]: { backend: 'gpu', threads: 3 } });
    expect(ondevice.tuned(m)).toMatchObject({ threads: 3, gpuThreads: 0 }); // the setting wins
    ondevice.setModelSettings({});
    ondevice.setDraftChoices({});
  });
  // decision 427: the Snapdragon NPU (llama.cpp's Hexagon backend) for a GGUF chat model, measured against the CPU
  it('a model set to the NPU is sent there, measured against the CPU, and its counts are its own', async () => {
    globalThis.__ocmLlama.chat = async (o) => {
      calls.push(o);
      const onNpu = o.backend === 'npu';
      const own = o.threads || (onNpu ? o.gpuThreads || 2 : 4);
      const t = o.tryThreads || own;
      const decodeTps = onNpu ? { 1: 9, 2: 9, 4: 11 }[t] || 9 : 10;
      setTimeout(() => emit('done', { id: o.id, decodeTps, prefillTps: onNpu ? 600 : 120, backend: onNpu ? 'npu (HTP0)' : 'cpu', threads: own, fastCores: 8 }), 1);
    };
    const m = { ...ondevice.textModelById('qwen3.5-2b-mtp'), mtp: false, backend: 'npu' };
    const before = calls.length;
    const r = await mod.llamaSpeedTest(m);
    expect(r).toMatchObject({ backend: 'npu', plain: 11, read: 600, threads: 4, cpu: { tps: 10, read: 120 } });
    // the GPU's counts are tried there (decision 428): the CPU mostly waits for the NPU
    expect(r.sweep.map((x) => x.threads)).toEqual([1, 2, 4]);
    const runs = calls.slice(before).filter((x) => x.id?.startsWith('t'));
    expect(runs.slice(0, 3).every((x) => x.backend === 'cpu')).toBe(true);
    expect(runs.slice(3).every((x) => x.backend === 'npu')).toBe(true);
    const lines = ondevice.speedLines(m, r).join(' ');
    expect(lines).toContain('On the NPU with 4 CPU threads: 11.0 tokens/s writing, 600 reading the chat.');
    expect(lines).toContain('On the CPU: 10.0 tokens/s writing, 120 reading.');
    expect(lines).toContain('The NPU reads a long chat 5.0× as fast as the CPU.');
    // decision 429: the NPU's sums it was measured with
    expect(ondevice.speedLines(m, { ...r, npuMath: 'careful' }).join(' ')).toContain('On the NPU (careful sums) with 4 CPU threads: 11.0 tokens/s writing');
    expect(ondevice.speedLines(m, { ...r, npuMath: 'fast' }).join(' ')).toContain('On the NPU (standard sums) with 4 CPU threads'); // decision 433
    // what the CPU's pieces take and give back, as the engine's scheduler said (decision 429)
    expect(ondevice.speedLines(m, { ...r, splits: '3/36', cpuParts: 'takes attn_out; gives back ffn_inp' }).join(' ')).toContain('Each word is written in 36 pieces between the NPU and the CPU (2 is usual) – some of this model runs on the CPU (the CPU’s part takes attn_out; gives back ffn_inp).'.replace('’', "'"));
    // slower writing on the NPU: said, with its faster reading
    const slow = ondevice.speedLines(m, { ...r, plain: 6 }).join(' ');
    expect(slow).toContain('The CPU writes faster here – choose it in ⚙ Settings › Runs on (the NPU still reads a long chat faster).');
    // kept for the NPU only; sent as the NPU's count, the CPU's own untouched
    ondevice.setDraftChoices({ [m.id]: r });
    ondevice.setModelSettings({ [m.id]: { backend: 'npu' } });
    expect(ondevice.llamaWhere({ backend: 'npu' })).toBe('npu');
    expect(ondevice.llamaWhere({ backend: 'tpu' })).toBe('cpu');
    expect(ondevice.tuned(m)).toMatchObject({ backend: 'npu', threads: 0, gpuThreads: 4 });
    await run({ sessionId: 'c8', messages: [{ role: 'user', content: 'x' }] });
    expect(calls.filter((x) => x.id && !x.id.startsWith('t')).at(-1)).toMatchObject({ backend: 'npu', threads: 0, gpuThreads: 4 });
    ondevice.setModelSettings({ [m.id]: { backend: 'gpu' } });
    expect(ondevice.tuned(m)).toMatchObject({ backend: 'gpu', gpuThreads: 0 }); // measured on the NPU: not for the GPU
    ondevice.setModelSettings({});
    ondevice.setDraftChoices({});
  });
  // decision 460: a model too big for the NPU's memory runs on the CPU, and the speed test says so with the reason
  it('a model set to the NPU that ran on the CPU: the speed test says why', async () => {
    const why = 'too big for the NPU: it needs about 6.4 GB and the phone has about 5.1 GB free now – closing other apps or an image model frees some';
    globalThis.__ocmLlama.chat = async (o) => {
      calls.push(o);
      setTimeout(() => emit('done', { id: o.id, decodeTps: 6, prefillTps: 40, backend: o.backend === 'npu' ? `cpu (${why})` : 'cpu', threads: 4, fastCores: 8 }), 1);
    };
    const m = { ...ondevice.textModelById('qwen3.5-2b-mtp'), mtp: false, backend: 'npu' };
    const r = await mod.llamaSpeedTest(m);
    expect(r.backend).toBe('cpu');
    expect(r.fellBack).toEqual({ from: 'npu', why });
    expect(r.cpu).toBeUndefined(); // the same numbers twice: not said as a comparison
    const lines = ondevice.speedLines(m, r);
    expect(lines[0]).toBe(`Set to the NPU, it ran on the CPU: ${why}.`);
    expect(lines[1]).toMatch(/^With the default threads: 6\.0 tokens\/s writing/);
    // run where it was asked: nothing said
    expect(ondevice.speedLines(m, { ...r, fellBack: undefined })[0]).toMatch(/^With the default threads/);
    // no reason given: said plainly
    expect(ondevice.speedLines(m, { ...r, fellBack: { from: 'gpu', why: '' } })[0]).toBe('Set to the GPU, it ran on the CPU.');
  });
  it('no helper model on the NPU (decision 427)', () => {
    const g = { id: 'gguf-gemma-4-e2b', engine: 'llama', name: 'gemma-4-E2B-it-Q4_K_M', path: 'gemma-4-E2B-it-Q4_K_M.gguf', repo: 'x/gemma-4-E2B-it-GGUF', ctx: 4096 };
    ondevice.setHelpersOnPhone(['helper-gemma4-e2b.gguf']);
    expect(ondevice.tuned(g).helper).toBe('helper-gemma4-e2b.gguf');
    ondevice.setModelSettings({ [g.id]: { backend: 'npu' } });
    expect(ondevice.tuned(g).helper).toBeUndefined();
    expect(ondevice.tuned(g).mtp).toBeFalsy();
    ondevice.setModelSettings({});
    ondevice.setHelpersOnPhone([]);
  });
  it('guesses measured after the model moved to the CPU are not kept for the GPU (346 review)', async () => {
    fakeSpeeds();
    const chat = globalThis.__ocmLlama.chat;
    // the reload with the MTP head lands on the CPU
    globalThis.__ocmLlama.chat = async (o) => (o.draft ? chat({ ...o, backend: 'cpu' }) : chat(o));
    const m = { ...ondevice.textModelById('qwen3.5-2b-mtp'), backend: 'gpu' };
    const r = await mod.llamaSpeedTest(m);
    expect(r).toMatchObject({ backend: 'gpu', draft: 0 });
  });
  it("the measured threads are used on the CPU, unless the model's setting names a count", () => {
    const m = ondevice.textModelById('qwen3.5-2b-mtp');
    ondevice.setDraftChoices({ [m.id]: { backend: 'cpu', threads: 6, draft: 0 } });
    expect(ondevice.tuned(m).threads).toBe(6);
    ondevice.setModelSettings({ [m.id]: { threads: 4 } });
    expect(ondevice.tuned(m).threads).toBe(4);
    expect(ondevice.speedLines(m, { backend: 'cpu', threads: 6, plain: 12, mtp: 11, draft: 0, read: 120, sweep: [{ threads: 4, tps: 10 }, { threads: 6, tps: 12 }] }).join(' ')).toBe(
      'With 6 threads: 12.0 tokens/s writing, 120 reading the chat. Threads tried: 4 → 10.0, 6 → 12.0. Its ⚙ setting of 4 threads is kept – set CPU threads to the default to use 6. MTP head: off – 11.0 tokens/s with it, 12.0 without (0 of 0 guesses taken).',
    );
    ondevice.setModelSettings({ [m.id]: { backend: 'gpu' } });
    expect(ondevice.tuned(m).threads).toBe(0); // measured on the CPU: not for the GPU
    ondevice.setModelSettings({});
    ondevice.setDraftChoices({});
  });
  // decision 459: a small "mtp-…" GGUF from a repo is that repo's helper, not a model of its own
  it('an mtp- helper added from Hugging Face pairs with the models of its repo and is not listed as a model', () => {
    const repo = 'huihui-ai/Huihui-gemma-4-E4B-it-qat-q4_0-unquantized-abliterated-GGUF';
    const commit = 'a'.repeat(40);
    const main = { id: 'hf-aaaaaaaaaaaa', engine: 'llama', repo, commit, path: 'Huihui-gemma-4-E4B-it-qat-q4_0-unquantized-abliterated-Q4_K.gguf', size: 4.9e9, sha256: 'a'.repeat(64), name: 'Huihui-gemma-4-E4B-Q4_K' };
    const head = { id: 'hf-bbbbbbbbbbbb', engine: 'llama', repo, commit, path: 'mtp-ggml-model-bf16.gguf', size: 164e6, sha256: 'b'.repeat(64), name: 'mtp-ggml-model-bf16' };
    expect(ondevice.isHelperGguf(head)).toBe(true);
    expect(ondevice.isHelperGguf(main)).toBe(false);
    expect(ondevice.isHelperGguf({ path: 'Qwen3.5-9B-MTP-Q4_K_M.gguf', size: 5e9 })).toBe(false); // a model with its own head
    ondevice.setCustomModels([main, head]);
    expect(ondevice.allTextModels().map((m) => m.id)).toContain(main.id);
    expect(ondevice.allTextModels().map((m) => m.id)).not.toContain(head.id);
    expect(ondevice.customHelpers().map((m) => m.id)).toEqual([head.id]);
    const m = ondevice.textModelById(main.id);
    expect(ondevice.helperFor(m)?.id).toBe(head.id); // its own repo's, before Google's E4B helper
    expect(ondevice.helperOn(m)).toBeNull(); // not on the phone yet
    ondevice.setHelpersOnPhone([`${head.id}.gguf`]);
    expect(ondevice.helperOn(m)?.file).toBe(`${head.id}.gguf`);
    // search never suggests it
    expect(ondevice.suggestedFile([{ path: head.path, size: head.size, quant: 'BF16' }, { path: main.path, size: main.size, quant: 'Q4_K' }], null, {}).path).toBe(main.path);
    ondevice.setHelpersOnPhone([]);
    ondevice.setCustomModels([]);
  });
  // decision 544: a vision file ("mmproj…") from the model's repo, or ggml-org's Gemma 4 one, lets it read pictures
  it('a vision file pairs with the models of its repo (or a Gemma 4 of its size), is not a model, and makes it take pictures', () => {
    const repo = 'huihui-ai/Huihui-gemma-4-E2B-it-qat-q4_0-unquantized-abliterated-GGUF';
    const commit = 'c'.repeat(40);
    const main = { id: 'hf-cccccccccccc', engine: 'llama', repo, commit, path: 'Huihui-gemma-4-E2B-it-qat-q4_0-unquantized-abliterated-Q4_K.gguf', size: 3.4e9, sha256: 'c'.repeat(64), name: 'Huihui-gemma-4-E2B-Q4_K' };
    const vis = { id: 'hf-dddddddddddd', engine: 'llama', repo, commit, path: 'mmproj-model-bf16.gguf', size: 987e6, sha256: 'd'.repeat(64), name: 'mmproj-model-bf16' };
    const other = { id: 'hf-eeeeeeeeeeee', engine: 'llama', repo: 'someone/Other-GGUF', commit, path: 'Other-Q4_K_M.gguf', size: 2e9, sha256: 'e'.repeat(64), name: 'Other' };
    expect(ondevice.isVisionGguf(vis)).toBe(true);
    expect(ondevice.isVisionGguf({ path: 'mmproj-gemma-4-E2B-it-Q8_0.gguf', size: 5e8 })).toBe(true);
    expect(ondevice.isVisionGguf(main)).toBe(false);
    expect(ondevice.isVisionGguf({ path: 'gemmammprojector.gguf', size: 5e8 })).toBe(false); // the word, not a part of one
    ondevice.setCustomModels([main, vis, other]);
    expect(ondevice.allTextModels().map((m) => m.id)).not.toContain(vis.id);
    expect(ondevice.customVisions().map((m) => m.id)).toEqual([vis.id]);
    expect(ondevice.customVisions()[0].desc).toMatch(/Vision file – lets the models of huihui-ai\/Huihui-gemma-4-E2B/);
    const m = ondevice.textModelById(main.id);
    // its own repo's first, then ggml-org's E2B one (by its name); none on the phone yet
    expect(ondevice.visionsFor(m).map((v) => v.id)).toEqual([vis.id, 'vision-gemma4-e2b']);
    expect(ondevice.visionOn(m)).toBeNull();
    expect(ondevice.tuned(m).vision).toBeUndefined();
    // ggml-org's on the phone: used (the one on the phone comes first)
    ondevice.setHelpersOnPhone(['vision-gemma4-e2b.gguf']);
    expect(ondevice.visionOn(m)?.id).toBe('vision-gemma4-e2b');
    expect(ondevice.tuned(m).vision).toBe('vision-gemma4-e2b.gguf');
    ondevice.setHelpersOnPhone([`${vis.id}.gguf`, 'vision-gemma4-e2b.gguf']);
    expect(ondevice.visionOn(m)?.id).toBe(vis.id); // both: its own repo's
    // by what the engine read: an E4B-wide Gemma 4 gets the E4B one, whatever its name
    ondevice.setModelInfo({ [main.id]: { arch: 'gemma4', nEmbd: 2560 } });
    expect(ondevice.visionsFor(m).map((v) => v.id)).toEqual([vis.id, 'vision-gemma4-e4b']);
    ondevice.setModelInfo({});
    // another repo's model: none of these
    expect(ondevice.visionsFor(ondevice.textModelById(other.id))).toEqual([]);
    // the model list says it takes pictures only with its vision file on the phone
    const listed = (on) => {
      ondevice.setHelpersOnPhone(on);
      return mod.localModels({ [main.id]: { at: 1 }, [other.id]: { at: 1 } }).find((x) => x.id === `local:${main.id}`)?.modalities.input;
    };
    expect(listed([`${vis.id}.gguf`])).toContain('image/png');
    expect(listed([])).toEqual(['text']);
    // search never suggests it as the model to chat with
    expect(ondevice.suggestedFile([{ path: vis.path, size: vis.size, quant: 'BF16' }, { path: main.path, size: main.size, quant: 'Q4_K' }], null, {}).path).toBe(main.path);
    ondevice.setHelpersOnPhone([]);
    ondevice.setCustomModels([]);
  });
  it('the chat goes with its newest pictures (decision 544): the older ones are noted, and each counts against the room', () => {
    const pic = (n) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,P${n}` } });
    const chat = [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: [{ type: 'text', text: 'Look at these.' }, pic(1), pic(2)] },
      { role: 'assistant', content: 'Two pictures.' },
      { role: 'user', content: [pic(3), { type: 'text', text: 'And this one?' }] },
    ];
    const out = ondevice.llamaMessages(chat, 4096, 512, 1, 2);
    const users = out.filter((x) => x.role === 'user');
    expect(users[0].images).toEqual(['data:image/png;base64,P2']); // the newest two of the chat: P2 and P3
    expect(users[0].content).toMatch(/\[A picture was here\.\]/);
    expect(users[1].images).toEqual(['data:image/png;base64,P3']);
    expect(users[1].content).toBe('And this one?');
    // no vision file: none are sent, and each turn says pictures were there
    const none = ondevice.llamaMessages(chat, 4096, 512, 1, 0);
    expect(none.some((x) => x.images)).toBe(false);
    expect(none.find((x) => x.role === 'user').content).toMatch(/\[2 pictures were here\.\]/);
    // a message that is only a picture is kept
    const only = ondevice.llamaMessages([{ role: 'user', content: [pic(9)] }], 4096, 512, 1, 4);
    expect(only).toEqual([{ role: 'user', content: '', images: ['data:image/png;base64,P9'] }]);
    // the pictures take their room: a long history is cut sooner with them than without
    const long = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Message ${i} `.repeat(30) }));
    const withPics = [...long, { role: 'user', content: [pic(1), pic(2), pic(3), pic(4), { type: 'text', text: 'What now?' }] }];
    expect(ondevice.llamaMessages(withPics, 4096, 512, 1, 4).length).toBeLessThan(ondevice.llamaMessages(withPics, 4096, 512, 1, 0).length);
  });
  it('a model with its vision file gets the pictures as files, and the vision file by name (decision 544)', async () => {
    const repo = 'huihui-ai/Huihui-gemma-4-E2B-it-qat-q4_0-unquantized-abliterated-GGUF';
    const commit = 'c'.repeat(40);
    const main = { id: 'hf-cccccccccccc', engine: 'llama', repo, commit, path: 'Huihui-gemma-4-E2B-it-qat-q4_0-unquantized-abliterated-Q4_K.gguf', size: 3.4e9, sha256: 'c'.repeat(64), name: 'Huihui-gemma-4-E2B-Q4_K' };
    const vis = { id: 'hf-dddddddddddd', engine: 'llama', repo, commit, path: 'mmproj-model-bf16.gguf', size: 987e6, sha256: 'd'.repeat(64), name: 'mmproj-model-bf16' };
    mod.syncOnDevice({ custom: [main, vis], installed: { [main.id]: { at: 1 }, [vis.id]: { at: 1 } } });
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/AAAA' } }] }];
    const p = run({ model: `local:${main.id}`, messages });
    await new Promise((r) => setTimeout(r, 30));
    const c = calls_().at(-1);
    expect(c.vision).toBe(`${vis.id}.gguf`);
    expect(c.messages.at(-1).images).toEqual(['/9j/AAAA']); // the file itself, without its data: prefix
    emit('done', { id: c.id, text: 'A cat.', pictures: 1 });
    await p;
    // its vision file gone: no pictures, and no file asked for
    mod.syncOnDevice({ custom: [main, vis], installed: { [main.id]: { at: 1 } } });
    const p2 = run({ model: `local:${main.id}`, messages });
    await new Promise((r) => setTimeout(r, 30));
    const c2 = calls_().at(-1);
    expect(c2.vision).toBe('');
    expect(c2.messages.at(-1).images).toBeUndefined();
    expect(c2.messages.at(-1).content).toMatch(/A picture was here/);
    emit('done', { id: c2.id, text: 'ok' });
    await p2;
    mod.syncOnDevice({ custom: [], installed: {} });
  });
  // decision 347: a helper model for a Gemma 4 GGUF without its own MTP head
  it('a Gemma 4 GGUF is paired with its helper by what the engine read, else by its name; the speed test says what fell back', () => {
    const g = { id: 'hf-111111111111', engine: 'llama', custom: true, name: 'Huihui-gemma-4-E2B-it-abliterated-Q4_0', file: 'hf-111111111111.gguf', ctx: 4096 };
    expect(ondevice.helperFor(g)?.id).toBe('helper-gemma4-e2b');
    expect(ondevice.helperFor({ ...g, name: 'tiny', path: 'x/gemma-4-e4b-it-Q4_0.gguf' })?.id).toBe('helper-gemma4-e4b');
    expect(ondevice.helperFor({ ...g, name: 'Llama 3' })).toBeNull();
    expect(ondevice.helperFor({ ...g, arch: 'llama' })).toBeNull(); // Hugging Face says it is not Gemma 4
    expect(ondevice.helperFor({ ...g, mtp: true })).toBeNull(); // its own head
    // the engine's word wins over the name: a Gemma 4 of the E4B width named E2B gets the E4B helper
    ondevice.setModelInfo({ [g.id]: { arch: 'gemma4', nEmbd: 2560 } });
    expect(ondevice.helperFor(g)?.id).toBe('helper-gemma4-e4b');
    ondevice.setModelInfo({ [g.id]: { arch: 'qwen3', nEmbd: 2560 } });
    expect(ondevice.helperFor(g)).toBeNull();
    // named MTP, but the engine found no head in it (347 review): the helper stands in; with a head, not
    ondevice.setModelInfo({ [g.id]: { arch: 'gemma4', nEmbd: 1536, ownHead: false } });
    expect(ondevice.helperFor({ ...g, mtp: true })?.id).toBe('helper-gemma4-e2b');
    expect(ondevice.speedLines({ ...g, mtp: true }, { plain: 10, mtp: 12, draft: 2, helper: true }).join(' ')).toContain('Helper model: on');
    ondevice.setModelInfo({ [g.id]: { arch: 'gemma4', nEmbd: 1536, ownHead: true } });
    expect(ondevice.helperFor({ ...g, mtp: true })).toBeNull();
    ondevice.setModelInfo({});
    // only once on the phone: then it guesses as a model with an MTP head does
    expect(ondevice.tuned(g).helper).toBeUndefined();
    ondevice.setHelpersOnPhone(['helper-gemma4-e2b.gguf']);
    expect(ondevice.tuned(g)).toMatchObject({ mtp: true, helper: 'helper-gemma4-e2b.gguf' });
    ondevice.setDraftChoices({ [g.id]: { draft: 3, backend: 'cpu' } });
    expect(ondevice.draftFor(ondevice.tuned(g))).toBe(3);
    ondevice.setModelSettings({ [g.id]: { mtp: 'off' } });
    expect(ondevice.draftFor(ondevice.tuned(g))).toBe(0);
    ondevice.setModelSettings({});
    ondevice.setDraftChoices({});
    ondevice.setHelpersOnPhone([]);
    // the speed test's words: the helper, one not used and why, flash attention off, a step split with the CPU
    const lines = (d) => ondevice.speedLines(g, { plain: 10, mtp: 12, draft: 2, accepted: 5, drafted: 9, backend: 'gpu', ...d }).join(' ');
    expect(lines({ helper: true })).toContain('Helper model: on, guessing 2 ahead – 12.0 tokens/s with it, 10.0 without (5 of 9 guesses taken).');
    expect(lines({ helper: false, helperWhy: 'the helper is made for another size of Gemma 4 (width 2560, this model 1536)', draft: 0 })).toContain('Helper model not used: the helper is made for another size of Gemma 4 (width 2560, this model 1536).');
    // not taken, and no reason given (347 review): still said, not "with it"
    expect(lines({ helper: false, draft: 0 })).toContain('Helper model not used – the engine did not take it.');
    expect(lines({ helper: false, draft: 0 })).not.toContain('with it');
    // the writing step's count (the last of "pp / tg"); two pieces is usual on the GPU (the words are looked up on the CPU)
    expect(lines({ fa: 'off (the GPU does not take it for this model)', splits: '37 / 3' })).toContain('Flash attention off (the GPU does not take it for this model). Each word is written in 3 pieces between the GPU and the CPU (2 is usual)');
    expect(lines({ splits: '2' })).not.toContain('pieces');
    expect(lines({ splits: '5 / 2' })).not.toContain('pieces');
    expect(lines({ fa: 'on', splits: '1' })).not.toMatch(/Flash|pieces/);
    expect(lines({})).not.toContain('Helper');
    // decision 436: a file bigger than the RAM holds, run from storage – said with the engine's words
    expect(lines({ backend: 'cpu', stream: 'the 18.6 GB file is more than the 11.2 GB of RAM holds' })).toContain('Runs from storage: the 18.6 GB file is more than the 11.2 GB of RAM holds.');
    expect(lines({ stream: '' })).not.toContain('storage');
  });
  it('the speed test does not keep guessing when the engine did not take the helper (347 review)', async () => {
    globalThis.__ocmLlama.chat = async (o) => {
      calls.push(o);
      // faster with "guessing" – but nothing was guessed: the helper was refused
      setTimeout(() => emit('done', { id: o.id, decodeTps: o.draft ? 15 : 10, prefillTps: 100, backend: 'cpu', threads: 4, fastCores: 4, helper: false }), 1);
    };
    const m = { ...ondevice.textModelById('qwen3.5-2b-mtp'), mtp: true, helper: 'helper-gemma4-e2b.gguf' };
    const before = calls.length;
    const r = await mod.llamaSpeedTest(m);
    expect(r).toMatchObject({ draft: 0, helper: false });
    expect(calls.slice(before).filter((x) => x.draft).every((x) => x.helper === 'helper-gemma4-e2b.gguf')).toBe(true);
    // taken: the faster guessing is kept
    globalThis.__ocmLlama.chat = async (o) => {
      calls.push(o);
      setTimeout(() => emit('done', { id: o.id, decodeTps: o.draft ? 15 : 10, prefillTps: 100, backend: 'cpu', threads: 4, fastCores: 4, helper: true }), 1);
    };
    expect((await mod.llamaSpeedTest(m)).draft).toBeGreaterThan(0);
  });
  it('a helper on the phone is sent with the request; the engine says the kind of model it loaded', async () => {
    const g = { id: 'hf-222222222222', engine: 'llama', custom: true, name: 'gemma-4-E2B-it-Q4_0', file: 'hf-222222222222.gguf', ctx: 4096, sha256: '2'.repeat(64), repo: 'acme/x', commit: 'c'.repeat(40), path: 'gemma-4-E2B-it-Q4_0.gguf', size: 100 };
    ondevice.setCustomModels([g]);
    ondevice.setHelpersOnPhone(['helper-gemma4-e2b.gguf']);
    ondevice.setDraftChoices({ [g.id]: { draft: 2, backend: 'cpu' } });
    const seen = [];
    mod.setOnModelInfo((m, info) => seen.push([m.id, info]));
    globalThis.__ocmLlama.chat = async (o) => calls.push(o); // the reply as the test says it (no speed-test fake)
    await run({ model: 'local:hf-222222222222', sessionId: 'c8', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y', arch: 'gemma4', nEmbd: 1536, ownHead: false }) });
    expect(calls.filter((x) => x.id && !x.id.startsWith('t')).at(-1)).toMatchObject({ name: 'hf-222222222222.gguf', draft: 2, helper: 'helper-gemma4-e2b.gguf' });
    expect(seen.at(-1)).toEqual(['hf-222222222222', { arch: 'gemma4', nEmbd: 1536, ownHead: false }]);
    // not guessing: the helper is not sent (347 review)
    ondevice.setDraftChoices({ [g.id]: { draft: 0, backend: 'cpu' } });
    await run({ model: 'local:hf-222222222222', sessionId: 'c9', messages: [{ role: 'user', content: 'x' }], after: (h, c) => emit('done', { id: c.id, text: 'y' }) });
    expect(calls.filter((x) => x.id && !x.id.startsWith('t')).at(-1)).toMatchObject({ draft: 0, helper: '' });
    mod.setOnModelInfo(null);
    ondevice.setDraftChoices({});
    ondevice.setHelpersOnPhone([]);
    ondevice.setCustomModels([]);
  });
});
