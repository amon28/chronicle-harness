// Lighter backups (decision 740): what is unchanged is taken from the last backup, and every backup is a whole, ordinary zip all the
// same. Many rounds of random changes, with old backups that are damaged, cut, missing or somebody else's: whatever happens, the
// newest one has exactly what is on the phone. The page's part is real; Android's is played (helpers/backupnative.js; the real one: BackupPartsTest.java).
import { afterAll, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { crc32 as zcrc } from 'node:zlib';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../../src/store.js', () => ({ conversations: {}, liveReplies: {}, workspaces: {}, art: {}, kvMove: {}, phoneReviews: {}, pics: {}, pictures: {} }));
import { unzipSync, strFromU8 } from 'fflate';
import { readBackup, readBackupFile } from '../../src/backup.js';
import { writeBackupZip } from '../../src/backupzip.js';
import { openOld, PIECES } from '../../src/backupold.js';
import { crc32, openZip } from '../../src/zipread.js';
import { ZipWriter } from '../../src/zipwrite.js';
import { checkZip, native } from './helpers/backupnative.js';

// REAL_JAVA=1: the same tests, and one more, with the app's own Java
const JAVA = process.env.REAL_JAVA ? (await import('./helpers/backupjava.js')).javaParts : null;
const javaDir = JAVA && mkdtempSync('/dev/shm/lighter-java-');
const java = JAVA?.(javaDir);

let seed = 7;
const rnd = (n) => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
};
const pick = (l) => l[rnd(l.length)];
const words = (n) => Array.from({ length: n }, () => pick(['the', 'lamp', 'Öl', '日本', 'runs', 'over', 'a hill', '😀', '"quoted"', '\\n', 'x'.repeat(rnd(40))])).join(' ');
const chat = (id) => ({ id, title: words(3), updatedAt: rnd(1e9), messages: Array.from({ length: rnd(60) }, (_, k) => ({ role: k % 2 ? 'assistant' : 'user', content: words(1 + rnd(120)) })) });
const file = () => {
  const kind = rnd(6);
  if (kind === 0) return ['png', randomBytes(rnd(90000))];
  if (kind === 1) return ['txt', Buffer.alloc(rnd(3))];
  if (kind === 2) return ['mp4', randomBytes(300000 + rnd(90000))];
  return ['md', Buffer.from(words(1 + rnd(900)))];
};
const world = () => ({ chats: new Map(), ws: new Map(), art: new Map(), pics: new Map(), n: 0 });
const picId = (n) => n.toString(16).padStart(20, '0') + '.jpg';
function change(w, times) {
  for (let i = 0; i < times; i++) {
    const id = `c${rnd(14)}`;
    const what = rnd(12);
    if (what < 3) w.chats.set(id, chat(id));
    else if (what === 3) (w.chats.delete(id), w.ws.delete(id));
    else if (what === 4 && w.chats.has(id)) w.chats.get(id).messages.push({ role: 'user', content: words(5) });
    else if (what < 8) {
      const [end, data] = file();
      (w.ws.get(id) || w.ws.set(id, new Map()).get(id)).set(`dir ${rnd(3)}/f${rnd(9)}.${end}`, { data: new Uint8Array(data), mtime: 1.7e12 + rnd(1e9) });
    } else if (what === 8) {
      // the same size and date, another content: a date or a size is never believed
      for (const m of w.ws.values()) for (const f of m.values()) if (f.data.length > 600 && !rnd(5)) (f.data = f.data.slice()), (f.data[rnd(f.data.length)] ^= 1);
    } else if (what === 9) w.ws.get(id)?.delete([...(w.ws.get(id)?.keys() || [])][0]);
    else if (what === 10) w.art.set(`a${rnd(4)}`, `data:image/png;base64,${randomBytes(20000 + rnd(900)).toString('base64')}`);
    else w.pics.set(picId(rnd(9)), new Uint8Array(randomBytes(1000 + rnd(50000))));
  }
}
const source = (w) => ({
  chatIds: async () => [...w.chats.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((c) => c.id),
  chat: async (id) => structuredClone(w.chats.get(id)),
  wsIds: async () => [...w.ws.keys()].sort(),
  ws: async (id) => ({ files: Object.fromEntries([...w.ws.get(id)].sort()) }),
  artKeys: async () => [...w.art.keys()].sort(),
  art: async (id) => w.art.get(id),
  picKeys: async () => [...w.pics.keys()].sort(),
  pic: async (id) => w.pics.get(id),
});
const blob = (b) => new Blob([b]);
const cutNow = () => {
  throw Object.assign(new Error('cut'), { cut: true });
};
/** The folder on the disk, for the real Java. */
const onDisk = { get: (n) => (existsSync(join(javaDir, n)) ? readFileSync(join(javaDir, n)) : undefined), set: (n, b) => writeFileSync(join(javaDir, n), b), delete: (n) => rmSync(join(javaDir, n), { force: true }) };
afterAll(() => java && (java.end(), rmSync(javaDir, { recursive: true })));
/** One backup, as autobackup.js makes it: from `from` if there is one, and anew when something in that one is not what its list says. */
async function make(w, from, { settings = { memories: [], personas: [] }, cut = () => false, kills = null } = {}) {
  const log = { parts: 0, copied: 0 };
  const disk = java ? onDisk : new Map();
  disk.delete('old');
  if (from) disk.set('old', Buffer.from(from));
  const add = async (n, b, append) => {
    if (cut()) throw Object.assign(new Error('cut'), { cut: true });
    if (java && append) appendFileSync(join(javaDir, n), b);
    else disk.set(n, append ? Buffer.concat([disk.get(n), b]) : Buffer.from(b));
  };
  const api = java || native({ get: (n) => disk.get(n), add, log });
  for (let old = from ? await openOld(blob(from)) : null, again = false; ; old = null, again = true) {
    let first = true;
    disk.delete('new');
    try {
      const r = await writeBackupZip(source(w), { head: { app: 'chronicle', version: 1, exportedAt: 'now', settings }, breathe: async () => {}, pieces: true, old }, async (out) => {
        if (out instanceof Uint8Array) await add('new', out, !first);
        else (log.parts += java ? out.filter((p) => p.sha).length : 0), java && cut() && (await java.kill(), cutNow()), kills?.(), await api.writeParts({ path: 'new', from: 'old', append: !first, parts: out.map((p) => (p instanceof Uint8Array ? { b64: Buffer.from(p).toString('base64'), len: p.length } : p)) });
        first = false;
      });
      const zip = disk.get('new');
      expect(r.size).toBe(zip.length);
      return { zip, log, again, taken: r.taken };
    } catch (e) {
      if (e.code !== 'OLD' || !old) throw e;
    }
  }
}
/** (async: with the real Java it also looks) */
const looks = async (zip) => {
  if (!java) return checkZip(zip);
  onDisk.set('look', zip);
  return java.checkZip({ path: 'look' });
};
/** Everything the present readers get out of it is what is on the phone, byte for byte. */
async function same(zip, w) {
  expect(await looks(zip)).toMatchObject({ whole: true, badCount: 0 });
  for (const [how, b] of [['at once', readBackup(new Uint8Array(zip))], ['from the file', await readBackupFile(blob(zip))]]) {
    expect(b.data.conversations, how).toEqual(await Promise.all((await source(w).chatIds()).map(source(w).chat)));
    expect(b.art).toEqual(Object.fromEntries(w.art));
    expect(Object.keys(b.pics).sort()).toEqual([...w.pics.keys()].sort());
    for (const [id, d] of w.pics) expect(Buffer.from(typeof b.pics[id] === 'function' ? await b.pics[id]() : b.pics[id]).equals(d)).toBe(true);
    for (const [id, files] of w.ws) {
      const got = (typeof b.ws === 'function' ? await b.ws(id) : b.ws[id]) || {};
      expect(Object.keys(got).sort()).toEqual([...files.keys()].sort());
      for (const [p, f] of files) {
        expect(Buffer.from(got[p].data).equals(f.data), `${id}/${p}`).toBe(true);
        expect(got[p].mtime).toBe(f.mtime);
      }
    }
    if (b.damaged) expect(b.damaged).toEqual([]);
  }
}

describe('the checksum, sixteen bytes a step', () => {
  it('is that of every other program, for every length and start', () => {
    const b = randomBytes(5000);
    for (let i = 0; i < 400; i++) {
      const from = i % 17;
      const part = b.subarray(from, from + (i < 70 ? i : rnd(4900)));
      const cut = rnd(part.length + 1);
      expect(crc32(part)).toBe(zcrc(part));
      expect(crc32(part.subarray(cut), crc32(part.subarray(0, cut)))).toBe(zcrc(part));
    }
  });
});

describe('a backup made from the last one', () => {
  it('unchanged: next to nothing is made anew, and one changed file or chat is', async () => {
    const w = world();
    for (let i = 0; i < 12; i++) w.chats.set(`c${i}`, chat(`c${i}`));
    w.ws.set('c1', new Map([['a.mp4', { data: new Uint8Array(randomBytes(900000)), mtime: 1.7e12 }], ['b.md', { data: new TextEncoder().encode(words(4000)), mtime: 1.7e12 }]]));
    const a = await make(w, null);
    expect(a.log.parts).toBe(0);
    const b = await make(w, a.zip);
    expect(b.zip.length - b.taken).toBeLessThan(12000);
    w.chats.get('c3').messages.push({ role: 'user', content: 'one more' });
    w.ws.get('c1').get('b.md').data = new TextEncoder().encode('new');
    const c = await make(w, b.zip);
    await same(c.zip, w);
    expect(c.log.parts).toBeLessThan(b.log.parts);
    expect(c.zip.length - c.taken).toBeLessThan(40000);
  });
  it('works from a backup of an earlier version too, which has no list of pieces', async () => {
    const w = world();
    change(w, 80);
    const parts = [];
    await writeBackupZip(source(w), { head: { app: 'chronicle', version: 1, settings: {} }, breathe: async () => {} }, async (c) => void parts.push(Buffer.from(c)));
    const before = Buffer.concat(parts);
    expect(unzipSync(new Uint8Array(before))[PIECES]).toBeUndefined();
    const r = await make(w, before);
    expect(r.taken).toBeGreaterThan(before.length / 2);
    await same(r.zip, w);
  });
  it('150 rounds of random changes; the last backup is damaged, cut, swapped or gone at random: the newest always has everything', async () => {
    const w = world();
    change(w, 60);
    let last = null;
    let before = null;
    let anew = 0;
    let took = 0;
    const dir = mkdtempSync(join(tmpdir(), 'lighter-'));
    for (let i = 0; i < 150; i++) {
      change(w, rnd(8));
      let from = last;
      const luck = last ? rnd(12) : 99;
      if (luck === 0) from = null;
      else if (luck === 1) from = last.subarray(0, rnd(last.length));
      else if (luck < 6) for (let k = 0, b = (from = Buffer.from(last)); k < 1 + rnd(3); k++) b[luck === 2 ? b.length - 1 - rnd(Math.min(b.length, 6000)) : rnd(b.length)] ^= 1 << rnd(8);
      else if (luck === 6) from = before || last;
      else if (luck === 7) from = randomBytes(50000);
      const r = await make(w, from);
      await same(r.zip, w);
      if (r.again) anew++;
      if (r.taken) took++;
      before = last;
      last = r.zip;
      if (i % 10 === 0) writeFileSync(join(dir, `${i}.zip`), last);
    }
    console.log(`taken from the last one: ${took}, made anew after damage was met: ${anew} of 150`);
    expect(anew).toBeGreaterThan(5); // damage was met, and noticed
    expect(took).toBeGreaterThan(50);
    // another program opens each and finds nothing wrong
    const said = execFileSync('python3', ['-I', '-c', 'import glob,sys,zipfile,json\nn=0\nfor f in glob.glob(sys.argv[1]+"/*.zip"):\n    z=zipfile.ZipFile(f)\n    assert z.testzip() is None\n    json.loads(z.read("backup.json"))\n    n+=1\nprint(n)', dir]);
    expect(String(said).trim()).toBe('15');
    rmSync(dir, { recursive: true });
  }, 120000);
  it('cut off at each of its writes, the last one stays as it is and the next one is whole', async () => {
    const w = world();
    change(w, 90);
    const a = (await make(w, null)).zip;
    const kept = Buffer.from(a);
    change(w, 10);
    for (let at = 1; ; at++) {
      let n = 0;
      const r = await make(w, a, { cut: () => ++n === at }).catch((e) => (e.cut ? null : Promise.reject(e)));
      expect(a.equals(kept)).toBe(true);
      if (r) break;
      const next = await make(w, a);
      await same(next.zip, w);
    }
  });
  it.runIf(JAVA)('the real Java killed in the middle of copying, 60 times', async () => {
    const w = world();
    change(w, 90);
    for (let i = 0; i < 12; i++) w.ws.set(`big${i}`, new Map([['v.mp4', { data: new Uint8Array(randomBytes(9 << 20)), mtime: 1.7e12 }]]));
    const a = (await make(w, null)).zip;
    let killed = 0;
    for (let i = 0; i < 60; i++) {
      const timers = [];
      const r = await make(w, a, { kills: () => timers.push(setTimeout(() => java.kill(), rnd(120))) }).catch((e) => (e.cut ? null : Promise.reject(e)));
      timers.forEach(clearTimeout);
      expect(onDisk.get('old').equals(a)).toBe(true);
      if (!r) {
        killed++;
        await new Promise((ok) => setTimeout(ok, 150));
        expect(await looks(onDisk.get('new') || Buffer.alloc(0))).toMatchObject({ whole: false });
      }
      if (i % 10 === 0) await same((await make(w, a)).zip, w);
    }
    expect(killed).toBeGreaterThan(20);
  }, 240000);
  it('the list of pieces lies: nothing wrong gets in', async () => {
    const w = world();
    for (let i = 0; i < 6; i++) w.chats.set(`c${i}`, { ...chat(`c${i}`), messages: [{ role: 'user', content: words(900) }] });
    const a = (await make(w, null)).zip;
    const list = JSON.parse(strFromU8(unzipSync(new Uint8Array(a))[PIECES]));
    for (const lie of [(c) => (c[1] += 1), (c) => (c[2] -= 1), (c) => (c[2] -= 5), (c) => (c[2] += 40), (c, l) => ([c[1], l[2][1]] = [l[2][1], c[1]]), (c, l) => (c[2] += l[2][2]), (c) => (c[1] = -4), (c) => (c[1] = 'x'), (c) => (c[4] = 'f'.repeat(64))]) {
      const l = structuredClone(list);
      lie(l.chats[1], l.chats);
      // the same zip with that list instead
      const z = await openZip(blob(a));
      const out = [];
      const zip = new ZipWriter((b) => out.push(Buffer.from(b)));
      const json = z.info('backup.json');
      zip.copy('backup.json', json, a.subarray(json.local + 41, json.local + 41 + json.comp));
      zip.file(PIECES).push(new TextEncoder().encode(JSON.stringify(l)), true);
      zip.end();
      const r = await make(w, Buffer.concat(out));
      await same(r.zip, w);
    }
  });
});

describe('a made-up old backup in the folder', () => {
  const zipOf = async (files) => {
    const out = [];
    const z = new ZipWriter((c) => out.push(Buffer.from(c)));
    for (const [name, b, o] of files) z.file(name, o).push(b, true);
    z.end();
    return Buffer.concat(out);
  };
  it('a very long list, or a pieces.json that unpacks to very much, is not taken into memory', async () => {
    const asked = [];
    const far = (b) => ({ size: b.length, slice: (x, y) => (asked.push(y - x), blob(b).slice(x, y)) });
    const b = Buffer.concat([await zipOf([['backup.json', randomBytes(900)]])]);
    // its end says that the list is 65 MB long, and that is there
    const long = Buffer.concat([Buffer.alloc(65 << 20), b.subarray(-22)]);
    long.writeUInt32LE(65 << 20, long.length - 10);
    long.writeUInt32LE(0, long.length - 6);
    expect(await openOld(far(long))).toBe(null);
    expect(Math.max(...asked)).toBeLessThan(1 << 20);
    const bomb = await zipOf([['backup.json', randomBytes(900)], [PIECES, Buffer.alloc((64 << 20) + 1, 32)]]);
    asked.length = 0;
    expect(await openOld(far(bomb))).toBeTruthy();
    expect(Math.max(...asked)).toBeLessThan(66000); // (its end; pieces.json was not read)
  });
  it('a file that unpacks to the same, but was padded, is not taken', async () => {
    const text = Buffer.from(words(4000));
    const { deflateRawSync } = await import('node:zlib');
    const plain = deflateRawSync(text);
    const entry = (comp) => {
      const n = Buffer.from('a.txt');
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0), h.writeUInt16LE(8, 8), h.writeUInt16LE(n.length, 26);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0), c.writeUInt16LE(8, 10), c.writeUInt32LE(zcrc(text), 16), c.writeUInt32LE(comp.length, 20), c.writeUInt32LE(text.length, 24), c.writeUInt16LE(n.length, 28);
      const e = Buffer.alloc(22);
      e.writeUInt32LE(0x06054b50, 0), e.writeUInt16LE(2, 8), e.writeUInt16LE(2, 10), e.writeUInt32LE(2 * 46 + 5 + 11, 12), e.writeUInt32LE(30 + 5 + comp.length, 16);
      const j = Buffer.from('backup.json');
      const cj = Buffer.from(c);
      cj.writeUInt16LE(j.length, 28);
      return Buffer.concat([h, n, comp, c, n, cj, j, e]);
    };
    const padded = Buffer.concat([...Array(20000).fill(Buffer.from([0, 0, 0, 0xff, 0xff])), plain]); // empty blocks first
    const { sha256Hex } = await import('../../src/backupold.js');
    const sha = await sha256Hex(text);
    expect((await openZip(blob(entry(plain)))).names).toEqual(['a.txt', 'backup.json']);
    expect((await openOld(blob(entry(plain)))).file('a.txt', text.length, sha, () => zcrc(text))).toBeTruthy();
    expect((await openOld(blob(entry(padded)))).file('a.txt', text.length, sha, () => zcrc(text))).toBe(null);
  });
});
