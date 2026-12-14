import { afterEach, describe, expect, it, vi } from 'vitest';
import { routeOf, setModelRoutes, streamChat } from '../../src/api.js';

// A custom endpoint's model that no model list named this time (decision 420, owner's screenshot: "HTTP 400 – Model
// pvd9d002:local-pc isn't included in OpenCode Go") goes to its endpoint, never to OpenCode Go.
const pc = { id: 'pvd9d002', name: 'local-pc', baseUrl: 'http://pc.local:8002/v1', apiKey: '', auth: 'bearer', via: 'browser', enabled: true };

const send = (model) =>
  new Promise((resolve) => {
    let text = '';
    streamChat({ apiKey: 'go-key' }, { model, sessionId: 's', messages: [{ role: 'user', content: 'hi' }] }, { onContent: (t) => (text += t), onDone: () => resolve({ text }), onError: (e) => resolve({ error: e.message }) });
  });

describe('a custom endpoint model without a listed route', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is found by its endpoint id', () => {
    setModelRoutes([], [pc]);
    expect(routeOf('pvd9d002:local-pc')).toEqual({ providerId: 'pvd9d002', apiModel: 'local-pc' });
    expect(routeOf('pvd9d002:org/model:free')).toEqual({ providerId: 'pvd9d002', apiModel: 'org/model:free' });
    expect(routeOf('glm-5.3')).toBe(null);
    expect(routeOf('pvgone1:x')).toEqual({ missing: 'pvgone1' });
    expect(routeOf('deepseek/deepseek-r1:free')).toBe(null); // not an endpoint id
  });

  it('a listed route still wins', () => {
    setModelRoutes([{ id: 'pvd9d002:local-pc', apiModel: 'soji-q4', source: 'custom', providerId: 'pvd9d002' }], [pc]);
    expect(routeOf('pvd9d002:local-pc')).toEqual({ providerId: 'pvd9d002', apiModel: 'soji-q4' });
  });

  it('is sent to the endpoint, with the bare model name', async () => {
    setModelRoutes([], [pc]);
    const asked = [];
    vi.stubGlobal('fetch', async (url, o) => {
      asked.push([String(url), JSON.parse(o.body).model]);
      return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200 });
    });
    expect(await send('pvd9d002:local-pc')).toEqual({ text: 'ok' });
    expect(asked).toEqual([['http://pc.local:8002/v1/chat/completions', 'local-pc']]);
  });

  it("an endpoint that was removed says so, and nothing goes to OpenCode", async () => {
    setModelRoutes([], []);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await send('pvd9d002:local-pc')).error).toMatch(/no longer in Settings › Account & models › Custom endpoints/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
