// The second copy of the chats (decision 758), off the screen's thread: reads one thing from the app's database, packs it (gzip, whose check sum
// tells a damaged file), and unpacks it again. The database is only read here, a connection of its own as in backup.worker.js.
import { DB_NAME, KV_STORE, MSG_STORE, STORE, COPY_MARK } from './dbnames.js';
import { b64FromBytes } from './bytes64.js';
import { ONE, noPics, picsOf, putPics, refOf, somePics } from './copyrule.js';
import { decodeValue, encodeValue } from './movedata.js';
import { withoutSecrets } from './secretsout.js';

let db = null;
const open = () =>
  new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME);
    r.onupgradeneeded = () => r.transaction.abort(); // thrown away just now: the app makes it, not this
    r.onsuccess = () => {
      db = r.result;
      db.onclose = db.onversionchange = () => (db?.close(), (db = null));
      res();
    };
    r.onerror = () => rej(r.error || new Error('The app data could not be opened'));
  });
/** Packs these texts one after another: a chat of 50 MB as one text, and as bytes beside it, took 560 MB for a moment (decision 758). */
async function zipped(texts) {
  const c = new CompressionStream('gzip'), w = c.writable.getWriter(), enc = new TextEncoder();
  const out = new Response(c.readable).arrayBuffer();
  let plain = 0;
  for (const t of texts) {
    const b = enc.encode(t);
    plain += b.length;
    await w.write(b);
  }
  await w.close();
  return { zip: new Uint8Array(await out), plain };
}
/** The JSON of a chat in pieces of some 100 KB. Its pictures go into found, each once, and their names stand in their places. */
function* chatJson(key, { rec, messages }, found) {
  const put = (url) => {
    const ref = refOf(url);
    found.delete(ref); // (one shown again later in the chat is a newer one)
    found.set(ref, url);
    return ref;
  };
  let text = `{"v":1,"key":${JSON.stringify(key)},"value":{`;
  if (messages) {
    text += '"messages":[';
    for (let i = 0; i < messages.length; i++) {
      text += (i ? ',' : '') + noPics(encodeValue(messages[i]) ?? 'null', put).text;
      if (text.length > 1e5) yield text, (text = '');
    }
    text += '],';
  }
  text += `"rec":${noPics(encodeValue(rec), put).text}`; // (a chat of an early version has its messages in here)
  if (found.size) text += `,"pics":${JSON.stringify([...found.keys()])}`;
  yield text + '}}';
}
async function unzipped(data) {
  const s = atob(data);
  const zip = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) zip[i] = s.charCodeAt(i);
  // (not through a Blob: Chromium may keep a big one on the full disk, and what failed there read as a damaged file, which is deleted)
  const d = new DecompressionStream('gzip'), w = d.writable.getWriter();
  w.write(zip).then(() => w.close()).catch(() => {}); // (what was wrong with it comes out below)
  const text = await new Response(d.readable).text();
  return /"__(b64|map|set)"/.test(text) ? decodeValue(text) : JSON.parse(text); // (looking at each value takes three times as long)
}

/** One thing as it is now, with the mark of its last change, both of one moment. null: it is not there. */
async function read(key) {
  if (!db) await open();
  const t = db.transaction([STORE, MSG_STORE, KV_STORE]);
  const get = (store, k) => t.objectStore(store).get(k);
  const mark = get(KV_STORE, COPY_MARK + key);
  const chat = /^chat:([^]*)$/.exec(key)?.[1];
  const a = chat == null ? get(KV_STORE, key) : get(STORE, chat);
  const b = chat == null ? null : get(MSG_STORE, chat);
  await new Promise((res, rej) => ((t.oncomplete = res), (t.onerror = t.onabort = () => rej(t.error))));
  if (a.result === undefined) return null;
  return { stamp: Math.max(0, mark.result || 0), value: chat == null ? a.result : { rec: a.result, messages: b.result } };
}

const work = {
  /** photos: which of the chat's are in the copy (their stamp): the same again are not packed. noPhotos: only say which they are. */
  async pack({ key, noKeys, temp = [], photos, noPhotos }) {
    const r = await read(key);
    if (!r) return null;
    if (key === 'settings') {
      if (noKeys) withoutSecrets(r.value); // (no Keystore on this phone: they stand in the database, and in no second place)
      if (temp.length && Array.isArray(r.value.lorebooks)) r.value.lorebooks = r.value.lorebooks.filter((b) => !b.chatId || !temp.includes(b.chatId));
    }
    const isChat = key.startsWith('chat:'), found = new Map();
    const { zip, plain } = await zipped(isChat ? chatJson(key, r.value, found) : [encodeValue({ v: 1, key, value: r.value })]);
    const out = { stamp: r.stamp, plain, size: zip.length, data: zip.length > ONE ? null : b64FromBytes(zip) };
    if (isChat) {
      const { stamp, pics } = somePics(found);
      out.photos = { stamp };
      if (stamp && stamp !== photos && !noPhotos) {
        const z = (await zipped([JSON.stringify({ v: 1, key: picsOf(key), value: pics })])).zip;
        Object.assign(out.photos, { size: z.length, data: b64FromBytes(z) });
      }
    }
    return out;
  },
  /** photos: the file with the chat's photos, if there is one. A damaged one costs only the photos. */
  async unpack({ key, data, photos }) {
    const r = await unzipped(data);
    if (r?.v !== 1 || r.key !== key || r.value === undefined) throw new Error('not what its name says');
    const refs = key.startsWith('chat:') && r.value.pics;
    if (Array.isArray(refs)) {
      delete r.value.pics;
      const p = photos ? await unzipped(photos).catch(() => null) : null;
      const missing = putPics(r.value, refs, (p?.key === picsOf(key) && p.value) || {});
      if (missing && r.value.rec?.updatedAt) r.value.rec.updatedAt -= 1; // (a little older than the chat it was: the same chat in a backup, with its pictures, may take its place)
    }
    return r.value;
  },
};
self.onmessage = async ({ data: m }) => {
  try {
    self.postMessage({ id: m.id, value: await work[m.op](m) });
  } catch (e) {
    // bad: the file is damaged (not: too little memory for it just now)
    self.postMessage({ id: m.id, error: String(e?.message || e), bad: m.op === 'unpack' && !(e instanceof RangeError) });
  }
};
