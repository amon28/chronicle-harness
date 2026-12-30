// Lighter backups on the computer (decision 740): what the last backup there has already is taken from it, each stretch proved by its
// SHA-256, and in the end the whole file is compared as always. src/pcbackup.js against the real scripts/pc-files.py, with real zips.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http, SCRIPT, sleep, until } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';
import { checkZip } from './helpers/backupnative.js';
import { writeBackupZip } from '../../src/backupzip.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const B = await import('../../src/pcbackup.js');
const { pcCall } = await import('../../src/pcfiles.js');

let dir;
let disk;
let world;
const made = [];
const use = (o) => ((globalThis.__ocmPhoneFolder = disk = phoneFolder(dir, o)), disk);
beforeEach(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  made.push((dir = mkdtempSync(join(tmpdir(), 'pcl-'))));
  world = { chats: new Map(), files: new Map(), n: 0 };
  for (let i = 0; i < 6; i++) world.files.set(`f${i}.jpg`, new Uint8Array(randomBytes(500000 + i)));
  for (let i = 0; i < 5; i++) talk(i);
  use();
});
afterEach(async () => {
  await endAll();
  for (const k of ['__ocmPhoneFolder', 'localStorage', '__ocmPcHttp', '__ocmPcAwayMs']) delete globalThis[k];
});
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const talk = (i) => world.chats.set(`c${i}`, { id: `c${i}`, title: `Chat ${i}`, messages: Array.from({ length: 4 }, () => ({ role: 'user', content: randomBytes(90000).toString('base64') })) });
const DIR = 'Chronicle backups';
const at = (w, n = '') => join(w.share, DIR, n);
const on = (w) => B.changePcBackup((s) => Object.assign(s, { on: true, pc: w.pc.id }));
const day = (i) => `chronicle-backup-2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}-0800.zip`;
async function zip() {
  const out = [];
  await writeBackupZip(
    { chatIds: async () => [...world.chats.keys()], chat: async (id) => world.chats.get(id), wsIds: async () => ['c1'], ws: async () => ({ files: Object.fromEntries([...world.files].map(([n, data]) => [n, { data, mtime: 1.7e12 }])) }), artKeys: async () => [] },
    { head: { app: 'chronicle', at: ++world.n, settings: {} }, breathe: async () => {}, pieces: true },
    async (c) => void out.push(Buffer.from(c)),
  );
  return Buffer.concat(out);
}
/** A new automatic backup, and it goes. → { b, name, ok, sent: bytes that went over the network } */
async function backup(w, o = {}) {
  const b = o.b || (await zip());
  const name = day(world.n);
  writeFileSync(join(dir, name), b);
  B.queueBackup({ uri: 'content://b', name, size: b.length });
  const before = disk.log.parts.length;
  const ok = await B.copyWaiting({ pcs: [w.pc], now: true });
  return { b, name, ok, sent: disk.log.parts.slice(before).reduce((x, n) => x + n, 0) };
}
const good = (w, r) => {
  expect(r.ok, B.readPcBackup().why).toBe(true);
  expect(readFileSync(at(w, r.name)).equals(r.b)).toBe(true);
};

describe('a new backup made up of the last one there', () => {
  it('only what is new is sent; the new one needs no other: the older ones deleted or damaged, it is whole', async () => {
    const w = await computer();
    on(w);
    const a = await backup(w);
    good(w, a);
    expect(a.sent).toBe(a.b.length);
    const same = await backup(w);
    good(w, same);
    expect(same.sent).toBeLessThan(20000);
    world.files.set('f2.jpg', new Uint8Array(randomBytes(500002)));
    world.files.set('new.jpg', new Uint8Array(randomBytes(70000)));
    world.chats.get('c3').messages.push({ role: 'user', content: 'one more' });
    const c = await backup(w);
    good(w, c);
    expect(c.sent).toBeGreaterThan(570000);
    expect(c.sent).toBeLessThan(1500000); // the picture, the small one, one chat; and short pieces between
    expect(w.out).toMatch(/of them from the backup before/);
    expect(B.readPcBackup().last.sent).toBe(c.sent);
    expect(B.pcBackupState(B.readPcBackup(), { size: String, date: String })).toContain(`compared; ${c.sent} of it had to be sent)`);
    for (const r of [a, same]) rmSync(at(w, r.name));
    expect(checkZip(readFileSync(at(w, c.name)))).toMatchObject({ whole: true });
    execFileSync('python3', ['-I', '-m', 'zipfile', '-t', at(w, c.name)]);
  }, 30000);

  it('40 rounds of changes, the last one there damaged, cut, changed with its old time, exchanged or gone: always the same byte for byte', async () => {
    const w = await computer();
    on(w);
    good(w, await backup(w));
    let saved = 0;
    let total = 0;
    for (let i = 0; i < 40; i++) {
      const r = Math.random();
      if (r < 0.4) world.files.set(`f${Math.floor(Math.random() * 8)}.jpg`, new Uint8Array(randomBytes(300000 + Math.floor(Math.random() * 300000))));
      else if (r < 0.6) world.files.delete([...world.files.keys()][0]);
      else if (r < 0.8) talk(Math.floor(Math.random() * 7));
      else if (r < 0.9) world.chats.delete([...world.chats.keys()][0]);
      const here = readdirSync(at(w)).filter((n) => n.endsWith('.zip')).sort();
      const last = at(w, here.at(-1));
      const harm = i % 8;
      const st = statSync(last);
      const b = readFileSync(last);
      if (harm === 1) for (let k = 0; k < 3; k++) b[Math.floor(Math.random() * b.length)] ^= 8;
      else if (harm === 2) b[b.length - 1 - Math.floor(Math.random() * 3000)] ^= 1; // its list
      else if (harm === 3) rmSync(last);
      else if (harm === 4) randomBytes(b.length).copy(b);
      if ([1, 2, 4].includes(harm)) {
        writeFileSync(last, b); // of the same size, and with the time it had: as a bad disk would do it
        utimesSync(last, st.atime, new Date(st.mtimeMs));
      }
      const got = await backup(w);
      good(w, got);
      if (harm > 5) {
        saved += got.b.length - got.sent;
        total += got.b.length;
      }
    }
    expect(saved).toBeGreaterThan(total * 0.5);
  }, 120000);

  it('an older pc-files.py, a folder that cannot be read at a place, an app without it: all of it is sent', async () => {
    const w = await computer();
    on(w);
    good(w, await backup(w));
    use({ noTail: true });
    let r = await backup(w);
    good(w, r);
    expect(r.sent).toBe(r.b.length);
    use();
    delete disk.sendTail;
    r = await backup(w);
    good(w, r);
    expect(r.sent).toBe(r.b.length);
    use();
    await w.end();
    const text = readFileSync(SCRIPT, 'utf8');
    const old = text.replace('"/put/plan": do_put_plan, "/put/have": do_put_have, ', '').replace(/, \*\*\(\{"plan": True\}[^\n]*/, '}').replace(/\nVERSION = \d+[^\n]*\n/, '\nVERSION = 13\n');
    expect(text.length - old.length).toBeGreaterThan(100);
    writeFileSync(join(w.dir, 'old.py'), old);
    const before = await computer({ dir: w.dir, script: join(w.dir, 'old.py') });
    before.pc.id = w.pc.id;
    r = await backup(before);
    good(w, r);
    expect(r.sent).toBe(r.b.length);
  }, 30000);

  it('another phone’s backup is never used, and never told about', async () => {
    const w = await computer();
    on(w);
    good(w, await backup(w));
    B.changePcBackup((s) => (s.owner = 'f'.repeat(32)));
    const r = await backup(w);
    good(w, r);
    expect(r.sent).toBe(r.b.length);
  });

  it('the computer’s program is killed at each question: nothing half stays under a backup’s name, and the next one is whole', async () => {
    let w = await computer({ env: { PC_FILES_PUT_QUIET: '1' } });
    const id = w.pc.id;
    globalThis.__ocmPcAwayMs = 300;
    on(w);
    good(w, await backup(w));
    for (let k = 1; k <= 4; k++) {
      world.files.set(`k${k}.jpg`, new Uint8Array(randomBytes(400000)));
      let n = 0;
      const kill = async () => ++n === k && setTimeout(() => w.end('SIGKILL'), Math.random() * 6);
      use({ onSkim: kill, onPiece: async () => void (await kill()) });
      const r = await backup(w);
      const seen = readdirSync(at(w)).filter((x) => x.endsWith('.zip'));
      if (!r.ok) expect(seen).not.toContain(r.name);
      for (const f of seen) expect(checkZip(readFileSync(at(w, f)))).toMatchObject({ whole: true });
      await w.end('SIGKILL');
      w = await computer({ dir: w.dir, env: { PC_FILES_PUT_QUIET: '1' } });
      w.pc.id = id;
      use();
      good(w, await backup(w));
      await until(() => !readdirSync(at(w)).some((x) => x.includes('.part')), 'what was half there goes');
    }
  }, 240000);

  it('a full disk in the middle of what is taken: said, and nothing stays', async () => {
    const w = await computer();
    on(w);
    good(w, await backup(w));
    await w.end();
    const small = await computer({ dir: w.dir, limit: 1500 });
    small.pc.id = w.pc.id;
    const r = await backup(small);
    expect(r.ok).toBe(false);
    expect(readdirSync(at(w))).toEqual([day(1)]);
    await sleep(50);
    expect(existsSync(join(small.conf, 'incoming')) ? readdirSync(join(small.conf, 'incoming')) : []).toEqual([]);
  });

  it('what a wrong phone may ask: only a yes or no about its own backup, in the stretches named, and no list too long', async () => {
    const w = await computer();
    on(w);
    good(w, await backup(w));
    const { owner } = B.readPcBackup();
    const call = (r, o) => pcCall(w.pc, r, o).catch((e) => ({ status: e.status, error: e.message }));
    const size = 5e6;
    const plain = await call('/put', { path: 'proj/x.bin', size });
    expect(plain.plan).toBeUndefined();
    expect(await call('/put/plan', { id: plain.id, end: 'AAAA' })).toMatchObject({ status: 400 });
    expect(await call('/put/have', { id: plain.id, at: 0, n: 100, sha256: 'a'.repeat(64) })).toEqual({ same: false, have: 0 });
    const mine = await call('/put', { path: `proj/${DIR}/${day(20)}`, size, owner, mkdirs: true });
    expect(mine.plan).toBe(true);
    for (const end of ['', 'x', 5, 'A'.repeat(200), Buffer.alloc(size + 1).toString('base64')]) expect((await call('/put/plan', { id: mine.id, end })).runs || []).toEqual([]);
    // a list that says it is 4 GB long, and one that lies about every place
    const e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0);
    e.writeUInt32LE(0xfffffff0, 12);
    expect(await call('/put/plan', { id: mine.id, end: e.toString('base64') })).toEqual({ runs: [] });
    // 1.5 MB that unpack to 1.5 GB, and are said to be 1,000 bytes
    const bomb = execFileSync('python3', ['-I', '-c', `
import io, sys, zipfile, struct
b = io.BytesIO()
with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
    with z.open("pieces.json", "w") as f:
        for _ in range(1500): f.write(b" " * (1 << 20))
b = bytearray(b.getvalue())
i = b.rfind(b"PK\\1\\2")
b[i + 24:i + 28] = struct.pack("<I", 1000)
sys.stdout.buffer.write(b)`], { maxBuffer: 1 << 28 });
    const third = await call('/put', { path: `proj/${DIR}/${day(21)}`, size: bomb.length, owner, mkdirs: true });
    const top = () => Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${w.proc.pid}/status`, 'utf8'))[1]) >> 10;
    expect(await call('/put/plan', { id: third.id, end: bomb.toString('base64') })).toEqual({ runs: [] });
    if (process.platform === 'linux') expect(top()).toBeLessThan(300);
    for (const o of [{ at: 0, n: -5 }, { at: 0, n: 1 << 30 }, { at: 0, n: 5, sha256: 'x' }]) expect(await call('/put/have', { id: mine.id, sha256: 'a'.repeat(64), ...o })).toMatchObject({ status: 400 });
    expect(await call('/put/have', { id: mine.id, at: 7, n: 5, sha256: 'a'.repeat(64) })).toMatchObject({ status: 409 });
    expect(await call('/put/have', { id: mine.id, at: 0, n: 5, sha256: 'a'.repeat(64) })).toEqual({ same: false, have: 0 });
  }, 30000);
});
