// Review of decision 735: on Linux a FAT or exFAT drive has no lasting file numbers (fs/fat, fs/exfat: iunique), so a file that
// nobody touched can get another st_ino when the system forgot it meanwhile – which writing gigabytes brings about.
import { it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { runPcTool } = await import('../../src/pcfiles.js');
afterEach(async () => {
  await endAll();
  delete globalThis.__ocmPhoneFolder;
});

it('should fix: an untouched file on such a drive is told as changed, after everything was sent', async () => {
  const d = mkdtempSync(join(tmpdir(), 'site-'));
  writeFileSync(join(d, 'sitecustomize.py'), `import os, sys
_stat, n = os.stat, [0]
def stat(p, *a, **k):
    st = _stat(p, *a, **k)
    if sys._getframe(1).f_code.co_name != "_sig":
        return st
    n[0] += 1
    l = list(st); l[1] = n[0]
    return os.stat_result(l, {"st_mtime_ns": st.st_mtime_ns})
os.stat = stat`);
  const phone = mkdtempSync(join(tmpdir(), 'phone-'));
  writeFileSync(join(phone, 'film.mp4'), Buffer.alloc(3 << 20, 7));
  globalThis.__ocmPhoneFolder = phoneFolder(phone);
  const w = await computer({ env: { PYTHONPATH: d } });
  writeFileSync(join(w.share, 'film.mp4'), 'the old one');
  const r = await runPcTool('pc_write', { path: 'proj/film.mp4', from_phone: 'film.mp4' }, { settings: { pcFiles: [w.pc] }, workspace: { files: {} }, phone: { mode: () => 'auto', folder: () => ({ uri: 'content://phone', name: 'Phone' }), stage: new Map() } });
  expect(r.ok, r.result).toBe(true);
}, 20000);
