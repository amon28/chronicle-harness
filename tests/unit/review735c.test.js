// Third look at decision 735, at the repairs of e273ead: an old version that could not become the .bak yet (<name>.pc-files-….old).
// Each test says what should be, and fails with the code as it is.
import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http, sleep, until } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { runPcTool } = await import('../../src/pcfiles.js');
const C = await import('../../src/pccable.js');

let phone;
beforeEach(() => {
  phone = mkdtempSync(join(tmpdir(), 'phone-'));
  C.forgetCable();
  globalThis.__ocmPhoneFolder = phoneFolder(phone);
});
afterEach(async () => {
  await endAll();
  for (const k of ['__ocmPhoneFolder', '__ocmPcAwayMs']) delete globalThis[k];
});
const played = (py) => {
  const d = mkdtempSync(join(tmpdir(), 'site-'));
  writeFileSync(join(d, 'sitecustomize.py'), `import os, sys\n_replace, _listdir = os.replace, os.listdir\n${py}\n`);
  return { PYTHONPATH: d, PC_FILES_PUT_QUIET: '1' };
};
/** The .bak cannot be replaced while the file "busy" is in the settings folder's place: a program has it open. at2: killed at the second try. */
const BUSY = (w, killAt = 0) => played(`n = [0]
def replace(a, b):
    if b.endswith("film.mp4.bak"):
        n[0] += 1
        if n[0] == ${killAt}:
            os._exit(9)
        if os.path.exists(${JSON.stringify(w)}):
            raise PermissionError(13, "in use", b)
    return _replace(a, b)
os.replace = replace`);
const send = (w, text) => {
  writeFileSync(join(phone, 'film.mp4'), text);
  return runPcTool('pc_write', { path: 'proj/film.mp4', from_phone: 'film.mp4' }, { settings: { pcFiles: [w.pc] }, workspace: { files: {} }, phone: { mode: () => 'auto', folder: () => ({ uri: 'content://phone', name: 'Phone' }), stage: new Map() } });
};
const at = (w, n = 'film.mp4') => join(w.share, n);
const all = (w) => w.files().map((n) => readFileSync(at(w, n), 'utf8'));
const start = async (more = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'pcreal-'));
  const busy = join(dir, 'busy');
  writeFileSync(busy, '');
  mkdirSync(join(dir, 'share'));
  writeFileSync(join(dir, 'share', 'film.mp4'), 'the old version');
  writeFileSync(join(dir, 'share', 'film.mp4.bak'), 'an earlier one');
  return { dir, busy, w: await computer({ dir, env: BUSY(busy, more.killAt) }) };
};

it('must fix: the program that has the .bak open writes to it: that is taken for "a newer old version", and the only copy of the old version is deleted', async () => {
  const { w } = await start();
  const r = await send(w, 'the new version');
  expect(r.result).toMatch(/kept as proj\/film\.mp4\.pc-files-[0-9a-f]+\.old/); // what the user was told
  appendFileSync(at(w, 'film.mp4.bak'), ' and a line');
  await sleep(1500); // the sweeper, every 30 s in real use
  expect(all(w)).toContain('the old version');
}, 20000);

it('should fix: two that wait (killed at the second replace): the older one can come first, becomes the .bak, and the newer one is deleted', async () => {
  const { dir, w } = await start({ killAt: 2 });
  globalThis.__ocmPcAwayMs = 100;
  // the sweeper of this run must not be the one that is killed
  const r = await send(w, 'the second version');
  if (w.proc.exitCode === null) await send(w, 'the third version');
  await until(() => w.proc.exitCode !== null, 'killed');
  await w.end();
  expect(r.ok).toBe(true);
  const before = all(w);
  // ext4 gives the names of a folder in no order; here the older note first
  const v = await computer({ dir, env: played('def listdir(d="."):\n    l = _listdir(d)\n    return sorted(l, key=lambda n: os.lstat(os.path.join(d, n)).st_mtime_ns) if str(d).endswith("incoming") else l\nos.listdir = listdir') });
  await until(() => !v.notes().filter((n) => n.endsWith('.json')).length, 'settled');
  if (before.includes('the third version')) expect(all(v), JSON.stringify(before)).toContain('the second version');
  else expect.fail('the kill came at another moment: ' + JSON.stringify(before));
}, 20000);

it('minor: a newer .bak of the same size whose time is whole hours off is taken for the one that was there, and an older version goes over it', async () => {
  const { dir, w } = await start();
  const t = Date.now() / 1000 - 90000;
  utimesSync(at(w, 'film.mp4.bak'), t, t);
  await send(w, 'the new version');
  await w.end('SIGKILL');
  writeFileSync(at(w, 'film.mp4.bak'), 'my own newer 1'); // as long as "an earlier one"
  utimesSync(at(w, 'film.mp4.bak'), t + 3600 * 5, t + 3600 * 5);
  const v = await computer({ dir, env: { PC_FILES_PUT_QUIET: '1' } });
  await sleep(1500);
  expect(all(v)).toContain('my own newer 1');
}, 20000);
