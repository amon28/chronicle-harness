import { describe, it, expect, vi, afterEach } from 'vitest';
import { runSubagent, helperToolDefs, helperMayUse, runsInParallel, helperMode } from '../../src/subagent.js';
import { runDelegate, delegateDefs } from '../../src/delegate.js';
import { toolDefs } from '../../src/tools.js';

// a scripted model: each request takes the next reply
const scripted = (replies) => {
  const seen = [];
  return {
    seen,
    chat: async (req) => {
      seen.push({ messages: req.messages.map((m) => ({ ...m })), tools: req.tools });
      return replies.shift() || { content: 'done' };
    },
  };
};
const call = (name, args, id = name + Math.random()) => ({ id, name, arguments: JSON.stringify(args) });

describe('helper agents with tools', () => {
  it('a read helper only gets tools that look, never delegate or ask_user', () => {
    const defs = toolDefs({ web: true, python: true, files: true, delegate: true, shell: false });
    const names = helperToolDefs(defs, 'read').map((d) => d.function.name);
    expect(names).toContain('read_file');
    expect(names).toContain('web_search');
    expect(names).not.toContain('write_file');
    expect(names).not.toContain('run_python');
    expect(names).not.toContain('delegate');
    const full = helperToolDefs(defs, 'full').map((d) => d.function.name);
    expect(full).toContain('run_python');
    expect(full).toContain('write_file');
    expect(full).not.toContain('delegate');
    expect(full).not.toContain('ask_user');
    expect(full).not.toContain('save_tool');
    expect(helperToolDefs(defs, 'none')).toEqual([]);
    expect(helperMayUse('phone_write', 'full')).toBe(false);
    expect(helperMayUse('shell', 'full')).toBe(true);
    expect(helperMayUse('shell', 'read')).toBe(false);
  });

  it('what the checks say about a turn\'s edits is read by the helper itself (decision 611)', async () => {
    const m = scripted([{ content: '', toolCalls: [call('write_file', { path: 'a.ts' }), call('write_file', { path: 'b.ts' })] }, { content: '', toolCalls: [call('read_file', { path: 'a.ts' })] }]);
    const turns = [];
    await runSubagent({
      task: 't',
      tools: [],
      mode: 'full',
      chat: m.chat,
      runTool: async (c) => ({ ok: true, result: `did ${c.name}`, display: { files: [JSON.parse(c.arguments).path] } }),
      afterRound: async (done) => {
        turns.push(done.map((d) => `${d.call.name} ${d.res.display.files}`));
        return turns.length === 1 ? 'a.ts:3 wrong type' : '';
      },
    });
    expect(turns).toEqual([['write_file a.ts', 'write_file b.ts'], ['read_file a.ts']]);
    const got = m.seen[1].messages.filter((x) => x.role === 'tool').map((x) => x.content);
    expect(got).toEqual(['did write_file', 'did write_file\n\na.ts:3 wrong type']);
    expect(m.seen[2].messages.at(-1).content).toBe('did read_file');
  });

  it('only helpers that may write go one at a time', () => {
    expect(runsInParallel('none')).toBe(true);
    expect(runsInParallel('read')).toBe(true);
    expect(runsInParallel('full')).toBe(false);
    expect(helperMode('bogus')).toBe('none');
  });

  it('runs its own tool loop and hands back only the final answer', async () => {
    const m = scripted([{ content: '', toolCalls: [call('read_file', { path: 'a.txt' }, 'c1')] }, { content: 'a.txt says hi' }]);
    const ran = [];
    const r = await runSubagent({
      task: 'What does a.txt say?',
      mode: 'read',
      tools: [{ type: 'function', function: { name: 'read_file' } }],
      chat: m.chat,
      runTool: async (c) => (ran.push(c.name), { ok: true, result: 'hi' }),
    });
    expect(r.text).toBe('a.txt says hi');
    expect(ran).toEqual(['read_file']);
    expect(r.steps).toEqual([{ name: 'read_file', label: 'a.txt', status: 'done' }]);
    // the second request carried the tool call and its result
    const msgs = m.seen[1].messages;
    expect(msgs.find((x) => x.role === 'assistant').tool_calls[0].function.name).toBe('read_file');
    expect(msgs.find((x) => x.role === 'tool')).toMatchObject({ tool_call_id: 'c1', content: 'hi' });
  });

  it('refuses a tool its mode does not allow, without running it', async () => {
    const m = scripted([{ toolCalls: [call('write_file', { path: 'x', content: 'y' })] }, { content: 'could not write' }]);
    let ran = false;
    const r = await runSubagent({ task: 't', mode: 'read', tools: [], chat: m.chat, runTool: async () => ((ran = true), { ok: true, result: '' }) });
    expect(ran).toBe(false);
    expect(r.steps[0].status).toBe('error');
    expect(m.seen[1].messages.at(-1).content).toContain('not available to a helper');
  });

  it('stops at its step limit and asks for a final answer', async () => {
    const loop = { toolCalls: [call('list_files', {})] };
    const m = scripted([loop, loop, { content: 'partial answer' }]);
    const r = await runSubagent({ task: 't', mode: 'read', tools: [{ type: 'function', function: { name: 'list_files' } }], maxSteps: 2, chat: m.chat, runTool: async () => ({ ok: true, result: '[]' }) });
    expect(r.steps.length).toBe(2);
    expect(r.stoppedAtLimit).toBe(true);
    expect(r.text).toBe('partial answer');
    expect(m.seen.at(-1).messages.at(-1).content).toContain('final answer');
  });

  it('a tool that throws becomes an error result, not a crash', async () => {
    const m = scripted([{ toolCalls: [call('fetch_url', { url: 'https://x' })] }, { content: 'the page failed' }]);
    const r = await runSubagent({ task: 't', mode: 'read', tools: [], chat: m.chat, runTool: async () => { throw new Error('boom'); } });
    expect(r.text).toBe('the page failed');
    expect(m.seen[1].messages.at(-1).content).toContain('boom');
  });

  it('stops when cancelled', async () => {
    const ac = new AbortController();
    const m = scripted([{ toolCalls: [call('list_files', {})] }]);
    const p = runSubagent({ task: 't', mode: 'read', tools: [], chat: m.chat, runTool: async () => (ac.abort(), { ok: true, result: '' }), signal: ac.signal });
    await expect(p).rejects.toThrow('Cancelled');
  });

  it('mode none sends no tools at all', async () => {
    const m = scripted([{ content: 'sum' }]);
    await runSubagent({ task: 't', mode: 'none', tools: [{ type: 'function', function: { name: 'read_file' } }], chat: m.chat });
    expect(m.seen[0].tools).toBeUndefined();
  });
});

describe('delegate tool with a helper mode', () => {
  it('a project agent on a model without tools: leave the agent out, for its own file asks for them', async () => {
    const delegate = async () => { throw Object.assign(new Error('Call again with tools "none".'), { noTools: 'Gemma cannot use tools yet.' }); };
    const r = await runDelegate({ task: 'x', agent: 'fixer', tools: 'none' }, { agents: [{ name: 'fixer', tools: 'full', prompt: 'p' }], delegate });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/^Gemma cannot use tools yet\..*fixer.*leave "agent" out/);
    await expect(runDelegate({ task: 'x', tools: 'read' }, { delegate })).rejects.toThrow('Call again with tools "none"');
  });
  it('offers tools and max_steps', () => {
    const p = delegateDefs()[0].function.parameters.properties;
    expect(p.tools.enum).toEqual(['none', 'read', 'full']);
    expect(p.max_steps.type).toBe('integer');
  });
  it('passes the mode on and reports the steps the helper took', async () => {
    let got;
    const r = await runDelegate(
      { task: 'Research it', tools: 'read', max_steps: 50 },
      { workspace: { files: {} }, delegate: async (p, s, o) => ((got = o), { text: 'found it', model: 'Flash', steps: [{ name: 'web_search', label: 'q', status: 'done' }, { name: 'fetch_url', label: 'u', status: 'error' }] }) },
    );
    expect(got.mode).toBe('read');
    expect(got.maxSteps).toBe(20);
    expect(r.result).toContain('found it');
    expect(r.result).toContain('2 tool steps: web_search, fetch_url (failed)');
    expect(r.display.steps.length).toBe(2);
    expect(r.display.mode).toBe('read');
  });
  it('says when the helper ran out of steps', async () => {
    const r = await runDelegate({ task: 'x', tools: 'full' }, { delegate: async () => ({ text: 'half', model: 'M', steps: [], stoppedAtLimit: true }) });
    expect(r.result).toContain('limit of 8 steps');
  });
  it('the calls of one turn run one after another: the later ones wait, and a cancel drops them unstarted (decision 189)', async () => {
    const ac = new AbortController();
    const ran = [];
    const snaps = [];
    const chat = async () => ({ content: '', toolCalls: [
      { id: 'a', name: 'shell', arguments: JSON.stringify({ command: "sleep 60; printf 'first\\n' > c_first.txt" }) },
      { id: 'b', name: 'shell', arguments: JSON.stringify({ command: "printf 'second\\n' > c_second.txt" }) },
    ] });
    const runTool = async (c) => {
      ran.push(c.id);
      ac.abort(); // cancelled while the first one runs
      return { ok: false, result: 'KILLED mid-way' };
    };
    const err = await runSubagent({ task: 't', tools: [{ type: 'function', function: { name: 'shell' } }], mode: 'full', chat, runTool, signal: ac.signal, onStep: (st) => snaps.push(st.map((x) => x.status).join(',')) }).catch((e) => e);
    expect(err.message).toBe('Cancelled');
    expect(ran).toEqual(['a']); // the second never started
    expect(snaps[0]).toBe('waiting,waiting'); // both planned, listed as waiting
    expect(snaps).toContain('running,waiting');
    expect(snaps.at(-1)).toBe('error,not run');
  });
});

describe('the speed switch helper-loop', () => {
  afterEach(() => vi.unstubAllGlobals());
  const off = () => vi.stubGlobal('localStorage', { getItem: (k) => (k === 'speed:helper-loop' ? '0' : null) });
  const defs = ['list_files', 'fetch_url'].map((name) => ({ type: 'function', function: { name } }));
  const look = () => ({ toolCalls: [call('list_files', {})] });
  const ended = (replies, o = {}) => {
    const m = scripted(replies);
    return runSubagent({ task: 't', mode: 'read', tools: defs, maxSteps: 1, chat: m.chat, runTool: async () => ({ ok: true, result: '[]' }), ...o }).then((r) => ({ r, seen: m.seen }));
  };

  it('the last request starts as the ones before it: same tools, same messages', async () => {
    const { r, seen } = await ended([look(), { content: 'half' }]);
    expect(seen.length).toBe(2);
    expect(seen[1].tools).toBe(seen[0].tools);
    expect(seen[1].messages.slice(0, 2)).toEqual(seen[0].messages);
    expect(r).toMatchObject({ text: 'half', stoppedAtLimit: true });
  });
  it('a last answer that calls a tool, or has no words, does not count: asked once more without tools', async () => {
    for (const last of [{ content: 'Let me check one more file.', toolCalls: [call('list_files', {})] }, { content: ' ', toolCalls: [call('list_files', {})] }, { content: '' }]) {
      const { r, seen } = await ended([look(), last, { content: 'FINDINGS: a, b, c' }]);
      expect(seen.map((x) => !!x.tools)).toEqual([true, true, false]);
      expect(seen[2].messages).toEqual(seen[1].messages);
      expect(r).toMatchObject({ text: 'FINDINGS: a, b, c', stoppedAtLimit: true });
      expect(r.steps.length).toBe(1); // the tool it called all the same was not run
    }
  });
  it('a last request that fails: again without tools when it was refused, not when the provider is down', async () => {
    const failing = async (message) => {
      const tried = [];
      const chat = async (q) => {
        tried.push(!!q.tools);
        if (tried.length === 1) return look();
        if (q.tools) throw new Error(message);
        return { content: 'without' };
      };
      return { tried, text: await ended([], { chat }).then((x) => x.r.text, (e) => e.message) };
    };
    for (const m of ['HTTP 400 – too long', 'HTTP 404 – no endpoint supports tool use']) expect(await failing(m)).toEqual({ tried: [true, true, false], text: 'without' });
    for (const m of ['HTTP 503 – down', 'HTTP 401 – key', 'HTTP 429 – slow down', 'Network error']) expect(await failing(m)).toEqual({ tried: [true, true], text: m });
  });
  it('at the spending limit it is asked once, without tools', async () => {
    const { r, seen } = await ended([look(), { content: 'so far' }], { maxSteps: 8, overLimit: () => '$1' });
    expect(seen.map((x) => !!x.tools)).toEqual([true, false]);
    expect(r).toMatchObject({ text: 'so far', stoppedAtLimit: true });
  });
  it('cancelled during the last request: not asked again', async () => {
    const ac = new AbortController();
    let n = 0;
    const chat = async () => {
      if (++n === 1) return look();
      ac.abort();
      throw new Error('Cancelled');
    };
    await expect(ended([], { chat, signal: ac.signal })).rejects.toThrow('Cancelled');
    expect(n).toBe(2);
  });
  it('switched off: the last request goes without tools', async () => {
    off();
    const { r, seen } = await ended([look(), { content: 'half' }]);
    expect(seen.map((x) => !!x.tools)).toEqual([true, false]);
    expect(r.text).toBe('half');
  });

  // tools that take a while: which ran at the same time, and what the helper read
  const slow = async (calls, o = {}) => {
    const m = scripted([{ content: '', toolCalls: calls }]);
    let now = 0;
    let most = 0;
    const log = [];
    const snaps = [];
    const rounds = [];
    const p = runSubagent({
      task: 't',
      mode: 'read',
      tools: defs,
      chat: m.chat,
      afterRound: async (d) => void rounds.push(d.map((x) => `${x.call.id}:${x.res.result}`)), // as the delegate tool gives it
      onStep: (st) => snaps.push(st.map((x) => x.status).join(',')),
      runTool: async (c) => {
        most = Math.max(most, ++now);
        log.push(`+${c.id}`);
        await new Promise((r) => setTimeout(r, JSON.parse(c.arguments).ms ?? 5));
        o.during?.(c);
        now--;
        log.push(`-${c.id}`);
        if (JSON.parse(c.arguments).fails) throw new Error('boom');
        return { ok: true, result: `got ${c.id}` };
      },
      ...o,
    });
    const err = await p.then(() => null, (e) => e);
    return { err, most, log, snaps, rounds, read: m.seen[1]?.messages.filter((x) => x.role === 'tool').map((x) => `${x.tool_call_id}:${x.content}`) };
  };
  const pages = (n) => Array.from({ length: n }, (_, i) => call('fetch_url', { ms: 30 - i * 4 }, `p${i}`));

  it('page reads of one step run together, four at most, and are read in the order they were called', async () => {
    const x = await slow(pages(6));
    expect(x.most).toBe(4);
    expect(x.snaps[0]).toBe('waiting,waiting,waiting,waiting,waiting,waiting');
    expect(x.snaps).toContain('running,running,running,running,waiting,waiting');
    expect(x.snaps.at(-1)).toBe('done,done,done,done,done,done');
    expect(x.log.indexOf('-p3')).toBeLessThan(x.log.indexOf('-p0')); // ready first, still told in order:
    expect(x.read).toEqual([0, 1, 2, 3, 4, 5].map((i) => `p${i}:got p${i}`));
    expect(x.rounds).toEqual([x.read]);
  });
  it('one that fails does not stop the others', async () => {
    const x = await slow([call('fetch_url', { fails: true }, 'a'), call('read_file', {}, 'b')]);
    expect(x.read).toEqual(['a:Error: boom', 'b:got b']);
    expect(x.snaps.at(-1)).toBe('error,done');
  });
  it('doctor and the rest go alone, in their place', async () => {
    const x = await slow([call('read_file', {}, 'a'), call('grep_files', {}, 'b'), call('doctor', {}, 'c'), call('web_search', {}, 'd'), call('screenshot_page', {}, 'e'), call('use_skill', {}, 'f')]);
    expect(x.log).toEqual(['+a', '+b', '-a', '-b', '+c', '-c', '+d', '-d', '+e', '-e', '+f', '-f']);
  });
  it('a cancel lets the running ones end and starts no other', async () => {
    const ac = new AbortController();
    const x = await slow(pages(6), { signal: ac.signal, during: () => ac.abort() });
    expect(x.err?.message).toBe('Cancelled');
    expect(x.log.filter((l) => l[0] === '+')).toEqual(['+p0', '+p1', '+p2', '+p3']);
    expect(x.snaps.at(-1)).toBe('done,done,done,done,not run,not run');
  });
  it('one after another: helpers with full tools, the side chat, a job without afterRound, and switched off', async () => {
    expect((await slow(pages(3), { mode: 'full' })).most).toBe(1);
    expect((await slow(pages(3), { start: [{ role: 'user', content: 'q' }] })).most).toBe(1);
    expect((await slow(pages(3), { afterRound: undefined })).most).toBe(1);
    off();
    const x = await slow(pages(3));
    expect(x.most).toBe(1);
    expect(x.read).toEqual(['p0:got p0', 'p1:got p1', 'p2:got p2']);
  });
});
