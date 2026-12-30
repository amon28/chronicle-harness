// Shared by pccable*.test.js: the real scripts/pc-files.py --cable with a stand-in for adb (tests/fake-adb.py), and the phone's
// side of the network. Two test files run at once: each says with setShift where its phones' ports are on this machine.
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createServer, connect } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, chmodSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../../../src/pccable.js';
import { pcCall } from '../../../src/pcfiles.js';

let firstShift = 20000;
export const setShift = (n) => (firstShift = n);
export const SCRIPT = fileURLToPath(new URL('../../../scripts/pc-files.py', import.meta.url));
export const FAKE = fileURLToPath(new URL('../../fake-adb.py', import.meta.url));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (f, what, ms = 12000) => {
  const end = Date.now() + ms;
  for (let last; ; await sleep(25)) {
    try {
      const v = await f();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    if (Date.now() > end) throw new Error(`not reached: ${what} ${last || ''}`);
  }
};
export const freePort = () => new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
export const mac = (key, ...parts) => createHmac('sha256', key).update(parts.join('\n')).digest('hex');
export const PHONE = { serial: 'R5CX1', state: 'device', model: 'SM_S938B' };

export const procs = [];
export const worlds = [];
// below the ports the system hands out: while no adb runs, a try at one of those can reach another test, or connect to itself
let adbs = 0;
/** A computer: its own settings folder and adb server; the phone's ports are at `shift` on this machine. */
export async function computer({ devices = [PHONE], secret = 'the-secret-of-computer-one', shift = firstShift + (worlds.length % 40) * 100, share = null, script = SCRIPT } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cable-'));
  const root = share || mkdtempSync(join(tmpdir(), 'cable-share-'));
  if (!share) writeFileSync(join(root, 'a.txt'), 'one\n');
  const adbDir = join(dir, 'platform-tools');
  mkdirSync(adbDir);
  copyFileSync(FAKE, join(adbDir, 'adb'));
  chmodSync(join(adbDir, 'adb'), 0o755);
  const state = join(dir, 'state.json');
  const w = {
    dir, root, secret, shift, state, script, conf: join(dir, 'chronicle-pc'), adb: adbDir, out: '',
    env: { ...process.env, XDG_CONFIG_HOME: dir, HOME: dir, PC_FILES_TAILSCALE: '', PC_FILES_CABLE_POLL: '0.1', FAKE_ADB_STATE: state, FAKE_ADB_SHIFT: String(shift), ANDROID_ADB_SERVER_PORT: String(26000 + (firstShift % 100) * 20 + adbs++), ANDROID_HOME: '', ANDROID_SDK_ROOT: '' },
    set(v) {
      writeFileSync(state + '.new', JSON.stringify(Array.isArray(v) ? { devices: v } : v)); // swapped in whole
      renameSync(state + '.new', state);
    },
    adbLog: () => (existsSync(state + '.log') ? readFileSync(state + '.log', 'utf8') : ''),
    async start(...args) {
      const portFile = join(dir, 'port' + Math.random());
      const p = spawn('python3', [w.script, root, '--no-qr', '--write', '--host', '127.0.0.1', '--port', '0', '--port-file', portFile, '--secret-stdin', '--cable', '--adb', adbDir, ...args], { env: w.env });
      p.stdin.end(secret + '\n');
      p.stdout.on('data', (d) => (w.out += d));
      p.stderr.on('data', (d) => (w.out += d));
      procs.push(p);
      w.proc = p;
      await until(() => existsSync(portFile) && readFileSync(portFile, 'utf8'), 'pc-files started: ' + w.out);
      w.port = Number(readFileSync(portFile, 'utf8'));
      return w;
    },
    said: (re, ms) => until(() => re.test(w.out), `${re} in: ${w.out}`, ms).catch((e) => { throw new Error(e.message + '\n' + w.out); }),
    async end(sig = 'SIGTERM') {
      const gone = new Promise((ok) => w.proc.once('exit', ok));
      w.proc.kill(sig);
      await gone;
    },
    async adbStop() {
      const now = JSON.parse(readFileSync(state, 'utf8'));
      w.set({ ...now, dead: true });
      await until(() => new Promise((ok) => connect(Number(w.env.ANDROID_ADB_SERVER_PORT), '127.0.0.1').on('error', () => ok(true)).on('connect', function () { this.destroy(); ok(false); })), 'adb ended');
      w.set({ ...now, dead: false });
    },
    pc: () => ({ id: 'pc' + w.shift, name: 'Desk', url: 'http://127.0.0.1:9', secret, write: true }), // no Wi-Fi: nothing answers there
  };
  w.set(devices);
  worlds.push(w);
  return w;
}
/** The phone's network: its 127.0.0.1:8766… are the fake adb's rules. */
export function phone(w, { log = [] } = {}) {
  globalThis.__ocmPcHttp = async (url, { method, headers, body, timeoutMs, signal }) => {
    log.push({ url, auth: headers.Authorization || '', headers });
    const u = new URL(url);
    if (u.port >= 8766 && u.port <= 8773) u.port = String(Number(u.port) + w.shift);
    const limit = AbortSignal.timeout(timeoutMs || 30000);
    try {
      const r = await fetch(u, { method, headers, body, signal: signal ? AbortSignal.any([signal, limit]) : limit });
      return { status: r.status, headers: Object.fromEntries(r.headers), body: (await r.text()) + (r.ok ? '\n\n' : '\n') }; // what GoStreamPlugin.java and TextPieces.java make of an answer without a line end
    } catch (e) {
      throw new Error(limit.aborted ? 'Request timed out' : signal?.aborted ? 'Stopped' : String(e.cause?.code || e.message), { cause: e });
    }
  };
  globalThis.__ocmPcBackMs = 6000;
  return log;
}

/** The app's relay as the computer sees it (CableRelayTest.java tests the real one): proof, then an http answer. */
export function relay(secret, answer = 'HTTP/1.1 200 OK\r\n\r\nfrom the phone') {
  const conns = new Set();
  const srv = createServer((c) => {
    conns.add(c);
    c.on('close', () => conns.delete(c)).on('error', () => {});
    const mine = 'ab'.repeat(16);
    c.write(`CHRONICLE-RELAY 1 ${mine}\n`);
    let got = '';
    let ok = false;
    c.on('data', (d) => {
      got += d;
      if (!ok && got.includes('\n')) {
        const [theirs, proof] = got.split('\n')[0].split(' ');
        if (proof !== mac(secret, 'relay computer 1', mine, theirs, srv.address().port)) return c.destroy();
        c.write(`OK ${mac(secret, 'relay phone 1', mine, theirs, srv.address().port)}\n`);
        got = got.slice(got.indexOf('\n') + 1);
        ok = true;
      }
      if (ok && got.includes('\r\n\r\n')) c.end(answer);
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ port: srv.address().port, close: () => (srv.close(), conns.forEach((c) => c.destroy())) })));
}
export const OWN = { ProxyEnable: [4, 1], ProxyServer: [1, 'proxy.work:3128'], ProxyOverride: [1, '*.work'], AutoConfigURL: [1, 'http://proxy.work/x.pac'], Other: [1, 'stays'] };
export async function sharing(args = ['--windows-proxy'], own = OWN, w = null) {
  w ||= await computer();
  w.reg = join(w.dir, 'reg.json');
  writeFileSync(w.reg, JSON.stringify(own));
  w.env.PC_FILES_FAKE_REGISTRY = w.reg;
  w.now = () => JSON.parse(readFileSync(w.reg, 'utf8'));
  await w.start(...args);
  await w.said(/is on the cable/);
  w.relay = await relay(w.secret);
  phone(w);
  C.usbIs({ connected: true });
  w.me = w.pc();
  w.announce = (port) => pcCall(w.me, '/cable', { on: 8766, relay: port });
  return w;
}

/** After each test: nothing of it runs on. */
export function endAll() {
  delete globalThis.__ocmPcHttp;
  C.forgetCable();
  C.onWay(null);
  C.onAnew(null);
  for (const p of procs.splice(0)) p.kill('SIGKILL');
  for (const w of worlds) w.set({ devices: [], dead: true });
}
