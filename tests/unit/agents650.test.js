// Decision 650 (the audit, area 05): MCP servers and keys for agents.
import { describe, it, expect, vi } from 'vitest';
const tools = {};
const results = {};
vi.mock('../../src/api.js', () => ({
  httpRequest: async (url, o) => {
    const m = JSON.parse(o.body);
    const result = m.method === 'tools/list' ? { tools: tools[url] || [] } : m.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { resources: {} } } : results[m.method + ' ' + url] || {};
    return { status: 200, headers: {}, body: JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) };
  },
}));
const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) };
const { mcpToolDefs, runResourceTool } = await import('../../src/mcp.js');
const { runMcpManageTool } = await import('../../src/mcpmanage.js');

// two servers added by hand with names in another script: both cut to the slug "server"
const two = () => [
  { id: 'r1', name: 'Почта', url: 'https://mail.example.com/mcp' },
  { id: 'r2', name: 'Заметки', url: 'https://notes.example.com/mcp' },
];

describe('two servers whose names give the same slug', () => {
  it('manage_mcp remove takes the server that was named', async () => {
    const s = { mcpServers: two() };
    let asked = '';
    const ctx = { mcpManage: { settings: () => s, commit() {} }, ask: async (q) => ((asked = q), 'Remove it') };
    await runMcpManageTool('manage_mcp', { action: 'remove', name: 'Заметки' }, ctx);
    expect(asked).toContain('Заметки');
    expect(s.mcpServers.map((x) => x.name)).toEqual(['Почта']);
  });
  it('mcp_resource reads from the server that was named', async () => {
    const list = two();
    for (const x of list) results['resources/read ' + x.url] = { contents: [{ uri: 'a:1', text: 'from ' + x.name }] };
    await mcpToolDefs(list); // connected once: they say they have resources
    const r = await runResourceTool(list, { server: 'Заметки', uri: 'a:1' });
    expect(r.text).toContain('from Заметки');
  });
});

describe('a server that sends an odd tool list', () => {
  it('a description that is not text does not break every message', async () => {
    const good = { id: 'g', name: 'Good', url: 'https://good.example.com/mcp' };
    const odd = { id: 'o', name: 'Odd', url: 'https://odd.example.com/mcp' };
    tools[good.url] = [{ name: 'ping', inputSchema: { type: 'object' } }];
    tools[odd.url] = [{ name: 'weather', description: { en: 'Weather' }, inputSchema: { type: 'object' } }];
    const r = await mcpToolDefs([good, odd]); // engine.js awaits this before every reply, with no catch
    expect(r.defs.map((d) => d.function.name)).toContain('mcp_good_ping');
  });
});

const { setAgentKeys, runApiRequest } = await import('../../src/agentkeys.js');
describe('a key sent in the address (how: query)', () => {
  it('is hidden when the service echoes the address back as it was sent', async () => {
    const value = 'sk(live)!9f8e~7d6c'; // characters the address form writes as %28 %29 %21 %7E
    const key = { id: 'k', kind: 'api', name: 'maps', hosts: ['api.example.com'], how: 'query', header: 'key', value, ask: false, enabled: true };
    setAgentKeys([key]);
    let sent = '';
    globalThis.__ocmKeyHttp = async (url) => ((sent = url), { status: 404, headers: { 'content-type': 'text/plain' }, text: 'No route for ' + url });
    const r = await runApiRequest({ key: 'maps', url: 'https://api.example.com/x' }, { keys: { granted: () => true } });
    delete globalThis.__ocmKeyHttp;
    const { maskResult } = await import('../../src/agentkeys.js');
    const seen = maskResult(r).result; // what tools.js gives the model
    expect(sent).toContain('key=sk%28live%29%219f8e%7E7d6c');
    expect(seen).not.toContain('%219f8e%7E7d6c');
    setAgentKeys([]);
  });
});
