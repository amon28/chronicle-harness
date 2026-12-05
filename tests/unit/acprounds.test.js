import { describe, it, expect } from 'vitest';
import { acpCall, acpRounds } from '../../src/acp.js';

describe('an agent reply as the app draws it', () => {
  it('tool calls become cards with plain-text titles (a shell command with \\( and * is not markdown or math)', async () => {
    const cmd = "cd /root/.claude; ls -la plugins/synced/* ; find / \\( -path /proc -o -path /x \\) -prune -o -name SKILL.md -print";
    const { rounds, content } = acpRounds([
      { t: 'text', s: 'Let me look.\n' },
      { t: 'tool', id: 't1', title: 'ls -la /root/.claude/skills', kind: 'execute', status: 'completed', output: 'skills\ncommands' },
      { t: 'tool', id: 't2', title: cmd, kind: 'execute', status: 'pending' },
      { t: 'text', s: 'Found 3 skills.' },
    ]);
    expect(rounds).toHaveLength(1);
    expect(rounds[0].content).toBe('Let me look.\n');
    const [a, b] = rounds[0].calls;
    expect(a).toMatchObject({ name: 'shell', status: 'done', display: { output: 'skills\ncommands' } });
    expect(JSON.parse(a.arguments).path).toBe('ls -la /root/.claude/skills');
    expect(b).toMatchObject({ name: 'shell', status: 'running', statusText: 'waiting…' });
    expect(JSON.parse(b.arguments).path).toBe(cmd); // exactly the command, shown as text
    expect(b.result).toContain(cmd); // a long command is whole in the opened card
    expect(content).toBe('Found 3 skills.');
  });
  it('kinds map to the app\'s cards; unknown kinds are a generic tool; failures are errors', async () => {
    expect(acpCall({ title: 'Read a.js', kind: 'read', status: 'completed' }).name).toBe('read_file');
    expect(acpCall({ title: 'Edit a.js', kind: 'edit', status: 'failed' })).toMatchObject({ name: 'edit_file', status: 'error' });
    expect(acpCall({ title: 'https://x.dev', kind: 'fetch', status: 'in_progress' })).toMatchObject({ name: 'fetch_url', status: 'running' });
    expect(acpCall({ title: 'Think', kind: 'think' }).name).toBe('agent_tool');
  });
});

describe('an agent reply as text for another model', () => {
  it('what it said, and what it did in brackets – not tool calls', async () => {
    const { agentReplyText } = await import('../../src/acp.js');
    const t = agentReplyText([
      { t: 'text', s: 'Let me look.\n' },
      { t: 'tool', id: 't1', title: 'ls -la', kind: 'execute', status: 'completed', output: 'a\nb' },
      { t: 'tool', id: 't2', title: 'Edit main.py', kind: 'edit', status: 'failed' },
      { t: 'text', s: 'Done.' },
    ]);
    expect(t).toBe('Let me look.\n\n[Ran: ls -la]\n\n[Tool: Edit main.py – failed]\nDone.');
  });
});

describe('a chat back with a normal model after Claude Code (decision 342)', () => {
  it("its turn: the words, then its steps named as Claude Code's own – no inline tool markers to copy", async () => {
    const { agentTurnForModel } = await import('../../src/acp.js');
    const t = agentTurnForModel([
      { t: 'text', s: 'Let me look.' },
      { t: 'tool', id: 't1', title: 'ls -la', kind: 'execute', status: 'completed' },
      { t: 'tool', id: 't2', title: 'mcp__chronicle__location', kind: 'other', status: 'failed' },
      { t: 'text', s: 'Done.' },
    ]);
    expect(t).toBe("Let me look.\n\nDone.\n\n(Claude Code wrote this reply; its steps, done with its own tools – not yours: ran ls -la; mcp__chronicle__location (failed))");
    expect(t).not.toMatch(/\[(Tool|Ran):/);
    expect(agentTurnForModel([{ t: 'text', s: 'Only words.' }])).toBe('Only words.');
    // a long turn keeps its last steps: the latest edits are the ones that matter
    const many = agentTurnForModel(Array.from({ length: 20 }, (_, i) => ({ t: 'tool', title: `Read f${i}.js` })), 'Codex');
    expect(many).toMatch(/^\(Codex wrote this reply; its steps, done with its own tools – not yours: 4 earlier steps; Read f4\.js; .*Read f19\.js\)$/);
    expect(many).not.toContain('Read f3.js');
  });
  it("a call by Claude Code's name for a Chronicle tool runs that tool; one of its own tools is refused plainly", async () => {
    const { ccAliasName, ccToolRefusal } = await import('../../src/cctools.js');
    const has = (n) => ['location', 'shell'].includes(n);
    expect(ccAliasName('mcp__chronicle__location', has)).toBe('location');
    expect(ccAliasName('mcp__chronicle__calendar', has)).toBe('mcp__chronicle__calendar'); // not offered: stays, refused
    // in a chat that had Claude Code, a switched-off tool gets its own name: "calendar is switched off" is the answer
    expect(ccAliasName('mcp__chronicle__calendar', has, true)).toBe('calendar');
    expect(ccAliasName('mcp_myserver_tool', has)).toBe('mcp_myserver_tool');
    expect(ccToolRefusal('Bash', true)).toMatch(/^Bash is not one of your tools – it is Claude Code's.*do not ask the user to turn Bash on/);
    expect(ccToolRefusal('Bash', false)).not.toContain("Claude Code's");
    expect(ccToolRefusal('Bash', true, 'Codex')).toContain("it is Codex's, which wrote earlier replies");
    expect(ccToolRefusal('mcp__chronicle__calendar', true)).toMatch(/not one of your tools/);
    expect(ccToolRefusal('mcp__chronicle__calendar', false)).toBe(null); // no Claude Code here: the usual "switched off"
    expect(ccToolRefusal('write_file', true)).toBe(null);
  });
});
