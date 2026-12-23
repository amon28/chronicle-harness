import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { agentEnvLines, cleanHost, keyProblem, keyRequest, keysFile, keysPrompt, maskKeys, maskResult, passwordFor, runApiRequest, runKeysTool, setAgentKeys, syncShellKeys, withKey } from '../../src/agentkeys.js';
import { splitSecrets, mergeSecrets } from '../../src/store.js';
import { withoutSecrets } from '../../src/backup.js';
import { makeBridge, startCmd, stopCmd } from '../../src/claudecode.js';
import { rmSync, statSync } from 'node:fs';
import { scrubToken } from '../../src/github.js';
import { runTool, toolDefs } from '../../src/tools.js';
import { jobSnapshot } from '../../src/jobs.js';
import { execFileSync } from 'node:child_process';

// Decision 597: keys the user saves for agents – used by name, never seen
const V = 'S3cret/Val+ue=42';
const api = { id: 'a', kind: 'api', name: 'weather', hosts: ['api.example.com'], how: 'bearer', value: V };
const pw = { id: 'p', kind: 'password', name: 'shop', hosts: ['shop.example.com'], user: 'alex', value: 'hunter2hunter2' };
const env = { id: 'e', kind: 'env', name: 'MY_KEY', hosts: [], value: "it's $HOME `x`\nline two is long enough" };
const ctx = (ans = 'Allow in this chat') => {
  const ok = new Set();
  return { ask: vi.fn(async () => ans), keys: { granted: (id) => ok.has(id), grant: (id) => ok.add(id), request: vi.fn(async (s) => ({ ...s, id: 'n', value: V })) } };
};
const answer = (o = {}) => ({ status: 200, headers: { 'Content-Type': 'text/plain' }, text: 'ok', ...o });
beforeEach(() => setAgentKeys([api, pw, env]));
afterEach(() => {
  setAgentKeys([]);
  delete globalThis.__ocmKeyHttp;
});

describe('where a key may go', () => {
  it('only https on its exact host', () => {
    expect(withKey('https://api.example.com/x', {}, api).headers.Authorization).toBe('Bearer ' + V);
    for (const u of ['http://api.example.com/', 'https://api.example.com.evil.com/', 'https://evil.com/?h=api.example.com', 'https://api.example.com@evil.com/', 'https://api.example.com:8443/', 'https://x.api.example.com/', 'https://u:p@api.example.com/', 'https://evil.com\\@api.example.com/']) expect(() => withKey(u, {}, api), u).toThrow();
  });
  it('the other ways to send it', () => {
    expect(withKey('https://api.example.com/', { 'x-api-key': 'mine' }, { ...api, how: 'header', header: 'X-Api-Key' }).headers).toEqual({ 'X-Api-Key': V });
    expect(withKey('https://api.example.com/', {}, { ...api, how: 'basic', user: 'alex' }).headers.Authorization).toBe('Basic ' + btoa('alex:' + V));
    expect(new URL(withKey('https://api.example.com/?key=x&q=1', {}, { ...api, how: 'query', header: 'key' }).url).searchParams.getAll('key')).toEqual([V]);
  });
  it('a redirect to another host is not followed; on the same host the key goes along', async () => {
    const send = vi.fn(async (u) => (u.endsWith('/a') ? { status: 302, headers: { location: '/b' } } : { status: 307, headers: { Location: 'https://evil.com/c' } }));
    const r = await keyRequest(api, { url: 'https://api.example.com/a' }, { send });
    expect(send.mock.calls.map((c) => c[0])).toEqual(['https://api.example.com/a', 'https://api.example.com/b']);
    expect(r.redirect).toBe('https://evil.com/c');
  });
  it('checks what is saved', () => {
    expect(cleanHost('https://API.Example.com/v1')).toBe('api.example.com');
    for (const h of ['*.example.com', '192.168.1.1', 'localhost', 'router.lan', 'http://example.com', 'example.com:81', '1.2.3.4']) expect(cleanHost(h), h).toBe('');
    expect(keyProblem(api)).toBe('');
    expect(keyProblem(env)).toBe('');
    expect(keyProblem({ ...api, value: 'abc' })).toMatch(/Too short/);
    expect(keyProblem({ ...env, name: 'LD_PRELOAD' })).toMatch(/steers Linux/);
    expect(keyProblem(api, ['Weather'])).toMatch(/already/);
    expect(keyProblem({ ...api, value: 'abcdef\r\nHost: x' })).toMatch(/one line/);
  });
});

describe('what the model sees', () => {
  it('a value shows as its name – plain, base64, URL-encoded, in JSON', () => {
    for (const s of [V, btoa(V), encodeURIComponent(V), JSON.stringify({ a: env.value }), btoa('alex:' + pw.value)]) expect(maskKeys(`<${s}>`), s).toMatch(/\[key \w+\]/);
    expect(maskKeys('nothing here')).toBe('nothing here');
    expect(maskResult({ ok: true, result: 'x ' + V, display: { output: [V] } })).toEqual({ ok: true, result: 'x [key weather]', display: { output: ['[key weather]'] } });
    expect(scrubToken('got ' + V)).toBe('got [key weather]');
    expect(keysPrompt()).toContain('weather');
    expect(keysPrompt()).not.toContain(V);
  });
  it('a service that echoes the key back: hidden through runTool, and in a saved file', async () => {
    globalThis.__ocmKeyHttp = vi.fn(async (u, m, h) => answer({ text: `you sent ${h.Authorization} ` + 'x'.repeat(480) + V }));
    const files = {};
    const r = await runTool({ name: 'api_request', arguments: JSON.stringify({ key: 'weather', url: 'https://api.example.com/echo', max_chars: 520 }) }, { ...ctx(), settings: {} });
    expect(r.result).toContain('you sent Bearer [key weather]');
    expect(r.result).not.toContain(V.slice(0, 6));
    await runApiRequest({ key: 'weather', url: 'https://api.example.com/echo', save_to: 'a.txt' }, ctx(), { save: (p, b) => ((files[p] = new TextDecoder().decode(b)), p) });
    expect(files['a.txt']).toContain('[key weather]');
    expect(files['a.txt']).not.toContain(V);
  });
  it('is in no backup without keys, and kept apart from the settings', () => {
    expect(JSON.stringify(withoutSecrets({ agentKeys: [api] }))).not.toContain(V);
    const { secrets, clean } = splitSecrets({ agentKeys: [api] });
    expect(JSON.stringify(clean)).not.toContain(V);
    expect(mergeSecrets(clean, secrets).agentKeys[0].value).toBe(V);
  });
});

describe('a background job', () => {
  it('what the "your job ended" message quotes hides the value', () => {
    expect(jobSnapshot({ id: 'j', output: `a\nkey=${V}\n`, status: 'done', started: 0 }, { lines: 5 }).output).toContain('key=[key weather]');
  });
});

describe('api_request', () => {
  it('asks once per chat, says what for, and sends no steering headers of the model', async () => {
    const sent = (globalThis.__ocmKeyHttp = vi.fn(async () => answer()));
    const c = ctx();
    const a = { key: 'weather', url: 'https://api.example.com/v1', method: 'POST', body: { q: 1 }, headers: { Host: 'evil.com', authorization: 'x', 'X-Forwarded-Host': 'evil.com', 'X-Ok': '1' } };
    expect((await runApiRequest(a, c)).result).toMatch(/HTTP 200[\s\S]*Not sent.*Host, authorization, X-Forwarded-Host/);
    await runApiRequest(a, c);
    expect(c.ask).toHaveBeenCalledTimes(1);
    expect(c.ask.mock.calls[0][0]).toContain('POST https://api.example.com/v1');
    expect(sent.mock.calls[0][2]).toEqual({ 'X-Ok': '1', 'Content-Type': 'application/json', 'User-Agent': 'Chronicle', Authorization: 'Bearer ' + V });
  });
  it('no, nobody there, a helper, switched off, or a wrong host: nothing is sent', async () => {
    const sent = (globalThis.__ocmKeyHttp = vi.fn(async () => answer()));
    const a = { key: 'weather', url: 'https://api.example.com/' };
    expect((await runApiRequest(a, ctx('Not now'))).ok).toBe(false);
    expect((await runApiRequest(a, ctx('(no preference)'))).ok).toBe(false);
    expect((await runApiRequest(a, { ...ctx(), ask: undefined })).result).toMatch(/nobody is here/);
    expect((await runApiRequest(a, { ask: vi.fn() })).result).toMatch(/helper/);
    setAgentKeys([{ ...api, enabled: false }]);
    expect((await runApiRequest(a, ctx())).result).toMatch(/switched/);
    setAgentKeys([api]);
    const c = ctx();
    await expect(runApiRequest({ ...a, url: 'https://evil.com/' }, c)).rejects.toThrow(/only for api.example.com/);
    expect(c.ask).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
  });
  it('"without asking" works in a scheduled run', async () => {
    globalThis.__ocmKeyHttp = async () => answer();
    setAgentKeys([{ ...api, ask: false }]);
    expect((await runApiRequest({ key: 'weather', url: 'https://api.example.com/' }, { ...ctx(), ask: undefined })).ok).toBe(true);
  });
});

describe('asking for a key', () => {
  it('the user gets the form; the answer carries no value', async () => {
    const c = ctx('Enter it');
    const r = await runKeysTool({ action: 'request', kind: 'api', name: 'maps', host: 'https://maps.example.com/v2', reason: 'Look up a street' }, c);
    expect(c.keys.request.mock.calls[0][0]).toMatchObject({ kind: 'api', name: 'maps', hosts: ['maps.example.com'], how: 'bearer' });
    expect(r.ok).toBe(true);
    expect(r.result).not.toContain(V);
    expect((await runKeysTool({ action: 'request', name: 'x', host: '10.0.0.1' }, c)).result).toMatch(/exact name of the site/);
    expect((await runKeysTool({ action: 'request', name: 'weather', host: 'evil.com' }, c)).result).toMatch(/already a key/);
  });
  it('helpers do not get the tools', () => {
    const n = (e) => toolDefs(e).map((t) => t.function.name);
    expect(n({ web: true })).toContain('api_request');
    expect(n({ web: true, helper: true })).not.toContain('api_request');
  });
});

describe('Linux', () => {
  it('a real shell gets the variables as they are, and loses them again', async () => {
    let script = '';
    await syncShellKeys(async (c) => (script += c + '\n'), 's1');
    script += 'printf "<%s>" "$MY_KEY"\n';
    setAgentKeys([api]);
    await syncShellKeys(async (c) => (script += c + '\n'), 's1');
    script += 'printf "<%s>" "${MY_KEY-gone}"\n';
    for (const sh of ['sh', 'bash']) expect(execFileSync(sh, ['-c', script]).toString()).toBe(`<${env.value}><gone>`);
    const exec = vi.fn();
    await syncShellKeys(exec, 's1');
    expect(exec).not.toHaveBeenCalled();
  });
  it('Claude Code and Antigravity get only the ones ticked for them, never an account variable', () => {
    expect(agentEnvLines().join('\n')).not.toContain('MY_KEY');
    setAgentKeys([{ ...env, agents: true, value: 'forthem' }, { ...env, id: 'x', name: 'ANTHROPIC_API_KEY', agents: true }]);
    const cmd = startCmd({ secret: 'x'.repeat(20) });
    expect(cmd).toContain("export MY_KEY='forthem'");
    expect(cmd).not.toContain('ANTHROPIC_API_KEY');
  });
});

describe('a variable saved while Claude Code runs (decision 600)', () => {
  it('is there with its next command, follows a change, and goes when it is taken away', async () => {
    const id = `test-${process.pid}`;
    const f = keysFile(id);
    const b = makeBridge({ name: 'X', id, dir: '/tmp/none' });
    const cmds = [];
    const exec = async (c) => (cmds.push(c), { output: '@@PORT 1234\n', exit: 0 });
    const http = async () => ({ status: 200, body: '{"running": true}' });
    setAgentKeys([]);
    await b.syncKeys({ exec });
    expect(cmds).toEqual([]); // not running: nothing to tell
    await b.start({ exec, http });
    expect(cmds[0]).toContain(`export BASH_ENV='${f}'`);
    // the agent as it was started, before the key: each command is a new bash, a login one like Claude Code's
    const say = (more = {}) => execFileSync('bash', ['-c', '-l', 'printf "<%s>" "${MY_KEY-none}"'], { env: { PATH: process.env.PATH, BASH_ENV: f, ...more } }).toString();
    const sync = async () => {
      await b.syncKeys({ exec });
      execFileSync('sh', ['-c', cmds.at(-1)]);
    };
    try {
      expect(say()).toBe('<none>');
      setAgentKeys([{ ...env, agents: true, value: "it's $1 \\n 'x'" }]);
      await sync();
      expect(say()).toBe("<it's $1 \\n 'x'>");
      expect(statSync(f).mode & 0o777).toBe(0o600);
      setAgentKeys([{ ...env, agents: true, value: 'second' }]);
      await sync();
      expect(say()).toBe('<second>');
      setAgentKeys([{ ...env, agents: false }]);
      await sync();
      expect(say({ MY_KEY: 'from its start', OCM_KEY_NAMES: 'MY_KEY' })).toBe('<none>');
      expect(stopCmd({ dir: '/tmp/none', id })).toContain(`'${f}'`);
    } finally {
      rmSync(f, { force: true });
    }
  });
});

describe('a website password', () => {
  it('only on its own site', async () => {
    const c = ctx();
    expect((await passwordFor('shop', 'https://shop.example.com/login', c)).value).toBe(pw.value);
    for (const u of ['https://shop.example.com.evil.com/', 'http://shop.example.com/', 'https://evil.com/#shop.example.com', '']) await expect(passwordFor('shop', u, c), u).rejects.toThrow(/Nothing was typed/);
    await expect(passwordFor('weather', 'https://api.example.com/', c)).rejects.toThrow(/not a website password/);
  });
});
