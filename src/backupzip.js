// The backup zip itself (decision 410): backup.json a chat at a time, each chat's files, workspaces.json, the pictures.
// No app imports (only fflate and the sign-in check), so the same code runs on the screen's thread (backup.js: Backup
// now, Export everything) and in a worker (backup.worker.js: the automatic backup). Where the chats and files come from
// is the caller's: src = { chatIds(), chat(id), wsIds(), ws(id), artKeys(), art(id), picKeys?(), pic(id) → bytes, extras?() }.
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { isClaudeSignInCopy } from './claudesecrets.js';

export const STORED = /\.(png|jpe?g|gif|webp|avif|zip|gz|7z|mp3|m4a|mp4|webm|pdf|woff2?)$/i; // already compressed: don't spend time on them
const CHUNK = 1024 * 1024;
const SLICE = 256 * 1024;
/** zip dates must be 1980–2099: anything odd (0, seconds instead of ms, far future) becomes "now". */
export const zipDate = (t) => {
  const d = new Date(Number(t) || Date.now());
  const y = d.getFullYear();
  return y >= 1980 && y <= 2099 ? d : new Date();
};
export const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Writes the zip to sink(Uint8Array) about 1 MB at a time. head: { app, version, exportedAt, settings }. pause: awaited
 * between pieces (on the screen's thread, the backup waits there while you type). breathe: between pieces too (on the
 * screen's thread a turn of the event loop, so taps keep working; in the worker nothing). → { size, stats }
 */
export async function writeBackupZip(src, { head, everything = false, onProgress, pause = null, breathe = tick } = {}, sink) {
  let pending = [];
  let pendingSize = 0;
  let size = 0;
  let failure = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else {
      pending.push(chunk);
      pendingSize += chunk.length;
    }
  });
  const flush = async (force = false) => {
    if (failure) throw failure;
    if (!pendingSize || (!force && pendingSize < CHUNK)) return;
    const out = concat(pending);
    pending = [];
    pendingSize = 0;
    size += out.length;
    await sink(out);
  };
  const add = async (name, bytes, { mtime } = {}) => {
    const f = STORED.test(name) ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 6 });
    if (mtime) f.mtime = mtime;
    zip.add(f);
    // a big file goes in slices, with a breath between them (compressing 3 MB in one go freezes the app for a moment)
    for (let o = 0; o < bytes.length; o += SLICE) {
      f.push(bytes.subarray(o, Math.min(o + SLICE, bytes.length)), o + SLICE >= bytes.length);
      await flush();
      await breathe();
      await pause?.();
    }
    if (!bytes.length) {
      f.push(bytes, true);
      await flush();
    }
  };
  onProgress?.('Collecting chats…');
  await breathe();
  // backup.json is written a chat at a time (decision 405), and each chat is read from the database when its turn comes
  // (decision 410: every message of every chat was read at once first). The same text as
  // JSON.stringify({ ...head, conversations, everything? }).
  const ids = await src.chatIds();
  let chats = 0;
  {
    const f = new ZipDeflate('backup.json', { level: 6 });
    zip.add(f);
    let buf = JSON.stringify(head).slice(0, -1) + ',"conversations":[';
    const put = async (last = false) => {
      f.push(strToU8(buf), last);
      buf = '';
      await flush();
      await breathe();
      await pause?.();
    };
    for (const id of ids) {
      const c = await src.chat(id);
      if (!c) continue; // deleted in the meantime
      buf += (chats ? ',' : '') + JSON.stringify(c);
      chats++;
      if (buf.length >= SLICE) await put();
      else if (chats % 20 === 0) await breathe();
    }
    buf += ']' + (everything ? ',"everything":true' : '') + '}';
    await put(true);
  }
  let files = 0;
  let leftOut = 0;
  const wsIds = await src.wsIds();
  // what a zip entry cannot hold (or fflate does not read back): each file's mode, exec bit, exact date and writer
  const meta = {};
  for (const [n, id] of wsIds.entries()) {
    onProgress?.(`Saving files… ${n + 1} of ${wsIds.length} chats`);
    const w = await src.ws(id);
    for (const [path, f] of Object.entries(w?.files || {})) {
      // a copy of Claude Code's sign-in that reached a chat's files never goes into a backup, with keys or without
      if (isClaudeSignInCopy(path, f.data)) {
        leftOut++;
        continue;
      }
      await add(`workspaces/${id}/${path}`, f.data, { mtime: zipDate(f.mtime) });
      (meta[id] ||= {})[path] = { mtime: f.mtime || 0, ...(typeof f.mode === 'number' ? { mode: f.mode } : {}), ...(typeof f.exec === 'boolean' ? { exec: f.exec } : {}), ...(f.by ? { by: f.by } : {}) };
      files++;
    }
  }
  await add('workspaces.json', strToU8(JSON.stringify(meta)));
  try {
    onProgress?.('Saving pictures…');
    for (const id of await src.artKeys()) {
      const url = await src.art(id);
      if (url) await add(`art/${id}.txt`, strToU8(url));
    }
  } catch {
    /* no art */
  }
  // decision 486: the pictures made in chats, kept apart from them – a file each, read one at a time
  try {
    for (const id of (await src.picKeys?.()) || []) {
      const bytes = await src.pic(id);
      if (bytes?.length) await add(`pics/${id}`, bytes);
    }
  } catch {
    /* no pictures */
  }
  let extras = 0;
  if (everything && src.extras) {
    // each chat's git history and search index, and the app's own lists on this phone (usage, learned abilities)
    onProgress?.('Saving git histories and search indexes…');
    for await (const [name, bytes, counts] of src.extras()) {
      await add(name, bytes);
      if (counts) extras++;
    }
  }
  zip.end();
  await flush(true);
  return { size, stats: { chats, files, ...(everything ? { extras } : {}), ...(leftOut ? { signInCopiesLeftOut: leftOut } : {}) } };
}
