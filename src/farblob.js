// A file somewhere else, read at positions: as much of a Blob as src/zipread.js needs. For the workers that read a backup
// through the screen's thread (decisions 740, 741): a worker cannot ask Android. read(at, len) → its bytes as base64.
import { bytesFromB64 } from './bytes64.js';

const MOST = 4 << 20; // one question (FolderPlugin.readAt)
export const farBlob = (size, read, from = 0, to = size) => ({
  size: to - from,
  slice: (a = 0, b = to - from) => farBlob(size, read, from + a, from + Math.min(b, to - from)),
  arrayBuffer: async () => {
    const out = new Uint8Array(Math.max(0, to - from));
    for (let at = from; at < to; ) {
      const b = bytesFromB64(await read(at, Math.min(MOST, to - at)));
      if (!b.length) throw new Error('it ends too early');
      out.set(b.subarray(0, to - at), at - from);
      at += b.length;
    }
    return out.buffer;
  },
});
/** read() for a worker: asks the page with { read: { id, at, len } }; answered(m) takes its { id, data } or { id, error }. */
export function askPage(post) {
  const asked = new Map();
  let n = 0;
  return {
    read: (at, len) => new Promise((ok, no) => (asked.set(++n, { ok, no }), post({ read: { id: n, at, len } }))),
    answered: ({ id, data, error }) => {
      const a = asked.get(id);
      asked.delete(id);
      if (error) a?.no(new Error(error));
      else a?.ok(data);
    },
  };
}
