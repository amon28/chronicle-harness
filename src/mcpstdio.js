/**
 * stdio MCP servers ("npx -y @modelcontextprotocol/server-…", "uvx mcp-server-…", "python3 server.py") run in the
 * app's Linux behind mcp-bridge (src/toolkit/mcp-bridge), which serves them as Streamable HTTP on 127.0.0.1 with a
 * per-server secret. The normal MCP client then talks to that address, so caching, tool lists and calls are shared.
 */
import { ensureCmd, pkgInstall } from './pkg.js';
import { canUseShell, ensureShellToolkit, runShell } from './shell.js';
import { httpRequest } from './api.js';

export const isStdio = (s) => s?.transport === 'stdio';
const portHash = (server) => {
  let h = 0;
  for (const c of String(server.id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 800;
};
/**
 * A port per server, stable across restarts: 19100–19899. Below Linux's range for outgoing connections (32768–60999,
 * decision 469): there any connection may hold the port, and the bridge then cannot listen. It was 39100–39899.
 */
export const bridgePort = (server) => 19100 + portHash(server);
/** Where an app before decision 469 started it: stopped too, so an update leaves no bridge running there. */
export const oldBridgePort = (server) => 39100 + portHash(server);
export const bridgeUrl = (server) => `http://127.0.0.1:${bridgePort(server)}/mcp`;
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

/** What the command needs installed in Linux first (Debian or Alpine, decision 190). */
export function needs(command) {
  const c = String(command || '').trim().split(/\s+/)[0];
  if (/^(npx|node|npm|pnpm)$/.test(c)) return ensureCmd('node', { apt: 'nodejs npm', apk: 'nodejs npm' });
  // Debian has no uv package: pip puts it in /usr/local/bin
  if (/^(uvx|uv)$/.test(c)) return `{ command -v uvx >/dev/null 2>&1 || { command -v apt-get >/dev/null 2>&1 && ${pkgInstall({ apt: 'python3-pip', apk: 'py3-pip' })} && pip3 install -q --break-system-packages uv >/dev/null 2>&1; } || apk add --no-cache uv >/dev/null 2>&1; }`;
  return '';
}

/** The shell command that starts the bridge in the background (detached, logging to /tmp). */
export function startCommand(server) {
  const log = `/tmp/mcp-${String(server.id).replace(/[^\w-]/g, '')}.log`;
  return [
    ensureCmd('python3', { apt: 'python3', apk: 'python3' }),
    needs(server.command),
    `setsid nohup mcp-bridge --port ${bridgePort(server)} --secret ${q(server.bridgeSecret)} ${server.cwd ? `--cwd ${q(server.cwd)} ` : ''}-- sh -c ${q(server.command)} > ${log} 2>&1 < /dev/null &`,
    'echo started',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function health(server) {
  try {
    const r = await httpRequest(bridgeUrl(server).replace(/\/mcp$/, '/health'), { method: 'GET', headers: { Authorization: `Bearer ${server.bridgeSecret}` }, timeoutMs: 3000 });
    return r.status === 200 ? 'up' : r.status === 503 ? 'exited' : r.status === 401 ? 'other' : 'down';
  } catch {
    return 'down';
  }
}

const starting = new Map();
const started = new Set(); // servers whose bridge this run of the app started (decision 505) or found running
const killCmd = (server) => [bridgePort(server), oldBridgePort(server)].map((p) => `pkill -f ${q(`mcp-bridge --port ${p} `)} 2>/dev/null`).join('; ') + '; true';
/**
 * A stdio server removed or switched off (decision 505): its bridge and program were left running in Linux. Stopped
 * when this run of the app started or used it – Linux is not started just for this.
 */
export async function stopBridge(server, { exec = runShell } = {}) {
  if (!isStdio(server) || !started.has(server.id)) return;
  started.delete(server.id);
  await exec(killCmd(server), { id: 'mcp', timeoutMs: 15000 }).catch(() => {});
}
/** Make sure the bridge for this server is up (start it, or start it again after the app or the server stopped). */
export function ensureBridge(server, { exec = runShell, wait = 60000 } = {}) {
  const as = JSON.stringify([server.command, server.bridgeSecret]);
  const now = starting.get(server.id);
  if (now?.as === as) return now.job;
  const job = (async () => {
    await now?.job.catch(() => {}); // its command was changed while it was starting (decision 723)
    if ((await health(server)) === 'up') return void started.add(server.id); // from before the app was opened again: it is stopped like the others (723)
    if (!globalThis.__ocmShell && !canUseShell()) throw new Error(`${server.name}: stdio servers need the built-in Linux (Settings › Connections › Linux terminal)`);
    await ensureShellToolkit('mcp').catch(() => {});
    started.add(server.id);
    await exec(`${killCmd(server)}\n${startCommand(server)}`, { id: 'mcp', timeoutMs: 300000 });
    const until = Date.now() + wait;
    for (;;) {
      const h = await health(server);
      if (h === 'up') return;
      if (h === 'exited' || h === 'other' || Date.now() > until) {
        const log = await exec(`tail -n 15 /tmp/mcp-${String(server.id).replace(/[^\w-]/g, '')}.log 2>/dev/null`, { id: 'mcp', timeoutMs: 10000 }).catch(() => ({ output: '' }));
        throw new Error(`${server.name}: the server did not start${log?.output ? `:\n${String(log.output).slice(-800)}` : ''}`);
      }
      await new Promise((r) => setTimeout(r, 700));
    }
  })().finally(() => starting.get(server.id)?.job === job && starting.delete(server.id));
  starting.set(server.id, { as, job });
  return job;
}
