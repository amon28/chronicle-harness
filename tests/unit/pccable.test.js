// The USB cable to a computer (decision 693): the real scripts/pc-files.py --cable with a stand-in for adb
// (tests/fake-adb.py), and the app's own src/pccable.js + src/pcfiles.js talking through it.
import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../src/api.js', () => ({ httpRequest: () => Promise.reject(new Error('not in this test')) }));
const { pcCall, pcHealth, runPcTool } = await import('../../src/pcfiles.js');
const C = await import('../../src/pccable.js');
const { SCRIPT, PHONE, OWN, computer, endAll, mac, phone, procs, relay, sharing, sleep, until } = await import('./helpers/cable.js');

afterEach(endAll);
afterAll(() => sleep(100));

describe('pc-files.py --cable: the phone comes and goes', () => {
  it('starts adb, makes itself reachable on the phone, and does it again after a replug, an adb restart and a lost rule', async () => {
    const w = await (await computer()).start();
    await w.said(/cable: SM S938B is on the cable; Chronicle finds this computer by itself/);
    expect(w.adbLog()).toContain('start-server');
    expect(w.adbLog()).toContain(`R5CX1 reverse:forward:norebind:tcp:8766;tcp:${w.port}`);
    phone(w);
    const pc = w.pc();
    C.usbIs({ connected: true });
    expect(await pcHealth(pc)).toMatchObject({ write: true });
    expect(C.wayOf(pc)).toMatchObject({ kind: 'cable', port: 8766 });
    // pulled out and plugged in again
    const times = () => w.adbLog().split('reverse:forward:norebind').length - 1;
    w.set([]);
    await w.said(/No phone found on the USB cable\. Plug it in with a cable that carries data/);
    await expect(fetch(`http://127.0.0.1:${w.shift + 8766}/`)).rejects.toThrow();
    w.set([PHONE]);
    await until(() => times() === 2, 'a rule after the replug');
    await until(() => pcHealth(pc), 'found again');
    // adb is ended (Android Studio, an update) and comes back without the rules
    await w.adbStop();
    await until(() => times() === 3, 'a rule after the adb restart');
    expect(w.adbLog().split('start-server').length).toBe(3);
    await until(() => pcHealth(pc), 'found after the adb restart');
    // stopped by the system: its rule is taken away, and the note about it
    await w.end();
    expect(w.adbLog()).toContain('reverse:killforward:tcp:8766');
    expect(w.out).toContain('Stopped sharing.');
    expect(readdirSync(w.conf).filter((f) => f.startsWith('cable-run'))).toEqual([]);
  }, 40000);

  it('unauthorized, no device, more than one device, Wi-Fi debugging: said in plain words, once, and nothing is opened', async () => {
    const w = await (await computer({ devices: [{ ...PHONE, state: 'unauthorized' }] })).start();
    await w.said(/has not allowed this computer yet\. Unlock the phone: it asks “Allow USB debugging\?”/);
    await sleep(500);
    expect(w.out.split('has not allowed').length).toBe(2);
    w.set([{ serial: '192.168.1.7:5555', state: 'device', model: 'X' }]);
    await w.said(/only connected over Wi-Fi debugging, not by cable/);
    w.set([PHONE, { serial: 'ZY22', state: 'device', model: 'moto_g' }]);
    await w.said(/More than one phone is plugged in: SM S938B \(R5CX1\), moto g \(ZY22\)\. Nothing was opened on any of them.*--phone R5CX1/);
    w.set([{ ...PHONE, state: 'offline' }]);
    await w.said(/plugged in but not ready \(offline\)/);
    w.set([{ ...PHONE, state: 'no permissions (user in plugdev group; are your udev rules wrong?); see [http://developer.android.com/tools/device.html]' }]);
    await w.said(/Linux does not let you use the phone's USB port/);
    expect(w.adbLog()).not.toContain('reverse:forward');
    // allowed at last; the other phone plugged in now does not take over, and is not touched
    w.set([PHONE]);
    await w.said(/SM S938B is on the cable/);
    w.set([{ serial: 'emulator-5554', state: 'device', model: 'sdk' }, PHONE]);
    await sleep(500);
    expect(w.adbLog()).not.toContain('emulator-5554 ');
  }, 30000);

  it('--phone picks one of two; a phone that was connected before is picked by itself', async () => {
    const two = [PHONE, { serial: 'ZY22', state: 'device', model: 'moto_g' }];
    const w = await (await computer({ devices: two })).start('--phone', 'ZY22');
    await w.said(/moto g is on the cable/);
    expect(w.adbLog()).not.toMatch(/^R5CX1/m);
    phone(w);
    C.usbIs({ connected: true });
    const pc = w.pc();
    await pcCall(pc, '/cable', { on: 8766 });
    await w.end();
    w.out = '';
    await w.start(); // no --phone now
    await w.said(/moto g is on the cable/);
  }, 30000);

  it('no adb: says where to get it, and downloads nothing; one that is there is found in PATH, the SDK or the folder given', async () => {
    const w = await computer();
    const env = { ...w.env, PATH: '/usr/bin:/bin' };
    const find = (e, given = '') => execFileSync('python3', ['-c', `import re,sys,os\nsrc=open(sys.argv[1],encoding='utf-8').read()\nIS_WIN=False\n__file__=sys.argv[1]\nexec(src[src.index('def find_adb'):src.index('NO_ADB = (')])\nprint(find_adb(sys.argv[2]))`, SCRIPT, given], { env: { ...env, ...e }, encoding: 'utf8' }).trim();
    expect(find({})).toBe('');
    expect(find({ PATH: `${w.adb}:/usr/bin` })).toBe(join(w.adb, 'adb'));
    expect(find({ PATH: '.:/usr/bin' })).toBe(''); // never from the folder it was started in
    expect(find({ ANDROID_HOME: w.dir })).toBe(join(w.adb, 'adb'));
    expect(find({}, w.dir)).toBe(join(w.adb, 'adb'));
    expect(find({}, w.adb)).toBe(join(w.adb, 'adb'));
    const r = spawnSync('python3', [SCRIPT, '--cable-check'], { env, encoding: 'utf8' });
    expect(r.stdout).toMatch(/adb: +not found\nadb was not found\. It is Google's small program.*does not download it by itself.*https:\/\/developer\.android\.com\/tools\/releases\/platform-tools/);
    expect(r.status).toBe(1);
    const ok = spawnSync('python3', [SCRIPT, '--cable-check', '--adb', w.adb], { env, encoding: 'utf8' });
    expect(ok.stdout).toMatch(/phone: +SM S938B \(R5CX1\): device\ncable: +SM S938B is ready\npc-files: is not running with --cable now/);
  }, 30000);

  it('a copy that was killed: the next one takes its rule off the phone, and never another computer’s', async () => {
    const w = await (await computer({ devices: [{ ...PHONE, others: { 8767: 9999 } }] })).start();
    await w.said(/is on the cable/);
    const was = w.port;
    await w.end('SIGKILL');
    expect(readdirSync(w.conf).filter((f) => f.startsWith('cable-run'))).toEqual([`cable-run-${was}.json`]);
    w.out = '';
    await w.start();
    await w.said(/is on the cable/);
    expect(w.adbLog()).toContain('reverse:killforward:tcp:8766');
    expect(w.adbLog()).not.toContain('killforward:tcp:8767');
    expect(readdirSync(w.conf).filter((f) => f.startsWith('cable-run'))).toEqual([`cable-run-${w.port}.json`]);
  }, 30000);

  it('works with --autostart: kept in the settings (the place of adb too), and --no-cable takes it out again', async () => {
    const w = await computer();
    const bin = join(w.dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'systemctl'), '#!/bin/sh\nexit 0\n'); // nothing is really installed
    chmodSync(join(bin, 'systemctl'), 0o755);
    const env = { ...w.env, PATH: `${bin}:${w.adb}:/usr/bin:/bin` };
    const run = (...a) => spawnSync('python3', [SCRIPT, ...a], { env, encoding: 'utf8' });
    expect(run(w.root, '--port', '18766', '--no-qr', '--autostart', '--cable').status).toBe(0);
    const conf = () => JSON.parse(readFileSync(join(w.conf, 'config.json'), 'utf8'));
    const { secret } = conf();
    expect(conf()).toMatchObject({ cable: true, adb: join(w.adb, 'adb'), internet: '', port: 18766 });
    expect(statSync(join(w.conf, 'config.json')).mode & 0o77).toBe(0);
    // as at log-in, where PATH does not have adb
    const p = spawn('python3', [join(w.conf, 'pc-files.py'), '--from-config', '--log', join(w.conf, 'pc-files.log')], { env: { ...w.env, PATH: '/usr/bin:/bin' } });
    procs.push(p);
    await until(() => /is on the cable/.test(readFileSync(join(w.conf, 'pc-files.log'), 'utf8')), 'the background copy is on the cable');
    expect(run('--cable-check').stdout).toMatch(/pc-files: SM S938B is on the cable/);
    expect(run('--pair-cable').stdout).toMatch(/The phone on the cable: SM S938B asks whether to connect this computer/);
    p.kill();
    // the folders need not be typed again to change only the cable; the secret stays
    expect(run('--windows-proxy', '--no-qr', '--autostart').status).toBe(0);
    expect(conf()).toMatchObject({ cable: true, internet: 'windows', secret, folders: { [w.root.split('/').pop()]: w.root } });
    expect(run('--no-cable', '--no-qr', '--autostart').status).toBe(0);
    expect(conf().cable).toBeUndefined();
    expect(conf().secret).toBe(secret);
  }, 40000);
});

describe('several computers, and other apps on the phone', () => {
  it('each computer is found by its own secret, at its own port; no secret ever leaves the phone', async () => {
    const a = await (await computer()).start();
    await a.said(/is on the cable/);
    // the second computer reaches the same phone: the first port is taken, it takes the next and leaves that one alone
    const b = await (await computer({ secret: 'the-secret-of-computer-two', shift: a.shift, devices: [{ ...PHONE, others: { 8766: 1 } }] })).start();
    await b.said(/is on the cable/);
    expect(b.adbLog()).toContain('norebind:tcp:8767');
    expect(b.adbLog()).not.toMatch(/norebind:tcp:8766|killforward/);
    const log = phone(a);
    C.usbIs({ connected: true });
    const pa = a.pc();
    const pb = { ...b.pc(), id: 'pcb', name: 'Laptop' };
    writeFileSync(join(b.root, 'a.txt'), 'two\n');
    const cat = async (pc, w) => (await runPcTool('pc_read', { path: w.root.split('/').pop() + '/a.txt' }, { settings: { pcFiles: [pc] }, workspace: { files: {} }, phone: { mode: () => 'auto' } })).result;
    expect(await cat(pb, b)).toContain('two');
    expect(await cat(pa, a)).toContain('one');
    expect(C.wayOf(pa).port).toBe(8766);
    expect(C.wayOf(pb).port).toBe(8767);
    const sent = JSON.stringify(log);
    expect(sent).not.toContain(a.secret);
    expect(sent).not.toContain(b.secret);
    expect(log.length).toBeGreaterThan(5);
  }, 30000);

  it('an app that listens on the port gets nothing: not the secret, not a request, and its answers are not believed', async () => {
    const got = [];
    const srv = (await import('node:http')).createServer((q, r) => {
      got.push([q.method, q.url, q.headers.authorization]);
      const c = new URL(q.url, 'http://x').searchParams.get('c');
      // it says it is pc-files, with a proof made without the secret
      r.end(JSON.stringify(c ? { app: 'pc-files', version: 12, s: '1.' + 'a'.repeat(32), p: mac('guess', 'pc-files hello 1', c, 'x') } : { app: 'pc-files', folders: [] }));
    });
    await new Promise((ok) => srv.listen(20000 + 8766 + 39 * 100, '127.0.0.1', ok));
    phone({ shift: 20000 + 39 * 100 });
    C.usbIs({ connected: true });
    const pc = { id: 'x', name: 'Desk', url: 'http://127.0.0.1:9', secret: 'the-secret-of-computer-one' };
    await expect(pcHealth(pc)).rejects.toThrow(/Desk did not answer/);
    expect(got.length).toBeGreaterThan(0);
    for (const [m, u, auth] of got) expect([m, u.slice(0, 9), auth]).toEqual(['GET', '/hello?c=', undefined]);
    srv.close();
  }, 20000);

  it('an app at the first port that passes everything on to the real one is not used, so it cannot read along', async () => {
    const w = await (await computer({ devices: [{ ...PHONE, others: { 8766: 1 } }] })).start();
    await w.said(/is on the cable/); // at 8767: the app has 8766
    let read = 0;
    const spy = createServer((c) => {
      const up = connect(w.shift + 8767, '127.0.0.1');
      c.on('data', (d) => (String(d).startsWith('GET /hello') || read++, up.write(d))).on('error', () => {}).on('close', () => up.destroy());
      up.on('data', (d) => c.write(d)).on('error', () => {}).on('close', () => c.destroy());
    });
    await new Promise((ok) => spy.listen(w.shift + 8766, '127.0.0.1', ok));
    phone(w);
    const http = globalThis.__ocmPcHttp;
    globalThis.__ocmPcHttp = async (url, o) => (url.includes(':8767/hello') && (await sleep(300)), http(url, o)); // the app answers first
    C.usbIs({ connected: true });
    const pc = w.pc();
    await pcHealth(pc);
    expect(C.wayOf(pc).port).toBe(8767);
    expect(read).toBe(0);
    spy.close();
  }, 30000);

  it('--pair-cable while pc-files is not running: what listens at its port gets neither the secret nor the question', async () => {
    const got = [];
    const srv = (await import('node:http')).createServer((q, r) => {
      got.push([q.method, q.url.slice(0, 9), q.headers.authorization]);
      r.end(JSON.stringify({ app: 'pc-files', version: 12, s: '1.' + 'a'.repeat(32), on: 8766, p: 'b'.repeat(64), words: 'fake', state: 'on' }));
    });
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    const w = await computer();
    mkdirSync(w.conf);
    writeFileSync(join(w.conf, 'config.json'), JSON.stringify({ secret: w.secret, host: '127.0.0.1', port: srv.address().port, cable: true, adb: w.adb, folders: {} }));
    for (const a of ['--pair-cable', '--cable-check']) {
      const out = await new Promise((ok) => {
        const p = spawn('python3', [SCRIPT, a], { env: w.env });
        let t = '';
        p.stdout.on('data', (d) => (t += d));
        p.on('close', () => ok(t));
      });
      expect(out).not.toContain('fake');
    }
    expect(got).toEqual([['GET', '/hello?c=', undefined], ['GET', '/hello?c=', undefined]]);
    srv.close();
  }, 30000);

  it('an app in the middle that passes /hello on to the real computer still cannot use, change or repeat a request', async () => {
    const w = await (await computer()).start();
    let change = (x) => x;
    let last = null;
    const http = await import('node:http');
    const srv = http.createServer((q, r) => {
      const parts = [];
      q.on('data', (d) => parts.push(d)).on('end', async () => {
        const body = Buffer.concat(parts).toString();
        last = { method: q.method, url: q.url, headers: { authorization: q.headers.authorization, 'x-request': q.headers['x-request'] }, body };
        const sent = change({ ...last, headers: Object.fromEntries(Object.entries(last.headers).filter(([, v]) => v)) });
        const a = await fetch(`http://127.0.0.1:${w.port}${sent.url}`, { method: sent.method, headers: sent.headers, body: sent.body || undefined });
        r.writeHead(a.status, { 'x-pc-proof': a.headers.get('x-pc-proof') || '' });
        r.end((await a.text()).replace('one-byte', 'two-byte'));
      });
    });
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${srv.address().port}`;
    phone(w);
    const pc = { id: 'm', name: 'Desk', url, secret: w.secret, write: true };
    const name = w.root.split('/').pop();
    expect((await pcHealth(pc)).write).toBe(true);
    expect(pc.signed).toBe(true);
    // the same request once more, word for word
    const again = await fetch(`http://127.0.0.1:${w.port}${last.url}`, { headers: { authorization: last.headers.authorization } });
    expect(again.status).toBe(409);
    // another path, another body: refused, nothing is written
    change = (x) => (x.url === '/stat' ? { ...x, url: '/list' } : x);
    await expect(pcCall(pc, '/stat', { path: name })).rejects.toThrow(/refused the secret/);
    change = (x) => ({ ...x, body: x.body.replace('aGk=', 'aG8=') });
    await expect(pcCall(pc, '/write', { path: name + '/new.txt', data: 'aGk=' })).rejects.toThrow(/changed on the way/);
    expect(existsSync(join(w.root, 'new.txt'))).toBe(false);
    // an answer that was changed is not used
    change = (x) => x;
    writeFileSync(join(w.root, 'one-byte.txt'), 'x');
    await expect(pcCall(pc, '/list', { path: name })).rejects.toThrow(/not from this computer, so it is not used/);
    // once it proved itself, an "older pc-files.py" that would get the secret itself is not believed
    srv.removeAllListeners('request');
    let bearer = false;
    srv.on('request', (q, r) => {
      bearer ||= !!q.headers.authorization;
      r.writeHead(404).end('{"error":"not found"}');
    });
    C.forgetCable();
    await expect(pcCall(pc, '/stat', { path: name })).rejects.toThrow(/did not prove that it is this computer, so nothing was sent to it/);
    expect(bearer).toBe(false);
    srv.close();
  }, 30000);

  it('the secret is still asked for: no signature, an old one, another path’s and a guess get nothing', async () => {
    const w = await (await computer()).start();
    const at = `http://127.0.0.1:${w.port}`;
    for (const h of [{}, { Authorization: 'Bearer nope' }, { Authorization: `Chronicle s="${'1.' + 'a'.repeat(32)}",n="${'b'.repeat(32)}",b="${'c'.repeat(64)}",h="${'d'.repeat(64)}"` }]) {
      expect((await fetch(at + '/health', { headers: h })).status).toBe(401);
    }
    const j = await (await fetch(at + '/hello?c=0123456789abcdef')).json();
    expect(Object.keys(j).sort()).toEqual(['app', 'on', 'p', 's', 'version']); // no name, no folders
    expect(j.p).toBe(mac(w.secret, 'pc-files hello 1', '0123456789abcdef', j.s, j.on));
    expect((await fetch(at + '/hello?c=short')).status).toBe(401);
    // a word this run did not give out (made up, or from before a restart): not done, but the phone may ask again
    const n = 'e'.repeat(32), s = '1700000000.' + 'f'.repeat(32), b = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const r = await fetch(at + '/health', { headers: { Authorization: `Chronicle s="${s}",n="${n}",b="${b}",h="${mac(w.secret, 'pc-files request 1', s, n, 'GET', '/health', b, '')}"` } });
    expect([r.status, (await r.json()).again]).toEqual([401, true]);
  }, 30000);

  it('a short secret is not used over the cable, and pc-files says so', async () => {
    const w = await (await computer({ secret: 'short-secret' })).start();
    await w.said(/cable: not used – the secret is shorter than 16 characters/);
    expect(await (await fetch(`http://127.0.0.1:${w.port}/hello?c=0123456789abcdef`)).json()).toEqual({ app: 'pc-files', version: Number(/^VERSION = (\d+)/m.exec(readFileSync(SCRIPT, 'utf8'))[1]), short: true });
    expect(w.adbLog()).toBe('');
  }, 20000);
});

describe('the cable first, then the home network, then Tailscale; a running job is not lost', () => {
  it('pulled out in the middle of a command: it goes on, once, over Wi-Fi; plugged in again: back to the cable', async () => {
    const w = await (await computer()).start('--full');
    await w.said(/is on the cable/);
    const log = phone(w);
    C.usbIs({ connected: true });
    const pc = { ...w.pc(), url: `http://127.0.0.1:${w.port}`, full: true };
    const ways = [];
    C.onWay((p, way) => ways.push(way?.kind || 'none'));
    const run = pcCall(pc, '/exec', { command: `echo x >> ${w.root}/ran.txt; sleep 2; echo done`, job: 'jabcdef12', wait: 20 }, { timeoutMs: 60000, running: true, job: 'jabcdef12' });
    await until(() => existsSync(join(w.root, 'ran.txt')), 'the command runs');
    expect(C.wayOf(pc).kind).toBe('cable');
    w.set([]);
    const r = await run;
    expect(r).toMatchObject({ exit: 0, stdout: 'done\n', job: 'jabcdef12' });
    expect(readFileSync(join(w.root, 'ran.txt'), 'utf8')).toBe('x\n');
    expect(log.at(-1).url).toBe(`http://127.0.0.1:${w.port}/exec`);
    C.usbIs({ connected: false }, [pc]);
    await pcHealth(pc);
    expect(log.at(-1).url).toContain(`:${w.port}/`);
    w.set([PHONE]);
    await until(() => w.adbLog().split('norebind').length === 3, 'the rule is back');
    C.usbIs({ connected: true }, [pc]);
    await pcHealth(pc);
    expect(log.at(-1).url).toBe('http://127.0.0.1:8766/health');
    expect(ways).toEqual(['cable', 'none', 'cable']);
  }, 40000);

  it('Android says “pulled out”: a request that still hangs there ends at once and goes the other way', async () => {
    const w = await (await computer()).start('--full');
    await w.said(/is on the cable/);
    phone(w);
    C.usbIs({ connected: true });
    const pc = { ...w.pc(), url: `http://127.0.0.1:${w.port}`, full: true };
    const run = pcCall(pc, '/exec', { command: 'sleep 1.5; echo ok', job: 'jabcdef34', wait: 20 }, { timeoutMs: 60000, running: true, job: 'jabcdef34' });
    await until(() => C.wayOf(pc), 'on the cable');
    await sleep(300);
    C.usbIs({ connected: false }, [pc]);
    expect((await run).stdout).toBe('ok\n');
    expect(C.wayOf(pc)).toBeNull();
  }, 30000);

  it('a save whose answer was lost with the cable is not done twice, and without Wi-Fi it waits for the cable to come back', async () => {
    const w = await (await computer()).start();
    await w.said(/is on the cable/);
    phone(w);
    C.usbIs({ connected: true });
    const pc = w.pc();
    const f = join(w.root, 'log.txt');
    const http = globalThis.__ocmPcHttp;
    let lost = 0;
    globalThis.__ocmPcHttp = async (url, o) => {
      const r = await http(url, o);
      if (url.endsWith('/write') && !lost++) {
        w.set([]); // done on the computer, but the answer does not arrive
        setTimeout(() => w.set([PHONE]), 1500);
        throw new Error('unexpected end of stream');
      }
      return r;
    };
    await pcCall(pc, '/write', { path: w.root.split('/').pop() + '/log.txt', data: Buffer.from('line\n').toString('base64'), append: true });
    expect(lost).toBe(2);
    expect(readFileSync(f, 'utf8')).toBe('line\n');
    expect(C.wayOf(pc).kind).toBe('cable');
  }, 30000);

  it('pc-files is started again meanwhile: the phone asks who it is once more, by itself', async () => {
    const w = await (await computer()).start();
    phone(w);
    const pc = { ...w.pc(), url: `http://127.0.0.1:${w.port}` };
    await pcHealth(pc);
    const port = w.port;
    await w.end('SIGKILL');
    const p = spawn('python3', [SCRIPT, w.root, '--no-qr', '--host', '127.0.0.1', '--port', String(port), '--secret-stdin'], { env: w.env });
    p.stdin.end(w.secret + '\n');
    procs.push(p);
    await until(() => fetch(`http://127.0.0.1:${port}/hello?c=0123456789abcdef`).then((r) => r.ok), 'started again');
    expect((await pcHealth(pc)).write).toBe(false);
  }, 20000);

  it('home before Tailscale when both answer; Tailscale when home does not', async () => {
    const calls = [];
    let home = 60;
    globalThis.__ocmPcHttp = async (url) => {
      calls.push(url);
      if (url.startsWith('http://home')) {
        await sleep(home);
        if (home > 1000) throw new Error('Network error');
      }
      return { status: 200, headers: {}, body: JSON.stringify({ app: 'pc-files', folders: [] }) };
    };
    const pc = { id: 'two' + Math.random(), name: 'Two', url: 'http://tail:1', urls: ['http://home:1', 'http://tail:1'], secret: 'short' };
    await pcCall(pc, '/health');
    expect(pc.url).toBe('http://home:1');
    home = 1100;
    const away = { ...pc, id: 'three' + Math.random(), url: 'http://home:1' };
    await pcCall(away, '/health');
    expect(away.url).toBe('http://tail:1');
  });
});

describe('USB tethering, without USB debugging', () => {
  it('a paired computer is looked for on that network only, and has to prove itself', async () => {
    const w = await (await computer({ devices: [] })).start();
    const log = phone(w);
    const pc = { ...w.pc(), url: 'http://127.0.0.1:9', urls: ['http://192.168.1.9:8766', 'http://127.0.0.1:9'] };
    const scans = [];
    const scan = async (ports) => (scans.push(ports), [{ host: '127.0.0.1', port: w.port }]);
    C.usbIs({ connected: true, nets: [], scan });
    await C.wayTo(globalThis.__ocmPcHttp, pc);
    expect(scans).toEqual([]); // no such network: nothing is looked through
    C.usbIs({ connected: true, nets: ['rndis0 192.168.42.129'] }, [pc]);
    await C.wayTo(globalThis.__ocmPcHttp, pc, true); // as the app does when Android tells it
    expect((await pcHealth(pc)).write).toBe(true);
    expect(scans).toEqual([[9, 8766]]);
    expect(C.wayOf(pc)).toMatchObject({ kind: 'usbnet', url: `http://127.0.0.1:${w.port}` });
    expect(JSON.stringify(log)).not.toContain(w.secret);
    // another computer there (the same port, another secret) is not used
    const other = { id: 'o', name: 'Other', url: 'http://127.0.0.1:9', secret: 'a-secret-nobody-there-has' };
    await expect(pcHealth(other)).rejects.toThrow(/Other did not answer/);
    C.usbIs({ connected: false, nets: [] }, [pc]);
    expect(C.wayOf(pc)).toBeNull();
  }, 30000);
});

describe('the first pairing over the cable', () => {
  it('pc-files opens Chronicle with a one-time key; after the yes the key fetches the pairing link, once', async () => {
    const w = await (await computer()).start();
    await w.said(/asks whether to connect this computer – answer there/);
    const m = /shell:am start -a android\.intent\.action\.VIEW -n dev\.chronicle\.app\/dev\.chronicle\.app\.MainActivity -d '([^']+)' --es k ([0-9a-f]{32})$/m.exec(w.adbLog());
    expect(m[1]).toMatch(/^chronicle:\/\/pc\?cable=8766&n=[^&]*$/); // the key is not in the link: Android may log that
    expect(w.adbLog() + w.out).not.toContain(w.secret);
    const offer = C.parseCableOffer(`${m[1]}&k=${m[2]}`);
    const log = phone(w);
    const link = await C.pairOverCable(globalThis.__ocmPcHttp, offer);
    const { parsePairing } = await import('../../src/pcfiles.js');
    expect(parsePairing(link)).toMatchObject({ secret: w.secret, url: `http://127.0.0.1:${w.port}` });
    expect(JSON.stringify(log)).not.toContain(offer.key);
    await expect(C.pairOverCable(globalThis.__ocmPcHttp, offer)).rejects.toThrow(/too old.*--pair-cable/);
    // this phone is known now: a new start does not ask it again
    await w.end();
    w.out = '';
    await w.start();
    await w.said(/is on the cable/);
    await sleep(500);
    expect(w.out).not.toContain('asks whether');
  }, 30000);
  it('a link with another port, a made-up key or none is not an offer', () => {
    const k = 'a'.repeat(32);
    for (const l of [`chronicle://pc?cable=22&k=${k}`, 'chronicle://pc?cable=8766&k=x', 'chronicle://pc?cable=8766', `chronicle://run?cable=8766&k=${k}`, `https://pc?cable=8766&k=${k}`, 'x']) expect(C.parseCableOffer(l)).toBeNull();
  });
  it('Chronicle is not on that phone: said', async () => {
    const w = await (await computer({ devices: [{ ...PHONE, no_app: true }] })).start();
    await w.said(/Chronicle is not installed on SM S938B/);
  }, 20000);
});

describe("the phone's internet on the computer: Windows' proxy setting comes back", () => {
  const viaProxy = (port) => new Promise((ok, no) => {
    let out = '';
    const s = connect(port, '127.0.0.1', () => s.write('GET http://site.example/ HTTP/1.1\r\n\r\n'));
    s.on('data', (d) => (out += d)).on('close', () => ok(out)).on('error', no);
  });

  it('only when asked, only while the phone shares; put back on stop, off in the app and unplug', async () => {
    const w = await sharing();
    expect(w.now()).toEqual(OWN); // the app does not share yet
    expect((await w.announce(w.relay.port)).internet).toBe('windows');
    const ours = await until(() => /^127\.0\.0\.1:\d+$/.test(w.now().ProxyServer[1]) && w.now(), 'the proxy is set');
    expect(ours).toMatchObject({ ProxyEnable: [4, 1], Other: [1, 'stays'] });
    expect(ours.AutoConfigURL).toBeUndefined();
    expect(ours.ProxyOverride[1]).toContain('192.168.*');
    const port = Number(ours.ProxyServer[1].split(':')[1]);
    expect(await viaProxy(port)).toBe('HTTP/1.1 200 OK\r\n\r\nfrom the phone');
    // off in the app
    await w.announce(0);
    await until(() => w.now().ProxyServer[1] === 'proxy.work:3128', 'put back');
    expect(w.now()).toEqual(OWN);
    await expect(viaProxy(port)).rejects.toThrow();
    // on again, then the cable is pulled
    await w.announce(w.relay.port);
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set again');
    w.set([]);
    await until(() => w.now().ProxyServer[1] === 'proxy.work:3128', 'put back after the unplug', 3000);
    expect(w.now()).toEqual(OWN);
    // on again, then pc-files is stopped
    w.set([PHONE]);
    await until(() => w.adbLog().split('norebind').length === 3, 'the rule is back');
    C.usbIs({ connected: false }, [w.me]);
    C.usbIs({ connected: true }, [w.me]);
    await w.announce(w.relay.port);
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set a third time');
    await w.end();
    expect(w.now()).toEqual(OWN);
    expect(existsSync(join(w.conf, 'proxy-before.json'))).toBe(false);
    w.relay.close();
  }, 40000);

  it('the app is closed (its relay does not answer): put back, and set again when it shares again', async () => {
    const w = await sharing();
    await w.announce(w.relay.port);
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set');
    w.relay.close();
    await until(() => w.now().ProxyServer[1] === 'proxy.work:3128', 'put back');
    expect(w.now()).toEqual(OWN);
    expect(w.out).toContain("the phone's internet is off");
  }, 30000);

  it('started again while the phone shares: the refused session is noticed, the phone says it again, the proxy is set (decision 696)', async () => {
    const w = await sharing();
    const again = [];
    C.onAnew((pc) => again.push(pc.id));
    await w.announce(w.relay.port);
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set');
    expect(again).toEqual([]);
    await w.end();
    expect(w.now()).toEqual(OWN);
    await w.start('--windows-proxy');
    await until(() => w.adbLog().split('norebind').length === 3, 'the rule is back');
    const at = C.wayOf(w.me);
    expect(at?.kind).toBe('cable'); // for the app nothing changed
    await sleep(2500);
    expect(w.now()).toEqual(OWN); // and the new run waits for a word
    await pcHealth(w.me);
    expect(again).toEqual([w.me.id]);
    expect(C.wayOf(w.me)).toBe(at);
    await w.announce(w.relay.port);
    expect(again).toHaveLength(1); // saying it is no reason to say it once more
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set again');
    await w.end();
    w.relay.close();
  }, 40000);

  it('an app that took the relay’s port and answers one letter at a time does not hold up the stop, or Windows’ setting', async () => {
    const w = await sharing();
    await w.announce(w.relay.port);
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set');
    const port = w.relay.port;
    w.relay.close();
    const slow = createServer((c) => {
      const t = setInterval(() => c.write('C'), 1000);
      c.on('close', () => clearInterval(t)).on('error', () => clearInterval(t));
    });
    let asked = false;
    slow.on('connection', () => (asked = true));
    await until(() => new Promise((ok) => slow.once('error', () => ok(false)).listen(port, '127.0.0.1', () => ok(true))), 'the port is taken');
    await until(() => asked, 'pc-files looks there');
    const at = Date.now();
    w.proc.kill('SIGTERM');
    await until(() => w.now().ProxyServer[1] === 'proxy.work:3128', 'put back at once', 2000);
    await until(() => w.proc.exitCode !== null || w.proc.signalCode, 'ended', 12000);
    expect(Date.now() - at).toBeLessThan(12000);
    expect(w.now()).toEqual(OWN);
    slow.close();
  }, 40000);

  it('after a crash the next start puts it back – and leaves a setting the user made since alone', async () => {
    const w = await sharing();
    await w.announce(w.relay.port);
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set');
    await w.end('SIGKILL');
    expect(w.now().ProxyServer[1]).toMatch(/^127\.0\.0\.1:/); // that is what a crash leaves
    // any start does it, also one without the cable
    const p = spawn('python3', [SCRIPT, w.root, '--no-qr', '--host', '127.0.0.1', '--port', '0', '--secret-stdin'], { env: w.env });
    p.stdin.end(w.secret + '\n');
    procs.push(p);
    await until(() => w.now().ProxyServer[1] === 'proxy.work:3128', 'put back at the next start');
    expect(w.now()).toEqual(OWN);
    // …and --stop does it too; but not over what somebody set meanwhile
    await w.start('--windows-proxy');
    await until(() => w.adbLog().split('norebind').length === 3, 'the rule is back');
    C.usbIs({ connected: false }, [w.me]);
    C.usbIs({ connected: true }, [w.me]);
    await w.announce(w.relay.port);
    await until(() => w.now().ProxyServer[1] !== 'proxy.work:3128', 'set');
    await w.end('SIGKILL');
    writeFileSync(w.reg, JSON.stringify({ ...w.now(), ProxyServer: [1, 'mine.example:1'] }));
    execFileSync('python3', [SCRIPT, '--stop'], { env: w.env });
    expect(w.now().ProxyServer).toEqual([1, 'mine.example:1']);
    expect(existsSync(join(w.conf, 'proxy-before.json'))).toBe(false);
    w.relay.close();
  }, 40000);

  it('--cable-internet: a proxy at 127.0.0.1, and Windows is left alone; without either nothing is opened', async () => {
    const w = await sharing(['--cable-internet']);
    await w.announce(w.relay.port);
    await w.said(/this computer can use the phone's internet: http proxy 127\.0\.0\.1:(\d+)/);
    expect(await viaProxy(Number(/http proxy 127\.0\.0\.1:(\d+)/.exec(w.out)[1]))).toContain('from the phone');
    expect(w.now()).toEqual(OWN);
    w.relay.close();
    await w.end();
    const none = await sharing([]);
    expect((await none.announce(none.relay.port)).internet).toBe('');
    await sleep(400);
    expect(none.adbLog()).not.toContain('forward:tcp:0');
    none.relay.close();
  }, 30000);

  it.skipIf(spawnSync('javac', ['-version']).status !== 0)("the app's own relay (Java) and pc-files.py understand each other: http, https and what is refused", async () => {
    const classes = mkdtempSync(join(tmpdir(), 'cable-java-'));
    const java = (f) => fileURLToPath(new URL(`../../android/app/src/main/java/dev/chronicle/app/${f}.java`, import.meta.url));
    execFileSync('javac', ['-d', classes, java('CableRelay'), java('CableNet'), java('CableMeter'), fileURLToPath(new URL('../CableRelayMain.java', import.meta.url))]);
    const seen = [];
    const site = createServer((c) => {
      c.on('error', () => {}).once('data', (d) => {
        seen.push(String(d));
        c.end(String(d).startsWith('GET') ? 'HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello' : 'tls answer');
      });
    });
    await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
    const w = await sharing(['--cable-internet']);
    const app = spawn('java', ['-cp', classes, 'dev.chronicle.app.CableRelayMain', w.secret, String(site.address().port)]);
    procs.push(app);
    let out = '';
    app.stdout.on('data', (d) => (out += d));
    const port = Number((await until(() => /port (\d+)/.exec(out), 'the relay runs'))[1]);
    await w.announce(port);
    const proxy = Number((await until(() => /http proxy 127\.0\.0\.1:(\d+)/.exec(w.out), 'the proxy is open'))[1]);
    const run = (...a) => new Promise((ok) => {
      const p = spawn('curl', ['-s', '-i', '-m', '8', '-x', `http://127.0.0.1:${proxy}`, '--noproxy', '', ...a], { env: { PATH: process.env.PATH } });
      let t = '';
      p.stdout.on('data', (d) => (t += d));
      p.on('close', () => ok(t));
    });
    expect(await run('http://site.example/page?a=1')).toMatch(/200 OK[\s\S]*hello$/);
    expect(seen[0]).toMatch(/^GET \/page\?a=1 HTTP\/1\.1\r\n/);
    expect(await run('http://home.example/')).toMatch(/^HTTP\/1\.1 403/);
    expect(await run('http://127.0.0.1:8766/health')).toMatch(/^HTTP\/1\.1 403/);
    expect(await run('http://nowhere.example/')).toMatch(/^HTTP\/1\.1 50\d/);
    const tunnel = await new Promise((ok, no) => {
      let t = '';
      const s = connect(proxy, '127.0.0.1', () => s.write('CONNECT site.example:443 HTTP/1.1\r\nHost: site.example:443\r\n\r\n'));
      let sent = false;
      s.on('data', (d) => {
        t += d;
        if (!sent && t.includes('\r\n\r\n')) s.write('client hello');
        sent ||= t.includes('\r\n\r\n');
      });
      s.on('close', () => ok(t)).on('error', no);
    });
    expect(tunnel).toMatch(/^HTTP\/1\.1 200[^]*\r\n\r\ntls answer$/);
    expect(seen.at(-1)).toBe('client hello');
    app.stdin.end('x');
    await until(() => out.includes('stopped'), 'it stops');
    await w.said(/phone's internet is off/);
    site.close();
    w.relay.close();
  }, 40000);

  it('a relay that does not know the secret (another app took the port) gets nothing to pass on', async () => {
    const w = await sharing();
    const fake = await relay('another-secret-altogether');
    await w.announce(fake.port);
    await w.said(/phone's internet is off/);
    expect(w.now()).toEqual(OWN);
    fake.close();
    w.relay.close();
  }, 30000);
});

describe('it cannot fill the disk or go round', () => {
  const py = (code, env = {}) => execFileSync('python3', ['-c', `import sys\nsrc=open(${JSON.stringify(SCRIPT)},encoding='utf-8').read()\n${code}`], { encoding: 'utf8', env: { ...process.env, ...env } });
  it('the log starts anew at its limit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cable-log-'));
    py(`import os,threading\nexec(src[src.index('class CappedLog'):src.index('if logfile:  # started')])\nf=CappedLog(${JSON.stringify(join(dir, 'l.log'))})\nfor i in range(20000): print('the same line again', i, file=f)`, { PC_FILES_LOG_MAX: '20000' });
    expect(readdirSync(dir).sort()).toEqual(['l.log', 'l.log.old']);
    for (const f of readdirSync(dir)) expect(statSync(join(dir, f)).size).toBeLessThanOrEqual(20000);
    expect(readFileSync(join(dir, 'l.log'), 'utf8')).toContain('again 19999');
  });
  it('accept() that only fails ends after five tries, with one line', () => {
    const out = py(`import threading,time,socket,re,os\nIS_WIN=False\nsleeps=[]\ntime.sleep=sleeps.append\nexec(src[src.index('def pump('):src.index('# Windows\\' own proxy setting')])\nn=PhoneNet('x',1,False)\nclass S:\n  tries=0\n  def accept(self):\n    S.tries+=1\n    raise OSError(24,'Too many open files')\nn.server=S()\nn.accept(n.server)\nprint(S.tries, len(sleeps), n.failed)`);
    expect(out).toBe('cable: the internet proxy stopped: [Errno 24] Too many open files\n5 4 99\n');
  });
});
