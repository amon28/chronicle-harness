// The app's IndexedDB: its name and object stores. store.js uses them; the backup worker (backup.worker.js) reads the
// same database on its own and cannot import store.js (it pulls in Capacitor), so the names live here (decision 410).
export const DB_NAME = 'chronicle';
export const STORE = 'conversations';
export const WS_STORE = 'workspaces';
// a chat's files, one record each, keyed [convId, path] (decision 259): the workspace record keeps the rest
export const FILE_STORE = 'wsfiles';
// a chat's messages, a record of their own keyed by the chat's id (decision 260): the chat's record keeps the rest
export const MSG_STORE = 'messages';
export const CK = '\u0000ck'; // the workspace record's checkpoints are a record of their own: id + CK
export const KV_STORE = 'kv';
// when a chat, the settings… changed last: "cp:<key>" in KV_STORE, written in the same moment as the thing itself, for the second copy (decision 758)
export const COPY_MARK = 'cp:';
// a chat's picture in KV_STORE, "pic:<id>" (decision 486): its fingerprint and its kind. The Image Studio's history keeps
// its files under "pic:" too, with ids of its own that never look like this – what lists "pic:" keys has to tell them
// apart, in the backup's worker as well (decision 604)
export const picIdOk = (id) => /^[0-9a-f]{16,64}\.(png|jpg|webp|gif)$/.test(String(id || ''));
