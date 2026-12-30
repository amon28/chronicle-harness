// Review of decision 735: each test says what should be, and fails with the code as it is (a4c3e7a).
// The real scripts/pc-files.py; what only Windows or a FAT drive does is played by a sitecustomize.py (os.replace, os.remove, os.link).
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http, sleep, until } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { runPcTool } = await import('../../src/pcfiles.js');
const C = await import('../../src/pccable.js');

const MB = 1 << 20;
const OLD = 'the only copy of the old one';
let phone;
beforeEach(() => {
  phone = mkdtempSync(join(tmpdir(), 'phone-'));
  C.forgetCable();
});
afterEach(async () => {
  await endAll();
  for (const k of ['__ocmPhoneFolder', '__ocmPcAwayMs', '__ocmPcPieceMs', '__ocmPcHttp']) delete globalThis[k];
});
const film = (n, name = 'film.mp4') => {
  const b = randomBytes(n);
  writeFileSync(join(phone, name), b);
  return b;
};
const link = (o) => (globalThis.__ocmPhoneFolder = phoneFolder(phone, o));
const ctx = (w, mode = 'auto', extra = {}) => ({ settings: { pcFiles: [w.pc] }, workspace: { files: {} }, phone: { mode: () => mode, folder: () => ({ uri: 'content://phone', name: 'Phone' }), stage: new Map() }, ...extra });
const send = (w, c = ctx(w), args = {}) => runPcTool('pc_write', { path: 'proj/film.mp4', from_phone: 'film.mp4', ...args }, c);
const at = (w, n = 'film.mp4') => join(w.share, n);
const text = (w, n) => (existsSync(at(w, n)) ? readFileSync(at(w, n)) : Buffer.from('(gone)')).toString('latin1').slice(0, 60);
/** pc-files.py with some of Python's os replaced. */
const played = (py) => {
  const d = mkdtempSync(join(tmpdir(), 'site-'));
  writeFileSync(join(d, 'sitecustomize.py'), `import os, sys, stat, errno, shutil, time\n_replace, _remove, _link, _fsync, _copy2, _usage = os.replace, os.remove, os.link, os.fsync, shutil.copy2, shutil.disk_usage\n${py}\n`);
  return { PYTHONPATH: d };
};
// MoveFileEx and DeleteFile: a file with the read-only attribute is neither replaced nor deleted
const WINDOWS = `
def ro(p):
    try:
        return not os.lstat(p).st_mode & 0o200
    except OSError:
        return False
def replace(a, b):
    if ro(b):
        raise PermissionError(13, "Access is denied", b)
    return _replace(a, b)
def remove(p, **k):
    if ro(p):
        raise PermissionError(13, "Access is denied", p)
    return _remove(p, **k)
os.replace, os.remove = replace, remove`;
const NO_LINK = `
def link(a, b, **k):
    raise PermissionError(1, "Operation not permitted")
os.link = link`;

describe('what it says about a file that was compared and saved, when the last answer was lost', () => {
  it('must fix: the Wi-Fi goes away while the computer compares: it says "Nothing was saved or replaced", and the file was replaced; sent again, the old version is lost', async () => {
    const w = await computer();
    writeFileSync(at(w), OLD);
    const b = film(3 * MB);
    link();
    globalThis.__ocmPcAwayMs = 300;
    let gone = false;
    globalThis.__ocmPcHttp = async (url, o) => {
      if (gone) throw new Error('Network is unreachable');
      if (!url.endsWith('/put/done')) return http(url, o);
      gone = true;
      http(url, o).catch(() => {}); // the question got there; its answer never comes
      throw new Error('Software caused connection abort');
    };
    const r = await send(w);
    await until(() => readFileSync(at(w)).equals(b), 'the computer went on and replaced it');
    delete globalThis.__ocmPcHttp;
    const r2 = await send(w); // what a model does after "Not sent"
    expect({ said: /Nothing was saved or replaced/.test(r.result), again: r2.ok, bak: text(w, 'film.mp4.bak') }).toEqual({ said: false, again: true, bak: OLD });
  }, 20000);
  it('must fix: Stop while the computer is busy comparing for more than 8 s: "Stopped: nothing was saved or replaced", and then it is replaced', async () => {
    const w = await computer({ env: played('def fsync(fd):\n    time.sleep(9.5)\n    _fsync(fd)\nos.fsync = fsync') });
    writeFileSync(at(w), OLD);
    const b = film(3 * MB);
    link();
    const ac = new AbortController();
    globalThis.__ocmPcHttp = (url, o) => (url.endsWith('/put/done') && setTimeout(() => ac.abort(), 200), http(url, o));
    const r = await send(w, ctx(w, 'auto', { signal: ac.signal }));
    await sleep(3000);
    const replaced = readFileSync(at(w)).equals(b);
    expect({ replaced, said: /nothing was saved or replaced/i.test(r.result) }).not.toEqual({ replaced: true, said: true });
  }, 30000);
});

describe('a file that cannot be replaced (Windows)', () => {
  it('must fix: it is write-protected: gigabytes are sent first, and the temporary file stays for ever, one more for each try', async () => {
    const w = await computer({ env: { ...played(WINDOWS), PC_FILES_PUT_QUIET: '1' } });
    writeFileSync(at(w), OLD);
    chmodSync(at(w), 0o444);
    film(3 * MB);
    link();
    const said = [(await send(w)).result, (await send(w)).result];
    expect(said[0]).toMatch(/write-protected/);
    await sleep(3500); // the sweeper goes round every 0.25 s here
    expect(w.files().filter((n) => n.endsWith('.part'))).toEqual([]);
  }, 30000);
  it('should fix: a program has it open: "nothing was replaced", but the .bak that was there is gone', async () => {
    const w = await computer({ env: played('def replace(a, b):\n    if b.endswith("film.mp4"):\n        raise PermissionError(13, "in use", b)\n    return _replace(a, b)\nos.replace = replace') });
    writeFileSync(at(w), OLD);
    writeFileSync(at(w, 'film.mp4.bak'), 'an earlier version');
    film(3 * MB);
    link();
    expect((await send(w)).result).toMatch(/a program on this computer has it open.*Nothing was saved or replaced/);
    expect(text(w, 'film.mp4.bak')).toBe('an earlier version');
  }, 20000);
});

describe('a drive without second names (FAT32, exFAT)', () => {
  it('should fix: no room for the .bak: the old version is lost, and the .bak of before too', async () => {
    const w = await computer({ env: played(`${NO_LINK}\nfrom collections import namedtuple\nU = namedtuple("U", "total used free")\nshutil.disk_usage = lambda p: U(1 << 34, 0, 60 << 20)`) });
    writeFileSync(at(w), OLD);
    writeFileSync(at(w, 'film.mp4.bak'), 'an earlier version');
    film(3 * MB);
    link();
    const r = await send(w);
    expect([text(w), text(w, 'film.mp4.bak')].some((t) => t === OLD), `${r.ok} ${r.result}`).toBe(true);
  }, 20000);
  it('should fix: what is saved there while the .bak is copied (minutes for gigabytes) is overwritten without a word', async () => {
    const w = await computer({ env: played(`${NO_LINK}\ndef copy2(a, b, **k):\n    r = _copy2(a, b, **k)\n    open(a, "w").write("saved by the user meanwhile")\n    return r\nshutil.copy2 = copy2`) });
    writeFileSync(at(w), OLD);
    film(3 * MB);
    link();
    const r = await send(w);
    expect([text(w), text(w, 'film.mp4.bak')], r.result).toContain('saved by the user meanwhile');
  }, 20000);
});

it('should fix: the drive goes away in the middle (pulled out, a network share): once it is back, the temporary file stays there for ever', async () => {
  const w = await computer({ env: { PC_FILES_PUT_QUIET: '1' } });
  mkdirSync(at(w, 'usb'));
  film(12 * MB);
  link({ onPiece: (n) => n === 3 && void renameSync(at(w, 'usb'), join(w.dir, 'pulled')) });
  expect((await send(w, ctx(w), { path: 'proj/usb/film.mp4' })).ok).toBe(false);
  renameSync(join(w.dir, 'pulled'), at(w, 'usb'));
  await sleep(3500);
  expect(w.files(at(w, 'usb')), `notes: ${w.notes()}`).toEqual([]);
}, 20000);

describe('which file it is', () => {
  it('should fix: the question does not say which file of the phone goes to the computer', async () => {
    const w = await computer();
    mkdirSync(join(phone, 'Private'));
    film(1000, 'Private/passport.pdf');
    link();
    let q = '';
    await send(w, ctx(w, 'ask', { ask: async (x, o) => ((q = x), o[1]) }), { path: 'proj/notes.txt', from_phone: 'Private/passport.pdf' });
    expect(q).toContain('Private/passport.pdf');
  }, 20000);
  it('should fix: workspace/film.mp4 of the phone folder is asked for, and another file (film.mp4) is sent', async () => {
    const w = await computer();
    mkdirSync(join(phone, 'workspace'));
    const right = film(2000, 'workspace/film.mp4');
    film(1000);
    link();
    const r = await send(w, ctx(w), { from_phone: 'workspace/film.mp4' }).catch((e) => ({ result: e.message }));
    expect(existsSync(at(w)) ? readFileSync(at(w)).equals(right) : 'nothing sent', r.result).not.toBe(false);
  }, 20000);
  it('minor: changed while the question was open, something else is sent than what was agreed to (the size in the question)', async () => {
    const w = await computer();
    film(1000);
    link();
    const r = await send(w, ctx(w, 'ask', { ask: async (_, o) => (film(5 * MB), o[0]) }));
    expect(r.ok, r.result).toBe(false);
  }, 20000);
});

describe('a size the folder does not give', () => {
  it('should fix: a cloud file cut off half-way is told as saved and compared, with no word that its size was not known', async () => {
    const w = await computer();
    film(4 * MB);
    const f = link({ noSize: true });
    const next = f.sendNext;
    let got = 0;
    // its app closes the pipe early, without an error: what FileSender.next gives then
    f.sendNext = async (o) => {
      if (got >= 2 * MB) o = { ...o, most: 0 };
      const r = await next(o);
      got += r.length;
      return r;
    };
    const r = await send(w);
    expect(readFileSync(at(w)).length).toBe(got);
    expect(r.ok && !/size (was|is) not (known|given)|does not say/.test(r.result), r.result).toBe(false);
  }, 20000);
  it('minor: "100 %" from the first piece on', async () => {
    const w = await computer();
    film(9 * MB);
    link({ noSize: true });
    const said = [];
    await send(w, ctx(w, 'auto', { onStatus: (t) => said.push(t) }));
    expect(said.filter((t) => /: 100 % of 1\.0 MB/.test(t))).toEqual([]);
  }, 20000);
  it('minor: an older pc-files.py: a file of unknown size is read whole, whatever its size', async () => {
    const w = await computer({ secret: 'short-secret' });
    globalThis.__ocmPcHttp = async (url, o) => {
      const r = await http(url, o);
      return url.endsWith('/health') ? { ...r, body: JSON.stringify({ ...JSON.parse(r.body), version: 12 }), headers: {} } : r;
    };
    film(20 * MB);
    const f = link({ noSize: true });
    let read = 0;
    const was = f.read;
    f.read = (o) => (read++, was(o)); // FolderPlugin.read: f.length() is 0, so maxBytes stops nothing
    await send(w).catch(() => {});
    expect(read).toBe(0);
  }, 30000);
});

it('minor: Stop while a cloud folder is still opening the file: what was opened then is never closed', async () => {
  const w = await computer();
  film(1000);
  const f = link();
  const open = f.sendOpen;
  f.sendOpen = async (o) => (await sleep(400), open(o));
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 200);
  await send(w, ctx(w, 'auto', { signal: ac.signal }));
  await sleep(600);
  expect(f.log.opened - f.log.closed).toBe(0);
}, 20000);
