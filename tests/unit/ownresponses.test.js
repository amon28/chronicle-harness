import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetApi, forgetUnsupported, learnedResponses, refusedParam, setModelRoutes, streamChat, wantsOtherApi } from '../../src/api.js';
import { reasoningEchoRefused } from '../../src/context.js';

// decision 612: an endpoint of your own on the Responses API – set so, or found by Auto and remembered
const ONLY = "HTTP 404 – invalid_request_error: This model is only supported in v1/responses and not in v1/chat/completions.";
const pv = (x = {}) => ({ id: 'pvR', name: 'Mine', baseUrl: 'https://api.example.test/v1', apiKey: 'k', auth: 'bearer', via: 'browser', ...x });
const model = (x = {}) => ({ id: 'pvR:deep', apiModel: 'deep', source: 'custom', providerId: 'pvR', ...x });
const chatOk = () => new Response('data: {"choices":[{"delta":{"content":"chat"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200 });
const respOk = () => new Response(['{"type":"response.output_text.delta","output_index":0,"delta":"resp"}', '{"type":"response.completed","response":{"status":"completed"}}'].map((x) => `data: ${x}\n\n`).join(''), { status: 200 });
const no = (status, message) => new Response(JSON.stringify({ error: { message } }), { status });
const tools = [{ type: 'function', function: { name: 'list_files', description: 'd', parameters: { type: 'object' } } }];
const run = (o = {}) =>
  new Promise((resolve) => {
    let text = '';
    streamChat({}, { model: 'pvR:deep', sessionId: 's', messages: [{ role: 'user', content: 'hi' }], ...o }, { onContent: (t) => (text += t), onDone: () => resolve(text), onError: (e) => resolve(`✗ ${e.message}`) });
  });
let asked;
const answer = (fn) =>
  vi.stubGlobal('fetch', async (url, o) => {
    const api = String(url).endsWith('/responses') ? 'responses' : 'chat';
    const body = JSON.parse(o.body);
    asked.push({ api, url: String(url), body });
    return fn(api, body);
  });

describe('own endpoints and the Responses API (decision 612)', () => {
  beforeEach(() => ((asked = []), forgetApi(), forgetUnsupported()));
  afterEach(() => vi.unstubAllGlobals());

  it('Auto: chat completions where they work, and nothing else is asked', async () => {
    setModelRoutes([model()], [pv()]);
    answer(chatOk);
    expect(await run()).toBe('chat');
    expect(asked.map((x) => x.api)).toEqual(['chat']);
    expect(learnedResponses('pvR')).toEqual([]);
  });
  it('Auto: refused there, asked on Responses once, and from then on at once', async () => {
    setModelRoutes([model()], [pv()]);
    answer((api) => (api === 'chat' ? no(404, 'This model is only supported in v1/responses and not in v1/chat/completions.') : respOk()));
    expect(await run()).toBe('resp');
    expect(await run()).toBe('resp');
    expect(asked.map((x) => x.api)).toEqual(['chat', 'responses', 'responses']);
    expect(asked[1].url).toBe('https://api.example.test/v1/responses');
    expect(asked[1].body).toMatchObject({ model: 'deep', store: false, input: [{ role: 'user', content: 'hi' }] });
    expect(asked[1].body).not.toHaveProperty('stream_options');
    expect(learnedResponses('pvR')).toEqual(['deep']);
    forgetApi('pvR');
    expect(learnedResponses('pvR')).toEqual([]);
  });
  it('Auto: the path is on neither side – the first answer is what is said, nothing is remembered', async () => {
    setModelRoutes([model()], [pv()]);
    answer((api) => no(404, api === 'chat' ? 'no route here' : 'nor here'));
    expect(await run()).toBe('✗ HTTP 404 – no route here');
    expect(asked).toHaveLength(2);
    expect(learnedResponses('pvR')).toEqual([]);
  });
  it('set by hand: only that one', async () => {
    answer((api) => (api === 'chat' ? no(404, 'only supported in v1/responses') : respOk()));
    setModelRoutes([model()], [pv({ api: 'chat' })]);
    expect(await run()).toMatch(/^✗ HTTP 404/);
    setModelRoutes([model()], [pv({ api: 'responses', maxTokens: 900 })]);
    expect(await run({ reasoningEffort: 'high', tools, samplers: { min_p: 0.1, top_p: 0.9 } })).toBe('resp');
    expect(asked.map((x) => x.api)).toEqual(['chat', 'responses']);
    expect(asked[1].body).toMatchObject({ max_output_tokens: 900, top_p: 0.9, reasoning: { effort: 'high', summary: 'auto' }, tools: [{ type: 'function', name: 'list_files', strict: false }] });
    expect(asked[1].body).not.toHaveProperty('min_p');
  });
  it("a list that says a model is only there: asked there first", async () => {
    setModelRoutes([model({ responsesOnly: true })], [pv()]);
    answer(respOk);
    expect(await run()).toBe('resp');
    expect(asked).toHaveLength(1);
  });
  it('what a model does not take is left out: sealed thinking, summaries', async () => {
    setModelRoutes([model()], [pv({ api: 'responses' })]);
    answer((_api, b) => (b.include ? no(400, 'Encrypted content is not supported with this model.') : b.reasoning?.summary ? no(400, 'Your organization must be verified to generate reasoning summaries.') : respOk()));
    expect(await run({ reasoningEffort: 'low' })).toBe('resp');
    expect(asked).toHaveLength(3);
    expect(asked[2].body.reasoning).toEqual({ effort: 'low' });
    expect(await run({ reasoningEffort: 'low' })).toBe('resp');
    expect(asked).toHaveLength(4);
  });
  it('which refusals mean "the other API"', () => {
    expect(wantsOtherApi(ONLY, 'chat')).toBe(true);
    expect(wantsOtherApi('HTTP 400 – Function tools with reasoning_effort are not supported for this model in /v1/chat/completions. Please use /v1/responses instead.', 'chat')).toBe(true);
    expect(wantsOtherApi('HTTP 405 – Method Not Allowed', 'chat')).toBe(true);
    expect(wantsOtherApi('HTTP 404 – The model `deep` does not exist or you do not have access to it.', 'chat')).toBe(false);
    expect(wantsOtherApi('HTTP 404 – model "deep" not found, try pulling it first', 'chat')).toBe(false);
    expect(wantsOtherApi('HTTP 401 – no key', 'chat')).toBe(false);
    expect(wantsOtherApi('HTTP 500 – /v1/responses crashed', 'chat')).toBe(false);
    expect(wantsOtherApi('HTTP 404 – Not Found', 'responses')).toBe(true);
    expect(refusedParam("HTTP 400 – Unsupported parameter: 'reasoning.effort' is not supported with this model.", ['include', 'reasoning_effort'])).toBe('reasoning_effort');
    expect(reasoningEchoRefused('HTTP 400 – The encrypted content for item rs_1 could not be verified.')).toBe(true);
  });
});
