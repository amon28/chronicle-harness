// Per-chat workspace (files) + the Pyodide Python sandbox that works on it.
import { sinceKey } from './typing.js';
import { expiredShots } from './shotttl.js';
import { chatsHeld, conversations, gitData, kvMove, phoneReviews, pictures, vectors, workspaces } from './store.js';
import { onRoom } from './freeroom.js';
import { CK } from './dbnames.js';
import { clearShell, forgetChat, linuxSide, shellOnly, statEntry, staysInLinux, throughLink, workFolder, wsKey } from './shellfs.js';
import { conflictName } from './mirror.js';
import { speedSwitch } from './speedswitch.js';
import { seenList, setSeenList } from './codeedit.js';

export const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: false });

export const cleanPath = (p) =>
  String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\/?workspace(\/|$)/, '')
    .split('/')
    .filter((x) => x && x !== '.' && x !== '..')
    .join('/');

// ---------- workspace (in memory + IndexedDB) ----------
const cache = new Map(); // convId -> { id, files }

/**
 * A map keyed by file names: no prototype, so a file called __proto__ is a file (not the map's prototype, which made
 * names like "data" or "mtime" look like files) and constructor or toString are not there until written.
 */
export const fileMap = (o) => (o && Object.getPrototypeOf(o) === null ? o : Object.assign(Object.create(null), o || {}));
/** obj[key] = value, also for __proto__ on an ordinary object (a workspace made by hand, a test's). */
export function setKey(obj, key, value) {
  if (key === '__proto__' && Object.getPrototypeOf(obj) !== null) Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
  else obj[key] = value;
}

// What each workspace was when it was last saved or read: its files (the objects – a file is replaced, never changed in
// place), and the rest as deep as the app changes it in place (an undo point gets its phone changes later, a counter
// goes up). A save writes only what differs (decision 259); one never saved apart is written whole once.
const savedAs = new WeakMap();
const DEEP = { checkpoints: 3, phoneState: 2 };
const isBox = (v) => Array.isArray(v) || (!!v && typeof v === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(v)));
// (loops: at every save, with what Linux knows of 20,000 files)
const copyOf = (v, deep) => {
  if (!deep || !isBox(v)) return v;
  const m = new Map();
  for (const k of Object.keys(v)) m.set(k, deep > 1 ? copyOf(v[k], deep - 1) : v[k]);
  return m;
};
const sameAs = (v, was, deep) => {
  if (!deep || !isBox(v)) return Object.is(v, was); // (NaN is the same: or it would be saved without end)
  const keys = Object.keys(v);
  return was instanceof Map && was.size === keys.length && keys.every((k) => was.has(k) && sameAs(v[k], was.get(k), deep - 1));
};
const restOf = (w) => Object.keys(w).filter((k) => k !== 'files');
const snapOf = (w) => ({ files: copyOf(w.files, 1), rest: new Map(restOf(w).map((k) => [k, copyOf(w[k], DEEP[k] || 1)])) });
const samePart = (w, was, k) => sameAs(w[k], was.rest.get(k), DEEP[k] || 1);
/** Is anything in it that the database does not have? Also what nobody asked to save (a place the shell cloned into). */
const unsaved = (w) => {
  const was = savedAs.get(w);
  return !was || !sameAs(w.files, was.files, 1) || [...restOf(w), ...was.rest.keys()].some((k) => !samePart(w, was, k));
};
const saveFailed = new WeakSet();
const stale = new WeakSet(); // what a chat held before a restore replaced it: never saved, nor synced, again
export const wasReplaced = (w) => stale.has(w);
const uncleared = new Map(); // chat -> what afterReplace said when the chat was opened first

// The workspaces kept in memory: the newest few used. One that is open on screen, running, saving or in the Python
// sandbox stays; the others are let go (each held every file of its chat for the whole session, decision 259).
const KEEP = 6;
// … and not more than this in all: six chats with a hundred pictures each were a GB. Small ones stay, they free nothing.
export const KEEP_BYTES = 100 * 1024 * 1024;
const SMALL = 1024 * 1024;
const bySize = speedSwitch({ id: 'files-by-size', group: 'files', name: 'Keep at most about 100 MB of the chats’ files in memory', change: () => trimCache() });
// A workspace let go may still be held by something that waits (a git commit, a question on screen, a job in Linux) and
// writes into it later. As long as anything holds it, asking for it gives that same one: never a second one from the
// database beside it, where the one saved last wrote over the other.
const dropped = new Map(); // id → WeakRef
const inMemory = (id) => cache.get(id) || dropped.get(id)?.deref();
const keepNewest = (id, w) => {
  dropped.delete(id);
  seenIn.delete(id);
  cache.delete(id); // the newest used goes last
  cache.set(id, w);
};
// What the assistant has read (codeedit.js) is known by the object too. With a new one it would write over a file you had
// changed since, without the refusal. So its list is kept beside: id → the list
const seenIn = new Map();
let busy = () => false;
const onDrop = new Set();
/** fn(convId) → true while that chat's workspace must stay in memory (on screen, a reply running). */
export const setWorkspaceBusy = (fn) => (busy = fn);
/** fn(convId) after a workspace was let go from memory (a copy kept elsewhere should go too). */
export const onWorkspaceDropped = (fn) => onDrop.add(fn);
const loading = new Map();
// counted once after each change: with 20,000 files each, all of them at every save and every other chat were a wait
const counted = new WeakMap(); // workspace → its bytes
/** The bytes of a workspace, with what its undo points keep (each once). */
function bytesOf(w) {
  const known = counted.get(w);
  if (known !== undefined) return known;
  const all = new Set();
  for (const p in w.files) all.add(w.files[p].data);
  for (const ck of w.checkpoints || []) {
    for (const s of [ck, ...(ck.steps || [])]) for (const c of s.changes || []) all.add(c.before?.data);
    for (const c of ck.phone || []) all.add(c.before);
  }
  let n = 0;
  for (const b of all) n += b?.byteLength || 0;
  counted.set(w, n);
  return n;
}
/** What is in memory now: [{ id, bytes }], the newest used last. */
export const workspacesHeld = () => [...cache].filter(([, w]) => !w.passing).map(([id, w]) => ({ id, bytes: bytesOf(w) }));
function trimCache() {
  const sizes = new Map(bySize() ? workspacesHeld().map((x) => [x.id, x.bytes]) : []);
  let bytes = [...sizes.values()].reduce((t, n) => t + n, 0);
  const newest = [...cache.keys()].at(-1); // somebody asked for it just now
  for (const [id, w] of cache) {
    if (cache.size <= KEEP) {
      if (bytes <= KEEP_BYTES) break;
      if (!(sizes.get(id) >= SMALL)) continue;
    }
    if (id === newest || saveTimers[id] || saving.has(id) || sandbox.convId === id || w.passing || busy(id)) continue;
    if (unsaved(w)) {
      if (!saveFailed.has(w)) saveWorkspace(w); // first saved; then it is looked at again. A full phone: it stays
      continue;
    }
    cache.delete(id);
    dropped.set(id, new WeakRef(w));
    if (seenList(w)) seenIn.set(id, seenList(w));
    listings.set(id, wsListing(w)); // or the next search in all chats would read it whole for its names
    bytes -= sizes.get(id) || 0;
    for (const fn of onDrop) fn(id);
  }
}

/** The workspace a chat works in: its own, or another one it was switched to (decision 546). */
export const getWorkspace = (chatId) => getWorkspaceById(wsKey(chatId));
/**
 * A workspace by its own id, whatever the chat of that id works in now (decision 559: a chat's own files, kept after it
 * switched, were taken for the ones it works in – Storage copied those out and deleted the others).
 */
export async function getWorkspaceById(convId) {
  const here = inMemory(convId);
  if (here) {
    const other = [...cache.keys()].at(-1) !== convId;
    keepNewest(convId, here);
    if (other) trimCache(); // back to a small chat: the big one just left is not on screen any more
    return here;
  }
  if (loading.has(convId)) return loading.get(convId); // two asking at once get the same one
  const p = (async () => {
    // a read that failed is not an empty workspace: taken for one, the next file written saved it as such, over every file
    // the chat had (decision 604). Read once more, then the caller gets the error and nothing is kept here
    await clearing.get(convId)?.catch(() => {});
    const rec = await workspaces.get(convId).catch(() => workspaces.get(convId));
    if (cache.has(convId)) return cache.get(convId);
    if (rec?.restored) uncleared.set(convId, await afterReplace(rec)); // before any sync can bring its old files back
    if (cache.has(convId)) return cache.get(convId);
    const w = rec || { id: convId, files: {} };
    w.files = fileMap(w.files);
    if (w.shellState) w.shellState = fileMap(w.shellState);
    if (w.phoneState) w.phoneState = { ...w.phoneState, in: fileMap(w.phoneState.in), out: fileMap(w.phoneState.out) };
    savedAs.set(w, { ...snapOf(w), whole: rec?.stored !== 'split' });
    setSeenList(w, seenIn.get(convId));
    keepNewest(convId, w);
    trimCache();
    return w;
  })();
  loading.set(convId, p);
  try {
    return await p;
  } finally {
    loading.delete(convId);
  }
}

/**
 * A copy of a workspace's files for a helper (decision 618), under an id of its own: found by it like any other, but
 * never saved and in no list – it is over with the helper (deleteWorkspace). Files are replaced, never changed in place, so the copy
 * shares their bytes.
 */
export function passingCopy(w, id) {
  const c = { id, files: fileMap({ ...w.files }), passing: true };
  cache.set(id, c);
  return c;
}

// ---------- a small index of every workspace (count, size, newest change, the file list without bytes) ----------
// The files page lists all chats from this instead of reading every workspace with all its bytes from the database.
const SUM_KEY = 'ocm.wsSummary';
let sums = null;
const readSums = () => {
  if (sums) return sums;
  try {
    sums = JSON.parse(localStorage.getItem(SUM_KEY) || '{}') || {};
  } catch {
    sums = {};
  }
  return sums;
};
let sumTimer = null;
const writeSums = () => {
  clearTimeout(sumTimer);
  sumTimer = setTimeout(() => {
    try {
      localStorage.setItem(SUM_KEY, JSON.stringify(sums));
    } catch {
      /* full or blocked: it is rebuilt from the database next time */
    }
  }, 500);
};
/** The file list of a workspace without the bytes: [{ path, size, mtime }]. */
export const wsListing = (w) => Object.entries(w?.files || {}).map(([path, f]) => ({ path, size: f.data?.byteLength || 0, mtime: f.mtime || 0 }));
function summarize(w) {
  const files = wsListing(w);
  readSums()[w.id] = { n: files.length, size: files.reduce((t, f) => t + f.size, 0), mtime: files.reduce((t, f) => Math.max(t, f.mtime), 0) };
  writeSums();
  return files;
}
const listings = new Map(); // id -> file list, for searching every chat without keeping their bytes in memory
/**
 * Every workspace with files: [{ id, n, size, mtime }] (from the index; ones it lacks are read once and added).
 */
export async function workspaceSummaries() {
  const s = readSums();
  const ids = await workspaces.ids();
  const known = new Set(ids);
  for (const [id, w] of cache) if (!w.passing) known.add(id);
  let changed = false;
  for (const id of Object.keys(s)) if (!known.has(id)) (delete s[id], (changed = true));
  for (const id of known) {
    if (cache.has(id)) {
      listings.set(id, summarize(cache.get(id)));
      continue;
    }
    if (s[id]) continue;
    const w = await workspaces.get(id).catch(() => false); // read once, not kept: only its summary is
    if (w === false) continue; // could not be read now: not written down as empty, it is tried again next time (decision 604)
    listings.set(id, summarize(w || { id, files: {} }));
    changed = true;
  }
  if (changed) writeSums();
  return [...known].map((id) => ({ id, ...s[id] })).filter((x) => x.n > 0);
}
/** The file list of one workspace (no bytes kept for ones that are not open). */
export async function workspaceListing(id) {
  if (cache.has(id)) return wsListing(cache.get(id));
  if (listings.has(id)) return listings.get(id);
  const w = await workspaces.get(id).catch(() => false);
  if (w === false) return [];
  const l = summarize(w || { id, files: {} });
  listings.set(id, l);
  return l;
}

let saveTimers = {};
const saving = new Map(); // id → the save under way: was it written?
const due = new Map(); // id → its save that is due (saveTimers): go begins it, since: the first change it has, last: the newest, by: not later than this
// a save copies the changed files on the screen's thread (all of them, the first time): a big one waits while you type
// (decision 244), at most 15 s. A small one does not (decision 745): killed while you typed, the app had lost the file
// the reply above said it had written, or the one you had just sent. 4 MB: about 40 ms on a slow phone
const TYPING_QUIET = 1500;
const SAVE_MAX = 15000;
const BURST_MAX = 3000; // files written one after another, without a pause of 0.3 s: none was saved until the last (decision 745)
const BIG_SAVE = 4 * 1024 * 1024;
function bigSave(w) {
  const was = savedAs.get(w);
  if (Object.keys(w.files).length > 2000) return true;
  let n = was && samePart(w, was, 'checkpoints') ? 0 : undoBytes(w);
  for (const p in w.files) if (was?.whole || was?.files.get(p) !== w.files[p]) n += w.files[p].data?.byteLength || 0;
  return n > BIG_SAVE;
}
const notDue = (id) => {
  clearTimeout(saveTimers[id]);
  delete saveTimers[id];
  due.delete(id);
};
export function saveWorkspace(w) {
  if (w.passing || stale.has(w) || replacing?.ids.has(w.id)) return; // restored: the app starts again right after, what it still holds is old
  if (!cache.has(w.id) && dropped.get(w.id)?.deref() === w) keepNewest(w.id, w); // it was let go meanwhile: in use again
  clearTimeout(saveTimers[w.id]);
  listings.delete(w.id);
  counted.delete(w);
  // the summary walks every file: once per burst of writes, not once per file (20,000 files copied in took
  // minutes when each write summarised the whole workspace again)
  const go = (now) => {
    const { since, last } = due.get(w.id);
    // a big one waits for a pause: in your typing, and in the writing
    if (!now && Date.now() - since < SAVE_MAX && (sinceKey() < TYPING_QUIET || Date.now() - last < 250) && bigSave(w)) {
      due.get(w.id).by = Date.now() + 1000;
      return (saveTimers[w.id] = setTimeout(go, 500));
    }
    // one save of a workspace at a time: the next one compares with what the last one wrote, known only when that is done –
    // a file deleted while it was still being saved stayed in the database and came back (decision 604)
    if (saving.has(w.id)) return (saveTimers[w.id] = setTimeout(go, 100));
    notDue(w.id);
    summarize(w);
    counted.delete(w); // what came after the call
    const is = snapOf(w);
    const was = savedAs.get(w);
    let job;
    if (!was || was.whole) job = workspaces.put(w);
    else {
      const put = [];
      for (const [p, f] of is.files) if (was.files.get(p) !== f) put.push(p);
      const del = [];
      for (const p of was.files.keys()) if (!is.files.has(p)) del.push(p);
      job = workspaces.putChanged(w, { put, del, ck: !samePart(w, was, 'checkpoints') });
    }
    const written = job.then(
      () => (savedAs.set(w, is), saveFailed.delete(w), true),
      (e) => (saveFailed.add(w), console.warn('workspace not saved', w.id, e), false),
    );
    saving.set(w.id, written.finally(() => (saving.delete(w.id), trimCache())));
  };
  const at = Date.now();
  const d = due.get(w.id) || { since: at, by: at + BURST_MAX };
  due.set(w.id, Object.assign(d, { last: at, go }));
  saveTimers[w.id] = setTimeout(go, Math.max(0, Math.min(300, d.by - at)));
}
/**
 * The files as they are now are saved at once, not after the pause: before something is saved that says so (decision 745).
 * → false: they could not be, or it took too long. What is written after the call is not waited for.
 */
export function saveWorkspaceNow(id, max = 20000) {
  let timer;
  const late = new Promise((r) => (timer = setTimeout(r, max, false)));
  return Promise.race([savedNow(id), late]).finally(() => clearTimeout(timer));
}
async function savedNow(id) {
  if (due.has(id) && saving.has(id)) await saving.get(id); // that one may be of before the last change
  const w = cache.get(id);
  if (!due.has(id) && !saving.has(id) && saveFailed.has(w)) saveWorkspace(w); // the phone was full: once more
  if (!saving.has(id)) due.get(id)?.go(true);
  return (await saving.get(id)) ?? true;
}
/** Every file this page has, into a new database (decision 756). */
export const saveAllAgain = () => Promise.all([...cache].filter(([, w]) => !w.passing).map(([id, w]) => (savedAs.delete(w), saveWorkspace(w), saveWorkspaceNow(id))));
// out of sight the app can be closed at any moment (decision 745)
const saveAllNow = () => new Set([...due.keys(), ...[...cache].filter(([, w]) => saveFailed.has(w)).map(([id]) => id)]).forEach((id) => savedNow(id));
globalThis.document?.addEventListener?.('visibilitychange', () => document.hidden && saveAllNow());
globalThis.addEventListener?.('pagehide', saveAllNow);
// …and when a full phone has room again (decision 751): before the chats that name them
onRoom(() => !chatsHeld() && Promise.all([...cache].filter(([, w]) => saveFailed.has(w)).map(([id]) => saveWorkspaceNow(id))));

/** Are its changed files in the database? Waits for the save that is due. → false when that took longer than max. */
export async function workspaceSaved(id, max = 20000) {
  const until = Date.now() + max;
  while (saveTimers[id] || saving.has(id)) {
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

/** Nothing of a workspace stays in memory: not its files, its line in the index, nor a Python sandbox with a copy. */
function letGo(id) {
  if (replacing && inMemory(id)) stale.add(inMemory(id)); // a job of the chat may still hold it
  notDue(id); // a save still waiting would bring it back
  cache.delete(id);
  dropped.delete(id);
  seenIn.delete(id);
  listings.delete(id);
  delete readSums()[id];
  writeSums();
  if (sandbox.convId === id) sandbox.kill();
}

/** A workspace's files, by the workspace's id (a chat's own id; for the one a chat uses, wsKey(chatId)). */
export async function deleteWorkspace(convId) {
  letGo(convId);
  await workspaces.remove(convId).catch(() => {});
  await workspaces.remove(undoId(convId)).catch(() => {}); // or the next start puts it back
  await forgetChat(convId).catch(() => {}); // the shell's copy: or the next command there brings every file back
}

/** After a Replace: what is kept under the ids that went (files, the git history of Files › Git), and each search index without its chat. */
export async function forgetReplaced(gone, chats) {
  for (const id of gone) {
    await deleteWorkspace(id);
    await gitData.remove(id).catch(() => {});
    await phoneReviews.removeAll(id).catch(() => {});
  }
  for (const k of await kvMove.keys().catch(() => [])) if (k.startsWith('vec:') && !chats.has(k.slice(4))) await vectors.remove(k.slice(4)).catch(() => {});
}

const sameFile = (a, b) => !!a && !!b && (a.mtime || 0) === (b.mtime || 0) && a.mode === b.mode && !!a.exec === !!b.exec && (a.by || '') === (b.by || '') && sameBytes(a.data, b.data);
/** How a sync remembers a file it leaves on the side it is on (mirror.js: refused, and unchanged since). */
const appOnly = (f) => ({ a: { size: f.size, mtime: f.mtime }, skipped: true });
const has = (o, p) => !!o && Object.hasOwn(o, p);
/** The files without their bytes: path → { size, mtime }. */
const sizesOf = (files) => {
  const out = fileMap();
  for (const [p, f] of Object.entries(files || {})) out[p] = { size: f.data.byteLength, mtime: f.mtime || 0 };
  return out;
};
/** Files under a folder that is a link in Linux stay in the app: a sync would write them to where the link leads. */
const keepOffLinks = (sizes, state, links) => {
  for (const [p, f] of Object.entries(sizes)) if (!state[p] && throughLink(links, p)) state[p] = appOnly(f);
};

// ---------- Restore › Replace ----------
// The database first, workspace by workspace; then one record that says all of it is written; then the rest of the backup
// (pictures, settings); only then the Linux folders. Android may close the app in between: each replaced workspace says so
// in its own record (.restored) until its folder is done, and the next start – or the first use of the workspace, whichever
// comes first – goes on from there. While that one record does not say that all is written, no Linux folder is touched.
const MARK = '\u0000replace' + CK; // workspaces.ids() leaves out ids that end so: no list and no backup sees them
const undoId = (id) => '\u0000undo:' + id + CK;
const HOLD = 32 * 1024 * 1024;
let replacing = null;
const putMark = (run) => workspaces.put({ id: MARK, files: {}, at: run.at, written: !!run.written, settled: !!run.settled, ids: [...run.ids], gone: run.gone, pictures: run.pictures, stashed: run.stashed, tries: run.tries || 0, quiet: !!run.quiet });

/** Starts one, after what an earlier one still has to do. limit: the largest file a sync carries. */
export async function beginReplace(limit) {
  const kept = (await finishReplace(true))?.kept;
  if (kept?.length) throw Object.assign(new Error('an earlier restore that failed could not be put back yet. Make some space on the phone and try again'), { kept });
  const run = (replacing = { at: Date.now(), limit, ids: new Set(), held: 0, gone: [], pictures: [], stashed: [] }); // before the mark: the look at the start must not take it for an old one
  await putMark(run).catch((e) => ((replacing = null), Promise.reject(e))); // closed from here on, the next start can say so
  return run;
}
/** Every chat and its files are in the database now. gone: the workspaces, pictures: the ones of the picture history that are to be deleted. */
export async function replaceWritten(run, gone, made = []) {
  await putMark({ ...run, written: true, gone, pictures: made });
  Object.assign(run, { written: true, gone, pictures: made });
  // nothing is undone any more: the space is for what comes now
  for (const id of run.stashed.splice(0)) await workspaces.remove(undoId(id)).catch(() => run.stashed.push(id));
  if (made.length) await pictures.remove(made).catch(() => {});
}
/** Pictures and settings are there too. */
export const replaceSettled = (run) => putMark(Object.assign(run, { settled: true })).catch(() => {});
/** Over, or taken back. */
export async function endReplace(run) {
  replacing = null;
  for (const id of run.stashed) await workspaces.remove(undoId(id));
  await workspaces.remove(MARK);
}
/** Failed, and not everything could be put back: the copies put aside and the mark stay, the next start tries again. */
export const cancelReplace = () => void (replacing = null);
/** The copies stay, by the user's answer, and no start tries or asks again: only the next Replace. */
export async function quietReplace() {
  const run = replacing ? null : await workspaces.get(MARK);
  if (run) await putMark({ ...run, quiet: true });
}
/** What finishReplace found was said, or given up: its mark goes, and the copies that are still there. */
export async function dropReplace() {
  const run = replacing ? null : await workspaces.get(MARK);
  if (run) await endReplace(run);
}

/**
 * The copy put aside of a workspace, back into it: a file that is only in the copy comes back; one that differs, beside the
 * one there when that is as new. → how many are beside
 */
async function putBack(id) {
  let beside = 0;
  // no record: it was deleted since. A restore always leaves one where it put a copy aside
  const old = (await workspaces.ids()).includes(id) && (await workspaces.get(undoId(id)));
  if (old) {
    const w = await getWorkspaceById(id);
    const files = fileMap();
    for (const [p, f] of Object.entries(old.files)) {
      const cur = w.files[p];
      if (cur && sameBytes(cur.data, f.data)) continue;
      const own = !cur || (cur.mtime || 0) < (f.mtime || 0);
      if (!own) beside++;
      // (one of these bytes there already is this one: closed after the last time, before the copy was deleted)
      files[own ? p : conflictName(p, (n) => has(files, n) || (has(w.files, n) && !sameBytes(w.files[n].data, f.data)))] = f;
    }
    await mergeWorkspace(id, files);
  }
  await workspaces.remove(undoId(id));
  return beside;
}
let finishing = null;
/** The Linux folders finishReplace is at, by workspace: read by others only after that. */
const clearing = new Map();
export const FINISH_TRIES = 3;
/**
 * At start: what a Replace the app did not live to end left to do. → null: nothing, or quietReplace (anyway: try all the same);
 * else { cut: closed while the chats were written, settled: pictures and settings came too, open: something is still to do,
 * tries: how often that failed, beside: files put beside the backup's; and workspaces: left: Linux folder not cleared yet,
 * kept: copy not put back yet, stuck: old files that cannot be deleted }. The mark stays until dropReplace.
 */
export const finishReplace = (anyway = false) =>
  (finishing ||= (async () => {
    const run = replacing ? null : await workspaces.get(MARK);
    if (!run || (run.quiet && !anyway)) return null;
    const out = { cut: !run.written, settled: !!run.settled, beside: 0, left: [], kept: [], stuck: [] };
    const stashed = [];
    let made = run.pictures || [];
    for (const id of run.stashed || []) await (run.written ? workspaces.remove(undoId(id)) : putBack(id).then((n) => (out.beside += n))).catch(() => stashed.push(id));
    if (run.written) {
      if (made.length) await pictures.remove(made).then(() => (made = []), () => {});
      for (const id of run.ids) {
        // one in use is asked for as always; the others are not kept: every restored chat's files at once are too much
        const job = inMemory(id) || loading.has(id) ? getWorkspaceById(id).then(() => uncleared.get(id)) : workspaces.get(id).then((rec) => (rec?.restored ? afterReplace(rec) : null));
        clearing.set(id, job);
        await job.then((r) => (r === false ? out.left.push(id) : typeof r === 'string' && out.stuck.push(id)), () => out.left.push(id));
        clearing.delete(id);
      }
      const heads = await conversations.heads(), used = new Set(heads.flatMap((c) => [c.id, c.workspace]));
      await forgetReplaced(run.gone.filter((id) => !used.has(id)), new Set(heads.map((c) => c.id)));
    } else out.kept = stashed;
    out.open = !!(out.left.length || stashed.length || made.length);
    out.tries = (run.tries || 0) + (out.open ? 1 : 0);
    // only what is still to do (gone is done: one made again since is not that one)
    await putMark({ ...run, ids: out.left, gone: [], pictures: made, stashed, tries: out.tries }).catch(() => {});
    return out;
  })().finally(() => (finishing = null)));

/** A record read with .restored still on it: its Linux folders now, when the whole restore had been written. → null, false: could not, or what could not be cleared */
async function afterReplace(rec) {
  const run = replacing?.ids.has(rec.id) ? null : await workspaces.get(MARK);
  let why = null;
  // files written after the restore are new work, not what it replaced
  if (run?.written && run.at === rec.restored.at) why = await clearReplaced(rec, sizesOf(rec.files), run.at).catch((e) => (console.warn('restore', rec.id, e), false));
  // never saved again with it: a second clearing would take out what a sync has put there since, and the sync after that
  // would delete it from the chat
  delete rec.restored;
  return why === '' ? null : why;
}

/** The Linux folders of a replaced workspace, and its record without .restored. → '' or what could not be cleared */
async function clearReplaced(rec, sizes, until = Infinity) {
  const { limit, phone } = rec.restored;
  const fromPhone = new Set(phone);
  const state = fileMap(rec.shellState);
  const { why, links, tree } = await clearShell(rec.id, {
    // a .l2s. file that is in the backup can be put back: the links to it have the backup's text then
    work: (p, e) => e.size <= limit && e.mtime <= until && !state[p]?.b && (!staysInLinux(p) || (has(sizes, p) && !shellOnly(p))),
    // a file of the backup that is a link now (under proot every hard link is one): in no listing, so a sync took the text
    // behind it for the file's, and the next one took it for deleted
    link: (p) => has(sizes, p) && !state[p],
    phone: (p, e) => fromPhone.has(p) && e.mtime <= until,
  });
  // too big for a sync now, and small in the backup: each side keeps its own. Without that the next sync wrote the small one
  // over it, or said at every sync that the two differ
  for (const p of Object.keys(sizes)) {
    if (state[p]) continue;
    const e = tree.get(p) || (tree.incomplete && (await statEntry(workFolder(rec.id), p)));
    if (e && e.size > limit) state[p] = { ...appOnly(sizes[p]), b: e };
  }
  keepOffLinks(sizes, state, links);
  delete rec.restored;
  delete rec.checkpoints;
  rec.shellState = state;
  if (!Object.keys(sizes).length && !Object.keys(state).length && !rec.phoneState) await workspaces.remove(rec.id);
  else await workspaces.putChanged(rec, { ck: true });
  return why;
}

// Made here, with only what each needs: made inside replaceWorkspace they kept every file of the chat, the phone's and the
// backup's, in memory until the whole restore was over (decision 220: a phone ran out of memory with hundreds of MB)
const undoWrite = (rest, before, back, run) => async () => {
  await workspaces.putChanged({ ...rest, files: typeof before === 'string' ? (await workspaces.get(before)).files : before }, back);
  letGo(rest.id);
  if (typeof before === 'string') await workspaces.remove(before).then(() => run.stashed.splice(run.stashed.indexOf(rest.id), 1), () => {}); // its space, for the others
};
const undoNew = (id) => async () => {
  await workspaces.remove(id);
  letGo(id);
};
const clearLater = (rec, sizes) => async () => {
  try {
    return await clearReplaced(rec, sizes);
  } finally {
    letGo(rec.id);
  }
};

/**
 * A backup's files (null: it has none) in place of a workspace's – in the database only. The chat's Linux folder is touched
 * by clear(), called when the whole backup is written: its .git and its big files are in no backup.
 * → { undo() puts back what was here, clear() takes the old files up to run.limit out of the Linux folders, ends it, and
 *     gives '' or what could not be cleared }
 */
export async function replaceWorkspace(id, files, run) {
  run.ids.add(id);
  if (saveTimers[id] && cache.has(id)) {
    // the last edits, not saved yet: undo() must have them
    notDue(id);
    await workspaces.put(cache.get(id));
  }
  const old = await workspaces.get(id);
  const linux = await linuxSide(id);
  if (!old && !files && !linux.any) return { undo: async () => {}, clear: async () => '' };
  const sizes = sizesOf(files);
  // What stays in Linux keeps being known as Linux's own, or the next sync would bring it into the chat: files the app
  // never took (over the limit of a sync) and proot's.
  const shellState = fileMap();
  for (const [p, st] of Object.entries(old?.shellState || {})) {
    if (!has(sizes, p)) (st?.b && (st.skipped || staysInLinux(p))) && (shellState[p] = { b: st.b, skipped: true });
    else if (staysInLinux(p) && sameFile(old.files?.[p], files[p])) shellState[p] = st;
    else if (st?.b?.size > run.limit) shellState[p] = { ...appOnly(sizes[p]), b: st.b }; // grown too big since the backup: each side keeps its own
  }
  keepOffLinks(sizes, shellState, linux.workLinks);
  // /phone's copy: every file in it now counts as known, so that none is sent to the phone's folder after the restore. What
  // came from the phone goes and is read again; what is only here stays
  const phoneIn = fileMap();
  const phone = [];
  for (const [p, st] of Object.entries(old?.phoneState?.in || {})) {
    if (staysInLinux(p) || throughLink(linux.phoneLinks, p)) phoneIn[p] = st;
    else if (!st.skipped) phone.push(p);
  }
  const rec = { id, shellState, restored: { at: run.at, limit: run.limit, phone } };
  if (linux.phone.size || Object.keys(phoneIn).length) rec.phoneState = { in: phoneIn, out: fileMap(Object.fromEntries(linux.phone)), ...(old?.phoneState?.uri ? { uri: old.phoneState.uri, name: old.phoneState.name } : {}) };

  // only what differs is held to put it back, and more than a little of it in the database, not in memory
  let before = fileMap();
  let size = 0;
  for (const [p, f] of Object.entries(old?.files || {})) if (!sameFile(f, files?.[p])) (before[p] = f), (size += f.data.byteLength);
  const was = Object.keys(before);
  const put = Object.keys(sizes).filter((p) => has(before, p) || !has(old?.files, p));
  const back = { put: was, del: put.filter((p) => !has(before, p)) };
  if (run.held + size > HOLD) {
    run.stashed.push(id);
    await putMark(run); // or nothing would ever find it again
    await workspaces.put({ id: undoId(id), files: before });
    before = undoId(id);
  } else run.held += size;

  const now = { ...rec, files: files || {} };
  let undo = undoNew(id);
  if (old?.stored === 'split') {
    await workspaces.putChanged(now, { put, del: was.filter((p) => !has(sizes, p)) }); // its checkpoints stay until clear()
    const { files: _f, checkpoints: _c, ...rest } = old;
    undo = undoWrite(rest, before, back, run);
  } else {
    await workspaces.put(now);
    const { files: _f, ...rest } = old || {};
    if (old) undo = undoWrite(rest, before, { ...back, ck: true }, run);
  }
  letGo(id);
  return { undo, clear: clearLater(rec, sizes) };
}

/**
 * Files of a merged backup into a workspace (decision 650): the newer one of each file stays, and a file only this phone
 * has stays too. Written at once (not after the usual pause: the app starts again right after a restore).
 */
export async function mergeWorkspace(id, files) {
  const w = await getWorkspaceById(id);
  notDue(id);
  const { workLinks } = await linuxSide(id);
  for (const [p, f] of Object.entries(files)) {
    if (w.files[p] && (f.mtime || 0) <= (w.files[p].mtime || 0)) continue;
    setKey(w.files, p, f);
    if (throughLink(workLinks, p)) (w.shellState = fileMap(w.shellState))[p] = appOnly({ size: f.data.byteLength, mtime: f.mtime || 0 }); // as in Replace
  }
  listings.delete(id);
  counted.delete(w);
  summarize(w);
  const now = snapOf(w);
  await workspaces.put(w);
  savedAs.set(w, now);
}

/** The permission bits of an entry, when they are known. */
const modeOf = (f) => (typeof f?.mode === 'number' ? { mode: f.mode & 0o777 } : {});

const sameBytes = (a, b) => !!a && !!b && a.byteLength === b.byteLength && a.every((x, i) => x === b[i]);
/**
 * What a Python run wrote, into the chat's files (decision 188). Python works on its own copy, so a file changed
 * elsewhere while it ran (Claude Code, the user, another job – brought in by a sync) would be written over silently by
 * Python's version. Such a file is a conflict, as in a sync: the newer write is the file, the other is kept beside it as
 * <name>.conflict-other.<ext>; a file Python deleted that was changed meanwhile is kept. atStart: the files (objects)
 * when the run began. → the conflicts, [{ path, kept, winner: 'python' | 'other', deleted? }]
 */
export function applyPython(w, changed, deleted, atStart) {
  const conflicts = [];
  for (const c of changed || []) {
    const mine = { data: new Uint8Array(c.data), mtime: c.mtime > 0 && c.mtime <= Date.now() + 60000 ? c.mtime : Date.now(), exec: !!c.exec, by: 'python', ...modeOf(c) };
    const cur = w.files[c.path];
    const was = atStart?.get(c.path);
    // really changed meanwhile: another file object with other bytes than at the start (a copy of the same bytes is not)
    if (cur && atStart && cur !== was && !sameBytes(cur.data, was?.data) && !sameBytes(cur.data, mine.data)) {
      const pyNewer = mine.mtime >= (cur.mtime || 0);
      const kept = conflictName(c.path, (n) => !!w.files[n]);
      setKey(w.files, kept, pyNewer ? cur : mine);
      setKey(w.files, c.path, pyNewer ? mine : cur);
      conflicts.push({ path: c.path, kept, winner: pyNewer ? 'python' : 'other' });
    } else setKey(w.files, c.path, mine);
  }
  for (const d of deleted || []) {
    const cur = w.files[d];
    if (cur && atStart && cur !== atStart.get(d) && !sameBytes(cur.data, atStart.get(d)?.data)) conflicts.push({ path: d, kept: '', winner: 'other', deleted: true });
    else delete w.files[d];
  }
  return conflicts;
}
/** The conflicts of a Python run, for its tool result. */
export const conflictText = (list) =>
  (list || [])
    .map((c) =>
      c.deleted
        ? `CONFLICT: ${c.path} was changed elsewhere while this Python ran, so its delete was not done – the file is kept`
        : `CONFLICT: ${c.path} was changed elsewhere while this Python ran – ${c.winner === 'python' ? "Python's write is newer and is the file now; the other version" : "the other write is newer and stays the file; Python's version"} is kept as ${c.kept}`,
    )
    .join('\n');

/**
 * The permission bits a write should leave behind: an explicit mode wins; an explicit exec bit adjusts
 * the old mode (or starts from 755/644 when there is none); a write that says nothing keeps what the
 * file had, so a chmod in the shell survives the next edit in the app.
 */
function nextMode(prev, opts) {
  if (typeof opts.mode === 'number') return opts.mode & 0o777;
  if (typeof opts.exec !== 'boolean') return typeof prev === 'number' ? prev & 0o777 : undefined;
  const base = typeof prev === 'number' ? prev & 0o777 : opts.exec ? 0o755 : 0o644;
  if (opts.exec === ((base & 0o111) !== 0)) return base;
  return opts.exec ? base | 0o111 : base & ~0o111;
}

export function wsPut(w, path, data, opts = {}) {
  // exact: the path is already a workspace key (the mirror's, taken from the shell's own listing). cleanPath is for
  // what a model or a person typed: it would turn the shell's workspace/a.txt into a.txt and write over that file.
  const p = opts.exact ? String(path || '') : cleanPath(path);
  if (!p) throw new Error('Invalid path');
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  // the mode (and the exec bit it implies) is part of the file. An edit that says nothing about it
  // keeps it, so rewriting a shell script from the app cannot quietly make it non-executable.
  const mode = nextMode(w.files[p]?.mode, opts);
  const exec = typeof mode === 'number' ? (mode & 0o111) !== 0 : opts.exec === undefined ? !!w.files[p]?.exec : !!opts.exec;
  setKey(w.files, p, { data: bytes, mtime: opts.mtime > 0 ? opts.mtime : Date.now(), exec, by: opts.by || 'the app', ...(typeof mode === 'number' ? { mode } : {}) });
  saveWorkspace(w);
  if (sandbox.convId === w.id) sandbox.write([{ path: p, data: bytes, exec, mtime: w.files[p].mtime, ...(typeof mode === 'number' ? { mode } : {}) }]);
  return p;
}

/**
 * A new file name for a capture under `stem`: <stem>-<n>.<ext> (or <stem>.<ext> for the first one when `bare`).
 * The number only goes up within a chat – it is kept on the workspace and is never lower than any capture
 * still there – so a picture that was moved, deleted or undone never hands its name to a different picture,
 * and an earlier result's "Saved as …" keeps meaning that picture.
 */
export function shotName(w, stem, ext = 'jpg', { bare = false } = {}) {
  const re = new RegExp('^' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:-(\\d+))?\\.(?:jpe?g|png)$');
  let top = (w.shotSeq ||= {})[stem] || 0;
  for (const p of Object.keys(w.files)) {
    const m = re.exec(p);
    if (m) top = Math.max(top, m[1] ? Number(m[1]) : 1);
  }
  let n = top + 1;
  while (w.files[n === 1 && bare ? `${stem}.${ext}` : `${stem}-${n}.${ext}`]) n++;
  w.shotSeq[stem] = n;
  return n === 1 && bare ? `${stem}.${ext}` : `${stem}-${n}.${ext}`;
}

/**
 * Decision 518: the agents' screenshots past their time, out of every chat's files. A chat not in memory is only read
 * when its listing has one. → how many were deleted
 */
export async function sweepShots(ttl, now = Date.now()) {
  if (!(ttl > 0)) return 0;
  let n = 0;
  for (const id of await workspaces.ids().catch(() => [])) {
    if (!cache.has(id) && !expiredShots(await workspaceListing(id), ttl, now).length) continue;
    const w = await getWorkspaceById(id).catch(() => null);
    if (!w) continue;
    const old = expiredShots(w.files, ttl, now);
    for (const p of old) wsDelete(w, p, { exact: true });
    if (old.length) {
      listings.delete(id);
      summarize(w);
      n += old.length;
    }
  }
  return n;
}

export function wsDelete(w, path, { exact = false } = {}) {
  const p = exact ? String(path || '') : cleanPath(path);
  delete w.files[p];
  saveWorkspace(w);
  if (sandbox.convId === w.id) sandbox.remove([p]);
}

// ---------- checkpoints: undo what an agent turn did to the files ----------
// Files are replaced, never edited in place, so a snapshot is just the old map of references.
export const snapshotFiles = (w) => ({ ...w.files });
const MAX_CHECKPOINTS = 12;
const MAX_CHECKPOINT_BYTES = 60 * 1024 * 1024;

const MAX_STEP_BYTES = 10 * 1024 * 1024;
const stepBytes = (steps) => [...new Set((steps || []).flatMap((s) => s.changes.map((c) => c.before)))].reduce((n, b) => n + (b?.data?.byteLength || 0), 0);

const checkpointBytes = (c) => stepBytes(c.steps) + c.changes.reduce((n, x) => n + (x.before?.data?.byteLength || 0), 0) + (c.phone || []).reduce((n, x) => n + (x.before?.byteLength || 0), 0);
/** What all undo points of a workspace hold. */
export const undoBytes = (w) => (w.checkpoints || []).reduce((n, c) => n + checkpointBytes(c), 0);
/** They are saved all together: how long a running reply waits between two saves of them, by their size (decision 714). */
export const undoWait = (bytes) => (bytes < 200e3 ? 0 : bytes < 4e6 ? 10000 : 60000);

/** Compare the workspace with the snapshot taken before a turn; keep what changed so it can be undone. extra.skip(path): somebody else's change. */
export function recordCheckpoint(w, before, extra = {}) {
  const changes = [];
  for (const p of new Set([...Object.keys(before), ...Object.keys(w.files)])) {
    const b = before[p] || null;
    const a = w.files[p] || null;
    if (b !== a && !extra.skip?.(p)) changes.push({ path: p, before: b, kind: !b ? 'created' : !a ? 'deleted' : 'changed' });
  }
  const phone = (extra.phone || []).filter(Boolean);
  if (!changes.length && !phone.length) return null;
  // the versions between the steps (decision 593), while they are small enough to keep
  const steps = extra.steps?.length && stepBytes(extra.steps) <= MAX_STEP_BYTES ? extra.steps : null;
  const ck = { id: extra.id || 'ck_' + Math.random().toString(36).slice(2, 10), at: Date.now(), changes, ...(steps ? { steps } : {}), ...(phone.length ? { phone, folder: extra.folder || null } : {}) };
  w.checkpoints = [ck, ...(w.checkpoints || [])];
  let bytes = 0;
  w.checkpoints = w.checkpoints.filter((c, i) => {
    bytes += checkpointBytes(c);
    return i < MAX_CHECKPOINTS && (i === 0 || bytes <= MAX_CHECKPOINT_BYTES);
  });
  saveWorkspace(w);
  return ck;
}

/** Put every file of that turn back as it was before. Returns { restored, removed } or null if the checkpoint is gone. */
/**
 * Everything the checkpoints still remember, as one set of changes: for each file, how it was before the OLDEST
 * checkpoint that touched it, against how it is now. → [{ path, before, kind }] (unchanged files left out)
 */
export function sessionChanges(w) {
  const first = new Map();
  for (const ck of [...(w.checkpoints || [])].reverse()) for (const c of ck.changes) if (!first.has(c.path)) first.set(c.path, c.before || null);
  const out = [];
  for (const [path, before] of first) {
    const now = w.files[path] || null;
    if (!before && !now) continue; // made and deleted again
    if (before && now && before.data.byteLength === now.data.byteLength && before.data.every((b, i) => b === now.data[i])) continue; // back to how it was
    out.push({ path, before, kind: !before ? 'created' : !now ? 'deleted' : 'changed' });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * keepPhone: the phone-folder changes of that turn are not being put back now, so what was there before stays with the
 * checkpoint, to be undone later (decision 603: a rewind threw it away). → also { phoneKept: true } then
 */
export function undoCheckpoint(w, id, { keepPhone = false } = {}) {
  const ck = (w.checkpoints || []).find((c) => c.id === id);
  if (!ck) return null;
  let restored = 0;
  let removed = 0;
  const write = [];
  const gone = [];
  for (const c of ck.changes) {
    if (c.before) {
      setKey(w.files, c.path, c.before);
      write.push({ path: c.path, data: c.before.data, exec: !!c.before.exec, ...modeOf(c.before) });
      restored++;
    } else {
      delete w.files[c.path];
      gone.push(c.path);
      removed++;
    }
  }
  const phone = ck.phone || [];
  const phoneKept = keepPhone && phone.length > 0;
  if (phoneKept) {
    ck.changes = []; // these are undone now
    delete ck.steps;
  } else w.checkpoints = w.checkpoints.filter((c) => c.id !== id);
  saveWorkspace(w);
  if (sandbox.convId === w.id) {
    if (write.length) sandbox.write(write);
    if (gone.length) sandbox.remove(gone);
  }
  return { restored, removed, phone, folder: ck.folder || null, ...(phoneKept ? { phoneKept } : {}) };
}

/** What a phone-folder change left behind cannot be put back: a file too big to be kept, replaced or deleted. */
const phoneTooBig = (x) => !x.before && x.kind !== 'new';
/** The phone-folder files these checkpoints changed, by name. → { paths, tooBig } (tooBig: those that cannot be put back) */
export function phoneChangesOf(w, ids) {
  const list = (w?.checkpoints || []).filter((c) => ids.includes(c.id)).flatMap((c) => c.phone || []);
  return { paths: [...new Set(list.map((x) => x.path))], tooBig: [...new Set(list.filter(phoneTooBig).map((x) => x.path))] };
}
/**
 * Put the phone-folder files of an undone checkpoint back, the newest change first. write(folder, path, bytes) and
 * remove(folder, path) are the phone folder's. x.at: the folder that change was made in (another one may be linked since). → { done, left: the changes that could not be (too big, folder gone) }
 */
export async function putPhoneBack({ phone = [], folder = null } = {}, { write, remove }) {
  let done = 0;
  const left = [];
  for (const x of [...phone].reverse()) {
    try {
      const at = x.at || folder;
      if (!at || phoneTooBig(x)) throw new Error('cannot be put back');
      if (x.before) await write(at, x.path, x.before);
      else await remove(at, x.path);
      done++;
    } catch {
      left.push(x.path); // the folder may be gone
    }
  }
  return { done, left };
}

/** Add phone-folder changes (applied after the turn, e.g. once the user accepted them) to a checkpoint, creating one if the turn changed no workspace files. */
export function addPhoneLog(w, ckId, entries, folder) {
  let ck = (w.checkpoints || []).find((c) => c.id === ckId);
  if (!ck) {
    ck = { id: 'ck_' + Math.random().toString(36).slice(2, 10), at: Date.now(), changes: [] };
    w.checkpoints = [ck, ...(w.checkpoints || [])].slice(0, MAX_CHECKPOINTS);
  }
  ck.phone = [...(ck.phone || []), ...entries];
  ck.folder = folder || ck.folder || null;
  saveWorkspace(w);
  return ck;
}

export const wsList = (w) => Object.entries(w.files).map(([path, f]) => ({ path, size: f.data.byteLength, mtime: f.mtime }));

export function looksText(bytes) {
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return false;
  return true;
}
export const bytesToText = (b) => dec.decode(b);

// ---------- Python sandbox (one worker, bound to one chat at a time) ----------
class PySandbox {
  constructor() {
    this.worker = null;
    this.convId = null;
    this.ready = null;
    this.giveUp = null; // ends the wait for a worker that is loading
    this.pending = new Map();
    this.onStatus = null;
    // one run at a time: the worker holds one chat's files, and switching chats restarts it – a second chat's run
    // used to kill the first one mid-way. Runs wait their turn; Stop cancels only the run(s) of its own chat.
    this.queue = Promise.resolve();
    this.jobs = new Set();
    this.busyWith = null;
  }

  async ensure(w) {
    if (this.worker && this.convId === w.id) return this.ready;
    this.kill();
    this.convId = w.id;
    this.worker = new Worker('py-worker.js', { type: 'module' });
    this.ready = new Promise((resolve, reject) => {
      this.giveUp = reject;
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') resolve();
        else if (m.type === 'fatal') reject(new Error(m.error));
        else if (m.type === 'status') this.onStatus?.(m.text);
        else if (m.type === 'wrote' || m.type === 'gone') this.pending.get(m.id)?.live?.(m);
        else if (m.type === 'result') {
          const p = this.pending.get(m.id);
          if (p) {
            this.pending.delete(m.id);
            p.resolve(m);
          }
        }
      };
      this.worker.onerror = (e) => reject(new Error(e.message || 'Python failed to start'));
    });
    const files = Object.entries(w.files).map(([path, f]) => ({ path, data: f.data, exec: !!f.exec, ...modeOf(f), ...(f.mtime ? { mtime: f.mtime } : {}) }));
    this.worker.postMessage({ type: 'init', indexURL: PYODIDE_URL, files });
    return this.ready;
  }

  write(files) {
    this.worker?.postMessage({ type: 'write', files });
  }

  remove(paths) {
    this.worker?.postMessage({ type: 'delete', paths });
  }

  /**
   * Run code in the workspace, after any run already going. owner: the chat (for cancel); signal: stops this run (a
   * cancelled ask_model job). Rejects on timeout or Stop – keeping the files the run had finished writing until then
   * (decision 183): the error's `kept` lists them.
   */
  run(w, code, { timeoutMs = 120000, onStatus, owner = null, signal = null } = {}) {
    const job = { owner, cancelled: false, stop: null };
    this.jobs.add(job);
    const onAbort = () => {
      job.cancelled = true;
      job.stop?.();
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    if (this.busyWith && this.busyWith !== owner) onStatus?.('waiting for Python (it is busy in another chat)…');
    const p = this.queue.then(() => {
      if (job.cancelled) throw new Error('Stopped');
      this.busyWith = owner;
      return this._run(w, code, { timeoutMs, onStatus }, job);
    });
    this.queue = p.catch(() => {});
    p.finally(() => {
      signal?.removeEventListener('abort', onAbort);
      this.jobs.delete(job);
      if (!this.jobs.size) this.busyWith = null;
    }).catch(() => {});
    return p;
  }

  /** Stop the runs of one chat (all runs when owner is left out). */
  cancel(owner) {
    for (const j of this.jobs)
      if (owner == null || j.owner === owner) {
        j.cancelled = true;
        j.stop?.();
      }
  }

  async _run(w, code, { timeoutMs, onStatus }, job) {
    this.onStatus = onStatus;
    job.stop = () => this.kill(); // while Python is still loading: Stop ends the wait too
    try {
      await this.ensure(w);
    } catch (e) {
      this.kill(); // one that did not start (no network) is not kept: the next run starts it again (decision 714)
      throw job.cancelled ? new Error('Stopped') : e;
    }
    const id = Math.random().toString(36).slice(2);
    if (job.cancelled) throw new Error('Stopped');
    // what the run has finished writing so far (the worker sends it as it goes): kept if the run is stopped
    const wrote = new Map(); // path -> file, or null when it deleted the file
    const atStart = new Map(Object.entries(w.files)); // what the files were when it began (a change since is someone else's)
    const keep = () => {
      const changed = [...wrote].filter(([, c]) => c).map(([, c]) => c);
      const deleted = [...wrote].filter(([, c]) => !c).map(([p]) => p);
      const conflicts = applyPython(w, changed, deleted, atStart);
      this.resync(w, conflicts);
      if (wrote.size) saveWorkspace(w);
      return [...[...wrote].map(([path, c]) => (c ? path : `${path} (deleted)`)), ...conflicts.map((c) => `${c.path} (CONFLICT – the other version is kept as ${c.kept || c.path})`)];
    };
    const stopped = (msg) => {
      const kept = keep();
      return Object.assign(new Error(msg + (kept.length ? ` It had already written ${kept.length} file${kept.length === 1 ? '' : 's'}, kept: ${kept.slice(0, 20).join(', ')}${kept.length > 20 ? ', …' : ''}.` : ' It had not finished writing any file yet.')), { kept });
    };
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        this.kill();
        reject(stopped(`Timed out after ${Math.round(timeoutMs / 1000)}s (the sandbox was restarted).`));
      }, timeoutMs);
      this.pending.set(id, {
        live: (m) => wrote.set(m.path, m.type === 'wrote' ? m : null),
        resolve: (m) => {
          clearTimeout(t);
          // sync changes back into the workspace
          m.conflicts = applyPython(w, m.changed, m.deleted, atStart);
          this.resync(w, m.conflicts);
          if ((m.changed || []).length || (m.deleted || []).length) saveWorkspace(w);
          resolve(m);
        },
      });
      job.stop = () => {
        clearTimeout(t);
        this.pending.delete(id);
        this.kill();
        reject(stopped('Stopped: the Python run was ended mid-way.'));
      };
      this.worker.postMessage({ type: 'run', id, code });
    });
  }

  /** After a conflict, Python's own copy of those files is put back in line with the chat's (the file and the kept one). */
  resync(w, conflicts) {
    if (!conflicts?.length || this.convId !== w.id) return;
    const files = [];
    for (const c of conflicts)
      for (const p of [c.path, c.kept]) {
        const f = p && w.files[p];
        if (f) files.push({ path: p, data: f.data, exec: !!f.exec, ...modeOf(f), ...(f.mtime ? { mtime: f.mtime } : {}) });
      }
    if (files.length) this.write(files);
  }

  kill() {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.convId = null;
    this.ready = null;
    this.giveUp?.(new Error('Sandbox restarted')); // whoever waits for it to load (no effect once it has)
    for (const p of this.pending.values()) p.resolve({ error: 'Sandbox restarted', stdout: '', stderr: '', changed: [], deleted: [] });
    this.pending.clear();
  }
}

export const sandbox = new PySandbox();
