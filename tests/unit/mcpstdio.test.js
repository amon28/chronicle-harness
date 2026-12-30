import { describe, expect, it } from 'vitest';
import { bridgePort, ensureBridge, oldBridgePort, stopBridge } from '../../src/mcpstdio.js';

// decision 469: a stdio MCP server's bridge listens below Linux's range for outgoing connections (32768–60999)
describe('the stdio MCP bridge port', () => {
  it('is stable per server, in 19100–19899, and the one it had before is known', () => {
    const ids = ['mcp_1', 'mcp_abc', 'x', 'a-long-server-id-with-dashes', ''];
    for (const id of ids) {
      const p = bridgePort({ id });
      expect(p).toBeGreaterThanOrEqual(19100);
      expect(p).toBeLessThan(19900);
      expect(p).toBeLessThan(32768);
      expect(bridgePort({ id })).toBe(p);
      expect(oldBridgePort({ id })).toBe(p + 20000);
    }
  });
  it('stops a bridge on the old port too when it starts one', async () => {
    const server = { id: 'mcp_1', name: 'Files', command: 'python3 s.py', bridgeSecret: 's3cret' };
    const cmds = [];
    globalThis.__ocmShell = {};
    const run = ensureBridge(server, { exec: async (c) => (cmds.push(c), { output: '' }), wait: 50 });
    await expect(run).rejects.toThrow(/did not start/);
    delete globalThis.__ocmShell;
    const start = cmds[0];
    expect(start).toContain(`mcp-bridge --port ${bridgePort(server)} `);
    expect(start).toContain(`pkill -f 'mcp-bridge --port ${bridgePort(server)} '`);
    expect(start).toContain(`pkill -f 'mcp-bridge --port ${oldBridgePort(server)} '`);
  });
});

describe('a stdio server removed or switched off (decision 505)', () => {
  it('stops the bridge this run started, and does not start Linux for one it never started', async () => {
    const server = { id: 'mcp_stop', name: 'Files', transport: 'stdio', command: 'python3 s.py', bridgeSecret: 's' };
    const cmds = [];
    const exec = async (c) => (cmds.push(c), { output: '' });
    await stopBridge(server, { exec });
    expect(cmds).toEqual([]); // never started here
    globalThis.__ocmShell = {};
    await ensureBridge(server, { exec, wait: 50 }).catch(() => {});
    delete globalThis.__ocmShell;
    cmds.length = 0;
    await stopBridge(server, { exec });
    expect(cmds[0]).toContain(`pkill -f 'mcp-bridge --port ${bridgePort(server)} '`);
    cmds.length = 0;
    await stopBridge(server, { exec });
    expect(cmds).toEqual([]); // once
  });
  it('stops one that still ran when the app was opened again (decision 723)', async () => {
    const server = { id: 'mcp_still', name: 'Files', transport: 'stdio', command: 'python3 s.py', bridgeSecret: 's' };
    const real = globalThis.fetch;
    globalThis.fetch = async () => new Response('{}', { status: 200 });
    const cmds = [];
    const exec = async (c) => (cmds.push(c), { output: '' });
    try {
      await ensureBridge(server, { exec });
      expect(cmds).toEqual([]); // it runs already
      await stopBridge(server, { exec });
      expect(cmds[0]).toContain(`pkill -f 'mcp-bridge --port ${bridgePort(server)} '`);
    } finally {
      globalThis.fetch = real;
    }
  });
  it('one whose command was changed while it was starting is started with the new command', async () => {
    const server = { id: 'mcp_edit', name: 'Files', transport: 'stdio', command: 'python3 old.py', bridgeSecret: 's' };
    const real = globalThis.fetch;
    const cmds = [];
    let running = '';
    globalThis.fetch = async (u, o) => new Response('{}', { status: !running ? 500 : o.headers.Authorization === `Bearer ${running}` ? 200 : 401 });
    const exec = async (c) => {
      cmds.push(c);
      await new Promise((r) => setTimeout(r, 20));
      running = /--secret '([^']+)'/.exec(c)?.[1] || running;
      return { output: '' };
    };
    globalThis.__ocmShell = {};
    try {
      const one = ensureBridge(server, { exec, wait: 50 });
      await new Promise((r) => setTimeout(r, 5));
      Object.assign(server, { command: 'python3 new.py', bridgeSecret: 't' });
      await ensureBridge(server, { exec, wait: 50 });
      await one.catch(() => {});
      expect(cmds.filter((c) => c.includes('new.py')).length).toBe(1);
      expect(running).toBe('t');
    } finally {
      globalThis.fetch = real;
      delete globalThis.__ocmShell;
    }
  });
});
