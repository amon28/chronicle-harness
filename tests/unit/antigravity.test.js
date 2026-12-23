// decision 589: Google Antigravity in Linux – its scripts run for real here, with a stand-in `agy`.
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { agyCleanCmd, agyDeleteChats, agyListed, agyTooOld, ownFailure, setAgyCompact, appendMeta, AGY_ID, AGY_SIGN_IN, agyBridge, agyBypassPick, agyPictures, agyPicturesCmd, agyUsageCmd, movedPictures, parseAgyPictures, parseAgyUsage, agyEntry, agyErrorText, agyInstallCmd, agyInstallScript, agyStatusCmd, parseAgyStatus } from '../../src/antigravity.js';
import { AcpClient, toolOutput } from '../../src/acp.js';
import { bridgeSecret } from '../../src/claudecode.js';
import { isAgentPrivate, isClaudePrivate } from '../../src/claudesecrets.js';
import { SECRET_PATH } from '../../src/permissions.js';
import { shellDanger } from '../../src/shellguard.js';
import { HOME_EXCLUDES } from '../../src/movedata.js';
import { pushesIn } from '../../src/ciwatch.js';
import { effortStep, mergeModelCache, modelStep, readConfig } from '../../src/ccmodels.js';
import { toolsLine } from '../../src/cctools.js';

const tmp = mkdtempSync(join(tmpdir(), 'agy-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const FAKE = resolve('tests/e2e/fixtures/fake_acp_agent.py');
const put = (name, body) => {
  writeFileSync(join(tmp, name), '#!/bin/sh\n' + body);
  chmodSync(join(tmp, name), 0o755);
};
const sh = (cmd) => execFileSync('sh', ['-c', cmd], { encoding: 'utf8', env: { ...process.env, PATH: `${tmp}:${process.env.PATH}` } });
const exec = async (cmd) => ({ output: sh(cmd) });
const http = async (url, o) => {
  const r = await fetch(url, { method: o.method, headers: o.headers });
  return { status: r.status, body: await r.text() };
};

describe('Antigravity in Linux', () => {
  it('status: the version, and of the sign-in only yes or no', () => {
    put('agy', 'case "$1" in --version) echo 1.6.2;; login) echo "someone@example.com"; exit ${AGY_OUT:-0};; esac\n');
    const yes = sh(agyStatusCmd({ dir: tmp }));
    expect(parseAgyStatus(yes)).toEqual({ installed: true, version: '1.6.2', auth: 'yes', installing: false, answered: true });
    expect(yes).not.toContain('example.com');
    put('agy', 'case "$1" in --version) echo 1.6.2;; login) echo "Error: not signed in" >&2; exit 1;; esac\n');
    expect(parseAgyStatus(sh(agyStatusCmd({ dir: tmp }))).auth).toBe('no');
    expect(parseAgyStatus('')).toMatchObject({ installed: false, answered: false });
  });

  it("installs with Google's own script, refuses Alpine, and never strips its safety or signs in", () => {
    const s = agyInstallScript();
    expect(s).toContain('https://antigravity.google/cli/install.sh');
    expect(s).not.toMatch(/dangerously|agy" login|oauth/);
    sh(`cat > '${tmp}/i.sh' <<'EOF'\n${agyInstallCmd({ dir: tmp })}\nEOF\nsh -n '${tmp}/i.sh'`); // the whole command parses
    put('apk', 'exit 0\n');
    let out = '';
    try {
      sh(s);
    } catch (e) {
      out = e.stdout;
    }
    rmSync(join(tmp, 'apk'));
    expect(out).toContain('@@FAIL Antigravity needs Debian');
  });

  it('runs `agy acp` behind the real bridge, with its own secret, and stops it', async () => {
    put('agy', `case "$1" in acp) echo "$@ $AGY_CLI_DISABLE_AUTO_UPDATE" > '${tmp}/args'; exec python3 '${FAKE}';; esac\n`);
    const dir = join(tmp, 'run');
    const r = await agyBridge.start({ cwd: tmp, exec, http, dir });
    try {
      expect(r.url).toBe(`http://127.0.0.1:${r.port}`);
      expect(agyBridge.secret()).toMatch(/^[\w-]{16,}$/);
      expect(bridgeSecret()).toBe(''); // Claude Code's bridge is another one
      expect(await agyBridge.healthy({ http })).toBe(true);
      expect(agyBridge.mcpToken()).toBeTruthy();
      expect(readFileSync(join(tmp, 'args'), 'utf8').trim()).toBe('acp true');
      expect(await agyBridge.diagnose({ exec, dir })).toMatchObject({ alive: true });
    } finally {
      await agyBridge.stop({ exec, dir });
    }
    expect(agyBridge.state().running).toBe(false);
    await expect(fetch(r.url + '/health')).rejects.toThrow();
  }, 30000);

  it('says it is not installed, by its name', async () => {
    rmSync(join(tmp, 'agy'));
    await expect(agyBridge.start({ cwd: tmp, exec, http, dir: join(tmp, 'none') })).rejects.toThrow('Antigravity is not installed in Linux yet');
  });

  it('errors and its settings entry', () => {
    expect(agyErrorText(Object.assign(new Error('Authentication required'), { code: -32000 }))).toBe(AGY_SIGN_IN);
    expect(agyErrorText(new Error('boom'))).toBe('Antigravity in Linux: boom');
    expect(agyEntry(5000, '/root')).toEqual({ id: AGY_ID, name: 'Antigravity', url: 'http://127.0.0.1:5000', phone: true, cwd: '/root' });
  });

  it('its thinking level is set by the id it uses', () => {
    const o = [{ id: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low' }, { value: 'high' }] }];
    expect(readConfig(o).effort.levels).toEqual(['low', 'high']);
    expect(effortStep(o, 'high')).toEqual(['thought_level', 'high']);
  });

  it("its sign-in files are private, and Claude Code's advice is not given to it", () => {
    expect(isAgentPrivate('/root/.config/antigravity/plugin-secrets.json')).toBe(true);
    expect(isAgentPrivate('/root/.gemini/oauth_creds.json')).toBe(true);
    expect(isAgentPrivate('/root/.gemini/antigravity-cli/settings.json')).toBe(false);
    expect(isAgentPrivate('/root/.claude.json')).toBe(true);
    expect(isClaudePrivate('/root/.gemini/oauth_creds.json')).toBe(false);
    expect(shellDanger('cat ~/.config/antigravity/plugin-secrets.json')?.reason).toContain('Antigravity');
    expect(shellDanger('tar czf /tmp/a.tgz ~/.config/antigravity')).toBeTruthy();
    expect(shellDanger('ls ~/.gemini')).toBeFalsy();
    expect(SECRET_PATH.test('cat /root/.config/antigravity/x')).toBe(true);
    expect(HOME_EXCLUDES).toContain('./.config/antigravity');
    expect(toolsLine(['location', 'save_skill'], '/chats/c', false)).not.toMatch(/Claude|ToolSearch/);
  });
});

// ---------- decision 595: the first day of real use ----------
describe('what it makes, uses and asks (decision 595)', () => {
  const HOME = tmp + '/home595';
  const brain = `${HOME}/.gemini/antigravity-cli/brain/c-1`;
  it('its pictures are copied into images/ of the chat, and nothing else is', () => {
    execFileSync('mkdir', ['-p', brain, HOME + '/chat', HOME + '/.gemini/antigravity-cli/brain/c-2']);
    writeFileSync(brain + '/red_1.jpg', 'JPG');
    writeFileSync(HOME + '/.gemini/oauth_creds.jpg', 'SECRET');
    execFileSync('ln', ['-s', HOME + '/.gemini/oauth_creds.jpg', brain + '/link.jpg']);
    const parts = [
      { t: 'tool', title: 'generate_image', output: `Generated image is saved at ${brain}/red_1.jpg.` },
      { t: 'tool', title: 'cat notes', output: `an old one: ${brain}/other.jpg` }, // a listing is no picture it made
      { t: 'text', s: `Look: ![x](file://${brain}/link.jpg) and ${brain}/named.jpg` },
    ];
    const paths = agyPictures(parts);
    expect(paths).toEqual([`${brain}/red_1.jpg`, `${brain}/link.jpg`]);
    const out = execFileSync('sh', ['-c', agyPicturesCmd([...paths, `${HOME}/.gemini/oauth_creds.jpg`], HOME + '/chat')], { env: { ...process.env, HOME } }).toString();
    const got = parseAgyPictures(out);
    expect(got).toEqual({ [`${brain}/red_1.jpg`]: 'images/red_1.jpg' });
    expect(readFileSync(HOME + '/chat/images/red_1.jpg', 'utf8')).toBe('JPG');
    expect(execFileSync('ls', [HOME + '/chat/images']).toString().trim()).toBe('red_1.jpg'); // the link led out of its folder
    expect(movedPictures(`![x](file://${brain}/red_1.jpg)`, got)).toBe('![x](images/red_1.jpg)');
  });
  it('its usage: what is used, by group, from what is left', () => {
    const j = { status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.68, reset_time: '2026-12-23T02:00:00Z' }, { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }] }, { name: 'Claude and GPT models', buckets: [{ window: '5h', remaining_fraction: 0 }, { window: 'weekly', remaining_fraction: 0.5, disabled: true }] }] } } };
    const u = parseAgyUsage(`@@USAGE\n${JSON.stringify(j, null, 2)}\n\n@@END\n`, 5);
    expect(u).toEqual({ at: 5, windows: [
      { key: '5h', group: 'Gemini', label: 'Gemini · 5-hour', pct: 32, resetsAt: Date.parse('2026-12-23T02:00:00Z') },
      { key: 'week', group: 'Gemini', label: 'Gemini · weekly', pct: 0, resetsAt: null },
      { key: '5h', group: 'Claude and GPT', label: 'Claude and GPT · 5-hour', pct: 100, resetsAt: null },
    ] });
    expect(parseAgyUsage('@@USAGE\nError: Please sign in to view account usage.\n@@END')).toBe(null);
    writeFileSync(tmp + '/agy', '#!/bin/sh\n[ "$1 $2" = "usage --json" ] && echo \'{"command":{"data":{"groups":[]}}}\'\n');
    chmodSync(tmp + '/agy', 0o755);
    expect(execFileSync('sh', ['-c', agyUsageCmd()], { env: { ...process.env, PATH: tmp + ':' + process.env.PATH } }).toString()).toContain('@@USAGE\n{"command"');
  });
  it('⚡ Bypass answers a plain question, and leaves yours to you', () => {
    const options = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'a', kind: 'allow_always' }, { optionId: 'n', kind: 'reject_once' }];
    const q = (toolCall, o = options) => agyBypassPick({ options: o, toolCall });
    expect(q({ title: 'Edit main.py', kind: 'edit' })).toBe('y'); // once, never "always"
    expect(q({ title: 'chronicle/memory', rawInput: { text: 'likes tea' } })).toBe('y');
    expect(q({ title: 'Run', kind: 'execute', rawInput: { command: 'rm -rf build' } })).toBe('y'); // as Bypass does for the app's own shell
    expect(q({ title: 'cat ~/.ssh/id_ed25519', kind: 'execute' })).toBe(null);
    expect(q({ title: 'Read', rawInput: { path: '/root/.gemini/oauth_creds.json' } })).toBe(null);
    expect(q({ title: 'Run', kind: 'execute', rawInput: { command: 'ssh-keygen -t ed25519' } })).toBe(null);
    // a question to you: several ways to say yes, or options that are no permission
    expect(q({ title: 'Which colour?' }, [{ optionId: 'r', kind: 'allow_once' }, { optionId: 'b', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }])).toBe(null);
    expect(q({ title: 'Go on?' }, [{ optionId: 'y', kind: 'allow_once' }])).toBe(null);
    expect(q({ title: 'x' }, [{ optionId: 'y', name: 'Allow' }, { optionId: 'n', name: 'Deny' }])).toBe(null);
    expect(agyBypassPick(undefined)).toBe(null);
  });
  it('a model list sent apart from the options is read, set and kept', async () => {
    const c = new AcpClient({ url: 'http://x', secret: 's' });
    const sent = [];
    c.request = async (method, params) => {
      sent.push([method, params]);
      return method === 'session/new' ? { sessionId: 's1', models: { currentModelId: 'neon', availableModels: [{ modelId: 'neon', name: 'Neon' }, { modelId: 'opus', name: 'Opus' }] }, configOptions: [{ id: 'mode', type: 'select', options: [] }] } : {};
    };
    await c.newSession('/x');
    expect(readConfig(c.configs.get('s1'))).toMatchObject({ model: 'neon', models: [{ value: 'neon' }, { value: 'opus' }] });
    await c.setConfigOption('s1', ...modelStep(c.configs.get('s1'), 'opus'));
    expect(sent.at(-1)).toEqual(['session/set_model', { sessionId: 's1', modelId: 'opus' }]);
    expect(readConfig(c.configs.get('s1')).model).toBe('opus');
    // an answer that does not repeat the models (a thinking level set) keeps them (decision 596)
    c.request = async () => ({ configOptions: [{ id: 'thought_level', type: 'select', currentValue: 'high', options: [{ value: 'high' }] }] });
    await c.setConfigOption('s1', 'thought_level', 'high');
    expect(readConfig(c.configs.get('s1'))).toMatchObject({ model: 'opus', models: [{ value: 'neon' }, { value: 'opus' }], effort: { current: 'high' } });
  });
  it('its own pick is not the model some chat picked; a push after long output is seen (decision 596)', () => {
    const cfg = (m) => [{ id: 'model', type: 'select', currentValue: m, options: [{ value: 'neon' }, { value: 'opus' }] }];
    const one = mergeModelCache(null, cfg('neon'));
    expect(mergeModelCache(one, cfg('opus'), { own: false }).current).toBe('neon');
    const out = toolOutput({ content: [{ type: 'content', content: { type: 'text', text: 'ok 1\n'.repeat(3000) + 'To https://github.com/a/b.git\n   1234567..89abcde  main -> main\n' } }] });
    expect(out.length).toBeLessThanOrEqual(4000);
    expect(pushesIn(out)).toEqual([{ repo: 'a/b', branch: 'main', sha: '89abcde' }]);
  });
});

describe('the persona in the system prompt (decision 598)', () => {
  it('goes beside what is in _meta already, and nowhere when there is none', () => {
    expect(appendMeta(null, 'You are Lia.')).toEqual({ antigravity: { systemPrompt: { append: 'You are Lia.' } } });
    expect(appendMeta({ a: 1, antigravity: { b: 2 } }, 'x')).toEqual({ a: 1, antigravity: { b: 2, systemPrompt: { append: 'x' } } });
    expect(appendMeta(null, '')).toBe(null);
  });
});

describe('when it summarizes a long chat (decision 624)', () => {
  it('goes to it as its own variable when it starts, only a value from the list; its own point by default', async () => {
    const line = async () => {
      let cmd = '';
      await agyBridge.start({ exec: async (c) => ((cmd = c), { output: '@@FAIL start' }) }).catch(() => {});
      return /secret|printf .*setsid/.exec(cmd) && cmd.split('\n').find((l) => l.includes('setsid nohup'));
    };
    expect(await line()).toContain('AGY_CLI_DISABLE_AUTO_UPDATE=true setsid');
    expect(setAgyCompact('90%')).toBe('90%');
    expect(await line()).toContain("AGY_CLI_AUTO_COMPACT_OVERRIDE='90%' setsid");
    expect(setAgyCompact("9'; rm -rf /")).toBe('');
    expect(await line()).not.toContain('COMPACT');
  });
  it('knows a version too old for it', () => {
    expect(['1.5.31', '1.4.99', '0.9'].map((v) => agyTooOld(v))).toEqual([true, true, true]);
    expect(['1.5.32', '1.6.2', '1.10.0', '2.0', '', 'x'].map((v) => agyTooOld(v))).toEqual([false, false, false, false, false, false]);
  });
});

describe('its saved chats, deleted by its own command (decision 625)', () => {
  const id = (n) => `0199a213-81a0-7b6c-9a55-3c1d5e7f9a0${n}`;
  it('only ids go into a command, and only what it lists', async () => {
    expect(agyCleanCmd([id(1), '$(x)', 'all'])).toContain(`clean --yes ${id(1)} 2>&1`);
    const table = `ID        SIZE\n${id(1)}  3 MB\n  0199a213-81a0-7b6c-9a55-3c1d5e7f9a02  1 MB\n`;
    expect(agyListed(table, [id(1), id(2), id(3)])).toEqual([id(1), id(2)]);
    const ran = [];
    const exec = async (cmd) => (ran.push(cmd.split('\n')[0]), { output: table + '@@EXIT 0\n' });
    await agyDeleteChats([id(2)], { exec });
    expect(ran).toEqual(['# ocm-agy chats', '# ocm-agy clean']);
    // nothing it lists: no `clean` without an id (that would be all of them)
    await expect(agyDeleteChats([id(9)], { exec })).rejects.toThrow('does not list these');
    expect(ran.length).toBe(3);
  });
  it('says what went wrong, never an e-mail address', () => {
    expect(ownFailure('Codex', 'ok\n@@EXIT 0')).toBe('');
    expect(ownFailure('Codex', 'signed in as a@b.co\nno such session\n@@EXIT 2')).toBe('Codex did not delete them: no such session');
    expect(ownFailure('Codex', '@@NONE')).toContain('is not installed');
    expect(ownFailure('Codex', '')).toBe('Codex did not delete them');
  });
});
