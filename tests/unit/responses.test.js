import { afterEach, describe, expect, it, vi } from 'vitest';
import { setModelRoutes, streamChat, usesResponses } from '../../src/api.js';
import { responsesBody, responsesOnly, toResponsesInput } from '../../src/responses.js';
import { withoutReasoning } from '../../src/context.js';

// decision 550: Muse Ember 1.1 is offered by OpenCode Go only through the Responses API; through chat completions
// its thinking never came back, and it restated its plan before the tool steps
const ember = {
  id: 'muse-ember-1.1',
  name: 'Muse Ember 1.1',
  capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ['minimal', 'low', 'medium', 'high'] } },
  api: { responses: { base_url: 'https://opencode.ai/inference/go/openai/v1' } },
  recommended_api: 'responses',
};
const glm = { id: 'glm-5.3', api: { 'chat-completions': { base_url: 'x', compatibility: { reasoning_field: 'reasoning_content' } } } };
const sealed = { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'List the files first.' }], encrypted_content: 'SEALED-1' };

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const run = (model, messages, extra = {}) =>
  new Promise((resolve) => {
    const got = { text: '', reasoning: '', calls: null, usage: null };
    streamChat({ apiKey: 'go-key' }, { model, sessionId: 's', messages, ...extra }, {
      onContent: (t) => (got.text += t),
      onReasoning: (t) => (got.reasoning += t),
      onToolCalls: (c) => (got.calls = c),
      onUsage: (u) => (got.usage = u),
      onDone: (reason, info) => resolve({ ...got, reason, info }),
      onError: (e) => resolve({ ...got, error: e.message }),
    });
  });

describe('Responses API models (decision 550)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a model with only the Responses API is one; a chat-completions model is not', () => {
    expect(responsesOnly(ember)).toBe(true);
    expect(responsesOnly(glm)).toBe(false);
    expect(responsesOnly({ id: 'muse-ember-2', api: { responses: {}, 'chat-completions': {} } })).toBe(false);
    expect(responsesOnly({ id: 'grok-4.7', family: 'grok', api: { responses: {} } })).toBe(true); // decision 551: found from the list, not by name
    expect(responsesOnly({ id: 'claude-haiku-5-5', api: { messages: {} } })).toBe(false);
    expect(responsesOnly({ id: 'muse-ember-2.0', api: { responses: {} } })).toBe(true);
    setModelRoutes([ember, glm, { ...ember, id: 'zen-x', source: 'zen' }], []);
    expect(usesResponses('muse-ember-1.1')).toBe(true);
    expect(usesResponses('glm-5.3')).toBe(false);
    expect(usesResponses('zen-x')).toBe(false); // Zen's own route is not changed
  });

  it('turns a tool step into input items, the sealed reasoning first', () => {
    const input = toResponsesInput([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }] },
      { role: 'assistant', content: 'Checking.', oaiReasoning: [sealed], tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_files', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'a.txt' },
    ]);
    expect(input).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: [{ type: 'input_text', text: 'Look' }, { type: 'input_image', image_url: 'data:image/png;base64,AA' }] },
      sealed,
      { role: 'assistant', content: 'Checking.' },
      { type: 'function_call', call_id: 'call_1', name: 'list_files', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'a.txt' },
    ]);
  });

  it('the body: tools in their own shape, sealed reasoning asked for, nothing stored, 🧠 off is the least thinking', () => {
    const b = responsesBody({ model: 'muse-ember-1.1', messages: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function', function: { name: 'list_files', description: 'd', parameters: { type: 'object' } } }], reasoningEffort: 'off', efforts: ember.capabilities.reasoning.effort, samplers: { top_p: 0.9, min_p: 0.1, stop: ['x'] } });
    expect(b).toMatchObject({ model: 'muse-ember-1.1', stream: true, store: false, include: ['reasoning.encrypted_content'], tool_choice: 'auto', reasoning: { effort: 'minimal' }, top_p: 0.9 });
    expect(b.tools).toEqual([{ type: 'function', name: 'list_files', description: 'd', parameters: { type: 'object' } }]);
    expect(b).not.toHaveProperty('messages');
    expect(b).not.toHaveProperty('min_p');
    expect(b).not.toHaveProperty('stop');
    expect(responsesBody({ model: 'm', messages: [], reasoningEffort: 'high' }).reasoning).toEqual({ effort: 'high' });
  });

  it('is sent to /responses; the stream gives the thinking, the call, the sealed item and the usage', async () => {
    setModelRoutes([ember], []);
    const asked = [];
    vi.stubGlobal('fetch', async (url, o) => {
      asked.push({ url: String(url), body: JSON.parse(o.body), headers: o.headers });
      return new Response(
        sse([
          { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [] } },
          { type: 'response.reasoning_summary_text.delta', item_id: 'rs_1', output_index: 0, delta: 'List the files first.' },
          { type: 'response.output_item.done', output_index: 0, item: { ...sealed, status: 'completed' } },
          { type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'msg_1', role: 'assistant', content: [] } },
          { type: 'response.output_text.delta', output_index: 1, delta: 'Checking.' },
          { type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'list_files', arguments: '' } },
          { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"pa' },
          { type: 'response.function_call_arguments.delta', output_index: 2, delta: 'th":"."}' },
          { type: 'response.output_item.done', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'list_files', arguments: '{"path":"."}', status: 'completed' } },
          { type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 80 }, output_tokens: 20 } } },
        ]),
        { status: 200 },
      );
    });
    const r = await run('muse-ember-1.1', [{ role: 'user', content: 'list' }], { tools: [{ type: 'function', function: { name: 'list_files', parameters: { type: 'object' } } }] });
    expect(asked[0].url).toMatch(/\/openai\/v1\/responses$/);
    expect(asked[0].headers['x-opencode-session']).toBe('s');
    expect(asked[0].body.input).toEqual([{ role: 'user', content: 'list' }]);
    expect(r.reasoning).toBe('List the files first.'); // once: the summary in the done item is not shown again
    expect(r.text).toBe('Checking.');
    expect(r.calls).toEqual([{ id: 'call_1', name: 'list_files', arguments: '{"path":"."}' }]);
    expect(r.reason).toBe('tool_calls');
    expect(r.info.oaiReasoning).toEqual([sealed]); // kept without its status, to be sent back
    expect(r.usage).toEqual({ prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 80 } });
  });

  it('a failed response is an error; a cut one says why', async () => {
    setModelRoutes([ember], []);
    vi.stubGlobal('fetch', async () => new Response(sse([{ type: 'response.failed', response: { status: 'failed', error: { message: 'model overloaded' } } }]), { status: 200 }));
    expect((await run('muse-ember-1.1', [{ role: 'user', content: 'x' }])).error).toBe('model overloaded');
    vi.stubGlobal('fetch', async () => new Response(sse([{ type: 'response.output_text.delta', delta: 'Part' }, { type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } }]), { status: 200 }));
    const r = await run('muse-ember-1.1', [{ role: 'user', content: 'x' }]);
    expect([r.text, r.reason]).toEqual(['Part', 'length']);
  });

  it('a refusal is the reply; words only in the finished item or the end count, once (decision 599)', async () => {
    setModelRoutes([ember], []);
    const text = async (events) => {
      vi.stubGlobal('fetch', async () => new Response(sse(events), { status: 200 }));
      return run('muse-ember-1.1', [{ role: 'user', content: 'x' }]);
    };
    const item = (content) => ({ type: 'message', role: 'assistant', content });
    const no = item([{ type: 'refusal', refusal: 'I cannot.' }]);
    const end = { type: 'response.completed', response: { status: 'completed', output: [no] } };
    expect((await text([{ type: 'response.refusal.delta', output_index: 0, delta: 'I cannot.' }, { type: 'response.output_item.done', output_index: 0, item: no }, end])).text).toBe('I cannot.');
    expect((await text([{ type: 'response.output_item.done', output_index: 1, item: item([{ type: 'output_text', text: 'Late.' }]) }, end])).text).toBe('Late.');
    expect((await text([end])).text).toBe('I cannot.');
    const r = await text([{ type: 'response.completed', response: { status: 'completed' } }]);
    expect([r.text, r.info.came]).toEqual(['', { 'response.completed': 1 }]);
  });

  it('another model never gets the sealed items; a refused echo drops them', async () => {
    setModelRoutes([ember, glm], []);
    const bodies = [];
    vi.stubGlobal('fetch', async (url, o) => (bodies.push(JSON.parse(o.body)), new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200 })));
    await run('glm-5.3', [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b', oaiReasoning: [sealed] }, { role: 'user', content: 'c' }]);
    expect(bodies[0].messages[1]).toEqual({ role: 'assistant', content: 'b' });
    expect(withoutReasoning([{ role: 'assistant', content: 'b', oaiReasoning: [sealed] }])).toEqual([{ role: 'assistant', content: 'b' }]);
  });
});
