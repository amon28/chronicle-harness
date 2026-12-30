// The backup zip itself (decision 410): backup.json a chat at a time, each chat's files, workspaces.json, the pictures.
// No app imports (only fflate, the zip writer and the sign-in check), so the same code runs on the screen's thread (backup.js: Backup
// now, Export everything) and in a worker (backup.worker.js: the automatic backup). Where the chats and files come from
// is the caller's: src = { chatIds(), chat(id), wsIds(), ws(id), artKeys(), art(id), picKeys?(), pic(id) → bytes, extras?(), history?() }.
import { strToU8 } from 'fflate';
import { isClaudeSignInCopy } from './claudesecrets.js';
import { picIdOk } from './dbnames.js';
import { ZipWriter } from './zipwrite.js';
import { crc32 } from './zipread.js';
import { PIECES, sha256Hex } from './backupold.js';

export const STORED = /\.(png|jpe?g|gif|webp|avif|zip|gz|7z|mp3|m4a|mp4|webm|pdf|woff2?)$/i; // already compressed: don't spend time on them
const CHUNK = 1024 * 1024;
const SLICE = 256 * 1024;
const COPIED = 32 * 1024 * 1024; // so much is taken from the last backup in one go, between two looks at Stop
const COPIES = 400;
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
 * The backups to delete after a new one: those older than the newest `keep` of known (the ones known to be whole; a file
 * cut off in the middle took a good one's place) – none while fewer are known. whole: the newest one with every picture
 * in it – it stays while the later ones have pictures missing that could not be read (decision 604).
 */
export function oldBackups(names, keep, whole = '', known = names) {
  const oldest = [...known].sort().at(-Math.max(1, keep));
  return oldest ? names.filter((n) => n < oldest && n !== whole).sort() : [];
}
/** Does the zip end with this piece? (Its last 22 bytes are the end record, with no comment.) */
export const endsZip = (b) => b.length >= 22 && [0x50, 0x4b, 5, 6].every((x, i) => b[b.length - 22 + i] === x) && !b[b.length - 1] && !b[b.length - 2];
/** " 2 pictures could not be read and are not in it." – or nothing. */
export const unreadNote = (stats) => (stats?.picturesUnread ? ` ⚠ ${stats.picturesUnread} picture${stats.picturesUnread === 1 ? '' : 's'} could not be read and ${stats.picturesUnread === 1 ? 'is' : 'are'} not in it.` : '');
/** An extra file in a backup with pictures missing: { pictures: names, count }. */
export const LEFT_OUT = 'left-out.json';
const COMMA = strToU8(',');
const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Writes the zip to sink(Uint8Array) about 1 MB at a time. head: { app, version, exportedAt, settings }. pause: awaited
 * between pieces (on the screen's thread, the backup waits there while you type). breathe: between pieces too (on the
 * screen's thread a turn of the event loop, so taps keep working; in the worker nothing). temp: ids of temporary chats,
 * whose files stay out. A write that fails rejects: the zip is not whole. → { size, stats, taken: bytes from the last backup }
 * pieces (decision 740): chats are compressed each by itself, and a list of where each one is and of the SHA-256 of all else goes in too, for the next backup.
 * old: the last backup (backupold.js). What is in it unchanged is not compressed again: sink gets an array then, of
 * Uint8Arrays and { at, len, … } in order – Android takes those from the old file and proves by its SHA-256 that each one is what is here now.
 */
export async function writeBackupZip(src, { head, everything = false, onProgress, pause = null, breathe = tick, temp = [], pieces = false, old = null } = {}, sink) {
  let pending = [];
  let pendingSize = 0;
  let copies = 0;
  let copied = 0;
  let size = 0;
  let taken = 0;
  // of any size: past 4 GB it is a zip64, which other programs open too (decision 614)
  const zip = new ZipWriter((chunk) => {
    pending.push(chunk);
    if (chunk instanceof Uint8Array) pendingSize += chunk.length;
    else (copies++, (copied += chunk.len));
  });
  const flush = async (force = false) => {
    if (!pending.length || (!force && pendingSize < CHUNK && copied < COPIED && copies < COPIES)) return;
    let out = [];
    let bytes = [];
    for (const p of [...pending, null]) {
      if (p instanceof Uint8Array) bytes.push(p);
      else {
        if (bytes.length) out.push(concat(bytes));
        bytes = [];
        if (p) out.push(p);
      }
    }
    if (!copies) out = out[0];
    size += pendingSize + copied;
    taken += copied;
    pending = [];
    pendingSize = copies = copied = 0;
    if (out) await sink(out);
  };
  const sums = []; // [name, SHA-256] of every file but backup.json
  const add = async (name, bytes, { mtime } = {}) => {
    const sha = pieces && name !== PIECES ? await sha256Hex(bytes) : '';
    if (sha) sums.push([name, sha]);
    let crc;
    const was = sha && old?.file(name, bytes.length, sha, () => (crc = crc32(bytes)));
    if (was) {
      zip.copy(name, { ...was, mtime }, { at: was.local, entry: true, method: was.method, len: was.comp, plain: was.plain, crc: was.crc, sha });
      await flush();
      return void (await pause?.());
    }
    const f = zip.file(name, { store: STORED.test(name), mtime, crc });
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
  const where = []; // [chat id, where its piece begins in the compressed backup.json, how long it is, how long its text is, its SHA-256]
  if (pieces) {
    // the same text, each chat compressed by itself (decision 740): the next backup takes the unchanged ones from here
    const f = zip.file('backup.json', { pieces: true });
    f.push(strToU8(JSON.stringify(head).slice(0, -1) + ',"conversations":['));
    for (const id of ids) {
      const c = await src.chat(id);
      if (!c) continue; // deleted in the meantime
      if (c.workspace) worksIn.add(c.workspace);
      if (chats++) f.plain(COMMA);
      const text = strToU8(JSON.stringify(c));
      const sha = await sha256Hex(text);
      const at = f.at();
      const was = old?.chat(id, text.length, sha);
      if (was) f.copy(text, was.len, { ...was, method: 8, plain: text.length, sha });
      else f.push(text);
      where.push([id, at, f.at() - at, text.length, sha]);
      await flush();
      await pause?.();
    }
    f.push(strToU8(']' + (everything ? ',"everything":true' : '') + '}'), true);
    await flush();
  } else {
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
  const unreadNames = [];
  const readOr = async (name, read) => {
    try {
      return await read();
    } catch {
      unread++;
      unreadNames.push(name);
      return null;
    }
  };
  onProgress?.('Saving pictures…');
  for (const id of await src.artKeys()) {
    const url = await readOr(`art/${id}.txt`, () => src.art(id));
    if (url) await add(`art/${id}.txt`, strToU8(url));
  }
  // decision 486: the pictures made in chats, kept apart from them – a file each, read one at a time. Not the Image
  // Studio's history, which has an export of its own (decision 320)
  for (const id of ((await src.picKeys?.()) || []).filter(picIdOk)) {
    const bytes = await readOr(`pics/${id}`, () => src.pic(id));
    if (bytes?.length) await add(`pics/${id}`, bytes);
  }
  // the Image Studio's history, only when you ticked it (decision 614): under names of its own (pictures/, history.json –
  // as in the history's own export), never among the chats' pictures, which are cleaned up by other rules (decision 604)
  let history = 0;
  if (src.history) {
    for await (const [name, bytes, label] of src.history()) {
      if (label) onProgress?.(label);
      if (!bytes) unread++, unreadNames.push(name);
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
  // which pictures are missing in it, for “Check a backup” (decision 741); a restore takes no notice of it
  if (unread) await add(LEFT_OUT, strToU8(JSON.stringify({ pictures: unreadNames.slice(0, 1000), count: unread })));
  if (pieces) await add(PIECES, strToU8(JSON.stringify({ version: 1, chats: where, files: sums })));
  if (copies) await flush(true); // the last piece has nothing taken from elsewhere: it ends the zip (endsZip)
  zip.end();
  await flush(true);
  return { size, taken, stats: { chats, files, ...(everything ? { extras } : {}), ...(src.history ? { history } : {}), ...(leftOut ? { signInCopiesLeftOut: leftOut } : {}), ...(unread ? { picturesUnread: unread } : {}) } };
}
