// What Android does for a lighter backup (decisions 740, 741), played with node over { get(name) → bytes, add(name, bytes, append) }:
// writeParts, readAt and checkZip of FolderPlugin.java with the same strictness (OldPieces.java and ZipCheck.java have their own tests).
import { createHash } from 'node:crypto';
import { constants, crc32, inflateRawSync } from 'node:zlib';

const old = (why) => Object.assign(new Error(why), { code: 'OLD' });
const SYNC = Buffer.from([0, 0, 0xff, 0xff]);
function part(from, p) {
  if (!from) throw old('the last backup is not there any more');
  let at = p.at;
  if (p.entry) {
    if (at + 30 > from.length || from.readUInt32LE(at) !== 0x04034b50 || from.readUInt16LE(at + 8) !== p.method) throw old('no file begins there in the last backup');
    at += 30 + from.readUInt16LE(at + 26) + from.readUInt16LE(at + 28);
  }
  const bytes = from.subarray(at, at + p.len);
  if (at < 0 || bytes.length !== p.len) throw old('the last backup is shorter than its list says');
  let plain = bytes;
  if (p.method === 8) {
    try {
      plain = inflateRawSync(bytes, p.entry ? {} : { finishFlush: constants.Z_SYNC_FLUSH });
    } catch (e) {
      throw old(`a file in the last backup is damaged: ${e.message}`);
    }
    if (!p.entry && !bytes.subarray(-4).equals(SYNC)) throw old('a piece in the last backup is not whole');
  }
  if (plain.length !== p.plain || (p.crc !== undefined && crc32(plain) !== p.crc) || createHash('sha256').update(plain).digest('hex') !== p.sha) throw old('a file in the last backup is not what is on the phone');
  return bytes;
}

/** Every file of a zip, unpacked and compared with its checksum; the reading of the list is node's own (no zip64 here). */
export function checkZip(b) {
  const bad = [];
  const no = (why) => ({ whole: false, entries: 0, size: b.length, bad, badCount: bad.length, why });
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) return no('no list of files at its end: it is not a zip, or it was cut short');
  const count = b.readUInt16LE(e + 10);
  let p = b.readUInt32LE(e + 16);
  if (p + b.readUInt32LE(e + 12) !== e) return no('its list of files is damaged');
  for (let n = 0; n < count; n++) {
    if (b.readUInt32LE(p) !== 0x02014b50) return no('its list of files is damaged');
    const [method, crc, comp, plain, len, x, c, at] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 16), b.readUInt32LE(p + 20), b.readUInt32LE(p + 24), b.readUInt16LE(p + 28), b.readUInt16LE(p + 30), b.readUInt16LE(p + 32), b.readUInt32LE(p + 42)];
    const name = b.toString('utf8', p + 46, p + 46 + len);
    p += 46 + len + x + c;
    try {
      const raw = b.subarray(at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28)).subarray(0, comp);
      const got = method ? inflateRawSync(raw) : raw;
      if (b.readUInt32LE(at) !== 0x04034b50 || got.length !== plain || crc32(got) !== crc) throw new Error('its checksum does not match');
    } catch (err) {
      bad.push({ name, why: err.message });
    }
  }
  return { whole: !bad.length, entries: count, size: b.length, bad, badCount: bad.length };
}

export function native({ get, add, log = {} }) {
  Object.assign(log, { parts: 0, copied: 0, checks: [] });
  const buf = (n) => {
    const b = get(n);
    return b && Buffer.from(b.buffer, b.byteOffset, b.length);
  };
  return {
    writeParts: async ({ path, from, parts, append }) => {
      const out = parts.map((p) => (p.b64 !== undefined ? Buffer.from(p.b64, 'base64') : (log.parts++, (log.copied += p.len), part(buf(from), p))));
      await add(path, Buffer.concat(out), append);
      return {};
    },
    readAt: async ({ path, offset, length }) => {
      const b = buf(path);
      if (!b) throw new Error('no such file');
      return { data: b.subarray(offset, offset + length).toString('base64'), size: b.length };
    },
    checkZip: async ({ path }) => {
      log.checks.push(path);
      const b = buf(path);
      if (!b) throw new Error('no such file');
      return checkZip(b);
    },
    checkStop: async () => {},
  };
}
