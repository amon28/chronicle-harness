// Tiny IndexedDB wrapper for conversations + localStorage for settings.
import { callSite, noteSite } from './perf.js';
import { setOwnKeys } from './ownkeys.js';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { withSteps } from './cutstep.js';
import { DB_NAME, STORE, WS_STORE, FILE_STORE, MSG_STORE, CK, KV_STORE, COPY_MARK } from './dbnames.js';
import { BESIDE, namesIn, withAdded } from './unread.js';
import { FEW, FIRST, LOW, beforeAll, freeSpace, lookAtRoom, noRoom, onLow, onRoom, torn, waitsForRoom, weight } from './freeroom.js';
import { bringBack, copyChanged, copyDropped, copyDroppedChats, copyOn, copyUses, nextStamp } from './secondcopy.js';
import { inCopy, keepPics } from './copyrule.js';
// a chat's files are records of their own (decision 259), its messages too (decision 260), the workspace's checkpoints
// too; settings (personas, cards, lorebooks, memories…) are in KV_STORE – far more room than localStorage

/**
 * The stores of a transaction; every one that writes has KV_STORE too, needed or not (decision 738). Chromium throws the whole
 * database away ("Unknown corruption") when the app is killed while two writing transactions are open that share no store: each
 * notes the database's lock on the disk, and at the next start it takes the second note for damage. With a store in common
 * the second begins when the first has ended.
 */
const storesFor = (mode, names) => (mode === 'readwrite' ? [...new Set([...names, KV_STORE])] : names);

let dbPromise;
let isOpen = false;
let shutNow = false; // closed by Chromium, and not opened again yet
function db(mode) {
  if (!dbPromise) {
    lookAtRoom(); // (Android's answer is there before the first save)
    const room = freeSpace(500);
    dbPromise = openDb().then(async (d) => {
      if (!torn() && (await wasLow(d).catch(() => 0))) torn('low', false); // (it is noted there: written once more, it came back after the new log, at every start)
      const n = await room;
      if (n && n < LOW) torn('low', false); // (on a phone without a byte left no mark reached the disk, and the last run may have ended there)
      if (torn()) await newLog(d);
      await fromOldName(d);
      isOpen = true;
      return watched(d);
    });
  }
  // (looked at once it is open: a write asked for meanwhile went in before the new log, also the note of onLow: the one thing written behind a torn end, and everything was gone)
  const early = !isOpen;
  return dbPromise.then((d) => (mode === 'readwrite' && waitsForRoom(early)) || d);
}
const openDb = () =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 5);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(WS_STORE)) d.createObjectStore(WS_STORE, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(KV_STORE)) d.createObjectStore(KV_STORE);
      if (!d.objectStoreNames.contains(FILE_STORE)) d.createObjectStore(FILE_STORE);
      if (!d.objectStoreNames.contains(MSG_STORE)) d.createObjectStore(MSG_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
/**
 * A save that meets a phone without a byte left ends half written at the end of the database's log (decision 756). Chromium
 * closes the database under the app then: every save after it was refused until the app was started again. At that start it
 * reads the log up to there, and writes on behind it; at the one after that it takes the half save for damage and throws the
 * whole database away (measured: 4 of 4). So it is opened again here, and before anything else is written 4.5 MB go in and out:
 * after 4 MB Chromium begins a new log and lets go of the old one. It takes 5 to 23 MB for a moment, as a chat's save can; with 8 MB it
 * was up to 40. Only with room enough for it (FIRST): on a full phone this can cost the database as well (751).
 */
const watched = (d) => {
  d.onclose = shut;
  return d;
};
const closedNow = (e) => (dbPromise = Promise.reject(e)).catch(() => {});
function shut() {
  shutNow = true;
  torn('torn');
  closedNow(Object.assign(new Error('the database is closed until the phone has room'), { name: 'QuotaExceededError', full: true }));
  beforeAll(reopen);
}
const wasLow = async (d) => req2p(d.transaction(KV_STORE).objectStore(KV_STORE).get('logtorn'));
/** At a start after a phone that was nearly full, or that is so now. Still no room for it: nothing is saved before it, since it may be behind a torn end. (Before, small things were, and the new log was not made when the room came back: everything gone at the next start) */
async function newLog(d) {
  const n = await freeSpace();
  if (!n || n > FIRST) await freshLog(d).catch((e) => (console.warn('new log', e), beforeAll(() => freshLog(d))));
  else beforeAll(() => freshLog(d), torn() === 'low');
}
async function freshLog(d) {
  const all = IDBKeyRange.bound('junk:', 'junk;');
  const write = (fn) =>
    new Promise((res, rej) => {
      const t = d.transaction(KV_STORE, 'readwrite');
      fn(t.objectStore(KV_STORE));
      t.oncomplete = res;
      t.onerror = t.onabort = () => rej(t.error || new Error('aborted')); // (begun just as Chromium closes the database, only "error" comes: it waited for ever)
    });
  const piece = new Uint8Array(50000); // (64 KB and more are files of their own, and not in the log)
  await write((s) => {
    s.put(1, 'logtorn'); // (closed halfway, the next start takes them out)
    for (let i = 0; i < 90; i++) s.put(piece, 'junk:' + i);
  });
  await write((s) => (s.delete(all), s.delete('logtorn')));
  torn('');
  return true;
}
let gone = false;
let onGone = null;
/** fn: the database was thrown away while the app runs: puts what this page still has into the new one (lostdata.js). */
export const onDbGone = (fn) => void (onGone = fn);
onRoom(async () => {
  if (!gone) return;
  gone = false;
  await onGone?.();
});
async function reopen() {
  if (found === 'unread' && !beside) return false; // this page never had your settings: it must not write its empty ones over them
  let d;
  try {
    d = await openDb();
    const [had, chats] = await Promise.all([req2p(d.transaction(KV_STORE).objectStore(KV_STORE).count('settings')), req2p(d.transaction(STORE).objectStore(STORE).count())]);
    gone = !had && !chats && (found === 'there' || found === 'copy' || inDb.size > 0); // thrown away already, and this is a new, empty one
    if (gone) inDb.clear();
    await freshLog(d);
    dbPromise = Promise.resolve(watched(d));
    shutNow = false;
    return true;
  } catch (e) {
    console.warn('The database could not be opened again', e);
    d?.close();
    shut();
    return false;
  }
}

/**
 * The database was called "opencode-mobile" before the app was renamed (decision 217). An install that has it (the
 * app updated in place) gets everything copied into "chronicle" once, record by record, before anything reads it;
 * the old one is left as it was (nothing is lost if this is cut short – it runs again until it has finished).
 */
export const OLD_DB_NAME = 'opencode-mobile';
const MIGRATED = '__copiedFromOldName';
// …and outside the database (decision 717): when it is found damaged and emptied, the ancient chats came in its place, nobody
// was asked, and backups of them pushed the good ones out. (Not "ocm.…": those are moved with an export.)
const MIGRATED_HERE = 'ocm_copiedFromOldName';
const migratedHere = (set) => {
  try {
    if (set) globalThis.localStorage.setItem(MIGRATED_HERE, '1');
    return !!globalThis.localStorage.getItem(MIGRATED_HERE);
  } catch {
    return false; // a worker, or no room
  }
};
const req2p = (r) => new Promise((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));
async function fromOldName(d) {
  try {
    if (migratedHere() || !indexedDB.databases) return;
    if (!(await indexedDB.databases()).some((x) => x.name === OLD_DB_NAME)) return;
    if (await req2p(d.transaction(KV_STORE).objectStore(KV_STORE).get(MIGRATED))) return void migratedHere(true);
    const old = await req2p(indexedDB.open(OLD_DB_NAME));
    try {
      for (const name of [STORE, WS_STORE, KV_STORE]) {
        if (!old.objectStoreNames.contains(name)) continue;
        const keys = await req2p(old.transaction(name).objectStore(name).getAllKeys());
        for (const k of keys) {
          const v = await req2p(old.transaction(name).objectStore(name).get(k));
          if (v === undefined) continue;
          await new Promise((res, rej) => {
            const t = d.transaction(storesFor('readwrite', [name]), 'readwrite');
            if (name === KV_STORE) t.objectStore(name).put(v, k);
            else t.objectStore(name).put(v);
            t.oncomplete = res;
            t.onerror = () => rej(t.error);
          });
        }
      }
    } finally {
      old.close();
    }
    await new Promise((res, rej) => {
      const t = d.transaction(KV_STORE, 'readwrite');
      t.objectStore(KV_STORE).put(Date.now(), MIGRATED);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
    migratedHere(true);
  } catch (e) {
    console.warn('Copying the data from the old database failed:', e?.message || e);
  }
}

function tx(mode, fn, store = STORE) {
  const site = callSite(3); // 🩺: who asked, for a slow frame after it (decision 247)
  return db(mode).then(
    (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(storesFor(mode, [store]), mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => {
          if (site) noteSite('database', `${mode} ${store} ← ${site}`);
          resolve(req?.result);
        };
        t.onerror = () => reject(t.error);
        // storage full and the like abort the transaction at commit, which fires only "abort": without this the save
        // never settled and nothing said it failed (decision 256)
        t.onabort = () => reject(t.error || new Error('The save was aborted (is the phone out of storage?)'));
      }),
  );
}

// IndexedDB copies what it stores by itself, so a JSON copy first only doubles the work for a long chat; it is the
// fallback for the rare value IndexedDB can't copy (a function, a DOM node), which JSON quietly drops (decision 239)
const putPlain = (put, v) => put(v).catch((e) => (e?.name === 'DataCloneError' ? put(JSON.parse(JSON.stringify(v))) : Promise.reject(e)));

/** One transaction over the chats' records and their messages (and what else is named). */
function convTx(mode, fn, more = []) {
  return db(mode).then(
    (d) =>
      new Promise((res, rej) => {
        const t = d.transaction(storesFor(mode, [STORE, MSG_STORE, ...more]), mode);
        const out = fn(t.objectStore(STORE), t.objectStore(MSG_STORE), ...more.map((n) => t.objectStore(n)));
        t.oncomplete = () => res(typeof out === 'function' ? out() : out);
        t.onerror = (e) => rej(t.error || e.target?.error); // (the transaction has none yet: “null” was said)
        t.onabort = () => rej(t.error || new Error('The save was aborted (is the phone out of storage?)'));
      }),
  );
}
// The second copy (decision 758): what it has is marked in the same moment it changes or goes. -1: you deleted it; "*": all chats, then
const ALL = COPY_MARK + '*';
const WHOLE = COPY_MARK + '@'; // compare() in copyrule.js
const markCopy = (t, key, gone = false) => {
  if (!copyOn()) return;
  const kv = t.objectStore(KV_STORE);
  if (gone) return void kv.put(-1, COPY_MARK + key);
  const was = kv.get(COPY_MARK + key);
  was.onsuccess = () => kv.put(nextStamp(was.result), COPY_MARK + key);
};
/** Does this chat object carry its messages? (one whose messages are not loaded yet has none of its own, decision 260) */
const hasMessages = (c) => Object.prototype.propertyIsEnumerable.call(c, 'messages') && Array.isArray(c.messages);
function convMeta(c) {
  const out = {};
  for (const k of Object.keys(c)) if (k !== 'messages') out[k] = c[k];
  out.split = 1;
  return out;
}
const unsaved = new Set(); // chats whose last whole save failed: the stored messages are older than the chat's
const inDb = new Set(); // ids of the chats known to be in the database
const emptied = new Set(); // …and of those that were, until they were deleted or a backup took their place: their words go with them, into no other chat's box
/** Is this chat in the database, or was it till you took it out? Not one begun on a full phone, though it is in the list (decision 755). */
export const chatStored = (id) => inDb.has(id) || emptied.has(id);
/** Not saved for want of room: as the app sees it (751), or as Chromium says. */
const tryLater = (e) => !!e?.full || e?.name === 'QuotaExceededError';
const refused = new Map(); // id → a chat that was not saved, for want of room; saved once there is some (chatlist.js, decision 751)
let onStored = null;
/** fn(chat, when): a chat is in the database as it was then, whoever saved it. */
export const onChatStored = (fn) => void (onStored = fn);
export const chatsRefused = () => [...refused.values()];
const chatFailed = (c, by) => (e) => {
  if (tryLater(e) && !by) refused.set(c.id, c);
  if (!e?.full || by !== 'new') onSaveError?.(e);
  return Promise.reject(e);
};
/**
 * Chats: { id, title, …, messages } to the app; in the database the chat's record and its messages apart (decision 260).
 * A chat saved by an earlier version (messages in its record) is read as it is and saved apart from then on. A chat
 * whose messages are not loaded yet is saved without them: its stored messages stay as they are.
 */
let held = false;
/** A backup is being put back into the chats, and the app starts again after it: this page's older copies are not written over them. */
export const holdChats = () => void (held = true);
export const chatsHeld = () => held;
const notNow = (by) => held && by !== 'backup';
const heldError = () => Promise.reject(new Error('A backup is being put back'));
export const conversations = {
  /** Every chat with its messages (a backup, an export). */
  all: () =>
    convTx('readonly', (cs, ms) => {
      const recs = cs.getAll();
      const keys = ms.getAllKeys();
      const vals = ms.getAll();
      return () => {
        const byId = new Map((keys.result || []).map((k, i) => [k, vals.result[i]]));
        return (recs.result || [])
          .map((r) => {
            if (!r.split) return r;
            const { split: _s, ...c } = r;
            return { ...c, messages: byId.get(r.id) || [] };
          })
          .sort((a, b) => b.updatedAt - a.updatedAt);
      };
    }),
  /** Every chat's id, the newest first – a backup reads them one at a time with get (decision 410). */
  ids: () => conversations.heads().then((l) => l.map((c) => c.id)),
  /** One chat with its messages, or null. */
  get: (id) =>
    convTx('readonly', (cs, ms) => {
      const r = cs.get(id);
      const m = ms.get(id);
      return () => {
        const rec = r.result;
        if (!rec) return null;
        if (!rec.split) return rec;
        const { split: _s, ...c } = rec;
        return { ...c, messages: m.result || [] };
      };
    }),
  /** The chats' records without their messages (those saved apart) – what the app reads at start. */
  heads: () => tx('readonly', (s) => s.getAll()).then((l) => ((l || []).forEach((c) => inDb.add(c.id)), (l || []).sort((a, b) => b.updatedAt - a.updatedAt))),
  /** One chat's messages (saved apart), or null. */
  messagesOf: (id) => tx('readonly', (s) => s.get(id), MSG_STORE).then((m) => m || null),
  // a failed chat save is said like a failed settings save (decision 256), and still rejects for the caller
  // by 'new': a chat of a file, or a fork, that is not in the list before it is stored. On a full phone it did not come in, and the caller says so:
  // it was said to be saved later by itself, came at the next start, and was there twice when you had imported it again (decision 755)
  // a temporary chat is never written, whoever saves it (decision 588)
  // live, for Restore › Replace (decision 691): the saved copy of a reply being written becomes this one, or goes (null),
  // in the same moment as the chat: else, closed in between, one chat's would be laid over the other
  put: (c, by, live, at = Date.now()) =>
    notNow(by) ? heldError() : c?.temp ? Promise.resolve() : putPlain(
      ([v, half]) =>
        noRoom(() => (hasMessages(v) ? weight(v.messages) : 0)) || convTx('readwrite', (cs, ms, kv) => { // (a phone that is nearly full, decision 751: a save it has no room for can cost the whole database)
          cs.put(convMeta(v));
          if (hasMessages(v)) ms.put(v.messages, v.id);
          markCopy(cs.transaction, 'chat:' + v.id);
          if (!kv) return;
          kv.delete('livestep:' + v.id);
          if (half) kv.put(half, 'live:' + v.id);
          else kv.delete('live:' + v.id);
        }, live === undefined ? [] : [KV_STORE]),
      [c, live],
    ).then(
      () => (unsaved.delete(c.id), inDb.add(c.id), refused.delete(c.id), copyChanged('chat:' + c.id), void (by || onStored?.(c, at))),
      (e) => (unsaved.add(c.id), chatFailed(c, by)(e)),
    ),
  /**
   * Only the chat's record, for a change that touched no message (a pin, a name, a folder): its stored messages stay
   * as they are. Saved whole all the same when they are not stored apart yet: a chat that is not in the database, or
   * one an earlier version saved (its messages are in the record this writes over); after a whole save that failed; and
   * while nothing but a greeting is in it: another character or another greeting picked then is not saved by itself, so
   * the record would name one character and the stored greeting be another's.
   * Looked up and written in one transaction, after any save of the chat that is under way. A chat deleted meanwhile
   * looks like a new one here: the caller asks chatDeleted first.
   */
  putHead: (c) => {
    if (notNow()) return heldError();
    if (c?.temp) return Promise.resolve();
    return putPlain((v) => {
      const full = noRoom();
      if (full) return full;
      let failed = null; // thrown in the callback it would end as an unnamed error of the page
      return convTx('readwrite', (cs, ms) => {
        const r = cs.get(v.id);
        r.onsuccess = () => {
          try {
            cs.put(convMeta(v));
            if (hasMessages(v) && (!r.result?.split || unsaved.has(v.id) || v.messages.every((m) => m.greeting))) ms.put(v.messages, v.id);
            markCopy(cs.transaction, 'chat:' + v.id);
          } catch (e) {
            failed = e;
            cs.transaction.abort();
          }
        };
      }).catch((e) => Promise.reject(failed || e));
    }, c).then(() => (inDb.add(c.id), refused.delete(c.id), copyChanged('chat:' + c.id)), chatFailed(c));
  },
  remove: (id) => {
    refused.delete(id);
    copyDropped(['chat:' + id]); // (first: what you delete is in no other place a moment longer)
    return convTx('readwrite', (cs, ms) => {
      cs.delete(id);
      ms.delete(id);
      markCopy(cs.transaction, 'chat:' + id, true);
    }).then(() => void (inDb.delete(id) && emptied.add(id)), (e) => (copyChanged('chat:' + id), Promise.reject(e)));
  },
  clear: () => {
    refused.clear();
    copyDroppedChats();
    return convTx('readwrite', (cs, ms) => {
      cs.clear();
      ms.clear();
      if (!copyOn()) return;
      const kv = cs.transaction.objectStore(KV_STORE);
      const mine = IDBKeyRange.bound(COPY_MARK + 'chat:', COPY_MARK + 'chat;');
      const was = kv.getAll(mine);
      was.onsuccess = () => (kv.delete(mine), kv.put(nextStamp(was.result.reduce((a, b) => Math.max(a, b), 0)), ALL));
    }).then(() => (inDb.forEach((id) => emptied.add(id)), inDb.clear()), (e) => (inDb.forEach((id) => copyChanged('chat:' + id)), Promise.reject(e)));
  },
};

/** One transaction over the workspace records and their files. fn(ws, files) → what to resolve with (read at the end). */
function wsTx(mode, fn) {
  return db(mode).then(
    (d) =>
      new Promise((res, rej) => {
        const t = d.transaction(storesFor(mode, [WS_STORE, FILE_STORE]), mode);
        const out = fn(t.objectStore(WS_STORE), t.objectStore(FILE_STORE));
        t.oncomplete = () => res(typeof out === 'function' ? out() : out);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error('The save was aborted (is the phone out of storage?)'));
      }),
  );
}
const filesOf = (id) => IDBKeyRange.bound([id], [id, []]); // every [id, path]: a path is a string, [] sorts after them all
/** The workspace record without its files and checkpoints (they are records of their own). */
function wsMeta(w) {
  const { files: _f, checkpoints: _c, ...rest } = w;
  return { ...rest, split: 1 };
}
const bytesIn = (files) => files.reduce((n, f) => n + (f?.data?.byteLength || 0), 0);
const plainFile = (f) => (f && Object.getPrototypeOf(f) !== Object.prototype && Object.getPrototypeOf(f) !== null ? { ...f } : f);
/**
 * Workspaces: { id, files: { [path]: { data, mtime, … } }, checkpoints, …rest } to the app; in the database the record
 * (rest), each file, and the checkpoints apart (decision 259). A record saved whole by an earlier version is read as it
 * is, and saved apart from then on.
 */
export const workspaces = {
  all: async () => {
    const out = [];
    for (const id of await workspaces.ids()) {
      const w = await workspaces.get(id);
      if (w) out.push(w);
    }
    return out;
  },
  ids: () => tx('readonly', (s) => s.getAllKeys(), WS_STORE).then((l) => (l || []).filter((k) => !String(k).endsWith(CK))),
  get: (id) =>
    wsTx('readonly', (ws, fs) => {
      const m = ws.get(id);
      const ck = ws.get(id + CK);
      let vals = null;
      let keys = null;
      m.onsuccess = () => {
        if (!m.result?.split) return;
        vals = fs.getAll(filesOf(id));
        keys = fs.getAllKeys(filesOf(id));
      };
      return () => {
        const rec = m.result;
        if (!rec || !rec.split) return rec;
        const files = {};
        (keys?.result || []).forEach((k, i) => (files[k[1]] = vals.result[i]));
        const w = { ...rec, files };
        delete w.split;
        if (ck.result?.list) w.checkpoints = ck.result.list;
        Object.defineProperty(w, 'stored', { value: 'split', enumerable: false, configurable: true });
        return w;
      };
    }),
  /** The whole workspace: its record, every file (the ones it no longer has removed) and its checkpoints. */
  put: (w) =>
    (noRoom(bytesIn(Object.values(w.files || {})) + weight(w.checkpoints)) || wsTx('readwrite', (ws, fs) => {
      fs.delete(filesOf(w.id));
      for (const [p, f] of Object.entries(w.files || {})) fs.put(plainFile(f), [w.id, p]);
      ws.put(wsMeta(w));
      if (w.checkpoints?.length) ws.put({ id: w.id + CK, list: w.checkpoints });
      else ws.delete(w.id + CK);
    })).catch((e) => (onSaveError?.(e), Promise.reject(e))),
  /** Only what changed: these files written, those removed, the record, and the checkpoints when `ck`. */
  putChanged: (w, { put = [], del = [], ck = false } = {}) =>
    ((del.length && !put.length ? null : noRoom(bytesIn(put.map((p) => w.files[p])) + (ck ? weight(w.checkpoints) : 0))) || wsTx('readwrite', (ws, fs) => { // (files that go make room)
      for (const p of del) fs.delete([w.id, p]);
      for (const p of put) if (w.files[p]) fs.put(plainFile(w.files[p]), [w.id, p]);
      ws.put(wsMeta(w));
      if (ck) {
        if (w.checkpoints?.length) ws.put({ id: w.id + CK, list: w.checkpoints });
        else ws.delete(w.id + CK);
      }
    })).catch((e) => (onSaveError?.(e), Promise.reject(e))),
  remove: (id) =>
    wsTx('readwrite', (ws, fs) => {
      ws.delete(id);
      ws.delete(id + CK);
      fs.delete(filesOf(id));
    }),
  clear: () =>
    wsTx('readwrite', (ws, fs) => {
      ws.clear();
      fs.clear();
    }),
};

const SETTINGS_KEY = 'ocm.settings';
const defaults = { apiKey: '', proxyUrl: '', workspaceId: '', systemPrompt: '', model: '', effort: {} };
let settingsCache = null;
let onSaveError = null;
export const setSaveErrorHandler = (fn) => (onSaveError = fn);

const kvGet = (key) => db().then((d) => new Promise((res, rej) => {
  const r = d.transaction(KV_STORE).objectStore(KV_STORE).get(key);
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
// A full phone: the newest of these is written once there is room (decision 751). The others are said, or made again.
const kvLater = new Map();
const LATER = /^(git|review|asr|art):|^temps$/;
/** free: it is part of a delete, which works on a full phone too. small: a few bytes in the place of something bigger, or how much must be left (noRoom). */
const kvPut = (key, value, free = false, small = false) => {
  const full = free ? null : noRoom(() => weight(value), small, key === 'settings' || key === BESIDE);
  kvLater.delete(key);
  if (full) {
    if (LATER.test(key)) kvLater.set(key, value);
    return full;
  }
  return db('readwrite').then((d) => new Promise((res, rej) => {
    const t = d.transaction(KV_STORE, 'readwrite');
    t.objectStore(KV_STORE).put(value, key);
    if (inCopy(key)) markCopy(t, key);
    t.oncomplete = () => (inCopy(key) && copyChanged(key), res());
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Write aborted'));
  })).catch((e) => {
    if (tryLater(e) && LATER.test(key) && !kvLater.has(key)) kvLater.set(key, value);
    throw e;
  });
};
onLow(() => void kvPut('logtorn', 1, false, true).catch(() => {}));
onRoom(async () => {
  if (held || restored) return;
  for (const [k, v] of [...kvLater]) await kvPut(k, v, false, k.startsWith('art:') && FEW).catch(() => {}); // (a character's picture may go in when chats may not)
  if (saveError) await saveSettings(settingsCache);
});

// ---------- secrets (Android Keystore) ----------
// API keys and tokens are kept out of IndexedDB on Android: they're encrypted with a key in the
// Android Keystore by the native SecureStore plugin. The web build keeps them with the settings.
const SecureStore = Capacitor.isNativePlatform() ? registerPlugin('SecureStore') : null;
const TOP_SECRETS = ['apiKey', 'exaKey', 'ghToken', 'microlinkKey', 'githubToken', 'githubRefresh', 'githubSshKey', 'civitaiKey', 'elevenKey', 'localApiKey'];
let secretsJson = null; // last written blob, to skip needless writes
let secureOk = !!SecureStore;
let onSecretsLost = null;
export const setSecretsLostHandler = (fn) => (onSecretsLost = fn);
export const secureStorageActive = () => secureOk;

/**
 * Split settings into { secrets, clean } – clean has every key/token blanked. An MCP server's extra headers are where
 * its API key goes, so they are kept with the keys too (decision 273: they stayed in IndexedDB in plain text).
 */
export function splitSecrets(s) {
  const secrets = { providers: {}, providerAdmin: {}, mcp: {}, mcpHeaders: {}, pc: {}, mcpOauth: {}, mcpBridge: {}, acp: {}, agentKeys: {} };
  const clean = { ...s };
  for (const k of TOP_SECRETS) {
    if (s[k]) secrets[k] = s[k];
    clean[k] = '';
  }
  clean.providers = (s.providers || []).map((p) => {
    if (p.apiKey) secrets.providers[p.id] = p.apiKey;
    if (p.adminKey) secrets.providerAdmin[p.id] = p.adminKey; // Anthropic Admin key, for spend (decision 208)
    return { ...p, apiKey: '', adminKey: '' };
  });
  clean.mcpServers = (s.mcpServers || []).map((m) => {
    if (m.token) secrets.mcp[m.id] = m.token;
    const c = { ...m, token: '' };
    // the sign-in's access + refresh tokens and a phone-run server's bridge secret are keys too (decision 256)
    if (m.oauth && (m.oauth.access || m.oauth.refresh)) {
      secrets.mcpOauth[m.id] = { access: m.oauth.access || '', refresh: m.oauth.refresh || '' };
      c.oauth = { ...m.oauth, access: '', refresh: '' };
    }
    if (m.bridgeSecret) {
      secrets.mcpBridge[m.id] = m.bridgeSecret;
      c.bridgeSecret = '';
    }
    if (m.headers) {
      secrets.mcpHeaders[m.id] = m.headers;
      c.headers = '';
    }
    return c;
  });
  // a PC agent's bridge secret (decision 256)
  clean.acpAgents = (s.acpAgents || []).map((a) => {
    if (a.secret) secrets.acp[a.id] = a.secret;
    return a.secret ? { ...a, secret: '' } : a;
  });
  if (!s.acpAgents) delete clean.acpAgents;
  // Files on my PC (decision 223): the secret pc-files.py printed
  clean.pcFiles = (s.pcFiles || []).map((p) => {
    if (p.secret) secrets.pc[p.id] = p.secret;
    return { ...p, secret: '' };
  });
  // Keys for agents (decision 597): the password or API key itself
  clean.agentKeys = (s.agentKeys || []).map((k) => {
    if (k.value) secrets.agentKeys[k.id] = k.value;
    return { ...k, value: '' };
  });
  if (!s.agentKeys) delete clean.agentKeys;
  return { secrets, clean };
}
/** Any key still in the plain settings (from before secure storage, or a kind of key added to it later). */
export function hasPlainSecrets(s) {
  const { secrets } = splitSecrets(s);
  return Object.values(secrets).some((v) => (typeof v === 'string' ? v : Object.keys(v).length));
}
export function mergeSecrets(s, sec) {
  if (!sec) return s;
  for (const k of TOP_SECRETS) if (sec[k] && !s[k]) s[k] = sec[k];
  for (const p of s.providers || []) {
    if (!p.apiKey && sec.providers?.[p.id]) p.apiKey = sec.providers[p.id];
    if (!p.adminKey && sec.providerAdmin?.[p.id]) p.adminKey = sec.providerAdmin[p.id];
  }
  for (const m of s.mcpServers || []) {
    if (!m.token && sec.mcp?.[m.id]) m.token = sec.mcp[m.id];
    const o = sec.mcpOauth?.[m.id];
    if (o && m.oauth && !m.oauth.access && !m.oauth.refresh) m.oauth = { ...m.oauth, access: o.access, refresh: o.refresh };
    if (!m.bridgeSecret && sec.mcpBridge?.[m.id]) m.bridgeSecret = sec.mcpBridge[m.id];
    if (!m.headers && sec.mcpHeaders?.[m.id]) m.headers = sec.mcpHeaders[m.id];
  }
  for (const a of s.acpAgents || []) if (!a.secret && sec.acp?.[a.id]) a.secret = sec.acp[a.id];
  for (const p of s.pcFiles || []) if (!p.secret && sec.pc?.[p.id]) p.secret = sec.pc[p.id];
  for (const k of s.agentKeys || []) if (!k.value && sec.agentKeys?.[k.id]) k.value = sec.agentKeys[k.id];
  return s;
}
/** Every key in these secrets: [where it is, its value]. */
const eachKey = ({ at: _, ...sec }) => Object.entries(sec).flatMap(([k, v]) => (v && typeof v === 'object' ? Object.entries(v).map(([id, x]) => [`${k}/${id}`, x]) : v ? [[k, v]] : []));
/**
 * Two texts of keys as one: what is missing now is filled in, and of two for the same place the one typed later counts:
 * each has a number (`at`, decision 771), higher than any before it. One without (from before 771): the one now counts.
 */
function withOlder(now, old) {
  const all = { ...now, at: { ...now.at } };
  const mine = new Set(eachKey(now).map(([where]) => where));
  for (const [where, v] of eachKey(old)) {
    const n = old.at?.[where];
    if (mine.has(where) && !(n > now.at?.[where])) continue;
    const [k, ...id] = where.split('/');
    if (id.length) all[k] = { ...all[k], [id.join('/')]: v };
    else all[k] = v;
    all.at[where] = n;
  }
  return all;
}
let numbers = new Map(); // of the keys this page read or saved: [where, value] → its number (undefined: from before there were any)
let highest = 0; // the last number given. The plugin has it too, beside the texts: it can be read when they cannot
const sameKey = (where, v) => JSON.stringify([where, v]);
const noteNumbers = (sec) => {
  for (const [where, v] of eachKey(sec)) {
    numbers.set(sameKey(where, v), sec.at?.[where]);
    highest = Math.max(highest, sec.at?.[where] || 0);
  }
};
/** The numbers of the keys to be saved: one that was not there at the last save gets the next. → { at (null: none has one), done } */
function numbered(secrets) {
  const was = numbers;
  const next = new Map();
  const at = {};
  let last = highest;
  for (const [where, v] of eachKey(secrets)) {
    const id = sameKey(where, v);
    const n = was.has(id) ? was.get(id) : (last = highest + 1);
    next.set(id, n);
    if (n !== undefined) at[where] = n;
  }
  highest = last;
  return { at: Object.keys(at).length ? at : null, done: () => numbers === was && (numbers = next) }; // (not when a restore began meanwhile: its keys are all new)
}
/** The settings with their keys. Those the key store had refused are in the settings as they are, with their numbers (`keysAt`). */
function withSecrets({ keysAt, ...s }, sec) {
  if (!keysAt) return mergeSecrets(s, sec);
  const { secrets, clean } = splitSecrets(s);
  const all = withOlder({ ...secrets, at: keysAt }, sec || {});
  noteNumbers(all);
  return mergeSecrets(clean, all);
}
const regained = new Set(); // under these names there were such ones: until they are saved together
const secretsAt = () => (beside ? 'secrets:new' : 'secrets');
async function readSecrets() {
  if (!secureOk) return null;
  try {
    const name = secretsAt();
    highest = Math.max(highest, (await Promise.resolve(SecureStore.last?.()).catch(() => null))?.n || 0);
    regained.delete(name);
    secretsJson = null; // (not those of the other name: the same ones were then not saved under this one)
    const r = await SecureStore.get({ name });
    secretsJson = r?.value ?? null;
    if (!r?.value) return null;
    let all = JSON.parse(r.value);
    for (const old of r.kept || []) all = withOlder(all, JSON.parse(old));
    if (r.kept?.length) for (const [where] of eachKey(all)) if (where in all.at) all.at[where] ??= 0; // (a filling from before 771: any with a number is newer)
    if (r.kept?.length) {
      regained.add(name);
      secretsJson = null;
    }
    if (!beside) noteNumbers(all); // (those typed beside yours have none: yours count. The ones that are taken over get theirs then)
    return all;
  } catch (e) {
    if (/DECRYPT/i.test(e?.code || e?.message || '')) setTimeout(() => onSecretsLost?.(e), 0);
    else secureOk = false; // plugin missing (old native build) → keep keys with the settings
    return null;
  }
}

let found = 'unread';
let hidden = false; // this start could not read them: this page has empty ones, and yours may be there (decision 760)
let beside = false; // …they are there, and cannot be read: this page's go under BESIDE
let left = null; // what is under BESIDE, or was written there: it goes once the settings are saved in their own place
let made = null; // the names in this page's lists before you did anything
let back = false;
/** Settings that could not be read at an earlier start are back at this one. */
export const settingsBack = () => back;
/** For a page that could not read them. → 'yours': they can be read now; 'shut': they are there, and cannot; 'none' */
async function lookAgain() {
  try {
    return (await readAgain(7)) ? 'yours' : waits ? 'shut' : 'none';
  } catch {
    return (await db().then((d) => req2p(d.transaction(KV_STORE).objectStore(KV_STORE).count('settings'))).catch(() => 1)) ? 'shut' : 'none';
  }
}
/** The ones kept beside them, with their keys. → the keys */
async function readBeside() {
  const none = await kvGet(BESIDE).then((v) => !(left = v || null), () => false);
  if (none && hidden && secureOk) await SecureStore.set({ name: 'secrets:new' }).catch(() => {}); // (closed between the two writes of an earlier start: keys of settings that are not there. An old one came back with them, 767)
  if (!left) return null;
  beside = true;
  const keys = await readSecrets();
  mergeSecrets(left.s, keys);
  return keys;
}
/** The settings from the database. One read that fails is not the last word, while the database itself is open (decision 760). */
async function readAgain(tries = 5) {
  await db();
  for (let n = 0; ; n++) {
    try {
      return await kvGet('settings');
    } catch (e) {
      if (n + 1 >= tries) throw e;
      await new Promise((r) => setTimeout(r, 100 * 2 ** n));
    }
  }
}
/** The database was thrown away: what the second copy has comes back before anything reads or writes (decision 758). → the settings */
let copyNews = null;
let waits = false; // yours may be in the copy, and Android did not give it at this start: this page's go beside them, as when the database's cannot be read (760)
export const settingsWait = () => waits;
export const cameBack = () => copyNews;
/** The same, until you were told: closed in that moment, the start after it finds the settings there. */
export const copyNote = { get: () => kvGet('copynews'), remove: () => kvDel('copynews') };
async function fromCopy(step) {
  try {
    // (once more: a start without them would begin with new settings, and those would take the place of yours in the copy)
    copyNews = await bringBack(step).catch((e) => (console.warn('second copy', e), new Promise((r) => setTimeout(r, 1000)).then(() => bringBack(step))));
    if (!copyNews) return null;
    if (copyNews.settings || copyNews.chats || copyNews.waiting.length) found = 'copy';
    waits = hidden = copyNews.waiting.includes('settings');
    const s = copyNews.settings;
    return s === true ? await kvGet('settings') : s || null; // (no room to store them: the app goes on with them, and stores them later)
  } catch (e) {
    console.warn('second copy', e);
    waits = hidden = !!localStorage.getItem('ocm_hadChats'); // (lostdata.js. Not on a new phone: there is nothing in the copy)
    return null;
  }
}
/** The database's side of the second copy. */
copyUses({
  open: () => isOpen && !shutNow,
  async look() {
    const d = await db();
    const t = d.transaction([STORE, KV_STORE]);
    const kv = t.objectStore(KV_STORE);
    const all = IDBKeyRange.bound(COPY_MARK, COPY_MARK + '\uffff');
    const [chats, keys, marks, at] = await Promise.all([req2p(t.objectStore(STORE).getAllKeys()), Promise.all(['art:', 'asr:'].map((lo) => req2p(kv.getAllKeys(IDBKeyRange.bound(lo, lo + '\uffff'))))).then((l) => l.flat()), req2p(kv.getAllKeys(all)), req2p(kv.getAll(all))]);
    const m = new Map(marks.map((k, i) => [k.slice(COPY_MARK.length), at[i]]));
    const allGone = m.get('*') || 0;
    const whole = m.get('@') || 0;
    m.delete('*');
    m.delete('@');
    const have = new Set([...chats.map((id) => 'chat:' + id), ...keys.map(String)]);
    if (await req2p(d.transaction(KV_STORE).objectStore(KV_STORE).count('settings'))) have.add('settings');
    return { have, marks: m, allGone, whole };
  },
  /** One thing back, with the mark its file has. What the database has stays, but for an older one of the chat (from a backup); what you deleted stays deleted. → 'new', 'over' an older one, or '' */
  async put(key, value, stamp, news) {
    const chat = /^chat:([^]*)$/.exec(key)?.[1];
    await noRoom(() => weight(chat == null ? value : value.messages), chat == null && FEW);
    const d = await db('readwrite');
    if (held) return heldError(); // (a restore knows which chats are here: it would put an older one over this, or Replace leave it there)
    return new Promise((res, rej) => {
      const t = d.transaction([STORE, MSG_STORE, KV_STORE], 'readwrite');
      const s = t.objectStore(chat == null ? KV_STORE : STORE);
      let did = '';
      const there = s.get(chat ?? key);
      const all = t.objectStore(KV_STORE).get(ALL);
      const words = chat != null && t.objectStore(MSG_STORE).get(chat);
      const mark = t.objectStore(KV_STORE).get(COPY_MARK + key);
      mark.onsuccess = () => {
        if (mark.result < 0 || (chat != null && all.result >= stamp)) return;
        if (there.result !== undefined && !(chat != null && (there.result.updatedAt || 0) < (value.rec.updatedAt || 0))) return;
        did = there.result === undefined ? 'new' : 'over';
        if (chat == null) s.put(value, key);
        else {
          s.put(value.rec);
          if (value.messages !== undefined) t.objectStore(MSG_STORE).put(did === 'over' ? keepPics(value.messages, words.result ?? there.result.messages) : value.messages, chat);
        }
        t.objectStore(KV_STORE).put(stamp, COPY_MARK + key);
        if (news) t.objectStore(KV_STORE).put(news, 'copynews');
      };
      t.oncomplete = () => (chat != null && did && inDb.add(chat), res(did));
      t.onerror = t.onabort = () => rej(t.error || new Error('The save was aborted'));
    });
  },
  whole: (at) => kvPut(WHOLE, at, false, true),
  waits: () => waits,
  /** The copy has no settings after all: the app goes on with the new ones. */
  anew() {
    if (!waits) return;
    [waits, hidden, beside, secretsJson] = [false, false, false, null];
    saveSettings(settingsCache);
  },
  note: (news) => (news ? kvPut('copynews', news) : kvDel('copynews')),
  /** Deletions the copy has seen to. */
  async forget(keys) {
    const d = await db('readwrite');
    await new Promise((res, rej) => {
      const t = d.transaction(KV_STORE, 'readwrite');
      const kv = t.objectStore(KV_STORE);
      for (const k of keys) {
        const r = kv.get(COPY_MARK + k);
        r.onsuccess = () => r.result < 0 && kv.delete(COPY_MARK + k); // (not one that came back meanwhile)
      }
      t.oncomplete = res;
      t.onerror = t.onabort = () => rej(t.error);
    });
  },
});
/** At this start the settings were 'there' (in the database), 'moved' into it, not there ('none'), brought back from the second copy ('copy'), or could not be read ('unread'). */
export const settingsWere = () => found;
/**
 * Load settings into memory before the app starts. Settings used to live in localStorage (~5 MB, and
 * writes failed silently when full); they're moved to IndexedDB once.
 */
export async function initSettings(onBack) {
  let s = null;
  try {
    s = await readAgain();
    found = s ? 'there' : 'none';
    if (!s && !localStorage.getItem(SETTINGS_KEY)) s = await fromCopy(onBack);
  } catch {
    hidden = true; // IndexedDB unavailable → fall back below
  }
  const typed = await readBeside();
  if (left && s) {
    beside = false;
    [s, back] = [withSecrets(s, await readSecrets()), true];
    s = mergeSecrets(withAdded(s, left, TOP_SECRETS), typed); // (what was added may be in s already, and its key not: could not be read then, and closed before all was saved, 767)
  } else if (left) [s, made, beside, secretsJson] = [left.s, left.made, hidden, hidden ? secretsJson : null];
  if (!s) {
    try {
      s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    } catch {
      s = null;
    }
    if (s && !hidden) {
      found = 'moved';
      try {
        await kvPut('settings', s);
        localStorage.removeItem(SETTINGS_KEY); // free the space; IndexedDB is the source of truth now
        localStorage.setItem('ocm.settingsInIdb', '1');
      } catch {
        /* keep using localStorage copy */
      }
    }
  }
  settingsCache = { ...defaults, ...(s || {}) };
  if (!left) settingsCache = withSecrets(settingsCache, await readSecrets());
  setOwnKeys(splitSecrets(settingsCache).secrets);
  // a local MCP server's bridge secret lives with the keys: if they were lost (decision 273), it gets a new one rather
  // than none – a bridge started with an empty secret would answer anything on the phone
  let fresh = false;
  for (const m of settingsCache.mcpServers || [])
    if (m.transport === 'stdio' && !m.bridgeSecret) {
      m.bridgeSecret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
      fresh = true;
    }
  // first run with secure storage: move any plain-text keys out of IndexedDB
  if (fresh || back || regained.has(secretsAt()) || (secureOk && s && hasPlainSecrets(s))) {
    saveSettings(settingsCache);
  }
  try {
    navigator.storage?.persist?.(); // ask the browser not to evict our data
  } catch {
    /* ignore */
  }
  return settingsCache;
}

export function loadSettings() {
  if (settingsCache) return settingsCache;
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...defaults };
  }
}

// Writes are serialized; a burst of saves only writes the latest state.
let saving = null;
let pendingSave = null;
let restored = false;
let saveError = null; // of the last write
/** Did the last write of the settings reach the database? (awaited saveSettings: it does not throw – decision 746) */
export const settingsKept = () => !saveError;
export function saveSettings(s) {
  if (restored) return saving || Promise.resolve();
  settingsCache = s;
  pendingSave = s;
  setOwnKeys(splitSecrets(s).secrets);
  if (hidden && !made) Promise.resolve().then(() => (made ||= namesIn(settingsCache))); // (when the app's modules have all run: the built-in ones are in)
  if (saving) return saving;
  saving = (async () => {
    while (pendingSave) {
      // yours can be read now (tried for about 6 s): nothing goes over them. They still cannot: these go beside them
      const at = hidden && (await lookAgain());
      const snap = pendingSave;
      pendingSave = null;
      if (hidden && at) { // (not when a restore began meanwhile)
        const e = Object.assign(new Error('Your settings could not be read when the app started'), { unread: true, shut: at === 'shut' });
        if (at === 'yours') {
          onSaveError?.((saveError = e));
          continue;
        }
        if (at === 'shut' && !beside) [beside, secretsJson] = [true, null];
        if (at === 'none' && beside) [beside, secretsJson] = [false, null];
        if (at === 'shut') onSaveError?.(e);
      }
      try {
        let toStore = snap;
        const plain = () => {
          const { at, done } = beside ? {} : numbered(splitSecrets(snap).secrets);
          done?.();
          return at ? { ...snap, keysAt: at } : snap;
        };
        if (SecureStore && !secureOk) toStore = plain();
        else if (secureOk) {
          const { secrets, clean } = splitSecrets(snap);
          const { at, done } = beside ? {} : numbered(secrets);
          const json = JSON.stringify(at ? { ...secrets, at } : secrets);
          try {
            if (json !== secretsJson) {
              const name = secretsAt();
              await SecureStore.set({ name, value: json, n: highest, ...(regained.has(name) && { merged: true }) });
              regained.delete(name);
              secretsJson = json;
            }
            done?.();
            toStore = clean;
          } catch {
            secureOk = false; // couldn't encrypt → keep the keys with the settings rather than lose them
            toStore = plain();
          }
        }
        if (beside) await putPlain((v) => kvPut(BESIDE, v, false, FEW), (left = { s: toStore, made: made || [] }));
        else await putPlain((v) => kvPut('settings', v, false, FEW), toStore);
        saveError = null;
        if (hidden && !beside) found = 'none';
        hidden = false;
        if (left && !beside) {
          // (their keys first: closed between the two, nobody would look there again. Those that could not be read wait beside the others, decision 767)
          if (!SecureStore || (await SecureStore.set({ name: 'secrets:new', into: 'secrets' }).then(() => true, () => !secureOk))) await kvDel(BESIDE).then(() => (left = null)).catch(() => {});
        }
      } catch (e) {
        saveError = e;
        if (!restored) onSaveError?.(e); // a restore says it itself
      }
    }
    saving = null;
  })();
  return saving;
}
/**
 * The settings of a restored backup: the last ones saved before the app starts again (decision 605). Until then the
 * rest of the app still has the old ones, and a save of those (a mod's storage, a model list that just came) put them
 * back over the restored personas, memories and keys. Rejects when they could not be written: the old ones are there still,
 * and the app may save, or restore, again.
 */
export async function saveRestoredSettings(s, mode) {
  waits = false; // (758: from here on the backup's count)
  const was = [hidden, beside];
  const apart = hidden || beside;
  const before = apart ? null : settingsCache; // (empty ones: they are not put back over yours)
  // a merge into settings that could not be read is not all of them: it goes beside yours too (decision 760)
  [hidden, beside] = [false, apart && mode === 'merge'];
  if (apart) secretsJson = null;
  if (apart) regained.clear(); // (what is put back below is only the newer of them)
  const keys = apart && secureOk ? await SecureStore.get({ name: 'secrets' }).catch(() => null) : null;
  const secure = secureOk;
  const old = numbers;
  if (mode !== 'merge') numbers = new Map(); // (the backup's are the latest, also one that is the same as before)
  const again = restored; // the backup's are there from the first try
  const write = (x) => {
    restored = false;
    const done = saveSettings(x);
    restored = true;
    return done;
  };
  await write(s);
  if (!saveError || again) return;
  const e = saveError;
  numbers = old;
  if (secure) [secureOk, secretsJson] = [true, null]; // tried again, else the keys would be the backup's or in the database
  if (before) await write(before); // the keys are written apart, and may be the backup's by now
  else if (keys?.value) await SecureStore.set({ name: 'secrets', value: keys.value }).catch(() => {});
  restored = false;
  [hidden, beside] = was;
  throw e;
}

export function cache(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem('ocm.cache.' + key) || 'null');
    localStorage.setItem('ocm.cache.' + key, JSON.stringify(value));
  } catch {
    return null;
  }
}

// Full-size character art, kept apart from settings so saving settings stays fast.
const artMem = new Map();
/** Art ids and one picture at a time, without the in-memory cache (for backups of a lot of data). */
const artKeys = () => db().then((d) => new Promise((res, rej) => {
  const r = d.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys();
  r.onsuccess = () => res((r.result || []).map(String).filter((k) => k.startsWith('art:')).map((k) => k.slice(4)));
  r.onerror = () => rej(r.error);
}));
/** A chat's git repository data (git.js), kept beside its workspace. */
/** A chat's git history and search index by raw key ("git:<id>", "vec:<id>"), for "Export everything" (decision 218). */
export const kvMove = {
  keys: () => db().then((d) => new Promise((res, rej) => {
    const r = d.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys();
    r.onsuccess = () => res((r.result || []).map(String).filter((k) => /^(git|vec):/.test(k)));
    r.onerror = () => rej(r.error);
  })),
  get: (k) => kvGet(k),
  put: (k, v) => (/^(git|vec):/.test(k) ? kvPut(k, v) : Promise.reject(new Error('not a movable key'))),
};
/** What is attached to a message not sent yet, by its chat (decision 750): over a restart. Never in backups. */
export const boxFiles = {
  get: (id) => kvGet('box:' + id).then((v) => v || null),
  put: (id, v) => putPlain((x) => kvPut('box:' + id, x, false, !v.list), v), // (only names take the place of the files that were there)
  remove: (id) => kvDel('box:' + id),
  ids: () => keysIn('box:'),
};
/** The ad blocker's downloaded lists (decision 533): "adlist:<id>" – never in backups (downloaded again). */
export const adStore = {
  get: (k) => (/^adlist:/.test(k) ? kvGet(k) : Promise.reject(new Error('not an ad list key'))),
  put: (k, v) => (/^adlist:/.test(k) ? kvPut(k, v) : Promise.reject(new Error('not an ad list key'))),
};
/** The pages of MCP servers shown in chats (decision 620), so a reopened chat shows one without asking its server: the newest dozen. Never in backups. */
export const mcpPages = {
  get: (k) => kvGet('mcpapp:' + k).catch(() => null),
  put: async (k, page) => {
    const list = [k, ...((await kvGet('mcpapp:list')) || []).filter((x) => x !== k)];
    await kvPut('mcpapp:' + k, page);
    for (const old of list.splice(12)) await kvDel('mcpapp:' + old);
    await kvPut('mcpapp:list', list);
  },
};
/** The Voice Studio's lines (decision 664): what was said by whom in one list, the newest first, each sound by itself. Not in backups: they are large, and can be saved as files. */
let linesTurn = Promise.resolve();
const linesNow = async (change, goes = false) => {
  const run = linesTurn.then(async () => {
    const list = change((await kvGet('voiceline:list')) || []);
    await kvPut('voiceline:list', list, goes);
  });
  linesTurn = run.catch(() => {});
  return run;
};
export const voiceLines = {
  list: () => kvGet('voiceline:list').then((v) => v || []).catch(() => []),
  sound: (id) => kvGet('voiceline:' + id).then((v) => v || null),
  add: async (line, wav) => {
    await kvPut('voiceline:' + line.id, wav);
    try {
      await linesNow((l) => [line, ...l]);
    } catch (e) {
      await kvDel('voiceline:' + line.id).catch(() => {}); // a sound no list names would lie there for good
      throw e;
    }
  },
  /** What was found out about a line after it was saved. */
  update: (id, more) => linesNow((l) => l.map((x) => (x.id === id ? { ...x, ...more } : x))),
  remove: async (id) => {
    await linesNow((l) => l.filter((x) => x.id !== id), true);
    await kvDel('voiceline:' + id);
  },
};
export const gitData = {
  get: (id) => kvGet('git:' + id).then((v) => v || null).catch(() => null),
  put: (id, v) => kvPut('git:' + id, v),
  remove: (id) => kvDel('git:' + id),
};
/**
 * The reply a chat is writing, saved on its own every few seconds while it runs (decision 258): the whole chat was saved
 * each time – a long agent chat is megabytes. On the next start a reply the app did not live to save with its chat is
 * put back from here.
 */
export const liveReplies = {
  put: (id, v) => putPlain((x) => kvPut('live:' + id, x), v),
  /** The steps since the last put, around each call that changes something (decision 666): small, so it can be often. */
  putSteps: (id, v) => putPlain((x) => kvPut('livestep:' + id, x), v),
  remove: (id) => Promise.all([kvDel('live:' + id), kvDel('livestep:' + id)]),
  all: () =>
    db().then(
      (d) =>
        new Promise((res, rej) => {
          const r = d.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys(IDBKeyRange.bound('live:', 'live:\uffff'));
          r.onsuccess = () => res((r.result || []).map((k) => String(k).slice(5)));
          r.onerror = () => rej(r.error);
        }),
    ).then((ids) => Promise.all(ids.map((id) => Promise.all([kvGet('live:' + id), kvGet('livestep:' + id).catch(() => null)]).then(([v, s]) => (v ? { id, ...withSteps(v, s) } : null))))).then((l) => l.filter(Boolean)),
};
/**
 * What a reply changed in the phone folder and you have not decided on yet (review mode), until you do (decision 714): a
 * record for each file, so that one more file does not write the others again.
 */
export const phoneReviews = {
  of: (id) => valuesIn(`review:${id}:`).catch(() => []),
  put: (id, at, path, v) => kvPut(`review:${id}:${at}:${path}`, v),
  remove: (id, at, path) => kvDel(`review:${id}:${at}:${path}`),
  removeAll: (id) => keysIn(`review:${id}:`).then((l) => Promise.all(l.map((k) => kvDel(`review:${id}:${k}`)))),
  /** Those of chats that are gone. Only the keys are read. */
  sweep: (ids) => keysIn('review:').then((l) => Promise.all(l.filter((k) => !ids.has(/^(.*?):\d+:/.exec(k)?.[1])).map((k) => kvDel('review:' + k)))),
};
/** Message vectors per chat (search by meaning, roleplay recall). */
export const vectors = {
  get: (id) => kvGet('vec:' + id).then((v) => v || null).catch(() => null),
  put: (id, v) => kvPut('vec:' + id, v),
  remove: (id) => kvDel('vec:' + id),
};
/**
 * Pictures made in chats (decision 486), kept apart from the chats: a Blob each under "pic:<id>", the chat holding only
 * "ocmpic:<id>" (picstore.js). A chat of hundreds of pictures was hundreds of MB in the page's memory – the WebView
 * process Android ends in the background – and was copied again on every save.
 */
export const pics = {
  keys: () => db().then((d) => new Promise((res, rej) => {
    const r = d.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys(IDBKeyRange.bound('pic:', 'pic:\uffff'));
    r.onsuccess = () => res((r.result || []).map((k) => String(k).slice(4)));
    r.onerror = () => rej(r.error);
  })),
  get: (id) => kvGet('pic:' + id).then((v) => v || null),
  put: (id, blob) => kvPut('pic:' + id, blob),
  remove: (id) => kvDel('pic:' + id),
};
/** The pictures of the characters that this page has, again: into a new database (decision 756). */
export const artAgain = async () => {
  for (const [id, v] of artMem) if (v) await art.put(id, v).catch(() => {});
};
export const art = {
  keys: artKeys,
  read: (id) => kvGet('art:' + id).then((v) => v || null),
  get: async (id) => {
    if (!id) return null;
    if (artMem.has(id)) return artMem.get(id);
    let v = null;
    try {
      v = (await kvGet('art:' + id)) || null;
    } catch {
      /* ignore */
    }
    artMem.set(id, v);
    return v;
  },
  put: async (id, dataUrl) => {
    artMem.set(id, dataUrl || null);
    // on a full phone it is shown, and stored with the character once there is room: a card came in without its picture for good (decision 755)
    if (dataUrl) await kvPut('art:' + id, dataUrl, false, FEW).catch((e) => (tryLater(e) && !held ? onSaveError?.(e) : Promise.reject(e)));
    else await kvDel('art:' + id);
  },
  remove: (id) => art.put(id, null),
  all: () => db().then((d) => new Promise((res, rej) => {
    const out = {};
    // only the art keys: the picture history (decision 320) keeps big pictures in the same store
    const r = d.transaction(KV_STORE).objectStore(KV_STORE).openCursor(IDBKeyRange.bound('art:', 'art:\uffff'));
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return res(out);
      if (String(c.key).startsWith('art:')) out[String(c.key).slice(4)] = c.value;
      c.continue();
    };
    r.onerror = () => rej(r.error);
  })),
};
/**
 * The Image tab's picture history (decision 320): each picture's file (a Blob) under "pic:<id>", what it was made with
 * under "picm:<id>", and its small copy for the grid under "pict:<id>" – the list reads the records only, the grid
 * the small copies it shows. Ids sort by time.
 */
const keysIn = (lo) => db().then((d) => new Promise((res, rej) => {
  const r = d.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys(IDBKeyRange.bound(lo, lo + '\uffff'));
  r.onsuccess = () => res((r.result || []).map((k) => String(k).slice(lo.length)));
  r.onerror = () => rej(r.error);
}));
const valuesIn = (lo) => db().then((d) => new Promise((res, rej) => {
  const r = d.transaction(KV_STORE).objectStore(KV_STORE).getAll(IDBKeyRange.bound(lo, lo + '\uffff'));
  r.onsuccess = () => res(r.result || []);
  r.onerror = () => rej(r.error);
}));
export const pictures = {
  /** Every picture's record (no file), oldest first. */
  list: () => valuesIn('picm:'),
  ids: () => keysIn('picm:'),
  file: (id) => kvGet('pic:' + id).then((v) => v || null),
  thumb: (id) => kvGet('pict:' + id).then((v) => v || '').catch(() => ''),
  /** A picture, its record and its small copy, in one write (all or none). */
  put: (meta, blob, thumb = '') => noRoom(() => weight(blob) + weight(thumb)) || db('readwrite').then((d) => new Promise((res, rej) => {
    const t = d.transaction(KV_STORE, 'readwrite');
    t.objectStore(KV_STORE).put(blob, 'pic:' + meta.id);
    t.objectStore(KV_STORE).put(meta, 'picm:' + meta.id);
    if (thumb) t.objectStore(KV_STORE).put(thumb, 'pict:' + meta.id);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('The save was aborted (is the phone out of storage?)'));
  })),
  remove: (ids) => db('readwrite').then((d) => new Promise((res, rej) => {
    const t = d.transaction(KV_STORE, 'readwrite');
    for (const id of [].concat(ids)) {
      t.objectStore(KV_STORE).delete('pic:' + id);
      t.objectStore(KV_STORE).delete('picm:' + id);
      t.objectStore(KV_STORE).delete('pict:' + id);
    }
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  })),
};
/** Transcripts made on the phone (decision 421): one record each, "asr:<id>" – the file's name, the pieces, a translation. */
export const transcripts = {
  list: () => valuesIn('asr:').then((l) => l.sort((a, b) => (b.at || 0) - (a.at || 0))),
  put: (t) => kvPut('asr:' + t.id, t),
  remove: (id) => kvDel('asr:' + id),
};
/** A merge of a backup that has not got to its end yet (decision 745): the chats come first, the characters, memories and settings last. */
export const mergeMark = {
  get: () => kvGet('merging'),
  put: () => kvPut('merging', Date.now()),
  done: () => kvDel('merging'),
};
/** When the files of chats were lost, once more (backup.js, filesGone): '' once they were looked for, undefined when this database has not heard of it (decision 762). */
export const lossMark = { get: () => kvGet('filesgone'), put: (at) => kvPut('filesgone', at, false, true) };
/** The temporary chats' ids once more (tempchats.js): what is in localStorage reaches the disk up to a minute late, and with it the app forgot whose files it had to delete (decision 745). */
export const tempList = {
  get: () => kvGet('temps').then((v) => (Array.isArray(v) ? v : [])),
  put: (ids) => (ids.length ? kvPut('temps', ids) : kvDel('temps')),
};
/** The tag list for prompt suggestions (decision 320): the parsed list, as the user imported it. */
export const tagList = {
  get: () => kvGet('tags:list').then((v) => v || null).catch(() => null),
  put: (v) => kvPut('tags:list', v),
  remove: () => kvDel('tags:list'),
};
const kvDel = (key) => (kvLater.delete(key), inCopy(key) && copyDropped([key]), db('readwrite')).then((d) => new Promise((res, rej) => {
  const t = d.transaction(KV_STORE, 'readwrite');
  t.objectStore(KV_STORE).delete(key);
  if (inCopy(key)) markCopy(t, key, true);
  t.oncomplete = () => res();
  t.onerror = () => rej(t.error);
  t.onabort = () => rej(t.error || new Error('Delete aborted')); // a full phone says only this: Replace would wait for ever
}));
