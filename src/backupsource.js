// Where the automatic backup's worker reads the chats and files from (decision 410): the app's IndexedDB, opened by the
// worker itself, one chat and one chat's files at a time – the same records store.js reads, the same shapes it returns.
import { STORE, WS_STORE, FILE_STORE, MSG_STORE, CK, KV_STORE } from './dbnames.js';

const req = (r) => new Promise((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));
/** One read-only transaction over stores; fn(...objectStores) → a function giving the result once it has completed. */
const read = (db, names, fn) =>
  new Promise((res, rej) => {
    const t = db.transaction(names, 'readonly');
    const out = fn(...names.map((n) => t.objectStore(n)));
    t.oncomplete = () => res(typeof out === 'function' ? out() : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('The read was aborted'));
  });

/** The backup source (backupzip.js) over an open database. */
export function idbSource(db) {
  return {
    // the chats' records only (their messages are apart), newest first – as conversations.heads()
    chatIds: async () => ((await req(db.transaction(STORE).objectStore(STORE).getAll())) || []).sort((a, b) => b.updatedAt - a.updatedAt).map((c) => c.id),
    chat: (id) =>
      read(db, [STORE, MSG_STORE], (cs, ms) => {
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
    wsIds: async () => ((await req(db.transaction(WS_STORE).objectStore(WS_STORE).getAllKeys())) || []).filter((k) => !String(k).endsWith(CK)),
    ws: (id) =>
      read(db, [WS_STORE, FILE_STORE], (ws, fs) => {
        const m = ws.get(id);
        let vals = null;
        let keys = null;
        const range = IDBKeyRange.bound([id], [id, []]);
        m.onsuccess = () => {
          if (!m.result?.split) return;
          vals = fs.getAll(range);
          keys = fs.getAllKeys(range);
        };
        return () => {
          const rec = m.result;
          if (!rec || !rec.split) return rec;
          const files = {};
          (keys?.result || []).forEach((k, i) => (files[k[1]] = vals.result[i]));
          return { ...rec, files };
        };
      }),
    artKeys: async () => ((await req(db.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys())) || []).map(String).filter((k) => k.startsWith('art:')).map((k) => k.slice(4)),
    art: async (id) => (await req(db.transaction(KV_STORE).objectStore(KV_STORE).get('art:' + id))) || null,
    // decision 486: the pictures made in chats (a Blob each)
    picKeys: async () => ((await req(db.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys(IDBKeyRange.bound('pic:', 'pic:\uffff')))) || []).map((k) => String(k).slice(4)),
    pic: async (id) => {
      const b = await req(db.transaction(KV_STORE).objectStore(KV_STORE).get('pic:' + id));
      return b && typeof b.arrayBuffer === 'function' ? new Uint8Array(await b.arrayBuffer()) : null;
    },
  };
}
