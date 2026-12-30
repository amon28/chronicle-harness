// Automatic backups that are cut off: they do not count, and only they are deleted. The real autobackup.js with a
// stand-in screen and folder (backupphone.mjs); the app being closed is a write the page never hears back from.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLDER, opens, phone, source, wholeZip } from './backupphone.mjs';
import { endFits, isWhole } from '../../src/backupcheck.js';
import { ZipWriter } from '../../src/zipwrite.js';
import { endsZip, oldBackups, writeBackupZip } from '../../src/backupzip.js';
import { endOf, fateOf, tooSoon } from '../../src/backupmarks.js';
import { localEntries, putLocalEntries } from '../../src/movedata.js';
import { openZip } from '../../src/zipread.js';

const DAY = 24 * 3600e3;
const HOUR = 3600e3;
const NOT_OURS = ['my-notes.txt', 'chronicle-backup-2020-01-01-0900 (1).zip', 'chronicle-backup-2020-01-01-0900.zip.bak'];
const oldName = (d) => `chronicle-backup-2026-11-0${d}-0900.zip`;
let good;
let onReturn;

beforeEach(async () => {
  good ||= await wholeZip(new Uint8Array(1000));
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(2026, 11, 1, 9, 0) });
  globalThis.document = { hidden: false, addEventListener: (_, fn) => (onReturn = fn) };
  globalThis.confirm = vi.fn(() => true);
  globalThis.location = { reload: vi.fn() };
});
afterEach(() => {
  vi.useRealTimers();
  for (const k of ['document', 'confirm', 'location', 'localStorage', '__ocmPhoneFolder']) delete globalThis[k];
});

/** A phone with five good backups from before, and files that are not the app's. */
function withFive(keep, o) {
  const p = phone(o);
  p.settings = JSON.stringify({ autoBackup: { every: 'daily', keep, folder: FOLDER, last: 0 } });
  for (let d = 1; d <= 5; d++) p.files.set(oldName(d), good);
  for (const n of NOT_OURS) p.files.set(n, new Uint8Array(9));
  return p;
}
const ours = (p) => [...p.files.keys()].filter((n) => !NOT_OURS.includes(n)).sort();
const open = async (p) => (await Promise.all(ours(p).map((n) => opens(p.files.get(n))))).filter(Boolean).length;
const untouched = (p) => NOT_OURS.every((n) => p.files.get(n)?.length === 9);

async function start(p) {
  const now = Date.now();
  vi.clearAllTimers(); // the app before this start is gone (and the clock would go back)
  vi.setSystemTime(now);
  const local = p.local;
  globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => void local.set(k, String(v)), removeItem: (k) => void local.delete(k), key: (i) => [...local.keys()][i], get length() { return local.size; } };
  globalThis.__ocmPhoneFolder = p.api;
  const els = {};
  const state = { settings: JSON.parse(p.settings) };
  const me = { alive: true };
  const hooks = { localWork: (k, n) => p.holds.push([k, n]) };
  const saveSettings = async (s) => void (me.alive && (p.settings = JSON.stringify(s)));
  vi.resetModules();
  vi.doMock('../../src/app/core.js', () => ({ $: (s) => (els[s] ||= { textContent: '', value: '' }), hooks, state, toast: (t) => p.toasts.push(t) }));
  vi.doMock('../../src/app/extras.js', () => ({ freeSpace: async () => p.free }));
  vi.doMock('../../src/app/settings.js', () => ({ stopForRestore: async () => {} }));
  vi.doMock('../../src/store.js', () => ({ saveSettings, saveRestoredSettings: saveSettings, mergeMark: { done: async () => {} } }));
  vi.doMock('../../src/personas.js', () => ({ ensurePersonas: () => {} }));
  vi.doMock('../../src/backup.js', () => ({
    streamBackupOffThread: (s, o, sink) => writeBackupZip(source(), { head: { app: 'chronicle', settings: s }, breathe: async () => {} }, sink),
    readBackupFile: async (f) => (await openZip(f), { data: { conversations: [], settings: {} } }),
    readBackup: null,
    applyBackup: async () => ({ settings: state.settings, stats: { chats: 0 } }),
  }));
  await import('../../src/app/autobackup.js');
  p.pieces = 0;
  p.failAt = 0;
  p.reads.length = 0;
  return { ...globalThis.__ocmAutoBackup, els, hooks, me, state };
}
/** One backup on the next day; cut: { piece, part } where the app is closed. */
async function backup(p, cut = null) {
  vi.setSystemTime(Date.now() + DAY);
  const app = await start(p);
  p.cut = cut;
  if (!cut) return app.backupNow();
  const gone = new Promise((r) => (p.gone = r));
  app.backupNow();
  await gone;
  app.me.alive = false;
  p.cut = null;
}
const MIDDLE = { piece: 2, part: 0.5 };
const pieces = async () => {
  const p = phone();
  p.settings = JSON.stringify({ autoBackup: { keep: 5, folder: FOLDER } });
  const app = await start(p);
  await app.backupNow();
  return p.pieces;
};
/** The app comes back to the front, and three seconds pass. */
async function back() {
  onReturn();
  await vi.advanceTimersByTimeAsync(3000);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

describe('a backup that was cut off', () => {
  it.each([1, 3, 5])('takes no good one’s place, wherever the cut was (Keep %i)', async (keep) => {
    const last = await pieces();
    for (const cut of [{ piece: 1, part: 0 }, { piece: 1, part: 0.5 }, MIDDLE, { piece: last, part: 0.5 }]) {
      const p = withFive(keep);
      for (let i = 0; i < 3; i++) await backup(p, cut);
      for (let d = 1; d <= 5; d++) expect(p.files.has(oldName(d))).toBe(true);
      for (let i = 0; i < 2; i++) {
        expect(await backup(p)).toBe(true);
        expect(ours(p)).toHaveLength(keep);
        expect(await open(p)).toBe(keep);
      }
      expect(untouched(p)).toBe(true);
    }
  });
  it.each([1, 3, 5])('and when the old ones cannot be read they stay until there are enough new ones (Keep %i)', async (keep) => {
    for (const cut of [{ piece: 1, part: 0.5 }, MIDDLE]) {
      const p = withFive(keep, { noRead: true });
      for (let i = 0; i < 3; i++) await backup(p, cut);
      for (let d = 1; d <= 5; d++) expect(p.files.has(oldName(d))).toBe(true);
      expect(await backup(p)).toBe(true);
      expect(await open(p)).toBe(ours(p).length); // every file left opens
      expect(ours(p).length).toBe(keep === 1 ? 1 : 6); // the five from before stay until enough new ones are known to be whole
      for (let i = 1; i < keep; i++) await backup(p);
      expect(ours(p)).toHaveLength(keep);
      expect(await open(p)).toBe(keep);
      expect(untouched(p)).toBe(true);
    }
  });
  it('broken files from before this version go with the old ones, and never push a good one out', async () => {
    const p = withFive(3);
    for (let d = 6; d <= 8; d++) p.files.set(oldName(d), good.subarray(0, 300));
    await backup(p);
    expect(ours(p)).toHaveLength(6); // two good old ones, the three broken ones after them, and the new one
    expect(await open(p)).toBe(3);
    expect(p.reads).toEqual([8, 7, 6, 5, 4].map(oldName)); // each once
    await backup(p);
    await backup(p);
    expect(p.reads).toEqual([]);
    expect(ours(p)).toHaveLength(3);
    expect(await open(p)).toBe(3);
  });
  it('closed just after its last byte: it is whole, stays, and counts', async () => {
    const p = withFive(3);
    await backup(p, { piece: await pieces(), part: 1 });
    const [name] = ours(p).slice(-1);
    // also when its end was not noted in time: the file itself is read before it is deleted
    p.local.set('ocm.backupMarks', p.local.get('ocm.backupMarks').replace(/,"end":\d+/, ''));
    expect(p.local.get('ocm.backupMarks')).not.toContain('end');
    await backup(p);
    await backup(p);
    expect(ours(p)).toHaveLength(3);
    expect(ours(p)[0]).toBe(name);
    expect(p.deleted).not.toContain(name);
  });
  it('a finished one is not deleted when the app was closed before localStorage was on disk', async () => {
    const p = withFive(5);
    await backup(p);
    const name = ours(p).at(-1);
    p.local = p.localThen; // still says: being written
    expect(p.local.get('ocm.backupMarks')).toContain(name);
    // also when the settings of an older backup are put back in between
    await start(p);
    const settings = JSON.parse(p.settings);
    await back();
    delete settings.autoBackup.lastFile;
    p.settings = JSON.stringify(settings);
    await backup(p);
    expect(p.files.has(name)).toBe(true);
  });
  it('putting the settings of an earlier backup back has nothing deleted; the mark is in no backup', async () => {
    const p = withFive(5);
    let inside;
    const app = await start(p);
    const write = p.api.write;
    p.api.write = async (o) => ((inside = [JSON.stringify(app.state.settings), JSON.stringify(localEntries())]), write(o));
    await app.backupNow();
    const name = ours(p).at(-1);
    expect(inside.join()).not.toContain(name);
    expect(p.local.get('ocm.backupMarks')).toContain(name);
    expect(putLocalEntries({ 'ocm.backupMarks': '{}' })).toBe(0);
    p.settings = JSON.stringify({ autoBackup: { every: 'daily', keep: 5, folder: FOLDER, last: 0 } });
    p.api.write = write;
    await backup(p);
    expect(p.files.has(name)).toBe(true);
    expect(p.deleted).toEqual([oldName(1), oldName(2)]);
  });
  it('in a folder that is not there now, with no room to read files back: looked at again later, and only that very file is deleted', async () => {
    const p = withFive(5);
    await backup(p, MIDDLE);
    const name = ours(p).at(-1);
    const other = 'chronicle-backup-2027-01-01-0900.zip'; // another phone's, being written into the same folder
    p.files.set(other, good.subarray(0, 300));
    const s = JSON.parse(p.settings);
    s.autoBackup.folder = { uri: 'content://phone/Other', name: 'Other' };
    p.settings = JSON.stringify(s);
    p.missing.add(FOLDER.uri);
    p.noRead = true;
    await backup(p);
    expect(p.files.has(name)).toBe(true);
    p.missing.clear();
    await backup(p);
    expect(p.deleted).toEqual([name]);
  });
  // the mark stays there, and every good backup after it was followed by "cut off" (and no "Last backup")
  it('one in a folder that is gone, or that refuses to delete, says nothing about the good ones after it', async () => {
    const said = async (p) => {
      p.toasts.length = 0;
      for (let i = 0; i < 3; i++) {
        vi.setSystemTime(Date.now() + 8 * DAY);
        const app = await start(p);
        expect(await app.backupNow()).toBe(true);
        expect(app.els['#ab-status'].textContent).toMatch(/^Last backup/);
        await back();
        app.render();
        expect(app.els['#ab-status'].textContent).toMatch(/^Last backup/);
      }
      expect(p.toasts).toHaveLength(3);
      expect(p.toasts.join()).not.toContain('cut off');
      expect(p.local.get('ocm.backupMarks')).toMatch(/"writing":\[\{/); // it is still there, to be looked at again
    };
    const gone = withFive(5);
    await backup(gone, MIDDLE);
    gone.missing.add(FOLDER.uri);
    gone.api.pick = async () => ({ uri: 'content://phone/Other', name: 'Other' });
    const app = await start(gone);
    app.render();
    expect(app.els['#ab-status'].textContent).toMatch(/^✗ The last backup was cut off/);
    await app.els['#ab-pick'].onclick();
    expect(app.els['#ab-status'].textContent).not.toMatch(/cut off/);
    await said(gone);
    // the folder is back: its file goes, and that is no news either
    gone.missing.clear();
    const later = await start(gone);
    globalThis.confirm = () => false;
    await later.els['#ab-sync'].onclick();
    expect(gone.local.get('ocm.backupMarks')).toContain('"writing":[]');
    expect(later.els['#ab-status'].textContent).toMatch(/^Last backup/);

    const refuses = withFive(5);
    await backup(refuses, MIDDLE);
    refuses.noRemove = true;
    await said(refuses);
    expect(refuses.reads).toEqual([]); // the cut one was read once, not at every backup
  });
});

describe('is all of it in the folder?', () => {
  // the list gives no size, a wrong one, or the right one some seconds late: the file itself is read
  it.each(['none', 'minus', 'short', 'long', 'late'])('sizes in the list: %s. As many as you asked for, all whole', async (sizes) => {
    const p = withFive(3, { sizes });
    for (let i = 0; i < 4; i++) {
      const name = ours(p).at(-1);
      expect(await backup(p)).toBe(true);
      expect(ours(p)).toHaveLength(3);
      expect(p.files.has(name)).toBe(true);
    }
    expect(await open(p)).toBe(3);
    expect(p.toasts.join()).not.toContain('failed');
    await backup(p, MIDDLE);
    const [cut] = ours(p).slice(-1);
    await backup(p);
    expect(p.deleted).toContain(cut);
    expect(await open(p)).toBe(3);
  });
  it.each(['none', 'short', 'late'])('sizes in the list: %s, and the file cannot be read: it is done, and nothing is deleted', async (sizes) => {
    const p = withFive(3, { sizes, noRead: true });
    for (let i = 0; i < 4; i++) expect(await backup(p)).toBe(true);
    expect(ours(p)).toHaveLength(9);
    expect(p.deleted).toEqual([]);
    const c = JSON.parse(p.settings).autoBackup;
    expect(c.error).toBe('');
    expect(c.note).toMatch(sizes === 'none' ? /^9 backups are in the folder/ : /^The folder says it has \d+ bytes, not \d+, .* 9 backups are in the folder/);
    await backup(p, MIDDLE);
    await backup(p);
    expect(p.deleted).toHaveLength(1);
    expect(await open(p)).toBe(10);
  });
  it('closed during its last piece, and it cannot be read: left alone', async () => {
    const p = withFive(3, { sizes: 'short', noRead: true });
    await backup(p, { piece: await pieces(), part: 1 });
    await backup(p);
    expect(p.deleted).toEqual([]);
  });
  it('bytes got lost: failed, nothing deleted; read once more before it goes', async () => {
    const p = withFive(1);
    const write = p.api.write;
    let lose = true;
    p.api.write = async (o) => {
      const res = await write(o);
      const b = p.files.get(o.path);
      if (lose && endsZip(b)) p.files.set(o.path, b.subarray(0, b.length - 10));
      return res;
    };
    expect(await backup(p)).toBe(false);
    expect(p.toasts.at(-1)).toMatch(/^Backup failed: the file in the folder has/);
    expect(p.deleted).toEqual([]);
    const name = ours(p).at(-1);
    // Merge right after it: not judged yet, only passed over
    const app = await start(p);
    globalThis.confirm = vi.fn(() => false);
    await app.els['#ab-sync'].onclick();
    expect(globalThis.confirm.mock.calls[0][0]).toContain(`Merge “${oldName(5)}”`);
    expect(p.deleted).toEqual([]);
    lose = false;
    await backup(p);
    expect(p.deleted).toContain(name);
    expect(ours(p)).toHaveLength(1);
    expect(await open(p)).toBe(1);
  });
  it('the folder cannot be listed: nothing is written over', async () => {
    const p = withFive(3);
    p.missing.add(FOLDER.uri);
    expect(await backup(p)).toBe(false);
    expect(p.pieces).toBe(0);
  });
});

describe('a backup that fails', () => {
  it('automatic: one try in 6 hours, one message for the row; Back up now always runs', async () => {
    const p = withFive(5);
    p.room = [...p.files.values()].reduce((n, b) => n + b.length, 0) + (2 << 20);
    const app = await start(p);
    let tries = 0;
    const list = async () => {
      p.pieces = 0;
      await back();
      if (p.pieces) tries++;
    };
    for (let i = 0; i < 5; i++) {
      await list();
      vi.setSystemTime(Date.now() + HOUR);
    }
    expect(tries).toBe(1);
    expect(p.toasts).toEqual(['The automatic backup failed: No space left on device']);
    expect(ours(p)).toHaveLength(5);
    p.pieces = 0;
    expect(await app.backupNow()).toBe(false);
    expect(p.pieces).toBeGreaterThan(0);
    vi.setSystemTime(Date.now() + 6 * HOUR);
    await list();
    expect(tries).toBe(2);
    expect(p.toasts).toHaveLength(2); // the second is Back up now's
    p.room = Infinity;
    vi.setSystemTime(Date.now() + 6 * HOUR);
    await list();
    expect(ours(p)).toHaveLength(5);
    expect(await open(p)).toBe(5);
    expect(p.files.has(oldName(1))).toBe(false);
  });
  // the old ones stayed until five new ones were made: with room for two, there was no third
  it('room for two more: a backup every day still, as many as you asked for', async () => {
    const p = withFive(5);
    const app = await start(p);
    await app.backupNow();
    const one = p.files.get(ours(p).at(-1));
    for (const n of ours(p)) p.files.set(n, one); // all of a size
    p.local.clear(); // and the app was installed again: it knows none of them
    p.room = [...p.files.values()].reduce((n, b) => n + b.length, 0) + 2.5 * one.length;
    for (let i = 0; i < 8; i++) expect(await backup(p)).toBe(true);
    expect(ours(p)).toHaveLength(5);
    // where they cannot be read (here: no room for the copy), it says what helps
    for (const free of [0, 64 << 20]) {
      p.local.clear();
      p.noRead = !free;
      p.free = free;
      while (await backup(p));
      expect(p.reads.length).toBe(free ? 0 : 1);
      expect(p.toasts.at(-1)).toMatch(/^Backup failed: No space left on device\. 7 backups are in the folder: older ones go by themselves when 5 are known to be whole\. You can delete some by hand\.$/);
      for (const n of ours(p).slice(5)) p.files.delete(n);
    }
  });
  it('cut off counts too: said once, tried again after 6 hours', async () => {
    const p = withFive(5);
    await backup(p, MIDDLE);
    for (let i = 0; i < 2; i++) {
      await start(p);
      await back();
      expect(p.pieces).toBe(0);
      expect(p.toasts).toEqual(['The last backup was cut off before it was done']);
    }
    vi.setSystemTime(Date.now() + 6 * HOUR);
    const app = await start(p);
    app.render();
    expect(app.els['#ab-status'].textContent).toMatch(/^✗ The last backup was cut off/);
    await back();
    expect(p.pieces).toBeGreaterThan(0);
    expect(app.els['#ab-status'].textContent).toMatch(/^Last backup/);
  });
  it('on its first piece: no empty file is left', async () => {
    const p = withFive(5);
    const app = await start(p);
    p.failAt = 1;
    expect(await app.backupNow()).toBe(false);
    expect(ours(p)).toHaveLength(5);
  });
  it('holds the background protection while it writes, also when it fails', async () => {
    const p = withFive(5);
    await backup(p);
    const app = await start(p);
    p.failAt = 2;
    await app.backupNow();
    expect(p.holds).toEqual([['backup', 1], ['backup', 0], ['backup', 1], ['backup', 0]]);
  });
  it('stopped: ends, its file goes, and no message says it failed', async () => {
    const p = withFive(5);
    const app = await start(p);
    const write = p.api.write;
    p.api.write = async (o) => (app.hooks.stopBackup(), write(o));
    expect(await app.backupNow()).toBe(false);
    expect(p.pieces).toBe(1);
    expect(ours(p)).toHaveLength(5);
    expect(p.toasts).toEqual([]);
    await app.hooks.stopBackup(); // nothing runs
    p.api.write = write;
    p.failAt = 2;
    vi.setSystemTime(Date.now() + 6 * HOUR);
    await back();
    expect(p.toasts).toEqual(['The automatic backup failed: Refused']); // a real one is still said
  });
});

/** From now on this method never answers. */
function stuck(p, method) {
  const real = p.api[method];
  const reached = new Promise((r) => {
    p.api[method] = () => (r(), new Promise(() => {}));
  });
  return { reached, over: () => (p.api[method] = real) };
}
const ticks = async (n = 40) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
const quota = () => (globalThis.localStorage.setItem = () => {
  throw new Error('QuotaExceededError');
});

describe('a new backup waits for no old one', () => {
  // the old ones were read first: closed during that every day, there was no backup for days, and no word of it
  it.each([false, true])('the app is closed in every read of an old one: a backup each day (a cut one there too: %s)', async (cut) => {
    const p = withFive(5);
    if (cut) await backup(p, MIDDLE);
    for (let i = 1; i <= 5; i++) {
      vi.setSystemTime(Date.now() + DAY);
      const app = await start(p);
      const read = stuck(p, 'read');
      const done = app.backupNow({ quiet: true });
      await Promise.race([read.reached, done]);
      expect(p.holds.at(-1)).toEqual(['backup', 0]); // written: Android need not hold the app for the rest
      app.me.alive = false;
      read.over();
      expect(ours(p).filter((n) => n > oldName(9))).toHaveLength(i + (cut && i < 5 ? 1 : 0));
      const c = JSON.parse(p.settings).autoBackup;
      expect([c.error, new Date(c.last).getDate()]).toEqual(['', new Date().getDate()]);
    }
    expect(ours(p)).toHaveLength(5); // the new ones are enough: the old ones went unread
    expect(await open(p)).toBe(5);
  });
  it('a read that never answers: Back up now still works, and after ten minutes the rest goes on', async () => {
    const p = withFive(3);
    const app = await start(p);
    const read = stuck(p, 'read');
    const first = app.backupNow();
    await read.reached;
    await ticks();
    app.render();
    expect(app.els['#ab-status'].textContent).toMatch(/^Last backup.*Looking at the backups in the folder…$/);
    expect(p.holds).toEqual([['backup', 1], ['backup', 0]]);
    expect(p.toasts).toEqual(['Backed up to “Backups” (2.5 MB)']);
    vi.setSystemTime(Date.now() + 60e3);
    const second = app.backupNow();
    await vi.waitFor(() => expect(JSON.parse(p.settings).autoBackup.lastFile.name).toBe(ours(p)[6]));
    expect(p.holds.slice(2)).toEqual([['backup', 1]]); // (its own reading back comes after the one that never answers: decision 740)
    read.over();
    await vi.advanceTimersByTimeAsync(10 * 60e3);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(ours(p)).toHaveLength(3);
    expect(await open(p)).toBe(3);
    app.render();
    expect(app.els['#ab-status'].textContent).not.toContain('Looking');
  });
  it('a folder without sizes, closed while the new one is read back: it is the last backup, and stays', async () => {
    const p = withFive(3, { sizes: 'none' });
    const app = await start(p);
    const read = stuck(p, 'read');
    app.backupNow({ quiet: true });
    await read.reached;
    app.me.alive = false;
    read.over();
    const name = ours(p).at(-1);
    expect(JSON.parse(p.settings).autoBackup.lastFile.name).toBe(name);
    await backup(p);
    expect(p.files.has(name)).toBe(true);
    expect(ours(p)).toHaveLength(3);
  });
  it('… and it lost bytes: that is said, and it does not stay the last backup', async () => {
    const p = withFive(5);
    const app = await start(p);
    const read = stuck(p, 'read');
    const write = p.api.write;
    p.api.write = async (o) => {
      await write(o);
      const b = p.files.get(o.path);
      if (endsZip(b)) p.files.set(o.path, b.subarray(0, b.length - 10));
    };
    app.backupNow({ quiet: true });
    await read.reached;
    app.me.alive = false;
    read.over();
    globalThis.confirm = () => false;
    const later = await start(p);
    await later.els['#ab-sync'].onclick();
    expect(p.deleted).toHaveLength(1);
    expect(JSON.parse(p.settings).autoBackup.last).toBe(0);
    expect(later.els['#ab-status'].textContent).toMatch(/^✗ The last backup was cut off/);
  });
  it('Merge does not wait for a cut one either', async () => {
    const p = withFive(5);
    await backup(p, MIDDLE);
    const app = await start(p);
    stuck(p, 'read');
    globalThis.confirm = vi.fn(() => false);
    app.els['#ab-sync'].onclick();
    await vi.waitFor(() => expect(globalThis.confirm.mock.calls[0]?.[0]).toContain(`Merge “${oldName(5)}”`));
    await ticks();
    expect(app.els['#ab-sync'].disabled).toBe(false);
  });
  it('no room because of a cut one: it goes, and the backup is made at once', async () => {
    const p = withFive(5);
    await backup(p, { piece: await pieces(), part: 0.5 });
    p.room = [...p.files.values()].reduce((n, b) => n + b.length, 0) + (1 << 20);
    expect(await backup(p)).toBe(true);
    expect(ours(p)).toHaveLength(5);
    expect(await open(p)).toBe(5);
  });
  it('no room because more than “Keep” are there: they are read, the oldest go, and the backup is made', async () => {
    const p = withFive(3);
    const app = await start(p);
    await app.backupNow();
    const one = p.files.get(ours(p).at(-1));
    for (let d = 1; d <= 7; d++) p.files.set(oldName(d), one);
    p.local.clear();
    p.room = [...p.files.values()].reduce((n, b) => n + b.length, 0) + one.length / 2;
    expect(await backup(p)).toBe(true);
    expect(ours(p)).toHaveLength(3);
    expect(await open(p)).toBe(3);
  });
});

describe('what the marks are worth', () => {
  it('localStorage is full: old ones still go', async () => {
    const p = withFive(5);
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(Date.now() + DAY);
      const app = await start(p);
      quota();
      expect(await app.backupNow()).toBe(true);
    }
    expect(ours(p)).toHaveLength(5);
    expect(await open(p)).toBe(5);
  });
  it('Keep raised while it runs: nothing goes', async () => {
    const p = withFive(3);
    for (let i = 0; i < 3; i++) await backup(p);
    vi.setSystemTime(Date.now() + DAY);
    const app = await start(p);
    const write = p.api.write;
    p.api.write = (o) => (app.els['#ab-keep'].onchange({ target: { value: '10' } }), write(o));
    await app.backupNow();
    expect(ours(p)).toHaveLength(4);
  });
  it('a name used again after a cut: what was known of the first file is not said of the second', async () => {
    const last = await pieces();
    const p = withFive(5);
    const at = Date.now() + DAY;
    await backup(p, MIDDLE);
    const name = ours(p).at(-1);
    const app = await start(p);
    globalThis.confirm = () => false;
    await app.els['#ab-sync'].onclick(); // the cut one is read and goes
    expect(p.files.has(name)).toBe(false);
    vi.setSystemTime(at - DAY + 10e3); // the same minute
    await backup(p, { piece: last, part: 1 });
    expect(ours(p).at(-1)).toBe(name);
    p.local = p.localThen; // that all of it was sent did not reach the disk
    await backup(p);
    expect(p.files.has(name)).toBe(true);
    expect(p.reads).toContain(name);
  });
  it('one that became smaller after it was found whole does not count any more', async () => {
    const p = withFive(3);
    for (let i = 0; i < 3; i++) await backup(p);
    const [a, b, c] = ours(p);
    p.files.set(b, new Uint8Array(0));
    p.files.set(c, p.files.get(c).subarray(0, 1000));
    await backup(p);
    expect(p.files.has(a)).toBe(true);
    await backup(p);
    expect(await open(p)).toBe(3);
  });
  it('the app was closed during a read: the start clears its copy, so its size is not counted as room that comes free', async () => {
    const GB = 2 ** 30;
    const p = withFive(3, { free: 1.8 * GB });
    const list = p.api.list;
    p.api.list = async (o) => ({ entries: (await list(o)).entries.map((e) => (e.name.includes('-2026-11-') ? { ...e, size: GB } : e)) });
    const app = await start(p);
    const read = stuck(p, 'read');
    app.backupNow();
    await read.reached;
    app.me.alive = false;
    read.over();
    vi.setSystemTime(Date.now() + HOUR);
    p.free = 0.5 * GB; // its copy is gone already (FolderPlugin.load), and that is all there is
    await backup(p);
    expect(p.reads.filter((n) => n < oldName(9))).toEqual([]);
  });
  it('Settings › Restore runs: no new backup begins, afterwards again', async () => {
    const p = withFive(3);
    const app = await start(p);
    app.hooks.restoreRuns = () => true;
    expect(await app.backupNow()).toBe(false);
    expect(ours(p)).toHaveLength(5);
    app.hooks.restoreRuns = () => false;
    expect(await app.backupNow()).toBe(true);
  });
  it('no size in the list: twice the last backup must be free', async () => {
    const p = withFive(3, { sizes: 'none', free: (64 << 20) + 6e6 });
    await backup(p);
    expect(p.reads.length).toBeGreaterThan(1);
    p.local.clear();
    p.free = (64 << 20) + 4e6; // enough for the new one, whose size is known
    p.files.set(oldName(8), good);
    await backup(p);
    expect(p.reads).toEqual([ours(p).at(-1)]);
  });
  it('a folder with over 1000 files is seen whole', async () => {
    const p = withFive(3);
    const { list } = p.api;
    p.api.list = async (o) => ({ entries: [...Array.from({ length: 997 }, (_, i) => ({ name: `IMG${i}`, size: 1, isDir: false })), ...(await list(o)).entries].slice(0, o.max || 1000) });
    await backup(p);
    expect(ours(p)).toHaveLength(3);
  });
  it('a wrong date on the phone (2099), then the right one: a backup every day again', async () => {
    const p = withFive(3);
    const now = Date.now();
    vi.setSystemTime(new Date(2099, 0, 1, 9, 0));
    await (await start(p)).backupNow();
    vi.setSystemTime(now);
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(Date.now() + DAY);
      await start(p);
      await back();
      expect(p.pieces).toBeGreaterThan(0);
      await ticks();
    }
  });
  it('stopped: the last backup is still said; Back up now during a running one says so', async () => {
    const p = withFive(5);
    await backup(p);
    vi.setSystemTime(Date.now() + DAY);
    const app = await start(p);
    const write = p.api.write;
    p.toasts.length = 0;
    p.api.write = async (o) => (app.els['#ab-now'].onclick(), app.hooks.stopBackup(), write(o));
    expect(await app.backupNow({ quiet: true })).toBe(false);
    expect(p.toasts).toEqual(['A backup is being made right now']);
    expect(app.els['#ab-status'].textContent).toMatch(/^Last backup/);
  });
});

describe('Merge newest', () => {
  it('takes the next older one when the newest does not open, and says so', async () => {
    const p = withFive(5);
    for (let d = 6; d <= 7; d++) p.files.set(oldName(d), good.subarray(0, 300));
    const app = await start(p);
    await app.els['#ab-sync'].onclick();
    const q = globalThis.confirm.mock.calls[0][0];
    expect(q).toContain(`“${oldName(7)}” does not open`);
    expect(q).toContain(`Merge “${oldName(5)}”`);
    expect(p.toasts.at(-1)).toMatch(/^Merged/);
  });
  it('none opens: says so', async () => {
    const p = withFive(5);
    for (const n of ours(p)) p.files.set(n, new Uint8Array(40));
    const app = await start(p);
    await app.els['#ab-sync'].onclick();
    expect(p.toasts.at(-1)).toMatch(/^Merge failed: none of the 5 backups opens\. “chronicle-backup-2026-11-05/);
    expect(await app.backupNow()).toBe(true);
  });
  it('one that was cut off is deleted and said; one being written now is stopped before the app starts again', async () => {
    const p = withFive(5);
    await backup(p, MIDDLE);
    const app = await start(p);
    let go;
    const write = p.api.write;
    const reached = new Promise((r) => {
      p.api.write = async (o) => (await write(o), r(), await new Promise((x) => (go = x)));
    });
    const sync = app.els['#ab-sync'];
    globalThis.confirm = vi.fn(() => (go(), true));
    const b = app.backupNow();
    await reached;
    await sync.onclick();
    expect(await b).toBe(false);
    expect(globalThis.confirm.mock.calls[0][0]).toMatch(/^The last backup was cut off before it was done\. This is the newest one that opens:\n\nMerge “chronicle-backup-2026-11-05/);
    expect(ours(p)).toHaveLength(5);
    expect(await app.backupNow()).toBe(false); // not while the app is about to start again
  });
});

describe('is this file whole?', () => {
  const zip = async () => {
    const parts = [];
    await writeBackupZip(source(), { head: {}, breathe: async () => {} }, async (c) => void parts.push(c));
    return new Uint8Array(Buffer.concat(parts));
  };
  const ask = (bytes, o = {}) => {
    const p = phone(o);
    p.files.set('a.zip', bytes);
    globalThis.__ocmPhoneFolder = p.api;
    return { p, answer: () => isWhole(FOLDER, 'a.zip') };
  };
  it('yes, no, or not known', async () => {
    const z = await zip();
    expect(await ask(z).answer()).toBe(true);
    expect(await ask(good).answer()).toBe(true);
    for (const n of [0, 5, 1 << 20, z.length - 1]) expect(await ask(z.subarray(0, n)).answer()).toBe(false);
    expect(await ask(z.subarray(1000)).answer()).toBe(false); // something is missing before its end
    expect(await ask(z, { noRead: true }).answer()).toBe(null);
  });
  it('a big one is read a piece at a time from the cache, and the copy goes', async () => {
    const z = await zip();
    const { p, answer } = ask(z);
    const released = [];
    let send = z;
    p.api.read = async () => ({ path: '/cache/bridge/b.bin', size: z.length });
    p.api.releaseBytes = async ({ path }) => void released.push(path);
    const bytes = vi.fn();
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: bytes, body: new ReadableStream({ start: (c) => {
      for (let i = 0; i < send.length; i += 65521) c.enqueue(send.subarray(i, i + 65521));
      c.close();
    } }) }));
    expect(await answer()).toBe(true);
    send = z.subarray(0, 100000); // the copy did not come through whole: that says nothing about the file
    expect(await answer()).toBe(null);
    vi.stubGlobal('fetch', async () => ({ ok: false }));
    expect(await answer()).toBe(null);
    expect(bytes).not.toHaveBeenCalled();
    expect(released).toHaveLength(3);
    vi.unstubAllGlobals();
  });
  it('past 4 GB, by its zip64 end', () => {
    const parts = [];
    const w = new ZipWriter((b) => parts.push(b));
    w.file('a.txt').push(new Uint8Array(5), true);
    w.at += 5 * 2 ** 30; // as if so much had come before
    w.end();
    const size = w.at;
    const tail = new Uint8Array(Buffer.concat(parts)).slice(-98);
    expect(endFits(tail, size)).toBe(true);
    expect(endFits(tail, size - 1)).toBe(false);
  });
});

describe('the rules by themselves', () => {
  it('oldBackups deletes only what is older than the ones known to be whole', () => {
    const n = [1, 2, 3, 4, 5].map(oldName);
    expect(oldBackups(n, 2, '', [])).toEqual([]);
    expect(oldBackups(n, 2, '', [n[4]])).toEqual([]);
    expect(oldBackups(n, 2, '', [n[1], n[4]])).toEqual([n[0]]);
    expect(oldBackups(n, 2, n[0], [n[1], n[4]])).toEqual([]);
    expect(oldBackups(n, 2)).toEqual([n[0], n[1], n[2]]);
  });
  it('what a marked file is', () => {
    const w = { uri: 'u', name: 'a.zip', at: 1 };
    const f = (size) => [{ name: 'a.zip', isDir: false, size }];
    expect(fateOf(w, [], null)).toBe('gone');
    expect(fateOf(w, f(5), null)).toBe('cut');
    expect(fateOf(w, f(0), null)).toBe('cut');
    expect(fateOf({ ...w, end: 9 }, f(5), null)).toBe('cut');
    expect(fateOf({ ...w, end: 9 }, f(9), null)).toBe('whole');
    expect(fateOf({ ...w, end: 9 }, f(-1), null)).toBe('unsure');
    expect(fateOf({ ...w, end: 9 }, f(12), null)).toBe('unsure');
    expect(fateOf(w, f(9), { ...w, size: 9 })).toBe('whole');
    expect(endOf(w, { uri: 'other', name: 'a.zip', size: 9 })).toBe(0);
  });
  it('a clock set back does not hold a backup up', () => {
    const m = { failedAt: 1000 * HOUR, writing: [] };
    expect(tooSoon(m, 'u', null, 1001 * HOUR)).toBe(true);
    expect(tooSoon(m, 'u', null, 1006 * HOUR)).toBe(false);
    expect(tooSoon(m, 'u', null, 10 * HOUR)).toBe(false);
    // one from a wrong date does not hide a failure from today
    expect(tooSoon({ failedAt: 10 * HOUR, writing: [{ uri: 'u', name: 'a', at: 9999 * HOUR }] }, 'u', null, 11 * HOUR)).toBe(true);
  });
  it('the last piece of a zip is known as such, the ones before are not', async () => {
    const parts = [];
    await writeBackupZip(source(), { head: {}, breathe: async () => {} }, async (c) => void parts.push(c));
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.map(endsZip)).toEqual(parts.map((_, i) => i === parts.length - 1));
  });
});
