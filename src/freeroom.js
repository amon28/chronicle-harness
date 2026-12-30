// How much room the phone has, asked of Android (decision 751). When the disk is full to the last byte while Chromium tidies up its
// database, it takes the unfinished file for damage and throws the whole database away: all chats, settings and files. So the app
// stops saving a little before that. A number that is not known (0, an error, the browser) never stops anything.
import { Capacitor, registerPlugin } from '@capacitor/core';

const MB = 1 << 20;
export const FLOOR = 48 * MB; // measured: with 120 to 450 MB of small records Chromium takes up to 37 MB for a moment while it tidies up
const LEAST = 8 * MB;
/** For the settings (your characters, lorebooks, memories) and the characters' pictures: one record each, nearly always a file of its own beside the small records, so writing it moves none of those (decision 755). */
export const FEW = 20 * MB;
const native = Capacitor.isNativePlatform() ? registerPlugin('ModelStore') : null;
const plugin = () => globalThis.__ocmModelStore || native;

let size = 0;
/** How big the storage is that the app's data is on; 0: not known (decision 759). */
export const storageSize = () => size;
/** Free room on the phone in bytes, where the app's data is; 0 when it is not known. */
export async function freeSpace(ms = 3000) {
  const p = plugin();
  if (!p) return 0;
  let timer;
  try {
    const d = await Promise.race([p.free ? p.free() : p.device?.(), new Promise((r) => (timer = setTimeout(r, ms)))]);
    if (d?.totalBytes > 0) size = d.totalBytes;
    return d?.freeBytes > 0 ? d.freeBytes : d?.freeBytes === 0 ? 1 : 0; // (none at all is known: 1. Android says -1 when it does not know)
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

/** About how many bytes a chat (or any plain object) takes: the length of its texts. Nothing is copied for it. */
export const weight = (v) => (typeof v === 'string' ? v.length : v && typeof v === 'object' ? (v.byteLength ?? (v instanceof Blob ? v.size : null) ?? Object.values(v).reduce((n, x) => n + 8 + weight(x), 0)) : 0);

// 'torn': a save met a phone without a byte left; 'low': that may have happened unseen. Kept over a start, till store.js has seen to it (decision 756).
const TORN = 'ocm_logtorn';
let noted = null;
/** fn: notes 'low' in the database too. localStorage reaches the disk seconds later, and the app may be closed by then. */
export const onLow = (fn) => void (noted = fn);
export function torn(set, note = true) {
  try {
    const was = localStorage.getItem(TORN) || '';
    if (set == null || set === was || (set === 'low' && was)) return was;
    if (set === 'low' && note) noted?.();
    if (set) localStorage.setItem(TORN, set);
    else localStorage.removeItem(TORN);
    return set;
  } catch {
    return ''; // (a worker)
  }
}

/** Others can write that in 2 seconds, and the app be closed then. */
export const LOW = 400 * MB;
let floor = FLOOR;
/** While a restore runs, which looks at the room itself (restoreroom.js), and until the start that follows. */
export const easier = () => void (floor = LEAST);
let left = 0; // as it was when last asked, less what was written since
let asked = -Infinity;
let asking = null;
let again = null;
let falls = 0; // how fast others fill the phone, in bytes a millisecond
let refused = 0; // something was not saved for want of room since it was last tried again: how much it wanted there to be (0: nothing)
const looks = [];
/** fn(free): each time Android was asked, 0 when it did not say (decision 759). */
export const onLook = (fn) => void looks.push(fn);
const ask = () =>
  (asking ||= freeSpace().then((n) => {
    const at = Date.now();
    falls = left && n && at > asked ? Math.max(0, left - n - FLOOR) / Math.max(1000, at - asked) : 0;
    [left, asked, asking] = [n, at, null];
    if (left && left < LOW) torn('low');
    if (refused && floor === FLOOR && left > refused + 4 * MB) saveAgain(); // (not while a restore runs)
    next();
    for (const fn of looks) fn(left);
  }));
// Asked again by itself while the app is on the screen: else the first save after a quiet hour went by the number of an hour ago.
// Out of sight only while something waits for room. Not known for once (Android did not answer in time): again too, while the database waits for it. The less there is the sooner: a video or a download writes 100 MB a second.
const next = () => {
  clearTimeout(again);
  const { document = {} } = globalThis;
  if ((left || first) && plugin() && (refused || !document.hidden)) again = setTimeout(ask, Math.max(document.hidden ? 15000 : 2000, Math.min(10000, left / (200 * 1048.576))));
};
/** Nearly full, as far as is known. */
export const roomLow = () => !!left && left < FLOOR;
export const lookAtRoom = () => void (plugin() && ask());
globalThis.document?.addEventListener?.('visibilitychange', () => !document.hidden && lookAtRoom());

const waiting = [];
/** fn: saves what could not be saved while the phone was full. Called once there is room, one after another in the order they were given here. last: after all the others, and only when all of it is saved. */
export const onRoom = (fn, last = false) => void waiting.push({ fn, last });
let first = null;
let deletes = false; // they go on meanwhile
export const FIRST = FLOOR; // what `first` needs: no more than the saving of chats does. (80 MB at first: a phone that stayed at 60 MB saved nothing at all for days, though there was room)
/** Something that must be done with the database before anything is written to it again (store.js, decision 756), once there is room. fn: → done? canDelete: it is only likely, and what is deleted may make that room. */
export function beforeAll(fn, canDelete = false) {
  [first, deletes] = [fn, canDelete];
  refused = refused ? Math.min(refused, FIRST) : FIRST;
  if (plugin()) ask();
}
/** …till then nothing is, mostly not even a delete. early: asked for before the database was open, so noRoom did not know yet that something waits. */
export const waitsForRoom = (early) => (first && (early || !deletes) ? noPlace() : null);
const noPlace = () => Promise.reject(Object.assign(new Error(`the phone's storage is full (${Math.floor(left / MB)} MB free)`), { name: 'QuotaExceededError', full: true }));
/** Is that still to be done? A restore must not begin then: it could delete, and not write. */
export const firstWaits = () => !!first;
let running = null;
const saveAgain = () =>
  (running ||= (async () => {
    refused = 0;
    // (asked anew: the number may be one of just before the phone was full)
    const opened = !first || ((await freeSpace()) > FIRST && (await Promise.resolve().then(first).catch(() => false)));
    if (opened) first = null;
    else refused = FIRST;
    for (const { fn, last } of [...waiting].sort((a, b) => a.last - b.last)) if (opened && (!last || !refused)) await Promise.resolve().then(fn).catch((e) => console.warn('saving again', e));
    running = null;
    next();
  })());
/** Now, before the app starts again by itself: what waits for room is in this page only (decision 755). */
export const saveWaiting = () => saveAgain();

/**
 * Before each save of the app's database: null, or a rejected promise when the phone is too full for it. It does not wait for Android
 * (a save would come later, and in another order): the number is at most a few seconds old.
 * size: how many bytes, or a function that gives them, asked only when it matters. small: for the few bytes that go on a little longer; or how much must be left after this one (FEW).
 * instead: it takes the place of one about as big, so the room is there again afterwards.
 */
export function noRoom(bytes = 0, small = false, instead = false) {
  if (!plugin()) return null;
  if (first) return noPlace();
  if (Date.now() - asked > (left > 2048 * MB ? 20000 : 1000)) ask();
  const size = typeof bytes === 'number' ? bytes : left && left < 200 * MB ? bytes() : 0;
  const least = small === true ? LEAST : Math.min(floor, small || floor);
  if (left && left - size - (floor === FLOOR && small !== true ? 5000 * falls : 0) < least) {
    if (small !== true) refused = Math.min(refused || Infinity, small ? least + size : least);
    return noPlace();
  }
  if (left && !instead) left = Math.max(1, left - size);
  return null;
}
