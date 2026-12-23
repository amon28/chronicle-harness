// Decision 614: zips written in pieces, of any size. Past 4 GB they are zip64 – read back by the app's reader here and,
// where there is a `python3`, by another program's reader too.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { ZipWriter } from '../../src/zipwrite.js';
import { openZip, crc32 } from '../../src/zipread.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const join = (parts) => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));
/** A file whose first `gap` bytes are nothing: what is in it starts past 4 GB, without 4 GB in memory. */
const farBlob = (gap, bytes) => {
  const at = (from, to) => ({ size: to - from, slice: (a = 0, b = to - from) => at(from + a, from + Math.min(b, to - from)), arrayBuffer: async () => {
    const out = new Uint8Array(to - from);
    const a = Math.max(from, gap);
    if (to > a) out.set(bytes.subarray(a - gap, to - gap), a - from);
    return out.buffer;
  } });
  return at(0, gap + bytes.length);
};
const write = (opts) => {
  const parts = [];
  const z = new ZipWriter((b) => parts.push(b), opts);
  const f = z.file('notes/añb.txt', { mtime: Date.UTC(2026, 5, 1) });
  f.push(enc('hello '), false);
  f.push(enc('hello '.repeat(500)), true);
  z.file('pic.png', { store: true }).push(new Uint8Array([1, 2, 3]), true);
  z.file('empty.txt').push(new Uint8Array(0), true);
  z.end();
  return join(parts);
};

describe('the zip writer', () => {
  it('a small zip is an ordinary one', async () => {
    const bytes = write();
    const all = unzipSync(bytes);
    expect(Object.keys(all)).toEqual(['notes/añb.txt', 'pic.png', 'empty.txt']);
    expect(dec(all['notes/añb.txt'])).toBe('hello '.repeat(501));
    const z = await openZip(new Blob([bytes]));
    expect([...(await z.get('pic.png'))]).toEqual([1, 2, 3]);
    expect((await z.get('empty.txt')).length).toBe(0);
    expect(dec(bytes)).not.toContain('PK\x06\x06'); // no zip64 record when none is needed
  });
  it('past 4 GB the entries are found where they are', async () => {
    const gap = 5 * 1024 ** 3;
    const bytes = write({ at: gap });
    expect(dec(bytes)).toContain('PK\x06\x06');
    const z = await openZip(farBlob(gap, bytes));
    expect(z.names).toEqual(['notes/añb.txt', 'pic.png', 'empty.txt']);
    expect(dec(await z.get('notes/añb.txt'))).toBe('hello '.repeat(501));
    expect([...(await z.get('pic.png'))]).toEqual([1, 2, 3]);
  });
  it('another program reads both', () => {
    let py = true;
    try {
      execFileSync('python3', ['--version']);
    } catch {
      py = false;
    }
    if (!py) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip614-'));
    try {
      for (const gap of [0, 5 * 1024 ** 3]) {
        const file = path.join(dir, `z${gap}.zip`);
        const fd = fs.openSync(file, 'w');
        const bytes = write({ at: gap });
        fs.writeSync(fd, bytes, 0, bytes.length, gap); // the gap is a hole: it takes no room on the disk
        fs.closeSync(fd);
        const out = execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip(), len(z.read("notes/a\\u00f1b.txt")), z.namelist()[1])', file]).toString().trim();
        expect(out).toBe('None 3006 pic.png');
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('one file must be finished before the next', () => {
    const z = new ZipWriter(() => {});
    z.file('a');
    expect(() => z.file('b')).toThrow(/not finished/);
  });
  it('the checksum goes on from the piece before', () => expect(crc32(enc('world'), crc32(enc('hello ')))).toBe(crc32(enc('hello world'))));
});
