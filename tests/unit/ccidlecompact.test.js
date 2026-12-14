// Decision 492: Claude Code's idle compaction switched from Chronicle – the scripts run for real in bash and Node.
import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoMemoryCmd, ccSettingCmd, idleCompactCmd, parseCcSetting, parseIdleCompact, parseStatus, statusCmd } from '../../src/claudecode.js';

let home;
const run = (cmd) => execFileSync('bash', ['-c', cmd], { env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '' }, encoding: 'utf8' });
const file = () => join(home, '.claude', 'settings.json');
const status = () => parseStatus(run(statusCmd({ dir: join(home, 'state') })));

describe('idle compaction switch', () => {
  beforeEach(() => (home = mkdtempSync(join(tmpdir(), 'ccidle-'))));

  it('off writes the key into a new file; on removes it again', () => {
    expect(status().idleCompact).toBeUndefined(); // no settings.json: nothing said, Claude Code's default
    expect(parseIdleCompact(run(idleCompactCmd(false)))).toEqual({ state: 'off' });
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ idleCompaction: false });
    expect(status().idleCompact).toBe('off');
    expect(parseIdleCompact(run(idleCompactCmd(true)))).toEqual({ state: 'default' });
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({});
    expect(status().idleCompact).toBe('default');
    expect(existsSync(file() + '.ocm-tmp')).toBe(false);
  });

  it('keeps everything else in the file, and reads a value set by hand', () => {
    run(idleCompactCmd(false)); // makes ~/.claude
    writeFileSync(file(), JSON.stringify({ model: 'opus', env: { A: "it's" }, permissions: { allow: ['Bash(ls)'] }, idleCompaction: true }));
    expect(status().idleCompact).toBe('on');
    run(idleCompactCmd(false));
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ model: 'opus', env: { A: "it's" }, permissions: { allow: ['Bash(ls)'] }, idleCompaction: false });
  });

  it('a settings.json that is not JSON is left as it is', () => {
    run(idleCompactCmd(true));
    writeFileSync(file(), '{ "model": "opus", ');
    expect(status().idleCompact).toBe('unreadable');
    expect(parseIdleCompact(run(idleCompactCmd(false)))).toEqual({ error: 'its settings.json is not valid JSON' });
    expect(readFileSync(file(), 'utf8')).toBe('{ "model": "opus", ');
    writeFileSync(file(), '[1]');
    expect(parseIdleCompact(run(idleCompactCmd(false))).error).toMatch('not a JSON object');
  });

  it('no answer is an error', () => {
    expect(parseIdleCompact('')).toEqual({ error: 'Linux did not answer' });
  });

  // decision 498: Claude's own memory, switched the same way and beside it
  it('switches auto memory off and on, apart from idle compaction', () => {
    expect(status().autoMemory).toBeUndefined();
    expect(parseCcSetting(run(autoMemoryCmd(false)))).toEqual({ state: 'off' });
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ autoMemoryEnabled: false });
    expect(status()).toMatchObject({ autoMemory: 'off', idleCompact: 'default' });
    run(idleCompactCmd(false));
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ autoMemoryEnabled: false, idleCompaction: false });
    expect(status()).toMatchObject({ autoMemory: 'off', idleCompact: 'off' });
    expect(parseCcSetting(run(autoMemoryCmd(true)))).toEqual({ state: 'default' });
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ idleCompaction: false });
    expect(status()).toMatchObject({ autoMemory: 'default', idleCompact: 'off' });
    writeFileSync(file(), '{ broken');
    expect(status()).toMatchObject({ autoMemory: 'unreadable', idleCompact: 'unreadable' });
    expect(parseCcSetting(run(autoMemoryCmd(false))).error).toMatch('not valid JSON');
  });

  it('switches only the settings it knows', () => {
    expect(() => ccSettingCmd('permissions', false)).toThrow('not a setting this card switches');
    // the 492 answers are still read
    expect(parseIdleCompact('@@IDLECOMPACT off\n')).toEqual({ state: 'off' });
    expect(parseIdleCompact('@@IDLEFAIL no\n')).toEqual({ error: 'no' });
  });
});
