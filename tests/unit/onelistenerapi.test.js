// Requests of src/api.js that run at once share one native listener per event (src/onelistener.js).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fake = vi.hoisted(() => {
  const listeners = new Map();
  const plugin = {
    ids: [],
    crossed: 0,
    addListener: async (ev, fn) => {
      listeners.set(ev, [...(listeners.get(ev) || []), fn]);
      return { remove: () => listeners.set(ev, (listeners.get(ev) || []).filter((f) => f !== fn)) };
    },
    start: async ({ id }) => void plugin.ids.push(id),
    cancel: async () => {},
    emit: (ev, data) => (listeners.get(ev) || []).forEach((f) => (plugin.crossed++, f({ ...data }))),
  };
  return plugin;
});
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: (name) => (name === 'GoStream' ? fake : new Proxy({}, { get: () => async () => ({}) })),
  CapacitorHttp: {},
}));
const store = new Map();
vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });

const { httpGet, httpRequest, streamChat } = await import('../../src/api.js');
const { setSpeed } = await import('../../src/speedswitch.js');

async function threeAtOnce() {
  fake.ids.length = 0;
  let words = '';
  const chat = new Promise((ok, no) =>
    streamChat({ apiKey: 'k' }, { model: 'glm-5', messages: [{ role: 'user', content: 'hi' }] }, { onContent: (t) => (words += t), onDone: () => ok(words), onError: no }),
  );
  await vi.waitFor(() => expect(fake.ids).toHaveLength(1));
  const get = httpGet('https://x/');
  await vi.waitFor(() => expect(fake.ids).toHaveLength(2));
  const post = httpRequest('https://y/', { method: 'POST', body: '{}' });
  await vi.waitFor(() => expect(fake.ids).toHaveLength(3));
  fake.crossed = 0;
  const [a, b, c] = fake.ids;
  // two events of a reply in one message
  fake.emit('chunk', { id: a, data: 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\n' });
  fake.emit('chunk', { id: b, data: 'page' });
  fake.emit('chunk', { id: c, data: 'answer' });
  fake.emit('chunk', { id: a, data: 'data: {"choices":[{"delta":{"content":"!"}}]}\n\n' });
  const crossed = fake.crossed;
  for (const id of [c, b, a]) fake.emit('done', { id });
  return { crossed, all: [await chat, (await get).body, (await post).body] };
}

describe('three requests at once', () => {
  beforeEach(() => store.clear());
  it('each piece comes over once', async () => {
    expect(await threeAtOnce()).toEqual({ crossed: 4, all: ['Hello!', 'page', 'answer'] });
  });
  it('switched off: once for each request, and the replies are the same', async () => {
    setSpeed('one-listener', false);
    await new Promise((r) => setTimeout(r)); // the lasting listeners go
    expect(await threeAtOnce()).toEqual({ crossed: 12, all: ['Hello!', 'page', 'answer'] });
  });
});
