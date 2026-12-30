// What the review of the USB cable found (decision 693), each as it happened: with the real scripts/pc-files.py, a stand-in for adb
// and the app's own src/pccable.js + src/pcfiles.js. A file of its own, so that it runs beside pccable.test.js.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, chmodSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';

vi.mock('../../src/api.js', () => ({ httpRequest: () => Promise.reject(new Error('not in this test')) }));
const { pcCall, pcHealth, runPcTool } = await import('../../src/pcfiles.js');
const C = await import('../../src/pccable.js');
const { SCRIPT, PHONE, OWN, computer, endAll, freePort, phone, procs, relay, setShift, sharing, sleep, until } = await import('./helpers/cable.js');
setShift(10050);
afterEach(endAll);

const shell = (pc, command) => runPcTool('pc_shell', { command }, { settings: { pcFiles: [pc] }, workspace: { files: {} }, phone: { mode: () => 'auto' } });
const rules = (w) => w.adbLog().split('norebind').length - 1;

describe('a command and a connection that breaks', () => {
  it('connections that the phone lets go write nothing on the computer', async () => {
    const w = await (await computer()).start();
    for (let i = 0; i < 5; i++)
      await new Promise((ok) => {
        const c = net.connect(w.port, '127.0.0.1', () => (c.write('GET /health HTTP/1.1\r\n'), c.resetAndDestroy()));
        c.on('error', () => {}).on('close', ok);
      });
    await sleep(500);
    expect(w.out).not.toMatch(/Traceback|Exception/);
  }, 20000);

  it('pc-files is started again while it runs: it is not run a second time, and the assistant is told', async () => {
    const w = await (await computer()).start('--full');
    await w.said(/is on the cable/);
    phone(w);
    C.usbIs({ connected: true });
    const pc = { ...w.pc(), full: true };
    await pcHealth(pc);
    const p = shell(pc, `echo started >> ${w.dir}/runs.txt; sleep 4; echo done >> ${w.dir}/runs.txt`).catch((e) => ({ result: e.message }));
    await until(() => existsSync(join(w.dir, 'runs.txt')), 'it runs');
    await w.end();
    await w.start('--full');
    expect(String((await p).result)).toMatch(/was started before pc-files was started again.*not run a second time/);
    await until(() => readFileSync(join(w.dir, 'runs.txt'), 'utf8').includes('done'), 'it ran to its end');
    await sleep(300);
    expect(readFileSync(join(w.dir, 'runs.txt'), 'utf8')).toBe('started\ndone\n');
  }, 40000);

  it('pulled, and no other way to it: says that the command may still run, and as which job', async () => {
    const w = await (await computer()).start('--full');
    await w.said(/is on the cable/);
    phone(w);
    globalThis.__ocmPcBackMs = 1000;
    C.usbIs({ connected: true });
    const pc = { ...w.pc(), full: true };
    await pcHealth(pc);
    const p = pcCall(pc, '/exec', { command: `echo x > ${w.dir}/ran; sleep 2`, job: 'jabcdef77', wait: 20 }, { timeoutMs: 60000, running: true, job: 'jabcdef77' });
    p.catch(() => {});
    await until(() => existsSync(join(w.dir, 'ran')), 'it runs');
    w.set([]);
    await expect(p).rejects.toThrow(/lost while the command ran.*as job jabcdef77.*do not run it again before looking/);
    // nothing was sent at all: not said then
    await expect(pcCall(pc, '/exec', { command: 'true', job: 'jabcdef78' }, { running: true, job: 'jabcdef78' })).rejects.toThrow(/Desk did not answer/);
  }, 30000);

  it('without a cable, a computer that takes long to say who it is gets its time; one that is off is not “still running it”', async () => {
    const w = await (await computer({ devices: [] })).start('--full');
    phone(w);
    const http = globalThis.__ocmPcHttp;
    globalThis.__ocmPcHttp = async (url, o) => {
      if (url.includes('/hello')) {
        if (o.timeoutMs < 6000) throw (await sleep(50), new Error('Request timed out'));
        await sleep(200);
      }
      return http(url, o);
    };
    const pc = { ...w.pc(), url: `http://127.0.0.1:${w.port}`, full: true };
    expect((await pcCall(pc, '/exec', { command: 'echo hi', job: 'jabcdef79' }, { timeoutMs: 60000, running: true, job: 'jabcdef79' })).stdout).toBe('hi\n');
    globalThis.__ocmPcHttp = async () => {
      throw new Error('Request timed out');
    };
    C.forgetCable();
    const e = await pcCall({ ...pc, id: 'off' }, '/exec', { command: 'echo hi', job: 'jabcdef80' }, { timeoutMs: 60000, running: true, job: 'jabcdef80' }).catch((x) => x);
    expect(e.message).toMatch(/Desk did not answer/);
    expect(e.message).not.toMatch(/still be running/);
  }, 20000);

  it('USB tethering to a computer that is not yours does not hold up requests over Wi-Fi', async () => {
    const w = await (await computer({ devices: [] })).start();
    phone(w);
    const pc = { ...w.pc(), url: `http://127.0.0.1:${w.port}` };
    let scans = 0;
    C.usbIs({ connected: true, nets: ['rndis0 192.168.42.129'], scan: async () => (scans++, await sleep(2500), []) });
    for (let i = 0; i < 4; i++) {
      const at = Date.now();
      await pcHealth(pc);
      expect(Date.now() - at).toBeLessThan(1500);
    }
    await until(() => scans === 1, 'looked for beside them');
  }, 20000);
});

describe('the ports on the phone', () => {
  it('questions to adb that go wrong use up no port; app and computer name the same one', async () => {
    const w = await (await computer()).start();
    await w.said(/is on the cable/);
    for (const n of ['a', 'b', 'c']) {
      w.set({ devices: [PHONE], fail: n });
      await sleep(900); // the rule is looked at again every three rounds
    }
    phone(w);
    C.usbIs({ connected: true });
    const pc = w.pc();
    expect((await pcCall(pc, '/cable', {})).on).toBe(8766);
    expect(w.out).toMatch(/adb answered: protocol fault/);
    expect(rules(w)).toBe(1);
  }, 30000);

  it('killed and started again on the same port: the old rule goes, no port is lost', async () => {
    const w = await computer();
    const port = String(await freePort());
    await w.start('--port', port);
    await w.said(/is on the cable/);
    await w.end('SIGKILL');
    w.out = '';
    await w.start('--port', port);
    await w.said(/is on the cable/);
    expect(w.adbLog()).toContain('killforward:tcp:8766');
    expect(w.adbLog()).not.toContain('norebind:tcp:8767');
  }, 30000);

  it('adb that cannot start is said once, also when it worked before', async () => {
    const w = await computer();
    w.set({ devices: [PHONE], nostart: true });
    await w.start();
    await w.said(/could not be started: it ended with code 1/);
    w.set({ devices: [PHONE] });
    await w.said(/is on the cable/);
    w.set({ devices: [PHONE], dead: true, nostart: true });
    await until(() => w.out.split('could not be started').length === 3, 'said again');
    await sleep(1500);
    expect(w.out.split('\n').filter((l) => l.startsWith('cable:') && l.includes('adb')).length).toBeLessThanOrEqual(4);
  }, 30000);

  it('--cable-check and --pair-cable know a copy that was started by hand', async () => {
    const w = await (await computer()).start();
    await w.said(/is on the cable/);
    const run = (a) => spawnSync('python3', [SCRIPT, a, '--adb', w.adb], { env: w.env, encoding: 'utf8' });
    expect(run('--cable-check').stdout).toMatch(new RegExp(`pc-files: A copy that was started by hand is on the cable \\(port ${w.port}\\)`));
    expect(run('--pair-cable').stderr).toMatch(/started by hand.*--pair-cable added/);
  }, 20000);

  it('--autostart --cable --write without folders: what is given now counts, the rest is as saved', async () => {
    const w = await computer();
    const bin = join(w.dir, 'bin');
    mkdirSync(bin);
    mkdirSync(w.conf);
    writeFileSync(join(bin, 'systemctl'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, 'systemctl'), 0o755);
    const conf = join(w.conf, 'config.json');
    writeFileSync(conf, JSON.stringify({ folders: { x: w.root }, write: false, dotfiles: true, full: false, host: '127.0.0.1', port: 18990, secret: w.secret }));
    const r = spawnSync('python3', [SCRIPT, '--autostart', '--cable', '--write', '--port', '18991', '--no-qr'], { env: { ...w.env, PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(conf, 'utf8'))).toMatchObject({ write: true, dotfiles: true, host: '127.0.0.1', port: 18991, cable: true, secret: w.secret });
  }, 20000);
});

describe("the phone's internet, and Windows' setting", () => {
  const set = (w) => until(() => /^127/.test(w.now().ProxyServer[1]) && w.now().ProxyServer[1], 'set');

  it('goes on after adb was restarted, though the app noticed nothing', async () => {
    const w = await sharing();
    await w.announce(w.relay.port);
    await set(w);
    await w.adbStop();
    await until(() => rules(w) === 2, 'the rule is back');
    await set(w);
    // but not when the app has switched it off
    await w.announce(0);
    await until(() => w.now().ProxyServer[1] === 'proxy.work:3128', 'put back');
    await w.adbStop();
    await until(() => rules(w) === 3, 'the rule is back');
    await sleep(500);
    expect(w.now()).toEqual(OWN);
    w.relay.close();
  }, 30000);

  it('goes on after adb was restarted between two looks, so that pc-files never saw it gone (decision 712)', async () => {
    const w = await computer({ devices: { devices: [PHONE], forwards: true } });
    w.env.PC_FILES_CABLE_POLL = '1';
    await sharing(['--windows-proxy'], OWN, w);
    await w.announce(w.relay.port);
    await set(w);
    const looks = () => w.adbLog().split('reverse:list-forward').length;
    const now = looks();
    await until(() => looks() > now, 'it looked just now');
    await w.adbStop();
    spawnSync(join(w.adb, 'adb'), ['start-server'], { env: w.env }); // scrcpy or Android Studio started its own
    await until(() => rules(w) === 2, 'the rule is back');
    await until(() => pcCall(w.me, '/cable', { on: 8766, relay: w.relay.port }), 'the app says it again, the same as before');
    await sleep(4000);
    expect(w.adbLog().split('start-server').length).toBe(3); // the first one, and the one above: pc-files started none
    await set(w);
    // …and it is still used a while later, by a connection of now
    expect(w.out.trim().split('\n').filter((l) => /internet/.test(l)).at(-1)).toContain("can use the phone's internet");
    w.relay.close();
  }, 40000);

  it('a second Ctrl+C does not cut the tidying up short', async () => {
    const w = await sharing();
    await w.announce(w.relay.port);
    await set(w);
    const gone = new Promise((ok) => w.proc.once('exit', ok));
    w.proc.kill('SIGINT');
    await sleep(30);
    w.proc.kill('SIGINT');
    await sleep(30);
    w.proc.kill('SIGTERM');
    await gone;
    expect(w.out).not.toContain('Traceback');
    expect(w.now()).toEqual(OWN);
    expect(readdirSync(w.conf).filter((f) => f.startsWith('cable-run') || f.startsWith('proxy-before'))).toEqual([]);
    w.relay.close();
  }, 30000);

  it('another copy that stops, or wants it too, leaves the setting of the one that runs', async () => {
    const w = await sharing();
    await w.announce(w.relay.port);
    const ours = await set(w);
    const file = join(w.dir, 'port-b');
    const b = spawn('python3', [SCRIPT, w.root, '--no-qr', '--host', '127.0.0.1', '--port', '0', '--port-file', file, '--secret-stdin', '--cable', '--windows-proxy', '--adb', w.adb], { env: w.env });
    procs.push(b);
    let out = '';
    b.stdin.end('the-secret-of-the-second-copy\n');
    b.stdout.on('data', (d) => (out += d));
    await until(() => /is on the cable/.test(out), 'the second copy');
    const at = `http://127.0.0.1:${readFileSync(file, 'utf8')}`;
    const r2 = await relay('the-secret-of-the-second-copy');
    await pcCall({ id: 'b', name: 'B', url: at, secret: 'the-secret-of-the-second-copy' }, '/cable', { on: 8767, relay: r2.port });
    await until(() => /another pc-files has set Windows' proxy already/.test(out), 'it says so: ' + out);
    expect(w.now().ProxyServer[1]).toBe(ours);
    const gone = new Promise((ok) => b.once('exit', ok));
    b.kill('SIGTERM');
    await gone;
    expect(w.now().ProxyServer[1]).toBe(ours);
    await w.end();
    expect(w.now()).toEqual(OWN);
    r2.close();
    w.relay.close();
  }, 30000);
});
