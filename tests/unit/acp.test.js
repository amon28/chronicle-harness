import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AcpClient, readUpdate } from '../../src/acp.js';

// a fake bridge + agent in memory
function fakeBridge() {
  const events = [];
  let wake = null;
  const push = (m) => (events.push(m), wake?.());
  const agent = (m) => {
    if (m.method === 'initialize') push({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    else if (m.method === 'session/new') push({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1' } });
    else if (m.method === 'session/prompt') {
      push({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hi ' } } } });
      push({ jsonrpc: '2.0', id: 77, method: 'session/request_permission', params: { options: [{ optionId: 'ok', name: 'Allow' }] } });
      agent.after = m.id;
    } else if (m.id === 77) push({ jsonrpc: '2.0', id: agent.after, result: { stopReason: 'end_turn', chose: m.result.outcome.optionId } });
    else if (m.method === 'fs/read_text_file') push({});
  };
  const http = async (url, { method, body }) => {
    if (method === 'POST') return agent(JSON.parse(body)), { status: 202, body: '{}' };
    const since = Number(/since=(\d+)/.exec(url)[1]);
    if (events.length <= since) await new Promise((r) => ((wake = r), setTimeout(r, 50)));
    return { status: 200, body: JSON.stringify({ next: events.length, events: events.slice(since) }) };
  };
  return { http };
}

describe('ACP client', () => {
  it('initializes, opens a session, streams updates and answers a permission request', async () => {
    const { http } = fakeBridge();
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http });
    const seen = [];
    c.onUpdate = (u) => seen.push(readUpdate(u).text);
    c.onPermission = async (p) => p.options[0].optionId;
    await c.start();
    const sid = await c.newSession();
    expect(sid).toBe('s1');
    const r = await c.prompt(sid, 'hello');
    expect(r.stopReason).toBe('end_turn');
    expect(seen).toEqual(['Hi ']);
    c.close();
  });
  it('an answer that comes back before the post returns still counts as taken, once (decision 403)', async () => {
    const events = [];
    let release;
    const slowPost = new Promise((r) => (release = r));
    const http = async (url, { method, body }) => {
      if (method === 'POST') {
        const m = JSON.parse(body);
        if (m.method === 'initialize') events.push({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
        if (m.method === 'session/prompt') {
          events.push({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } }); // answered at once…
          await slowPost; // …while the post itself is slow to come back
        }
        return { status: 202, body: '{}' };
      }
      const since = Number(/since=(\d+)/.exec(url)[1]);
      if (events.length <= since) await new Promise((r) => setTimeout(r, 10));
      return { status: 200, body: JSON.stringify({ next: events.length, events: events.slice(since) }) };
    };
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http, retryMs: 10 });
    await c.start();
    let taken = 0;
    const r = await c.prompt('s1', 'hi', { onSent: () => taken++ });
    expect(r.stopReason).toBe('end_turn');
    expect(taken).toBe(1); // before the post returned
    release();
    await new Promise((res) => setTimeout(res, 20));
    expect(taken).toBe(1); // and not twice
    c.close();
  });
  it('reads tool calls and plans', () => {
    expect(readUpdate({ sessionUpdate: 'tool_call', toolCallId: 't', title: 'Edit a.py', status: 'pending' })).toEqual({ tool: { id: 't', title: 'Edit a.py', status: 'pending', kind: '' } });
    expect(readUpdate({ sessionUpdate: 'plan', entries: [{ content: 'a', status: 'completed' }, { content: 'b' }] }).plan).toBe('☑ a\n☐ b');
  });
});

describe('ACP client when the bridge goes away', () => {
  it('a request waiting for an answer fails once the bridge has not answered for a while (no reply left writing forever)', async () => {
    let up = true;
    const http = async (url, { method, body }) => {
      if (!up) throw new Error('connect ECONNREFUSED 127.0.0.1:39703');
      if (method === 'POST') {
        const m = JSON.parse(body);
        if (m.method === 'session/prompt') up = false; // Claude Code / the bridge died mid-turn
        return { status: 202, body: '{}' };
      }
      await new Promise((r) => setTimeout(r, 10));
      return { status: 200, body: JSON.stringify({ next: 0, events: [] }) };
    };
    const c = new AcpClient({ url: 'http://127.0.0.1:39703', secret: 's', http, deadAfterMs: 200, retryMs: 20 });
    c.loop();
    let closed = null;
    c.onClose = (e) => (closed = e);
    const r = await Promise.race([c.prompt('s1', 'hi').then(() => 'answered', (e) => e.message), new Promise((res) => setTimeout(() => res('still waiting'), 2000))]);
    expect(r).toMatch(/does not answer/);
    expect(closed).toBeTruthy();
    expect(c.closed).toBe(true);
  });
  it('an idle connection keeps trying (a PC that sleeps for a while is not given up on)', async () => {
    let calls = 0;
    const http = async () => {
      calls++;
      throw new Error('offline');
    };
    const c = new AcpClient({ url: 'http://pc:8765', secret: 's', http, deadAfterMs: 30, retryMs: 10 });
    c.loop();
    await new Promise((r) => setTimeout(r, 150));
    expect(c.closed).toBe(false);
    expect(calls).toBeGreaterThan(3);
    c.close();
  });
});

describe('the real acp-bridge when its agent exits', () => {
  it('still serves the bridge/exit event for a moment, so the app can say the agent stopped', async () => {
    const BRIDGE = fileURLToPath(new URL('../../scripts/acp-bridge.py', import.meta.url));
    const port = 29000 + Math.floor(Math.random() * 900); // below 32768: no outgoing connection holds it (decision 469)
    // an agent that crashes a moment after it started
    const p = spawn('python3', [BRIDGE, '--host', '127.0.0.1', '--port', String(port), '--secret', 'the-bridge-secret-123', '--', 'python3', '-c', 'import time,sys; time.sleep(0.6); sys.exit(3)'], { stdio: 'ignore' });
    const h = { Authorization: 'Bearer the-bridge-secret-123' };
    try {
      let up = false;
      for (let i = 0; i < 40 && !up; i++) {
        up = await fetch(`http://127.0.0.1:${port}/health`, { headers: h }).then((r) => r.ok, () => false);
        if (!up) await new Promise((r) => setTimeout(r, 50));
      }
      expect(up).toBe(true);
      await new Promise((r) => setTimeout(r, 1500)); // the app is between two polls when the agent goes
      const r = await fetch(`http://127.0.0.1:${port}/events?since=0`, { headers: h }).then((x) => x.json(), (e) => ({ error: e.message }));
      expect(r.events?.some((m) => m.method === 'bridge/exit' && m.params.code === 3)).toBe(true);
    } finally {
      p.kill();
    }
  }, 15000);
});

describe('the real acp-bridge with a big burst of output (decision 216)', () => {
  it('hands it out about 1 MB per poll, every event once, in order', async () => {
    const BRIDGE = fileURLToPath(new URL('../../scripts/acp-bridge.py', import.meta.url));
    const port = 29000 + Math.floor(Math.random() * 900); // below 32768: no outgoing connection holds it (decision 469)
    // an agent that prints 30 events of 100 KB each at once (a command's long output), then stays
    const agent = 'import json,sys,time\nfor i in range(30): sys.stdout.write(json.dumps({"jsonrpc":"2.0","method":"session/update","params":{"n":i,"text":"x"*100000}})+"\\n")\nsys.stdout.flush(); time.sleep(30)';
    const p = spawn('python3', [BRIDGE, '--host', '127.0.0.1', '--port', String(port), '--secret', 'the-bridge-secret-123', '--', 'python3', '-c', agent], { stdio: 'ignore' });
    const h = { Authorization: 'Bearer the-bridge-secret-123' };
    try {
      let up = false;
      for (let i = 0; i < 40 && !up; i++) {
        up = await fetch(`http://127.0.0.1:${port}/health`, { headers: h }).then((r) => r.ok, () => false);
        if (!up) await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise((r) => setTimeout(r, 800));
      const seen = [];
      let next = 0;
      let polls = 0;
      while (seen.length < 30 && polls < 60) {
        const r = await fetch(`http://127.0.0.1:${port}/events?since=${next}`, { headers: h }).then((x) => x.json());
        expect(r.events.length).toBeLessThanOrEqual(11); // ~1 MB: at most one event past it
        seen.push(...r.events.map((m) => m.params.n));
        next = r.next;
        polls++;
      }
      expect(seen).toEqual([...Array(30).keys()]);
      expect(polls).toBeGreaterThanOrEqual(3);
    } finally {
      p.kill();
    }
  }, 20000);
});

describe('the real acp-bridge while a reply is written in small pieces', () => {
  const BRIDGE = fileURLToPath(new URL('../../scripts/acp-bridge.py', import.meta.url));
  // the agent runs `say`: t(n) a piece of text, th(n) one of thinking, other(m) anything else; it starts with the first message
  const AGENT = `import json,sys,time
def out(m): sys.stdout.write(json.dumps(dict(m,jsonrpc="2.0"))+"\\n"); sys.stdout.flush()
def up(k,**u): out({"method":"session/update","params":{"sessionId":"s","update":dict(u,sessionUpdate=k)}})
def t(n): up("agent_message_chunk",content={"type":"text","text":str(n)})
def th(n): up("agent_thought_chunk",content={"type":"text","text":str(n)})
sys.stdin.readline()
`;
  /** Reads until `last` says so. → [{ got: ['0', '1', 'tool_call' …], ms }], one for each read */
  async function reads(gather, say, last) {
    const env = { ...process.env };
    delete env.ACP_BRIDGE_GATHER;
    if (gather != null) env.ACP_BRIDGE_GATHER = gather;
    const p = spawn('python3', [BRIDGE, '--host', '127.0.0.1', '--port', '0', '--secret', 'the-bridge-secret-123', '--', 'python3', '-c', `${AGENT}${say}\nsys.stdin.read()`], { env, stdio: ['ignore', 'pipe', 'ignore'] });
    const h = { Authorization: 'Bearer the-bridge-secret-123' };
    try {
      const port = await new Promise((res, rej) => {
        let s = '';
        p.stdout.on('data', (d) => {
          s += d;
          const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(s);
          if (m) res(m[1]);
        });
        p.on('exit', () => rej(new Error('the bridge ended: ' + s)));
      });
      const url = `http://127.0.0.1:${port}`;
      await fetch(`${url}/send`, { method: 'POST', headers: h, body: '{}' });
      const all = [];
      for (let next = 0; !all.some((r) => r.got.includes(last)); ) {
        const t0 = Date.now();
        const r = await fetch(`${url}/events?since=${next}`, { headers: h }).then((x) => x.json());
        next = r.next;
        all.push({ ms: Date.now() - t0, got: r.events.map((m) => m.params?.update?.content?.text ?? m.params?.update?.sessionUpdate ?? m.method ?? 'answer') });
      }
      return all;
    } finally {
      p.kill();
    }
  }
  const seq = (n) => [...Array(n).keys()].map(String);

  it('one read brings many pieces, in order, none lost', async () => {
    const all = await reads(null, 'for i in range(100): t(i) if i%2 else th(i); time.sleep(0.01)\nout({"id":1,"result":{}})', 'answer');
    expect(all.flatMap((r) => r.got)).toEqual([...seq(100), 'answer']);
    expect(all.length).toBeLessThan(50); // one read each before: about 100
  }, 20000);

  it('only pieces wait: a reply starts at once, and a question or a tool call goes at once with what waited', async () => {
    // a wait of 20 s would be seen; nothing here may take it
    const all = await reads('20', 'up("tool_call")\ntime.sleep(0.5)\nfor i in range(4): t(i); time.sleep(0.5 if i==0 else 0.05)\nout({"id":7,"method":"session/request_permission","params":{}})\nt(4)\ntime.sleep(0.5)\nt(5)\nout({"id":1,"result":{}})', 'answer');
    expect(all.flatMap((r) => r.got)).toEqual(['tool_call', '0', '1', '2', '3', 'session/request_permission', '4', '5', 'answer']);
    expect(all.slice(0, 2).map((r) => r.got)).toEqual([['tool_call'], ['0']]);
    expect(all.length).toBeLessThanOrEqual(5); // the pieces 1 to 3 came with the question
    expect(Math.max(...all.map((r) => r.ms))).toBeLessThan(8000);
  }, 40000);

  it('a piece that comes later than the wait after the last answer is not held back', async () => {
    // a wait counted from the read's arrival, or from the piece, would add 3 s to the pause of 4
    const all = await reads('3', 't(0)\ntime.sleep(4)\nt(1)', '1');
    expect(all.map((r) => r.got)).toEqual([['0'], ['1']]);
    expect(all[1].ms).toBeLessThan(5500);
  }, 20000);

  it('a full read does not wait for more, and a piece nothing follows still comes', async () => {
    // well over 50 pieces are left wherever in the burst the first read falls
    const full = await reads('20', 't(0)\ntime.sleep(0.5)\nfor i in range(1,300): t(i)', '49');
    expect(Math.max(...full.map((r) => r.ms))).toBeLessThan(8000);
    const lone = await reads(null, 't(0)\ntime.sleep(0.5)\nt(1)', '1');
    expect(lone.map((r) => r.got)).toEqual([['0'], ['1']]);
  }, 40000);

  it('ACP_BRIDGE_GATHER=0 (or a word) is the way before: every piece at once', async () => {
    for (const off of ['0', '0.0000', 'off']) {
      const all = await reads(off, 't(0)\ntime.sleep(0.6)\nt(1)\ntime.sleep(1)\nt(2)', '2');
      expect(all.map((r) => r.got)).toEqual([['0'], ['1'], ['2']]);
    }
  }, 40000);
});

describe('usage_update', () => {
  it('reads the agent\'s own context, and ignores a report without numbers', () => {
    expect(readUpdate({ sessionUpdate: 'usage_update', used: 31500, size: 1000000 })).toEqual({ ctx: { used: 31500, size: 1000000 } });
    expect(readUpdate({ sessionUpdate: 'usage_update', used: 0, size: 200000 })).toEqual({ ctx: { used: 0, size: 200000 } });
    expect(readUpdate({ sessionUpdate: 'usage_update' })).toEqual({});
  });
});

describe('a tool card without text content', () => {
  it('says why from rawOutput: an MCP result, an error, a string', async () => {
    const { toolOutput } = await import('../../src/acp.js');
    expect(toolOutput({ status: 'failed', rawOutput: { content: [{ type: 'text', text: 'preview_page failed (the page): ReferenceError: x is not defined' }], isError: true } })).toBe('preview_page failed (the page): ReferenceError: x is not defined');
    expect(toolOutput({ status: 'failed', rawOutput: { error: { message: 'MCP error -32001: Chronicle did not answer' } } })).toBe('MCP error -32001: Chronicle did not answer');
    expect(toolOutput({ status: 'failed', rawOutput: 'The operation timed out.' })).toBe('The operation timed out.');
    expect(toolOutput({ content: [{ type: 'content', content: { type: 'text', text: 'ok' } }], rawOutput: 'ignored' })).toBe('ok');
  });
});

describe('a question nobody answers, a closed session', () => {
  it('an unanswered permission request does not hold up the next update', async () => {
    const events = [
      { jsonrpc: '2.0', id: 5, method: 'session/request_permission', params: { sessionId: 's1', options: [{ optionId: 'ok', name: 'Allow' }] } },
      { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'after' } } } },
    ];
    const http = async (url, { method }) => {
      if (method === 'POST') return { status: 202, body: '{}' };
      const since = Number(/since=(\d+)/.exec(url)[1]);
      if (events.length <= since) await new Promise((r) => setTimeout(r, 20));
      return { status: 200, body: JSON.stringify({ next: events.length, events: events.slice(since) }) };
    };
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http, retryMs: 10 });
    const seen = [];
    c.onUpdate = (u) => seen.push(readUpdate(u).text);
    c.onPermission = () => new Promise(() => {}); // the user never answers
    c.loop().catch(() => {});
    await new Promise((res) => setTimeout(res, 100));
    c.close();
    expect(seen).toEqual(['after']);
  });
  it('a reset from the bridge ends the client with a said reason, not a silent gap', async () => {
    let initId = null;
    let polls = 0;
    const http = async (url, { method, body }) => {
      if (url.endsWith('/health')) return { status: 404, body: '' }; // an older bridge: no starting point given
      if (method === 'POST') return (initId = JSON.parse(body).id), { status: 202, body: '{}' };
      while (initId == null) await new Promise((r) => setTimeout(r, 5));
      polls++;
      if (polls === 1) return { status: 200, body: JSON.stringify({ next: 1, events: [{ jsonrpc: '2.0', id: initId, result: { protocolVersion: 1 } }] }) };
      return { status: 200, body: JSON.stringify({ reset: true, next: 500 }) };
    };
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http, retryMs: 10 });
    let err = null;
    c.onClose = (e) => (err = e);
    await c.start(); // initialize is answered normally
    await new Promise((res) => setTimeout(res, 100));
    expect(c.closed).toBe(true);
    expect(err.message).toMatch(/moved past/);
  });
  it('closing a session takes it out of the live ones, so a reopen is not skipped', async () => {
    const http = async (url, { method }) => (method === 'POST' ? { status: 202, body: '{}' } : { status: 200, body: '{"next":0,"events":[]}' });
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http });
    c.info = { agentCapabilities: { sessionCapabilities: { close: {} } } };
    c.sessions = new Set(['s1', 's2']);
    c.request = async () => ({}); // the agent's answer to session/close
    await c.closeSession('s1');
    expect([...c.sessions]).toEqual(['s2']);
  });
});

describe('the connection to the bridge (decision 254)', () => {
  it('a new client starts where the bridge is now: no old events, no "reset" because older ones were dropped', async () => {
    const asked = [];
    let initId = null;
    const http = async (url, { method, body }) => {
      if (url.endsWith('/health')) return { status: 200, body: JSON.stringify({ running: true, run: 'r1', next: 2500 }) };
      if (method === 'POST') return (initId = JSON.parse(body).id), { status: 202, body: '{}' };
      asked.push(url);
      while (initId == null) await new Promise((r) => setTimeout(r, 5));
      if (asked.length === 1) return { status: 200, body: JSON.stringify({ next: 2501, run: 'r1', events: [{ jsonrpc: '2.0', id: initId, result: { protocolVersion: 1 } }] }) };
      await new Promise((r) => setTimeout(r, 50));
      return { status: 200, body: JSON.stringify({ next: 2501, run: 'r1', events: [] }) };
    };
    const c = new AcpClient({ url: 'http://127.0.0.1:1/', secret: 's', http, retryMs: 10 });
    await c.start();
    expect(asked[0]).toContain('since=2500');
    expect(c.closed).toBe(false);
    c.close?.();
    c.closed = true;
  });
  it('another run of the bridge (it was restarted on the same address) ends the client with that said', async () => {
    let initId = null;
    let polls = 0;
    const http = async (url, { method, body }) => {
      if (url.endsWith('/health')) return { status: 200, body: JSON.stringify({ running: true, run: 'r1', next: 0 }) };
      if (method === 'POST') return (initId = JSON.parse(body).id), { status: 202, body: '{}' };
      while (initId == null) await new Promise((r) => setTimeout(r, 5));
      polls++;
      if (polls === 1) return { status: 200, body: JSON.stringify({ next: 1, run: 'r1', events: [{ jsonrpc: '2.0', id: initId, result: {} }] }) };
      return { status: 200, body: JSON.stringify({ next: 0, run: 'r2', events: [] }) };
    };
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http, retryMs: 10 });
    let err = null;
    c.onClose = (e) => (err = e);
    await c.start();
    await new Promise((res) => setTimeout(res, 100));
    expect(c.closed).toBe(true);
    expect(err.message).toMatch(/bridge was restarted/);
  });
  it('a page that is not the bridge (HTML with 200) is waited on like a bridge that does not answer, not polled back to back', async () => {
    let polls = 0;
    const http = async (url) => {
      if (url.endsWith('/health')) return { status: 200, body: '<html>login</html>' };
      polls++;
      return { status: 200, body: '<html>login</html>' };
    };
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http, retryMs: 100 });
    c.start().catch(() => {});
    await new Promise((res) => setTimeout(res, 350));
    c.closed = true;
    expect(polls).toBeLessThanOrEqual(5); // one per retry wait, not hundreds
  });
  it('a prompt counts as sent once the bridge took it, long before its answer', async () => {
    let sentAt = null;
    const http = async (url, { method }) => (method === 'POST' ? { status: 202, body: '{}' } : new Promise(() => {}));
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http });
    c.prompt('s1', 'hello', { onSent: () => (sentAt = Date.now()) });
    await new Promise((res) => setTimeout(res, 20));
    expect(sentAt).not.toBeNull();
    c.closed = true;
  });
  it('an answer to a permission question is retried when the bridge does not take it at first', async () => {
    const posts = [];
    let fail = 2;
    const http = async (url, { method, body }) => {
      if (method === 'POST') {
        posts.push(JSON.parse(body));
        if (fail-- > 0) throw new Error('timed out');
        return { status: 202, body: '{}' };
      }
      return new Promise(() => {});
    };
    const c = new AcpClient({ url: 'http://pc:8765/', secret: 's', http });
    c.onPermission = async () => 'allow';
    await c.dispatch({ jsonrpc: '2.0', id: 77, method: 'session/request_permission', params: { sessionId: 's1', options: [{ optionId: 'allow' }] } });
    await new Promise((res) => setTimeout(res, 5000));
    expect(posts.filter((p) => p.id === 77)).toHaveLength(3);
    expect(posts.at(-1).result.outcome).toEqual({ outcome: 'selected', optionId: 'allow' });
    c.closed = true;
  }, 10000);
});

describe('the real acp-bridge after it dropped events everyone had read (decision 254)', () => {
  it('a new client starts at the bridge\'s end and is not reset; an old cursor is; every answer names the run', async () => {
    const BRIDGE = fileURLToPath(new URL('../../scripts/acp-bridge.py', import.meta.url));
    const port = 29000 + Math.floor(Math.random() * 900); // below 32768: no outgoing connection holds it (decision 469)
    // 2,500 small events at once (a long reply streams that many), then the agent stays
    const agent = 'import json,sys,time\nfor i in range(2500): sys.stdout.write(json.dumps({"jsonrpc":"2.0","method":"session/update","params":{"n":i}})+"\\n")\nsys.stdout.flush(); time.sleep(30)';
    const p = spawn('python3', [BRIDGE, '--host', '127.0.0.1', '--port', String(port), '--secret', 'the-bridge-secret-123', '--', 'python3', '-c', agent], { stdio: 'ignore' });
    const h = { Authorization: 'Bearer the-bridge-secret-123' };
    const get = (path) => fetch(`http://127.0.0.1:${port}${path}`, { headers: h }).then((x) => x.json());
    try {
      let up = false;
      for (let i = 0; i < 40 && !up; i++) {
        up = await fetch(`http://127.0.0.1:${port}/health`, { headers: h }).then((r) => r.ok, () => false);
        if (!up) await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise((r) => setTimeout(r, 800));
      // one reader reads everything, then once more from the end: the bridge drops what was read
      let next = 0;
      for (let i = 0; i < 10 && next < 2500; i++) next = (await get(`/events?since=${next}`)).next;
      expect(next).toBe(2500);
      await get('/events?since=1500'); // a read from the middle: the bridge drops what is before it (more than 2,000 kept)
      const health = await get('/health');
      expect(health.next).toBe(2500);
      expect(health.run).toMatch(/^[0-9a-f]{12}$/);
      const old = await get('/events?since=0');
      expect(old.reset).toBe(true); // a reader that really fell behind is told so
      // the app's next connection: started from /health's next, it is a normal reader
      const http = async (url, o) => {
        const r = await fetch(url, { method: o.method, headers: o.headers, body: o.body, signal: AbortSignal.timeout(o.timeoutMs || 30000) });
        return { status: r.status, body: await r.text() };
      };
      const c = new AcpClient({ url: `http://127.0.0.1:${port}/`, secret: 'the-bridge-secret-123', http, retryMs: 50 });
      c.start().catch(() => {}); // the fake agent never answers initialize: only the reading matters here
      await new Promise((r) => setTimeout(r, 600));
      expect(c.next).toBe(2500);
      expect(c.run).toBe(health.run);
      expect(c.closed).toBe(false);
      c.closed = true;
    } finally {
      p.kill();
    }
  }, 30000);
});

// decision 534: claude-agent-acp 0.118 announces the end of each turn too ("after:<entry>") – never "before the message"
describe('cursors', () => {
  it('a cursor before the prompt and the one at the end of the turn are told apart', async () => {
    const { readUpdate } = await import('../../src/acp.js');
    expect(readUpdate({ sessionUpdate: 'cursor_update', cursorId: 'before:9f1c', capabilities: { fork: {} } })).toEqual({ cursor: 'before:9f1c' });
    expect(readUpdate({ sessionUpdate: 'cursor_update', cursorId: 'after:7a2e', capabilities: { fork: {} } })).toEqual({ endCursor: 'after:7a2e' });
    expect(readUpdate({ sessionUpdate: 'cursor_update', cursorId: 'after:7a2e', capabilities: null })).toEqual({}); // one a fork cannot take
  });
});
