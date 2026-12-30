import { cleanReply, withoutEmoji } from './rpmarks.js';
/**
 * A client for the Agent Client Protocol (ACP), through acp-bridge on a PC: Chronicle is the "editor", the PC agent
 * (Claude Code, Gemini CLI, Goose, OpenCode…) does the work there. JSON-RPC both ways: our requests (initialize,
 * session/new, session/prompt), its notifications (session/update) and its requests (session/request_permission).
 * We offer no file system or terminal to the agent: it works on the PC's own files.
 */
/** The AIR extension of claude-agent-acp: with asyncTasks declared it reports background work (decision 284). */
// (terminal_output_delta: Codex's adapter then sends a command's output, piece by piece – decision 601)
const ASYNC_TASKS_META = { jetbrains: { air: { version: 1, capabilities: ['asyncTasks'] } }, terminal_output_delta: true };

const CLOSED = 'the connection was closed (Claude Code or the agent was restarted or stopped) – send again';
export class AcpClient {
  /** http(url, { method, headers, body, timeoutMs }) → { status, body } */
  /**
   * deadAfterMs: while a request waits for its answer, how long the bridge may not answer at all before the request
   * fails (the bridge or the agent died: the reply must not stay "writing" for ever). An idle connection keeps trying.
   */
  constructor({ url, secret, http, deadAfterMs = 60000, retryMs = 1500, graceMs = 120000 }) {
    this.url = String(url).replace(/\/+$/, '');
    this.deadAfterMs = deadAfterMs;
    // probe() → { alive, why }: asked before giving up (decision 216). A bridge that is still running gets up to graceMs
    // more (Linux busy with a heavy command); the answer says why it stopped when it did
    this.probe = null;
    this.graceMs = graceMs;
    this.retryMs = retryMs;
    this.h = { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' };
    this.http = http;
    this.next = 0;
    // not from 1 (decision 607): the bridge and the agent outlive this client, and the answer to an old turn, sent after
    // the app was opened again, was taken for the answer to the new one with the same number
    this.id = 1 + Math.floor(Math.random() * 1e9) * 1000;
    this.pending = new Map();
    this.onUpdate = () => {};
    this.onPermission = async () => null;
    this.onMcp = null; // (params) → JSON-RPC answer: an MCP request the agent sent to the bridge's /mcp (decision 166)
    this.closed = false;
    this.info = null;
    this.configs = new Map(); // session id → its configOptions (model, effort, mode…), as the agent last sent them
    this.calls = new Map(); // tool call id → what it was announced as (decision 601): a question about it may name only the id
    this.replaying = new Set(); // sessions whose session/load is under way (their history comes back as updates)
    this.loading = new Map(); // the same → { p: its answer, at: when the last of that history came }
  }
  async post(msg, path = '/send') {
    // 45 s: a busy phone (Claude Code working under proot) can be slow to take a message it does deliver
    const r = await this.http(this.url + path, { method: 'POST', headers: this.h, body: JSON.stringify(msg), timeoutMs: 45000 });
    if (r.status === 401) throw new Error('The PC agent refused the secret');
    if (r.status >= 400) throw new Error(`The PC agent answered HTTP ${r.status}`);
  }
  /** onPosted: the bridge took the request (it is the agent's now) – long before a prompt's answer, which ends the turn. */
  request(method, params, { onPosted = null } = {}) {
    if (this.closed) return Promise.reject(new Error(CLOSED)); // nobody reads an answer any more: it was waited for until its time was up (decision 705)
    const id = this.id++;
    // its answer is proof it was taken too: a fast answer can come back through the event loop before the post itself
    // returns, and the turn then ended as "never reached the agent" (decision 403)
    let posted = false;
    const took = () => {
      if (posted) return;
      posted = true;
      onPosted?.();
    };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: (v) => (took(), resolve(v)), reject });
      this.post({ jsonrpc: '2.0', id, method, params }).then(
        () => took(),
        (e) => (this.pending.delete(id), reject(e)),
      );
    });
  }
  notify(method, params) {
    return this.post({ jsonrpc: '2.0', method, params });
  }
  async loop() {
    let downSince = 0; // when the bridge stopped answering (0: it answers)
    let probed = null; // the last answer of probe() while it does not answer
    const down = async () => {
      downSince ||= Date.now();
      if (this.pending.size && Date.now() - downSince >= this.deadAfterMs) {
        // asked at most every 10 s: it runs a command in Linux
        if (this.probe && (!probed || Date.now() - probed.at > 10000)) probed = { at: Date.now(), r: await this.probe().catch(() => null) };
        const r = probed?.r;
        if (r?.alive && Date.now() - downSince < this.deadAfterMs + this.graceMs) {
          await new Promise((res) => setTimeout(res, this.retryMs));
          return false;
        }
        return this.fail(new Error(`the bridge does not answer any more (it or the agent stopped)${r?.why ? ': ' + r.why : ''} – send again to start it anew`)), true;
      }
      if (!this.pending.size) downSince = Date.now(); // idle: nothing is waiting, the clock starts with the next request
      await new Promise((res) => setTimeout(res, this.retryMs));
      return false;
    };
    while (!this.closed) {
      let r;
      try {
        r = await this.http(`${this.url}/events?since=${this.next}`, { method: 'GET', headers: this.h, timeoutMs: 35000 });
      } catch (e) {
        if (this.closed) return;
        if (await down()) return;
        continue;
      }
      if (this.closed) return; // let go of while this answer was on its way: the client after this one reads the same events
      if (r.status === 401) return this.fail(new Error('The PC agent refused the secret'));
      if (r.status >= 400) {
        if (await down()) return;
        continue;
      }
      downSince = 0;
      probed = null;
      let j;
      try {
        j = JSON.parse(r.body || '{}');
      } catch {
        // a torn body, or not the bridge at all (a captive portal's page): handled like a bridge that does not answer,
        // with its wait – never polled back to back
        if (await down()) return;
        continue;
      }
      // another run of the bridge than the one this client started with: it was restarted, and nothing it had is there
      if (this.run && j.run && j.run !== this.run) return this.fail(new Error('the bridge was restarted – send again; a session is reopened from disk when it can'));
      this.next = j.next ?? this.next;
      if (j.reset) return this.fail(new Error('the bridge had moved past what this chat had read – send again; a session is reopened from disk when it can'));
      for (const m of j.events || []) {
        try {
          await this.dispatch(m);
        } catch {
          // one broken event or handler does not end the stream: the rest still arrives
        }
      }
    }
  }
  fail(e) {
    if (this.closed) return; // let go of while Linux was asked about it: its end is known
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
    this.closed = true;
    this.onClose?.(e);
  }
  async dispatch(m) {
    if (m.method === 'bridge/exit') return this.fail(new Error(`The agent on the PC stopped (code ${m.params?.code})`));
    if (m.method === 'bridge/mcp') return void this.mcp(m.params || {}); // not awaited: a tool call may take minutes
    if (m.id != null && !m.method && this.pending.has(m.id)) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (!m.error) return p.resolve(m.result);
      const e = new Error(m.error.message || 'The agent refused');
      e.code = m.error.code; // -32000: the agent needs a sign-in (done in the agent itself, never here)
      if (m.error.data !== undefined) e.data = m.error.data; // a limit's reset time is in it (decision 608)
      return p.reject(e);
    }
    if (m.method === 'session/update') {
      const u = m.params?.update || {};
      if (this.loading.has(m.params?.sessionId)) this.loading.get(m.params.sessionId).at = Date.now();
      this.noteCall(u);
      if (u.sessionUpdate === 'config_option_update') this.keepConfig(m.params?.sessionId, { configOptions: u.configOptions });
      // a session being loaded replays its history as updates: said, so they are not taken for new work (decision 284)
      return this.onUpdate(u, m.params?.sessionId, this.replaying.has(m.params?.sessionId));
    }
    if (m.method === 'session/request_permission' && m.id != null) {
      // not awaited: a question waiting for its answer must not hold up every chat's stream (like bridge/mcp above)
      void (async () => {
        let optionId = null;
        try {
          optionId = await this.onPermission(this.withCall(m.params));
        } catch {
          optionId = null;
        }
        // the answer is retried: a lost one leaves the agent waiting on the question for good (decision 254)
        const answer = { jsonrpc: '2.0', id: m.id, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } };
        for (let i = 0; i < 4 && !this.closed; i++) {
          try {
            return await this.post(answer);
          } catch {
            await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
          }
        }
        if (optionId || !this.closed) this.onPermissionLost?.(m.params); // (the agent ended with its question open: nobody answered, and nobody waits)
      })();
      return;
    }
    if (m.id != null && m.method) return this.post({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `${m.method} is not offered by this client` } }).catch(() => {});
  }
  /** A tool call as it was announced, kept for a question about it (decision 601): title, input, kind, files. */
  noteCall(u) {
    if (!u.toolCallId || (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update')) return;
    const was = this.calls.get(u.toolCallId) || {};
    for (const k of ['title', 'kind', 'rawInput', 'locations']) if (u[k] != null) was[k] = u[k];
    if (u._meta) was._meta = { ...was._meta, ...u._meta };
    this.calls.delete(u.toolCallId);
    if (u.status === 'completed' || u.status === 'failed') return;
    this.calls.set(u.toolCallId, was);
    if (this.calls.size > 200) this.calls.delete(this.calls.keys().next().value);
  }
  /** A permission question with what it leaves out: Codex asks about a tool of an MCP server by its id alone. */
  withCall(p) {
    const c = p?.toolCall;
    const known = c?.toolCallId && this.calls.get(c.toolCallId);
    if (!known) return p;
    const said = Object.fromEntries(Object.entries(c).filter(([, v]) => v != null));
    return { ...p, toolCall: { ...known, ...said, _meta: { ...known._meta, ...c._meta } } };
  }
  /**
   * One MCP request of the agent's (tools/list, tools/call on the bridge's /mcp): claimed first, so a request is
   * only ever run once (a second client, or the same events read again after a reconnect, gets 409), then answered.
   */
  async mcp(p) {
    const rid = p.rid;
    const msg = p.message || {};
    if (!this.onMcp || rid == null) return;
    try {
      await this.post({ rid, claim: true }, '/mcp-reply');
    } catch {
      return; // answered already, timed out, or taken by another client
    }
    let reply;
    const t0 = Date.now();
    try {
      reply = { result: await this.onMcp({ chat: p.chat, method: msg.method, params: msg.params || {} }) };
    } catch (e) {
      reply = { error: { code: e?.code || -32603, message: String(e?.message || e) } };
    }
    // the answer can find nobody waiting (the agent gave up, or its connection dropped): said, not lost silently
    await this.post({ rid, message: { jsonrpc: '2.0', id: msg.id ?? null, ...reply } }, '/mcp-reply').catch((e) => this.onMcpLate?.({ method: msg.method, tool: msg.params?.name || '', seconds: Math.round((Date.now() - t0) / 1000), error: String(e?.message || e) }));
  }
  async start() {
    // where to start reading: the bridge's current end, asked before anything is sent – a new client is not handed the
    // events of clients before it (old answers, old permission questions), nor told "reset" because the bridge has
    // dropped those (an older bridge says nothing: from 0, as before)
    try {
      const h = await this.http(`${this.url}/health`, { method: 'GET', headers: this.h, timeoutMs: 15000 });
      const j = h.status === 200 ? JSON.parse(h.body || '{}') : {};
      if (Number.isInteger(j.next) && j.next >= 0) this.next = j.next;
      if (j.run) this.run = j.run;
    } catch {
      /* the loop finds out what is wrong */
    }
    this.loop().catch((e) => this.fail(e)); // a bug in the loop must still end as a failure, not a silent stop
    this.info = await this.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, session: { cursors: {} }, _meta: ASYNC_TASKS_META }, clientInfo: { name: 'chronicle', version: '1' } });
    return this.info;
  }
  /** Does the agent take a system prompt on session/new (sessionCapabilities.systemPrompt, e.g. claude-agent-acp)? */
  get takesSystemPrompt() {
    return !!this.info?.agentCapabilities?.sessionCapabilities?.systemPrompt;
  }
  /** Antigravity's own way (decision 598): text added after its instructions, in _meta of session/new, load, resume. */
  get takesAppend() {
    return !!this.info?.agentCapabilities?._meta?.antigravity?.systemPrompt?.append;
  }
  /**
   * The options an agent answered a session with (decision 595). ACP has two forms for the models: a "model" entry in
   * configOptions (set with session/set_config_option), and `models` beside them (set with session/set_model). The
   * second is read as the first; setConfigOption sends what the agent knows.
   */
  keepConfig(sid, r) {
    const o = Array.isArray(r?.configOptions) ? r.configOptions : [];
    const list = Array.isArray(r?.models?.availableModels) ? r.models.availableModels.filter((m) => m && typeof m.modelId === 'string') : [];
    if (list.length && !o.some((x) => x?.id === 'model' || x?.category === 'model'))
      return void this.configs.set(sid, [...o, { id: 'model', category: 'model', type: 'select', viaSetModel: true, currentValue: r.models.currentModelId, options: list.map((m) => ({ value: m.modelId, name: m.name || m.modelId, ...(m.description ? { description: m.description } : {}) })) }]);
    if (!Array.isArray(r?.configOptions)) return;
    // a later answer (a thinking level set) does not repeat the models: they stay (decision 596)
    const apart = this.configs.get(sid)?.find((x) => x.viaSetModel);
    this.configs.set(sid, apart && !o.some((x) => x?.id === 'model' || x?.category === 'model') ? [...o, apart] : o);
  }
  /**
   * A new session. systemPrompt: text added after the agent's own instructions ("append" – Claude Code keeps its
   * tools and rules), sent only to an agent that advertises it.
   */
  async newSession(cwd = '.', { systemPrompt = '', mcpServers = [], meta = null } = {}) {
    const extra = systemPrompt && this.takesSystemPrompt ? { systemPrompt: { mode: 'append', content: [{ type: 'text', text: systemPrompt }] } } : {};
    const r = await this.request('session/new', { cwd, mcpServers, ...extra, ...(meta ? { _meta: meta } : {}) });
    this.keepConfig(r?.sessionId, r);
    return r.sessionId;
  }
  /** The agent's session from before, if it can load sessions. */
  async loadSession(sessionId, cwd = '.', { mcpServers = [], meta = null } = {}) {
    if (!this.info?.agentCapabilities?.loadSession) return false;
    if (this.loading.has(sessionId)) return this.loading.get(sessionId).p; // still at it (nobody waited any more): one is enough
    this.replaying.add(sessionId);
    const over = () => (this.replaying.delete(sessionId), this.loading.delete(sessionId)); // at once: what comes right behind the answer is new
    const p = this.request('session/load', { sessionId, cwd, mcpServers, ...(meta ? { _meta: meta } : {}) })
      .then((r) => (over(), this.keepConfig(sessionId, r), true), (e) => (over(), Promise.reject(e)));
    this.loading.set(sessionId, { p, at: 0 });
    return p;
  }
  /** When the last of the history a session/load sends back came (0: none is under way, or nothing came yet). */
  loadHeard(sessionId) {
    return this.loading.get(sessionId)?.at || 0;
  }
  /**
   * The agent's session from before, without replaying it (ACP session/resume, when the agent offers it): the other way
   * back into a session after the agent restarted (decision 234).
   */
  async resumeSession(sessionId, cwd = '.', { mcpServers = [], meta = null } = {}) {
    if (!this.info?.agentCapabilities?.sessionCapabilities?.resume) return false;
    // a session/load of it still runs (Stop, or its time was up): waited for. What comes until it ends is its history and
    // is dropped – a message sent meanwhile got its whole answer dropped with it (decision 721)
    if (await this.loading.get(sessionId)?.p.catch(() => false)) return true;
    const r = await this.request('session/resume', { sessionId, cwd, mcpServers, ...(meta ? { _meta: meta } : {}) });
    this.keepConfig(sessionId, r);
    return true;
  }
  /** Can the agent copy a session up to a point (ACP session/fork with a cursor, decision 253)? */
  get canFork() {
    return !!this.info?.agentCapabilities?.sessionCapabilities?.fork;
  }
  /**
   * A new session with the history of sessionId before the cursor cursorId: a reply asked again, or the last message
   * edited, goes on from there instead of starting over with a copy of the chat as text. With no cursorId, a copy
   * of the whole session (a reply version swiped back to: decision 389). → the new session's id.
   */
  async forkSession(sessionId, cursorId, cwd = '.', { systemPrompt = '', mcpServers = [], meta = null } = {}) {
    const extra = systemPrompt && this.takesSystemPrompt ? { systemPrompt: { mode: 'append', content: [{ type: 'text', text: systemPrompt }] } } : {};
    const r = await this.request('session/fork', { sessionId, ...(cursorId != null ? { cursorId } : {}), cwd, mcpServers, ...extra, ...(meta ? { _meta: meta } : {}) });
    if (!r?.sessionId) throw new Error('the agent did not make the copy');
    this.keepConfig(r?.sessionId, r);
    return r.sessionId;
  }
  /** session/set_config_option (the model, its effort…): the agent answers with all the options as they are now. */
  async setConfigOption(sessionId, configId, value) {
    const was = this.configs.get(sessionId);
    const own = was?.find((o) => o?.id === configId && o.viaSetModel);
    if (own) {
      const r = await this.request('session/set_model', { sessionId, modelId: value });
      // it answers with nothing, or with its options (the thinking levels follow the model)
      const next = Array.isArray(r?.configOptions) ? r.configOptions.filter((o) => o?.id !== 'model') : was.filter((o) => o !== own);
      this.configs.set(sessionId, [...next, { ...own, currentValue: value }]);
      return this.configs.get(sessionId);
    }
    const r = await this.request('session/set_config_option', { sessionId, configId, value });
    this.keepConfig(sessionId, r);
    return r?.configOptions || null;
  }
  /** Close a session the agent advertises it can close (its process goes away); errors are not ours to show. */
  async closeSession(sessionId) {
    this.configs.delete(sessionId);
    if (!this.info?.agentCapabilities?.sessionCapabilities?.close) return false;
    await this.request('session/close', { sessionId }).catch(() => {});
    this.sessions?.delete(sessionId); // a closed session is not live: the next send must reopen it, not skip its ladder
    return true;
  }
  /** onSent: the message reached the agent (decision 254) – its turn may still fail later, but it was seen. */
  prompt(sessionId, text, { onSent = null } = {}) {
    return this.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, { onPosted: onSent });
  }
  cancel(sessionId) {
    return this.notify('session/cancel', { sessionId }).catch(() => {});
  }
  /** Stop one background task of a session (a command Claude Code left running), not the turn (decision 284). */
  stopTask(sessionId, asyncTaskId) {
    return this.request('_session/async_task/stop', { sessionId, asyncTaskId });
  }
  /** Let go of the connection (Claude Code restarted or stopped, the agent removed): what still waits fails now. */
  close() {
    this.closed = true;
    const e = new Error(CLOSED);
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }
}

/**
 * A command's output as Codex sends it (decision 601): not as content but beside it, in _meta – whole
 * (terminal_output), or piece by piece (terminal_output_delta) – and how it ended (terminal_exit).
 */
function terminalOutput(u) {
  const m = u?._meta;
  if (!m) return {};
  const whole = m.terminal_output?.data;
  const more = m.terminal_output_delta?.data;
  const code = m.terminal_exit?.exit_code;
  return { ...(typeof whole === 'string' ? { output: whole } : typeof more === 'string' ? { more } : {}), ...(Number.isInteger(code) && code !== 0 ? { exit: code } : {}) };
}
/** The end of a command's output kept while it grows: both ends are shown, the middle of a long one is not. */
const clip = (s, max = 4000) => (s.length > max ? `${s.slice(0, 2400)}\n…\n${s.slice(-(max - 2410))}` : s);
const live = new WeakMap(); // tool card → its output so far, whole (up to 60,000 characters): cutting it as it grows would eat into it
/** A tool card brought up to date with what an update says of it (its own fields win; output pieces are added). */
export function mergeTool(card, t) {
  const { more, exit, ...rest } = t;
  Object.assign(card, rest);
  if (more) {
    const all = ((live.get(card) ?? card.output ?? '') + more).slice(-60000);
    live.set(card, all);
    card.output = clip(all);
  }
  if (exit != null) card.output = `${card.output ? card.output.replace(/\n+$/, '') + '\n' : ''}(exit code ${exit})`;
  return card;
}

/** A session/update → what to change in the reply on screen: { text?, tool?: { id, title, status, kind } , plan? } */
/** What a tool call produced, as text for its card: its text content, the files a diff touched (cut to 4000). */
export function toolOutput(u) {
  const parts = [];
  for (const c of Array.isArray(u?.content) ? u.content : []) {
    if (c?.type === 'content' && c.content?.type === 'text' && c.content.text) parts.push(c.content.text);
    else if (c?.type === 'diff' && c.path) parts.push(`edited ${c.path}`);
    // a picture Codex made (decision 601): where it saved it – the picture itself would be megabytes of text here
    else if (c?.type === 'content' && c.content?.type === 'image') parts.push(c.content.uri ? `The image is saved at ${c.content.uri}` : '(a picture)');
  }
  // nothing as content (a failed MCP call is often reported only as rawOutput): its text or error, so the card says why
  if (!parts.length && u?.rawOutput != null) parts.push(rawText(u.rawOutput));
  const all = parts.filter(Boolean).join('\n');
  // both ends: what a long command came to is in its last lines (a push after the tests, decision 596)
  return clip(all);
}
/** rawOutput as text: a string, an MCP result's text parts, an error's message, else the JSON. */
function rawText(r) {
  if (typeof r === 'string') return r;
  if (Array.isArray(r?.result?.content)) return rawText(r.result); // an MCP result as Codex wraps it (decision 601)
  if (Array.isArray(r?.content)) return r.content.map((x) => (x?.type === 'text' ? x.text : '')).filter(Boolean).join('\n');
  if (r?.error) return typeof r.error === 'string' ? r.error : r.error.message || JSON.stringify(r.error);
  if (typeof r?.message === 'string') return r.message;
  try {
    return JSON.stringify(r);
  } catch {
    return '';
  }
}

export function readUpdate(u) {
  switch (u.sessionUpdate) {
    // Claude Code's background work (claude-agent-acp's async tasks, decision 284): a command it left running, a
    // monitor, or a turn it took by itself (taskType "turn") when one of them finished
    case 'async_task_spawned':
      return u.asyncTaskId ? { task: { id: u.asyncTaskId, state: 'running', name: u.name || '', type: u.taskType || 'task', desc: u.description || '', canStop: u.canStop !== false, ...(u.toolCallId ? { toolCallId: u.toolCallId } : {}), ...(u.outputFilePath ? { out: u.outputFilePath } : {}) } } : {};
    case 'async_task_progress':
      return u.asyncTaskId ? { task: { id: u.asyncTaskId, ...(u.description ? { desc: u.description } : {}), ...(u.summary ? { summary: u.summary } : {}), ...(u.lastToolName ? { lastTool: u.lastToolName } : {}), ...(u.outputFilePath ? { out: u.outputFilePath } : {}), ...(u.toolCallId ? { toolCallId: u.toolCallId } : {}) } } : {};
    case 'async_task_state_update':
      return u.asyncTaskId ? { task: { id: u.asyncTaskId, ...(u.state ? { state: u.state } : {}), ...(u.summary ? { summary: u.summary } : {}), ...(u.outputFilePath ? { out: u.outputFilePath } : {}), ...(u.toolCallId ? { toolCallId: u.toolCallId } : {}) } } : {};
    case 'agent_message_chunk':
      return { text: u.content?.type === 'text' ? u.content.text : '' };
    case 'agent_thought_chunk':
      return { thought: u.content?.text || '' };
    case 'tool_call': {
      const term = terminalOutput(u);
      const out = toolOutput(u) || (term.output != null ? clip(term.output) : '');
      return { tool: { id: u.toolCallId, title: u.title || 'Tool', status: u.status || 'pending', kind: u.kind || '', ...(out ? { output: out } : {}), ...(term.more ? { more: term.more } : {}), ...(term.exit != null ? { exit: term.exit } : {}) } };
    }
    case 'tool_call_update': {
      const term = terminalOutput(u);
      const out = toolOutput(u) || (term.output != null ? clip(term.output) : '');
      return { tool: { id: u.toolCallId, ...(u.title ? { title: u.title } : {}), ...(u.status ? { status: u.status } : {}), ...(u.kind ? { kind: u.kind } : {}), ...(out ? { output: out } : {}), ...(term.more ? { more: term.more } : {}), ...(term.exit != null ? { exit: term.exit } : {}) } };
    }
    case 'config_option_update':
      return Array.isArray(u.configOptions) ? { config: u.configOptions } : {};
    case 'available_commands_update':
      // the agent's slash commands (Claude Code: its built-in ones, skills, project commands) – for the "/" menu
      return Array.isArray(u.availableCommands) ? { commands: u.availableCommands.filter((c) => c && typeof c.name === 'string' && c.name).map((c) => ({ name: c.name.replace(/^\//, ''), description: String(c.description || ''), hint: String(c.input?.hint || '') })) } : {};
    case 'usage_update':
      // the agent's own context: tokens in it now and its window (Claude Code sends one after each turn)
      return Number.isFinite(u.used) && u.size > 0 ? { ctx: { used: u.used, size: u.size } } : {};
    case 'cursor_update':
      // a point of the session a fork can start from: the one before the prompt just sent (decision 253) – or, from
      // claude-agent-acp 0.118, the END of the turn ("after:<entry>", announced just before the turn ends). That one is
      // never "before the message": a turn that got no cursor before its prompt (the first in a copied or reopened
      // session) took it as such, and Retry copied the session with the old reply in it (decision 534)
      if (!u.cursorId || !u.capabilities?.fork) return {};
      return String(u.cursorId).startsWith('after:') ? { endCursor: u.cursorId } : { cursor: u.cursorId };
    case 'plan':
      return { plan: (u.entries || []).map((e) => `${e.status === 'completed' ? '☑' : '☐'} ${e.content}`).join('\n') };
    default:
      return {};
  }
}

// an ACP tool call as one of the app's own tool cards: the kind picks the icon and label, the title (a command, a
// path) is plain text – never Markdown, so a `\(` or `*` in a shell command is not read as math or emphasis
const KIND_TOOL = { execute: 'shell', read: 'read_file', edit: 'edit_file', delete: 'delete_file', move: 'move_file', search: 'grep_files', fetch: 'fetch_url' };
// (unknown: the app was closed, or the reply was over, before the agent said how the step ended: cutstep.js endOpenParts)
const STATUS = { pending: 'running', in_progress: 'running', completed: 'done', failed: 'error', unknown: 'cancelled' };
const unknown = (p) => `[Outcome unknown: the agent had asked for this, and ${p.over ? 'the reply was over' : 'Chronicle was closed'} before it said how it ended. It may have been done, in part or in full, or not at all. Look first whether it took effect.]`;
export function acpCall(p) {
  const name = KIND_TOOL[p.kind] || 'agent_tool';
  const title = String(p.title || 'Tool');
  return {
    id: p.id,
    name,
    arguments: JSON.stringify(name === 'fetch_url' ? { urls: [title] } : { path: title }),
    status: STATUS[p.status] || 'done',
    ...(STATUS[p.status] === 'running' ? { statusText: p.doing || (p.status === 'pending' ? 'waiting…' : 'running…') } : {}),
    result: [title.length > 80 ? title : '', p.status === 'unknown' ? unknown(p) : '', p.output || ''].filter(Boolean).join('\n\n'),
    display: p.output ? { output: p.output } : {},
    ...(p.status === 'unknown' ? { unsure: true } : {}),
    ...(p.at ? { at: p.at } : {}),
    ...(p.ms != null ? { ms: p.ms } : {}),
  };
}
/**
 * The parts of an agent's reply → the app's message shape: rounds (the text before a run of tool calls, and the
 * calls as cards) and the text after the last call as the message's own content.
 */
export function acpRounds(parts) {
  const rounds = [];
  let text = '';
  let calls = null;
  for (const p of parts || []) {
    if (p.t === 'text') {
      if (calls) {
        rounds.push({ content: text, calls });
        text = '';
        calls = null;
      }
      text += p.s;
    } else (calls ||= []).push(acpCall(p));
  }
  if (calls) {
    rounds.push({ content: text, calls });
    text = '';
  }
  return { rounds, content: text.replace(/\n{3,}/g, '\n\n').trim() };
}

/** What an agent said after its last step, without the app's own notes: what a mod's editReply gets (decision 608). */
export const lastWords = (parts) =>
  (parts || [])
    .slice((parts || []).findLastIndex((p) => p.t !== 'text') + 1)
    .filter((p) => !p.app)
    .map((p) => p.s)
    .join('')
    .trim();
/** …and the parts with other words there. */
export function withLastWords(parts, words) {
  const from = parts.findLastIndex((p) => p.t !== 'text') + 1;
  const at = parts.findIndex((p, i) => i >= from && !p.app);
  if (at < 0) return parts;
  return parts.flatMap((p, i) => (i < from || p.app ? [p] : i === at ? [{ ...p, s: words }] : []));
}

/**
 * A roleplay's clean-ups (rpmarks.js cleanReply) on an agent's finished reply, which is kept in parts: emojis go from all
 * its words, the end is that of the words after its last step; the app's own notes stay (decision 608).
 */
export function cleanParts(parts, opts = {}) {
  const out = opts.noEmoji ? (parts || []).map((p) => (p.t === 'text' && !p.app ? { ...p, s: withoutEmoji(p.s) } : p)) : parts || [];
  const words = lastWords(out);
  return words ? withLastWords(out, cleanReply(words, opts)) : out;
}

/**
 * An agent's reply as the turn a normal model gets back when the chat went back to it (decision 342): its words, and
 * its steps named at the end as that agent's own. They were inline "[Tool: Bash …]" markers in the model's own voice,
 * and a model then copied them – it called Bash or mcp__chronicle__… (tools it does not have) or wrote steps as text.
 */
export function agentTurnForModel(parts, who = 'Claude Code') {
  const words = (parts || [])
    .map((p) => (p.t === 'text' ? p.s : '\n'))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const steps = (parts || []).filter((p) => p.t !== 'text').map((p) => `${p.kind === 'execute' ? 'ran ' : ''}${String(p.title || 'a tool').replace(/\s+/g, ' ').slice(0, 200)}${p.status === 'failed' ? ' (failed)' : p.status === 'unknown' ? ' (outcome unknown)' : ''}`);
  if (!steps.length) return words;
  // a long turn: its last steps (the latest edits and commands are the ones that matter now)
  const list = steps.length > 16 ? [`${steps.length - 16} earlier steps`, ...steps.slice(-16)] : steps;
  return `${words ? words + '\n\n' : ''}(${who} wrote this reply; its steps, done with its own tools – not yours: ${list.join('; ')})`;
}

/**
 * An agent's reply as plain text for a new agent session's context (decision 252): what it said and, in brackets, what it
 * did, where it did it.
 */
export function agentReplyText(parts) {
  return (parts || [])
    .map((p) => (p.t === 'text' ? p.s : `\n[${p.kind === 'execute' ? 'Ran' : 'Tool'}: ${String(p.title || 'Tool').slice(0, 300)}${p.status === 'failed' ? ' – failed' : p.status === 'unknown' ? ' (outcome unknown)' : ''}]\n`))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
