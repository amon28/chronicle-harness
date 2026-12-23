import { beforeAll, describe, expect, it } from 'vitest';

// decision 620: the phone's own models for programs in the app's Linux
const calls = [];
const cancels = [];
const subs = {};
globalThis.__ocmLlama = {
  addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
  chat: async (o) => calls.push(o),
  cancel: async ({ id }) => {
    cancels.push(id);
    setTimeout(() => emit('done', { id, text: '', stopped: 'cancelled' }), 5);
  },
  unload: async () => {},
};
const emit = (n, e) => (subs[n] || []).forEach((f) => f(e));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));
let A, L, O;
beforeAll(async () => {
  A = await import('../../src/localapi.js');
  L = await import('../../src/localllm.js');
  O = await import('../../src/ondevice.js');
});
const M = 'qwen3.5-2b-mtp';
/** The whole of it on a stand-in engine: what a program is sent, as text. */
function server(more = {}) {
  const out = {};
  const api = A.createLocalApi({
    models: () => L.localModels({ [M]: true, 'gemma-4-e2b': true }),
    engine: (id) => O.tuned(O.textModelById(id)),
    appBusy: L.localBusy,
    run: L.streamLocal,
    reply: (rid, p) => (out[rid] ||= []).push(p),
    ...more,
  });
  L.setGiveWay(() => api.stop(true));
  const ask = (rid, body, path = '/v1/chat/completions', method = 'POST') => api.handle({ rid, method, path, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = (rid) => (out[rid] || []).map((p) => p.text || '').join('');
  const status = (rid) => out[rid]?.find((p) => p.status)?.status;
  const events = (rid) => text(rid).split('\n\n').filter((x) => x.startsWith('data: {')).map((x) => JSON.parse(x.slice(6)));
  return { api, out, ask, text, status, json: (rid) => JSON.parse(text(rid)), events };
}
const hi = { model: M, messages: [{ role: 'user', content: 'hi' }] };

describe('the API for programs in Linux', () => {
  it('lists the downloaded models by their plain names', () => {
    const s = server();
    s.ask('m', '', '/v1/models', 'GET');
    expect(s.json('m').data.map((m) => m.id)).toEqual(expect.arrayContaining([M, 'gemma-4-e2b']));
    s.ask('n', '', '/v1/embeddings');
    expect([s.status('n'), s.json('n').error.code]).toEqual([404, 'not_found']);
    s.ask('o', '{', '/v1/chat/completions');
    expect(s.json('o').error.code).toBe('not_json');
  });
  it('answers whole, beside the memory of the chat, with the counts', async () => {
    const s = server();
    s.ask('a', { ...hi, temperature: 0, max_tokens: 50 });
    await tick();
    const c = calls.at(-1);
    expect(c).toMatchObject({ side: true, temperature: 0, maxOutput: 50, messages: [{ role: 'user', content: 'hi' }] });
    emit('token', { id: c.id, text: 'Hello' });
    emit('done', { id: c.id, text: 'Hello', generated: 3, prompt: 9 });
    await tick();
    expect(s.json('a')).toMatchObject({ object: 'chat.completion', model: M, choices: [{ message: { role: 'assistant', content: 'Hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 } });
    expect(s.api.now()).toBe(null);
  });
  it('streams, stops at a stop text cut over two pieces, and is free again', async () => {
    const s = server();
    s.ask('b', { ...hi, stream: true, stop: 'END', stream_options: { include_usage: true } });
    await tick();
    const c = calls.at(-1);
    for (const t of ['one E', 'xtra E', 'ND two']) emit('token', { id: c.id, text: t });
    await tick(40);
    expect(cancels).toContain(c.id);
    expect(s.events('b').map((e) => e.choices[0]?.delta.content || '').join('')).toBe('one Extra ');
    expect(s.events('b').at(-1).usage.completion_tokens).toBe(3);
    expect(s.text('b').endsWith('data: [DONE]\n\n')).toBe(true);
    expect(s.out.b.at(-1).end).toBe(true);
    expect(s.api.now()).toBe(null);
  });
  it('gives a tool call as OpenAI does, and takes its result back', async () => {
    const s = server();
    const tools = [{ type: 'function', function: { name: 'get_weather', description: 'The weather.', parameters: { type: 'object', properties: { city: { type: 'string', description: 'Which city' } }, required: ['city'] } } }];
    s.ask('c', { ...hi, tools, stream: true });
    await tick();
    const c = calls.at(-1);
    expect(c.messages[0].content).toContain('get_weather(city)');
    expect(c.messages[0].content).toContain('Which city');
    emit('token', { id: c.id, text: '<tool_call>{"name": "get_weather", "arguments": {"city": "Oslo"}}</tool_call>' });
    emit('done', { id: c.id, text: '' });
    await tick();
    const last = s.events('c').slice(-2);
    expect(last[0].choices[0].delta.tool_calls[0]).toMatchObject({ index: 0, type: 'function', function: { name: 'get_weather', arguments: '{"city":"Oslo"}' } });
    expect(last[1].choices[0].finish_reason).toBe('tool_calls');
    s.ask('d', { ...hi, messages: [...hi.messages, { role: 'assistant', content: null, tool_calls: last[0].choices[0].delta.tool_calls }, { role: 'tool', tool_call_id: last[0].choices[0].delta.tool_calls[0].id, content: 'rain' }] });
    await tick();
    expect(calls.at(-1).messages.at(-1).content).toContain('<tool_response name="get_weather">\nrain');
    emit('done', { id: calls.at(-1).id, text: '' });
    await tick();
  });
  it('one at a time; a chat in the app goes first and the program is told', async () => {
    const s = server();
    s.ask('e', { ...hi, stream: true });
    s.ask('f', hi);
    expect([s.status('f'), s.json('f').error.code, s.out.f.at(-1).retryAfter]).toEqual([503, 'model_busy', 5]);
    await tick();
    const c = calls.at(-1);
    emit('token', { id: c.id, text: 'half' });
    const chat = new Promise((r) => L.streamLocal({ model: `local:${M}`, sessionId: 'c1', messages: hi.messages }, { onDone: r, onError: r }));
    await tick(60);
    expect(cancels).toContain(c.id);
    expect(s.events('e').at(-1).error.code).toBe('gave_way');
    s.ask('g', hi);
    expect(s.json('g').error.message).toContain('a chat in Chronicle');
    emit('done', { id: calls.at(-1).id, text: '' });
    await chat;
  });
  it('a program that hung up stops the model; an error is said in plain words', async () => {
    const s = server();
    s.ask('h', hi);
    await tick();
    const c = calls.at(-1);
    s.api.gone('h');
    await tick();
    expect(cancels).toContain(c.id);
    s.ask('i', hi);
    await tick();
    emit('error', { id: calls.at(-1).id, message: 'the model could not read the chat (out of memory?) at /data/user/0/x/files/m.gguf' });
    await tick();
    expect(s.status('i')).toBe(500);
    expect(s.json('i').error.code).toBe('out_of_memory');
    expect(s.text('i')).not.toContain('/data/user');
    // too long as the engine counts: said, not sent again with less of it
    const n = calls.length;
    s.ask('j', hi);
    await tick();
    emit('error', { id: calls.at(-1).id, message: 'too long', tooLong: true });
    await tick();
    expect([s.status('j'), s.json('j').error.code, calls.length]).toEqual([400, 'context_length_exceeded', n + 1]);
  });
  it('refuses what it cannot do instead of doing something else', () => {
    const s = server();
    const code = (id, more) => (s.ask(id, { ...hi, ...more }), s.json(id).error.code);
    expect(code('1', { model: 'gpt-5' })).toBe('model_not_found');
    expect(code('2', { model: undefined })).toBe('model_not_found'); // two are there, none in memory
    expect(code('3', { response_format: { type: 'json_object' } })).toBe('unsupported');
    expect(code('4', { messages: [] })).toBe('invalid_request');
    expect(code('5', { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }] })).toBe('no_vision');
    expect(code('6', { messages: [{ role: 'user', content: 'x'.repeat(40000) }] })).toBe('context_length_exceeded');
    expect(code('7', { messages: [{ role: 'system', content: 'x'.repeat(9000) }, { role: 'user', content: 'hi' }] })).toBe('context_length_exceeded'); // it would have been cut at half
    expect(code('8', { model: 'gemma-4-e2b', messages: [{ role: 'user', content: 'x'.repeat(40000) }] })).toBe('context_length_exceeded');
    expect(code('9', { n: 2 })).toBe('invalid_request');
  });
  it('takes a picture only as data, for a model that sees', () => {
    const list = [{ id: 'v', vision: true }];
    const pic = (url) => ({ messages: [{ role: 'user', content: [{ type: 'text', text: 'what?' }, { type: 'image_url', image_url: { url } }] }] });
    expect(A.readChatRequest(pic('data:image/png;base64,AAAA'), list).args.messages[0].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
    for (const u of ['http://192.168.1.1/a.png', 'https://example.com/a.png', 'data:text/html;base64,AAAA']) expect(() => A.readChatRequest(pic(u), list)).toThrow('links are not opened');
  });
});

describe('the variables and the key', () => {
  it('go to the shells only when ticked, never to the agents, and the key is hidden either way', async () => {
    const K = await import('../../src/agentkeys.js');
    const key = A.newApiKey();
    expect(key).toMatch(/^chr-[0-9a-f]{48}$/);
    const ran = [];
    K.setOwnVars(A.apiVars({ on: true, env: false }, key, 18434), A.API_NOTE);
    await K.syncShellKeys(async (c) => ran.push(c), 's1');
    expect(ran).toEqual([]);
    expect(K.maskKeys(`Bearer ${key}`)).toBe('Bearer [key CHRONICLE_AI_KEY]');
    expect(K.ownVarNote()).toBe('');
    K.setOwnVars(A.apiVars({ on: true, env: true }, key, 18434), A.API_NOTE);
    await K.syncShellKeys(async (c) => ran.push(c), 's1');
    expect(ran[0]).toContain(`export CHRONICLE_AI_KEY='${key}'`);
    expect(ran[0]).toContain("export CHRONICLE_AI_URL='http://127.0.0.1:18434/v1'");
    expect(K.agentEnvLines().join('\n')).not.toContain('CHRONICLE_AI');
    expect(K.ownVarNote()).toContain('CHRONICLE_AI_URL');
    // switched off: taken out of the shell again
    K.setOwnVars(A.apiVars({ on: false, env: true }, key, 0), A.API_NOTE);
    await K.syncShellKeys(async (c) => ran.push(c), 's1');
    expect(ran[1]).toContain('unset "$_k"');
    expect(ran[1]).not.toContain('export');
    K.setOwnVars([]);
  });
  it('are in no backup, not even one with the keys, and a backup does not open the port', async () => {
    const { backupHead } = await import('../../src/backup.js');
    const { splitSecrets } = await import('../../src/store.js');
    const s = { localApiKey: 'chr-secret-value', localApi: { on: true, env: true }, apiKey: 'k' };
    for (const o of [{}, { includeKeys: true }, { everything: true }]) expect(JSON.stringify(backupHead(s, o))).not.toMatch(/chr-secret|localApi/);
    const { secrets, clean } = splitSecrets(s);
    expect(secrets.localApiKey).toBe('chr-secret-value');
    expect(clean.localApiKey).toBe('');
  });
});
