import { describe, it, expect, beforeEach } from 'vitest';
import { runMcpManageTool, masked, maskedForList } from '../../src/mcpmanage.js';
import { isWriteCall } from '../../src/planmode.js';

// Decision 213: the assistant manages the user's MCP servers – every change after the user's OK, never a secret.
let settings, asked, answer, tools, reg, reloaded, shell;
const ctx = () => ({
  ask: async (q, opts) => (asked.push(q), answer ?? opts[0]),
  reloadTools: async () => reloaded++,
  mcpManage: {
    settings: () => settings,
    commit: () => {},
    listTools: async (sv) => {
      if (sv.url?.includes('needs-auth')) throw Object.assign(new Error('401'), { needsAuth: true });
      return tools;
    },
    search: async () => reg,
    canShell: () => shell,
    uid: () => 'abcdef1234567890',
  },
});
const call = (a) => runMcpManageTool('manage_mcp', a, ctx());
beforeEach(() => {
  settings = { mcpServers: [{ id: 'mcp_1', name: 'notes', url: 'https://notes.example/mcp?api_key=SECRET', token: 'tk_9f8e7d', enabled: true, toolCount: 3, disabledTools: ['wipe'] }] };
  asked = [];
  answer = null;
  reloaded = 0;
  shell = true;
  tools = [{ name: 'read', annotations: { readOnlyHint: true } }, { name: 'write' }, { name: 'wipe', annotations: { destructiveHint: true } }];
  reg = [
    { name: 'io.github.acme/weather', title: 'Weather', publisher: 'io.github.acme', description: 'Forecasts', options: [{ kind: 'remote', url: 'https://weather.example/mcp', headers: [{ name: 'X-Units', required: false, secret: false }] }, { kind: 'npm', command: 'npx -y acme-weather', env: [] }] },
    { name: 'io.github.acme/mail', title: 'Mail', description: 'Email', options: [{ kind: 'remote', url: 'https://mail.example/mcp', headers: [{ name: 'Authorization', required: true, secret: true }] }] },
  ];
});

describe('manage_mcp while you change the servers yourself (decision 723)', () => {
  // Settings puts another list in place when a server is removed, and adds to it
  const meanwhile = (go) => runMcpManageTool('manage_mcp', go.args, { ...ctx(), ask: async (q, opts) => (go.change(), opts[0]) });
  const other = { id: 'mcp_2', name: 'other', url: 'https://other.example/mcp' };
  const ids = () => settings.mcpServers.map((x) => x.name);
  it('adds to the list as it is then', async () => {
    settings.mcpServers.push(other);
    await meanwhile({ args: { action: 'add', name: 'new', url: 'https://new.example/mcp' }, change: () => (settings.mcpServers = settings.mcpServers.filter((x) => x !== other)) });
    expect(ids()).toEqual(['notes', 'new']);
  });
  it('removes from the list as it is then', async () => {
    settings.mcpServers.push(other);
    await meanwhile({ args: { action: 'remove', name: 'other' }, change: () => (settings.mcpServers = settings.mcpServers.filter((x) => x.name !== 'notes')) });
    expect(ids()).toEqual([]);
  });
  it('does not say it changed a server that is gone by then', async () => {
    await expect(meanwhile({ args: { action: 'disable', name: 'notes' }, change: () => (settings.mcpServers = []) })).rejects.toThrow(/removed meanwhile/);
  });
});

describe('manage_mcp', () => {
  it('list shows each server without its secrets', async () => {
    const r = await call({ action: 'list' });
    expect(r.result).toMatch(/notes – on – 🌐 https:\/\/notes\.example\/mcp\?api_key=… · 2\/3 tools on · has a token\/headers/);
    expect(r.result).not.toContain('SECRET');
    expect(r.result).not.toContain('tk_9f8e7d');
    expect(masked("GITHUB_TOKEN='ghp_x' npx -y srv")).toBe('GITHUB_TOKEN=… npx -y srv');
    expect(masked('https://u:p@h.example/x')).toBe('https://…@h.example/x');
  });
  it('list hides a key in a command option, a header or the path, and leaves names readable (decision 602)', async () => {
    const hide = (s) => maskedForList(s);
    expect(hide('npx -y srv --api-key sk-LEAK1')).toBe('npx -y srv --api-key …');
    expect(hide('npx srv --token=LEAK2 --port 80')).toBe('npx srv --token=… --port 80');
    expect(hide('npx srv --auth --port 80')).toBe('npx srv --auth --port 80');
    expect(hide('npx mcp-remote https://h.example/mcp --header "Authorization: Bearer LEAK3" -H \'X-Api-Key: LEAK4\'')).toBe('npx mcp-remote https://h.example/mcp --header … -H …');
    expect(hide('srv Bearer LEAK5')).toBe('srv Bearer …');
    expect(hide('https://mcp.example.com/api/mcp/s/NjY3ZTk4ZWUtN2FhMC00/mcp')).toBe('https://mcp.example.com/api/mcp/s/…/mcp');
    expect(hide('https://h.example/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d/sse')).toBe('https://h.example/…/sse');
    for (const s of ['npx -y @modelcontextprotocol/server-postgresql@0.6.2 /workspace/base64files', 'https://a1b2c3d4e5.execute-api.eu-central-1.example.com/mcp', 'uvx mcp-server-time --local-timezone=Europe/Amsterdam']) expect(hide(s)).toBe(s);
    settings.mcpServers[0] = { id: 'mcp_1', name: 'notes', transport: 'stdio', command: 'npx -y srv --api-key sk-LEAK1' };
    expect((await call({ action: 'list' })).result).not.toContain('LEAK');
    // the question shows all of what will run
    await call({ action: 'add', name: 'other', command: 'npx -y other --token "$(cat /root/x)"' });
    expect(asked[0]).toContain('$(cat /root/x)');
  });
  it('add by url: asked first, switched on, connected, tools reloaded', async () => {
    const r = await call({ action: 'add', url: 'https://tools.example/mcp', name: 'tools' });
    expect(asked[0]).toMatch(/Add the MCP server “tools” – a remote server at https:\/\/tools\.example\/mcp\?[\s\S]*Add only servers you trust/);
    expect(settings.mcpServers.at(-1)).toMatchObject({ name: 'tools', url: 'https://tools.example/mcp', enabled: true, toolCount: 3 });
    expect(r.result).toMatch(/Connected: 3 tools[\s\S]*mcp_tools_<tool>/);
    expect(reloaded).toBe(1);
  });
  it('a command server says what it runs; without Linux it is refused', async () => {
    await call({ action: 'add', command: 'npx -y @modelcontextprotocol/server-memory' });
    expect(asked[0]).toMatch(/⚠ It runs this program in the built-in Linux[\s\S]*server-memory/);
    expect(settings.mcpServers.at(-1)).toMatchObject({ name: 'memory', transport: 'stdio' });
    shell = false;
    await expect(call({ action: 'add', command: 'npx -y other' })).rejects.toThrow(/built-in Linux, which is not set up/);
  });
  it('no: nothing is added', async () => {
    answer = 'Not now';
    const r = await call({ action: 'add', url: 'https://x.example/mcp' });
    expect(r.ok).toBe(false);
    expect(settings.mcpServers).toHaveLength(1);
  });
  it('from the registry: a non-secret value is taken, a server needing a secret is left to the user', async () => {
    const w = await call({ action: 'add', registry: 'io.github.acme/weather', values: { 'X-Units': 'metric', units: 'C' } });
    expect(w.result).toMatch(/Values not used: units \(not one of its settings: X-Units\)\./); // decision 529
    expect(settings.mcpServers.at(-1)).toMatchObject({ name: 'Weather', url: 'https://weather.example/mcp', headers: 'X-Units: metric', registry: 'io.github.acme/weather' });
    const r = await call({ action: 'add', registry: 'io.github.acme/mail' });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/needs Authorization, which is a secret – those are the user's to enter. Ask them to add it in Settings › Connections › MCP servers › Find a server in the MCP registry/);
    expect(settings.mcpServers.some((x) => x.name === 'Mail')).toBe(false);
    const s = await call({ action: 'search', query: 'mail' });
    expect(s.result).toMatch(/Authorization \(secret – the user enters it\)/);
  });
  it('the same name twice is refused', async () => {
    await expect(call({ action: 'add', url: 'https://n.example/mcp', name: 'Notes' })).rejects.toThrow(/already a server called Notes/);
  });
  it('test lists the tools with their labels; a server that needs a sign-in says where', async () => {
    const r = await call({ action: 'test', name: 'notes' });
    expect(r.result).toMatch(/✓ read · read-only/);
    expect(r.result).toMatch(/✗ wipe ⚠ can delete/);
    settings.mcpServers[0].url = 'https://needs-auth.example/mcp';
    const a = await call({ action: 'test', name: 'notes' });
    expect(a.ok).toBe(false);
    expect(a.result).toMatch(/needs a sign-in: ask the user to open Settings › Connections › MCP servers and tap Sign in/);
  });
  it('set_tools, disable, trust and remove, each after an OK', async () => {
    await call({ action: 'set_tools', name: 'notes', disable_tools: ['write'], enable_tools: ['wipe'] });
    expect(settings.mcpServers[0].disabledTools).toEqual(['write']);
    await expect(call({ action: 'set_tools', name: 'notes', disable_tools: ['nope'] })).rejects.toThrow(/has no tool nope/);
    await call({ action: 'disable', name: 'notes' });
    expect(settings.mcpServers[0].enabled).toBe(false);
    await call({ action: 'trust', name: 'notes', trusted: true });
    expect(settings.mcpServers[0].trusted).toBe(true);
    await call({ action: 'remove', name: 'notes' });
    expect(settings.mcpServers).toEqual([]);
    expect(asked).toHaveLength(4);
  });
  it('plan mode: reading is allowed, changing is not', () => {
    expect(isWriteCall('manage_mcp', { action: 'search', query: 'x' })).toBe(false);
    expect(isWriteCall('manage_mcp', { action: 'add', url: 'https://x' })).toBe(true);
  });
});

describe('manage_mcp from an agent in the phone’s Linux (decision 608)', () => {
  const agentCall = (a, over = {}) => {
    const c = ctx();
    delete c.reloadTools;
    c.mcpManage.agent = { serverName: (sv) => sv.name, all: false, ...over };
    return runMcpManageTool('manage_mcp', a, c);
  };
  it('asks as always, and says the change counts from the next message', async () => {
    const r = await agentCall({ action: 'add', name: 'weather', url: 'https://weather.example/mcp' });
    expect(asked).toHaveLength(1);
    expect(r.result).toContain('usable from the user’s next message as mcp__weather__<tool>');
    expect(r.result).not.toContain('offered now');
    for (const a of [{ action: 'disable', name: 'notes' }, { action: 'enable', name: 'notes' }, { action: 'set_tools', name: 'notes', disable_tools: ['write'] }, { action: 'remove', name: 'notes' }]) expect((await agentCall(a)).result).toContain('next message');
    expect(asked).toHaveLength(5);
  });
  it('a no changes nothing', async () => {
    answer = 'Not now';
    expect((await agentCall({ action: 'remove', name: 'notes' })).ok).toBe(false);
    expect(settings.mcpServers).toHaveLength(1);
  });
  it('says that Antigravity and Codex get a server whole or not at all', async () => {
    expect((await agentCall({ action: 'set_tools', name: 'notes', disable_tools: ['write'] }, { all: true })).result).toContain('none of its tools reach you');
  });
});
