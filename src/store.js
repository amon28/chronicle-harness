// Tiny IndexedDB wrapper for conversations + localStorage for settings.
import { callSite, noteSite } from './perf.js';
import { setOwnKeys } from './ownkeys.js';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { DB_NAME, STORE, WS_STORE, FILE_STORE, MSG_STORE, CK, KV_STORE } from './dbnames.js';
// a chat's files are records of their own (decision 259), its messages too (decision 260), the workspace's checkpoints
// too; settings (personas, cards, lorebooks, memories…) are in KV_STORE – far more room than localStorage

let dbPromise;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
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
    }).then((d) => fromOldName(d).then(() => d));
  }
  return dbPromise;
}

/**
 * The database was called "opencode-mobile" before the app was renamed (decision 217). An install that has it (the
 * app updated in place) gets everything copied into "chronicle" once, record by record, before anything reads it;
 * the old one is left as it was (nothing is lost if this is cut short – it runs again until it has finished).
 */
export const OLD_DB_NAME = 'opencode-mobile';
const MIGRATED = '__copiedFromOldName';
const req2p = (r) => new Promise((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));
async function fromOldName(d) {
  try {
    if (!indexedDB.databases) return;
    if (!(await indexedDB.databases()).some((x) => x.name === OLD_DB_NAME)) return;
    if (await req2p(d.transaction(KV_STORE).objectStore(KV_STORE).get(MIGRATED))) return;
    const old = await req2p(indexedDB.open(OLD_DB_NAME));
    try {
      for (const name of [STORE, WS_STORE, KV_STORE]) {
        if (!old.objectStoreNames.contains(name)) continue;
        const keys = await req2p(old.transaction(name).objectStore(name).getAllKeys());
        for (const k of keys) {
          const v = await req2p(old.transaction(name).objectStore(name).get(k));
          if (v === undefined) continue;
          await new Promise((res, rej) => {
            const t = d.transaction(name, 'readwrite');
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
  } catch (e) {
    console.warn('Copying the data from the old database failed:', e?.message || e);
  }
}

function tx(mode, fn, store = STORE) {
  const site = callSite(3); // 🩺: who asked, for a slow frame after it (decision 247)
  return db().then(
    (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(store, mode);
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

/** One transaction over the chats' records and their messages. */
function convTx(mode, fn) {
  return db().then(
    (d) =>
      new Promise((res, rej) => {
        const t = d.transaction([STORE, MSG_STORE], mode);
        const out = fn(t.objectStore(STORE), t.objectStore(MSG_STORE));
        t.oncomplete = () => res(typeof out === 'function' ? out() : out);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error('The save was aborted (is the phone out of storage?)'));
      }),
  );
}
/** Does this chat object carry its messages? (one whose messages are not loaded yet has none of its own, decision 260) */
const hasMessages = (c) => Object.prototype.propertyIsEnumerable.call(c, 'messages') && Array.isArray(c.messages);
function convMeta(c) {
  const out = {};
  for (const k of Object.keys(c)) if (k !== 'messages') out[k] = c[k];
  out.split = 1;
  return out;
}
/**
 * Chats: { id, title, …, messages } to the app; in the database the chat's record and its messages apart (decision 260).
 * A chat saved by an earlier version (messages in its record) is read as it is and saved apart from then on. A chat
 * whose messages are not loaded yet is saved without them: its stored messages stay as they are.
 */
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
  heads: () => tx('readonly', (s) => s.getAll()).then((l) => (l || []).sort((a, b) => b.updatedAt - a.updatedAt)),
  /** One chat's messages (saved apart), or null. */
  messagesOf: (id) => tx('readonly', (s) => s.get(id), MSG_STORE).then((m) => m || null),
  // a failed chat save is said like a failed settings save (decision 256), and still rejects for the caller
  // a temporary chat is never written, whoever saves it (decision 588)
  put: (c) =>
    c?.temp ? Promise.resolve() : putPlain(
      (v) =>
        convTx('readwrite', (cs, ms) => {
          cs.put(convMeta(v));
          if (hasMessages(v)) ms.put(v.messages, v.id);
        }),
      c,
    ).catch((e) => (onSaveError?.(e), Promise.reject(e))),
  remove: (id) =>
    convTx('readwrite', (cs, ms) => {
      cs.delete(id);
      ms.delete(id);
    }),
  clear: () =>
    convTx('readwrite', (cs, ms) => {
      cs.clear();
      ms.clear();
    }),
};

/** One transaction over the workspace records and their files. fn(ws, files) → what to resolve with (read at the end). */
function wsTx(mode, fn) {
  return db().then(
    (d) =>
      new Promise((res, rej) => {
        const t = d.transaction([WS_STORE, FILE_STORE], mode);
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
    wsTx('readwrite', (ws, fs) => {
      fs.delete(filesOf(w.id));
      for (const [p, f] of Object.entries(w.files || {})) fs.put(plainFile(f), [w.id, p]);
      ws.put(wsMeta(w));
      if (w.checkpoints?.length) ws.put({ id: w.id + CK, list: w.checkpoints });
      else ws.delete(w.id + CK);
    }).catch((e) => (onSaveError?.(e), Promise.reject(e))),
  /** Only what changed: these files written, those removed, the record, and the checkpoints when `ck`. */
  putChanged: (w, { put = [], del = [], ck = false } = {}) =>
    wsTx('readwrite', (ws, fs) => {
      for (const p of del) fs.delete([w.id, p]);
      for (const p of put) if (w.files[p]) fs.put(plainFile(w.files[p]), [w.id, p]);
      ws.put(wsMeta(w));
      if (ck) {
        if (w.checkpoints?.length) ws.put({ id: w.id + CK, list: w.checkpoints });
        else ws.delete(w.id + CK);
      }
    }).catch((e) => (onSaveError?.(e), Promise.reject(e))),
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
const kvPut = (key, value) => db().then((d) => new Promise((res, rej) => {
  const t = d.transaction(KV_STORE, 'readwrite');
  t.objectStore(KV_STORE).put(value, key);
  t.oncomplete = () => res();
  t.onerror = () => rej(t.error);
  t.onabort = () => rej(t.error || new Error('Write aborted'));
}));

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
async function readSecrets() {
  if (!secureOk) return null;
  try {
    const r = await SecureStore.get({ name: 'secrets' });
    secretsJson = r?.value ?? null;
    return r?.value ? JSON.parse(r.value) : null;
  } catch (e) {
    if (/DECRYPT/i.test(e?.code || e?.message || '')) setTimeout(() => onSecretsLost?.(e), 0);
    else secureOk = false; // plugin missing (old native build) → keep keys with the settings
    return null;
  }
}

/**
 * Load settings into memory before the app starts. Settings used to live in localStorage (~5 MB, and
 * writes failed silently when full); they're moved to IndexedDB once.
 */
export async function initSettings() {
  let s = null;
  try {
    s = await kvGet('settings');
  } catch {
    /* IndexedDB unavailable → fall back below */
  }
  if (!s) {
    try {
      s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    } catch {
      s = null;
    }
    if (s) {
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
  const sec = await readSecrets();
  mergeSecrets(settingsCache, sec);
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
  if (fresh || (secureOk && s && hasPlainSecrets(s))) {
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
export function saveSettings(s) {
  if (restored) return saving || Promise.resolve();
  settingsCache = s;
  pendingSave = s;
  setOwnKeys(splitSecrets(s).secrets);
  if (saving) return saving;
  saving = (async () => {
    while (pendingSave) {
      const snap = pendingSave;
      pendingSave = null;
      try {
        let toStore = snap;
        if (secureOk) {
          const { secrets, clean } = splitSecrets(snap);
          const json = JSON.stringify(secrets);
          try {
            if (json !== secretsJson) {
              await SecureStore.set({ name: 'secrets', value: json });
              secretsJson = json;
            }
            toStore = clean;
          } catch {
            secureOk = false; // couldn't encrypt → keep the keys with the settings rather than lose them
          }
        }
        await putPlain((v) => kvPut('settings', v), toStore);
      } catch (e) {
        onSaveError?.(e);
      }
    }
    saving = null;
  })();
  return saving;
}
/**
 * The settings of a restored backup: the last ones saved before the app starts again (decision 605). Until then the
 * rest of the app still has the old ones, and a save of those (a mod's storage, a model list that just came) put them
 * back over the restored personas, memories and keys.
 */
export function saveRestoredSettings(s) {
  const done = saveSettings(s);
  restored = true;
  return done;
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
  remove: (id) => kvDel('live:' + id),
  all: () =>
    db().then(
      (d) =>
        new Promise((res, rej) => {
          const r = d.transaction(KV_STORE).objectStore(KV_STORE).getAllKeys(IDBKeyRange.bound('live:', 'live:\uffff'));
          r.onsuccess = () => res((r.result || []).map((k) => String(k).slice(5)));
          r.onerror = () => rej(r.error);
        }),
    ).then((ids) => Promise.all(ids.map((id) => kvGet('live:' + id).then((v) => (v ? { id, ...v } : null))))).then((l) => l.filter(Boolean)),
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
    if (dataUrl) await kvPut('art:' + id, dataUrl);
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
  put: (meta, blob, thumb = '') => db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(KV_STORE, 'readwrite');
    t.objectStore(KV_STORE).put(blob, 'pic:' + meta.id);
    t.objectStore(KV_STORE).put(meta, 'picm:' + meta.id);
    if (thumb) t.objectStore(KV_STORE).put(thumb, 'pict:' + meta.id);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('The save was aborted (is the phone out of storage?)'));
  })),
  remove: (ids) => db().then((d) => new Promise((res, rej) => {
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
/** The tag list for prompt suggestions (decision 320): the parsed list, as the user imported it. */
export const tagList = {
  get: () => kvGet('tags:list').then((v) => v || null).catch(() => null),
  put: (v) => kvPut('tags:list', v),
  remove: () => kvDel('tags:list'),
};
const kvDel = (key) => db().then((d) => new Promise((res, rej) => {
  const t = d.transaction(KV_STORE, 'readwrite');
  t.objectStore(KV_STORE).delete(key);
  t.oncomplete = () => res();
  t.onerror = () => rej(t.error);
}));
