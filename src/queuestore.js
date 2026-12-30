// Your words that wait for a running reply (queued, or steered in and not taken yet), kept for when the app is closed
// meanwhile. Nothing is ever sent from here: at the next start they go into the draft of their chat (engine.js,
// restoreDraft), so words kept twice are only words in a box, never a second message.
import { DB_NAME, KV_STORE } from './dbnames.js';
import { noRoom, onRoom } from './freeroom.js';
const KEY = 'ocm_queues';

// ---------- on the disk at once ----------
// The browser engine writes localStorage to the disk seconds late: with the app killed, the words queued last were gone,
// and words already sent were a draft again. IndexedDB is written at once, so the drafts and the waiting words are there
// too, as one record; at the start the newer of the two counts. It also takes what a full localStorage does not.
const KEYS = ['ocm_draft', 'ocm_chatstate', 'ocm_skilldrafts', KEY, 'ocm_sides', 'ocm_onlyhere', 'ocm_formdrafts', 'ocm_moved', 'ocm_boxnote']; // (ocm_sides: which chat is open on each side, decision 750; ocm_onlyhere: chatlist.js, 755)
const STAMP = 'ocm_words_at'; // when localStorage last changed; the record in the database has the same number
const RECORD = 'unsent';
const held = new Map(); // what localStorage did not take (it is full)
let db = null;
let opened = false; // the last start's words are read: from then on they are written
let takes = false; // the database took the last ones
let at = 0;
let due = false;
let before = Promise.resolve();

/** A stored value ('ocm_draft'…), or null. */
export const readWords = (key) => (held.has(key) ? held.get(key) : localStorage.getItem(key));
function put(key, value) {
  held.delete(key);
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    held.set(key, value);
  }
}
/** Store a value (null: remove it). → false when it is kept only until the app closes. */
export function writeWords(key, value) {
  if (value !== readWords(key)) {
    put(key, value);
    if (opened) changed();
  }
  return !held.has(key) || takes;
}
function changed() {
  at = Math.max(Date.now(), at + 1);
  try {
    if (held.size && takes) localStorage.removeItem(STAMP); // the database has more: it counts at the next start
    else localStorage.setItem(STAMP, at);
  } catch {
    localStorage.removeItem(STAMP);
  }
  if (db && !due) written = toDisk();
}
let written = Promise.resolve();
/** → true once the words as they are now are in the database. */
export const wordsKept = () => written.then(() => takes && !!db);
async function toDisk() {
  due = true;
  let waited;
  do await (waited = before);
  while (waited !== before);
  due = false;
  try {
    await noRoom(0, true); // (nearly no byte left: localStorage alone, decision 751)
    await new Promise((res, rej) => {
      const t = db.transaction(KV_STORE, 'readwrite');
      t.objectStore(KV_STORE).put({ at, ...Object.fromEntries(KEYS.map((k) => [k, readWords(k)])) }, RECORD);
      t.oncomplete = res;
      t.onerror = t.onabort = () => rej(t.error);
    });
    takes = true;
  } catch {
    takes = false;
  }
}
/** Words that go into a chat leave the disk only after this (the saving of that chat): they are always in one of the two. */
export function wordsAfter(saving) {
  before = Promise.allSettled([before, saving]);
}
async function connect() {
  db = await new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME);
    r.onupgradeneeded = () => r.transaction.abort(); // (the app makes its database, not this)
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  db.onversionchange = () => (db.close(), (db = null));
  db.onclose = () => (db = null);
}
// closed by Chromium: opened again after the app's own (store.js, decision 756)
onRoom(async () => {
  if (!opened || db) return;
  await connect();
  changed();
});
/** At the start, once the app has opened its database: the words as they were when it was closed or killed. */
export async function openWords() {
  try {
    await connect();
    const rec = await new Promise((res, rej) => {
      const r = db.transaction(KV_STORE).objectStore(KV_STORE).get(RECORD);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    takes = true;
    at = Math.max(Number(localStorage.getItem(STAMP)) || 0, rec?.at || 0);
    if (rec && rec.at > (Number(localStorage.getItem(STAMP)) || 0)) for (const k of KEYS) put(k, rec[k] ?? null);
  } catch {
    takes = false; // localStorage alone, as before
  }
  opened = true;
  changed();
}

function load() {
  try {
    return JSON.parse(readWords(KEY) || '{}') || {};
  } catch {
    return {};
  }
}
/**
 * What is kept of a waiting message: { text, files?: names, edit?: { index, at } } – or null when it is not yours (the
 * app's own, a scheduled task). own: your words, where the text was translated.
 */
export function toKeep(it) {
  if (it.fromApp || it.scheduled || it.button) return null;
  const text = it.own ?? it.text ?? '';
  const files = it.files || (it.pending || []).map((a) => a.name || (a.kind === 'image' ? 'a picture' : 'a file'));
  if (!text.trim() && !files.length) return null;
  return { text, ...(files.length ? { files } : {}), ...(it.edit ? { edit: { index: it.edit.index, at: it.edit.msg ? it.edit.msg.at : it.edit.at } } : {}) };
}
/** All that waits in a chat, in the order it would go out. Nothing: the chat is forgotten here. → stored? */
export function keepWaiting(id, items) {
  const all = load();
  const list = items.map(toKeep).filter(Boolean);
  if (JSON.stringify(all[id] || []) === JSON.stringify(list)) return true;
  if (list.length) all[id] = list;
  else delete all[id];
  return writeWords(KEY, Object.keys(all).length ? JSON.stringify(all) : null);
}
/** → { chat id: what waited there } */
export const waitingWords = load;
/** All chats were deleted. */
export function forgetWaiting() {
  writeWords(KEY, null);
}
