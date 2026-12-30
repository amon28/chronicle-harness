// The status check with one node start (speed switch cc-fast-start) says what the check with three says. Both are run by
// a real sh against stand-ins that write down each time they are started.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fastStart, parseStatus, statusCmd } from '../../src/claudecode.js';

const SIGNED = '{"loggedIn":true,"authMethod":"claude.ai","email":"owner@example.com","orgName":"Acme"}';
// the machine's own programs without a claude or node of its own on the way
const SYS = String(process.env.PATH || '').split(':').filter((d) => d && !existsSync(join(d, 'claude')) && !existsSync(join(d, 'node'))).join(':');
/** → { out, state, starts: ['node', 'claude auth', …] } */
function check(one, { node = true, claude = true, adapter = true, auth = SIGNED, settings, env = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ccfast-'));
  const bin = join(root, 'bin');
  const log = join(root, 'starts');
  mkdirSync(bin);
  mkdirSync(join(root, '.claude'));
  writeFileSync(log, '');
  if (settings != null) writeFileSync(join(root, '.claude/settings.json'), settings);
  const put = (name, body) => (writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $1" >> "${log}"\n${body}\n`), chmodSync(join(bin, name), 0o755));
  if (node) put('node', `exec ${process.execPath} "$@"`);
  if (claude) put('claude', `case "$1" in --version) echo "2.1.358 (Claude Code)";; auth) echo '${auth}';; esac`);
  if (adapter) put('claude-agent-acp', '');
  const out = execFileSync('sh', ['-c', statusCmd({ dir: join(root, 'state'), one })], { encoding: 'utf8', env: { PATH: `${bin}:${SYS}`, HOME: root, ...env } });
  return { out, state: parseStatus(out), starts: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) };
}

describe('the status check in one node start', () => {
  for (const [what, o] of Object.entries({
    'all there, settings set': { settings: '{"idleCompaction":false,"autoMemoryEnabled":true}' },
    'no settings file': {},
    'telemetry off': { settings: '{"env":{"DISABLE_TELEMETRY":"1"}}' },
    'settings that cannot be read': { settings: '{ broken' },
    'an API key': { auth: '{"loggedIn":true,"apiKeySource":"ANTHROPIC_API_KEY"}' },
    'signed out': { auth: '{"loggedIn":false}' },
    'an answer that is not JSON': { auth: 'oops' },
    'no Claude Code': { claude: false, adapter: false, settings: '{}' },
    'no adapter': { adapter: false },
    'no Node': { node: false, settings: '{}' },
  }))
    it('says the same: ' + what, () => {
      const [old, now] = [check(false, o), check(true, o)];
      expect(now.state).toEqual(old.state);
      expect(now.state.answered).toBe(true);
      expect(now.out).not.toMatch(/owner@example|Acme/);
    });

  it('says which setting makes Claude Code list fewer models, and where it is (decision 736)', () => {
    const quiet = (settings, env) => check(true, { settings: JSON.stringify(settings), env }).state.quiet;
    expect(quiet({ env: { DISABLE_TELEMETRY: '1', OTHER: 'private-value' } })).toEqual({ name: 'DISABLE_TELEMETRY', where: 'settings' });
    expect(quiet({}, { DISABLE_TELEMETRY: '0' })).toEqual({ name: 'DISABLE_TELEMETRY', where: 'env' });
    expect(quiet({ env: { DO_NOT_TRACK: '0' } }, { DO_NOT_TRACK: '1' })).toBeUndefined(); // the file wins, as in Claude Code
    expect(quiet({ env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: 1 } })).toEqual({ name: 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', where: 'settings' });
    expect(quiet({})).toBeUndefined();
    // a file that cannot be read says nothing about it; none at all, or an empty one, has no such setting (review of 736)
    const unread = (settings) => check(true, { settings }).state.quietUnread;
    expect([unread('{ "env": '), unread('{}'), unread(''), unread(undefined)]).toEqual([true, undefined, undefined, undefined]);
    expect(check(true, { settings: '{"env":{"DISABLE_TELEMETRY":"private-value"}}' }).out).not.toContain('private-value');
  });

  it('starts node once, not three times', () => {
    const o = { settings: '{"idleCompaction":false}' };
    expect(check(false, o).starts.filter((s) => s.startsWith('node'))).toHaveLength(3);
    expect(check(true, o).starts.filter((s) => s.startsWith('node'))).toHaveLength(1);
    expect(check(true, o).state).toMatchObject({ installed: true, node: process.version, auth: 'yes', authMethod: 'claude.ai', idleCompact: 'off', autoMemory: 'default' });
  });
});

describe('the switch', () => {
  afterEach(() => delete globalThis.localStorage);
  it('is on as built in; off, the check is the one from before', () => {
    expect(fastStart()).toBe(true);
    expect(statusCmd()).toBe(statusCmd({ one: true }));
    globalThis.localStorage = { getItem: (k) => (k === 'speed:cc-fast-start' ? '0' : null) };
    expect(statusCmd()).toBe(statusCmd({ one: false }));
    expect(statusCmd()).toContain('node --version');
  });
});
