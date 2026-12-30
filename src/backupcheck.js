// Is a backup in the phone's folder whole? Asked of the file itself, for one this app does not know (made before
// backupmarks.js, by another phone, or before the app was installed again) or whose size in the folder's list is odd.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { endsZip } from './backupzip.js';
import { bytesFromB64 } from './bytes64.js';

const native = Capacitor.isNativePlatform() ? registerPlugin('Folder') : null;
const impl = () => globalThis.__ocmPhoneFolder || native; // as phonefolder.js
const TAIL = 98; // the end record (22 bytes), and before it a zip64's locator (20) and record (56)

const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
/** Do the last bytes of a file of this size say that nothing is missing before them? A zip's end tells where its list starts. */
export function endFits(tail, size) {
  if (!endsZip(tail)) return false;
  const e = tail.length - 22;
  if (e >= 20 && u32(tail, e - 20) === 0x07064b50) return u32(tail, e - 12) + u32(tail, e - 8) * 2 ** 32 === size - TAIL;
  // (backups from before the zip64 ones wrapped at 4 GB)
  return (u32(tail, e + 12) + u32(tail, e + 16)) % 2 ** 32 === (size - 22) % 2 ** 32;
}

/**
 * → true, false (all of it was read, and its end is missing) or null (it could not be read: nothing is known). Not
 * through copyToCache: that has room for one file, and could take away the one you just picked for a restore.
 */
export async function isWhole(folder, name) {
  let r = null;
  try {
    r = await impl().read({ uri: folder.uri, path: name, maxBytes: Number.MAX_SAFE_INTEGER });
    let size = 0;
    let tail = new Uint8Array(0);
    const take = (b) => {
      size += b.length;
      const both = new Uint8Array(Math.min(TAIL, tail.length) + Math.min(TAIL, b.length));
      both.set(tail);
      both.set(b.subarray(-TAIL), tail.length);
      tail = both.slice(-TAIL);
    };
    if (r.path) {
      // a big one is a file in the app's cache: a piece at a time, never whole in memory
      const res = await fetch(Capacitor.convertFileSrc('file://' + r.path), { cache: 'no-store' });
      if (!res.ok) return null;
      const reader = res.body.getReader();
      for (let p = await reader.read(); !p.done; p = await reader.read()) take(p.value);
      if (size !== r.size) return null;
    } else if (typeof r.base64 !== 'string') return null;
    else take(bytesFromB64(r.base64));
    return endFits(tail, size);
  } catch {
    return null;
  } finally {
    if (r?.path) await impl().releaseBytes?.({ path: r.path }).catch(() => {});
  }
}
