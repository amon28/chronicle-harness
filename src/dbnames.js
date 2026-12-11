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
