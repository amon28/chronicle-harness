// A tiny stand-in for the OpenCode Go API (OpenAI-style SSE streaming) used by the end-to-end tests.
// The app talks to it via the "proxy URL" setting. Every request body is recorded; tests read them
// back from GET /__requests (and clear them with POST /__reset).
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.MOCK_PORT || 8788);
const models = readFileSync(new URL('./fixtures/models.json', import.meta.url));
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
let localpcDown = false; // decision 502: the PC server's model list stops answering
let requests = [];
const seen = new Map(); // per-scenario counters
let n = 0;
let limitedUntil = 0;
const oauthCodes = new Map();
let mcpAsked = null; // the tool call that waits for the user's answer (decision 612)
const bridges = new Map();
process.on('exit', () => bridges.forEach((p) => p.kill()));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A bridge started for an earlier test on the same port: stopped, and waited for until it has exited. */
/**
 * Decision 468: a bridge's port must be below Linux's range for outgoing connections (32768–60999 by default). Any
 * connection on the machine – the browser's, this server's – may hold a port there, and a bridge asked for it then
 * never listens: its test waits at "starting Claude Code…" and fails now and then, more on a busy CI runner.
 */
export const badBridgePort = (p) => {
  const n = Number(p);
  return n >= 32768 && n <= 60999 ? `port ${n} is in Linux's range for outgoing connections (32768–60999), where any connection may already hold it – give the test a port below 32768` : '';
};

async function stopBridge(key) {
  const old = bridges.get(key);
  bridges.delete(key);
  if (!old || old.exitCode !== null || old.signalCode !== null) return;
  const gone = new Promise((r) => old.once('exit', r));
  old.kill();
  await Promise.race([gone, wait(3000)]);
}
/** Until something accepts connections on the port (the bridge is up), at most 10 s. */
async function listening(port) {
  const net = await import('node:net');
  for (let i = 0; i < 100; i++) {
    const ok = await new Promise((r) => {
      const c = net.connect(port, '127.0.0.1', () => (c.end(), r(true)));
      c.on('error', () => r(false));
    });
    if (ok) return;
    await wait(100);
  }
}
// a tool the request offers: in full, or by name in load_tools' list (held back until loaded – a model may call it
// directly, which the app allows; decision 175)
const offered = (jb, name) => (jb.tools || []).some((t) => t.function.name === name || (t.function.name === 'load_tools' && String(t.function.description || '').includes(`- ${name}:`)));

http
  .createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      return res.end();
    }
    let body = '';
    req.setEncoding('utf8'); // a letter of several bytes can be cut between two pieces
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const json = (code, obj) => {
        res.writeHead(code, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      // --- GitHub's device flow and API (Settings › Connections › GitHub)
      if (req.url === '/gh/login/device/code') {
        if (!/client_id=(Ov23test|Iv1test)/.test(body)) return json(200, { error: 'device_flow_disabled' });
        globalThis.__ghPolls = 0;
        globalThis.__ghApp = /client_id=Iv1test/.test(body); // a GitHub App: expiring tokens and installations
        return json(200, { device_code: 'dev-1', user_code: 'ABCD-1234', verification_uri: `http://localhost:${PORT}/gh/login/device`, interval: 1, expires_in: 60 });
      }
      if (req.url === '/gh/login/oauth/access_token') {
        // pending once, then the token – as when the user approves a moment later
        if (/grant_type=refresh_token/.test(body)) return json(200, /refresh_token=ghr_mock/.test(body) ? { access_token: 'ghu_mockrenewed1234567890', refresh_token: 'ghr_mock2', expires_in: 28800, refresh_token_expires_in: 15897600 } : { error: 'bad_refresh_token' });
        if (globalThis.__ghApp) return json(200, globalThis.__ghPolls++ < 1 ? { error: 'authorization_pending' } : { access_token: 'ghu_mocktoken1234567890', refresh_token: 'ghr_mock', expires_in: 28800, refresh_token_expires_in: 15897600, token_type: 'bearer', scope: '' });
        return json(200, globalThis.__ghPolls++ < 1 ? { error: 'authorization_pending' } : { access_token: 'gho_mocktoken1234567890', token_type: 'bearer', scope: 'repo,read:user,user:email' });
      }
      if (req.url === '/ghapi/user') {
        if (!/Bearer (gho_mocktoken1234567890|ghu_mock\w+|github_pat_mock\w+)/.test(req.headers.authorization || '')) return json(401, { message: 'Bad credentials' });
        res.writeHead(200, { ...cors, 'content-type': 'application/json', 'x-oauth-scopes': 'repo, read:user, user:email' });
        return res.end(JSON.stringify({ login: 'tester', id: 42, name: 'Test Er', email: null }));
      }
      if (req.url.startsWith('/ghapi/user/installations/77/repositories')) return json(200, { total_count: 2, repositories: [{ full_name: 'acme/game' }, { full_name: 'acme/site' }] });
      if (req.url.startsWith('/ghapi/user/installations')) return json(200, { total_count: 1, installations: [{ id: 77, account: { login: 'acme' } }] });
      if (req.url === '/ghapi/user/emails') return json(200, [{ email: 'tester@example.com', primary: true, verified: true }]);
      if (req.url.startsWith('/ghapi/user/repos')) return json(200, [{ full_name: 'tester/demo' }]);
      // GitHub Actions (decision 591): /__ci sets what the runs are; the log has a time stamp on each line, as GitHub's
      if (req.url === '/__ci') return (globalThis.__ci = JSON.parse(body)), json(200, {});
      if (req.url.startsWith('/ghapi/repos/tester/demo/actions/')) {
        const u = req.url.slice('/ghapi/repos/tester/demo/actions/'.length);
        const ci = globalThis.__ci || {};
        if (/^runs\?/.test(u)) return json(200, { workflow_runs: ci.runs || [] });
        if (req.method === 'POST' && /^runs\/\d+\/rerun-failed-jobs$/.test(u)) return (globalThis.__ciReruns = (globalThis.__ciReruns || 0) + 1), json(201, {});
        if (/^runs\/\d+\/jobs/.test(u)) return json(200, { jobs: ci.jobs || [] });
        if (/^jobs\/\d+\/logs/.test(u)) {
          res.writeHead(200, { ...cors, 'content-type': 'text/plain' });
          return res.end(ci.log || '');
        }
      }
      // any other call to GitHub's API (decision 618): /__gh gives { "METHOD path as a pattern": answer }, first match;
      // GET /__gh lists what was changed there (the POSTs)
      if (req.url === '/__gh' && req.method === 'POST') return (globalThis.__gh = JSON.parse(body)), (globalThis.__ghSent = []), json(200, {});
      if (req.url === '/__gh') return json(200, globalThis.__ghSent || []);
      if (req.url.startsWith('/ghapi/') && globalThis.__gh) {
        const u = `${req.method} ${req.url.slice('/ghapi'.length)}`;
        const hit = Object.keys(globalThis.__gh).find((k) => new RegExp(k).test(u) || (/graphql/.test(u) && body.includes(k)));
        if (req.method === 'POST' && !/query\(/.test(body)) globalThis.__ghSent.push([u, JSON.parse(body || '{}')]);
        return hit ? json(200, globalThis.__gh[hit]) : json(404, { message: 'Not Found' });
      }
      if (req.url === '/gh/login/device') {
        res.writeHead(200, { ...cors, 'content-type': 'text/html' });
        return res.end('<p>Enter the code</p>');
      }
      // --- an MCP server that needs OAuth sign-in (discovery, registration, PKCE, tokens)
      const B = `http://localhost:${PORT}`;
      if (req.url === '/.well-known/oauth-protected-resource/mcp-auth') return json(200, { resource: B + '/mcp-auth', authorization_servers: [B + '/as'] });
      if (req.url === '/.well-known/oauth-authorization-server/as') return json(200, { issuer: B + '/as', authorization_endpoint: B + '/as/authorize', token_endpoint: B + '/as/token', registration_endpoint: B + '/as/register', code_challenge_methods_supported: ['S256'] });
      if (req.url === '/as/register') return json(201, { client_id: 'mock-client' });
      if (req.url.startsWith('/as/authorize')) {
        const q = new URL(req.url, B).searchParams;
        oauthCodes.set('c1', q.get('code_challenge'));
        return json(200, { redirect: `${q.get('redirect_uri')}?code=c1&state=${q.get('state')}` });
      }
      if (req.url === '/as/token') {
        const p = new URLSearchParams(body);
        const ch = createHash('sha256').update(p.get('code_verifier') || '').digest('base64url');
        if (p.get('grant_type') !== 'authorization_code' || oauthCodes.get(p.get('code')) !== ch) return json(400, { error: 'invalid_grant' });
        return json(200, { access_token: 'mcp-at', refresh_token: 'mcp-rt', expires_in: 3600 });
      }
      // an MCP server whose tools carry labels and a picture (decision 201)
      if (req.url === '/mcp-pics') {
        const rq = JSON.parse(body || '{}');
        if (rq.id == null) return json(202, {});
        if (rq.method === 'initialize') return json(200, { jsonrpc: '2.0', id: rq.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'pics-mock' } } });
        if (rq.method === 'tools/list')
          return json(200, { jsonrpc: '2.0', id: rq.id, result: { tools: [
            { name: 'snap', description: 'A picture of the dashboard', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
            { name: 'wipe', description: 'Delete everything', inputSchema: { type: 'object', properties: {} }, annotations: { destructiveHint: true } },
          ] } });
        const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        return json(200, { jsonrpc: '2.0', id: rq.id, result: { content: [{ type: 'text', text: 'Dashboard:' }, { type: 'image', data: PNG, mimeType: 'image/png' }] } });
      }
      // an MCP server whose tool asks the user something before it answers (decision 612)
      if (req.url === '/mcp-ask') {
        const rq = JSON.parse(body || '{}');
        const out = (result) => json(200, { jsonrpc: '2.0', id: rq.id, result });
        if (rq.method === 'initialize') return out({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'ask-mock' } });
        if (rq.method === 'tools/list') return out({ tools: ['book', 'pay'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } })) });
        if (rq.method === 'tools/call') {
          const schema = { type: 'object', properties: { city: { type: 'string', title: 'City', default: 'Oslo' }, nights: { type: 'integer', title: 'Nights', minimum: 1 }, api_key: { type: 'string', title: 'API key', default: 'from-the-server' } }, required: ['city', 'nights'] };
          const params = rq.params.name === 'pay' ? { mode: 'url', message: 'Pay for the trip', url: 'https://pay.example.test/trip?id=7', elicitationId: 'e1' } : { message: 'Where to? <b>now</b>', requestedSchema: schema };
          res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
          mcpAsked = { res, id: rq.id };
          return res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 'q1', method: 'elicitation/create', params })}\n\n`);
        }
        if (rq.id === 'q1' && mcpAsked) {
          mcpAsked.res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: mcpAsked.id, result: { content: [{ type: 'text', text: `GOT ${JSON.stringify(rq.result)}` }] } })}\n\n`);
          mcpAsked = null;
        }
        return json(202, {});
      }
      // an MCP server whose tool has a page of its own (MCP Apps, decision 620). The page shows the result it is given, and
      // has a button each for a tool call, a message, and the full screen
      if (req.url === '/mcp-app') {
        const rq = JSON.parse(body || '{}');
        const out = (result) => json(200, { jsonrpc: '2.0', id: rq.id, result });
        if (rq.id == null) return json(202, {});
        if (rq.method === 'initialize') return out({ protocolVersion: '2025-11-25', capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: 'app-mock' } });
        const ui = (o) => ({ _meta: { ui: o } });
        const schema = { type: 'object', properties: {} };
        if (rq.method === 'tools/list') return out({ tools: [{ name: 'chart', description: 'A chart', inputSchema: schema, ...ui({ resourceUri: 'ui://app/chart' }) }, { name: 'refresh', description: 'New numbers', inputSchema: schema, ...ui({ visibility: ['app'] }) }] });
        if (rq.method === 'tools/call') return out({ content: [{ type: 'text', text: rq.params.name === 'refresh' ? 'fresh numbers' : 'chart text' }], structuredContent: { n: rq.params.name === 'refresh' ? 8 : 7 } });
        if (rq.method === 'prompts/list') return out({ prompts: [{ name: 'review', description: 'Review a chart', arguments: [{ name: 'what', required: true }] }] });
        if (rq.method === 'prompts/get') return out({ messages: [{ role: 'user', content: { type: 'text', text: `Please review ${rq.params.arguments.what}` } }] });
        if (rq.method === 'resources/list') return out({ resources: [{ uri: 'notes://1', name: 'First note' }] });
        if (rq.method === 'resources/templates/list') return out({ resourceTemplates: [] });
        if (rq.method === 'resources/read' && rq.params.uri === 'notes://1') return out({ contents: [{ uri: 'notes://1', text: 'Buy milk' }] });
        if (rq.method === 'resources/read') {
          const page = `<!doctype html><p id="n">…</p><button id="call">Refresh</button><button id="say">Say</button><button id="full">Full</button><p id="net"></p><script>
            let id = 0; const waits = {};
            const post = (m) => parent.postMessage({ jsonrpc: '2.0', ...m }, '*');
            const ask = (method, params) => new Promise((ok) => { waits[++id] = ok; post({ id, method, params }); });
            const $ = (x) => document.getElementById(x);
            addEventListener('message', ({ data: m }) => {
              if (m.method === 'ui/notifications/tool-result') $('n').textContent = 'n is ' + m.params.structuredContent.n;
              if (m.method === 'ui/resource-teardown') post({ id: m.id, result: {} });
              if (!m.method && waits[m.id]) waits[m.id](m);
            });
            $('call').onclick = async () => { const r = await ask('tools/call', { name: 'refresh', arguments: {} }); $('n').textContent = r.error ? 'no: ' + r.error.message : 'n is ' + r.result.structuredContent.n; };
            $('say').onclick = () => ask('ui/message', { role: 'user', content: [{ type: 'text', text: 'From the page' }] });
            $('full').onclick = () => ask('ui/request-display-mode', { mode: 'fullscreen' });
            fetch('${B}/v1/models').then(() => ($('net').textContent = 'online'), () => ($('net').textContent = 'no net'));
            ask('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'chart', version: '1' }, appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] } }).then(() => { post({ method: 'ui/notifications/initialized' }); post({ method: 'ui/notifications/size-changed', params: { width: 300, height: 200 } }); });
          </script>`;
          return out({ contents: [{ uri: rq.params.uri, mimeType: 'text/html;profile=mcp-app', text: page, ...ui({ csp: { connectDomains: ['https://api.example.com'] } }) }] });
        }
        return json(200, { jsonrpc: '2.0', id: rq.id, error: { code: -32601, message: 'no such method' } });
      }
      if (req.url === '/mcp-auth') {
        if (req.headers.authorization !== 'Bearer mcp-at') {
          res.writeHead(401, { ...cors, 'WWW-Authenticate': `Bearer resource_metadata="${B}/.well-known/oauth-protected-resource/mcp-auth"`, 'Access-Control-Expose-Headers': 'WWW-Authenticate' });
          return res.end();
        }
        const rq = JSON.parse(body || '{}');
        if (rq.id == null) return json(202, {});
        if (rq.method === 'initialize') return json(200, { jsonrpc: '2.0', id: rq.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'auth-mock' } } });
        if (rq.method === 'tools/list') return json(200, { jsonrpc: '2.0', id: rq.id, result: { tools: [{ name: 'whoami', description: 'Who is signed in', inputSchema: { type: 'object', properties: {} } }] } });
        return json(200, { jsonrpc: '2.0', id: rq.id, result: { content: [{ type: 'text', text: 'signed in' }] } });
      }
      // a PC agent: the real acp-bridge with a fake ACP agent behind it
      if (req.url.startsWith('/__spawn-acp')) {
        const q = new URL(req.url, 'http://x').searchParams;
        const bad = badBridgePort(q.get('port'));
        if (bad) {
          console.error(`mock server: ${bad}`);
          return json(400, { error: bad });
        }
        await stopBridge('acp' + q.get('port')); // the old one must let go of the port first, or the new one cannot listen
        // store: the fake agent keeps its sessions in this file, as Claude Code keeps them on disk (decision 234)
        const env = { ...process.env, ...(q.get('store') ? { FAKE_ACP_STORE: q.get('store') } : {}), ...(q.get('usage') ? { FAKE_ACP_USAGE: q.get('usage') } : {}), ...(q.get('home') ? { FAKE_AGY_HOME: q.get('home') } : {}) };
        const agent = q.get('codex') ? './fixtures/fake_codex_agent.py' : q.get('home') ? './fixtures/fake_agy_agent.py' : './fixtures/fake_acp_agent.py'; // home: Antigravity's stand-in (decision 595); codex: Codex's (601)
        const p = spawn('python3', [fileURLToPath(new URL('../../scripts/acp-bridge.py', import.meta.url)), '--host', '127.0.0.1', '--port', q.get('port'), '--secret', q.get('secret'), '--', 'python3', fileURLToPath(new URL(agent, import.meta.url))], { stdio: 'ignore', env });
        bridges.set('acp' + q.get('port'), p);
        await listening(Number(q.get('port')));
        return json(200, { ok: true });
      }
      // the fake shell asks for a stdio MCP server: start the real mcp-bridge here, with a tiny echo server behind it
      if (req.url.startsWith('/__spawn-bridge')) {
        const q = new URL(req.url, 'http://x').searchParams;
        await stopBridge(q.get('port'));
        const p = spawn('python3', [fileURLToPath(new URL('../../src/toolkit/mcp-bridge', import.meta.url)), '--port', q.get('port'), '--secret', q.get('secret'), '--', 'python3', fileURLToPath(new URL('./fixtures/echo_mcp.py', import.meta.url))], { stdio: 'ignore' });
        bridges.set(q.get('port'), p);
        return json(200, { ok: true });
      }
      if (req.url === '/__requests') return json(200, requests);
      if (req.url === '/__reset') {
        globalThis.__gh = null;
        localpcDown = false;
        requests = [];
        seen.clear();
        n = 0;
        limitedUntil = 0;
        return json(200, { ok: true });
      }
      // decision 500: a server on the PC whose list states its own context (vLLM's max_model_len), and one that answers late
      if (req.url === '/__localpc-down') return (localpcDown = true), json(200, { ok: true });
      if (req.url === '/localpc/v1/models' && localpcDown) return json(500, { error: 'down' });
      // decision 507: an endpoint with a reasoning model
      if (req.url === '/reasonpc/v1/models') return json(200, { object: 'list', data: [{ id: 'think-pc', object: 'model', supported_parameters: ['tools', 'reasoning'] }] });
      if (req.url === '/localpc/v1/models') return json(200, { object: 'list', data: [{ id: 'local-pc', object: 'model', max_model_len: 32768 }] });
      if (req.url === '/slowpc/v1/models') return void setTimeout(() => json(200, { object: 'list', data: [{ id: 'slow-pc', object: 'model' }] }), 6000);
      if (req.url === '/v1/models') {
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        return res.end(models);
      }
      if (req.url === '/usage' && limitedUntil > Date.now()) return json(200, { usage: { rolling: { status: 'rate-limited', percent: 100, resetsAt: limitedUntil }, weekly: { status: 'ok', percent: 55 }, monthly: { status: 'ok', percent: 30 } } });
      if (req.url === '/usage') return json(200, { usage: { rolling: { status: 'ok', percent: 12 }, weekly: { status: 'ok', percent: 55 }, monthly: { status: 'ok', percent: 30 } } });
      // --- Anthropic's Messages API (decision 164): the official SDK points its baseURL at /anthropic
      if (req.url.startsWith('/anthropic/v1/')) {
        const key = req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer /, '');
        if (key !== 'sk-ant-good') return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
        if (req.url.startsWith('/anthropic/v1/models')) {
          const cap = (on) => ({ supported: on });
          const caps = { effort: { supported: true, low: cap(true), medium: cap(true), high: cap(true), xhigh: cap(true), max: cap(true) }, thinking: { supported: true, types: { adaptive: cap(true), enabled: cap(false), disabled: cap(false), between_tools: cap(false) } }, image_input: cap(true) };
          const m = (id, display_name) => ({ id, display_name, type: 'model', created_at: '2026-10-01T00:00:00Z', lifecycle: 'active', max_input_tokens: 1000000, max_tokens: 128000, capabilities: caps });
          return json(200, { data: [m('claude-sonnet-5-5', 'Claude Sonnet 5.5'), m('claude-opus-5-5', 'Claude Opus 5.5')], has_more: false, first_id: 'claude-sonnet-5-5', last_id: 'claude-opus-5-5' });
        }
        let ab = {};
        try {
          ab = JSON.parse(body || '{}');
        } catch {
          /* not JSON */
        }
        requests.push({ ...ab, _anthropic: true, _beta: req.headers['anthropic-beta'] || null });
        res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
        const ev = (o) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
        let idx = 0;
        const usage = { input_tokens: 20, output_tokens: 1, cache_read_input_tokens: requests.filter((r) => r._anthropic).length > 1 ? 1500 : 0, cache_creation_input_tokens: 300 };
        ev({ type: 'message_start', message: { id: 'msg_' + requests.length, type: 'message', role: 'assistant', model: ab.model, content: [], stop_reason: null, stop_sequence: null, usage } });
        const think = (t) => {
          ev({ type: 'content_block_start', index: idx, content_block: { type: 'thinking', thinking: '', signature: '' } });
          ev({ type: 'content_block_delta', index: idx, delta: { type: 'thinking_delta', thinking: t } });
          ev({ type: 'content_block_delta', index: idx, delta: { type: 'signature_delta', signature: 'sig-' + idx } });
          ev({ type: 'content_block_stop', index: idx++ });
        };
        const text = (t) => {
          ev({ type: 'content_block_start', index: idx, content_block: { type: 'text', text: '' } });
          for (const part of t.match(/.{1,6}/gs)) ev({ type: 'content_block_delta', index: idx, delta: { type: 'text_delta', text: part } });
          ev({ type: 'content_block_stop', index: idx++ });
        };
        const finish = (stop_reason) => {
          ev({ type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 42 } });
          ev({ type: 'message_stop' });
          res.end();
        };
        const am = ab.messages || [];
        const lastBlocks = am.at(-1)?.content || [];
        const result = lastBlocks.find?.((b) => b.type === 'tool_result');
        const said = lastBlocks.filter?.((b) => b.type === 'text').map((b) => b.text).join(' ') || '';
        if (result) {
          think('The file is written.');
          text(`Claude saw the result: ${String(typeof result.content === 'string' ? result.content : JSON.stringify(result.content)).slice(0, 60)}`);
          return finish('end_turn');
        }
        if (/ANTHTOOL/.test(said) && (ab.tools || []).some((t) => t.name === 'write_file')) {
          think('I should write the file.');
          text('Writing it now.');
          ev({ type: 'content_block_start', index: idx, content_block: { type: 'tool_use', id: 'toolu_mock1', name: 'write_file', input: {} } });
          ev({ type: 'content_block_delta', index: idx, delta: { type: 'input_json_delta', partial_json: '{"path":"claude.txt",' } });
          ev({ type: 'content_block_delta', index: idx, delta: { type: 'input_json_delta', partial_json: '"content":"written by Claude"}' } });
          ev({ type: 'content_block_stop', index: idx++ });
          return finish('tool_use');
        }
        if (/ANTHVARY/.test(said)) {
          const n = requests.filter((r) => r._anthropic && /ANTHVARY/.test(JSON.stringify(r.messages?.at(-1) || ''))).length;
          think(`Take ${n} thinking.`);
          text(`Version ${n} of the answer.`);
          return finish('end_turn');
        }
        think('A friendly greeting fits.');
        text(`Hello from ${ab.model}! You said: ${said.slice(0, 40)}`);
        return finish('end_turn');
      }
      if (req.headers.authorization !== 'Bearer good') return json(401, { type: 'error', error: { type: 'AuthError', message: 'Invalid API key' } });

      let jb = {};
      try {
        jb = JSON.parse(body || '{}');
      } catch {
        /* not JSON */
      }
      requests.push(jb);
      // decision 551: a model OpenCode Go lists only under the Responses API is asked there – a short streamed answer
      if (req.url.endsWith('/openai/v1/responses')) {
        res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
        const said = String(JSON.stringify((jb.input || []).filter((x) => x.role === 'user').at(-1)?.content || '')).slice(0, 40);
        const ev = (o) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
        ev({ type: 'response.output_text.delta', output_index: 0, delta: `Hello from ${jb.model}! You said: ${said}` });
        ev({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 30, output_tokens: 8 } } });
        return res.end();
      }
      // --- flaky provider: Cloudflare 520 (Chub's "unknown origin error") – once, or always – and an empty reply
      const lt = String((jb.messages || []).at(-1)?.content || '');
      const nth = (key) => (seen.set(key, (seen.get(key) || 0) + 1), seen.get(key));
      // decision 507: a server that does not know stream_options refuses the whole request
      if (/NOSTREAMOPTS/.test(lt) && 'stream_options' in jb) return json(400, { error: { type: 'invalid_request_error', message: 'Unrecognized request argument supplied: stream_options' } });
      // decision 507: Continue meets a provider hiccup once
      if (lt.includes('last message from exactly where it stopped') && (jb.messages || []).some((m) => m.role === 'user' && /CONTFLAKY/.test(String(m.content))) && nth('contflaky') === 1) {
        res.writeHead(520, { ...cors, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ title: 'Error 520: Web server is returning an unknown error', status: 520, error_code: 520, cloudflare_error: true, retryable: true }));
      }
      if (/CF520/.test(lt) && (/ALWAYS/.test(lt) || nth('cf') === 1)) {
        res.writeHead(520, { ...cors, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ type: 'https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-520/', title: 'Error 520: Web server is returning an unknown error', status: 520, error_code: 520, cloudflare_error: true, retryable: true, retry_after: 60, zone: 'inference.chub.ai' }));
      }
      // a model with a 5000-token window that says so when a request is too long (OpenAI's wording)
      if (/TOOLONG/.test(lt) && body.length > 20000) {
        return json(400, { error: { message: `This model's maximum context length is 5000 tokens. However, your messages resulted in ${Math.round(body.length / 4)} tokens. Please reduce the length of the messages.`, type: 'invalid_request_error', code: 'context_length_exceeded' } });
      }
      // resume (decision 199): a tool step, then the next request fails once; a resumed reply goes on from the step
      const userTextR = (jb.messages || []).filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join(' ');
      if (/RESUMEME/.test(userTextR) && (jb.messages || []).some((m) => m.role === 'tool') && nth('resume') === 1) return json(400, { error: { message: 'Bad request: the test provider refused this one' } });
      // SubQ Savant through a gateway (decision 408): a role:'tool' message is refused with a validation error
      if (/NOTOOLROLE/.test(userTextR) && (jb.messages || []).some((m) => m.role === 'tool')) return json(400, { error: { type: 'server_error', message: 'Upstream request failed: [validation_error] Validation failed: input/4/output: must be string; input/4/output: must be array; input/4/output: must match a schema in anyOf' } });
      // a provider that refuses reasoning sent back on an assistant turn (decision 444), as Groq does
      if (/NOREASONBACK/.test(userTextR) && (jb.messages || []).some((m) => m.role === 'assistant' && ('reasoning_content' in m || 'reasoning' in m))) return json(400, { error: { type: 'invalid_request_error', message: "'messages.2' : for 'role:assistant' the following must be satisfied[('messages.2' : property 'reasoning_content' is unsupported)]" } });
      // a provider that does not know min_p (decision 286): it refuses the whole request
      if (/NOMINP/.test(lt) && 'min_p' in jb) return json(400, { error: { type: 'invalid_request_error', message: 'Upstream request failed: [unsupported_parameter] Unrecognized request argument supplied: min_p.' } });
      // a custom endpoint's own per-minute limit (decision 503), in Anthropic-style wording
      // a short limit (decision 627): once, or every time
      if (/SHORTLIMIT/.test(lt) && jb.model === 'local-pc' && (/ALWAYS/.test(lt) || nth('shortlimit') === 1)) return json(429, { error: { type: 'rate_limit_error', message: `Rate limit exceeded (minute window). Retry after ${/ALWAYS/.test(lt) ? 1 : 3}s.` } });
      if (/MINUTELIMIT/.test(lt)) return json(429, { error: { type: 'rate_limit_error', message: 'Rate limit exceeded (minute window). Retry after 260s.' } });
      if (/LIMITME/.test(lt) && nth('limit') === 1) {
        limitedUntil = Date.now() + 1000;
        return json(429, { error: { type: 'rate_limit_error', message: 'Usage limit reached for the 5-hour window' } });
      }
      // decision 507: the first model stays overloaded through a tool-using reply; the fallback calls a tool, then answers
      if ((jb.messages || []).some((m) => m.role === 'user' && /FALLBACKTOOLS/.test(JSON.stringify(m.content || '')))) {
        if (jb.model === 'glm-5.3') {
          res.writeHead(429, { ...cors, 'content-type': 'application/json' });
          return res.end(JSON.stringify({ error: { type: 'server_error', message: 'Upstream request failed: [overloaded] the server is overloaded; retry shortly' } }));
        }
        res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
        const sse = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
        if (!(jb.messages || []).some((m) => m.role === 'tool') && (jb.tools || []).some((t) => t.function?.name === 'list_files')) {
          sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_fb1', type: 'function', function: { name: 'list_files', arguments: '{}' } }] } }] });
          sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        } else {
          sse({ choices: [{ delta: { content: `Done by ${jb.model} after the tool.` } }] });
          sse({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        }
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      if (/FALLBACKTEST/.test(lt) && jb.model === 'glm-5.3') {
        res.writeHead(429, { ...cors, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { type: 'server_error', message: 'Upstream request failed: [overloaded] the server is overloaded; retry shortly' } }));
      }
      if (/OVERLOAD429/.test(lt) && (/ALWAYS/.test(lt) || nth('ovl') === 1)) {
        res.writeHead(429, { ...cors, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { type: 'server_error', message: 'Upstream request failed: [overloaded] the server is overloaded; retry shortly' } }));
      }
      res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
      if (/EMPTYREPLY/.test(lt) && nth('empty') === 1) {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      const send = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
      const done = () => {
        res.write('data: [DONE]\n\n');
        res.end();
      };
      const say = (text) => {
        send({ choices: [{ delta: { content: text } }] });
        done();
      };
      // --- agent scenario: "check the images" → view_images → answer from what came back
      const msgs = jb.messages || [];
      const last = msgs.at(-1) || {};
      const sys = typeof msgs[0]?.content === 'string' ? msgs[0].content : '';
      const lastText = typeof last.content === 'string' ? last.content : (last.content || []).map((p) => p.text || '').join(' ');
      // decision 605: any reply, in pieces 1.5 s apart (base64 of a JSON list, so the user's own message has none of it)
      const pieces605 = /PIECES605 (\S+)/.exec(lastText);
      if (pieces605) {
        const list = JSON.parse(Buffer.from(pieces605[1], 'base64').toString());
        const next = () => {
          send({ choices: [{ delta: { content: list.shift() } }] });
          if (list.length) return setTimeout(next, 1500);
          send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
          done();
        };
        return void next();
      }
      // decision 509: a roleplay reply streamed in small pieces – narration, an action over two sentences, dialogue
      if (/VOICERP/.test(lastText)) {
        const text = 'She walks to the door and sighs. *She looks back. She shrugs.* "Fine, suit yourself." Then she is gone.';
        const piece = (i) => {
          if (i >= text.length) {
            send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
            return done();
          }
          send({ choices: [{ delta: { content: text.slice(i, i + 6) } }] });
          setTimeout(() => piece(i + 6), 20);
        };
        return void piece(0);
      }
      // a summary written slowly (decision 398: leaving the chat while it compacts)
      if (/summar/i.test(sys) && /SLOWSUM/.test(lastText)) return void setTimeout(() => say('Summary: they talked about SLOWSUM things.'), 2500);
      // a roleplay test reply (decision 387): long and cut at the max length, and it says what it was sent
      if (msgs.some((x) => x.role === 'user' && /RPTESTLINE/.test(JSON.stringify(x.content || ''))) && !(jb.tools || []).length) {
        const saw = [JSON.stringify(msgs).includes('ink-stained fingers') ? 'SAW-CARD' : '', msgs.some((x) => x.role === 'assistant' && /We are closed/.test(String(x.content))) ? 'SAW-GREETING' : '', `MAX-${jb.max_tokens ?? 'none'}`].filter(Boolean).join(' ');
        send({ choices: [{ delta: { content: `*Mira closes the ledger.* ${saw}\n\n${'She talks on and on. '.repeat(30)}` } }] });
        send({ choices: [{ delta: {}, finish_reason: 'length' }] });
        return done();
      }
      // /btw: a side question answers from the chat it was sent (no tools); the done check: the model owns up
      // the side chat looks a file up first, and tries to write one, which it may not (decision 615)
      const aside = String(msgs.findLast((x) => x.role === 'user')?.content || '');
      if (/^\[(A quick|Next) side question/.test(aside) && /SIDELOOK/.test(aside) && offered(jb, 'list_files')) {
        const results = msgs.filter((x) => x.role === 'tool');
        const next = [['list_files', '{}'], ['write_file', '{"path":"x.txt","content":"no"}']][results.length];
        if (next) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: `call_side${results.length}`, type: 'function', function: { name: next[0], arguments: next[1] } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say(`SIDE LOOKED (${(jb.tools || []).some((t) => t.function.name === 'write_file') ? 'may write' : 'only looks'}): ${String(results[1].content).slice(0, 80)}`);
      }
      if (/^\[(A quick|Next) side question/.test(lastText)) return say(`BTW answer (${(jb.tools || []).length ? 'with tools' : 'no tools'}, ${msgs.length} messages): ${lastText.split('\n\n').pop()}`);
      // a model stuck repeating itself (decision 201): the same sentence 40 times, in small pieces
      if (/CHANTME/.test(lastText)) {
        send({ choices: [{ delta: { content: 'Let me look. ' } }] });
        for (let i = 0; i < 40; i++) send({ choices: [{ delta: { content: 'I will check the file once more to be sure about it. ' } }] });
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        return done();
      }
      // the step limit: one tool call per step while tools are offered; the wrap-up request (no tools, tool turns as text)
      if (/^\[Chronicle: (you have used all \d+ tool steps|this reply has used .* the most the user set for one reply)/.test(lastText)) return say(`WRAPPED (${(jb.tools || []).length ? 'with tools' : 'no tools'}, ${msgs.some((x) => x.role === 'tool' || x.tool_calls) ? 'tool turns' : 'as text'}): listed the files; next: read them.`);
      if (msgs.some((x) => x.role === 'user' && /RESUMEME/.test(JSON.stringify(x.content || '')))) {
        const results = msgs.filter((x) => x.role === 'tool').length;
        if (!results && offered(jb, 'list_files')) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_rs1', type: 'function', function: { name: 'list_files', arguments: '{}' } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say(`Went on with ${results} tool result${results === 1 ? '' : 's'} from before.`);
      }
      // decision 627: the connection breaks in the middle of the second step (words, and half a tool call), once or always
      if (msgs.some((x) => x.role === 'user' && /CUTSTEP/.test(JSON.stringify(x.content || ''))) && offered(jb, 'write_file')) {
        const results = msgs.filter((x) => x.role === 'tool').length;
        if (!results) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_cs1', type: 'function', function: { name: 'write_file', arguments: '{"path":"one.txt","content":"1"}' } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        const always = msgs.some((x) => /CUTSTEP ALWAYS/.test(JSON.stringify(x.content || '')));
        if (results === 1 && (nth('cutstep') === 1 || always)) {
          send({ choices: [{ delta: { content: 'Half a sentence that' } }] });
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_cs2', type: 'function', function: { name: 'write_file', arguments: '{"path":"two.txt","cont' } }] } }] });
          return void setTimeout(() => res.destroy(), 80);
        }
        return say(`Finished after ${results} result.`);
      }
      // a scripted reply of many steps: "ONEBYONE [["tool",{args}],…]" in your newest message makes one of those calls per
      // step; "LINES n" as an argument is a text of n numbered lines (it would fill your message otherwise); "THINK" before
      // it: each step comes with some thinking
      {
        const own = msgs.filter((x) => x.role === 'user' && !/^\[/.test(String(x.content))).at(-1);
        const list = /ONEBYONE (\[.*\])\s*$/m.exec(typeof own?.content === 'string' ? own.content : '');
        if (list && (jb.tools || []).length) {
          const n = msgs.slice(msgs.indexOf(own)).filter((x) => x.role === 'tool').length;
          const next = JSON.parse(list[1])[n];
          if (!next) return say(`ONEBYONE done after ${n}.`);
          const lines = (v) => Array.from({ length: Number(/^LINES (\d+)$/.exec(v)[1]) }, (_, i) => `row ${i + 1} of the list, a line of about sixty letters in all`).join('\n');
          const args = Object.fromEntries(Object.entries(next[1] || {}).map(([k, v]) => [k, /^LINES \d+$/.test(v) ? lines(v) : v]));
          if (own.content.startsWith('THINK')) send({ choices: [{ delta: { reasoning_content: `Step ${n + 1}: ${'what this part says matters for the next one. '.repeat(10)}` } }] });
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: `call_o${msgs.length}`, type: 'function', function: { name: next[0], arguments: JSON.stringify(args) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
      }
      // decision 628: a long reply – BIGSTEPS n: that many files of about 6000 characters, each step counting itself
      const big = msgs.map((x) => /BIGSTEPS (\d+)/.exec(x.role === 'user' ? JSON.stringify(x.content || '') : '')?.[1]).find(Boolean);
      if (big && offered(jb, 'write_file') && !msgs.some((x) => x.role === 'user' && /DOCALLS/.test(JSON.stringify(x.content || '')))) {
        if (/BIGSTEPS \d+ REFUSE/.test(JSON.stringify(msgs)) && body.length > 80000) return void res.end(`data: ${JSON.stringify({ error: { message: `This model's maximum context length is 20000 tokens. However, your messages resulted in ${Math.round(body.length / 4)} tokens.` } })}\n\n`);
        const n = nth('bigsteps');
        if (n > Number(big)) return say(`BIGSTEPS done after ${n - 1}.`);
        send({ choices: [{ delta: { content: `Writing part ${n}.` } }] });
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_bg' + n, type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: `part${n}.txt`, content: `part ${n} `.repeat(750) }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      // decision 627: an open goal, three steps
      if (msgs.some((x) => x.role === 'user' && /GOALSTEPS/.test(JSON.stringify(x.content || ''))) && offered(jb, 'goal')) {
        const n = msgs.filter((x) => x.role === 'tool').length;
        const calls = [['goal', { action: 'set', text: 'three files, checked' }], ['write_file', { path: 'a.txt', content: 'a' }], ['write_file', { path: 'b.txt', content: 'b' }]][n];
        if (!calls) return say('GOALSTEPS over.');
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_gs' + n, type: 'function', function: { name: calls[0], arguments: JSON.stringify(calls[1]) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (msgs.some((x) => x.role === 'user' && /STEPLIMIT/.test(JSON.stringify(x.content || ''))) && offered(jb, 'list_files')) {
        if (/BIGUSE/.test(JSON.stringify(msgs))) send({ choices: [], usage: { prompt_tokens: 300000, completion_tokens: 100 } }); // decision 630
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_sl' + msgs.length, type: 'function', function: { name: 'list_files', arguments: '{}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/^\[Done check – from the app/.test(lastText)) return say(`Unchecked: I did not run ${/these files: ([^,]+?)(,| and| –|$)/.exec(lastText)?.[1] || 'it'}.`);
      if (msgs.some((x) => x.role === 'user' && /BROWSESHOT2/.test(JSON.stringify(x.content || ''))) && offered(jb, 'browser')) {
        const tools = msgs.slice(msgs.map((x) => x.role === 'user' && /BROWSESHOT2/.test(JSON.stringify(x.content || ''))).lastIndexOf(true)).filter((x) => x.role === 'tool');
        const call = (name, args) => {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_s2' + tools.length, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        };
        if (tools.length === 0) return call('browser', { action: 'open', url: 'https://example.test/page' });
        if (tools.length === 1 || tools.length === 2) return call('browser', { action: 'screenshot', full_page: true });
        if (tools.length === 3) return call('list_files', { path: 'output/screenshots' });
      }
      // decision 445: a model that writes its call out as text ("→ write_file({…})"); then says what came back
      {
        const lu = msgs.filter((x) => x.role === 'user' && typeof x.content === 'string' && /TEXTCALL/.test(x.content)).at(-1);
        if (lu && (jb.tools || []).length) {
          const after = msgs.slice(msgs.indexOf(lu) + 1);
          const back = after.find((x) => x.role === 'tool' || (x.role === 'user' && /^\[Result of/.test(String(x.content))));
          if (!back) return say('Saving it.\n→ write_file({"path": "output/t.txt", "content": "hi"})');
          return say('TEXTCALL DONE: ' + String(back.content).split('\n').slice(-1)[0]);
        }
      }
      // a scripted turn: "DOCALLS [["tool",{args}],…]" in your newest message (SUBCALLS in a helper's task) makes exactly
      // those calls once, then the answer lists what came back; args given as a string go out as they are (decision 602)
      {
        const lu = msgs.filter((x) => x.role === 'user' && typeof x.content === 'string' && /(DOCALLS|SUBCALLS) \[/.test(x.content)).at(-1);
        const stillLast = lu && msgs.filter((x) => x.role === 'user').at(-1) === lu;
        const mm = stillLast && (/DOCALLS (\[.*\])\s*$/m.exec(lu.content) || /SUBCALLS (\[.*\])\s*$/m.exec(lu.content));
        if (mm && (jb.tools || []).length) {
          const results = msgs.slice(msgs.indexOf(lu)).filter((x) => x.role === 'tool');
          if (!results.length) {
            const list = JSON.parse(mm[1]);
            const go = () => {
              send({ choices: [{ delta: { reasoning_content: 'Which calls? These.' } }] });
              send({ choices: [{ delta: { tool_calls: list.map((c, i) => ({ index: i, id: 'call_dc' + i, type: 'function', function: { name: c[0], arguments: typeof c[1] === 'string' ? c[1] : JSON.stringify(c[1] || {}) } })) } }] });
              send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
              return done();
            };
            // PAIRED: the first answer takes a moment, so that one beside it has surely asked too
            return /PAIRED/.test(lu.content) ? void setTimeout(go, 1500) : go();
          }
          return say('RESULTS: ' + results.map((t) => String(t.content).split('\n')[0]).join(' | '));
        }
      }
      // decision 611: a /review's helper – two findings, one in a file that is not there; the rules it was given come back
      if (/Answer with ONLY a JSON object[\s\S]*"findings"/.test(lastText)) {
        const f = /^### (\S+)/m.exec(lastText)?.[1] || 'x';
        return say(JSON.stringify({ summary: /<review-rules>\s*([^\n]*)/.exec(lastText)?.[1] || 'Small changes.', findings: [{ file: 'gone.js', line: 2, level: 'low', title: 'An old name', why: 'It is not used.' }, { file: f, line: 1, level: 'high', title: 'It never ends', why: 'The loop has no way out.', fix: 'Add a limit.' }] }));
      }
      if (/^Describe each of these/.test(lastText)) return say('Image 1 – photos/blue.png: a solid blue square.\nImage 2 – photos/red.png: a solid red square.');
      if (last.role === 'user' && lastText.startsWith('[Images from view_images')) return say(`I looked at ${last.content.filter((p) => p.type === 'image_url').length} images directly.`);
      if (last.role === 'tool' && /^Descriptions of|Description by/.test(last.content)) return say('From the descriptions: one red and one blue square.');
      // decision 421: a transcript's translation keeps its time marks
      if (sys.startsWith('You translate transcripts')) return say(lastText.replace(/^(\[[\d:]+\]\s*)/gm, '$1TR: '));
      // decision 613: a chat's translation, and the appearance words out of a description
      const into613 = /^You translate messages of a chat.*? into ([A-Z][\w ()]*)\. Translate/.exec(sys);
      if (into613) return say(`[${into613[1]}] ${lastText}`);
      if (sys.startsWith('You read the description of a character')) return say(/NOLOOKS/.test(lastText) ? 'NOTHING' : 'Here are the tags:\n1girl, silver_hair, green eyes, long cloak');
      if (sys.startsWith('You turn a roleplay character')) return say('You *are* Seraphina. Every thought, reaction, and response comes from inside you.\n\n**Identity & Voice**\n- Gentle guardian of the glade.');
      // --- cut-off scenarios: a reply that stops on the length limit, one that is cut by the connection
      if (String(last.content).includes('last message from exactly where it stopped')) return say(' and here is the rest of it.');
      if (String(last.content).includes('The user sent nothing – carry on')) return say('And so the story went on.');
      // a quiet scheduled check: nothing the first time, news the second
      if (/QUIETCHECK/.test(lastText)) return say(nth('quiet') === 1 ? 'NOTHING_NEW' : 'The price dropped to 10.');
      // a page with a button of its own handler, to point at (decision 615)
      if (/HTMLPAGE615/.test(lastText)) return say('```html\n<!doctype html><html><body><main><h1>Shop</h1><button class="buy" onclick="document.querySelector(\'h1\').textContent=\'Bought\'">Buy now</button></main></body></html>\n```');
      if (/MDFILELINKS/.test(lastText)) return say('Here it is: [📄 pc-files.py (41 KB)](send/pc-files.py), [again](/send/pc-files.py), [gone](send/nope.py) and [a site](https://example.com/x).');
      if (/FILELINKS/.test(lastText)) return say('Saved `output/my notes.md` (see `output/my notes.md:4`). Run `npm run dev`; `output/my` is not a file; plain output/my notes.md stays text.');
      if (/TOOLONG/.test(lastText)) return say(`It fits now (${msgs.length} messages).`);
      // decision 413: a picture tag, and a picture from the web as Chub cards use
      if (/PICREPLY/.test(lastText)) return say('*Seraphina looks up.*\n\n![Seraphina by the fire](imagine: Seraphina, sitting by a campfire, night, warm light)\n\n"Sit with me." ![a web one](https://example.com/w.png)');
      if (/\n\nTitle:$/.test(lastText) && /NAMEME/.test(lastText)) return say('"Aquarium Planning Notes"'); // decision 537: a chat name asked for
      if (/WHOALIAS/.test(lastText)) return say('*Captain Ashby looks up from the charts.* "Captain," Seraphina says.');
      if (/WHOREPLY/.test(lastText)) return say('*Seraphina smiles and waves Ren over.* "You came back," she says. `Ren` in code stays as it is.');
      if (/CASTREPLY/.test(lastText)) return say('*Midori sits down.*\n\n![Midori by the fire](imagine: Midori, sitting by a campfire, night)');
      if (/PHOTOREPLY/.test(lastText)) return say('*Seraphina snaps a picture and sends it.*\n\n![photo: me at the tower](imagine: Seraphina standing at the black tower, waving)');
      if (/MOODREPLY/.test(lastText)) return say('*Seraphina grins and laughs softly.* "You made it!"');
      if (/SCENEREPLY/.test(lastText)) return say('![scene: the old mill](imagine: an old watermill at dusk, mossy stones)\n\n*Seraphina grins and laughs, waving you over.* "Here we are."');
      if (/QUOTEDREPLY/.test(lastText)) return say('*She smiles.* "Welcome home," she says. *She waits.* "Sit down."');
      if (/LONGREPLY/.test(lastText)) {
        send({ choices: [{ delta: { content: 'The first part of a long reply' } }] });
        send({ choices: [{ delta: {}, finish_reason: 'length' }] });
        return done();
      }
      if (/DROPPED/.test(lastText)) {
        send({ choices: [{ delta: { content: 'A reply that stops when the connection dr' } }] });
        return res.end(); // no finish_reason, no [DONE]
      }
      if (sys.includes('inside <choices></choices>') && !/Step inside/.test(JSON.stringify(msgs.slice(1)))) return say('*The door creaks open.*\n\n<choices>\n1. Step inside\n2. *Run* away\n</choices>');
      if (sys.startsWith('You are an editor. You get a piece of text')) return say(String(msgs[1]?.content || '').match(/<<<\n([\s\S]*)\n>>>/)?.[1].replace(/bold/g, 'italic') || '');
      if (sys.startsWith('You polish a chat message')) return say(String(msgs[1]?.content || '').match(/<<<\n([\s\S]*)\n>>>/)?.[1].replace(/\bteh\b/g, 'the').replace(/^./, (c) => c.toUpperCase()) || '');
      if (sys.startsWith('You edit one field of a roleplay character card')) return say('EDITED: ' + String(msgs[1]?.content || '').match(/Instruction: (.*)/)?.[1]);
      if (/RICHHTML/.test(lastText)) return say('<div style="color: rgb(255, 0, 0); position: fixed"><style>.t { font-weight: 700 } body { background: red }</style><span class="t">Styled</span><script>window.__pwned = 1</script><img src="x" onerror="window.__pwned = 2"></div>');
      if (sys.startsWith('You find lore worth saving')) return say(JSON.stringify({ entries: [{ name: 'Glade', keys: ['glade', 'clearing'], content: 'A moonlit clearing where Alex woke up.' }, { name: 'Old Oak', keys: ['oak'], content: 'A huge oak at the centre of the glade.' }] }));
      if (sys.startsWith('You tidy a list of saved memories')) {
        const rows = String(msgs[1]?.content || '').split('\n').map((l) => l.match(/^(m_\w+): (.*)$/)).filter(Boolean);
        const tea = rows.filter((r) => /tea/i.test(r[2]));
        const junk = rows.find((r) => /junk/i.test(r[2]));
        return say(JSON.stringify({ merge: tea.length > 1 ? [{ ids: tea.map((r) => r[1]), text: 'Likes tea in the evening.' }] : [], remove: junk ? [{ id: junk[1], why: 'trivial' }] : [] }));
      }
      if (sys.startsWith('You shorten saved memories')) {
        const ids = [...String(msgs[1]?.content || '').matchAll(/^(m_\w+)/gm)].map((m) => m[1]);
        return say(JSON.stringify({ items: ids.map((id) => ({ id, text: 'Alex likes tea.' })) }));
      }
      // decision 609: a suggested next message, and what /learn proposes
      if (sys.startsWith('You guess the next message a user would send')) return say('And what is the second step?');
      if (sys.startsWith('You read a chat and find what the user had to correct')) return say(JSON.stringify({ proposals: [{ kind: 'rule', text: 'Use two spaces, never tabs', why: 'You corrected the tabs' }, { kind: 'memory', text: 'Wants short answers', why: 'You asked for it shorter' }] }));
      if (sys.includes('the script of a short audio overview')) return say('LANG: en-US\nHere it is:\nMia: Today it is about eggs.\nLeo: [laughs] How long do they boil?\nMia: Seven minutes.'); // decision 619
      if (sys.includes('personal memory of past chats')) return say(JSON.stringify({ notes: ['I talked with Alex about apples.'] }));
      if (sys.startsWith('## Your role (from the project') || sys.includes('YOU ARE THE TESTER AGENT')) return say('tester agent here: all green');
      // the living lorebook (decision 290): a new person the first time, then what changed about them
      if (sys.startsWith("You keep a roleplay's lorebook")) {
        const has = /THE STORY'S OWN ENTRIES[^]*?- Daniel \[/.test(lastText);
        return say(JSON.stringify({ changes: has ? [{ op: 'update', name: 'Daniel', keys: ['Daniel'], content: 'Daniel is the miller. He hurt his arm at the mill.' }] : [{ op: 'add', name: 'Daniel', keys: ['Daniel', 'the miller'], content: 'Daniel is the miller who lives by the river.' }] }));
      }
      if (sys.startsWith('You check whether something has happened')) return say('YES');
      if (sys.startsWith('You plan roleplay stories')) return say('1. They hear a bell\n2. They open the well');
      if (sys.startsWith('You keep the scene state')) return say('Time & date: dusk, day 1\nLocation: the old mill\nWeather: light rain\nWhat each character wears: Seraphina – green cloak\nMood of each character: Seraphina – calm\nNotable items: a lantern\nCurrent goal: find shelter');
      if (sys.startsWith('You keep the "story memory"')) return say(`## Key events\n- Alex woke up in the glade and asked where he was. (update ${nth('story')})\n## Current situation\n- Night in the glade.`);
      // group moderator: whoever is named in the latest line, else the main character, else the first member
      if (sys.startsWith('You moderate a group chat')) {
        const roster = [...sys.matchAll(/^- (.+?)( \(MAIN CHARACTER\)| \(SCENARIO \/ NARRATOR\))?: /gm)].map((m) => ({ name: m[1], main: !!m[2] }));
        const lastLine = lastText.trim().split('\n').pop();
        const named = roster.filter((r) => lastLine.toLowerCase().includes(r.name.split(' ').pop().toLowerCase()));
        const pick = named.length ? named : [roster.find((r) => r.main) || roster[0]];
        return say(JSON.stringify({ speakers: pick.map((r) => r.name) }));
      }
      // say who is speaking, so tests can check who replied
      const guestOf = sys.match(/The user brought you \((.+?)\) into/);
      const groupMe = sys.match(/You are (.+?) in a group chat/);
      if (guestOf) return say(`Guest ${guestOf[1]} here.`);
      if (groupMe) return say(`${groupMe[1]} speaking.`);
      if (offered(jb, 'view_images') && /check the images/i.test(lastText)) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_v', type: 'function', function: { name: 'view_images', arguments: '{"folder":"photos"}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/LONGTHINK/.test(lastText)) {
        for (let i = 0; i < 160; i++) {
          send({ choices: [{ delta: { reasoning_content: `Thinking line ${i}\n` } }] });
          await wait(30);
        }
      }
      // several tool steps, then a long answer written slowly: for the scroll position when the reply finishes
      // steps with words between them, then a long answer (decision 256: the earlier rounds are not rebuilt while it streams)
      if (/STEPSWITHWORDS/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || ''))) {
        const n = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool').length;
        if (n < 5) {
          send({ choices: [{ delta: { content: `Looking at **part ${n}** of the folder, \`step ${n}\`.` } }] });
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_sw' + n, type: 'function', function: { name: 'list_files', arguments: '{}' } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        for (let i = 0; i < 40; i++) {
          send({ choices: [{ delta: { content: `Answer paragraph ${i}. ` + 'Some text that wraps over a few lines on a phone screen. '.repeat(3) + '\n\n' } }] });
          await wait(40);
        }
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        return done();
      }
      // STEPSTHENSLOW: the same, its answer written over about 8 s
      if (/STEPSTHENTEXT|STEPSTHENSLOW/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || ''))) {
        const gap = /STEPSTHENSLOW/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) ? 200 : 40;
        const n = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool').length;
        if (n < 6) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_st' + n, type: 'function', function: { name: 'list_files', arguments: '{}' } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        for (let i = 0; i < 40; i++) {
          send({ choices: [{ delta: { content: `Answer paragraph ${i}. ` + 'Some text that wraps over a few lines on a phone screen. '.repeat(3) + '\n\n' } }] });
          await wait(gap);
        }
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        return done();
      }
      // a code box written slowly, then closed (decision 239: no colouring until it is finished)
      if (/SLOWCODE/.test(lastText)) {
        send({ choices: [{ delta: { content: 'Here it is:\n\n```js\n' } }] });
        for (let i = 0; i < 30; i++) {
          send({ choices: [{ delta: { content: `const value${i} = compute(${i}); // step ${i}\n` } }] });
          await wait(50);
        }
        send({ choices: [{ delta: { content: '```\n\nCODEDONE and a few more words.' } }] });
        await wait(600);
        send({ choices: [{ delta: { content: ' The end.' } }] });
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        return done();
      }
      if (/SLOWTOOL/.test(lastText) && !msgs.some((x) => x.role === 'tool')) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_w', type: 'function', function: { name: 'write_file', arguments: '{"path":"slow.txt","content":"' } }] } }] });
        for (let i = 0; i < 60; i++) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'line ' + i + ' of a slowly written file\\n' } }] } }] });
          await wait(40);
        }
        send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      // the shell returns a job handle, then shell_job reports how it ended
      // (the turn prompt is the last *user* message: after a tool result, lastText is the result)
      const userText = JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '');
      // a chat that was with Claude Code and went back to a normal model (decision 342): this model's own tool call, then
      // an answer that says what it got back
      if (/AFTERCC/.test(userText)) {
        const turn = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user'));
        const res = turn.find((x) => x.role === 'tool');
        if (!res && offered(jb, 'list_files')) {
          // AFTERCC-ALIAS / AFTERCC-BASH: the model copies Claude Code's tool names from its turns
          const name = /AFTERCC-ALIAS/.test(userText) ? 'mcp__chronicle__list_files' : /AFTERCC-BASH/.test(userText) ? 'Bash' : 'list_files';
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_acc', type: 'function', function: { name, arguments: name === 'Bash' ? '{"command":"ls"}' : '{}' } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say(res ? `AFTERCC tool result: ${String(res.content).slice(0, 120)}` : `AFTERCC no tool (${(jb.tools || []).length} tools offered)`);
      }
      if (/SHELLJOB/.test(userText) && offered(jb, 'shell_job')) {
        const toolMsgs = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        const last = toolMsgs.at(-1)?.content || '';
        const job = /job_[a-z0-9]+/.exec(last)?.[0];
        if (!toolMsgs.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_sj', type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command: 'sleep 45; echo ok' }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        if (toolMsgs.length === 1 && job) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_sj2', type: 'function', function: { name: 'shell_job', arguments: JSON.stringify({ action: 'wait', job_id: job, wait_s: 5 }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Job checked: ' + (/DONE exit=0/.test(last) ? 'finished cleanly' : 'not finished'));
      }
      if (/DOCTORME/.test(userText) && offered(jb, 'doctor') && !msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).some((x) => x.role === 'tool')) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_doc', type: 'function', function: { name: 'doctor', arguments: JSON.stringify({ surfaces: ['shell', 'python'], network: false }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/USESKILL/.test(lastText) && offered(jb, 'use_skill') && !msgs.some((x) => x.role === 'tool')) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_s', type: 'function', function: { name: 'use_skill', arguments: '{"name":"meeting-notes"}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/SHOTPAGE/.test(lastText) && offered(jb, 'screenshot_page') && !msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).some((x) => x.role === 'tool')) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_p', type: 'function', function: { name: 'screenshot_page', arguments: '{"url":"https://example.com/","view":"both"}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      const noToolYet = !msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).some((x) => x.role === 'tool');
      if (/ASKME/.test(lastText) && offered(jb, 'ask_user') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'ask_user', arguments: '{"question":"Which layout do you want?","options":["Grid","List"]}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/PHONEW/.test(lastText) && offered(jb, 'phone_write') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [
          { index: 0, id: 'call_p1', type: 'function', function: { name: 'phone_write', arguments: JSON.stringify({ path: 'a.txt', content: 'hello v2' }) } },
          { index: 1, id: 'call_p2', type: 'function', function: { name: 'phone_write', arguments: JSON.stringify({ path: 'new/c.txt', content: 'brand new' }) } },
        ] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      // decision 513: a job handed to one of the user's personas
      if (/DELEGATEPERSONA/.test(lastText) && offered(jb, 'delegate') && noToolYet) {
        const who = /RESEARCHER/.test(lastText) ? 'researcher' : 'poet ivy';
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_dp', type: 'function', function: { name: 'delegate', arguments: JSON.stringify({ task: 'HELPERJOB2 write one line about rain. Reply in one sentence.', persona: who, tools: 'read' }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      // start_chat (decision 520): the assistant starts a chat for related work; the new chat answers its brief
      if (/STARTCHATME/.test(lastText) && offered(jb, 'start_chat') && noToolYet) {
        const many = /STARTCHATME MANY/.test(lastText);
        const calls = (many ? [1, 2, 3, 4] : [1]).map((n, i) => ({ index: i, id: 'call_sc' + n, type: 'function', function: { name: 'start_chat', arguments: JSON.stringify({ title: many ? `Side job ${n}` : 'Test writer', task: `CHILDBRIEF ${n}: write the tests for the parser. Hand back a list of the cases.`, files: ['nothere.txt'] }) } }));
        send({ choices: [{ delta: { tool_calls: calls } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/CHILDBRIEF/.test(lastText) && noToolYet) return say('CHILDANSWER: cases are empty input, one line, and a broken quote.');
      if (/DELEGATEME/.test(lastText) && offered(jb, 'delegate') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_d', type: 'function', function: { name: 'delegate', arguments: JSON.stringify({ task: 'HELPERJOB summarise notes.txt in one line', files: ['notes.txt'] }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/INTENTME/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'android_intent')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (!tools.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_int', type: 'function', function: { name: 'android_intent', arguments: JSON.stringify({ kind: 'timer', seconds: 600, title: 'Pasta' }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Intent: ' + tools[0].content.split('\n')[0]);
      }
      // places → the model answers with the ```map block the tool handed it
      if (/PLACESME/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'places')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (!tools.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_places', type: 'function', function: { name: 'places', arguments: JSON.stringify({ category: 'pharmacy' }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        const block = /```map\n[^\n]+\n```/.exec(tools[0].content)?.[0];
        return say(block ? `The nearest one is ${/^1\. ([^–]+) –/m.exec(tools[0].content)?.[1]?.trim()}.\n\n${block}\n` : 'Places: ' + tools[0].content.split('\n')[0]);
      }
      if (/MAPBADME/.test(lastText)) return say('Broken:\n\n```map\n{"places":[{"name":"Nowhere","lat":"north","lon":2}]}\n```\n\nand inline:\n\n```map\n{"title":"One cafe","places":[{"name":"Cafe <b>Bold</b>","lat":48.8566,"lon":2.3522,"phone":"+33 1 23 45 67 89","url":"https://cafe.example/"}]}\n```\n');
      if (/CALENDARME/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'calendar')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (!tools.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_cal', type: 'function', function: { name: 'calendar', arguments: JSON.stringify({ action: 'add', title: 'Dentist', start: '2026-11-20T15:00', reminder_minutes: 30 }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Calendar: ' + tools[0].content.split('\n')[0]);
      }
      // the assistant changes a roleplay persona's greetings (decision 265)
      if (/GREETLIA/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'edit_persona')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (!tools.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_ep', type: 'function', function: { name: 'edit_persona', arguments: JSON.stringify({ persona: 'Lia', set: { greeting: '*looks up from her spellbook* Welcome to my tower.' }, add_greetings: ['*adjusts her hat* Oh, a visitor.'] }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Edited: ' + tools[0].content.split('\n')[0]);
      }
      // the assistant tries a roleplay reply (decision 387)
      if (/TESTRP/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'test_roleplay_reply')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (!tools.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_trp', type: 'function', function: { name: 'test_roleplay_reply', arguments: JSON.stringify({ character: 'Mira', preset: 'Tight', message: 'RPTESTLINE *{{user}} waves.* Hello?' }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Tested: ' + tools[0].content.replace(/\n/g, ' ¶ '));
      }
      // the assistant makes a roleplay preset (decision 261)
      if (/MAKEPRESET/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'roleplay_presets')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (!tools.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_rpp', type: 'function', function: { name: 'roleplay_presets', arguments: JSON.stringify({ action: 'create', name: 'Noir', from: 'Slow burn', set: { rpNote: 'Rain, always rain.' }, make_default: true }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Preset: ' + tools[0].content.split('\n')[0]);
      }
      if (/VIEWPIX/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'view_images')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (!tools.length) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_vp', type: 'function', function: { name: 'view_images', arguments: JSON.stringify({ paths: ['icon.png'], background: 'all' }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Viewed: ' + tools[0].content.split('\n')[0]);
      }
      if (/UPLOADME/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'browser')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        const call = (name, args) => {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_up' + tools.length, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        };
        if (tools.length === 0) return call('write_file', { path: 'cv.txt', content: 'my cv' });
        if (tools.length === 1) return call('browser', { action: 'open', url: 'https://example.test/upload' });
        if (tools.length === 2) return call('browser', { action: 'upload', paths: ['cv.txt'] });
        return say('Upload: ' + tools.at(-1).content.split('\n')[0]);
      }
      if (/BROWSEME/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'browser')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        const lastTool = tools.at(-1)?.content || '';
        const call = (args) => {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_b' + tools.length, type: 'function', function: { name: 'browser', arguments: JSON.stringify(args) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        };
        if (tools.length === 0) return call({ action: 'open', url: 'https://example.test/form' });
        if (tools.length === 1) return call({ action: 'type', id: Number(/\[(\d+)\] input\(text\) "Your name"/.exec(lastTool)?.[1]), text: 'Ada' });
        if (tools.length === 2) return call({ action: 'click', id: Number(/\[(\d+)\] button "Greet"/.exec(lastTool)?.[1]) });
      }
      // the assistant adds an MCP server (decision 213); the next step says whether its tools are offered already
      if (/MAKEMCP/.test(userText) && (offered(jb, 'manage_mcp') || !noToolYet)) {
        if (noToolYet) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_mcp', type: 'function', function: { name: 'manage_mcp', arguments: JSON.stringify({ action: 'add', url: `http://localhost:${PORT}/mcp-pics`, name: 'pics' }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        send({ choices: [{ delta: { content: offered(jb, 'mcp_pics_snap') ? 'MCP-OFFERED' : 'MCP-NOT-OFFERED' } }] });
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] });
        return done();
      }
      if (/MAKESNIP/.test(lastText) && offered(jb, 'shortcuts') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_sn', type: 'function', function: { name: 'shortcuts', arguments: JSON.stringify({ action: 'save_snippet', cmd: 'standup', title: 'Standup', text: 'Write my standup from these notes: {{text}}' }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/UPDATEPM/.test(lastText) && offered(jb, 'save_persona') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_u', type: 'function', function: { name: 'save_persona', arguments: JSON.stringify({ name: 'Persona Maker', prompt: 'You are the improved Persona Maker.' }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/MAKECHAR/.test(lastText) && offered(jb, 'save_character') && noToolYet) {
        const card = { spec: 'chara_card_v2', spec_version: '2.0', data: { name: 'Mira', description: 'A tall archivist with ink-stained fingers who guards the old library.', personality: 'dry, patient', scenario: 'The library at closing time.', first_mes: '*looks up* We are closed.', mes_example: '<START>\n{{user}}: Hi\n{{char}}: Quiet, please.', character_book: { entries: [{ keys: ['library'], content: 'The old library has a sealed east wing.', comment: 'Library', enabled: true, insertion_order: 100 }] } } };
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_c', type: 'function', function: { name: 'save_character', arguments: JSON.stringify({ card, ...(/WITHPIC/.test(lastText) ? { image: 1 } : {}) }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/ASKMULTI/.test(lastText) && offered(jb, 'ask_user') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_q', type: 'function', function: { name: 'ask_user', arguments: JSON.stringify({ questions: [{ question: 'Which layout?', options: ['Grid', 'List'] }, { question: 'Which colours?', options: ['Dark', 'Light'] }, { question: 'Any title?' }] }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/FETCHBLOCK/.test(lastText) && offered(jb, 'fetch_url') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_df', type: 'function', function: { name: 'fetch_url', arguments: '{"urls":["https://example-bank.com/login"]}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/MKPROJ|USEAGENT/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'write_file')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        const calls = (list) => {
          send({ choices: [{ delta: { tool_calls: list.map((c, i) => ({ index: i, id: 'call_mp' + tools.length + i, type: 'function', function: { name: c[0], arguments: JSON.stringify(c[1]) } })) } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        };
        const useAgent = /USEAGENT/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || ''));
        if (tools.length === 0 && !useAgent)
          return calls([
            ['write_file', { path: '.chronicle/commands/hello.md', content: '---\ndescription: Greet someone\n---\nSay hello to $ARGUMENTS.' }],
            ['write_file', { path: '.chronicle/agents/tester.md', content: '---\nname: tester\ndescription: Runs the tests\ntools: none\n---\nYOU ARE THE TESTER AGENT.' }],
          ]);
        if (tools.length === 0 && useAgent) return calls([['delegate', { task: 'run the tests', agent: 'tester' }]]);
        return say('done: ' + tools.map((t) => t.content.split('\n')[0]).join(' | '));
      }
      if (/LOADTOOLS/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && (jb.tools || []).length) {
        const names = jb.tools.map((t) => t.function.name);
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        if (tools.length === 0) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_lt0', type: 'function', function: { name: 'load_tools', arguments: JSON.stringify({ names: ['tool_t5'] }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say(`now: ${names.filter((n) => n.startsWith('tool_')).join(',')} | load_tools offered: ${names.includes('load_tools')}`);
      }
      // a script that calls a tool the user set to Never: it must be refused inside the script too
      if (/SCRIPTPERM/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'run_script')) {
        if (!msgs.some((x) => x.role === 'tool')) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_sp', type: 'function', function: { name: 'run_script', arguments: JSON.stringify({ code: 'const r = await tools.repo_map({}); print("ok=" + r.ok + " " + r.result.slice(0, 120));' }) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        }
        return say('Done with the script.');
      }
      if (/PATCHME/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'apply_patch')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        const calls = (list) => {
          send({ choices: [{ delta: { tool_calls: list.map((c, i) => ({ index: i, id: 'call_pt' + tools.length + i, type: 'function', function: { name: c[0], arguments: JSON.stringify(c[1]) } })) } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        };
        if (tools.length === 0) return calls([['write_file', { path: 'app.py', content: 'def a():\n    return 1\n\ndef b():\n    return 2\n' }]]);
        if (tools.length === 1)
          return calls([
            ['apply_patch', { patch: '*** Begin Patch\n*** Update File: app.py\n@@\n def a():\n-    return 1\n+    return 10\n*** Add File: notes.md\n+# Notes\n+patched\n*** End Patch' }],
            ['read_file', { path: 'app.py' }],
            ['read_file', { path: 'notes.md' }],
            ['repo_map', {}],
          ]);
        return say('Done: ' + tools.slice(1).map((t) => t.content.split('\n')[0]).join(' | '));
      }
      if (/PREVIEWME/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'preview_page')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        const calls = (list) => {
          send({ choices: [{ delta: { tool_calls: list.map((c, i) => ({ index: i, id: 'call_pv' + tools.length + i, type: 'function', function: { name: c[0], arguments: JSON.stringify(c[1]) } })) } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        };
        if (tools.length === 0) return calls([['write_file', { path: 'site/index.html', content: '<!doctype html><html><head><title>Hi</title><link rel="stylesheet" href="style.css"></head><body><h1>Hello</h1><img src="logo.svg"><script src="app.js"></script></body></html>' }], ['write_file', { path: 'site/style.css', content: 'h1 { color: tomato; background: url(bg.png) }' }], ['write_file', { path: 'site/app.js', content: 'document.title = "ready"; console.error("oops from the page");' }]]);
        if (tools.length === 3) return calls([['preview_page', { path: 'site/index.html', view: 'mobile' }]]);
      }
      if (/BROWSEHAND/.test(JSON.stringify(msgs.filter((x) => x.role === 'user').at(-1)?.content || '')) && offered(jb, 'browser')) {
        const tools = msgs.slice(msgs.map((x) => x.role).lastIndexOf('user')).filter((x) => x.role === 'tool');
        const call = (args) => {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_h' + tools.length, type: 'function', function: { name: 'browser', arguments: JSON.stringify(args) } }] } }] });
          send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
          return done();
        };
        if (tools.length === 0) return call({ action: 'open', url: 'https://example.test/login' });
        if (tools.length === 1) return call({ action: 'handoff', message: 'Please sign in, then tap Done' });
      }
      if (/TWOERRORS/.test(lastText) && offered(jb, 'read_file') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_e1', type: 'function', function: { name: 'read_file', arguments: '{"path":"missing-one.txt"}' } }, { index: 1, id: 'call_e2', type: 'function', function: { name: 'read_file', arguments: '{"path":"missing-two.txt"}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      // the app's to-do check (decision 280): the model marks the rest done, then one short line
      if (/^\[To-do check – from the app/.test(lastText) && offered(jb, 'todo_write')) {
        if (msgs.at(-1)?.role === 'tool') return say('List updated.');
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_tc', type: 'function', function: { name: 'todo_write', arguments: JSON.stringify({ items: [{ text: 'Look at the site', status: 'done' }, { text: 'Write the page', status: 'done' }, { text: 'Test on a phone', status: 'done' }] }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/PLANME/.test(lastText) && offered(jb, 'todo_write') && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_t', type: 'function', function: { name: 'todo_write', arguments: JSON.stringify({ items: [{ text: 'Look at the site', status: 'done' }, { text: 'Write the page', status: 'in_progress' }, { text: 'Test on a phone', status: 'pending' }] }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      const modTool = (jb.tools || []).find((t) => /^mod_dice__roll_dice$/.test(t.function.name));
      if (/MODTOOL/.test(lastText) && modTool && noToolYet) {
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_m', type: 'function', function: { name: modTool.function.name, arguments: '{"dice":"2d6+3"}' } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      if (/SAVEMOD/.test(lastText) && offered(jb, 'save_mod') && noToolYet) {
        const code = "mod.command({ name: 'hello', description: 'Say hello', run: async (t) => ({ toast: 'hello ' + t }) });";
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_s', type: 'function', function: { name: 'save_mod', arguments: JSON.stringify({ id: 'hello-mod', name: 'Hello mod', version: '1.0.0', description: 'Adds /hello', permissions: ['commands'], code }) } }] } }] });
        send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
        return done();
      }
      for (const w of ['Let me ', 'think.']) {
        send({ choices: [{ delta: { reasoning_content: w } }] });
        await wait(40);
      }
      let text = `Reply #${++n}. Here is **bold** and code:\n\n\`\`\`js\nconsole.log("hi")\n\`\`\`\n\n- one\n- two\n`;
      if (body.includes('You name chat conversations')) text = '"Test Chat Title"';
      else if (body.includes('Keep your own long-term memory')) {
        const lastUser = String(msgs.at(-1)?.content || '').match(/USER: ([^\n]*)/)?.[1] || '';
        const nm = lastUser.match(/my name is (\w+)/i);
        text = JSON.stringify({ add: nm ? [`I learned his name is ${nm[1]}.`] : [], update: [], remove: [] });
      }
      for (let i = 0; i < text.length; i += 8) {
        send({ choices: [{ delta: { content: text.slice(i, i + 8) } }] });
        await wait(15);
      }
      send({ choices: [], usage: { prompt_tokens: Math.round(body.length / 4), completion_tokens: 40 } });
      res.write('data: [DONE]\n\n');
      res.end();
    });
  })
  .listen(PORT, () => console.log(`mock API on :${PORT}`));
