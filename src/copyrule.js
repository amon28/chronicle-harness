// The second copy of the chats (decision 758): the names of its files, what may be in it, and when. Only the deciding part, for secondcopy.js.
import { evictRisk } from './evictrule.js';

const MB = 1 << 20;
/** The whole copy is never bigger. (Words pack to about a third: enough for some 800 MB of them.) */
export const LIMIT = 300 * MB;
/** Nothing is added when less than this would be left: twice what the app's own database stops at (freeroom.js). */
export const LEAST = 96 * MB;
/** One file is never bigger: it goes over the bridge to Android as one text (32 MB of it), and with twice that Java has no memory left and the app is ended (decision 35). */
export const ONE = 24 * MB;
/** The pictures you attach, and those tools show the model, are inside the messages. They are in a file of their own beside the chat's words (decision 761): the newest of a chat up to this much of them, and of all chats, the newest first, this much. */
export const PICS = 4 * MB;
export const PHOTOS = 64 * MB;
/** …for this in the place of each: a grey square, so that the message is one with a picture still. */
export const GONE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAAAAABWESUoAAAAFklEQVR42mPYQAAwjCoYVTCqYKQqAABZNMAfIHkEegAAAABJRU5ErkJggg==';
/** A picture's address and nothing else. (Words that only begin with one were cut at a quote in them, and the whole chat was damaged) */
const PIC = /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*$/;
/** The JSON of a message without the pictures in it. put: what stands in the place of one. → { text, bytes: how much of them there was } */
export function noPics(json, put = () => GONE) {
  let text = '', from = 0, bytes = 0;
  for (let i = 0; (i = json.indexOf('"data:image/', i)) >= 0; ) {
    const end = json.indexOf('"', i + 1);
    if (json[i - 1] === '\\' || end - i < 4096 || json[end + 1] === ':' || !PIC.test(json.slice(i + 1, end))) {
      i = Math.max(end, i + 1); // (words about such an address, a small one, or a name)
      continue;
    }
    text += json.slice(from, i + 1) + put(json.slice(i + 1, end));
    bytes += end - i;
    i = from = end;
  }
  return { text: text + json.slice(from), bytes };
}
/** A name for a text, the same for the same one (cyrb53: 53 bits, and the length). */
export function nameOf(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}
/** What stands in a chat's words for a picture; the picture is once in its photos' file, however often it is in the chat. */
export const refOf = (url) => `ocm-pic:${nameOf(url).toString(36)}-${url.length.toString(36)}`;
/** Which of a chat's pictures go along: the newest, up to PICS. found: Map ref → picture, the oldest first. → { stamp: which they are (0: none), pics } */
export function somePics(found) {
  const pics = {};
  let sum = 0;
  for (const [ref, url] of [...found].reverse()) if (sum + url.length <= PICS) (pics[ref] = url), (sum += url.length);
  const refs = Object.keys(pics);
  return { stamp: refs.length ? nameOf(refs.join()) || 1 : 0, pics };
}
/** The pictures back in their places. refs: those the words have; one that is not in pics is a grey square. → how many are missing */
export function putPics(value, refs, pics) {
  const mine = new Set(refs);
  let missing = 0;
  const fill = (v) => {
    if (typeof v === 'string') return !v.startsWith('ocm-pic:') || !mine.has(v) ? v : pics[v] || (missing++, GONE);
    if (v instanceof Map) for (const [k, x] of v) v.set(k, fill(x));
    else if (v instanceof Set) {
      const all = [...v].map(fill);
      v.clear();
      for (const x of all) v.add(x);
    } else if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) for (const k of Object.keys(v)) v[k] = fill(v[k]);
    return v;
  };
  fill(value);
  return missing;
}
/** The chat of the copy takes the place of an older one: the pictures it left out stay as they are there (the same message: its time, else its place). */
export function keepPics(now, old) {
  const fill = (a, b) => {
    if (a === GONE) return typeof b === 'string' && b.startsWith('data:image/') ? b : a;
    if (a && b && typeof a === 'object' && typeof b === 'object' && !ArrayBuffer.isView(a)) for (const k of Object.keys(a)) a[k] = fill(a[k], b[k]);
    return a;
  };
  return Array.isArray(now) && Array.isArray(old) ? now.map((m, i) => fill(m, m?.at ? old.find((o) => o?.at === m.at && o.role === m.role) : old[i])) : now;
}
/** A chat packed to more than this comes back after all others and the settings. */
export const BIG = 8 * MB;
/** What waits longer than this to go in: the copy is no longer said to have everything (secondcopy.js, copyGood). */
export const LATE = 15 * 60000;
/** A picture of a character is not added when the copy would come this near to being the reason of a deletion. */
const NEAR = 64 * MB;

// key in the database's marks ("cp:" + key) ↔ file "<kind>.<id>.<stamp>": one file for each, the stamp in the name tells old from new without reading it
const KINDS = { chat: 'c', pics: 'p', art: 'a', asr: 't', settings: 's' }; // (the "stamp" of a chat's photos says which they are, not when)
const NAMES = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v, k]));
const enc = (id) => encodeURIComponent(id).replace(/[.*'()!~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
/** "chat:<id>" → "c.<id>", what all files of it begin with (before the next dot); '' for one that cannot be a file name. */
export function fileKey(key) {
  const i = key.indexOf(':');
  const kind = KINDS[i < 0 ? key : key.slice(0, i)];
  if (!kind) return '';
  const id = i < 0 ? '' : enc(key.slice(i + 1));
  return id.length > 180 ? '' : `${kind}.${id}`;
}
export const fileName = (key, stamp) => `${fileKey(key)}.${Math.max(0, stamp).toString(36)}`;
/** → { key, stamp }, or null for a file that is not one of these */
export function readName(name) {
  const m = /^([a-z])\.([^.]*)\.([0-9a-z]+)$/.exec(name);
  if (!m || !NAMES[m[1]]) return null;
  try {
    return { key: m[1] === KINDS.settings ? 'settings' : `${NAMES[m[1]]}:${decodeURIComponent(m[2])}`, stamp: parseInt(m[3], 36) };
  } catch {
    return null;
  }
}
/** Is this record of the database in the copy? kv: its key in KV_STORE. */
export const inCopy = (kv) => /^(settings$|art:|asr:)/.test(kv);
const isArt = (key) => key.startsWith('art:');
export const isPics = (key) => key.startsWith('pics:');
/** "chat:<id>" ↔ "pics:<id>" */
export const picsOf = (key) => 'pics:' + key.slice(5);
export const chatOf = (key) => (isPics(key) ? 'chat:' + key.slice(5) : key);
/** A chat goes with its photos. */
export const withPics = (keys) => keys.flatMap((k) => (k.startsWith('chat:') ? [k, picsOf(k)] : [k]));

/** How long after a change it is written: it waits for a pause, and a big one longer, so that at most about 50 KB a second go to the flash. */
export const waitFor = (key, size = 0) => (key === 'settings' ? 45000 : 15000) + Math.min(240000, size / 50);
/** …but not longer than this after the first change that is not in it yet. */
export const MOST_WAIT = 5 * 60000;

/**
 * Compares the files with the database. files: Map key → { stamp, size }; have: Set of the keys in the database; marks: Map key → stamp of the last
 * change (-1: deleted by you; none: never changed since the copy exists); allGone: all chats were deleted then.
 * installed: when Android installed the app last. whole: the same, noted in the database when all of the copy had last been in it; none: a new database.
 * Do the two differ, another version of the app may have been here that leaves no marks: what is not in this database any more was deleted there.
 * → write: not, or not as they are, in the copy; drop: deleted, but still in it; lost: in the copy, not in the database, and nobody deleted them;
 *   check: chats whose file may be the newer one (one of a backup is in a new database; or the phone went off before the last save was on the disk).
 */
export function compare({ files, have, marks, allGone = 0, whole = 0, installed = 0 }) {
  const out = { write: [], drop: [], lost: [], check: [] };
  const other = !!whole && !!installed && whole !== installed;
  for (const key of have) {
    const [f, mark] = [files.get(key)?.stamp, marks.get(key) || 0];
    if ((f === mark && !other) || !fileKey(key)) continue;
    out.write.push(key);
    if (key.startsWith('chat:') && (f > mark || (!whole && f != null && f !== mark))) out.check.push(key);
  }
  for (const [key, f] of files) if (!have.has(key) && !isPics(key)) ((other && key !== 'settings') || marks.get(key) < 0 || (key.startsWith('chat:') && allGone && f.stamp <= allGone) ? out.drop : out.lost).push(key);
  const gone = new Set(out.drop);
  for (const key of files.keys()) if (isPics(key) && (gone.has(chatOf(key)) || !files.has(chatOf(key)))) out.drop.push(key); // (photos without their chat's words)
  return out;
}

/** What goes first: settings (characters, lorebooks, memories), then the chats' words, the newest first, then the rest; their photos last. newest: key → when. */
const rank = (k) => (k === 'settings' ? 0 : k.startsWith('chat:') ? 1 : isPics(k) ? 4 : isArt(k) ? 3 : 2);
export const before = (newest) => (a, b) => rank(a) - rank(b) || (newest(b) || 0) - (newest(a) || 0);
export const inOrder = (keys, newest) => [...keys].sort(before(newest));
/** Only the first of them (2,000 chats were sorted again for each one written: 3 s of the page's time in all, now 0.4). */
export const firstOf = (keys, newest) => keys.reduce((a, b) => (a === undefined || before(newest)(b, a) < 0 ? b : a), undefined);

/**
 * May this one be written, and what must go for it? The words come first: for them the photos in chats go, those of the oldest chat first, then pictures of
 * characters, then the oldest chats. The photos of all chats have a limit of their own too (PHOTOS).
 * → { ok, drop: [keys] }. room: { used, free, total } as Chromium counts (evictrule.js).
 */
export function fits(key, size, files, newest, room = {}) {
  let sum = size, photos = size;
  for (const [k, f] of files) if (k !== key) (sum += f.size), isPics(k) && (photos += f.size);
  const much = () => sum > LIMIT || (isPics(key) && photos > PHOTOS);
  const drop = [];
  if (much()) {
    const last = inOrder([...files.keys()].filter((k) => k !== key), newest).reverse();
    const mine = inOrder([...last, key], newest).indexOf(key);
    for (const k of last.slice(0, last.length - mine)) {
      if (!much()) break;
      sum -= files.get(k).size;
      photos -= files.get(k).size; // (behind photos are only photos)
      drop.push(k);
    }
  }
  if (much()) return { ok: false, drop: [] };
  if (isPic(key) && tooNear({ ...room, free: (room.free || 0) - size - NEAR }, picsIn(files) + size + NEAR)) return { ok: false, drop: [] };
  return { ok: true, drop };
}
/** Less than LITTLE is left for it, were all that goes before it does to go: a chat or a picture that is not in the copy is not read and packed for that at each start. */
const LITTLE = 256 * 1024;
export function noPlace(key, files, newest) {
  let [all, stays] = [LIMIT, LIMIT];
  for (const [k, f] of files) if (k !== key) all -= f.size;
  if (all >= LITTLE) return false; // (the sum below looks up when each chat was used)
  const first = before(newest);
  for (const [k, f] of files) if (k !== key && first(k, key) <= 0) stays -= f.size;
  return stays < LITTLE;
}
const isPic = (key) => isArt(key) || isPics(key);
const picsIn = (files) => [...files].reduce((n, [k, f]) => n + (isPic(k) ? f.size : 0), 0);
/** Chromium would delete the database, and would not without these bytes. */
const tooNear = (room, bytes) => {
  if (!(room.free > 0)) return false;
  const r = evictRisk(room);
  return r.danger && r.short <= bytes;
};
/** The pictures that go because the database would be deleted only for their sake: photos in chats, then those of characters. The words stay: they are what the copy is for. */
export function shed(files, room, newest = () => 0) {
  if (!tooNear(room, picsIn(files))) return [];
  let { short } = evictRisk(room);
  const out = [];
  const photos = inOrder([...files.keys()].filter(isPics), newest).reverse();
  for (const k of [...photos, ...[...files.keys()].filter(isArt)]) if (short > 0) out.push(k), (short -= files.get(k).size);
  return out;
}

/** What is in the copy, for the Storage page. files: Map key → { size }; never: Map key → 'full' | 'big', what is not in it; now: it is being written; mb: bytes → words. */
export function copyLine(files, never, good, mb, now = false) {
  const sum = { chat: 0, pics: 0, art: 0, asr: 0, settings: 0 };
  for (const [k, f] of files) sum[k.split(':')[0]] += f.size;
  const parts = [['words of the chats', 'chat'], ['photos in them', 'pics'], ['characters’ pictures', 'art'], ['transcripts', 'asr'], ['settings', 'settings']].filter(([, k]) => sum[k]).map(([t, k]) => `${t} ${mb(sum[k])}`);
  const out = (kind, why) => [...never].filter(([k, w]) => k.startsWith(kind) && w === why).length;
  const [old, big, art] = [out('chat:', 'full'), out('chat:', 'big'), out('art:', 'full')];
  const some = (n, one, more) => (n === 1 ? one : more.replace('#', n));
  return [
    parts.length && `The copy: ${parts.join(', ')}.`,
    old && `It is full (${mb(LIMIT)}): ${some(old, '1 of the chats you used longest ago is', '# of the chats you used longest ago are')} not in it.`,
    big && `${some(big, '1 chat is', '# chats are')} too big for it.`,
    art && `There is no place in it for ${some(art, '1 character’s picture', '# pictures of characters')}.`,
    good === false && !old && !big && (now ? 'The copy is being brought up to date.' : 'The copy is not up to date: too little room, or Android gives no answer.'),
  ].filter(Boolean).join(' ');
}
