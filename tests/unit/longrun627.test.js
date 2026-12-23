import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetUnsupported, setModelRoutes, streamChat, withCacheMarks } from '../../src/api.js';
import { rateWait, waitNamed, withRetryAfter } from '../../src/transient.js';
import { tokensOf } from '../../src/usage.js';

// Decision 627: how long a limit asks to wait, and Claude through OpenRouter kept in its cache
describe('a rate limit', () => {
  const lim = (t, h) => withRetryAfter(new Error(t), h);
  it('reads the wait from the words', () => {
    expect(waitNamed('Rate limit exceeded (minute window). Retry after 26s.')).toBe(26);
    expect(waitNamed('Please try again in 1m12.5s.')).toBe(72.5);
    expect(waitNamed('try again in 480ms')).toBeCloseTo(0.48);
    expect(waitNamed('try again in 2 minutes')).toBe(120);
    expect(waitNamed('try again in 5 months')).toBe(null);
    expect(waitNamed('Too many requests')).toBe(null);
  });
  it('…or from the header, as seconds or a date', () => {
    expect(rateWait(lim('HTTP 429 – slow down', { 'retry-after': '7' }))).toBe(7);
    expect(rateWait(lim('HTTP 429 – slow down', new Headers({ 'retry-after-ms': '2500', 'retry-after': '9' })))).toBe(3);
    const at = rateWait(lim('HTTP 429 – slow down', { 'retry-after': new Date(Date.now() + 40000).toUTCString() }));
    expect(at).toBeGreaterThan(36);
    expect(at).toBeLessThan(42);
  });
  it('waits only when waiting helps', () => {
    expect(rateWait(lim('HTTP 429 – Rate limit exceeded. Retry after 26s.'))).toBe(26);
    expect(rateWait(lim('HTTP 429 – Rate limit exceeded. Retry after 400s.'))).toBe(null);
    expect(rateWait(lim('HTTP 429 – Usage limit reached for the 5-hour window'))).toBe(null);
    expect(rateWait(lim('HTTP 429 – insufficient_quota: You exceeded your current quota'))).toBe(null);
    expect(rateWait(lim('HTTP 429 – You exceeded your current quota, requests per day'))).toBe(null);
    expect(rateWait(lim('HTTP 429 – You exceeded your current quota. Please retry in 21.4s.'))).toBe(22);
    expect(rateWait(lim('HTTP 429 – overloaded_error: Overloaded'))).toBe(null); // the provider is busy: its own retries
    expect(rateWait(lim('HTTP 500 – oh no'))).toBe(null);
  });
  it('without a time: longer each try; not for an OpenCode Go plan', () => {
    const e = lim('HTTP 429 – Too many requests');
    expect([0, 1, 2].map((tries) => rateWait(e, { tries }))).toEqual([15, 30, 60]);
    expect(rateWait(e, { go: true })).toBe(null);
  });
});

describe('Claude through OpenRouter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetUnsupported();
  });
  const S = { role: 'system', content: 'You are Alex.' };
  const mark = { type: 'ephemeral' };
  it('marks the system prompt and lets the request mark follow the chat', () => {
    const msgs = [S, { role: 'user', content: 'hi' }, { role: 'assistant', content: '', tool_calls: [] }, { role: 'tool', tool_call_id: 'a', content: 'x' }];
    const r = withCacheMarks(msgs);
    expect(r.cache_control).toEqual(mark);
    expect(r.messages[0].content).toEqual([{ type: 'text', text: 'You are Alex.', cache_control: mark }]);
    expect(r.messages.slice(1)).toEqual(msgs.slice(1));
    expect(msgs[0].content).toBe('You are Alex.'); // the chat's own list is left as it was
  });
  it('notes that change each turn come after the mark', () => {
    const r = withCacheMarks([S, { role: 'user', content: [{ type: 'image_url', image_url: {} }, { type: 'text', text: 'look' }] }, { role: 'system', content: 'scene: night' }], true);
    expect(r.cache_control).toBeUndefined();
    expect(r.messages[1].content[1]).toEqual({ type: 'text', text: 'look', cache_control: { type: 'ephemeral', ttl: '1h' } });
    expect(r.messages[2].content).toBe('scene: night');
  });
  const ask = async (apiModel, baseUrl, refuse = false) => {
    setModelRoutes([{ id: 'pv:x', apiModel, source: 'custom', providerId: 'pv' }], [{ id: 'pv', name: 'P', baseUrl, apiKey: 'k', via: 'browser', api: 'chat' }]);
    const bodies = [];
    vi.stubGlobal('fetch', async (url, o) => {
      const b = JSON.parse(o.body);
      bodies.push(b);
      if (refuse && 'cache_control' in b) return new Response(JSON.stringify({ error: { message: 'Unrecognized request argument supplied: cache_control' } }), { status: 400 });
      return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200 });
    });
    await new Promise((resolve) => streamChat({}, { model: 'pv:x', sessionId: 's', messages: [S, { role: 'user', content: 'hi' }] }, { onDone: resolve, onError: resolve }));
    return bodies;
  };
  it('only there, and only for Claude', async () => {
    expect((await ask('anthropic/claude-opus-5.6', 'https://openrouter.ai/api/v1'))[0].cache_control).toEqual(mark);
    expect((await ask('openai/gpt-6', 'https://openrouter.ai/api/v1'))[0].cache_control).toBeUndefined();
    expect((await ask('anthropic/claude-opus-5.6', 'https://openrouter.ai.example.com/v1'))[0].cache_control).toBeUndefined();
  });
  it('refused: sent again without any mark', async () => {
    const b = await ask('anthropic/claude-opus-5.6', 'https://openrouter.ai/api/v1', true);
    expect(b).toHaveLength(2);
    expect(JSON.stringify(b[1])).not.toContain('cache_control');
  });
  it('what was stored in the cache is counted apart', () => {
    expect(tokensOf({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 30 } })).toMatchObject({ cached: 60, w5: 30 });
  });
});
