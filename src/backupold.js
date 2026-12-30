// The last backup, as the next one sees it (decision 740). Nothing in it is trusted: its list only says where something of
// the same name, size and checksum may be. Android takes those bytes from the old file, unpacks them while it copies, and compares
// their SHA-256 with the one counted from what is on the phone now (OldPieces.java). So a wrong, damaged or foreign file here costs time, never data.
import { openZip } from './zipread.js';
import { strFromU8 } from 'fflate';

/** Where each chat is inside backup.json, and the SHA-256 of every other file: an extra file in the zip. Restoring takes no notice of it, in older versions neither. */
export const PIECES = 'pieces.json';
const LIST_MOST = 64 << 20; // its list, and pieces.json: a made-up file in the folder is not to fill the phone's memory at each backup
const LEAST = 512; // what is smaller is written anew: that is as quick

/** Could this app have compressed `plain` bytes to that many? What unpacks to the same can be padded to any length, and would stay in every backup after it. */
const fits = (comp, plain) => comp >= LEAST && comp <= plain + (plain >> 8) + 100;

export async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let s = '';
  for (const b of d) s += (b < 16 ? '0' : '') + b.toString(16);
  return s;
}

/**
 * blob: the old zip, read at positions (its list, and pieces.json). → { odd: something in its own lists is wrong, file(name, size, sha, crc()) → { method, comp, plain, local, crc },
 * chat(id, size, sha) → { at, len } } – each null when it is not there like that; or null when nothing can be taken from it.
 * crc(): counts the checksum here, only asked for a file whose SHA-256 is not in the list (a backup of an earlier version).
 */
export async function openOld(blob) {
  if (!globalThis.crypto?.subtle) return null;
  try {
    const z = await openZip(blob, { most: LIST_MOST });
    const json = z.info('backup.json');
    const chats = new Map();
    const sums = new Map();
    let odd = false; // its pieces.json is damaged: perhaps more is
    try {
      const list = z.has(PIECES) && z.info(PIECES).plain <= LIST_MOST && z.info(PIECES).comp <= LIST_MOST ? JSON.parse(strFromU8(await z.get(PIECES))) : { chats: [], files: [] };
      for (const [name, sha] of list.files) sums.set(name, sha);
      for (const [id, at, len, size, sha] of list.chats) if (json.method === 8 && at >= 0 && fits(len, size) && at + len <= json.comp) chats.set(id, { at: json.local + 30 + 'backup.json'.length + at, len, size, sha });
    } catch {
      chats.clear(); // a damaged one: the chats are compressed anew
      sums.clear();
      odd = true;
    }
    return {
      odd,
      file: (name, size, sha, crc) => {
        const e = z.info(name);
        if (!e || e.plain !== size || !fits(e.comp, size) || !(e.method === 8 || (e.method === 0 && e.comp === e.plain))) return null;
        return (sums.has(name) ? sums.get(name) === sha : e.crc === crc()) ? e : null;
      },
      chat: (id, size, sha) => {
        const c = chats.get(id);
        return c && c.size === size && c.sha === sha ? { at: c.at, len: c.len } : null;
      },
    };
  } catch {
    return null;
  }
}
