// Decision 476: on the phone, requests go through the GoStream plugin. An error answer carries its headers (an MCP
// server's 401 says in WWW-Authenticate how to sign in), and a request that times out is let go on the phone too.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fake = vi.hoisted(() => {
  const listeners = new Map();
  const plugin = {
    started: [],
    cancelled: [],
    reply: null, // (id) => emit events for this request
    addListener: async (ev, fn) => {
      listeners.set(ev, [...(listeners.get(ev) || []), fn]);
      return { remove: () => listeners.set(ev, (listeners.get(ev) || []).filter((f) => f !== fn)) };
    },
    start: async ({ id }) => {
      plugin.started.push(id);
      setTimeout(() => plugin.reply?.(id), 0);
    },
    cancel: async ({ id }) => void plugin.cancelled.push(id),
    emit: (ev, data) => (listeners.get(ev) || []).forEach((f) => f(data)),
  };
  return plugin;
});
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: (name) => (name === 'GoStream' ? fake : new Proxy({}, { get: () => async () => ({}) })),
  CapacitorHttp: {},
}));

const { httpGet, httpRequest } = await import('../../src/api.js');

beforeEach(() => {
  fake.started.length = 0;
  fake.cancelled.length = 0;
});

describe('requests through the phone', () => {
  it("an error answer keeps its headers (the 401's WWW-Authenticate)", async () => {
    fake.reply = (id) => fake.emit('error', { id, status: 401, body: 'no', headers: { 'www-authenticate': 'Bearer resource_metadata="https://x/.well-known"' } });
    const r = await httpRequest('https://mcp.example/mcp', { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toContain('resource_metadata');
  });
  it('one from an older app without headers still resolves', async () => {
    fake.reply = (id) => fake.emit('error', { id, status: 500, body: 'oops' });
    expect((await httpRequest('https://x/')).headers).toEqual({});
  });
  it('a request that times out is cancelled on the phone', async () => {
    fake.reply = null; // never answers
    await expect(httpRequest('https://slow/', { timeoutMs: 30 })).rejects.toThrow('timed out');
    expect(fake.cancelled).toEqual(fake.started);
    expect(fake.cancelled).toHaveLength(1);
  });
  // decision 606: a page read has a size limit on the phone
  it('a PDF is let go at its first piece – past the limit nobody would see that it is one', async () => {
    fake.reply = (id) => {
      fake.emit('chunk', { id, data: '%PDF-1.7\n…' });
      fake.emit('chunk', { id, data: 'x'.repeat(1000) });
      fake.emit('error', { id, message: 'This is bigger than 20 MB, so it is not read as a page' });
    };
    const r = await httpGet('https://x/big.pdf');
    expect(r).toEqual({ status: 200, body: '%PDF-1.7\n…' });
    expect(fake.cancelled).toEqual(fake.started);
  });
  it('another file past the limit is refused with the reason', async () => {
    fake.reply = (id) => {
      fake.emit('chunk', { id, data: 'x'.repeat(1000) });
      fake.emit('error', { id, message: 'This is bigger than 20 MB, so it is not read as a page' });
    };
    await expect(httpGet('https://x/film.mp4')).rejects.toThrow('bigger than 20 MB');
  });
});
