import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetUnsupported, refusedParam, setModelRoutes, setParamDroppedListener, streamChat, unsupportedParams } from '../../src/api.js';
import { isOverloaded, isTransientError } from '../../src/transient.js';

// A preset's sampler a model does not take (decision 286, owner: "the preset I am using has this parameter. If a model
// doesn't support it can it ignore that?"): sent again without it, and left out for that model from then on.
const REFUSAL = 'HTTP 400 – invalid_request_error: Upstream request failed: [unsupported_parameter] Unrecognized request argument supplied: min_p.';
const provider = { id: 'pvB', name: 'Beam', baseUrl: 'http://beam.local/v1', apiKey: 'k', via: 'browser' };

describe('a sampler the model refuses', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetUnsupported();
    setParamDroppedListener(null);
  });

  it('names the refused parameter, only one that was sent', () => {
    expect(refusedParam(REFUSAL, ['temperature', 'min_p'])).toBe('min_p');
    expect(refusedParam(REFUSAL, ['temperature'])).toBe(null);
    expect(refusedParam("HTTP 400 – Unknown parameter: 'top_k'.", ['top_k'])).toBe('top_k');
    expect(refusedParam('HTTP 422 – repetition_penalty: Extra inputs are not permitted', ['repetition_penalty'])).toBe('repetition_penalty');
    expect(refusedParam('HTTP 400 – min_p must be between 0 and 1', ['min_p'])).toBe(null); // a bad value, not an unknown one
    expect(refusedParam('HTTP 429 – rate limited', ['min_p'])).toBe(null);
  });

  it('a refused request is not "the provider is busy", nor worth trying again as it is', () => {
    expect(isOverloaded(REFUSAL)).toBe(false);
    expect(isTransientError(new Error(REFUSAL))).toBe(false);
    expect(isOverloaded('HTTP 429 – overloaded_error: Overloaded')).toBe(true);
    expect(isOverloaded('HTTP 502 – Upstream request failed')).toBe(true);
  });

  it('is sent again without it, and left out for that model from then on', async () => {
    setModelRoutes([{ id: 'pvB:glm', apiModel: 'glm', source: 'custom', providerId: 'pvB' }], [provider]);
    const bodies = [];
    vi.stubGlobal('fetch', async (url, o) => {
      const b = JSON.parse(o.body);
      bodies.push(b);
      if ('min_p' in b) return new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'Upstream request failed: [unsupported_parameter] Unrecognized request argument supplied: min_p.' } }), { status: 400 });
      return new Response('data: {"choices":[{"delta":{"content":"Morning."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200 });
    });
    const told = [];
    setParamDroppedListener((model, p) => told.push([model, p]));
    const run = () =>
      new Promise((resolve) => {
        let text = '';
        streamChat({}, { model: 'pvB:glm', sessionId: 's', messages: [{ role: 'user', content: 'hi' }], temperature: 1, samplers: { min_p: 0.05, frequency_penalty: 0.3 } }, { onContent: (t) => (text += t), onDone: () => resolve({ text }), onError: (e) => resolve({ error: e.message }) });
      });
    expect(await run()).toEqual({ text: 'Morning.' });
    expect(bodies).toHaveLength(2);
    expect(bodies[1].min_p).toBeUndefined();
    expect(bodies[1].frequency_penalty).toBe(0.3);
    expect(bodies[1].temperature).toBe(1);
    expect(told).toEqual([['pvB:glm', 'min_p']]);
    expect(unsupportedParams('pvB:glm')).toEqual(['min_p']);
    // the next reply leaves it out at once
    expect(await run()).toEqual({ text: 'Morning.' });
    expect(bodies).toHaveLength(3);
    expect(bodies[2].min_p).toBeUndefined();
  });

  it('another error still fails as before', async () => {
    setModelRoutes([{ id: 'pvB:glm', apiModel: 'glm', source: 'custom', providerId: 'pvB' }], [provider]);
    let n = 0;
    vi.stubGlobal('fetch', async () => (n++, new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 })));
    const r = await new Promise((resolve) => streamChat({}, { model: 'pvB:glm', sessionId: 's', messages: [], samplers: { min_p: 0.05 } }, { onDone: () => resolve('done'), onError: (e) => resolve(e.message) }));
    expect(r).toMatch(/401/);
    expect(n).toBe(1);
  });
});
