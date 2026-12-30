// Decision 742, with the USB cable: the copy that takes over has the cable, the phone's internet and Windows' proxy again, over the
// same port of the phone, and the old one has them back when the new one does not work (the real pc-files.py, a stand-in for adb).
import { test, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCRIPT, OWN, computer, endAll, phone, relay, setShift, sharing, until } from './helpers/cable.js';
import { pcCall, pcHealth } from '../../src/pcfiles.js';
import { forgetCable, usbIs, wayOf } from '../../src/pccable.js';

setShift(23030);
const NOW = readFileSync(SCRIPT, 'utf8');
const V = Number(/^VERSION = (\d+)/m.exec(NOW)[1]);
const NEXT = NOW.replace(/^VERSION = \d+/m, `VERSION = ${V + 1}`);
const sha = (t) => createHash('sha256').update(t).digest('hex');
beforeEach(forgetCable);
afterEach(endAll);

for (const [what, text, state] of [
  ['works', NEXT, 'done'],
  ['does not work', NEXT.replace('\nserver, give_up = None,', '\ntime.sleep(2)\nsys.exit(3)\nserver, give_up = None,'), 'back'],
])
  test(`over the cable alone: a new version that ${what}`, async () => {
    const script = join(mkdtempSync(join(tmpdir(), 'pcup-')), 'pc-files.py');
    writeFileSync(script, NOW);
    const w = await computer({ script });
    w.env.PC_FILES_UPDATE_S = '6,1';
    phone(w);
    await sharing(['--windows-proxy', '--full'], OWN, w);
    await w.said(/is on the cable/);
    const pc = w.pc();
    usbIs({ connected: true }, [pc]);
    expect((await pcHealth(pc)).version).toBe(V);
    expect(wayOf(pc).port).toBe(8766);
    const net = await relay(w.secret);
    await pcCall(pc, '/cable', { on: 8766, relay: net.port });
    await until(() => w.now().ProxyServer[1] !== OWN.ProxyServer[1], 'the proxy is set');
    await pcCall(pc, '/update', { id: 'ab'.repeat(8), to: V + 1, sha256: sha(text), was: [sha(NOW)], data: Buffer.from(text).toString('base64') }, { timeoutMs: 60000 });
    if (state === 'back') await until(() => w.now().ProxyServer[1] === OWN.ProxyServer[1], 'Windows has its own proxy while nothing serves');
    const h = await until(async () => {
      const x = await pcHealth(pc).catch(() => null);
      return x?.update?.state === state && x;
    }, state, 20000);
    expect(h.version).toBe(state === 'done' ? V + 1 : V);
    await until(() => pcCall(pc, '/cable', { on: 8766, relay: net.port }).then((s) => s.state === 'on'), 'on the cable again');
    expect(wayOf(pc)?.port).toBe(8766);
    await until(() => w.now().ProxyServer[1] !== OWN.ProxyServer[1], 'the proxy is set again');
    await w.end();
    expect(w.now()).toEqual(OWN);
    net.close();
    expect(w.out).not.toContain('Traceback');
  }, 60000);
