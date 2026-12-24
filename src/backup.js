// Backup & restore: one .zip with backup.json (chats, personas, memories, settings)
// and workspaces/<chatId>/<path> for every chat's sandbox files.
import { unzipSync, strToU8, strFromU8 } from 'fflate';
import { writeBackupZip, concat } from './backupzip.js';
import { conversations, workspaces, art, kvMove, pics } from './store.js';
import { picIdOk, picType } from './picstore.js';
import { tempIds } from './tempchats.js';
import { encodeValue, decodeValue, localEntries, putLocalEntries } from './movedata.js';
import { openZip, isGzip } from './zipread.js';
import { deleteWorkspace, mergeWorkspace } from './sandbox.js';
import { mergeDecks } from './flashcards.js';

const SECRET_KEYS = ['apiKey', 'exaKey', 'ghToken', 'microlinkKey', 'githubToken', 'githubRefresh', 'githubSshKey', 'civitaiKey', 'elevenKey', 'localApiKey'];
/** An address without the user name and password written into it (https://name:password@host). */
const withoutLogin = (url) => String(url).replace(/^(\s*[a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
/**
 * Settings without any key or token: the top-level ones, each provider's key, each MCP server's token, sign-in, extra
 * headers (where an API key goes) and the secret of its local bridge (decision 273: those two were exported as they
 * were).
 */
export function withoutSecrets(s) {
  SECRET_KEYS.forEach((k) => delete s[k]);
  if (Array.isArray(s.providers)) s.providers = s.providers.map((p) => ({ ...p, apiKey: '', adminKey: '' }));
  if (Array.isArray(s.mcpServers))
    s.mcpServers = s.mcpServers.map((m) => {
      const { token: _t, oauth: _o, headers: _h, bridgeSecret: _b, ...rest } = m; // the sign-in (access + refresh token) is a key too
      return rest;
    });
  // a PC agent's bridge secret; the phone's own Claude Code agent never stores one (claudecode.js)
  if (Array.isArray(s.acpAgents)) s.acpAgents = s.acpAgents.map(({ secret: _s, ...rest }) => rest);
  if (Array.isArray(s.pcFiles)) s.pcFiles = s.pcFiles.map(({ secret: _s, ...rest }) => rest); // Files on my PC (decision 223)
  // Settings › 🤖 Automation: with its token any app on a phone can run prompts through chronicle://run (decision 604)
  if (Array.isArray(s.automation)) s.automation = s.automation.map((c) => ({ ...c, token: '' }));
  if (s.proxyUrl) s.proxyUrl = withoutLogin(s.proxyUrl);
  if (Array.isArray(s.agentKeys)) s.agentKeys = s.agentKeys.map((k) => ({ ...k, value: '' })); // Keys for agents (decision 597): the names stay, to be filled in again
  // another phone's pairing (decision 322): its code is for one lending session on one Wi-Fi
  if (s.ondevice?.lanUse) s.ondevice = { ...s.ondevice, lanUse: undefined };
  return s;
}
export const BACKUP_VERSION = 1;
const freshSecret = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The backup as a stream: the zip is written piece by piece to sink(Uint8Array) (about 1 MB at a time); the chats and
 * every chat's files are read one at a time, so a big backup never has to fit in memory at once (backupzip.js).
 * Returns { size, stats }. pause: awaited between pieces (the automatic backup waits there while you type). history: gives
 * the Image Studio's pictures as [name, bytes], when you asked for them (decision 614).
 */
export async function streamBackup(settings, { includeKeys = false, everything = false, onProgress, pause = null, history = null } = {}, sink) {
  const head = backupHead(settings, { includeKeys, everything });
  const src = {
    chatIds: () => conversations.ids(),
    chat: (id) => conversations.get(id),
    wsIds: () => workspaces.ids(),
    ws: (id) => workspaces.get(id),
    artKeys: () => art.keys(),
    art: (id) => art.read(id),
    picKeys: () => pics.keys(),
    pic: async (id) => {
      const b = await pics.get(id);
      return b && typeof b.arrayBuffer === 'function' ? new Uint8Array(await b.arrayBuffer()) : null;
    },
    ...(history ? { history } : {}),
    extras: async function* () {
      const temp = tempIds();
      for (const k of await kvMove.keys().catch(() => [])) {
        if (temp.includes(k.replace(/^\w+:/, ''))) continue; // a temporary chat's (decision 604)
        const v = await kvMove.get(k).catch(() => null);
        if (v != null) yield [`extra/kv/${encodeURIComponent(k)}.json`, strToU8(encodeValue(v)), true];
      }
      yield ['extra/local.json', strToU8(JSON.stringify(localEntries())), false];
    },
  };
  const r = await writeBackupZip(src, { head, everything, onProgress, pause, temp: tempIds() }, sink);
  return { size: r.size, stats: { ...r.stats, personas: (head.settings.personas || []).length, memories: (head.settings.memories || []).length } };
}

/**
 * The same backup made in a worker (decision 410): the chats are read, turned into JSON and compressed off the screen's
 * thread, and only the finished pieces come back here for sink. Export everything and one with the picture history
 * (read with the app's own stores) and a WebView without workers make it here, as before; so does a worker that could not start.
 */
export function streamBackupOffThread(settings, opts = {}, sink) {
  const here = () => streamBackup(settings, opts, sink);
  if (opts.everything || opts.history || typeof Worker === 'undefined' || globalThis.__ocmNoBackupWorker) return here();
  const head = backupHead(settings, opts);
  let w;
  try {
    w = new Worker(new URL('./backup.worker.js', import.meta.url), { type: 'module' });
  } catch {
    return here();
  }
  return new Promise((resolve, reject) => {
    let heard = false;
    w.onmessage = async (e) => {
      heard = true;
      const m = e.data || {};
      if (m.progress) return opts.onProgress?.(m.progress);
      if (m.chunk) {
        try {
          await opts.pause?.(); // still not in the middle of your typing: writing goes through the screen's thread
          await sink(m.chunk);
          w.postMessage({ type: 'ack' });
        } catch (err) {
          w.terminate();
          reject(err);
        }
        return;
      }
      w.terminate();
      if (m.error) reject(new Error(m.error));
      else resolve({ size: m.size, stats: { ...m.stats, personas: (head.settings.personas || []).length, memories: (head.settings.memories || []).length } });
    };
    w.onerror = (e) => {
      w.terminate();
      // the worker did not start (nothing was written yet): made here instead
      if (!heard) here().then(resolve, reject);
      else reject(new Error(e?.message || 'The backup stopped'));
    };
    w.postMessage({ type: 'start', head, temp: tempIds() });
  });
}

/** What backup.json starts with: the app, the format, when, and the settings (without the keys unless asked). */
export function backupHead(settings, { includeKeys = false, everything = false } = {}) {
  const s = JSON.parse(JSON.stringify(settings));
  // everything (to move to another app or phone, decision 218): the keys always, and the extras
  if (!includeKeys && !everything) withoutSecrets(s);
  // the phone's models for programs in Linux (decision 620): the key is this phone's alone, and another phone does not
  // open its port because a backup said so – not even in a backup with the keys
  delete s.localApiKey;
  delete s.localApi;
  // a temporary chat's own lorebook goes when you leave it: not into a backup made meanwhile (decision 604)
  const temp = tempIds();
  if (temp.length && Array.isArray(s.lorebooks)) s.lorebooks = s.lorebooks.filter((b) => !b.chatId || !temp.includes(b.chatId));
  return { app: 'chronicle', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), settings: s };
}

/** The whole backup in memory (small backups, tests). */
export async function buildBackup(settings, opts = {}) {
  const parts = [];
  const { stats } = await streamBackup(settings, opts, (c) => void parts.push(c));
  return { zip: concat(parts), stats };
}

export function readBackup(bytes) {
  let entries;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error('This is not a valid backup file');
  }
  if (!entries['backup.json']) throw new Error('backup.json is missing – not a Chronicle backup');
  const data = JSON.parse(strFromU8(entries['backup.json']));
  // backups made before the rename (as "opencode-mobile") restore too: that is how data moves to the new app id
  if (data.app !== 'chronicle' && data.app !== 'opencode-mobile') throw new Error('Not a Chronicle backup');
  let meta = null;
  try {
    meta = entries['workspaces.json'] ? JSON.parse(strFromU8(entries['workspaces.json'])) : null;
  } catch {
    /* a damaged list: the files still come back, with today's date */
  }
  const ws = {};
  for (const [name, d] of Object.entries(entries)) {
    const m = name.match(/^workspaces\/([^/]+)\/(.+)$/);
    if (!m || name.endsWith('/')) continue;
    (ws[m[1]] ||= Object.create(null))[m[2]] = wsFile(meta, m[1], m[2], d);
  }
  const artFiles = {};
  const picFiles = {};
  for (const [name, d] of Object.entries(entries)) {
    const m = name.match(/^art\/([^/]+)\.txt$/);
    if (m) artFiles[m[1]] = strFromU8(d);
    const p = name.match(/^pics\/([^/]+)$/); // decision 486
    if (p && picIdOk(p[1])) picFiles[p[1]] = d;
  }
  // "Export everything": git histories, search indexes, the app's own lists (decision 218)
  const kv = {};
  let local = null;
  for (const [name, d] of Object.entries(entries)) {
    const m = name.match(/^extra\/kv\/(.+)\.json$/);
    if (m) kv[decodeURIComponent(m[1])] = strFromU8(d);
  }
  try {
    if (entries['extra/local.json']) local = JSON.parse(strFromU8(entries['extra/local.json']));
  } catch {
    /* damaged: left out */
  }
  return { data, ws, art: artFiles, pics: picFiles, ...(meta ? { meta } : {}), ...(Object.keys(kv).length || local ? { extra: { kv, local } } : {}) };
}

/** A workspace file from the zip, with its mode, exec bit, date and writer from workspaces.json. */
function wsFile(meta, id, path, d) {
  const k = Object.hasOwn(meta || {}, id) && Object.hasOwn(meta[id] || {}, path) ? meta[id][path] : {};
  const f = { data: d, mtime: k.mtime > 0 ? k.mtime : Date.now() };
  if (typeof k.mode === 'number') (f.mode = k.mode & 0o777), (f.exec = (f.mode & 0o111) !== 0);
  else if (typeof k.exec === 'boolean') f.exec = k.exec;
  if (typeof k.by === 'string') f.by = k.by;
  return f;
}

/**
 * A backup read straight from its file, one entry at a time (decision 220): only backup.json, the file list, pictures
 * and the small extras are read now; each chat's files when that chat is restored – a big "Export everything" no
 * longer has to fit in memory twice. ws is then a function (chat id → its files). Throws with the real reason.
 */
export async function readBackupFile(blob) {
  if (await isGzip(blob)) throw new Error('That is the Linux home archive (.tar.gz): bring it back with 🐧 Import Linux home… (after setting up Linux). Restore takes the .zip.');
  let z;
  try {
    z = await openZip(blob);
  } catch (e) {
    throw new Error(`This is not a backup zip – ${e.message}`);
  }
  if (!z.has('backup.json')) throw new Error('backup.json is missing – not a Chronicle backup');
  let data;
  try {
    data = JSON.parse(strFromU8(await z.get('backup.json')));
  } catch (e) {
    throw new Error(`The backup's backup.json could not be read (${e.message})`);
  }
  // backups made before the rename (as "opencode-mobile") restore too: that is how data moves to the new app id
  if (data.app !== 'chronicle' && data.app !== 'opencode-mobile') throw new Error('Not a Chronicle backup');
  let meta = null;
  try {
    meta = z.has('workspaces.json') ? JSON.parse(strFromU8(await z.get('workspaces.json'))) : null;
  } catch {
    /* a damaged list: the files still come back, with today's date */
  }
  const byChat = new Map();
  const artFiles = {};
  const picFiles = {}; // decision 486: read when they are put back
  const kv = {};
  let local = null;
  let history = null; // the Image Studio's pictures (decision 614): { pictures: records, get(file) }
  // a file damaged in the zip (a checksum that does not match) is left out and named, the rest still comes back
  const damaged = [];
  const getOr = async (name) => {
    try {
      return await z.get(name);
    } catch (e) {
      damaged.push(e.message);
      return null;
    }
  };
  for (const name of z.names) {
    let m = name.match(/^workspaces\/([^/]+)\/(.+)$/);
    if (m) {
      if (!byChat.has(m[1])) byChat.set(m[1], []);
      byChat.get(m[1]).push(m[2]);
      continue;
    }
    m = name.match(/^art\/([^/]+)\.txt$/);
    if (m) {
      const d = await getOr(name);
      if (d) artFiles[m[1]] = strFromU8(d);
      continue;
    }
    m = name.match(/^pics\/([^/]+)$/);
    if (m && picIdOk(m[1])) {
      picFiles[m[1]] = () => getOr(name);
      continue;
    }
    m = name.match(/^extra\/kv\/(.+)\.json$/);
    if (m) kv[decodeURIComponent(m[1])] = () => getOr(name).then((d) => (d ? strFromU8(d) : null)); // read when it is put back
  }
  try {
    if (z.has('extra/local.json')) local = JSON.parse(strFromU8(await z.get('extra/local.json')));
  } catch {
    /* damaged: left out */
  }
  if (z.has('history.json')) {
    try {
      const list = JSON.parse(strFromU8(await z.get('history.json'))).pictures;
      if (Array.isArray(list)) history = { pictures: list.filter((r) => typeof r?.file === 'string' && r.file.startsWith('pictures/') && z.has(r.file)), get: getOr };
    } catch {
      damaged.push('the list of the picture history');
    }
  }
  const ws = async (id) => {
    const paths = byChat.get(id);
    if (!paths) return null;
    const files = Object.create(null);
    for (const path of paths) {
      const d = await getOr(`workspaces/${id}/${path}`);
      if (d) files[path] = wsFile(meta, id, path, d);
    }
    return files;
  };
  return { data, ws, wsCount: byChat.size, damaged, art: artFiles, pics: picFiles, ...(history?.pictures.length ? { history } : {}), ...(meta ? { meta } : {}), ...(Object.keys(kv).length || local ? { extra: { kv, local } } : {}) };
}

/**
 * Apply a parsed backup. mode 'merge' keeps everything on the phone and adds what's missing
 * (newer copy of a chat wins, a file only the phone has stays); 'replace' puts the backup's chats and settings in
 * place of the phone's (keeping the current API keys if the backup has none). What the backup does not have is deleted
 * last, when everything else is written (decision 650): a restore that failed half way had deleted every chat first.
 * Returns { settings, stats, removed: [the locked chats that went, with their messages] }.
 */
/** Same memory on both sides: the more recently edited one wins. Memories only one side has are all kept. */
export function mergeMemories(mine = [], theirs = []) {
  const ms = new Map(mine.map((m) => [m.id, m]));
  for (const m of theirs) {
    const cur = ms.get(m.id);
    if (!cur || (m.updatedAt || 0) > (cur.updatedAt || 0)) ms.set(m.id, m);
  }
  return [...ms.values()];
}

export async function applyBackup({ data, ws, art: artFiles = {}, pics: picFiles = {}, extra = null, damaged = null }, mode, current) {
  const b = data.settings || {};
  let settings;
  if (mode === 'replace') {
    settings = { ...b };
    SECRET_KEYS.forEach((k) => {
      if (!settings[k] && current[k]) settings[k] = current[k];
    });
    if (current.localApiKey) settings.localApiKey = current.localApiKey; // never one from a file (decision 620)
    else delete settings.localApiKey;
    // a backup made without keys: the keys already on this phone stay with their providers and servers
    const keyOf = new Map((current.providers || []).map((p) => [p.id, p.apiKey]));
    const adminOf = new Map((current.providers || []).map((p) => [p.id, p.adminKey]));
    settings.providers = (settings.providers || []).map((p) => (p.apiKey || !keyOf.get(p.id) ? p : { ...p, apiKey: keyOf.get(p.id) })).map((p) => (p.adminKey || !adminOf.get(p.id) ? p : { ...p, adminKey: adminOf.get(p.id) }));
    const mcpOf = new Map((current.mcpServers || []).map((m) => [m.id, m]));
    const acpOf = new Map((current.acpAgents || []).map((a) => [a.id, a.secret]));
    if (Array.isArray(settings.acpAgents)) settings.acpAgents = settings.acpAgents.map((a) => (a.secret || !acpOf.get(a.id) ? a : { ...a, secret: acpOf.get(a.id) }));
    const pcOf = new Map((current.pcFiles || []).map((a) => [a.id, a.secret]));
    if (Array.isArray(settings.pcFiles)) settings.pcFiles = settings.pcFiles.map((a) => (a.secret || !pcOf.get(a.id) ? a : { ...a, secret: pcOf.get(a.id) }));
    // the apps that may run prompts here (decision 604): their tokens are not in a backup without keys, so this phone's
    // stay, by the caller's name. One that has none on either side goes: without a token it can run nothing
    const callers = current.automation || [];
    if (Array.isArray(settings.automation)) settings.automation = settings.automation.map((c) => (c.token ? c : { ...c, token: callers.find((x) => x.name === c.name && (x.package || '') === (c.package || ''))?.token || '' })).filter((c) => c.token);
    if (current.localApi) settings.localApi = current.localApi; // this phone's own (decision 620)
    else delete settings.localApi;
    if (settings.proxyUrl && settings.proxyUrl === withoutLogin(current.proxyUrl || '')) settings.proxyUrl = current.proxyUrl;
    // Keys for agents (decision 597): one on this phone stays as it is here – its hosts too, so that a backup cannot send
    // a value to another address than the one it was saved for
    const agentKeyOf = new Map((current.agentKeys || []).map((k) => [k.id, k]));
    if (settings.agentKeys || agentKeyOf.size) settings.agentKeys = [...(settings.agentKeys || []).filter((k) => !agentKeyOf.has(k.id) && ![...agentKeyOf.values()].some((c) => c.name === k.name)), ...agentKeyOf.values()];
    settings.mcpServers = (settings.mcpServers || []).map((m) => (m.token || m.oauth || !mcpOf.get(m.id) ? m : { ...m, ...(mcpOf.get(m.id).token ? { token: mcpOf.get(m.id).token } : {}), ...(mcpOf.get(m.id).oauth ? { oauth: mcpOf.get(m.id).oauth } : {}) }));
    // the headers too (decision 273) – unless the backup has its own
    settings.mcpServers = settings.mcpServers.map((m) => (m.headers || !mcpOf.get(m.id)?.headers ? m : { ...m, headers: mcpOf.get(m.id).headers }));
  } else {
    settings = { ...current };
    const byId = (list) => new Map((list || []).map((x) => [x.id, x]));
    const ps = byId(current.personas);
    for (const p of b.personas || []) if (!ps.has(p.id)) ps.set(p.id, p);
    settings.personas = [...ps.values()];
    settings.memories = mergeMemories(current.memories, b.memories);
    if (current.decks || b.decks) settings.decks = mergeDecks(current.decks, b.decks); // flashcards (decision 616)
    // decision 511: the Skills page's skills, recipes, regex scripts, hooks and mods too – Replace brought them back,
    // Merge left them behind without a word
    // decision 604: and your own endpoints and PC agents (a merged chat could point at one that was not here), Files on my
    // PC, paired PCs and packs
    for (const key of ['providers', 'acpAgents', 'pcFiles', 'pcServers', 'packs', 'snippets', 'lorebooks', 'stages', 'skills', 'mcpServers', 'userPersonas', 'rpPresets', 'folders', 'toolKits', 'agentSkills', 'recipes', 'regexScripts', 'hooks', 'mods', 'workspaces', 'agentKeys']) {
      const map = byId(current[key]);
      // (Claude Code and Antigravity in the phone's own Linux are set up on each phone: another one's bridge is not here)
      for (const x of b[key] || []) if (!map.has(x.id) && !(key === 'acpAgents' && x.phone)) map.set(x.id, x);
      settings[key] = [...map.values()];
    }
    SECRET_KEYS.forEach((k) => {
      if (k !== 'localApiKey' && !settings[k] && b[k]) settings[k] = b[k];
    });    // edited prompts: keep yours, add any you haven't changed
    if (b.prompts) settings.prompts = { ...b.prompts, ...(current.prompts || {}) };
  }
  // a local (stdio) MCP server's bridge secret is not in a backup without keys (decision 273): the one on this phone
  // stays, or the server gets a new one (it is only between the app and the bridge it starts)
  if (Array.isArray(settings.mcpServers)) {
    const bridgeOf = new Map((current.mcpServers || []).map((m) => [m.id, m.bridgeSecret]));
    settings.mcpServers = settings.mcpServers.map((m) => (m.transport !== 'stdio' || m.bridgeSecret ? m : { ...m, bridgeSecret: bridgeOf.get(m.id) || freshSecret() }));
  }
  const existing = new Map((await conversations.all()).map((c) => [c.id, c]));
  let added = 0;
  // ws: the files of every chat (a backup read whole), or a function that reads one chat's files from the file
  const filesIn = async (id) => (typeof ws === 'function' ? await ws(id) : ws[id]);
  const inBackup = new Set((data.conversations || []).map((c) => c.id));
  const named = (b.workspaces || []).map((w) => w?.id).filter(Boolean);
  const kept = new Set(); // replace: the workspaces that are the backup's now
  const fresh = []; // replace: what was not here before, taken back when the restore fails
  /** Replace: the backup's files in place of the ones here (their shell copy and index line go too, or the next command brings the old ones back). */
  const putFiles = async (id) => {
    const files = await filesIn(id);
    if (!files || kept.has(id)) return;
    const old = await workspaces.get(id);
    if (!old) fresh.push(() => deleteWorkspace(id));
    await deleteWorkspace(id);
    try {
      await workspaces.put({ id, files });
    } catch (e) {
      if (old) await workspaces.put(old).catch(() => {});
      throw e;
    }
    kept.add(id);
  };
  const removed = [];
  if (mode === 'replace') {
    try {
      for (const c of data.conversations || []) {
        await putFiles(c.id);
        // decision 546: the workspace it works in, when that is a deleted chat's (no chat brings it back)
        if (c.workspace && !inBackup.has(c.workspace)) await putFiles(c.workspace);
        if (!existing.has(c.id)) fresh.push(() => conversations.remove(c.id));
        await conversations.put(c);
        added++;
      }
      for (const id of named) await putFiles(id); // decision 559: also when no chat of the backup works in them
    } catch (e) {
      for (const undo of fresh) await undo().catch(() => {});
      throw e;
    }
    for (const [id, c] of existing) {
      if (inBackup.has(id)) continue;
      if (c.locked) removed.push(c);
      await conversations.remove(id);
    }
    for (const id of await workspaces.ids()) if (!kept.has(id)) await deleteWorkspace(id);
  } else {
    for (const c of data.conversations || []) {
      const cur = existing.get(c.id);
      if (cur && (cur.updatedAt || 0) >= (c.updatedAt || 0)) continue;
      const files = await filesIn(c.id);
      if (files) await mergeWorkspace(c.id, files); // before the chat: when this fails, merging again does it again
      if (c.workspace && c.workspace !== c.id && !inBackup.has(c.workspace) && !(await workspaces.get(c.workspace).catch(() => true))) {
        const shared = await filesIn(c.workspace);
        if (shared) await workspaces.put({ id: c.workspace, files: shared });
      }
      // a chat locked here stays locked, also when the other phone's copy never was (decision 650)
      await conversations.put(cur?.locked ? { ...c, locked: cur.locked, ...(cur.lockName ? { lockName: cur.lockName } : {}) } : c);
      added++;
    }
    for (const id of named) {
      if (await workspaces.get(id).catch(() => true)) continue; // one here stays as it is (one that cannot be read now is there: not written over, decision 604)
      const files = await filesIn(id);
      if (files) await workspaces.put({ id, files });
    }
  }
  for (const [id, url] of Object.entries(artFiles)) {
    if (mode === 'replace' || !(await art.get(id))) await art.put(id, url).catch(() => {});
  }
  // decision 486: the chats' pictures (the same picture is the same id: one already here is that picture)
  for (const [id, d] of Object.entries(picFiles)) {
    if (await pics.get(id).catch(() => null)) continue;
    const bytes = typeof d === 'function' ? await d() : d;
    if (bytes?.length) await pics.put(id, new Blob([bytes], { type: picType(id) })).catch(() => {});
  }
  // the extras of "Export everything": a chat's git history and index come back with the chat (decision 218)
  let extras = 0;
  if (extra) {
    const restored = new Set([...(data.conversations || []).flatMap((c) => [c.id, c.workspace]), ...named].filter(Boolean)); // a shared workspace has its own git history
    for (const [k, v] of Object.entries(extra.kv || {})) {
      const m = /^(git|vec):(.+)$/.exec(k);
      if (!m || !restored.has(m[2])) continue;
      if (mode !== 'replace' && (await kvMove.get(k).catch(() => null)) != null) continue;
      try {
        const text = typeof v === 'function' ? await v() : v;
        if (text == null) continue; // damaged in the zip: named in the restore's report
        await kvMove.put(k, decodeValue(text));
        extras++;
      } catch {
        /* one damaged entry: the rest still come back */
      }
    }
    if (extra.local) extras += putLocalEntries(extra.local);
  }
  return { settings, removed, stats: { chats: added, personas: (settings.personas || []).length, memories: (settings.memories || []).length, ...(extra ? { extras } : {}), ...(damaged?.length ? { damaged: [...damaged] } : {}) } };
}
