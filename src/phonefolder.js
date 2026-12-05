// A folder on the phone, chosen with Android's folder picker. The app can only touch inside that one folder.
import { bridgeBytes } from './bridgebytes.js';
import { Capacitor, registerPlugin } from '@capacitor/core';

const native = Capacitor.isNativePlatform() ? registerPlugin('Folder') : null;
/** Tests can install globalThis.__ocmPhoneFolder with the same methods. */
const impl = () => globalThis.__ocmPhoneFolder || native;
export const canUsePhoneFolder = () => !!impl();

const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function pickFolder() {
  const r = await impl().pick();
  return r?.uri ? { uri: r.uri, name: r.name || 'folder' } : null;
}
export async function listFolder(f, path = '', recursive = false, max = 1000) {
  return (await impl().list({ uri: f.uri, path, recursive, max })).entries || [];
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
export async function pickFileToCache(onProgress = null) {
  const h = onProgress ? await impl().addListener?.('pickProgress', (e) => onProgress(e.done, e.total)) : null;
  let r;
  try {
    r = await impl().pickToCache();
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
export async function phoneFileToCache(f, path, onProgress = null) {
  const h = onProgress ? await impl().addListener?.('pickProgress', (e) => onProgress(e.done, e.total)) : null;
  let r;
  try {
    r = await impl().copyToCache({ uri: f.uri, path });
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
/** A file of any size picked on the phone, streamed into a chat's folder (dir "work/<chat>/uploads", decision 249). → { name, size } or {} */
export const canPickIntoChat = () => typeof impl()?.pickIntoChat === 'function';
/** Can "Attach a file or image" take any size (decision 262): the phone's picker, big files copied into the chat's folder? */
export const canPickForChat = () => typeof impl()?.pickForChat === 'function';
/**
 * The phone's file picker, several at once: files up to `inline` bytes come back with their bytes (attached as usual),
 * bigger ones are copied by Android into `dir` (the chat's folder in Linux). → [{ name, size, mime, data?: Uint8Array, copied? }]
 */
export async function pickForChat(dir, { inline = 10 * 1024 * 1024, onProgress = null } = {}) {
  const h = onProgress ? await impl().addListener?.('importProgress', (e) => onProgress(e.done, e.total, e.name)) : null;
  try {
    const r = await impl().pickForChat({ dir, inline });
    return (r?.files || []).map((f) => (f.data != null ? { ...f, data: b64ToBytes(f.data) } : f));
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
/** A big file written in pieces (about 1 MB each): write(bytes) as often as you like; a failure removes the half-written file. */
export function openPhoneWriter(f, path) {
  let first = true;
  return {
    async write(bytes) {
      await impl().write({ uri: f.uri, path, base64: bytesToB64(bytes), append: !first });
      first = false;
    },
    async abort() {
      if (!first) await impl().remove({ uri: f.uri, path }).catch(() => {});
    },
  };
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
/** A file into the phone's Downloads/Chronicle folder. → { name, folder } */
export const saveToDownloads = (name, mime, bytes) => impl().saveToDownloads({ name, mime, data: bytesToB64(bytes) });
/** Android's "save to" screen (any folder, Drive…). → { saved, name } */
export const saveAsOnPhone = (name, mime, bytes) => impl().saveAs({ name, mime, data: bytesToB64(bytes) });
export const phoneExists = (f, path) => impl().exists({ uri: f.uri, path });
/** Tests can stub this too: globalThis.__ocmPhoneFolder.localPath({ uri, path }) -> { path }. */
