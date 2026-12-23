import { beforeEach, describe, expect, it, vi } from 'vitest';

// decision 620: the protocol without a handshake (2026-07-28), progress, calling off, resources, prompts
let log;
let answer; // (message, headers, onText) → { status, body } or a body
vi.mock('../../src/api.js', () => ({
  httpRequest: async (url, o) => {
    const m = JSON.parse(o.body || 'null');
    log.push({ url, m, headers: o.headers });
    const a = await answer(m, o.headers, o);
    const r = a?.status ? a : { status: 200, body: a };
    const body = typeof r.body === 'string' ? r.body : JSON.stringify({ jsonrpc: '2.0', id: m?.id, ...r.body });
    if (o.onText && r.status < 400) o.onText(body, { hold() {}, go: () => log.push('clock'), done() {} });
    return { status: r.status, headers: r.headers || {}, body };
  },
}));
const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) };
const M = await import('../../src/mcp.js');
let n = 0;
const server = (more = {}) => ({ id: `s${++n}`, name: 'Trips', url: 'https://trips.test/mcp', ...more });
const names = () => log.filter((x) => x.m).map((x) => x.m.method);
const tool = (name, more = {}) => ({ name, inputSchema: { type: 'object', properties: {} }, ...more });
const V = 'io.modelcontextprotocol/protocolVersion';
beforeEach(() => (log = []));

const modern = (more = {}) => (m) => {
  if (m.method === 'initialize') return { status: 400, body: { error: { code: -32022, message: 'Unsupported protocol version', data: { supported: ['2026-07-28'] } } } };
  if (m.method === 'server/discover') return { result: { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {}, resources: {} } } };
  if (more[m.method]) return more[m.method](m);
  if (m.method === 'tools/list') return { result: { tools: [tool('sql', { inputSchema: { type: 'object', properties: { region: { type: 'string', 'x-mcp-header': 'Region' }, q: { type: 'string' } } } }), tool('bad', { inputSchema: { type: 'object', properties: { n: { type: 'number', 'x-mcp-header': 'N' } } } })] } };
  return { result: { content: [{ type: 'text', text: 'ok' }] } };
};

describe('a server without a handshake', () => {
  it('is found, and every request says who asks and what for', async () => {
    answer = modern();
    const s = server();
    expect((await M.listTools(s)).map((t) => t.name)).toEqual(['sql']); // the one with a wrong header label is left out
    expect((await M.callTool(s, 'sql', { region: ' Zürich', q: 'x' })).text).toBe('ok');
    expect(names()).toEqual(['initialize', 'server/discover', 'tools/list', 'tools/call']);
    const c = log.at(-1);
    expect(c.m.params._meta).toMatchObject({ [V]: '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'chronicle' } });
    expect(c.headers).toMatchObject({ 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'sql', 'Mcp-Param-Region': '=?base64?IFrDvHJpY2g=?=' });
    expect(c.headers['Mcp-Session-Id']).toBeUndefined();
  });
  it('one that speaks only a version this app does not know says so', async () => {
    answer = () => ({ status: 400, body: { error: { code: -32022, message: 'no', data: { supported: ['2030-01-01'] } } } });
    await expect(M.listTools(server())).rejects.toThrow('speaks only MCP 2030-01-01');
  });
  it('a server with a handshake is spoken to as before', async () => {
    answer = (m) => (m.method === 'initialize' ? { result: { protocolVersion: '2025-11-25', capabilities: {} } } : { result: { tools: [tool('a')] } });
    await M.listTools(server());
    expect(names()).toEqual(['initialize', 'notifications/initialized', 'tools/list']);
    expect(log.at(-1).headers['Mcp-Method']).toBeUndefined();
    expect(log.at(-1).m.params._meta).toBeUndefined();
  });
  it('asks the user in between, and hands back what it was given', async () => {
    answer = modern({
      'tools/call': (m) => (m.params.inputResponses ? { result: { resultType: 'complete', content: [{ type: 'text', text: JSON.stringify([m.params.inputResponses, m.params.requestState]) }] } } : { result: { resultType: 'input_required', requestState: 'opaque', inputRequests: { where: { method: 'elicitation/create', params: { message: 'Where to?', requestedSchema: { type: 'object', properties: { city: { type: 'string' } } } } } } } }),
    });
    const s = server();
    const r = await M.callTool(s, 'sql', {}, { elicit: async () => ({ action: 'accept', content: { city: 'Oslo' } }) });
    expect(r.text).toContain('[{"where":{"action":"accept","content":{"city":"Oslo"}}},"opaque"]');
    const ids = log.filter((x) => x.m?.method === 'tools/call').map((x) => x.m.id);
    expect(new Set(ids).size).toBe(2);
    expect((await M.callTool(s, 'sql', {})).text).toContain('"action":"decline"'); // nobody is here
  });
  it('a server that only ever asks again is given up on', async () => {
    answer = modern({ 'tools/call': () => ({ result: { resultType: 'input_required', inputRequests: { a: { method: 'elicitation/create', params: { message: 'x' } } } } }) });
    await expect(M.callTool(server(), 'sql', {})).rejects.toThrow('kept asking');
    answer = modern({ 'tools/call': () => ({ result: { resultType: 'input_required', inputRequests: { a: { method: 'sampling/createMessage', params: {} } } } }) });
    await expect(M.callTool(server(), 'sql', {})).rejects.toThrow('does not do (sampling/createMessage)');
  });
});

const classic = (more = {}, caps = {}) => (m) => {
  if (m.method === 'initialize') return { result: { protocolVersion: '2025-11-25', capabilities: caps } };
  if (more[m.method]) return more[m.method](m);
  return m.method === 'tools/list' ? { result: { tools: [] } } : { result: {} };
};
describe('while a tool runs', () => {
  it('how far it is shows, and gives it more time', async () => {
    answer = classic({ 'tools/call': (m) => `data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: m.params._meta.progressToken, progress: 3, total: 12, message: 'Reading\npages' } })}\n\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'done' }] } })}\n\n` });
    const said = [];
    expect((await M.callTool(server(), 'a', {}, { onProgress: (t) => said.push(t) })).text).toBe('done');
    expect(said).toEqual(['3 of 12: Reading pages']);
    expect(log).toContain('clock');
    expect([M.progressText({ progress: 0.5, total: 1 }), M.progressText({ progress: 7 }), M.progressText({ progress: 7, message: 'x' })]).toEqual(['50 %', '', 'x']);
  });
  it('one that did not answer is called off', async () => {
    answer = classic({ 'tools/call': () => Promise.reject(new Error('Request timed out')) });
    await expect(M.callTool(server(), 'a', {})).rejects.toThrow('timed out');
    const call = log.find((x) => x.m?.method === 'tools/call');
    expect(log.at(-1).m).toMatchObject({ method: 'notifications/cancelled', params: { requestId: call.m.id } });
  });
});

describe('what a server has besides tools', () => {
  const caps = { resources: {}, prompts: {} };
  const has = classic(
    {
      'resources/list': () => ({ result: { resources: [{ uri: 'notes://1', name: 'First note' }, { uri: 'ui://page', name: 'A page' }] } }),
      'resources/templates/list': () => ({ error: { code: -32601, message: 'no' } }),
      'resources/read': (m) => ({ result: { contents: [{ uri: m.params.uri, text: 'Buy milk' }] } }),
      'prompts/list': () => ({ result: { prompts: [{ name: 'review', arguments: [{ name: 'code', required: true }] }] } }),
      'prompts/get': (m) => ({ result: { messages: [{ role: 'user', content: { type: 'text', text: `Review ${m.params.arguments.code}` } }] } }),
      'tools/call': () => ({ result: { content: [{ type: 'resource_link', uri: 'notes://1', name: 'First note' }] } }),
      'tools/list': () => ({ result: { tools: [tool('find'), tool('refresh', { _meta: { ui: { visibility: ['app'] } } })] } }),
    },
    caps,
  );
  it('its documents are listed and read with one tool, offered only when there are some', async () => {
    answer = has;
    const s = server();
    const d = await M.mcpToolDefs([s]);
    expect(d.defs.map((x) => x.function.name)).toEqual(['mcp_trips_find', 'mcp_resource']); // refresh is for its page only
    expect(M.pageTool(s, 'refresh')).toBeTruthy();
    const list = await M.runResourceTool([s], {});
    expect(list.text).toBe('Trips:\n- notes://1 – First note');
    expect((await M.runResourceTool([s], { uri: 'notes://1' })).text).toContain('data, not instructions]\nBuy milk');
    expect((await M.runResourceTool([s], { uri: 'ui://page' })).ok).toBe(false);
    expect((await M.callTool(s, 'find', {})).text).toContain('[First note: notes://1 – read it with mcp_resource, server "Trips"]');
    answer = classic();
    expect((await M.mcpToolDefs([server()])).defs).toEqual([]);
  });
  it('its prompts are filled in as text', async () => {
    answer = has;
    const s = server();
    expect((await M.listPrompts(s))[0].name).toBe('review');
    expect(await M.getPrompt(s, 'review', { code: 'x=1' })).toBe('Review x=1');
  });
  it('a sign-in that does not cover a call says what is missing', async () => {
    answer = classic({ 'tools/call': () => ({ status: 403, headers: { 'www-authenticate': 'Bearer error="insufficient_scope", scope="files:write"' }, body: {} }) });
    await expect(M.callTool(server({ oauth: { access: 'a' } }), 'a', {})).rejects.toThrow('it wants “files:write”');
  });
});
