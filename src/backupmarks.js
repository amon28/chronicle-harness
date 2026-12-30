// Which automatic backups were cut off, and which are known to be whole. A zip that Android cut in the middle looks like
// any other in the folder: it took a good one's place under "Keep the newest", and Merge stopped at it.
// Kept in localStorage and left out of every backup (movedata.js): in the settings, the mark "being written" would be in
// that same backup, and putting it back would have had a good file deleted.
const KEY = 'ocm.backupMarks';
export const RETRY_MS = 6 * 3600e3; // an automatic backup that failed or was cut off is not tried again before
let unsaved = null; // the marks when localStorage is full: without them nothing was ever deleted again

/**
 * → { writing: [{ uri, name, at, end?, short? }], whole: [{ uri, name, size }], broken: [{ uri, name }], odd: [{ uri, name, read? }], failedAt, told }
 * writing: files begun and not known to be finished (end: the size they have when whole; short: when it was read and
 * found cut although every piece was written). broken: read, and not whole: not read again. told: the failure was shown.
 * odd: something in it was not what its list says (decision 740): the next backup takes nothing from it, and it counts as whole only after it was read (read: it was, and is whole).
 * size: what the folder said then.
 */
export function readMarks() {
  let m = unsaved;
  try {
    m ||= JSON.parse(globalThis.localStorage.getItem(KEY));
  } catch {
    /* nothing kept, or damaged: then nothing is known, and nothing is deleted */
  }
  const list = (l) => (Array.isArray(l) ? l.filter((x) => x?.uri && x.name) : []);
  return { writing: list(m?.writing), whole: list(m?.whole), broken: list(m?.broken), odd: list(m?.odd), failedAt: Number(m?.failedAt) || 0, told: !!m?.told, half: !!m?.half };
}
export function changeMarks(fn) {
  const m = readMarks();
  fn(m);
  m.writing = m.writing.slice(-10);
  m.whole = m.whole.slice(-60);
  m.broken = m.broken.slice(-60);
  m.odd = m.odd.slice(-20);
  try {
    globalThis.localStorage.setItem(KEY, JSON.stringify(m));
    unsaved = null;
  } catch {
    unsaved = m;
  }
  return m;
}
export const isFile = (f) => (x) => x.uri === f.uri && x.name === f.name;
/** Was this file of the folder's list found whole, and has it not become smaller since? */
export const knownWhole = (marks, uri, e) => marks.whole.some((x) => isFile({ uri, name: e.name })(x) && !(e.size < x.size));

/**
 * The size a marked file has when it is whole; 0 = it was cut before its last piece. done: the last finished backup, from
 * the settings – localStorage reaches the disk some seconds late, so the mark can outlive a backup that did finish.
 */
export const endOf = (mark, done) => mark.end || (done && isFile(done)(mark) && done.size) || 0;

/** What a marked file is, from the folder's list: 'gone', 'whole', 'cut' (only this one may be deleted, once the file itself says so too) or 'unsure'. */
export function fateOf(mark, entries, done) {
  const e = entries.find((x) => x.name === mark.name && !x.isDir);
  if (!e) return 'gone';
  const end = endOf(mark, done);
  if (!end) return 'cut';
  // no size given (0 or less), or bigger than what was written: not this app's to judge
  if (!(e.size > 0) || e.size > end) return 'unsure';
  return e.size === end ? 'whole' : 'cut';
}

/** Is it too soon for an automatic try in this folder: the last one failed, or was cut off? */
export function tooSoon(marks, uri, done, now = Date.now()) {
  const at = [marks.failedAt, ...marks.writing.filter((w) => w.uri === uri && !endOf(w, done)).map((w) => w.at || 0)];
  return at.some((t) => now >= t && now - t < RETRY_MS); // later than now: the clock was set back
}
