// Reading a zip one entry at a time, straight from the file (a Blob / File), without loading all of it (decision 220).
// An "Export everything" zip can be hundreds of MB: reading it whole and unpacking every entry at once ran a phone out
// of memory, and the restore said "not a valid backup file". Here only the central directory is read up front; an
// entry is read and inflated when it is asked for.
import { Inflate, inflateSync } from 'fflate';

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 0x100000000;
const read = async (blob, from, to) => {
  try {
    return new Uint8Array(await blob.slice(from, to).arrayBuffer());
  } catch (e) {
    throw Object.assign(new Error(`the backup file cannot be read any more (${e.message}). Pick it again`), { unread: true, why: e.message }); // not "damaged"
  }
};
const utf8 = new TextDecoder();
let CRC; // sixteen tables: 16 bytes a step instead of one, 2 to 3 times as fast (decision 740: every byte of a backup goes through it)
/** CRC-32 of bytes (what a zip stores for each file): a damaged entry is caught, not restored as garbage. from: the CRC so far. */
export function crc32(d, from = 0) {
  if (!CRC) {
    CRC = Array.from({ length: 16 }, () => new Int32Array(256));
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC[0][i] = c;
    }
    for (let n = 1; n < 16; n++) for (let i = 0; i < 256; i++) CRC[n][i] = CRC[0][CRC[n - 1][i] & 255] ^ (CRC[n - 1][i] >>> 8);
  }
  const [A, B, C, D, E, F, G, H, I, J, K, L, M, N, O, P] = CRC;
  let c = ~from;
  let i = 0;
  for (const end = d.length - 15; i < end; i += 16) {
    c ^= d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24);
    c = P[c & 255] ^ O[(c >>> 8) & 255] ^ N[(c >>> 16) & 255] ^ M[c >>> 24] ^ L[d[i + 4]] ^ K[d[i + 5]] ^ J[d[i + 6]] ^ I[d[i + 7]] ^ H[d[i + 8]] ^ G[d[i + 9]] ^ F[d[i + 10]] ^ E[d[i + 11]] ^ D[d[i + 12]] ^ C[d[i + 13]] ^ B[d[i + 14]] ^ A[d[i + 15]];
  }
  for (; i < d.length; i++) c = A[(c ^ d[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/** A gzip file (the Linux home archive) instead of a zip. */
export async function isGzip(blob) {
  const h = await read(blob, 0, 2);
  return h[0] === 0x1f && h[1] === 0x8b;
}

/**
 * → { odd: a number at its end is wrong, names: string[], has(name), size(name), info(name) → { method, comp, plain, local, crc } as its list says, get(name) → Promise<Uint8Array>,
 * stream(name) → its bytes in pieces (strict: also when the file's own header names another file or way, which a restore does not look at),
 * twice: how many names are in it more than once (the last one counts) };
 * throws when it is not a zip. most: so many bytes its list may have (one nobody asked to open, decision 740).
 */
export async function openZip(blob, { most = Infinity } = {}) {
  const size = blob.size;
  if (size < 22) throw new Error('the file is too small to be a zip');
  // the end-of-central-directory record is in the last 22 bytes + up to 64 KB of comment
  const tailFrom = Math.max(0, size - 65558);
  const tail = await read(blob, tailFrom, size);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      e = i;
      break;
    }
  }
  if (e < 0) throw new Error('no zip directory at its end (the file is not a zip, or it was cut short while saving)');
  let count = u16(tail, e + 10);
  let cdSize = u32(tail, e + 12);
  let cdOff = u32(tail, e + 16);
  let z64 = false;
  // zip64: the real numbers are in the zip64 record the locator points at
  if (e >= 20 && u32(tail, e - 20) === 0x07064b50) {
    const at = u64(tail, e - 20 + 8);
    const rec = await read(blob, at, at + 56);
    if (u32(rec, 0) === 0x06064b50) {
      z64 = true;
      count = u64(rec, 32);
      cdSize = u64(rec, 40);
      cdOff = u64(rec, 48);
    }
  }
  // fflate writes no zip64: past 4 GB its offsets wrap, and past 65535 files the count does. The directory ends where
  // the end record starts, so its real start is known from there; the entries are read until the directory ends
  const eAbs = tailFrom + e;
  let odd = (!z64 && (eAbs - cdSize - cdOff) % 0x100000000 !== 0) || e + 22 + u16(tail, e + 20) > tail.length; // it is read all the same; other programs refuse it
  if (cdSize > eAbs || cdSize > most) throw new Error('the zip directory is damaged');
  if (cdOff !== eAbs - cdSize && (cdOff + cdSize > size || (eAbs - cdSize - cdOff) % 0x100000000 === 0)) cdOff = eAbs - cdSize;
  if (cdOff + cdSize > size) throw new Error('the zip directory points past the end of the file (it was cut short)');
  const cd = await read(blob, cdOff, cdOff + cdSize);
  const entries = new Map();
  let p = 0;
  let seen = 0;
  let twice = 0;
  let lastLocal = -1;
  let wraps = 0;
  for (; p + 46 <= cd.length && (seen < count || count === (count & 0xffff)); seen++) {
    if (u32(cd, p) !== 0x02014b50) throw new Error('the zip directory is damaged');
    const method = u16(cd, p + 10);
    const crc = u32(cd, p + 16);
    let comp = u32(cd, p + 20);
    let plain = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    let local = u32(cd, p + 42);
    const name = utf8.decode(cd.subarray(p + 46, p + 46 + nameLen));
    // zip64 sizes and offset, in the order the 0xffffffff fields appear
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = u16(cd, x);
      const len = u16(cd, x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (plain === 0xffffffff) (plain = u64(cd, q)), (q += 8);
        if (comp === 0xffffffff) (comp = u64(cd, q)), (q += 8);
        if (local === 0xffffffff) local = u64(cd, q);
      }
      x += 4 + len;
    }
    // files are written one after another: a local offset smaller than the one before wrapped past 4 GB
    if (local < 0x100000000) {
      if (local + wraps * 0x100000000 < lastLocal) wraps++;
      local += wraps * 0x100000000;
    }
    lastLocal = local;
    if (entries.has(name)) twice++;
    if (!name.endsWith('/')) entries.set(name, { method, comp, plain, local, crc, sealed: (u16(cd, p + 8) & 1) === 1 });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (p !== cd.length || ((seen - count) & 0xffff) !== 0) odd = true; // (as ZipCheck.java)
  const get = async (name) => {
    const en = entries.get(name);
    if (!en) throw new Error(`${name} is not in the zip`);
    const h = await read(blob, en.local, en.local + 30);
    if (u32(h, 0) !== 0x04034b50) throw new Error(`the zip entry ${name} is damaged`);
    const start = en.local + 30 + u16(h, 26) + u16(h, 28);
    const raw = await read(blob, start, start + en.comp);
    let out;
    if (en.method === 0) out = raw;
    else if (en.method === 8) {
      try {
        out = inflateSync(raw, { out: new Uint8Array(en.plain) });
      } catch (e) {
        throw new Error(`${name} is damaged in the file (${e.message}, at byte ${start})`);
      }
    } else throw new Error(`${name} uses a compression this app cannot read (method ${en.method})`);
    if (en.crc && crc32(out) !== en.crc) throw new Error(`${name} is damaged in the file (its checksum does not match, at byte ${start})`);
    return out;
  };
  /** One file a piece at a time (about 1 MB of the zip each), for one too big to hold at once (decision 614). */
  async function* stream(name, { strict = false } = {}) {
    const en = entries.get(name);
    if (!en) throw new Error(`${name} is not in the zip`);
    if (en.method !== 0 && en.method !== 8) throw new Error(`${name} uses a compression this app cannot read (method ${en.method})`);
    const h = await read(blob, en.local, en.local + 30 + (strict ? 3 * name.length : 0));
    if (u32(h, 0) !== 0x04034b50 || (strict && (u16(h, 8) !== en.method || utf8.decode(h.subarray(30, 30 + u16(h, 26))) !== name))) throw new Error(`the zip entry ${name} is damaged`);
    const start = en.local + 30 + u16(h, 26) + u16(h, 28);
    let ready = [];
    const inf = en.method === 8 ? new Inflate((chunk) => ready.push(chunk)) : null;
    let crc = 0;
    for (let o = 0; o < en.comp; o += 1 << 20) {
      const end = Math.min(o + (1 << 20), en.comp);
      const raw = await read(blob, start + o, start + end);
      try {
        if (inf) inf.push(raw, end === en.comp);
        else ready.push(raw);
      } catch (e) {
        throw new Error(`${name} is damaged in the file (${e.message})`);
      }
      const now = ready;
      ready = [];
      for (const c of now) {
        if (!c.length) continue;
        crc = crc32(c, crc);
        yield c;
      }
    }
    if (en.crc && crc !== en.crc) throw new Error(`${name} is damaged in the file (its checksum does not match)`);
  }
  return { odd, twice, names: [...entries.keys()], has: (n) => entries.has(n), size: (n) => entries.get(n)?.plain ?? 0, info: (n) => entries.get(n), get, stream };
}
