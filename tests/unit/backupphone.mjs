// A stand-in phone for the automatic backup: a folder, the app's two places that outlive a cut (the settings and
// localStorage), and a way to cut a backup at a chosen moment. Used by wholebackups.test.js and research/bench/whole-backups/run.mjs.
import { writeBackupZip } from '../../src/backupzip.js';
import { openZip } from '../../src/zipread.js';

export const FOLDER = { uri: 'content://phone/Backups', name: 'Backups' };
const rnd = new Uint8Array(5 << 19); // stored, not compressed: a zip of a few pieces
for (let i = 0; i < rnd.length; i += 65536) crypto.getRandomValues(rnd.subarray(i, i + 65536));

export const source = (big = rnd) => ({
  chatIds: async () => ['c1', 'c2'],
  chat: async (id) => ({ id, title: 'Chat ' + id, updatedAt: 1, messages: [{ role: 'user', content: 'hello' }] }),
  wsIds: async () => ['c1'],
  ws: async () => ({ files: { 'big.zip': { data: big, mtime: 1 } } }),
  artKeys: async () => [],
});
export const wholeZip = async (big) => {
  const parts = [];
  await writeBackupZip(source(big), { head: { app: 'chronicle', settings: {} }, breathe: async () => {} }, async (c) => void parts.push(c));
  return new Uint8Array(await new Blob(parts).arrayBuffer());
};
export const opens = (bytes) => openZip(new Blob([bytes])).then((z) => z.has('backup.json'), () => false);

/**
 * A folder on the phone. sizes: what its list says: 'right' | 'none' (a provider that gives none: 0) | 'minus' (-1) |
 * 'short' (a byte too few) | 'long' (100 too many) | 'late' (as before the last piece, for 5 s). room: bytes the folder
 * has. free: bytes the app's own storage has free (0 = not known). noRead: files cannot be read back.
 */
export function phone({ sizes = 'right', room = Infinity, free = 0, noRead = false } = {}) {
  const files = new Map();
  const p = {
    files,
    sizes,
    room,
    free,
    noRead,
    noRemove: false,
    reads: [], // files read back
    before: null, // { path, size, at }: the last piece added, for 'late'
    written: 0,
    deleted: [],
    toasts: [],
    holds: [],
    local: new Map(),
    settings: null, // as saved
    cut: null, // { piece, part }: this write (counted from 1) puts only that part of its bytes down, and the app is gone
    pieces: 0,
    localThen: null, // localStorage as it was at the first piece
    gone: null,
    missing: new Set(), // folders (uris) that are not there now
    failAt: 0, // this write is refused before a byte of it is down
  };
  const used = () => [...files.values()].reduce((n, b) => n + b.length, 0);
  const sizeOf = (n, b) => {
    if (p.sizes === 'late' && p.before?.path === n && Date.now() - p.before.at < 5000) return p.before.size;
    return { none: 0, minus: -1, short: b.length - 1, long: b.length + 100 }[p.sizes] ?? b.length;
  };
  p.api = {
    pick: async () => FOLDER,
    list: async ({ uri }) => {
      if (p.missing.has(uri)) throw new Error("That folder isn't available any more – link it again");
      return { entries: [...files].map(([n, b]) => ({ path: n, name: n, isDir: false, size: sizeOf(n, b) })) };
    },
    write: async ({ path, base64, append }) => {
      let bytes = Buffer.from(base64, 'base64');
      if (!p.pieces++) p.localThen = new Map(p.local);
      if (p.pieces === p.failAt) {
        if (!append) files.set(path, new Uint8Array(0));
        throw new Error('Refused');
      }
      const cut = p.cut && p.pieces === p.cut.piece;
      if (cut) bytes = bytes.subarray(0, Math.floor(bytes.length * p.cut.part));
      const old = append && files.has(path) ? files.get(path) : new Uint8Array(0);
      const free = p.room - used() + (append ? 0 : files.get(path)?.length || 0);
      const fits = bytes.subarray(0, Math.max(0, Math.min(bytes.length, free)));
      if (!cut || p.cut.part > 0) files.set(path, Buffer.concat([old, fits]));
      p.before = { path, size: old.length, at: Date.now() };
      p.written += fits.length;
      if (cut) {
        p.gone?.();
        await new Promise(() => {}); // the page never hears of it
      }
      if (fits.length < bytes.length) throw new Error('No space left on device');
      return {};
    },
    remove: async ({ path }) => {
      if (p.noRemove) throw new Error('Not allowed');
      if (!files.delete(path)) throw new Error('No such file or folder');
      p.deleted.push(path);
      return { ok: true };
    },
    read: async ({ path, maxBytes }) => {
      p.reads.push(path);
      const b = files.get(path);
      if (p.noRead || !b || sizeOf(path, b) > maxBytes) throw new Error("Couldn't read it");
      return { base64: Buffer.from(b).toString('base64'), size: b.length };
    },
    // as FolderPlugin.java: refused when the bytes are not as many as the list says
    copyToCache: async ({ path }) => {
      const b = files.get(path);
      const total = sizeOf(path, b);
      if (total > 0 && total !== b.length) throw new Error(`Could not read the file: only ${b.length} of ${total} bytes could be read`);
      return { path, name: path, size: b.length };
    },
    readCached: async ({ path, offset, length }) => ({ data: Buffer.from(files.get(path).subarray(offset, offset + length)).toString('base64') }),
    dropCached: async () => {},
  };
  return p;
}
