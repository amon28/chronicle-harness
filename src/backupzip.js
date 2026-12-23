// The backup zip itself (decision 410): backup.json a chat at a time, each chat's files, workspaces.json, the pictures.
// No app imports (only fflate, the zip writer and the sign-in check), so the same code runs on the screen's thread (backup.js: Backup
// now, Export everything) and in a worker (backup.worker.js: the automatic backup). Where the chats and files come from
// is the caller's: src = { chatIds(), chat(id), wsIds(), ws(id), artKeys(), art(id), picKeys?(), pic(id) → bytes, extras?(), history?() }.
import { strToU8 } from 'fflate';
import { isClaudeSignInCopy } from './claudesecrets.js';
import { picIdOk } from './dbnames.js';
import { ZipWriter } from './zipwrite.js';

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
/**
 * The backups to delete after a new one: all but the newest `keep`. whole: the newest one with every picture in it – it
 * stays while the later ones have pictures missing that could not be read (decision 604).
 */
export const oldBackups = (names, keep, whole = '') => [...names].sort().slice(0, Math.max(0, names.length - Math.max(1, keep))).filter((n) => n !== whole);
/** " 2 pictures could not be read and are not in it." – or nothing. */
export const unreadNote = (stats) => (stats?.picturesUnread ? ` ⚠ ${stats.picturesUnread} picture${stats.picturesUnread === 1 ? '' : 's'} could not be read and ${stats.picturesUnread === 1 ? 'is' : 'are'} not in it.` : '');
const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Writes the zip to sink(Uint8Array) about 1 MB at a time. head: { app, version, exportedAt, settings }. pause: awaited
 * between pieces (on the screen's thread, the backup waits there while you type). breathe: between pieces too (on the
 * screen's thread a turn of the event loop, so taps keep working; in the worker nothing). temp: ids of temporary chats,
 * whose files stay out. A write that fails rejects: the zip is not whole. → { size, stats }
 */
export async function writeBackupZip(src, { head, everything = false, onProgress, pause = null, breathe = tick, temp = [] } = {}, sink) {
  let pending = [];
  let pendingSize = 0;
  let size = 0;
  // of any size: past 4 GB it is a zip64, which other programs open too (decision 614)
  const zip = new ZipWriter((chunk) => {
    pending.push(chunk);
    pendingSize += chunk.length;
  });
  const flush = async (force = false) => {
    if (!pendingSize || (!force && pendingSize < CHUNK)) return;
    const out = concat(pending);
    pending = [];
    pendingSize = 0;
    size += out.length;
    await sink(out);
  };
  const add = async (name, bytes, { mtime } = {}) => {
    const f = zip.file(name, { store: STORED.test(name), mtime });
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
  const worksIn = new Set(); // the workspaces these chats work in
  {
    const f = zip.file('backup.json');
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
      if (c.workspace) worksIn.add(c.workspace);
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
  // a temporary chat leaves nothing behind (decision 588), so its files are not in a backup made while it is open – except
  // where an ordinary chat works in them (decision 604)
  const wsIds = (await src.wsIds()).filter((id) => !temp.includes(id) || worksIn.has(id));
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
  // one picture that cannot be read is left out and counted, the rest still go in. Only the reading is caught: a write that
  // failed in here was swallowed too, and a zip that cannot be opened counted as a good backup (decision 604)
  let unread = 0;
  const readOr = async (read) => {
    try {
      return await read();
    } catch {
      unread++;
      return null;
    }
  };
  onProgress?.('Saving pictures…');
  for (const id of await src.artKeys()) {
    const url = await readOr(() => src.art(id));
    if (url) await add(`art/${id}.txt`, strToU8(url));
  }
  // decision 486: the pictures made in chats, kept apart from them – a file each, read one at a time. Not the Image
  // Studio's history, which has an export of its own (decision 320)
  for (const id of ((await src.picKeys?.()) || []).filter(picIdOk)) {
    const bytes = await readOr(() => src.pic(id));
    if (bytes?.length) await add(`pics/${id}`, bytes);
  }
  // the Image Studio's history, only when you ticked it (decision 614): under names of its own (pictures/, history.json –
  // as in the history's own export), never among the chats' pictures, which are cleaned up by other rules (decision 604)
  let history = 0;
  if (src.history) {
    for await (const [name, bytes, label] of src.history()) {
      if (label) onProgress?.(label);
      if (!bytes) unread++;
      else {
        await add(name, bytes);
        if (name.startsWith('pictures/')) history++;
      }
    }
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
  return { size, stats: { chats, files, ...(everything ? { extras } : {}), ...(src.history ? { history } : {}), ...(leftOut ? { signInCopiesLeftOut: leftOut } : {}), ...(unread ? { picturesUnread: unread } : {}) } };
}
