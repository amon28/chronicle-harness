import { describe, it, expect, vi, beforeEach } from 'vitest';
// decision 602: a stdio server's tool runs once. The bridge in the app's Linux, as httpRequest sees it.
let up; // the bridge runs
let onCall; // what tools/call answers
let calls;
const reply = (status, body) => ({ status, headers: {}, body: JSON.stringify(body) });
vi.mock('../../src/api.js', () => ({
  httpRequest: async (url, o) => {
    if (url.endsWith('/health')) return reply(up ? 200 : 503, {});
    const m = JSON.parse(o.body);
    calls.push(m.method);
    if (url.includes('down.test')) throw new Error('timeout');
    if (m.method === 'tools/call') return onCall(m);
    return reply(200, { jsonrpc: '2.0', id: m.id, result: m.method === 'tools/list' ? { tools: [{ name: 'send', inputSchema: { type: 'object' } }] } : {} });
  },
}));
const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) };
const { callTool, reloadTools } = await import('../../src/mcp.js');
const sent = () => calls.filter((m) => m === 'tools/call').length;
const server = (name = 'mail') => ({ id: 's-' + name, name, transport: 'stdio', command: 'x', bridgeSecret: 'z' });
beforeEach(() => {
  up = true;
  calls = [];
});

describe('a stdio MCP tool that did not answer', () => {
  it('is not run again after a timeout', async () => {
    onCall = () => Promise.reject(new Error('Request timed out'));
    await expect(callTool(server(), 'send', {})).rejects.toThrow(/timed out/);
    expect(sent()).toBe(1);
  });
  it('is not run again after an error of its own, whatever words are in it', async () => {
    onCall = (m) => reply(200, { jsonrpc: '2.0', id: m.id, error: { code: -1, message: 'Failed to confirm delivery (network), the message was queued' } });
    await expect(callTool(server('fetch'), 'send', {})).rejects.toThrow(/Failed to confirm delivery/);
    expect(sent()).toBe(1);
  });
  it('is asked for again when nothing was listening: it cannot have run', async () => {
    onCall = (m) => {
      if (sent() > 1) return reply(200, { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'sent' }] } });
      up = false; // the bridge had stopped; ensureBridge starts it again (exec below)
      return Promise.reject(new Error('Failed to connect to /127.0.0.1:19100'));
    };
    globalThis.__ocmShell = { status: async () => ({ installed: true }), exec: async () => ((up = true), { output: '', exit: 0 }), kill: async () => {} };
    expect((await callTool(server(), 'send', {})).text).toBe('sent');
    delete globalThis.__ocmShell;
    expect(sent()).toBe(2);
  });
});

describe('reloading the MCP tools', () => {
  it('names the server that failed, not one whose name is part of its name', async () => {
    const r = await reloadTools([{ id: 'g1', name: 'git', url: 'https://up.test/mcp' }, { id: 'g2', name: 'github', url: 'https://down.test/mcp' }]);
    expect(r.text.split('\n')).toEqual(['git: 1 tool (send)', 'github: FAILED - timeout']);
  });
});
