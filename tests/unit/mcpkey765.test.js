// Decision 765: “Add” from the MCP registry asks for a server's key and puts it in front of its command; some servers want it in the
// address. A backup “without API keys” had both as they are. Now it has the server without the key, and this phone keeps its own.
import { beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const table = () => {
    const m = new Map();
    return { m, all: async () => [...m.values()], get: async (id) => m.get(id) ?? null, put: async (x) => void m.set(x.id, x), remove: async (id) => void m.delete(id), clear: async () => m.clear(), ids: async () => [...m.keys()], keys: async () => [...m.keys()] };
  };
  return { liveReplies: { remove: async () => {}, all: async () => [] }, mergeMark: { put: async () => {} }, vectors: { remove: async () => {} }, gitData: { remove: async () => {} }, kvMove: { keys: async () => [] }, conversations: table(), workspaces: table(), art: { ...table(), read: async () => null }, pics: { keys: async () => [], get: async () => null } };
});
vi.mock('../../src/store.js', () => db);

import { strFromU8, unzipSync } from 'fflate';
import { fakeFs } from './helpers/fakefs.js';
import { applyBackup, buildBackup, readBackup } from '../../src/backup.js';
import { serverFrom } from '../../src/mcpregistry.js';
import { withoutKeysIn } from '../../src/secretsout.js';

const KEY = 'alex-made-up-key';
const hit = { name: 'io.example/weather', title: 'Weather', options: [] };
const settings = () => ({
  personas: [],
  providers: [],
  mcpServers: [
    serverFrom(hit, { kind: 'npm', command: 'npx -y weather-mcp@1.2.0', env: [{ name: 'WEATHER_API_KEY', secret: true, required: true }, { name: 'REGION' }] }, { WEATHER_API_KEY: KEY, REGION: 'eu west' }, { id: 'm1', secret: 'b1' }),
    { id: 'm2', name: 'Search', url: `https://mcp.example.com/mcp?api_key=${KEY}&lang=en` },
    { id: 'm3', name: 'Options', transport: 'stdio', command: `npx -y some-server --api-key ${KEY} --port 80`, bridgeSecret: 'b3' },
    { id: 'm4', name: 'Files', transport: 'stdio', command: 'npx -y @modelcontextprotocol/server-filesystem /root/my-notes', bridgeSecret: 'b4' },
  ],
});
beforeEach(() => {
  globalThis.__ocmFiles = fakeFs();
  for (const t of [db.conversations, db.workspaces]) t.m.clear();
});

it('a backup without keys has none in a command or an address, and the rest of them as it is', async () => {
  expect(settings().mcpServers[0].command).toContain(KEY); // where the app itself puts it
  const { zip } = await buildBackup(settings());
  const all = Object.values(unzipSync(zip)).map((b) => strFromU8(b)).join('\n');
  expect(all).not.toContain(KEY);
  const [a, b, c, d] = readBackup(zip).data.settings.mcpServers;
  expect(a.command).toContain('WEATHER_API_KEY=… ');
  expect(a.command).toContain("REGION='eu west' npx -y weather-mcp@1.2.0");
  expect(b.url).toBe('https://mcp.example.com/mcp?api_key=…&lang=en');
  expect(c.command).toBe('npx -y some-server --api-key … --port 80');
  expect(d.command).toBe(settings().mcpServers[3].command);
});

it('the ways a key is written in a command', () => {
  const bare = withoutKeysIn;
  for (const c of [`sh -c "API_KEY=${KEY} npx x"`, `env API_KEY=${KEY} npx x`, `docker run -e API_TOKEN=${KEY} x`, `npx x --apiKey=${KEY}`, `npx mcp-remote https://x.example/sse --header "Authorization: Bearer ${KEY}"`, `uvx pg postgresql://alex:${KEY}@db/x`]) expect(bare(c), c).not.toContain(KEY);
  for (const c of ['node /root/projects/2026-12-30-my-server/index.js --port 80', 'LANG=en uvx mcp-server-git --repository /root/app']) expect(bare(c)).toBe(c);
  expect(bare(bare(settings().mcpServers[0].command))).toBe(bare(settings().mcpServers[0].command));
});

it('put back on this phone, the servers have their keys again; one that was changed since is as in the backup', async () => {
  const { zip } = await buildBackup(settings());
  for (const mode of ['replace', 'merge']) {
    const { settings: s } = await applyBackup(readBackup(zip), mode, settings());
    expect(s.mcpServers.map((m) => m.command || m.url)).toEqual(settings().mcpServers.map((m) => m.command || m.url));
  }
  const now = settings();
  now.mcpServers[1].url = `https://elsewhere.example.com/mcp?api_key=${KEY}`;
  const { settings: s } = await applyBackup(readBackup(zip), 'replace', now);
  expect(s.mcpServers[1].url).toBe('https://mcp.example.com/mcp?api_key=…&lang=en'); // the key of one address is not sent to another
});

it('a backup with the keys has them', async () => {
  const { zip } = await buildBackup(settings(), { includeKeys: true });
  expect(readBackup(zip).data.settings.mcpServers.map((m) => m.command || m.url)).toEqual(settings().mcpServers.map((m) => m.command || m.url));
});
