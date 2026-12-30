// Decision 715 (area 03 gone through again): what providers really send and refuse. Each of these failed before it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetApi, forgetUnsupported, setModelRoutes, streamChat, unsupportedParams } from '../../src/api.js';
import { toAnthropicMessages } from '../../src/anthropic.js';
import { fitAfterContextError, parseContextError } from '../../src/contexterror.js';
import { runSubagent } from '../../src/subagent.js';
import { setOwnKeys } from '../../src/ownkeys.js';
import { isTransientError, rateWait } from '../../src/transient.js';

const pv = (x = {}) => ({ id: 'pvR', name: 'Mine', baseUrl: 'https://api.example.test/v1', apiKey: 'k', auth: 'bearer', via: 'browser', ...x });
const model = (x = {}) => ({ id: 'pvR:deep', apiModel: 'deep', source: 'custom', providerId: 'pvR', ...x });
const sse = (...events) => new Response(events.map((x) => `data: ${typeof x === 'string' ? x : JSON.stringify(x)}\n\n`).join(''), { status: 200 });
const run = (o = {}) =>
  new Promise((resolve) => {
    const out = { text: '', thought: '', calls: null };
    streamChat({}, { model: 'pvR:deep', sessionId: 's', messages: [{ role: 'user', content: 'hi' }], ...o }, { onContent: (t) => (out.text += t), onReasoning: (t) => (out.thought += t), onToolCalls: (c) => (out.calls = c), onDone: (reason) => resolve({ ...out, reason }), onError: (e) => resolve({ ...out, error: e.message }) });
  });
let asked;
const answer = (fn) =>
  vi.stubGlobal('fetch', async (url, o) => {
    const body = JSON.parse(o.body);
    asked.push(body);
    return fn(body);
  });

beforeEach(() => ((asked = []), forgetApi(), forgetUnsupported(), setModelRoutes([model()], [pv()])));
afterEach(() => vi.unstubAllGlobals());

describe('a stream in the shape some providers send', () => {
  it('Mistral: thinking and words come as a list of parts', async () => {
    answer(() =>
      sse(
        { choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'Let me see.' }] }] } }] },
        { choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: ' Yes.' }] }, { type: 'text', text: 'It is' }] } }] },
        { choices: [{ delta: { content: ' 42.' }, finish_reason: 'stop' }] },
        '[DONE]',
      ),
    );
    expect(await run()).toMatchObject({ text: 'It is 42.', thought: 'Let me see. Yes.', reason: 'stop' });
  });
  it('two calls that both say index 0 stay two calls', async () => {
    const call = (id, name, args) => ({ choices: [{ delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: args } }] } }] });
    answer(() => sse(call('a1', 'read_file', '{"path":"a'), { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '.txt"}' } }] } }] }, call('b2', 'read_file', '{"path":"b.txt"}'), { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }, '[DONE]'));
    expect((await run()).calls.map((c) => [c.id, c.name, c.arguments])).toEqual([
      ['a1', 'read_file', '{"path":"a.txt"}'],
      ['b2', 'read_file', '{"path":"b.txt"}'],
    ]);
  });
  it('a call whose id comes with every piece is still one call', async () => {
    const piece = (args, name) => ({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a1', function: { ...(name ? { name } : {}), arguments: args } }] } }] });
    answer(() => sse(piece('{"path":', 'read_file'), piece('"a.txt"}'), '[DONE]'));
    expect((await run()).calls).toMatchObject([{ id: 'a1', name: 'read_file', arguments: '{"path":"a.txt"}' }]);
  });
  it('Gemini: the signature of a call is kept with it', async () => {
    const extra_content = { google: { thought_signature: 'SIG' } };
    answer(() => sse({ choices: [{ delta: { tool_calls: [{ id: 'g1', type: 'function', function: { name: 'read_file', arguments: '{}' }, extra_content }] } }] }, '[DONE]'));
    expect((await run()).calls).toMatchObject([{ id: 'g1', extra_content }]);
  });
  it('…and a helper gives it back in its next step', async () => {
    const extra_content = { google: { thought_signature: 'SIG' } };
    const sent = [];
    await runSubagent({ task: 't', tools: [{ type: 'function', function: { name: 'read_file' } }], mode: 'read', runTool: async () => ({ ok: true, result: 'x' }), chat: async ({ messages }) => (sent.push([...messages]), sent.length === 1 ? { content: '', toolCalls: [{ id: 'g1', name: 'read_file', arguments: '{}', extra_content }] } : { content: 'done' }) });
    expect(sent[1].find((m) => m.tool_calls).tool_calls[0]).toMatchObject({ id: 'g1', extra_content });
  });
});

describe('an error inside a 200', () => {
  it('its number is read: a 502 is tried again, a 429 waited for', async () => {
    answer(() => sse({ choices: [{ delta: {}, finish_reason: 'error' }], error: { code: 502, message: 'Provider returned error' } }));
    const e = (await run()).error;
    expect(e).toContain('HTTP 502');
    expect(isTransientError(e)).toBe(true);
    answer(() => sse({ error: { code: 429, message: 'Provider returned error' } }));
    expect(rateWait({ message: (await run()).error })).toBe(15);
  });
  it('OpenAI Responses: server_error is a 500', async () => {
    setModelRoutes([model()], [pv({ api: 'responses' })]);
    answer(() => sse({ type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message: 'An error occurred while processing your request.' } } }));
    expect(isTransientError((await run()).error)).toBe(true);
    answer(() => sse({ type: 'error', code: 'server_error', message: 'The server had an error while processing your request.' }));
    expect(isTransientError((await run()).error)).toBe(true);
  });
  it('a key it repeats is not shown', async () => {
    setOwnKeys({ apiKey: 'secret-key-123456' });
    answer(() => sse({ error: { message: 'Bad key secret-key-123456' } }));
    expect((await run()).error).toBe('Bad key [your key]');
    setOwnKeys({});
  });
});

describe('Max reply of an endpoint', () => {
  it('a model that refuses max_tokens is asked without it', async () => {
    setModelRoutes([model()], [pv({ maxTokens: 4000 })]);
    answer((b) => (b.max_tokens ? new Response(JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }), { status: 400 }) : sse({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })));
    expect(await run()).toMatchObject({ text: 'ok' });
    expect(unsupportedParams('pvR:deep')).toEqual(['max_tokens']);
    expect(await run()).toMatchObject({ text: 'ok' });
    expect(asked.map((b) => b.max_tokens)).toEqual([4000, undefined, undefined]);
  });
});

describe('tool calls another model made', () => {
  const step = (id) => [
    { role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: id, content: `of ${id}` },
  ];
  it('Claude takes only letters, digits, _ and - in their ids, each once', () => {
    const { messages } = toAnthropicMessages([{ role: 'user', content: 'go' }, ...step('functions.read_file:0'), ...step('functions.read_file:0'), ...step('toolu_1')]);
    const uses = messages.flatMap((m) => m.content.filter((b) => b.type === 'tool_use').map((b) => b.id));
    const results = messages.flatMap((m) => m.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id));
    expect(uses.every((id) => /^[a-zA-Z0-9_-]+$/.test(id))).toBe(true);
    expect(new Set(uses).size).toBe(3);
    expect(results).toEqual(uses);
    expect(uses[2]).toBe('toolu_1');
  });
  it('Mistral takes nine letters and digits', async () => {
    setModelRoutes([model()], [pv({ baseUrl: 'https://api.mistral.ai/v1' })]);
    answer(() => sse({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }));
    await run({ messages: [{ role: 'user', content: 'go' }, ...step('toolu_01AbCdEf'), ...step('toolu_01AbCdEg'), ...step('kgOYVL46d')] });
    const sent = asked[0].messages;
    const uses = sent.flatMap((m) => (m.tool_calls || []).map((c) => c.id));
    expect(uses.every((id) => /^[a-zA-Z0-9]{9}$/.test(id))).toBe(true);
    expect(new Set(uses).size).toBe(3);
    expect(sent.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual(uses);
    expect(uses[2]).toBe('kgOYVL46d');
  });
});

describe('"too long", in the words of more servers', () => {
  it('llama.cpp, LM Studio, Kimi, GLM, Grok', () => {
    expect(parseContextError('HTTP 400 – exceed_context_size_error: request (9012 tokens) exceeds the available context size (8192 tokens), try increasing it')).toEqual({ limit: 8192, requested: 9012 });
    expect(parseContextError('HTTP 400 – The number of tokens to keep from the initial prompt is greater than the context length. Try to load the model with a larger context length, or provide a shorter input')).toEqual({ limit: 0, requested: 0 });
    expect(parseContextError('HTTP 400 – Invalid request: Your request exceeded model token limit: 262144 (requested: 300000)')).toEqual({ limit: 262144, requested: 300000 });
    expect(parseContextError('HTTP 400 – tokens in request more than max tokens allowed')).toEqual({ limit: 0, requested: 0 });
    expect(parseContextError('HTTP 400 – Prompt exceeds max length')).toEqual({ limit: 0, requested: 0 });
    const x = parseContextError("HTTP 400 – This model's maximum prompt length is 131072 but the request contains 173513 tokens.");
    expect(x).toEqual({ limit: 131072, requested: 173513 });
    expect(fitAfterContextError(x, 0)).toBe(111411);
  });
});

it('a model whose endpoint was removed is refused, not sent to OpenCode', async () => {
  const urls = [];
  vi.stubGlobal('fetch', async (url) => (urls.push(String(url)), sse({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })));
  setModelRoutes([model()], []);
  expect((await run()).error).toContain('no longer in Settings');
  expect(urls).toEqual([]);
});
