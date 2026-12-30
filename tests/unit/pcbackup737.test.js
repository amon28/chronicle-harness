// The automatic backup, also on a computer (decision 737): src/pcbackup.js against the real scripts/pc-files.py. What must never
// happen: a copy called done that is not the same, a file deleted or written over that this feature did not make.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http, SECRET, until } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { pcCall } = await import('../../src/pcfiles.js');
const B = await import('../../src/pcbackup.js');
const C = await import('../../src/pccable.js');
const { localEntries } = await import('../../src/movedata.js');

/** One phone: its own localStorage and folder. */
const phone = () => {
  const m = new Map();
  return { dir: mkdtempSync(join(tmpdir(), 'phone-')), store: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), key: (i) => [...m.keys()][i], get length() { return m.size; } }, n: 0 };
};
let me;
const use = (p, o) => {
  globalThis.localStorage = p.store;
  globalThis.__ocmPhoneFolder = phoneFolder(p.dir, o);
  return (me = p);
};
beforeEach(() => {
  C.forgetCable();
  use(phone());
});
afterEach(async () => {
  await endAll();
  delete globalThis.__ocmPhoneFolder;
  delete globalThis.localStorage;
  delete globalThis.__ocmPcHttp;
  delete globalThis.__ocmPcAwayMs;
});
const DIR = 'Chronicle backups';
const at = (w, n = '') => join(w.share, DIR, n);
const there = (w) => (existsSync(at(w)) ? readdirSync(at(w)).sort() : []);
const on = (w, more = {}) => B.changePcBackup((s) => Object.assign(s, { on: true, pc: w.pc.id, ...more }));
const name = (i) => `chronicle-backup-2026-12-${String(i).padStart(2, '0')}-0800.zip`;
/** A new automatic backup on this phone, and it goes. */
const backup = async (w, i = ++me.n, o = {}) => {
  const b = randomBytes(300000 + i);
  writeFileSync(join(me.dir, name(i)), b);
  B.queueBackup({ uri: 'content://b', name: name(i), size: b.length });
  return { b, name: name(i), ok: await B.copyWaiting({ pcs: [w.pc], now: true, ...o }) };
};
const s = () => B.readPcBackup();

it('off by default: nothing is queued, nothing is sent; and the switch does not travel in a backup or a move', async () => {
  const w = await computer();
  const r = await backup(w);
  expect(r.ok).toBe(false);
  expect(s()).toMatchObject({ on: false, waiting: null });
  on(w);
  expect(Object.keys(localEntries(me.store))).toEqual([]);
  expect(there(w)).toEqual([]);
});

it('each goes, is the same byte for byte, and the newest 3 stay', async () => {
  const w = await computer();
  on(w);
  let last;
  for (let i = 1; i <= 5; i++) expect((last = await backup(w)).ok).toBe(true);
  expect(there(w)).toEqual([name(3), name(4), name(5)]);
  expect(readFileSync(at(w, name(5))).equals(last.b)).toBe(true);
  expect(s()).toMatchObject({ waiting: null, why: '', last: { pc: 'Desk', name: name(5), size: last.b.length } });
  expect(s().sent.map((f) => f.path)).toEqual([3, 4, 5].map((i) => `proj/${DIR}/${name(i)}`));
  expect(w.notes('backups')).toHaveLength(3);
  expect(w.out).toMatch(/deleted proj\/Chronicle backups\/chronicle-backup-2026-12-01-0800\.zip/);
}, 20000);

describe('only what this feature made is ever deleted, or written over', () => {
  it('changed, renamed, exchanged for a link, or put there by the user: it stays', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    writeFileSync(at(w, name(20)), 'the user copied this one here by hand'); // our name, not our file
    writeFileSync(at(w, 'notes.txt'), 'mine');
    const old = readFileSync(at(w, name(1)));
    old[7] ^= 1;
    writeFileSync(at(w, name(1)), old); // the same size, one bit
    renameSync(at(w, name(2)), at(w, 'keep this one.zip'));
    const elsewhere = join(w.share, 'elsewhere.zip');
    renameSync(at(w, name(3)), elsewhere);
    symlinkSync(elsewhere, at(w, name(3)));
    for (let i = 0; i < 5; i++) await backup(w, 5 + i);
    expect(there(w)).toEqual([name(1), name(3), name(7), name(8), name(9), name(20), 'keep this one.zip', 'notes.txt'].sort());
    expect(existsSync(elsewhere)).toBe(true);
    expect(readFileSync(at(w, name(20)), 'utf8')).toBe('the user copied this one here by hand');
    expect(s().sent.map((f) => f.path.split('/').pop())).toEqual([7, 8, 9].map(name)); // the others are not ours any more
  }, 20000);
  it('one that was only touched (another time, the same content) is still ours', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    utimesSync(at(w, name(1)), 5, 5);
    await backup(w);
    expect(there(w)).toEqual([name(2), name(3), name(4)]);
  }, 20000);
  it('a file of that name that is not ours is never written over: the copy gets another name', async () => {
    const w = await computer();
    on(w);
    mkdirSync(at(w), { recursive: true });
    writeFileSync(at(w, name(1)), 'not ours');
    const r = await backup(w);
    expect(r.ok).toBe(true);
    expect(readFileSync(at(w, name(1)), 'utf8')).toBe('not ours');
    expect(readFileSync(at(w, name(1).replace('.zip', '-2.zip'))).equals(r.b)).toBe(true);
  }, 20000);
  it('two phones that send to the same folder do not touch each other’s', async () => {
    const w = await computer();
    const a = me;
    const b = phone();
    on(w);
    use(b);
    on(w);
    for (let i = 0; i < 5; i++) {
      use(a);
      expect((await backup(w)).ok).toBe(true);
      use(b);
      expect((await backup(w)).ok).toBe(true); // the same names, the same minute
    }
    const all = there(w);
    expect(all).toHaveLength(6);
    for (const p of [a, b]) {
      use(p);
      for (const i of [3, 4, 5]) expect(all.some((n) => readFileSync(at(w, n)).equals(readFileSync(join(p.dir, name(i)))))).toBe(true);
    }
  }, 30000);
  it('the computer deletes nothing on a word alone: not with the secret, not with a wrong owner, size or sum, not a newest one', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    writeFileSync(join(w.share, 'taxes.pdf'), 'x');
    const files = [...s().sent.map(({ path, size, sha256 }) => ({ path, size, sha256 })), { path: 'proj/taxes.pdf', size: 1, sha256: '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881' }, { path: 'proj/../../x' }, {}];
    const thin = (b) => pcCall(w.pc, '/backups/thin', b);
    await expect(thin({ files })).rejects.toThrow(/owner is missing/);
    for (const owner of ['f'.repeat(32), s().owner]) expect((await thin({ owner, files })).deleted).toEqual([]);
    expect(there(w)).toHaveLength(3);
    expect(existsSync(join(w.share, 'taxes.pdf'))).toBe(true);
    // a fourth lies there, and thin is asked with wrong sums
    const four = { owner: s().owner, path: `proj/${DIR}/${name(4)}`, size: 3, mkdirs: true };
    const { id } = await pcCall(w.pc, '/put', four);
    await fetch(`${w.pc.url}/put/piece?id=${id}&at=0`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: 'abc' });
    await pcCall(w.pc, '/put/done', { id, size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
    const wrong = await thin({ owner: s().owner, files: files.slice(0, 1).map((f) => ({ ...f, sha256: '0'.repeat(64) })) });
    expect([wrong.deleted, wrong.kept[0].why]).toEqual([[], 'not known here as a backup of this phone']);
    expect(there(w)).toHaveLength(4);
    // and an owner's /put takes no other name and goes over nothing
    await expect(pcCall(w.pc, '/put', { owner: s().owner, path: 'proj/taxes.pdf', size: 3 })).rejects.toThrow(/only an automatic backup/);
    await expect(pcCall(w.pc, '/put', four)).rejects.toMatchObject({ status: 409, answer: { same: { size: 3 } } });
    const ro = await computer({ args: [] });
    await expect(pcCall(ro.pc, '/backups/thin', { owner: s().owner, files })).rejects.toThrow(/read-only/);
  }, 20000);
  it('nothing goes when the new copy did not pass', async () => {
    const w = await computer({ secret: 'short-secret' });
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    use(me, { onPiece: (n, x) => void (x.piece[9] ^= 1) });
    expect((await backup(w)).ok).toBe(false);
    expect(there(w)).toEqual([1, 2, 3].map(name));
    expect(s().why).toMatch(/SHA-256 differs/);
    expect(s().tries).toBe(1);
  }, 20000);
  it('a damaged newest one does not count as one of the 3', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    writeFileSync(at(w, name(3)), 'cut');
    await backup(w);
    expect(there(w)).toEqual([1, 2, 3, 4].map(name));
    await backup(w);
    expect(there(w)).toEqual([2, 3, 4, 5].map(name));
  }, 20000);
});

describe('when it is tried', () => {
  it('not there: remembered; not asked again within 10 minutes; only the newest goes then', async () => {
    const w = await computer();
    on(w);
    let asked = 0;
    globalThis.__ocmPcHttp = async () => (asked++, Promise.reject(new Error('No route to host')));
    await backup(w);
    expect(s()).toMatchObject({ why: 'Desk was not reachable', tries: 0, waiting: { name: name(1) } });
    asked = 0;
    expect(await B.copyWaiting({ pcs: [w.pc] })).toBe(false);
    expect(asked).toBe(0);
    await backup(w);
    delete globalThis.__ocmPcHttp;
    B.changePcBackup((x) => (x.at -= B.GAP_MS + 1));
    expect(await B.copyWaiting({ pcs: [w.pc] })).toBe(true);
    expect(there(w)).toEqual([name(2)]);
  }, 20000);
  it('one that breaks off again and again is given up until the next backup, or your tap', async () => {
    const w = await computer();
    on(w);
    use(me, { onPiece: () => Promise.reject(new Error('reset')) });
    globalThis.__ocmPcAwayMs = 1;
    writeFileSync(join(me.dir, name(1)), randomBytes(3e6));
    B.queueBackup({ uri: 'content://b', name: name(1), size: 3e6 });
    let tried = 0;
    for (let i = 0; i < 9; i++) {
      const before = globalThis.__ocmPhoneFolder.log.opened;
      B.changePcBackup((x) => (x.at = 0));
      use(me, { onPiece: (n) => (n > 1 ? Promise.reject(new Error('reset')) : '') });
      void before;
      await B.copyWaiting({ pcs: [w.pc] });
      tried += globalThis.__ocmPhoneFolder.log.opened;
    }
    expect(tried).toBe(5);
    expect(B.pcBackupState(s(), { size: String, date: String })).toMatch(/broke off 5 times: not tried again before the next backup/);
    use(me);
    expect(await B.copyWaiting({ pcs: [w.pc], now: true })).toBe(true);
    expect(there(w)).toEqual([name(1)]);
  }, 30000);
  it('mobile data: nothing at all goes out; changed to it in the middle, it stops and waits', async () => {
    const w = await computer();
    on(w);
    let metered = true;
    use(me, { metered: () => metered, onPiece: () => void (metered = true) });
    let asked = 0;
    globalThis.__ocmPcHttp = (...a) => (asked++, http(...a));
    await backup(w);
    expect([asked, s().why]).toEqual([0, 'it waits for Wi-Fi that costs nothing, or for the cable']);
    metered = false;
    writeFileSync(join(me.dir, name(1)), randomBytes(3e6));
    B.queueBackup({ uri: 'content://b', name: name(1), size: 3e6 });
    expect(await B.copyWaiting({ pcs: [w.pc], now: true })).toBe(false);
    expect(s()).toMatchObject({ why: 'it waits for Wi-Fi that costs nothing, or for the cable', tries: 0 });
    await until(() => there(w).length === 0, 'the half one is gone');
  }, 20000);
  it('the answer to the last step was lost: the same backup is not sent twice', async () => {
    const w = await computer();
    on(w);
    globalThis.__ocmPcAwayMs = 1;
    globalThis.__ocmPcHttp = async (url, o) => {
      const r = await http(url, o);
      if (/\/put\/(done|drop)/.test(url)) throw new Error('reset');
      return r;
    };
    expect((await backup(w)).ok).toBe(false);
    expect(there(w)).toEqual([name(1)]);
    expect(s().why).toBe('it is not known whether it was saved: the connection ended while Desk compared it');
    delete globalThis.__ocmPcHttp;
    const posts = globalThis.__ocmPhoneFolder.log.posts;
    expect(await B.copyWaiting({ pcs: [w.pc], now: true })).toBe(true);
    expect(globalThis.__ocmPhoneFolder.log.posts).toBe(posts);
    expect(there(w)).toEqual([name(1)]);
    expect(s().sent).toHaveLength(1);
  }, 20000);
  it('one that maybe got there is never said to be copied', async () => {
    const w = await computer();
    on(w);
    B.countBackup();
    globalThis.__ocmPcAwayMs = 1;
    let gone = false;
    globalThis.__ocmPcHttp = async (url, o) => ((gone ||= url.endsWith('/put/done')) ? Promise.reject(new Error('reset')) : http(url, o)); // it never got there
    expect((await backup(w)).ok).toBe(false);
    expect(s()).toMatchObject({ last: null, missed: 1, sent: [{ maybe: true }], waiting: { name: name(1) } });
    expect(B.copyOf(s(), s().waiting)).toBe(undefined);
    expect(B.pcBackupState(s(), { size: String, date: String })).toMatch(/^No copy made yet\..*is not copied: it is not known/);
    delete globalThis.__ocmPcHttp;
    expect((await backup(w)).ok).toBe(true); // a newer one: the computer does not know the other, and it is not named again
    expect(s().sent.map((f) => [f.path.split('/').pop(), f.maybe])).toEqual([[name(2), undefined]]);
    expect(s()).toMatchObject({ last: { name: name(2) }, missed: 0 });
  }, 20000);
  it('“Copy now” again: there already is said and nothing is sent; deleted there or another folder: it is sent', async () => {
    const w = await computer();
    on(w);
    await backup(w);
    const f = { uri: 'content://b', name: name(1), size: 300001 };
    const now = async () => {
      const said = [];
      B.queueBackup(f);
      const posts = globalThis.__ocmPhoneFolder.log.posts;
      expect(await B.copyWaiting({ pcs: [w.pc], now: true, onThere: (n) => said.push(n) })).toBe(true);
      return [said, globalThis.__ocmPhoneFolder.log.posts > posts];
    };
    expect(await now()).toEqual([['Desk'], false]);
    expect(there(w)).toEqual([name(1)]);
    unlinkSync(at(w, name(1)));
    expect(await now()).toEqual([[], true]);
    expect(there(w)).toEqual([name(1)]);
    B.changePcBackup((x) => (x.dir = 'proj/Other'));
    expect(await now()).toEqual([[], true]);
    expect(readdirSync(join(w.share, 'Other'))).toEqual([name(1)]);
  }, 20000);
  it('the answer was lost, and the file there was changed or deleted since: it does not count as copied, and is sent anew', async () => {
    for (const what of ['changed', 'deleted']) {
      const w = await computer();
      on(w);
      globalThis.__ocmPcAwayMs = 1;
      let spoil = true; // after /put/done, before the phone asks what became of it
      globalThis.__ocmPcHttp = async (url, o) => {
        const r = await http(url, o);
        if (!url.endsWith('/put/done') || !spoil) return r;
        spoil = false;
        const f = join(w.share, 'Chronicle backups', name(1));
        if (what === 'changed') writeFileSync(f, 'mine');
        else unlinkSync(f);
        throw new Error('reset');
      };
      expect((await backup(w)).ok).toBe(false);
      expect(s()).toMatchObject({ why: 'it was saved, but the file there was changed or deleted since', last: null, sent: [{ maybe: true }] });
      expect(await B.copyWaiting({ pcs: [w.pc], now: true })).toBe(true);
      expect(there(w)).toEqual(what === 'changed' ? [name(1).replace('.zip', '-2.zip'), name(1)] : [name(1)]);
      if (what === 'changed') expect(readFileSync(join(w.share, 'Chronicle backups', name(1)), 'utf8')).toBe('mine');
      expect(s().sent).toHaveLength(1);
      delete globalThis.__ocmPcHttp;
      use(phone());
    }
  }, 20000);
  it('read-only, too old, paused, removed, gone from the folder, another file by now: each is said', async () => {
    const ro = await computer({ args: [] });
    on(ro);
    await backup(ro);
    expect(s().why).toMatch(/^Desk shares its folders read-only\. pc-files\.py has to be started with --write/);
    const w = await computer();
    on(w);
    await B.copyWaiting({ pcs: [{ ...w.pc, enabled: false }], now: true });
    expect(s().why).toBe('Desk is paused under Files on my PC');
    await B.copyWaiting({ pcs: [], now: true });
    expect(s().why).toMatch(/not connected here any more/);
    writeFileSync(join(me.dir, name(1)), 'another');
    await B.copyWaiting({ pcs: [w.pc], now: true });
    expect(s().why).toMatch(/has 7 bytes, not the 300001 that were written/);
    unlinkSync(join(me.dir, name(1)));
    await B.copyWaiting({ pcs: [w.pc], now: true });
    expect(s().why).toMatch(/no such file/);
    expect(there(w)).toEqual([]);
    globalThis.__ocmPcHttp = async () => ({ status: 200, headers: {}, body: JSON.stringify({ app: 'pc-files', version: 12, write: true, folders: [] }) });
    await B.copyWaiting({ pcs: [{ ...w.pc, secret: 'short' }], now: true });
    expect(s().why).toMatch(/is version 12, and this needs version 13/);
  }, 20000);
});

describe('after the review', () => {
  const make = (i) => {
    const b = randomBytes(300000 + i);
    writeFileSync(join(me.dir, name(i)), b);
    return { uri: 'content://b', name: name(i), size: b.length };
  };
  const notes = (w) => w.notes('backups').map((n) => JSON.parse(readFileSync(join(w.conf, 'backups', n), 'utf8')));

  it('no computer chosen: nothing is remembered and nothing goes', async () => {
    const w = await computer();
    B.changePcBackup((x) => (x.on = true));
    expect((await backup(w)).ok).toBe(false);
    expect(s()).toMatchObject({ waiting: null, missed: 0 });
    expect(B.pcBackupState(s(), { size: String, date: String })).toBe('Choose a computer: nothing is copied before that.');
  });
  it('one that was made while another is copied goes when that ends', async () => {
    const w = await computer();
    on(w);
    const second = make(2);
    use(me, { onPiece: (n) => n === 1 && s().waiting.name === name(1) && void B.queueBackup(second) });
    B.queueBackup(make(1));
    expect(await B.copyWaiting({ pcs: [w.pc], now: true })).toBe(true);
    expect(there(w)).toEqual([name(1), name(2)]);
    expect(s().waiting).toBe(null);
  }, 20000);
  it('stopped: what was made meanwhile does not go on by itself', async () => {
    const w = await computer();
    on(w);
    const second = make(2);
    use(me, { onPiece: () => (B.queueBackup(second), B.stopPcCopy()) });
    B.queueBackup(make(1));
    expect(await B.copyWaiting({ pcs: [w.pc], now: true })).toBe(false);
    expect(there(w)).toEqual([]);
    expect(s().waiting.name).toBe(name(2));
  }, 20000);
  it('pictures missing: said, and the last complete one is the 4th file only as long as none of the newest 3 is complete', async () => {
    const w = await computer();
    on(w);
    const go = async (i, n) => (B.queueBackup({ ...make(i), ...(n ? { picturesUnread: n } : {}) }), B.copyWaiting({ pcs: [w.pc], now: true }));
    for (let i = 1; i <= 2; i++) await go(i);
    for (let i = 3; i <= 6; i++) expect(await go(i, 2)).toBe(true);
    expect(there(w)).toEqual([2, 4, 5, 6].map(name));
    expect(B.pcBackupState(s(), { size: String, date: String })).toContain('2 pictures could not be read on the phone and are missing in it.');
    await go(7);
    expect(there(w)).toEqual([5, 6, 7].map(name));
  }, 30000);
  it('a disk that shows other times after it was plugged in again: read once, then its notes have the new times', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    for (const i of [1, 2, 3]) utimesSync(at(w, name(i)), 1000 + i, 1000 + i);
    await backup(w);
    expect(there(w)).toEqual([2, 3, 4].map(name));
    expect(notes(w).filter((r) => r.mtime_ns / 1e9 < 2000).map((r) => r.mtime_ns / 1e9).sort()).toEqual([1002, 1003]);
  }, 20000);
  it('the drive is away, and an empty folder is in its place: the copies are named again the next time', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    const old = w.notes('backups').map((n) => join(w.conf, 'backups', n));
    // the other drive is played by its number in the notes
    const drive = (f) => old.forEach((n) => writeFileSync(n, JSON.stringify({ ...JSON.parse(readFileSync(n, 'utf8')), dev: f })));
    const { dev } = notes(w)[0];
    drive(dev + 1);
    const away = join(w.dir, 'away');
    renameSync(at(w), away);
    await backup(w);
    expect([s().sent.length, there(w)]).toEqual([4, [name(4)]]);
    for (const n of readdirSync(away)) renameSync(join(away, n), at(w, n));
    drive(dev);
    await backup(w);
    expect(there(w)).toEqual([3, 4, 5].map(name));
    // deleted by the user on a drive that is there: forgotten
    unlinkSync(at(w, name(3)));
    await backup(w);
    expect(s().sent).toHaveLength(3);
  }, 20000);
  it('3 backups in a row that did not get there: one notice, and none before one worked again', async () => {
    const w = await computer();
    on(w);
    const day = (t) => `<${t > 0}>`;
    const made = async (ok) => (B.countBackup(), B.queueBackup(make(++me.n)), B.copyWaiting({ pcs: ok ? [w.pc] : [{ ...w.pc, enabled: false }], now: true }));
    const say = [];
    for (const ok of [true, false, false, false, false, false, true, false, false, false]) {
      await made(ok);
      say.push(B.missedNotice('Desk', day));
    }
    const t = 'The copy of your backups to Desk has not worked since <true>. Settings › Data › Automatic backup says why.';
    expect(say).toEqual(['', '', '', t, '', '', '', '', '', t]);
  }, 30000);
});
