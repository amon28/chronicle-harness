// Second look at decision 735, at the repairs of 560842f: each test says what should be, and fails with the code as it is (4846a37).
import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http, sleep, until } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { runPcTool } = await import('../../src/pcfiles.js');
const C = await import('../../src/pccable.js');

const MB = 1 << 20;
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
const ctx = (w) => ({ settings: { pcFiles: [w.pc] }, workspace: { files: {} }, phone: { mode: () => 'auto', folder: () => ({ uri: 'content://phone', name: 'Phone' }), stage: new Map() } });
const send = (w, args = {}) => runPcTool('pc_write', { path: 'proj/film.mp4', from_phone: 'film.mp4', ...args }, ctx(w));
const at = (w, n = 'film.mp4') => join(w.share, n);
const played = (py) => {
  const d = mkdtempSync(join(tmpdir(), 'site-'));
  writeFileSync(join(d, 'sitecustomize.py'), `import os, sys\n_link, _replace, _chmod = os.link, os.replace, os.chmod\n${py}\n`);
  return { PYTHONPATH: d, PC_FILES_PUT_QUIET: '1' };
};
const mode = (f) => (statSync(f).mode & 0o777).toString(8);
/** The computer replaces the file, but its last answer never comes. */
const lastAnswerLost = async (w) => {
  globalThis.__ocmPcAwayMs = 200;
  let gone = false;
  globalThis.__ocmPcHttp = async (url, o) => {
    if (gone) throw new Error('Network is unreachable');
    if (!url.endsWith('/put/done')) return http(url, o);
    gone = true;
    http(url, o).catch(() => {});
    throw new Error('Software caused connection abort');
  };
  const r = await send(w);
  expect(r.result).toMatch(/not known whether/);
  delete globalThis.__ocmPcHttp;
};

it('must fix: a replace that does not come through takes the rights of the file that stays (755 → 600): _drop_file sets the mode of the second name, which is the same file', async () => {
  const w = await computer({ env: played('def replace(a, b):\n    if b.endswith("film.mp4"):\n        raise PermissionError(13, "in use", b)\n    return _replace(a, b)\nos.replace = replace') });
  writeFileSync(at(w), 'a script others may run');
  chmodSync(at(w), 0o755);
  film(2 * MB);
  link();
  expect((await send(w)).result).toMatch(/Nothing was saved or replaced/);
  expect(mode(at(w))).toBe('755');
}, 20000);
it('must fix: the same when pc-files is killed between the second name and the replacing, at its next start', async () => {
  const w = await computer({ env: played('def link(a, b, **k):\n    _link(a, b, **k)\n    os._exit(9)\nos.link = link') });
  writeFileSync(at(w), 'a script others may run');
  chmodSync(at(w), 0o755);
  film(2 * MB);
  link();
  globalThis.__ocmPcAwayMs = 100;
  await send(w);
  await w.end(); // (it is over already)
  const again = await computer({ dir: w.dir, env: { PC_FILES_PUT_QUIET: '1' } });
  await until(() => !again.notes().length, 'settled');
  expect([readFileSync(at(w), 'utf8'), mode(at(w))]).toEqual(['a script others may run', '755']);
}, 20000);
it('must fix: a new file, killed between its second name and the end of the temporary one, comes to 600 too', async () => {
  const w = await computer({ env: played('def link(a, b, **k):\n    _link(a, b, **k)\n    os._exit(9)\nos.link = link') });
  film(2 * MB);
  link();
  globalThis.__ocmPcAwayMs = 100;
  await send(w);
  await w.end();
  const was = mode(at(w));
  const again = await computer({ dir: w.dir, env: { PC_FILES_PUT_QUIET: '1' } });
  await until(() => !again.notes().length, 'settled');
  expect(mode(at(w))).toBe(was);
}, 20000);

it('should fix: a .bak whose rights cannot be set (Linux: a FAT drive refuses 600; or it belongs to somebody else) is never renewed, and each replace leaves one more old version', async () => {
  const w = await computer({ env: played('def chmod(p, m, **k):\n    if str(p).endswith(".bak"):\n        raise PermissionError(1, "Operation not permitted", p)\n    return _chmod(p, m, **k)\nos.chmod = chmod') });
  writeFileSync(at(w), 'the first');
  writeFileSync(at(w, 'film.mp4.bak'), 'an earlier one');
  link();
  for (let i = 0; i < 3; i++) {
    film(MB);
    expect((await send(w)).ok).toBe(true);
  }
  await sleep(1500);
  expect(w.files()).toEqual(['film.mp4', 'film.mp4.bak']);
}, 20000);

it('must fix: the answer was lost, another file was sent to that name since: "film.mp4 is on Desk already", and it is the other file', async () => {
  const w = await computer();
  const first = film(2 * MB);
  film(3 * MB, 'other.mp4');
  link();
  await lastAnswerLost(w);
  await until(() => existsSync(at(w)), 'saved');
  expect((await send(w, { from_phone: 'other.mp4' })).ok).toBe(true);
  const r = await send(w);
  expect({ ok: r.ok, there: readFileSync(at(w)).equals(first) }, r.result).not.toEqual({ ok: true, there: false });
}, 20000);
it('must fix: the same when the file was deleted or changed on the computer since', async () => {
  const w = await computer();
  film(2 * MB);
  link();
  await lastAnswerLost(w);
  await until(() => existsSync(at(w)), 'saved');
  unlinkSync(at(w));
  const r = await send(w);
  expect({ ok: r.ok, there: existsSync(at(w)) }, r.result).not.toEqual({ ok: true, there: false });
}, 20000);

it('minor: the computer goes away in the middle of a piece without a word (asleep): the four sizes are tried one after the other, so it takes far longer than the time meant for it', async () => {
  const w = await computer();
  film(16 * MB);
  globalThis.__ocmPcPieceMs = 600;
  globalThis.__ocmPcAwayMs = 300; // as 120 s and 60 s are in the app
  let asleep = 0;
  link({ onPiece: (n) => (n >= 5 ? ((asleep ||= Date.now()), new Promise(() => {})) : '') });
  globalThis.__ocmPcHttp = (url, o) => (asleep ? Promise.reject(new Error('Network is unreachable')) : http(url, o));
  expect((await send(w)).ok).toBe(false);
  expect((Date.now() - asleep) / 600).toBeLessThan(2.5); // pieces' time
}, 30000);
