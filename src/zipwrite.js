// Writing a zip piece by piece, of any size (decision 614). fflate's own writer has no zip64: past 4 GB its numbers wrap
// round, so other programs could not open such a file (this app's reader works the wrapped ones out – zipread.js). Here
// the big numbers are written the way the zip format has for them, and only when they are needed: a smaller zip is as
// before. One entry after another; a single entry stays under 4 GB. fflate still does the compressing.
import { Deflate } from 'fflate';
import { crc32 } from './zipread.js';

const MAX32 = 0xffffffff;
const enc = new TextEncoder();
const u16 = (v) => [v & 255, (v >>> 8) & 255];
const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const u64 = (v) => [...u32(v % 0x100000000), ...u32(Math.floor(v / 0x100000000))];
/** A date as a zip keeps it: 1980–2099, to two seconds; anything odd is now. */
function dosTime(t) {
  let d = new Date(t instanceof Date ? t.getTime() : Number(t) || Date.now());
  if (!(d.getFullYear() >= 1980 && d.getFullYear() <= 2099)) d = new Date();
  return (((d.getFullYear() - 1980) << 25) | ((d.getMonth() + 1) << 21) | (d.getDate() << 16) | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) >>> 0;
}

/** Compressed by itself, ending on a whole byte: such pieces one after another are one ordinary compressed file (only the last one says it is the end). */
function compressedPiece(bytes, last) {
  const out = [];
  const d = new Deflate({ level: 6 }, (chunk) => chunk.length && out.push(chunk));
  for (let o = 0; o < bytes.length; o += 1 << 18) d.push(bytes.subarray(o, o + (1 << 18)), last && o + (1 << 18) >= bytes.length);
  if (!last) d.flush(true);
  return out;
}

/**
 * new ZipWriter(write): write(Uint8Array) gets the zip in pieces, in order – and, where something is taken from an older
 * zip (decision 740), what was given for it instead of its bytes.
 * file(name, { store, mtime, crc: its checksum, where it is known; pieces: each push is compressed by itself }) → { push(bytes, last) };
 * copy() is a whole file from an older zip; end() writes the list of files.
 */
export class ZipWriter {
  /** at: where the zip starts counting from – only for tests of what happens past 4 GB. */
  constructor(write, { at = 0 } = {}) {
    this.write = write;
    this.at = at;
    this.entries = [];
    this.busy = false;
  }
  out(bytes) {
    this.at += bytes.length;
    this.write(bytes);
  }
  /** what: goes to write() in the place of comp bytes, which are the compressed (method 8) or plain (0) bytes of the file. */
  copy(name, { method, comp, plain, crc, mtime }, what) {
    if (this.busy) throw new Error('the last file of the zip is not finished');
    if (comp >= MAX32 || plain >= MAX32) throw new Error(`${name} is over 4 GB: too big for one file in a zip`);
    const e = this.begin(name, method, mtime);
    this.taken(e, what, comp, plain);
    e.crc = crc;
    this.finish(e);
  }
  taken(e, what, comp, plain) {
    e.comp += comp;
    e.plain += plain;
    this.at += comp;
    this.write(what);
  }
  begin(name, method, mtime) {
    const e = { name: enc.encode(name), method, time: dosTime(mtime), crc: 0, comp: 0, plain: 0, local: this.at };
    // sizes and checksum follow the file ("data descriptor", bit 3); names are UTF-8 (bit 11)
    this.out(new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x808), ...u16(e.method), ...u32(e.time), ...u32(0), ...u32(0), ...u32(0), ...u16(e.name.length), ...u16(0), ...e.name]));
    return e;
  }
  finish(e) {
    this.out(new Uint8Array([...u32(0x08074b50), ...u32(e.crc), ...u32(e.comp), ...u32(e.plain)]));
    this.entries.push(e);
  }
  file(name, { store = false, mtime, crc, pieces = false } = {}) {
    if (this.busy) throw new Error('the last file of the zip is not finished');
    this.busy = true;
    const e = this.begin(name, store ? 0 : 8, mtime);
    const done = (bytes) => {
      if (!bytes?.length) return;
      e.comp += bytes.length;
      this.out(bytes);
    };
    const deflate = store || pieces ? null : new Deflate({ level: 6 }, (chunk) => done(chunk));
    const tooBig = () => {
      if (e.plain >= MAX32 || e.comp >= MAX32) throw new Error(`${name} is over 4 GB: too big for one file in a zip`);
    };
    return {
      /** Where its next compressed byte goes, counted from its first. */
      at: () => e.comp,
      push: (bytes, last = false) => {
        if (crc === undefined) e.crc = crc32(bytes, e.crc);
        e.plain += bytes.length;
        tooBig();
        if (pieces) compressedPiece(bytes, last).forEach(done);
        else if (deflate) deflate.push(bytes, last);
        else done(bytes);
        if (!last) return;
        if (crc !== undefined) e.crc = crc;
        tooBig();
        this.finish(e);
        this.busy = false;
      },
      /** (with pieces) A few bytes as they are: compressing them costs more. */
      plain: (bytes) => {
        e.crc = crc32(bytes, e.crc);
        e.plain += bytes.length;
        done(new Uint8Array([0, ...u16(bytes.length), ...u16(~bytes.length), ...bytes]));
      },
      /** (with pieces) A piece from an older zip: bytes is what it holds, what goes to write() in the place of its comp bytes. */
      copy: (bytes, comp, what) => {
        e.crc = crc32(bytes, e.crc);
        this.taken(e, what, comp, bytes.length);
        tooBig();
      },
    };
  }
  end() {
    const from = this.at;
    for (const e of this.entries) {
      const far = e.local >= MAX32;
      const extra = far ? [...u16(1), ...u16(8), ...u64(e.local)] : [];
      this.out(new Uint8Array([...u32(0x02014b50), ...u16(far ? 45 : 20), ...u16(far ? 45 : 20), ...u16(0x808), ...u16(e.method), ...u32(e.time), ...u32(e.crc), ...u32(e.comp), ...u32(e.plain), ...u16(e.name.length), ...u16(extra.length), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(far ? MAX32 : e.local), ...e.name, ...extra]));
    }
    const n = this.entries.length;
    const size = this.at - from;
    const big = n >= 0xffff || from >= MAX32 || size >= MAX32;
    if (big) {
      const rec = this.at;
      this.out(new Uint8Array([...u32(0x06064b50), ...u64(44), ...u16(45), ...u16(45), ...u32(0), ...u32(0), ...u64(n), ...u64(n), ...u64(size), ...u64(from)]));
      this.out(new Uint8Array([...u32(0x07064b50), ...u32(0), ...u64(rec), ...u32(1)]));
    }
    this.out(new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Math.min(n, 0xffff)), ...u16(Math.min(n, 0xffff)), ...u32(Math.min(size, MAX32)), ...u32(Math.min(from, MAX32)), ...u16(0)]));
  }
}
