// The real scripts/pc-files.py on a folder of its own, with its own settings folder (pcput735, pcthin737).
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCRIPT = fileURLToPath(new URL('../../../scripts/pc-files.py', import.meta.url));
export const SECRET = 'a-secret-of-some-length';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (f, what, ms = 10000) => {
  for (const end = Date.now() + ms; ; await sleep(25)) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`not reached: ${what}`);
  }
};
/** httpRequest, played with fetch. */
export const http = async (url, { method = 'GET', headers = {}, body = null, signal } = {}) => {
  const r = await fetch(url, { method, headers, body, signal });
  return { status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() };
};

const running = new Set();
/** args: beside the shared folder "proj"; limit: no file may get bigger than this many KB. conf: an earlier one's settings folder. */
export async function computer({ args = ['--write'], env = {}, limit = 0, dir = mkdtempSync(join(tmpdir(), 'pcreal-')), secret = SECRET, script = SCRIPT } = {}) {
  const share = join(dir, 'share');
  mkdirSync(share, { recursive: true });
  const portFile = join(dir, `port-${Date.now()}`);
  const words = [script, `proj=${share}`, '--host', '127.0.0.1', '--port', '0', '--port-file', portFile, '--secret-stdin', '--no-qr', ...args];
  const p = spawn(limit ? 'bash' : 'python3', limit ? ['-c', `ulimit -f ${limit}; exec python3 "$@"`, 'x', ...words] : words, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, XDG_CONFIG_HOME: join(dir, 'conf'), ...env } });
  running.add(p);
  p.stdin.end(secret + '\n');
  const w = { dir, share, proc: p, out: '', conf: join(dir, 'conf', 'chronicle-pc') };
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (w.out += d));
  await until(() => existsSync(portFile) && readFileSync(portFile, 'utf8'), `pc-files.py did not start: ${w.out}`);
  w.port = Number(readFileSync(portFile, 'utf8'));
  w.pc = { id: `pc${w.port}`, name: 'Desk', url: `http://127.0.0.1:${w.port}`, secret, write: args.some((a) => a !== '--dotfiles'), folders: ['proj'] };
  w.end = (how = 'SIGTERM') => new Promise((ok) => (running.delete(p), p.exitCode === null && !p.killed ? (p.once('exit', ok), p.kill(how)) : ok()));
  w.files = (d = share) => readdirSync(d).sort();
  w.notes = (n = 'incoming') => (existsSync(join(w.conf, n)) ? readdirSync(join(w.conf, n)) : []);
  return w;
}
export const endAll = () => Promise.all([...running].map((p) => new Promise((ok) => (running.delete(p), p.once('exit', ok), p.kill('SIGKILL')))));
