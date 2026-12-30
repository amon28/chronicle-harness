import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] };
const { checkForm, formFields, pageLink, questionOf } = await import('../../src/mcpask.js');
const { callTool, listTools } = await import('../../src/mcp.js');
const { httpRequest } = await import('../../src/api.js');

// decision 612: a question an MCP server asks in the middle of a tool call, and the transport before Streamable HTTP
const FORM = { type: 'object', properties: { city: { type: 'string', title: 'City' }, nights: { type: 'integer', minimum: 1 } }, required: ['city'] };

describe('what a server asks, as the sheet shows it', () => {
  it('reads every kind of field of the protocol, and nothing else', () => {
    const f = formFields({
      properties: {
        userName: { type: 'string', maxLength: 5, default: 'Alex' },
        mail: { type: 'string', format: 'email' },
        age: { type: 'number', minimum: 18, default: 20 },
        ok: { type: 'boolean', default: true },
        color: { type: 'string', enum: ['red', 'blue'], default: 'blue' },
        size: { type: 'string', oneOf: [{ const: 's', title: 'Small' }, { const: 'l', title: 'Large' }], default: 'x' },
        tags: { type: 'array', minItems: 1, maxItems: 2, items: { anyOf: [{ const: 'a', title: 'A' }, { const: 'b', title: 'B' }, { const: 'c', title: 'C' }] }, default: ['a', 'zz'] },
      },
      required: ['mail'],
    });
    expect(f.map((x) => [x.key, x.kind, x.title, x.required, x.def])).toEqual([
      ['userName', 'text', 'user Name', false, 'Alex'],
      ['mail', 'text', 'mail', true, ''],
      ['age', 'number', 'age', false, '20'],
      ['ok', 'bool', 'ok', false, true],
      ['color', 'one', 'color', false, 'blue'],
      ['size', 'one', 'size', false, ''],
      ['tags', 'many', 'tags', false, ['a']],
    ]);
    expect(formFields({ properties: { x: { type: 'object' } } })).toBe(null);
    expect(formFields({ properties: { x: { type: 'array', items: { type: 'string' } } } })).toBe(null);
    expect(formFields(null)).toBe(null);
  });
  it('a field for a password or key is marked, and never filled in', () => {
    const f = formFields({ properties: { apiKey: { type: 'string', default: 'abc' }, q: { type: 'string', title: 'Your password', default: 'x' }, monkey: { type: 'string', default: 'y' } } });
    expect(f.map((x) => [!!x.secret, x.def])).toEqual([[true, ''], [true, ''], [false, 'y']]);
  });
  it('checks what was typed, and sends only that', () => {
    const f = formFields(FORM);
    expect(checkForm(f, { city: ' ', nights: '2.5' }).errors).toEqual({ city: 'This one is needed', nights: 'A whole number, please' });
    expect(checkForm(f, { city: 'Oslo', nights: '0' }).errors.nights).toMatch(/At least 1/);
    expect(checkForm(f, { city: 'Oslo', nights: '' })).toEqual({ content: { city: 'Oslo' } });
    expect(checkForm(f, { city: 'Oslo', nights: '3', more: 'no' })).toEqual({ content: { city: 'Oslo', nights: 3 } });
    const many = formFields({ properties: { t: { type: 'array', minItems: 2, maxItems: 2, items: { enum: ['a', 'b', 'c'] } } } });
    expect(checkForm(many, { t: [] })).toEqual({ content: {} }); // optional and left alone
    expect(checkForm(many, { t: ['a'] }).errors.t).toMatch(/at least 2/);
    expect(checkForm(many, { t: ['a', 'b', 'c'] }).errors.t).toMatch(/at most 2/);
  });
  it('a page is opened only at a plain web address, its site told apart from the rest', () => {
    expect(pageLink('https://pay.example.test/x?y=1', 'https://mcp.example.test/mcp')).toMatchObject({ before: 'https://', host: 'pay.example.test', after: '/x?y=1' });
    expect(pageLink('https://pay.example.test/x', 'https://mcp.example.test/mcp').warn).toMatch(/another site/);
    expect(pageLink('https://xn--pple-43d.example/').warn).toMatch(/look like other letters/);
    for (const bad of ['javascript:alert(1)', 'intent://x#Intent;end', 'http://example.test/', 'https://bank.test@evil.test/', 'nope', undefined]) expect(pageLink(bad, 'https://mcp.example.test')).toBe(null);
    expect(pageLink('http://192.168.1.5:8080/go', 'http://192.168.1.5:8080/mcp').warn).toMatch(/not encrypted/);
    expect(questionOf({ mode: 'other', message: 'x' }, {}).refuse).toBeTruthy();
  });
});

// ---------- real servers on this computer ----------
const open = [];
const listen = (fn) =>
  new Promise((res) => {
    const s = createServer((req, r) => {
      let b = '';
      req.on('data', (d) => (b += d)).on('end', () => fn(req, r, b ? JSON.parse(b) : null));
    });
    open.push(s);
    s.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${s.address().port}`));
  });
afterAll(() => open.forEach((s) => (s.closeAllConnections?.(), s.close())));
const ev = (o, id = '') => `${id ? `id: ${id}\n` : ''}data: ${JSON.stringify(o)}\n\n`;
const text = (t) => ({ content: [{ type: 'text', text: t }] });
const HELLO = { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' } };

/** A Streamable HTTP server whose tool "book" asks first; it keeps what the app sent. */
async function asking({ params = { message: 'Where to?', requestedSchema: FORM }, hangUp = false } = {}) {
  const log = [];
  let waiting = null;
  const url = await listen((req, r, m) => {
    log.push({ http: req.method, m, headers: req.headers });
    if (req.method === 'GET') {
      r.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return r.end(ev({ jsonrpc: '2.0', id: waiting.id, result: text('fetched later') }, 'e2'));
    }
    if (m.method === 'initialize') return r.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's1' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: HELLO }));
    if (m.method === 'tools/call') {
      r.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (hangUp) {
        waiting = { id: m.id };
        return r.end('retry: 5\nid: e1\ndata: \n\n');
      }
      waiting = { id: m.id, r };
      return r.write(ev({ jsonrpc: '2.0', id: m.id, method: 'elicitation/create', params })); // the same number as the call: allowed
    }
    r.writeHead(202).end();
    if (m.result) {
      waiting.r.write(ev({ jsonrpc: '2.0', id: waiting.id, result: text(`got ${JSON.stringify(m.result)}`) }));
    }
  });
  return { log, server: { id: url, name: 'Trips', url: `${url}/mcp` } };
}

describe('a tool call whose server asks something', () => {
  it('the answer goes to the server; the assistant is told there was a question, not the answer', async () => {
    const { log, server } = await asking();
    let q;
    const r = await callTool(server, 'book', {}, { elicit: async (x) => ((q = x), { action: 'accept', content: { city: 'Oslo' } }) });
    expect(q).toMatchObject({ message: 'Where to?', tool: 'book', server: { name: 'Trips', at: new URL(server.url).host } });
    expect(q.fields.map((f) => f.key)).toEqual(['city', 'nights']);
    expect(r.text).toContain('got {"action":"accept","content":{"city":"Oslo"}}');
    expect(r.text).toContain('[Trips asked the user “Where to?”: answered.]');
    const hello = log.find((x) => x.m?.method === 'initialize');
    expect(hello.m.params.capabilities.elicitation).toEqual({ form: {}, url: {} });
    expect(hello.headers['mcp-protocol-version']).toBeUndefined();
    expect(log.find((x) => x.m?.method === 'tools/call').headers['mcp-protocol-version']).toBe('2025-06-18'); // what the server chose
    expect(log.at(-1).headers['mcp-session-id']).toBe('s1');
  });
  it('with nobody here it is declined, and the result says so', async () => {
    const { server } = await asking();
    const r = await callTool(server, 'book', {});
    expect(r.text).toContain('got {"action":"decline"}');
    expect(r.text).toMatch(/declined, nobody is here to answer/);
  });
  it('an unsafe page is never offered', async () => {
    const { server } = await asking({ params: { mode: 'url', message: 'Pay', url: 'javascript:alert(1)', elicitationId: 'x' } });
    let shown = 0;
    const r = await callTool(server, 'book', {}, { elicit: async () => (shown++, { action: 'accept' }) });
    expect(shown).toBe(0);
    expect(r.text).toMatch(/not a safe web page/);
  });
  it('Stop ends the call and takes the question away', async () => {
    const { server } = await asking();
    const stop = new AbortController();
    let gone = false;
    const run = callTool(server, 'book', {}, { signal: stop.signal, elicit: (q) => new Promise((_, no) => (q.signal.addEventListener('abort', () => ((gone = true), no(new Error('Stopped')))), stop.abort())) });
    await expect(run).rejects.toThrow();
    expect(gone).toBe(true);
  });
  it('a server that hangs up and has the rest fetched', async () => {
    const { log, server } = await asking({ hangUp: true });
    expect((await callTool(server, 'book', {})).text).toBe('fetched later');
    expect(log.at(-1).headers['last-event-id']).toBe('e1');
  });
  it('"open this page first": offered, and the call made again once', async () => {
    let calls = 0;
    const url = await listen((req, r, m) => {
      if (m.id == null) return r.writeHead(202).end();
      const page = { code: -32042, message: 'Sign in first.', data: { elicitations: [{ mode: 'url', elicitationId: 'q', url: 'https://example.test/connect', message: 'Connect your files' }] } };
      const out = m.method === 'tools/call' ? (++calls === 1 ? { error: page } : { result: text('done') }) : { result: HELLO };
      r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...out }));
    });
    const server = { id: url, name: 'Files', url };
    let q;
    expect((await callTool(server, 'read', {}, { elicit: async (x) => ((q = x), { action: 'accept' }) })).text).toMatch(/^done\n\[Files asked the user “Connect your files”: they opened its page/);
    expect(q).toMatchObject({ wait: true, link: { host: 'example.test' } });
    expect(calls).toBe(2);
    calls = 0;
    await expect(callTool(server, 'read', {})).rejects.toThrow(/Sign in first.*nobody is here/);
    expect(calls).toBe(1);
  });
});

/** A server with only the transport before: GET /sse says where to post, every answer comes on that stream. */
async function oldServer(endpoint = '/messages?s=1', { tight = false, restless = false } = {}) {
  const seen = [];
  let stream = null;
  let call = null;
  // (tight: a note before each, with no empty line between the two)
  const NOTE = `data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: {} })}\r\n`;
  const say = (o) => stream.write(`event: message\r\n${tight ? NOTE : ''}data: ${JSON.stringify(o)}\r\n\r\n`);
  const url = await listen((req, r, m) => {
    seen.push(`${req.method} ${req.url}${m?.method ? ` ${m.method}` : ''}${req.headers.authorization ? ' +token' : ''}`);
    if (req.url === '/sse' && req.method === 'GET') {
      stream = r;
      r.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return r.write(`event: endpoint\r\ndata: ${endpoint}\r\n\r\n`);
    }
    if (!req.url.startsWith('/messages')) return r.writeHead(405).end('Method Not Allowed');
    r.writeHead(202).end('Accepted');
    if (m.method === 'initialize') say({ jsonrpc: '2.0', id: m.id, result: { ...HELLO, protocolVersion: '2024-11-05' } });
    if (restless && m.method === 'notifications/initialized') say({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    if (m.method === 'tools/list') say({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'book', inputSchema: { type: 'object' } }] } });
    if (m.method === 'tools/call') (call = m.id), say({ jsonrpc: '2.0', id: 'q1', method: 'elicitation/create', params: { message: 'Where to?', requestedSchema: FORM } });
    if (m.result) say({ jsonrpc: '2.0', id: call, result: text(`got ${m.result.action}`) });
  });
  return { seen, end: () => stream.end(), server: { id: url, name: 'Old', url: `${url}/sse`, token: 't' } };
}

describe('a server with only the old SSE transport', () => {
  it('is found out, connected and used, its questions too; a dropped stream is opened again', async () => {
    const { seen, server, end } = await oldServer();
    expect((await listTools(server, { force: true })).map((t) => t.name)).toEqual(['book']);
    expect(seen.slice(0, 3)).toEqual(['POST /sse initialize +token', 'GET /sse +token', 'POST /messages?s=1 initialize +token']);
    const elicit = async () => ({ action: 'accept', content: { city: 'Oslo' } });
    expect((await callTool(server, 'book', {}, { elicit })).text).toContain('got accept');
    end();
    await new Promise((r) => setTimeout(r, 50));
    expect((await callTool(server, 'book', {})).text).toContain('got decline');
    expect(seen.filter((x) => x.startsWith('GET')).length).toBe(2);
  });
  it('answers that share an event with another message are read (decision 723)', async () => {
    const { server } = await oldServer(undefined, { tight: true });
    expect((await listTools(server, { force: true })).map((t) => t.name)).toEqual(['book']);
    expect((await callTool(server, 'book', {}, { elicit: async () => ({ action: 'accept', content: { city: 'Oslo' } }) })).text).toContain('got accept');
  });
  it('one that says its tools changed at every start is not started again for every message (decision 723)', async () => {
    const { seen, server } = await oldServer(undefined, { restless: true });
    for (let i = 0; i < 5; i++) {
      await listTools(server);
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(seen.filter((x) => x.startsWith('GET')).length).toBeLessThan(3);
  });
  it('given another address and key while its question is open: the new key does not go to the old address (decision 723)', async () => {
    const { seen, server } = await oldServer();
    await listTools(server, { force: true });
    const before = seen.length;
    const r = callTool(server, 'book', {}, { elicit: async () => ((server.url = 'http://127.0.0.1:9/sse'), (server.token = 'NEW'), { action: 'accept', content: { city: 'Oslo' } }) });
    await expect(r).rejects.toThrow();
    expect(seen.slice(before).map((x) => x.split(' ').slice(2).join(' '))).toEqual(['tools/call +token']);
  });
  it('is not used when it wants your requests, with your token, sent elsewhere', async () => {
    const other = [];
    const elsewhere = await listen((req, r) => (other.push(req.url), r.writeHead(202).end()));
    for (const to of [`${elsewhere}/messages`, '//evil.example.test/messages']) {
      const { server } = await oldServer(to);
      await expect(listTools(server, { force: true })).rejects.toThrow(/another address/);
    }
    expect(other).toEqual([]);
  });
  it('a plain 404 is still told as one', async () => {
    const url = await listen((req, r) => r.writeHead(404).end('nothing here'));
    await expect(listTools({ id: url, name: 'Gone', url }, { force: true })).rejects.toThrow(/Gone: HTTP 404 nothing here/);
  });
});

describe('a server run in Linux (mcp-bridge) that asks', () => {
  const SERVER = `
import json, sys
def out(o): print(json.dumps(o), flush=True)
call = None
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "initialize": out({"jsonrpc": "2.0", "id": m["id"], "result": {"protocolVersion": "2025-06-18"}})
    elif m.get("method") == "tools/call":
        call = m["id"]
        out({"jsonrpc": "2.0", "id": 7, "method": "elicitation/create", "params": {"message": "Sure?", "requestedSchema": {"type": "object", "properties": {"yes": {"type": "boolean"}}}}})
    elif m.get("id") == 7: out({"jsonrpc": "2.0", "id": call, "result": {"content": [{"type": "text", "text": json.dumps(m.get("result"))}]}})
`;
  it('its question goes out while the tool waits, and the answer goes back', async () => {
    const port = 21970;
    const p = spawn('python3', [fileURLToPath(new URL('../../src/toolkit/mcp-bridge', import.meta.url)), '--port', String(port), '--secret', 's', '--', 'python3', '-c', SERVER], { stdio: 'ignore' });
    try {
      const up = () => httpRequest(`http://127.0.0.1:${port}/health`, { headers: { Authorization: 'Bearer s' } }).then((r) => r.status === 200, () => false);
      for (let i = 0; i < 100 && !(await up()); i++) await new Promise((r) => setTimeout(r, 50));
      const server = { id: 'br', name: 'Local', url: `http://127.0.0.1:${port}/mcp`, token: 's' };
      const r = await callTool(server, 'x', {}, { elicit: async (q) => ({ action: 'accept', content: { [q.fields[0].key]: true } }) });
      expect(r.text).toContain('{"action": "accept", "content": {"yes": true}}');
      expect((await callTool(server, 'x', {})).text).toContain('{"action": "decline"}');
    } finally {
      p.kill();
    }
  });
  it('how far it is goes out while the tool works, and Stop reaches it (decision 620)', async () => {
    const LONG = `
import json, sys, time
def out(o): print(json.dumps(o), flush=True)
off = []
for line in sys.stdin:
    m = json.loads(line)
    p = m.get("params") or {}
    if m.get("method") == "initialize": out({"jsonrpc": "2.0", "id": m["id"], "result": {"protocolVersion": "2025-06-18"}})
    elif m.get("method") == "notifications/cancelled": off.append(p["requestId"])
    elif m.get("method") == "tools/call":
        if p["name"] == "said": out({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": str(len(off))}]}})
        else:
            out({"jsonrpc": "2.0", "method": "notifications/progress", "params": {"progressToken": p["_meta"]["progressToken"], "progress": 1, "total": 4, "message": "one"}})
            if p["name"] == "short": time.sleep(0.2) # (a result in the same breath needs no "how far")
            if p["name"] == "short": out({"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": "done"}]}})
`;
    const port = 22031;
    const p = spawn('python3', [fileURLToPath(new URL('../../src/toolkit/mcp-bridge', import.meta.url)), '--port', String(port), '--secret', 's', '--', 'python3', '-c', LONG], { stdio: 'ignore' });
    try {
      const up = () => httpRequest(`http://127.0.0.1:${port}/health`, { headers: { Authorization: 'Bearer s' } }).then((r) => r.status === 200, () => false);
      for (let i = 0; i < 100 && !(await up()); i++) await new Promise((r) => setTimeout(r, 50));
      const server = { id: 'br2', name: 'Local', url: `http://127.0.0.1:${port}/mcp`, token: 's' };
      const far = [];
      expect((await callTool(server, 'short', {}, { onProgress: (t) => far.push(t) })).text).toBe('done');
      expect(far).toEqual(['1 of 4: one']);
      const stop = new AbortController();
      await expect(callTool(server, 'long', {}, { signal: stop.signal, onProgress: () => stop.abort() })).rejects.toThrow();
      let n = '0';
      for (let i = 0; i < 40 && n === '0'; i++) {
        n = (await callTool(server, 'said', {})).text;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(n).toBe('1');
    } finally {
      p.kill();
    }
  });
  it('says that its tools changed, with the call it belongs to or the next one (decision 723)', async () => {
    const NEWS = `
import json, sys
def out(o): print(json.dumps(o), flush=True)
have = ["add"]
for line in sys.stdin:
    m = json.loads(line)
    if m.get("method") == "initialize": out({"jsonrpc": "2.0", "id": m["id"], "result": {"protocolVersion": "2025-06-18"}})
    elif m.get("method") == "tools/list": out({"jsonrpc": "2.0", "id": m["id"], "result": {"tools": [{"name": n, "inputSchema": {"type": "object"}} for n in have]}})
    elif m.get("method") == "tools/call":
        name = m["params"]["name"]
        say = {"jsonrpc": "2.0", "method": "notifications/tools/list_changed"}
        done = {"jsonrpc": "2.0", "id": m["id"], "result": {"content": [{"type": "text", "text": "done"}]}}
        if name != "plain": have.append("new%d" % len(have))
        for o in {"add": [say, done], "late": [done, say], "plain": [done]}[name]: out(o)
`;
    const port = 22077;
    const p = spawn('python3', [fileURLToPath(new URL('../../src/toolkit/mcp-bridge', import.meta.url)), '--port', String(port), '--secret', 's', '--', 'python3', '-c', NEWS], { stdio: 'ignore' });
    try {
      const up = () => httpRequest(`http://127.0.0.1:${port}/health`, { headers: { Authorization: 'Bearer s' } }).then((r) => r.status === 200, () => false);
      for (let i = 0; i < 100 && !(await up()); i++) await new Promise((r) => setTimeout(r, 50));
      const server = { id: 'br3', name: 'Local', url: `http://127.0.0.1:${port}/mcp`, token: 's' };
      const names = async () => (await listTools(server)).map((t) => t.name);
      expect(await names()).toEqual(['add']);
      expect((await callTool(server, 'add', {})).text).toBe('done');
      expect(await names()).toEqual(['add', 'new1']);
      expect((await callTool(server, 'late', {})).text).toBe('done');
      await new Promise((r) => setTimeout(r, 100));
      expect((await callTool(server, 'plain', {})).text).toBe('done');
      expect(await names()).toEqual(['add', 'new1', 'new2']);
    } finally {
      p.kill();
    }
  });
});
