// A folder on the phone, chosen with Android's folder picker. The app can only touch inside that one folder.
import { bridgeBytes } from './bridgebytes.js';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { b64FromBytes as bytesToB64, bytesFromB64 as b64ToBytes } from './bytes64.js';

const native = Capacitor.isNativePlatform() ? registerPlugin('Folder') : null;
/** Tests can install globalThis.__ocmPhoneFolder with the same methods. */
const impl = () => globalThis.__ocmPhoneFolder || native;
export const canUsePhoneFolder = () => !!impl();
/** The native side that sends a file of the folder to a computer (pcsend.js). */
export const sendImpl = impl;

export async function pickFolder() {
  const r = await impl().pick();
  return r?.uri ? { uri: r.uri, name: r.name || 'folder' } : null;
}
export async function listFolder(f, path = '', recursive = false, max = 1000) {
  const r = await impl().list({ uri: f.uri, path, recursive, max });
  const list = r.entries || [];
  if (r.incomplete) list.incomplete = true; // a folder in it did not answer: what is missing is not deleted
  return list;
}
export async function readPhoneFile(f, path, maxBytes) {
  const r = await impl().read({ uri: f.uri, path, ...(maxBytes ? { maxBytes } : {}) });
  return r.path ? bridgeBytes(r) : b64ToBytes(r.base64); // a big file comes as a cache file, not base64
}
/**
 * A file from the Linux shell's disk saved on the phone without passing through the app's memory (a 500 MB
 * recording): into the linked folder f at path, or into Download/Chronicle when f is null. guest = its real path in
 * Linux. onProgress(done, total). → { name, folder, bytes }
 */
export async function exportLinuxFile(guest, { folder = null, path = '', name = '', base = '' } = {}, onProgress = null) {
  const h = onProgress ? await impl().addListener?.('exportProgress', (e) => onProgress(e.done, e.total)) : null;
  try {
    // base 'shell': guest is under the app's shell storage (a chat's /workspace or /phone copy: work/…, phone/…)
    return await impl().exportLinuxFile({ guest, ...(base ? { base } : {}), ...(folder ? { uri: folder.uri, path } : {}), ...(name ? { name } : {}) });
  } finally {
    h?.remove?.();
  }
}
export const canExportLinux = () => typeof impl()?.exportLinuxFile === 'function';
/**
 * A file the user picks (a backup), copied into the app's own storage first and then read in exact pieces through the
 * native side (decision 220) – reading a big picked file in slices through the WebView could land on the wrong bytes.
 * → a Blob-like { size, name, slice(a, b).arrayBuffer(), drop() }, or null when cancelled / not available here.
 */
export const canPickToCache = () => typeof impl()?.pickToCache === 'function';
// fresh: nothing is in the app yet, so what is in the file needs its room a second time (decision 751). Too little room for it: an error with code NOROOM, before anything is copied
export async function pickFileToCache(onProgress = null, { fresh = false } = {}) {
  const h = onProgress ? await impl().addListener?.('pickProgress', (e) => onProgress(e.done, e.total)) : null;
  let r;
  try {
    r = await impl().pickToCache({ fresh });
  } finally {
    h?.remove?.();
  }
  return r?.path ? cachedBlob(r) : null;
}
/**
 * A file in the linked folder f (the backups' folder) copied into the app's cache and read in pieces (decision 277) – a
 * backup of any size, never whole in memory. → the same Blob-like as pickFileToCache, or null where not available.
 */
export const canCopyToCache = () => typeof impl()?.copyToCache === 'function';
export async function phoneFileToCache(f, path, onProgress = null, { fresh = false } = {}) {
  const h = onProgress ? await impl().addListener?.('pickProgress', (e) => onProgress(e.done, e.total)) : null;
  let r;
  try {
    r = await impl().copyToCache({ uri: f.uri, path, fresh });
  } finally {
    h?.remove?.();
  }
  return r?.path ? cachedBlob(r) : null;
}
function cachedBlob(r) {
  const readRange = async (a, b) => {
    const out = new Uint8Array(Math.max(0, b - a));
    for (let o = 0; o < out.length; ) {
      const n = Math.min(8 << 20, out.length - o);
      const { data } = await impl().readCached({ path: r.path, offset: a + o, length: n });
      const s = atob(data || '');
      if (!s.length) throw new Error(`the file ended early (at byte ${a + o} of ${r.size})`);
      for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
      o += s.length;
    }
    return out;
  };
  const blobLike = (from, to) => ({ size: to - from, slice: (a = 0, b = to - from) => blobLike(from + a, from + Math.min(b, to - from)), arrayBuffer: async () => (await readRange(from, to)).buffer });
  return { ...blobLike(0, r.size), name: r.name, drop: () => impl().dropCached?.().catch(() => {}) };
}
/** A file the user picks on the phone, streamed into Linux at guest (only under /var/tmp/chronicle-move/). → { bytes, name } or {} */
export async function pickIntoLinux(guest, onProgress = null) {
  const h = onProgress ? await impl().addListener?.('importProgress', (e) => onProgress(e.done, e.total)) : null;
  try {
    return await impl().pickIntoLinux({ guest });
  } finally {
    h?.remove?.();
  }
}
/** Can "Attach a file or image" take any size (decision 262): the phone's picker, big files copied into the chat's folder? */
export const canPickForChat = () => typeof impl()?.pickForChat === 'function';
/**
 * The phone's file picker, several at once: files up to `inline` bytes come back with their bytes (attached as usual),
 * bigger ones are copied by Android into `dir` (the chat's folder in Linux). → [{ name, size, mime, data?: Uint8Array, copied? }]
 */
export async function pickForChat(dir, { inline = 10 * 1024 * 1024, photos = false, onProgress = null } = {}) {
  const h = onProgress ? await impl().addListener?.('importProgress', (e) => onProgress(e.done, e.total, e.name)) : null;
  try {
    const r = await impl().pickForChat({ dir, inline, photos });
    const out = [];
    // several big photos come as cache files (decision 767), read one after another
    for (const { path, ...f } of r?.files || []) out.push(f.data != null ? { ...f, data: b64ToBytes(f.data) } : path ? { ...f, data: await bridgeBytes({ path }) } : f);
    return out;
  } finally {
    h?.remove?.();
  }
}
export async function pickIntoChat(dir, { type = '*/*', onProgress = null } = {}) {
  const h = onProgress ? await impl().addListener?.('importProgress', (e) => onProgress(e.done, e.total)) : null;
  try {
    return await impl().pickIntoChat({ dir, type });
  } finally {
    h?.remove?.();
  }
}
export const writePhoneFile = (f, path, bytes) => impl().write({ uri: f.uri, path, base64: bytesToB64(bytes) });
/** A big file written in pieces (about 1 MB each): write(bytes) as often as you like; a failure removes the half-written file.
 *  size: of the whole file, where it is known: if the app is closed between two pieces, the old file comes back at its next start. */
export function openPhoneWriter(f, path, size = 0) {
  let first = true;
  return {
    /** b64: the same bytes, where a worker has turned them already. */
    async write(bytes, b64) {
      await impl().write({ uri: f.uri, path, base64: b64 || bytesToB64(bytes), append: !first, ...(first && size ? { size } : {}) });
      first = false;
    },
    /** parts: { b64 } and { at, len, method, plain, sha, … } of the file `from` in the same folder, in order: those Android copies itself (decision 740). An error with code OLD: that file is not what it was said to be. */
    async copy(from, parts) {
      await impl().writeParts({ uri: f.uri, path, from, parts, append: !first });
      first = false;
    },
    async abort() {
      if (!first) await impl().remove({ uri: f.uri, path, unfinished: true }).catch(() => {});
    },
  };
}
/** Can Android take parts of one file of the folder into another (decision 740)? */
export const canCopyParts = () => typeof impl()?.writeParts === 'function' && typeof impl()?.readAt === 'function';
/**
 * len bytes at a place in a file of the folder → as base64. Fails with code FAR where the folder's app gives a file only from its start on
 * – and, with near, in every folder that is not in the phone's own storage: a cloud's app may fetch all of it first.
 */
export const readPhoneAt = async (f, path, at, len, near = false) => (await impl().readAt({ ...where(f, path), offset: at, length: len, ...(near ? { near } : {}) })).data;
const where = (f, path) => (f.file ? { file: f.file } : { uri: f.uri, path });
/** A backup you pick to be checked, read where it is (decision 741). → { file, name, size }: in the place of the folder in readPhoneAt and checkPhoneZip; null when cancelled */
export const canPickToCheck = () => typeof impl()?.pickToCheck === 'function';
export async function pickToCheck() {
  const r = await impl().pickToCheck();
  return r?.file ? r : null;
}
/**
 * Android reads a zip of the folder to its end: every file in it is unpacked and its checksum compared (decision 740). Only read.
 * → { whole, entries, size, bad: [{ name, why }], badCount, why }; throws when it could not be read (code FAR: as in readPhoneAt). onProgress(done, total); signal stops it (throws).
 */
export const canCheckZip = () => typeof impl()?.checkZip === 'function';
export async function checkPhoneZip(f, path, { onProgress = null, signal = null, near = false } = {}) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const h = onProgress ? await impl().addListener?.('checkProgress', (e) => e.id === id && onProgress(e.done, e.total)) : null;
  let again = 0; // Android knows the check only once the file is open, which can take a while: it is told until it ended
  const stop = () => {
    const say = () => impl().checkStop?.({ id })?.catch?.(() => {});
    say();
    again = setInterval(say, 500);
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (signal?.aborted) throw new Error('Stopped');
    return await impl().checkZip({ ...where(f, path), id, ...(near ? { near } : {}) });
  } finally {
    signal?.removeEventListener('abort', stop);
    clearInterval(again);
    h?.remove?.();
  }
}
/**
 * The folder's real path on disk, when Android lets the app see it (a plain directory it can read).
 * Then the built-in Linux can bind it and there is one copy, not two. null means: mirror instead.
 */
export async function folderLocalPath(f, path = '') {
  try {
    const r = await impl().localPath?.({ uri: f.uri, path });
    return r?.path || null;
  } catch {
    return null;
  }
}
/**
 * One file of the linked folder streamed by Android into the shell's copy of it (dest: phone/<chat>/<path> under the
 * app's shell storage), never through the app's memory – for files too big to mirror (a video for ffmpeg).
 * onProgress(done, total). → { bytes }
 */
export async function copyIntoShell(f, path, dest, onProgress = null) {
  const h = onProgress ? await impl().addListener?.('copyProgress', (e) => onProgress(e.done, e.total)) : null;
  try {
    return await impl().copyIntoShell({ uri: f.uri, path, dest });
  } finally {
    h?.remove?.();
  }
}
export const canCopyIntoShell = () => typeof impl()?.copyIntoShell === 'function';
export const removePhoneFile = (f, path) => impl().remove({ uri: f.uri, path });
// One message to Android carries at most this much of a file. As one text a whole file has to fit into the memory Android
// gives the app: a sound of 50 MB did not. A bigger one goes into the app's cache in pieces, and Android copies it from there.
// "Save as…" always takes that way: while Android asks where to, what the message carries counts as the app's saved state,
// and more than about 1 MB of that ends the app (a file of 200 KB is that much, as text and kept twice).
export const ONE_MESSAGE = 8 << 20;
const PIECE = 4 << 20;
async function saveCached(how, name, mime, bytes) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const at = { path: `share/save/${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, directory: Directory.Cache };
  try {
    let i = 0;
    do {
      const data = bytesToB64(bytes.subarray(i, i + PIECE));
      if (i) await Filesystem.appendFile({ ...at, data });
      else await Filesystem.writeFile({ ...at, data, recursive: true });
      i += PIECE;
    } while (i < bytes.length); // (an empty file is one too)
    return await impl().saveCached({ how, name, mime, path: at.path, size: bytes.length }); // it deletes the one in the cache
  } catch (e) {
    await Filesystem.deleteFile(at).catch(() => {}); // the phone is full
    throw e;
  }
}
/** A file into the phone's Downloads/Chronicle folder. → { name, folder } */
export const saveToDownloads = (name, mime, bytes) => (bytes.length > ONE_MESSAGE ? saveCached('download', name, mime, bytes) : impl().saveToDownloads({ name, mime, data: bytesToB64(bytes) }));
/** Android's "save to" screen (any folder, Drive…). → { saved, name } */
export const saveAsOnPhone = (name, mime, bytes) => saveCached('as', name, mime, bytes);
export const phoneExists = (f, path) => impl().exists({ uri: f.uri, path });
/** Tests can stub this too: globalThis.__ocmPhoneFolder.localPath({ uri, path }) -> { path }. */
