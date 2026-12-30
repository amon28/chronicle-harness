// A Claude Code of the test's own (audit 04): the bridge's HTTP side and the ACP agent behind it, in the test process, so a
// test decides when each step answers and reads what the app sent. Sessions outlive a reload and a "restart", as on disk.
import http from 'node:http';
import { expect } from './helpers.js';

const MODELS = [{ value: 'default', name: 'Default (recommended)', description: 'Opus 4.8' }, { value: 'sonnet', name: 'Sonnet', description: 'Sonnet 4.6' }];
export class FakeCC {
  constructor(port) {
    this.port = port;
    this.run = 'r1';
    this.events = [];
    this.waiters = new Set();
    this.sessions = new Map(); // sid → { hist: [{ user, cursor }], open, sp, cwd, mcp, meta, model }
    this.calls = []; // every request the app sent: { method, params }
    this.n = 0;
    this.delay = {}; // method → ms before it answers
    this.fail = {}; // method → error message
    this.replies = []; // answers of the app to the agent's own requests
    this.onPrompt = null; // async (sid, text, api) → stopReason; null: the plain echo
    this.sockets = new Set();
    this.tools = new Map(); // a tool call of the agent's → takes the app's answer
    this.lazyCursor = false; // as the real one: the first message after a resume or in a copy gets no cursor before it, after a load it does
    this.replay = false; // true: session/load sends the history back first; 'slowly': for as long as delay['session/load']
    this.models = MODELS; // its own list; and what it also runs when asked by name (claude-agent-acp 0.112 and later: it is listed under its id while it runs)
    this.unlisted = [];
    this.forkModel = ''; // a copy that starts on this model whatever the one before used
  }
  config(s) {
    const by = s.model && !this.models.some((m) => m.value === s.model) && this.unlisted.includes(s.model) ? [{ value: s.model, name: s.model }] : [];
    return [
      { id: 'model', category: 'model', type: 'select', currentValue: s.model || 'default', options: [...this.models, ...by] },
      { id: 'effort', category: 'thought_level', type: 'select', currentValue: s.effort || 'default', options: ['default', 'low', 'medium', 'high'].map((v) => ({ value: v, name: v })) },
    ];
  }
  /** One Claude Code process was killed; the bridge and the adapter go on. */
  crash(sid) {
    const s = this.sessions.get(sid);
    s.open = false;
    s.dead?.(new Error('Claude Agent process died: Claude Code process terminated by signal SIGKILL.'));
  }
  start() {
    this.server = http.createServer((q, r) => this.handle(q, r));
    this.server.on('connection', (s) => (this.sockets.add(s), s.on('close', () => this.sockets.delete(s))));
    return new Promise((res) => this.server.listen(this.port, '127.0.0.1', res));
  }
  stop() {
    for (const s of this.sockets) s.destroy();
    return new Promise((res) => this.server.close(res));
  }
  /** Linux stopped and came back: a new run of the bridge, no session is open (they are on disk). */
  restart() {
    this.run = 'r' + (Number(this.run.slice(1)) + 1);
    this.events = [];
    for (const s of this.sessions.values()) s.open = false;
    for (const s of this.sockets) s.destroy();
  }
  emit(m) {
    this.events.push(m);
    for (const w of this.waiters) w();
  }
  update(sid, update) {
    this.emit({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update } });
  }
  say(sid, text) {
    this.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  }
  /** The agent calls one of Chronicle's tools from this session. → { text, isError } */
  async tool(sid, name, args = {}) {
    const rid = 'r' + ++this.n;
    const chat = this.sessions.get(sid).mcp.find((x) => x.name === 'chronicle').url.split('/').pop();
    const answer = new Promise((res) => this.tools.set(rid, res));
    this.emit({ jsonrpc: '2.0', method: 'bridge/mcp', params: { rid, chat, message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } } });
    const m = await answer;
    return { text: m.error?.message || m.result.content.map((c) => c.text || '').join('\n'), isError: !!(m.error || m.result.isError) };
  }
  of(method) {
    return this.calls.filter((c) => c.method === method);
  }
  /** The texts of the prompts sent so far. */
  get prompts() {
    return this.of('session/prompt').map((c) => c.params.prompt.map((b) => b.text).join('')).filter((t) => t !== '/usage');
  }
  handle(q, r) {
    const head = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Content-Type': 'application/json' };
    const out = (code, o) => (r.writeHead(code, head), r.end(JSON.stringify(o)));
    if (q.method === 'OPTIONS') return out(200, {});
    if (this.down) return q.socket.destroy(); // the bridge is gone
    if (q.url.startsWith('/health')) return out(200, { running: true, mcpToken: 'tok_abcdefghijklmnop1234', run: this.run, next: this.events.length });
    if (q.url.startsWith('/events')) {
      const since = Number(/since=(\d+)/.exec(q.url)?.[1] || 0);
      const run = this.run;
      if (since > this.events.length) return out(200, { reset: true, next: this.events.length, run });
      const go = () => {
        if (this.events.length <= since) return;
        this.waiters.delete(go);
        clearTimeout(t);
        out(200, { next: this.events.length, events: this.events.slice(since), run });
      };
      const t = setTimeout(() => (this.waiters.delete(go), out(200, { next: since, events: [], run })), 20000);
      this.waiters.add(go);
      q.on('close', () => {});
      return go();
    }
    let body = '';
    q.on('data', (d) => (body += d));
    q.on('end', async () => {
      const m = JSON.parse(body || '{}');
      if (q.url.startsWith('/mcp-reply') && m.message) this.tools.get(m.rid)?.(m.message);
      if (!q.url.startsWith('/send')) return out(200, {});
      if (this.refuse?.(m)) return out(500, {}); // (the agent has it all the same, or not: a test's own choice)
      if (m.method) this.calls.push({ method: m.method, params: m.params, at: Date.now() });
      else this.replies.push(m);
      if (this.delay.post) await new Promise((res) => setTimeout(res, this.delay.post));
      out(200, {});
      if (m.method) this.agent(m).catch((e) => m.id != null && this.emit({ jsonrpc: '2.0', id: m.id, error: { code: e?.code || -32603, message: String(e?.message || e), ...(e?.data ? { data: e.data } : {}) } }));
    });
  }
  async agent({ id, method, params }) {
    const run = this.run;
    const answer = (result) => run === this.run && this.emit({ jsonrpc: '2.0', id, result });
    const d = this.delay[method];
    const until = Date.now() + (d || 0);
    // the session's history, sent back as the real one does: at once, and piece by piece for as long as the load takes
    if (this.replay && method === 'session/load')
      do {
        for (const h of this.sessions.get(params.sessionId)?.hist || []) {
          this.update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: h.user } });
          this.say(params.sessionId, `REPLAYED ${h.id} `);
        }
        await new Promise((res) => setTimeout(res, 250));
      } while (this.replay === 'slowly' && Date.now() < until);
    if (until > Date.now()) await new Promise((res) => setTimeout(res, until - Date.now()));
    if (this.fail[method]) throw new Error(this.fail[method]);
    const s = params?.sessionId ? this.sessions.get(params.sessionId) : null;
    if (method === 'initialize') return answer({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {}, systemPrompt: {}, fork: {}, resume: {} } } });
    if (method === 'session/new') {
      const sid = 's' + ++this.n;
      this.sessions.set(sid, { hist: [], open: true, sp: (params.systemPrompt?.content || []).map((b) => b.text).join(''), cwd: params.cwd, mcp: params.mcpServers, meta: params._meta });
      return answer({ sessionId: sid, configOptions: this.config(this.sessions.get(sid)) });
    }
    if (method === 'session/resume' || method === 'session/load') {
      if (!s) throw new Error('Session not found');
      s.open = true;
      s.blind = this.lazyCursor && method === 'session/resume';
      return answer({ configOptions: this.config(s) });
    }
    if (method === 'session/fork') {
      if (!s) throw new Error('Session not found');
      const c = params.cursorId;
      const at = c == null ? s.hist.length : String(c).startsWith('after:') ? s.hist.findIndex((h) => 'after:' + h.id === c) + 1 : s.hist.findIndex((h) => 'cur:' + h.id === c);
      if (at < 0 || (at === 0 && String(c).startsWith('after:'))) throw new Error('no such cursor');
      const sid = 's' + ++this.n;
      this.sessions.set(sid, { ...s, hist: s.hist.slice(0, at), open: true, blind: this.lazyCursor, from: params.sessionId, sp: params.systemPrompt ? params.systemPrompt.content.map((b) => b.text).join('') : s.sp, ...(this.forkModel ? { model: this.forkModel } : {}) });
      return answer({ sessionId: sid, configOptions: this.config(this.sessions.get(sid)) });
    }
    if (method === 'session/close') {
      if (s) s.open = false;
      return answer({});
    }
    if (method === 'session/set_config_option') {
      if (params.configId === 'model' && this.checkFails) throw Object.assign(new Error('Internal error'), { data: { details: this.checkFails } });
      if (params.configId === 'model' && ![...this.models.map((m) => m.value), ...this.unlisted].includes(params.value))
        throw Object.assign(new Error(`Invalid params: Invalid value for config option model: ${params.value}. Model '${params.value}' not found`), { code: -32602 });
      s[params.configId] = params.value;
      return answer({ configOptions: this.config(s) });
    }
    if (method === 'session/cancel') return void s?.cancel?.();
    if (method === 'session/prompt') {
      if (!s?.open) throw new Error('Session not found');
      const text = params.prompt.map((b) => b.text).join('');
      if (text === '/usage') return (this.say(params.sessionId, '**5-hour limit** — **32%** · Resets Nov 14, 3:00 PM UTC'), answer({ stopReason: 'end_turn' }));
      const h = { id: `${params.sessionId}-${s.hist.length}-${++this.n}`, user: text };
      if (s.hist.length && !s.blind) this.update(params.sessionId, { sessionUpdate: 'cursor_update', cursorId: 'cur:' + h.id, capabilities: { fork: {} } });
      s.blind = false;
      s.hist.push(h);
      let cancelled = false;
      const gone = new Promise((res) => (s.cancel = () => ((cancelled = true), res('cancelled'))));
      const reply = this.onPrompt ? this.onPrompt(params.sessionId, text, { gone }) : Promise.resolve(this.say(params.sessionId, `Echo of <${text.trim().split('\n').at(-1).slice(-60)}> from ${params.sessionId}`));
      const dead = new Promise((_, rej) => (s.dead = rej));
      const why = (await Promise.race([reply, gone, dead])) || 'end_turn';
      if (run !== this.run) return;
      this.update(params.sessionId, { sessionUpdate: 'cursor_update', cursorId: 'after:' + h.id, capabilities: { fork: {} } });
      return answer({ stopReason: cancelled ? 'cancelled' : why });
    }
    if (id != null) return answer({});
  }
}

const shell = ([port, chats]) => {
  if (chats) globalThis.__ocmCcChatsHost = '/host/chats';
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
      if (head === '# ocm-claude start') return { output: `@@PORT ${port}\n`, exit: 0 };
      return { output: 'SHELL-OUT', exit: 0 };
    },
  };
};
export async function open(app, cc, { pick = 0, rp = false } = {}) {
  await cc.start();
  await app.addInitScript(shell, [cc.port, true]);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  if (rp) {
    // the roleplay that was put into storage before: opened from the list
    await app.evaluate(() => document.querySelector('#menu-btn').click());
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
    await app.evaluate(() => document.querySelector('.conv-item .conv-title')?.click());
    await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
    await app.evaluate(() => document.querySelector('#model-btn').click());
    await app.click(`#model-list .cc-model >> nth=${pick}`, { timeout: 15000 });
    return;
  }
  await pickCc(app, pick);
}
export async function pickCc(app, n = 0) {
  await app.click('#model-btn');
  await app.click(`#model-list .cc-model >> nth=${n}`, { timeout: 15000 });
}
export const last = (app) => app.locator('.msg.assistant').last();
export const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 40000 });
export async function type(app, text) {
  await app.fill('#input', text);
  await app.click('#send-btn');
}
export async function send(app, cc, text) {
  const n = cc.prompts.length;
  await type(app, text);
  await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBeGreaterThan(n);
  await idle(app);
  await app.waitForTimeout(150);
}
/** Closed and opened again, on the same chat. */
export async function reopen(app) {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.locator('.conv-item').first().click();
}
/** The chat as saved. */
export const saved = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(JSON.parse(JSON.stringify(e.target.result))))));
