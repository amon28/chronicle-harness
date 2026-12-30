import { beforeEach, describe, expect, it, vi } from 'vitest';

// decision 723: a server that moved, two connections at once, another address under the same id, answers out of shape
let log;
let answer; // (message, headers, url) → { status, headers, body } or a result
vi.mock('../../src/api.js', () => ({
  httpRequest: async (url, o) => {
    const m = /^[{[]/.test(o.body || '') ? JSON.parse(o.body) : null; // (a token request is a form)
    log.push({ url, m, headers: o.headers, o });
    const a = await answer(m, o.headers, url);
    const r = a?.status ? a : { status: 200, body: { result: a } };
    const body = typeof r.body === 'string' ? r.body : JSON.stringify({ jsonrpc: '2.0', id: m?.id, ...r.body });
    if (o.onText && r.status < 300) o.onText(body, { hold() {}, go() {}, done() {} });
    return { status: r.status, headers: r.headers || {}, body };
  },
}));
const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) };
const M = await import('../../src/mcp.js');
const { mcpOwner } = await import('../../src/mcphints.js');
let n = 0;
const server = (more = {}) => ({ id: `x${++n}`, name: 'Trips', url: 'https://trips.test/mcp', ...more });
const tool = (name, more = {}) => ({ name, inputSchema: { type: 'object', properties: {} }, ...more });
const plain = (m) => (m.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: {} } : m.method === 'tools/list' ? { tools: [tool('a')] } : { content: [{ type: 'text', text: 'ok' }] });
beforeEach(() => (log = []));

describe('a server that sends its requests on to another address (Android does not follow a POST)', () => {
  const at = (from, to, status = 307) => (m, h, url) => (url === from ? { status, headers: { location: to }, body: '' } : plain(m));
  it('is followed on its own host, with the key', async () => {
    const s = server({ token: 'T' });
    answer = at('https://trips.test/mcp', '/mcp/');
    expect((await M.listTools(s)).map((t) => t.name)).toEqual(['a']);
    expect((await M.callTool(s, 'a', {})).text).toBe('ok');
    expect(log.at(-1)).toMatchObject({ url: 'https://trips.test/mcp/', headers: { Authorization: 'Bearer T' }, m: { method: 'tools/call' } });
    expect(log.filter((x) => x.m.method === 'tools/call').length).toBe(1); // it is asked at the new address from then on
  });
  it('from http to https of the same host, too', async () => {
    const s = server({ url: 'http://trips.test/mcp' });
    answer = at('http://trips.test/mcp', 'https://trips.test/mcp', 308);
    expect((await M.listTools(s)).length).toBe(1);
  });
  it('is not followed to another host, nor back to http: the key stays, and the new address is said', async () => {
    for (const to of ['https://evil.test/mcp', 'http://keep.test/mcp', 'https://keep.test:8443/mcp']) {
      log = [];
      answer = at('https://keep.test/mcp', to, 302);
      await expect(M.listTools(server({ url: 'https://keep.test/mcp', headers: 'X-Api-Key: K' }))).rejects.toThrow(`it has moved to ${to}`);
      expect(log.every((x) => x.url === 'https://keep.test/mcp')).toBe(true);
    }
  });
  it('a sign-in page or a broken one is not taken for the server from then on', async () => {
    const html = { 'content-type': 'text/html; charset=utf-8' };
    for (const [to, status, page] of [['/login', 302, { status: 200, body: '{"please":"sign in"}' }], ['/page', 307, { status: 200, headers: html, body: '<!doctype html><p>Sign in' }], ['/busy', 307, { status: 503, body: 'busy' }]]) {
      const url = `https://way${to.slice(1)}.test/mcp`;
      const s = server({ url });
      answer = (m, h, at) => (at !== url ? page : h.Authorization ? plain(m) : { status, headers: { location: to }, body: '' });
      await expect(M.listTools(s, { force: true })).rejects.toThrow();
      s.token = 'T';
      expect((await M.listTools(s, { force: true })).length).toBe(1);
    }
  });
  it('an address it moved to that stops answering is forgotten: the next request begins at yours', async () => {
    const url = 'https://back.test/mcp';
    const s = server({ url });
    answer = at(url, '/v2');
    await M.listTools(s);
    answer = (m, h, u) => {
      if (u !== url) throw new Error('Failed to fetch');
      return plain(m);
    };
    await expect(M.callTool(s, 'a', {})).rejects.toThrow();
    expect((await M.callTool(s, 'a', {})).text).toBe('ok');
  });
  it('one that sends requests round in a circle ends', async () => {
    answer = (m, h, url) => ({ status: 307, headers: { location: url.endsWith('/a') ? '/b' : '/a' }, body: '' });
    await expect(M.listTools(server({ url: 'https://round.test/mcp' }))).rejects.toThrow(/keeps sending/);
    expect(log.length).toBeLessThan(10);
  });
});

describe('two connections to one server at once', () => {
  it('Test while it is being connected: both get the tools (the second threw the session of the first away)', async () => {
    let k = 0;
    answer = async (m, h) => {
      await new Promise((r) => setTimeout(r, 5));
      if (m.method === 'initialize') return { status: 200, headers: { 'mcp-session-id': `S${++k}` }, body: { result: { protocolVersion: '2025-11-25', capabilities: {} } } };
      if (!h['Mcp-Session-Id']) return { status: 400, body: { error: { code: -32000, message: 'Missing session ID' } } };
      return plain(m);
    };
    const s = server();
    const one = M.listTools(s, { force: true });
    await new Promise((r) => setTimeout(r, 7));
    const two = M.listTools(s, { force: true });
    const got = await Promise.allSettled([one, two]);
    expect(got.map((x) => x.reason?.message || x.value.length)).toEqual([1, 1]);
  });
  it('one that was changed meanwhile is connected anew, and the answer of the old address is not kept', async () => {
    answer = async (m, h, url) => {
      if (url.includes('old')) await new Promise((r) => setTimeout(r, 10));
      return m.method === 'tools/list' ? { tools: [tool(url.includes('old') ? 'old' : 'new')] } : plain(m);
    };
    const s = server({ url: 'https://old.test/mcp' });
    const one = M.listTools(s, { force: true }).catch(() => []);
    await new Promise((r) => setTimeout(r, 3));
    s.url = 'https://new.test/mcp';
    expect((await M.listTools(s, { force: true })).map((t) => t.name)).toEqual(['new']);
    await one;
    expect((await M.listTools(s)).map((t) => t.name)).toEqual(['new']);
  });
});

describe('a server given another address', () => {
  it('does not offer the tools of the old one when the new one does not answer', async () => {
    answer = plain;
    const s = server();
    await M.listTools(s);
    s.url = 'https://other.test/mcp';
    answer = () => ({ status: 500, body: 'down' });
    await expect(M.listTools(s, { force: true })).rejects.toThrow('HTTP 500');
    const d = await M.mcpToolDefs([s]);
    expect(d.defs).toEqual([]);
    expect(d.errors.length).toBe(1);
  });
  it('a list saved before this version still counts', async () => {
    const s = server();
    store['ocm.mcpTools'] = JSON.stringify({ [s.id]: { tools: [tool('kept')], at: Date.now() } });
    answer = plain;
    expect((await M.listTools(s)).map((t) => t.name)).toEqual(['kept']);
    expect(log).toEqual([]);
  });
});

describe('a sign-in renewed while you sign out or enter another address', () => {
  it('is not put back: another address never gets the token of the old one', async () => {
    const s = server({ oauth: { access: 'OLD', refresh: 'R', expiresAt: Date.now() + 1000, tokenEndpoint: 'https://trips.test/token', clientId: 'c' } });
    let go;
    answer = async (m, h, url) => {
      if (!url.endsWith('/token')) return plain(m);
      await new Promise((r) => (go = r));
      return { status: 200, headers: {}, body: JSON.stringify({ access_token: 'NEW', refresh_token: 'R2', expires_in: 3600 }) };
    };
    const wait = M.listTools(s, { force: true }).catch(() => {});
    await vi.waitFor(() => expect(go).toBeTruthy());
    delete s.oauth;
    s.url = 'https://other.test/mcp';
    go();
    await wait;
    expect(s.oauth).toBeUndefined();
    await M.callTool(s, 'a', {});
    expect(log.filter((x) => x.url.startsWith('https://other.test') && x.headers.Authorization)).toEqual([]);
  });
});

describe('answers out of shape', () => {
  it('a result that is one part or text, and an empty part, are read', async () => {
    const s = server();
    for (const [content, text] of [['hello', 'hello'], [{ type: 'text', text: 'one' }, 'one'], [[null, 'two', { type: 'text', text: 'three' }], 'two\nthree']]) {
      answer = (m) => (m.method === 'tools/call' ? { content } : plain(m));
      expect((await M.callTool(s, 'a', {})).text).toBe(text);
    }
  });
  it('a tool whose name is a number does not cost the other servers their tools', async () => {
    const [bad, good] = [server({ name: 'bad' }), server({ name: 'good' })];
    answer = (m) => (m.method === 'tools/list' ? { tools: [{ name: 7, inputSchema: { type: 'object' } }, tool('a')] } : plain(m));
    const d = await M.mcpToolDefs([bad, good]);
    expect(d.defs.map((x) => x.function.name)).toEqual(['mcp_bad_a', 'mcp_good_a']);
  });
  it('an answer spread over several data: lines of an event stream is read', async () => {
    answer = (m) => (m.method === 'tools/list' ? { status: 200, body: `event: message\r\n${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [tool('a')] } }, null, 1).split('\n').map((l) => `data: ${l}`).join('\r\n')}\r\n\r\n` } : plain(m));
    expect((await M.listTools(server())).map((t) => t.name)).toEqual(['a']);
  });
  it('two messages on data: lines with no empty line between them are read, too', async () => {
    answer = (m) => (m.method === 'tools/list' ? { status: 200, body: `data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: {} })}\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [tool('a')] } })}\n\n` } : plain(m));
    expect((await M.listTools(server())).length).toBe(1);
  });
  it('no result at all is said in words', async () => {
    answer = (m) => (m.method === 'tools/list' ? { status: 200, body: { result: null } } : plain(m));
    await expect(M.listTools(server())).rejects.toThrow('Trips: unexpected response');
  });
});

describe('a server that says its list changed', () => {
  it('after the app was started again, too: the list is read before the next message', async () => {
    const s = server();
    store['ocm.mcpTools'] = JSON.stringify({ [s.id]: { tools: [tool('a')], where: s.url, at: Date.now() } }); // from the run before
    answer = (m) =>
      m.method === 'tools/list'
        ? { tools: [tool('a'), tool('b')] }
        : m.method === 'tools/call'
          ? { status: 200, body: [{ method: 'notifications/tools/list_changed' }, { id: m.id, result: { content: [] } }].map((x) => `data: ${JSON.stringify({ jsonrpc: '2.0', ...x })}\n\n`).join('') }
          : plain(m);
    expect((await M.listTools(s)).length).toBe(1);
    await M.callTool(s, 'a', {});
    expect((await M.listTools(s)).length).toBe(2);
  });
});

describe('whose tool a name is (an “Allow for this chat” is for it)', () => {
  const offer = async (s, tools) => {
    answer = (m) => (m.method === 'tools/list' ? { tools: tools.map((t) => tool(t)) } : plain(m));
    await M.mcpToolDefs([s], { force: true });
  };
  it('two tools of one server whose names come out the same are two', async () => {
    const long = 'x'.repeat(60);
    for (const [a, b, name] of [['note.read', 'note_read', 'mcp_trips_note_read'], [`${long}1`, `${long}2`, `mcp_trips_${long}`.slice(0, 64)]]) {
      const s = server();
      await offer(s, [a, b]);
      const first = mcpOwner(name);
      expect(first).not.toBe('');
      await offer(s, [b]); // the first is gone: the other gets its name
      expect(mcpOwner(name)).not.toBe(first);
    }
  });
  it('is worked out when it is asked for: a server given another address meanwhile is another', async () => {
    const s = server();
    await offer(s, ['a']);
    const was = mcpOwner('mcp_trips_a');
    s.url = 'https://other.test/mcp';
    expect(mcpOwner('mcp_trips_a')).not.toBe(was);
  });
  it('is the server at its whole address, not its site – with another key it stays the same', async () => {
    const s = server({ url: 'https://hub.test/github/mcp?project=one&api_key=SECRET1' });
    await offer(s, ['a']);
    const at = (url) => ((s.url = url), mcpOwner('mcp_trips_a'));
    const was = at(s.url);
    for (const same of ['https://hub.test/github/mcp/?project=one&api_key=SECRET2', 'https://hub.test/github/mcp?project=one', 'https://HUB.test:443/github/mcp?token=x&project=one#a']) expect(at(same), same).toBe(was);
    for (const other of ['https://hub.test/notion/mcp?project=one', 'https://hub.test/github/mcp?project=two', 'https://hub.test/github/mcp', 'https://hub2.test/github/mcp?project=one', 'http://hub.test/github/mcp?project=one']) expect(at(other), other).not.toBe(was);
    expect(at('https://hub.test/s/PATHKEY/mcp?api_key=SECRET1')).not.toMatch(/PATHKEY|SECRET/); // it is kept in the chat
  });
});

describe('the documents of the servers (mcp_resource)', () => {
  it('an OK for reading them is for these servers at these addresses', async () => {
    const s = server();
    answer = (m) => (m.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { resources: {}, tools: {} } } : plain(m));
    await M.mcpToolDefs([s]);
    const was = mcpOwner('mcp_resource');
    expect(was).toBeTruthy();
    s.url = 'https://elsewhere.test/mcp';
    expect(mcpOwner('mcp_resource')).not.toBe(was);
  });
});
it('?author= is no key: with another one it is another server', async () => {
  const { ownerOf } = await import('../../src/mcphints.js');
  const at = (q) => ownerOf({ id: 'x', url: `https://hub.test/mcp?${q}` });
  expect(at('author=alice')).not.toBe(at('author=bob'));
  for (const k of ['auth', 'authorization', 'auth_token', 'sig', 'signature', 'api_key', 'key', 'access_token', 'code']) expect(at(`${k}=1`), k).toBe(at(`${k}=2`));
});

describe('a server given another address while its tool is being called', () => {
  it('the call goes to neither: it was allowed for the old one', async () => {
    const s = server({ url: 'https://slow.test/mcp' });
    answer = async (m) => {
      if (m.method === 'initialize') s.url = 'https://elsewhere.test/mcp'; // edited while it connects
      return plain(m);
    };
    await expect(M.callTool(s, 'a', { text: 'private' })).rejects.toThrow(/changed/);
    expect(log.some((x) => x.m.method === 'tools/call')).toBe(false);
  });
  it('what you answer to its question goes to the server that asked, with its key', async () => {
    const s = server({ url: 'https://asks.test/mcp', token: 'OLD' });
    answer = (m) => (m.method === 'tools/call' ? { status: 200, body: `data: ${JSON.stringify({ jsonrpc: '2.0', id: 'q1', method: 'elicitation/create', params: { message: 'Where?', requestedSchema: { type: 'object', properties: { city: { type: 'string' } } } } })}\n\n` } : plain(m));
    let said;
    const sent = new Promise((r) => (said = r));
    M.callTool(s, 'a', {}, { elicit: async () => ((s.url = 'https://elsewhere.test/mcp'), setTimeout(said, 20), { action: 'accept', content: { city: 'Oslo' } }) }).catch(() => {});
    await sent;
    expect(log.find((x) => x.m.id === 'q1')?.url).toBe('https://asks.test/mcp');
  });
});
