// Review of decision 737, against the real scripts/pc-files.py. The tests under "fault" failed on a4c3e7a; those under "holds" passed.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http, until } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { pcCall } = await import('../../src/pcfiles.js');
const B = await import('../../src/pcbackup.js');
const C = await import('../../src/pccable.js');

const phone = () => {
  const m = new Map();
  return { dir: mkdtempSync(join(tmpdir(), 'phone-')), store: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }, n: 0 };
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
  for (const k of ['__ocmPhoneFolder', 'localStorage', '__ocmPcHttp', '__ocmPcAwayMs']) delete globalThis[k];
});
const DIR = 'Chronicle backups';
const at = (w, n = '') => join(w.share, DIR, n);
const there = (w) => (existsSync(at(w)) ? readdirSync(at(w)).sort() : []);
const name = (i) => `chronicle-backup-2026-12-${String(i).padStart(2, '0')}-0800.zip`;
const on = (w, more = {}) => B.changePcBackup((s) => Object.assign(s, { on: true, pc: w.pc.id, ...more }));
const file = (i) => ({ uri: 'content://b', name: name(i), size: 300000 + i });
const go = (w) => B.copyWaiting({ pcs: [w.pc], now: true });
const backup = async (w, i = ++me.n) => {
  writeFileSync(join(me.dir, name(i)), randomBytes(300000 + i));
  B.queueBackup(file(i));
  return go(w);
};
/** What pcbackup-ui.js does when the switch goes off and on, or another computer is chosen and this one again: the newest is queued. */
const offAndOn = async (w, i = me.n) => {
  B.changePcBackup((s) => Object.assign(s, { on: false, waiting: null, why: '', tries: 0, at: 0 }));
  B.changePcBackup((s) => Object.assign(s, { on: true, waiting: null, why: '', tries: 0, at: 0 }));
  B.queueBackup(file(i));
  return go(w);
};
/** Which of this phone's backups are on the computer, each counted once. */
const kept = (w) => Array.from({ length: me.n }, (_, i) => i + 1).filter((i) => there(w).some((n) => readFileSync(at(w, n)).equals(readFileSync(join(me.dir, name(i))))));

describe('fault', () => {
  it('the switch off and on again: the same backup is not sent a second time, and does not push out the older ones', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    expect(kept(w)).toEqual([1, 2, 3]);
    await offAndOn(w);
    await offAndOn(w);
    expect({ kept: kept(w), files: there(w) }).toEqual({ kept: [1, 2, 3], files: [1, 2, 3].map(name) });
  }, 30000);

  it('the newest copy moved away by the user and sent again: its old note does not count as a second backup', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    renameSync(at(w, name(3)), join(w.share, 'kept by me.zip'));
    await offAndOn(w);
    expect(there(w)).toEqual([1, 2, 3].map(name));
  }, 30000);

  it('the last backup with every picture in it stays while the later ones have pictures missing (decision 604)', async () => {
    const w = await computer();
    on(w);
    await backup(w);
    for (let i = 2; i <= 4; i++) {
      writeFileSync(join(me.dir, name(i)), randomBytes(300000 + i));
      B.queueBackup({ ...file(i), whole: true, stats: { chats: 1, picturesUnread: 2 } }); // what autobackup.js hands over
      expect(await go(w)).toBe(true);
    }
    expect(there(w)).toContain(name(1));
  }, 30000);
  it('a folder that is not shared for the moment: its copies are known again when it is back', async () => {
    const w = await computer({ secret: 'short-secret' }); // (not signed, so that the test can change a request)
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    // asked while the computer shares the folder under another name: "no shared folder called …"
    globalThis.__ocmPcHttp = async (url, o) => {
      if (!/thin/.test(url)) return http(url, o);
      const r = await http(url, { ...o, body: o.body.replaceAll('"proj/', '"gone/') });
      return { ...r, body: r.body.replaceAll('"gone/', '"proj/') };
    };
    await backup(w);
    delete globalThis.__ocmPcHttp;
    await backup(w);
    await backup(w);
    expect(there(w)).toEqual([4, 5, 6].map(name));
  }, 30000);
});

describe('holds', () => {
  it('app data cleared: a new word, and the old copies are left alone', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    const dir = me.dir;
    use({ ...phone(), dir, n: 3 });
    on(w);
    for (let i = 0; i < 4; i++) await backup(w);
    expect(there(w)).toEqual([1, 2, 3, 5, 6, 7].map(name));
  }, 30000);
  it('pc-files killed in the middle, and started again: the 3 old ones are there, and the half one goes', async () => {
    const w = await computer({ env: { PC_FILES_PUT_QUIET: '1' } });
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    globalThis.__ocmPcAwayMs = 1;
    use(me, { onPiece: () => w.end('SIGKILL') });
    expect(await backup(w)).toBe(false);
    expect(there(w).slice(0, 3)).toEqual([1, 2, 3].map(name).slice(0, 3));
    const again = await computer({ dir: w.dir, env: { PC_FILES_PUT_QUIET: '1' } });
    await until(() => there(again).length === 3, 'the half one is gone', 8000);
    expect(there(again)).toEqual([1, 2, 3].map(name));
  }, 30000);
  it('the computer cannot write any more (a full disk, played with a size limit): told, the 3 old ones and nothing else are there', async () => {
    const w = await computer({ limit: 1000 });
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    writeFileSync(join(me.dir, name(9)), randomBytes(3e6));
    B.queueBackup({ uri: 'content://b', name: name(9), size: 3e6 });
    expect(await go(w)).toBe(false);
    expect(there(w)).toEqual([1, 2, 3].map(name));
    expect(B.readPcBackup().why).not.toBe('');
  }, 30000);
  it('a folder of that name, the backup folder moved behind a link, a dangling link: nothing of the user’s goes', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 3; i++) await backup(w);
    unlinkSync(at(w, name(1)));
    mkdirSync(at(w, name(1)));
    writeFileSync(join(at(w, name(1)), 'mine.txt'), 'x');
    const moved = join(w.share, 'moved');
    renameSync(at(w), moved);
    symlinkSync(moved, at(w));
    for (let i = 0; i < 4; i++) await backup(w);
    expect(readdirSync(moved).sort()).toEqual([1, 2, 3, 5, 6, 7].map(name));
    expect(readFileSync(join(moved, name(1), 'mine.txt'), 'utf8')).toBe('x');
  }, 30000);
  it('a computer that lies: strange answers end in a failure that is told, never in "done"', async () => {
    const w = await computer();
    for (const lie of [{ status: 200, body: { done: true, size: 1, sha256: 'x' } }, { status: 409, body: { error: 'no', same: null } }, { status: 409, body: 5 }, { status: 409, body: { error: 'no', same: { size: 1, sha256: null } } }, { status: 200, body: { done: true } }]) {
      use(phone());
      on(w);
      globalThis.__ocmPcHttp = async (url, o) => (/\/put($|\/done)/.test(url) && (lie.status !== 200 || /done/.test(url)) ? { status: lie.status, headers: {}, body: JSON.stringify(lie.body) } : http(url, o));
      expect(await B.copyWaiting({ pcs: [w.pc], now: true }) || (await backup(w))).toBe(false);
      expect(B.readPcBackup()).toMatchObject({ last: null });
      expect(B.readPcBackup().sent.filter((f) => !f.maybe)).toEqual([]); // (maybe: named to the computer later, never counted)
      expect(B.readPcBackup().why).not.toBe('');
      delete globalThis.__ocmPcHttp;
    }
  }, 60000);
  it('/backups/thin and /put/piece want the secret', async () => {
    const w = await computer();
    for (const p of ['/backups/thin', '/put', `/put/piece?id=${'a'.repeat(32)}&at=0`, '/put/done']) expect((await http(w.pc.url + p, { method: 'POST', headers: { Authorization: 'Bearer nope' }, body: '{}' })).status).toBe(401);
    await expect(pcCall(w.pc, '/put', { owner: 'a'.repeat(32), path: `proj/../${name(1)}`, size: 3 })).rejects.toThrow(/not allowed/);
  }, 20000);
});
