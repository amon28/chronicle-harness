// A search with a pattern that could run away, off the screen's thread (greplimit.js): a pattern cannot be stopped once
// it runs, but a worker can be ended. It gets the files in pieces and says what it found in each.
import { grepFiles } from './codeedit.js';

const dec = new TextDecoder();
const clip = (l) => l.slice(0, 300); // as much as formatGrep shows: a whole minified line would be copied for each match

self.onmessage = (e) => {
  const { files, bytes, opts } = e.data;
  try {
    const at = new Map(files.map((f) => [f.path, f]));
    const read = (p) => {
      const f = at.get(p);
      return f.from == null ? null : dec.decode(bytes.subarray(f.from, f.from + f.size));
    };
    const r = grepFiles(files, read, { ...opts, sorted: true });
    for (const h of r.hits) (h.before = h.before.map(clip)), (h.after = h.after.map(clip));
    self.postMessage({ found: r });
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  }
};
self.postMessage({ ready: true });
