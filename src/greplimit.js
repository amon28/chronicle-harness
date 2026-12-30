// grep_files with a time limit. The pattern comes from the model, and a pattern cannot be stopped once it runs on the
// page: import.*from.*react on one long line froze the whole app. So a pattern that can run away (one that repeats
// something) is searched for in a worker, which is ended when it takes too long. saferegex.js is not enough here: it
// only knows repeated groups. The files go there in pieces, copied: a big workspace is never held twice.
import { grepFiles, grepPool, grepRegex, MAX_GREP_FILE } from './codeedit.js';

export const LIMIT_MS = 5000; // for each piece, not the whole search: a long honest one goes on
const PIECE = 2 * 1024 * 1024;
const PIECE_FILES = 1000;
const LONG_LINE = 2000; // bytes: most patterns only run away on a long line, a minified file's
const SLOW_FILES = 3; // so many files may hang; after them the others with long lines are not tried

/** Could this pattern run away? Without a repeat its work is bounded by what is written out in it. */
export const canRunAway = ({ pattern, literal }) => !literal && /[*+{]|(?:[^(]|\\\()\?/.test(String(pattern));

/** Is one line of the file longer than LONG_LINE? It looks back from where the line should have ended: a few steps for each 2,000 bytes. */
function hasLongLine(data) {
  for (let from = 0; from + LONG_LINE < data.length; ) {
    const end = data.lastIndexOf(10, from + LONG_LINE);
    if (end < from) return true;
    from = end + 1;
  }
  return false;
}

/**
 * What grepFiles returns, and slow: the files left out because the pattern hung on them. files: from wsList;
 * bytesOf(path) → the file's bytes, or null when it is not text; read(path) → its text, or null, for a search on the page.
 */
export async function grepWithLimit(files, bytesOf, read, opts, { signal = null, limitMs = LIMIT_MS } = {}) {
  const here = () => grepFiles(files, read, opts);
  if (!canRunAway(opts) || typeof Worker === 'undefined') return here();
  grepRegex(opts); // a bad pattern is said at once, in the same words
  const pool = grepPool(files, opts.glob);
  if (!pool.length) return here();
  let w = await startWorker(limitMs);
  if (!w) return here(); // no worker starts here: as before
  const all = { hits: [], counts: [], tooBig: [], binary: 0, files: 0, truncated: false };
  const slow = [];
  try {
    for (let i = 0; i < pool.length && !all.truncated; ) {
      const piece = [];
      let size = 0;
      let alone = ''; // a file with long lines is a piece of its own: when it hangs, it is known which one, and the rest goes on
      for (; i < pool.length && piece.length < PIECE_FILES && !alone; i++) {
        const f = pool[i];
        const data = f.size > MAX_GREP_FILE ? null : bytesOf(f.path); // too big: named by the worker, not sent
        const long = !!data && hasLongLine(data);
        if (long && slow.length >= SLOW_FILES) {
          slow.push(f.path);
          continue;
        }
        if (data && ((size && size + data.length > PIECE) || (long && piece.length))) break;
        if (long) alone = f.path;
        piece.push({ path: f.path, size: f.size, from: data ? size : null, data });
        size += data ? data.length : 0;
      }
      if (!piece.length) break;
      const bytes = new Uint8Array(size);
      for (const f of piece) {
        if (f.data) bytes.set(f.data, f.from);
        delete f.data;
      }
      const where = piece.length > 1 ? `between ${piece[0].path} and ${piece.at(-1).path}` : `in ${piece[0].path}`;
      w ||= await startWorker(limitMs);
      if (!w) throw tooLong(limitMs, `in ${slow.at(-1)}`);
      let r;
      try {
        r = await ask(w, { files: piece, bytes, opts: { ...opts, glob: '', max: (opts.max ?? 100) - all.hits.length } }, alone && slow.length ? limitMs / 5 : limitMs, where, signal);
      } catch (e) {
        if (!alone || !e.tooLong) throw e;
        w.terminate();
        w = null;
        slow.push(alone);
        continue;
      }
      all.mode = r.mode;
      for (const k of ['hits', 'counts', 'tooBig']) for (const x of r[k]) all[k].push(x);
      all.binary += r.binary;
      all.files += r.files;
      all.truncated = r.truncated;
    }
  } finally {
    w?.terminate();
  }
  return { ...all, mode: all.mode || opts.mode, searched: pool.length - all.tooBig.length - all.binary - slow.length, ...(slow.length ? { slow } : {}) };
}

const tooLong = (ms, where) =>
  Object.assign(new Error(`The search was stopped: this pattern takes too long (over ${Math.round(ms / 1000)} s, ${where}). Simplify it: fewer .* and no repeats inside a repeat, or literal: true for plain text. Or search fewer files with glob or path.`), { tooLong: true });

/** In two halves: a page that was held up or asleep finds the first one over at once, and the worker still gets the second. */
function after(ms, fn) {
  let t = setTimeout(() => (t = setTimeout(fn, ms / 2)), ms / 2);
  return () => clearTimeout(t);
}

/** → a worker that is ready, or null */
function startWorker(limitMs) {
  let w;
  try {
    w = new Worker(new URL('./grep.worker.js', import.meta.url), { type: 'module' });
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const none = () => {
      stop();
      w.terminate();
      resolve(null);
    };
    const stop = after(limitMs, none);
    w.onerror = none;
    w.onmessage = () => {
      stop();
      resolve(w);
    };
  });
}

function ask(w, piece, limitMs, where, signal) {
  return new Promise((resolve, reject) => {
    const end = (fn, x) => {
      stop();
      signal?.removeEventListener('abort', onAbort);
      fn(x);
    };
    const onAbort = () => end(reject, new Error('Stopped'));
    const stop = after(limitMs, () => end(reject, tooLong(limitMs, where)));
    w.onmessage = (e) => (e.data.error ? end(reject, new Error(e.data.error)) : end(resolve, e.data.found));
    w.onerror = (e) => end(reject, new Error(e?.message || 'The search stopped'));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    w.postMessage(piece, [piece.bytes.buffer]);
  });
}
