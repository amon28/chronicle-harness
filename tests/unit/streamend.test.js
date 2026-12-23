// Decision 603: what a provider sends at the very end of a reply, or instead of a stream, is read: an error or a whole
// answer as plain JSON, a last event without its blank line. And the token counts are told once, not once per piece.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setModelRoutes, streamChat } from '../../src/api.js';

const provider = { id: 'pvS', name: 'Beam', baseUrl: 'http://beam.local/v1', apiKey: 'k', via: 'browser' };
const ev = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
const piece = (content, more = {}, finish = null) => ({ choices: [{ delta: { content }, finish_reason: finish }], ...more });

function ask(...parts) {
  setModelRoutes([{ id: 'pvS:m', apiModel: 'm', source: 'custom', providerId: 'pvS' }], [provider]);
  const body = new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(new TextEncoder().encode(p));
      c.close();
    },
  });
  vi.stubGlobal('fetch', async () => new Response(body, { status: 200 }));
  return new Promise((resolve) => {
    const got = { text: '', usage: [], calls: null, order: [] };
    streamChat({}, { model: 'pvS:m', sessionId: 's', messages: [{ role: 'user', content: 'hi' }] }, {
      onContent: (t) => (got.text += t),
      onReasoning: () => {},
      onUsage: (u) => (got.usage.push(u), got.order.push('usage')),
      onToolCalls: (c) => (got.calls = c),
      onDone: (reason) => resolve({ ...got, reason, order: [...got.order, 'done'] }),
      onError: (e) => resolve({ ...got, error: e.message }),
    });
  });
}

describe('the end of a stream (decision 603)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('an error sent as plain JSON with HTTP 200 is the error', async () => {
    expect((await ask('{"error":{"message":"Insufficient credits","code":402}}')).error).toBe('Insufficient credits');
    // in pieces, over several lines, after a "still working" line
    expect((await ask(': PROCESSING\n\n', '{\n  "error": {\n', '    "message": "No credits"\n  }\n}\n')).error).toBe('No credits');
  });

  it('a reply that was not streamed is the reply, with its tool calls', async () => {
    const r = await ask(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1 } }));
    expect(r).toMatchObject({ text: 'Hello', reason: 'stop', usage: [{ prompt_tokens: 5, completion_tokens: 1 }] });
    const t = await ask(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }] }, finish_reason: 'tool_calls' }] }));
    expect(t.calls).toEqual([{ id: 'c1', name: 'read_file', arguments: '{"path":"a"}' }]);
  });

  it('the last event is read without a blank line after it; one cut off half way is not', async () => {
    expect(await ask(ev(piece('Good ')), 'data: ' + JSON.stringify(piece('END', {}, 'stop')))).toMatchObject({ text: 'Good END', reason: 'stop' });
    expect(await ask(ev(piece('Good')), 'data: {"choices":[{"delta":{"cont')).toMatchObject({ text: 'Good', reason: 'incomplete' });
  });

  it('nothing at all, and a page that is not JSON, stay an unfinished reply', async () => {
    expect(await ask()).toMatchObject({ text: '', reason: 'incomplete' });
    expect(await ask('<html>hello</html>')).toMatchObject({ text: '', reason: 'incomplete' });
  });

  it('a running token count in every piece is told once: the last one, before the end', async () => {
    const u = (n) => ({ usage: { prompt_tokens: 1000, completion_tokens: n } });
    const r = await ask(ev(piece('a', u(1))), ev(piece('b', u(2))), ev(piece('c', u(3), 'stop')), 'data: [DONE]\n\n');
    expect(r.usage).toEqual([{ prompt_tokens: 1000, completion_tokens: 3 }]);
    expect(r.order).toEqual(['usage', 'done']);
  });
});
