import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpClient, mergeTool, readUpdate } from '../../src/acp.js';
import { codexBridge, codexConfig, setCodexOwn, CODEX_SIGN_IN, codexErrorText, codexInstallScript, codexPick, codexQuestion, codexStatusCmd, innerCommand, parseCodexQuota, parseCodexStatus, mcpStartupReport } from '../../src/codex.js';
import { agentResumeTime } from '../../src/autoresume.js';
import { usageLine } from '../../src/ccmodels.js';
import { agentModelValue, agentOfModel, PHONE_AGENTS, phoneAgent } from '../../src/phoneagents.js';
import { agyPictures } from '../../src/antigravity.js';
import { isAgentPrivate } from '../../src/claudesecrets.js';
import { SECRET_PATH } from '../../src/permissions.js';
import { shellDanger } from '../../src/shellguard.js';

const OPTS = [{ optionId: 'y', kind: 'allow_once', name: 'Yes' }, { optionId: 'a', kind: 'allow_always', name: 'Always' }, { optionId: 'n', kind: 'reject_once', name: 'No' }];
const q = (toolCall, options = OPTS) => ({ sessionId: 's', toolCall, options });

describe('Codex in Linux (decision 601)', () => {
  it('knows an agent by its id and by one of its model values', () => {
    expect(phoneAgent('acp_codex_phone')?.name).toBe('Codex');
    expect(agentOfModel('codex:gpt-neo')?.key).toBe('codex');
    expect(agentOfModel('agy:x')?.key).toBe('agy');
    expect(agentOfModel('codexish')).toBe(null);
    expect([agentModelValue('codex:gpt-neo'), agentModelValue('codex:default'), agentModelValue('glm')]).toEqual(['gpt-neo', '', '']);
    expect(new Set(PHONE_AGENTS.map((a) => a.jobsFolder)).size).toBe(PHONE_AGENTS.length);
  });

  it('the install script and the status command are shell the phone can read', () => {
    execFileSync('sh', ['-n'], { input: codexInstallScript() });
    const d = mkdtempSync(join(tmpdir(), 'codex-'));
    const put = (name, body) => (writeFileSync(join(d, name), '#!/bin/sh\n' + body), chmodSync(join(d, name), 0o755));
    put('codex-acp', 'exit 0\n');
    put('codex', 'case "$*" in --version) echo "codex-cli 0.179.0";; "login status") echo "Logged in as alex@example.com"; exit 0;; esac\n');
    const run = () => execFileSync('sh', ['-c', codexStatusCmd({ dir: d })], { env: { PATH: `${d}:/usr/bin:/bin` } }).toString();
    expect(run()).not.toContain('alex@'); // of the sign-in only yes or no
    expect(parseCodexStatus(run())).toEqual({ installed: true, version: '0.179.0', auth: 'yes', installing: false, answered: true });
    put('codex', 'case "$*" in --version) echo "codex-cli 0.179.0";; *) echo "Not logged in"; exit 1;; esac\n');
    expect(parseCodexStatus(run()).auth).toBe('no');
    expect(parseCodexStatus('@@END').installed).toBe(false);
  });

  it('a chat stopped by a limit waits for the monthly one too, when both are full (decision 632)', () => {
    const w = [{ key: '5h', pct: 100, resetsAt: 2e12 }, { key: 'month', pct: 100, resetsAt: 3e12 }];
    expect(agentResumeTime(new Error('limit reached'), w, 1e12)).toBe(3e12 + 30_000);
  });
  it('reads its usage, and nothing from pools that name no share', () => {
    const now = 1e12;
    const u = parseCodexQuota({ pools: [{ poolId: 'codex', meters: [{ usedPercent: 41, window: 'PT5H', resetsAt: '2099-01-01T00:00:00Z' }, { usedPercent: 12.54, window: 'P7D' }] }, { poolId: 'credits', meters: [{ remaining: 5 }] }] }, now);
    expect(u.windows.map((w) => [w.key, w.label, w.pct, !!w.resetsAt])).toEqual([['5h', '5-hour', 41, true], ['week', 'Weekly', 12.5, false]]);
    expect(u.at).toBe(now);
    // a plan with one limit over 30 days (decision 632): by its length, or by its name when it gives none
    for (const m of [{ window: 'P30D', label: '30d limit' }, { label: '30d limit' }, { window: 'P1M' }, { window: 'PT720H' }]) {
      const w = parseCodexQuota({ pools: [{ meters: [{ usedPercent: 1, ...m }] }] }, now).windows;
      expect([w[0].key, w[0].label, usageLine(w)]).toEqual(['month', 'Monthly', 'mo 1%']);
    }
    // any other length is named as well, also from figures kept before
    expect(usageLine([{ key: 'other', label: '3d limit', pct: 4 }])).toBe('3d 4%');
    expect(usageLine([{ key: 'other', label: 'Extra', pct: 4 }])).toBe('limit 4%');
    expect(usageLine([{ key: 'month', pct: 2 }, { key: 'week', pct: 9, label: 'A · weekly' }, { key: 'week', pct: 40.4, label: 'B · weekly' }, { key: '5h', pct: 0 }])).toBe('5h 0% · wk 40% · mo 2%');
    expect(parseCodexQuota({ pools: [] })).toBe(null);
    expect(parseCodexQuota(null)).toBe(null);
  });

  it('answers itself only what needs no question', () => {
    const own = { kind: 'other', rawInput: { server: 'chronicle', tool: 'set_reminder', arguments: {} }, _meta: { is_mcp_tool_call: true } };
    expect(codexPick(q(own))).toBe('y');
    expect(codexPick(q(own), { askFirst: true })).toBe('y'); // the app asks for that one itself
    expect(codexPick(q({ ...own, rawInput: { server: 'other', tool: 'x' } }))).toBe(null);
    expect(codexPick(q({ ...own, _meta: {} }))).toBe(null); // not said to be an MCP call
    const edit = (...paths) => q({ kind: 'edit', title: 'Editing files', locations: paths.map((path) => ({ path })) });
    const at = { folder: '/chats/c1' };
    expect(codexPick(edit('/chats/c1/a.md', '/chats/c1/src/b.js'), at)).toBe('y');
    expect(codexPick(edit('/chats/c1/a.md', '/root/.bashrc'), at)).toBe(null);
    expect(codexPick(edit('/chats/c1/../c2/a.md'), at)).toBe(null);
    expect(codexPick(edit('/chats/c12/a.md'), at)).toBe(null);
    expect(codexPick(edit('/chats/c1/.git/hooks/pre-commit'), at)).toBe(null);
    expect(codexPick(edit(), at)).toBe(null);
    expect(codexPick(edit('/chats/c1/a.md'), { ...at, askFirst: true })).toBe(null);
    expect(codexPick(edit('/chats/c1/a.md'))).toBe(null);
    const cmd = (command) => q({ kind: 'execute', title: command, rawInput: { command } });
    expect(codexPick(cmd("/bin/bash -lc 'cat note.md'"), at)).toBe('y');
    expect(codexPick(cmd('/bin/bash -lc "rg foo src | head -5"'), at)).toBe('y');
    expect(codexPick(cmd("/bin/bash -lc 'cat note.md'"), { ...at, askFirst: true })).toBe(null);
    for (const c of ["/bin/bash -lc 'rm -r src'", "/bin/bash -lc 'cat ~/.codex/auth.json'", "/bin/bash -lc 'cat a > b'", 'cat a; rm b', "/bin/bash -lc 'cat a' && rm b", '/bin/bash -lc "cat $(rm b)"', "bash -c 'cat ~/.ssh/id_ed25519'"]) expect(codexPick(cmd(c), at), c).toBe(null);
    // more than one plain yes, or no way to say no: a question to the user
    expect(codexPick(q(own, [OPTS[0], OPTS[0], OPTS[2]]))).toBe(null);
    expect(codexPick(q(own, [OPTS[0]]))).toBe(null);
    expect(innerCommand("/bin/bash -lc 'ls -la'")).toBe('ls -la');
    expect(innerCommand('ls -la')).toBe('');
  });

  it('says what it asks about', () => {
    expect(codexQuestion({ kind: 'edit', title: 'Editing files', locations: [{ path: '/chats/c1/a.md' }, { path: '/root/b' }] }, '/chats/c1')).toBe('edit a.md, /root/b');
    expect(codexQuestion({ rawInput: { server: 'gh', tool: 'merge', arguments: { n: 3 } }, _meta: { is_mcp_tool_call: true } })).toBe('use gh: merge {"n":3}');
    expect(codexQuestion({ title: 'npm test' })).toBe('npm test');
    expect(codexQuestion({})).toBe('do something');
  });

  it('a question that names only a call gets what the call was announced as', () => {
    const c = new AcpClient({ url: 'http://127.0.0.1:1', secret: 's', http: async () => ({}) });
    c.noteCall({ sessionUpdate: 'tool_call', toolCallId: 'm1', title: 'chronicle: x', kind: 'other', rawInput: { server: 'chronicle' }, _meta: { is_mcp_tool_call: true } });
    c.noteCall({ sessionUpdate: 'tool_call_update', toolCallId: 'm1', status: 'in_progress', _meta: { other: 1 } });
    expect(codexPick(c.withCall(q({ toolCallId: 'm1', title: null })))).toBe('y');
    expect(c.withCall(q({ toolCallId: 'm1', title: 'own' })).toolCall.title).toBe('own');
    c.noteCall({ sessionUpdate: 'tool_call_update', toolCallId: 'm1', status: 'completed' });
    expect(codexPick(c.withCall(q({ toolCallId: 'm1' })))).toBe(null);
  });

  it('shows a command’s output, which it sends beside the content, and how it ended', () => {
    const card = {};
    const u = (x) => mergeTool(card, readUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'r1', ...x }).tool);
    u({ _meta: { terminal_output_delta: { data: 'one\n' } } });
    u({ _meta: { terminal_output_delta: { data: 'two\n' } } });
    u({ status: 'failed', _meta: { terminal_exit: { exit_code: 2 } } });
    expect(card.output).toBe('one\ntwo\n(exit code 2)');
    expect(card.status).toBe('failed');
    expect(Object.keys(card)).not.toContain('more');
    const long = {};
    for (let i = 0; i < 3000; i++) mergeTool(long, { id: 'r2', more: `line ${i}\n` });
    expect(long.output.length).toBeLessThan(4100);
    expect(long.output.startsWith('line 0\n')).toBe(true);
    expect(long.output.endsWith('line 2999\n')).toBe(true);
  });

  it('its pictures are found by where it saved them', () => {
    const r = readUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'p', status: 'completed', content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'AAAA', uri: '/root/.codex/generated_images/s1/ig_1.png' } }] });
    expect(r.tool.output).not.toContain('AAAA');
    expect(agyPictures([{ t: 'tool', title: 'image', output: r.tool.output }])).toEqual(['/root/.codex/generated_images/s1/ig_1.png']);
  });

  it('its sign-in is on every never list, and a signed-out answer says what to do', () => {
    expect(isAgentPrivate('/root/.codex/auth.json')).toBe(true);
    expect(SECRET_PATH.test('/root/.codex/auth.json')).toBe(true);
    expect(shellDanger('cat ~/.codex/auth.json')?.rule).toBe('credentials');
    expect(codexErrorText({ code: -32000, message: 'Authentication required' })).toBe(CODEX_SIGN_IN);
    expect(codexErrorText(new Error('boom'))).toBe('Codex in Linux: boom');
  });
});

describe('its own memory and auto-compact (decision 626)', () => {
  it('go to it as its adapter takes them when it starts; memory is off unless you switch it on', async () => {
    const line = async () => {
      let cmd = '';
      await codexBridge.start({ exec: async (c) => ((cmd = c), { output: '@@FAIL start' }) }).catch(() => {});
      return cmd.split('\n').find((l) => l.includes('setsid nohup'));
    };
    // what the shell makes of it is JSON
    const inShell = (l) => JSON.parse(execFileSync('sh', ['-c', `${/CODEX_CONFIG='[^']*'/.exec(l)[0]}; printf %s "$CODEX_CONFIG"`]).toString());
    expect(inShell(await line())).toEqual({ features: { memories: false }, project_doc_fallback_filenames: ['CLAUDE.md'] });
    setCodexOwn({ memories: true, compactAt: '100000' });
    expect(inShell(await line())).toEqual({ features: { memories: true }, project_doc_fallback_filenames: ['CLAUDE.md'], model_auto_compact_token_limit: 100000 });
    setCodexOwn({ memories: 'yes', compactAt: "1'; rm" }); // only what the card offers
    expect(codexConfig()).toBe('{"features":{"memories":false},"project_doc_fallback_filenames":["CLAUDE.md"]}');
  });
});

describe('an MCP server that did not start (decision 645)', () => {
  const call = (id, text) => ({ sessionUpdate: 'tool_call', toolCallId: id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text } }] });
  const uuid = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
  it('is told from a real tool call', () => {
    expect(mcpStartupReport(call(`mcp_startup.comfyui.${uuid}`, '[codex-acp forwarded startup error] MCP server `comfyui` failed to start: timed out'))).toEqual({ server: 'comfyui', text: 'MCP server `comfyui` failed to start: timed out', own: false });
    expect(mcpStartupReport(call(`mcp_startup.my.box%20a.${uuid}`, '')).server).toBe('my.box a');
    expect(mcpStartupReport(call(`mcp_startup.x.${uuid}`, '[codex-acp] MCP server `x` was not started, because the Codex config already defines one')).own).toBe(true);
    expect(mcpStartupReport(call('call_1', 'mcp_startup'))).toBeNull();
    expect(mcpStartupReport({ sessionUpdate: 'agent_message_chunk' })).toBeNull();
  });
});
