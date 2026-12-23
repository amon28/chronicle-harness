import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { MEM_SCRIPT, kindOf, memText, parseMem } from '../../src/memreport.js';

// decision 404: the memory report in Settings › Claude Code in Linux
describe('memory report', () => {
  const out = [
    '412000\t901\tnode\tnode /usr/local/bin/claude --output-format stream-json ',
    '398000\t955\tnode\tnode /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js ',
    '160000\t880\tnode\tnode /usr/local/bin/claude-agent-acp ',
    '300000\t120\tdev.chronicle.ap\t',
    '21000\t870\tpython3\tpython3 /root/.ocm-claude/acp-bridge.py --host 127.0.0.1 --port 0 ',
    '9000\t100\tproot\t/data/app/lib/arm64/libproot.so -r /data/rootfs ',
    '500\t990\tsort\tsort -rn ',
    'garbage line',
    '@@ALL 1300500 23',
    '@@MemTotal 11534336',
    '@@MemAvailable 1048576',
    '@@SwapTotal 4194304',
    '@@SwapFree 1048576',
  ].join('\n');

  it('reads the programs and the phone memory', () => {
    const m = parseMem(out);
    expect(m.procs.map((p) => p.kind)).toEqual(['claude', 'claude', 'adapter', 'app', 'bridge', 'proot', 'other']);
    expect(m).toMatchObject({ allKb: 1300500, count: 23, totalKb: 11534336, availKb: 1048576, swapKb: 4194304, swapFreeKb: 1048576 });
  });

  it('says how many Claude Code processes there are and which chats hold a session', () => {
    const t = memText(parseMem(out), [{ name: 'Claude Code', chats: ['The inn', 'Dungeon'] }, { name: 'Codex', chats: [] }]);
    expect(t).toContain('Phone: 1.0 GB free of 11.0 GB · swap 3.0 GB used of 4.0 GB');
    expect(t).toContain('Claude Code processes: 2, 791 MB');
    expect(t).toContain('Chats with an open Claude Code session: 2 – The inn, Dungeon');
    expect(t).toContain('Chats with an open Codex session: none');
    expect(t).toMatch(/402 MB {2}Claude Code – one per open session \(pid 901\)/);
    expect(t).toContain('Claude Code adapter (pid 880)');
    expect(t).not.toContain('sort'); // under 1 MB: the report's own helpers
  });

  it('does not take a command that mentions claude for Claude Code', () => {
    expect(kindOf('bash', 'bash -c cat claude.md')).toBe('other');
    expect(kindOf('node', 'node /usr/bin/claude')).toBe('claude');
  });

  it('knows Codex and Antigravity too (decision 644)', () => {
    expect(kindOf('node', 'node /usr/local/bin/codex-acp')).toBe('codexAdapter');
    expect(kindOf('codex', '/usr/local/lib/node_modules/@openai/codex/vendor/codex app-server')).toBe('codex');
    expect(kindOf('agy', '/root/.local/bin/agy acp')).toBe('agy');
    expect(kindOf('bash', 'bash -c cat codex.md')).toBe('other');
    const t = memText(parseMem('200000\t5\tcodex\tcodex app-server\n100000\t6\tnode\tnode /usr/bin/codex-acp\n90000\t7\tagy\tagy acp'));
    expect(t).toContain('Codex processes: 2, 293 MB');
    expect(t).toContain('Antigravity processes: 1, 88 MB');
    expect(t).not.toContain('Claude Code');
  });

  it('runs in a real shell and lists itself', () => {
    const m = parseMem(execFileSync('/bin/sh', ['-c', MEM_SCRIPT]).toString());
    expect(m.count).toBeGreaterThan(0);
    expect(m.totalKb).toBeGreaterThan(0);
    expect(m.procs.length).toBeGreaterThan(0);
    expect(m.procs.every((p) => p.pid > 0 && p.kb >= 0)).toBe(true);
  });

  it('a program that ends while the report is made does not empty it (decision 648)', () => {
    const gone = MEM_SCRIPT.replaceAll('/proc/[0-9]*/status', '/proc/999999998/status /proc/[0-9]*/status');
    expect(gone).not.toBe(MEM_SCRIPT);
    const m = parseMem(execFileSync('/bin/sh', ['-c', gone]).toString());
    expect(m.count).toBeGreaterThan(0);
    expect(m.allKb).toBeGreaterThan(0);
    const me = m.procs.find((p) => p.pid === process.pid);
    if (me) expect(me.cmd).toContain('node'); // the pid is the program's own, not another line's
    expect(m.procs.length).toBeGreaterThan(0);
  });
});
