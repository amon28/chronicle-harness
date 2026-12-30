// Backup & restore: one .zip with backup.json (chats, personas, memories, settings)
// and workspaces/<chatId>/<path> for every chat's sandbox files.
import { unzipSync, strToU8, strFromU8 } from 'fflate';
import { writeBackupZip, concat } from './backupzip.js';
import { conversations, liveReplies, workspaces, art, kvMove, lossMark, mergeMark, phoneReviews, pics, pictures } from './store.js';
import { picIdOk, picType } from './picstore.js';
import { tempIds } from './tempchats.js';
import { encodeValue, decodeValue, localEntries, putLocalEntries } from './movedata.js';
import { jsonParts } from './backupinspect.js';
import { openZip, isGzip } from './zipread.js';
import { beginReplace, cancelReplace, endReplace, finishReplace, forgetReplaced, mergeWorkspace, replaceSettled, replaceWorkspace, replaceWritten } from './sandbox.js';
import { hasGit } from './shellfs.js';
import { untouchedBuiltin } from './skills.js';
import { LIMITS } from './bridge.js';
import { mergeDecks } from './flashcards.js';
import { madeInChat } from './picfind.js';
import { weight } from './freeroom.js';
import { copyReplaced } from './secondcopy.js';
import { GONE, keepPics } from './copyrule.js';
import { roomWatch } from './restoreroom.js';
import { SECRET_KEYS, withKeysOf, withoutLogin, withoutSecrets } from './secretsout.js';

export { withoutSecrets };

export const BACKUP_VERSION = 1;
const freshSecret = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The backup as a stream: the zip is written piece by piece to sink(Uint8Array) (about 1 MB at a time); the chats and
 * every chat's files are read one at a time, so a big backup never has to fit in memory at once (backupzip.js).
 * Returns { size, stats }. pause: awaited between pieces (the automatic backup waits there while you type). history: gives
 * the Image Studio's pictures as [name, bytes], when you asked for them (decision 614).
 */
export async function streamBackup(settings, { includeKeys = false, everything = false, build = 0, onProgress, pause = null, history = null } = {}, sink) {
  const head = backupHead(settings, { includeKeys, everything, build });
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
 * sink(chunk, b64): the piece, and the same as base64 where the worker made it. pieces, old (decision 740): the automatic backup's;
 * old = { size, read(at, len) → base64, copy(parts) }: the last one in the folder. parts: { b64, len } and { at, len, … } of it, in order.
 * An error with code OLD: something in it is not what its list says. → also taken: how many bytes came from it, odd: its lists could not be read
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
    let line = Promise.resolve(); // one after another, in the order they come
    const fail = (err) => {
      w.terminate();
      reject(err);
    };
    const put = async (m) => {
      await opts.pause?.(); // still not in the middle of your typing: writing goes through the screen's thread
      if (m.parts) await opts.old.copy(m.parts);
      else await sink(m.chunk, m.b64);
      w.postMessage({ type: 'ack' });
    };
    w.onmessage = (e) => {
      heard = true;
      const m = e.data || {};
      if (m.progress) return opts.onProgress?.(m.progress);
      if (m.read) return void opts.old.read(m.read.at, m.read.len).then((data) => w.postMessage({ type: 'data', id: m.read.id, data }), (err) => w.postMessage({ type: 'data', id: m.read.id, error: String(err?.message || err) }));
      if (m.chunk || m.parts) {
        line = line.then(() => put(m));
        line.catch(fail);
        return;
      }
      w.terminate();
      const end = () => reject(new Error(m.error));
      if (m.error) line.then(end, end); // not while a piece is still being written: the caller takes the file away
      else resolve({ size: m.size, taken: m.taken || 0, odd: !!m.odd, stats: { ...m.stats, personas: (head.settings.personas || []).length, memories: (head.settings.memories || []).length } });
    };
    w.onerror = (e) => {
      w.terminate();
      // the worker did not start (nothing was written yet): made here instead
      if (!heard) here().then(resolve, reject);
      else reject(new Error(e?.message || 'The backup stopped'));
    };
    w.postMessage({ type: 'start', head, temp: tempIds(), pieces: !!opts.pieces, oldSize: opts.old?.size || 0 });
  });
}

/** What backup.json starts with: the app, the format, its build (decision 741), when, and the settings (without the keys unless asked). */
export function backupHead(settings, { includeKeys = false, everything = false, build = 0 } = {}) {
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
  return { app: 'chronicle', version: BACKUP_VERSION, ...(build ? { build } : {}), exportedAt: new Date().toISOString(), settings: s };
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
    const m = name.match(/^workspaces\/([^/]+)\/([^]+)$/);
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

const AT_ONCE = 64 << 20;
/** backup.json. A big one a chat at a time: as one text it has to stay under 512 million characters, more than that could not be restored at all (decision 741). */
async function chatsOf(z, most = AT_ONCE) {
  if (z.size('backup.json') <= most) return JSON.parse(strFromU8(await z.get('backup.json')));
  const data = {};
  const conversations = [];
  const parts = jsonParts({ each: 'conversations', member: (k, v) => (data[k] = k === 'conversations' && v === null ? conversations : v), item: (c) => conversations.push(c), fatal: false });
  for await (const c of z.stream('backup.json')) parts.push(c);
  parts.end();
  return data;
}

/**
 * A backup read straight from its file, one entry at a time (decision 220): only backup.json, the file list, pictures
 * and the small extras are read now; each chat's files when that chat is restored – a big "Export everything" no
 * longer has to fit in memory twice. ws is then a function (chat id → its files). Throws with the real reason.
 */
export async function readBackupFile(blob, { most } = {}) {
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
    data = await chatsOf(z, most);
  } catch (e) {
    throw new Error(`The backup's backup.json could not be read (${e.message})`);
  }
  // backups made before the rename (as "opencode-mobile") restore too: that is how data moves to the new app id
  if (data.app !== 'chronicle' && data.app !== 'opencode-mobile') throw new Error('Not a Chronicle backup');
  // a file damaged in the zip (a checksum that does not match) is left out and named, the rest still comes back
  const damaged = [];
  let meta = null;
  try {
    meta = z.has('workspaces.json') ? JSON.parse(strFromU8(await z.get('workspaces.json'))) : null;
  } catch (e) {
    if (e.unread) throw e;
    damaged.push('the list of the chats’ files (they come back, with today’s date)');
  }
  const byChat = new Map();
  const artFiles = {};
  const picFiles = {}; // decision 486: read when they are put back
  const kv = {};
  let local = null;
  let history = null; // the Image Studio's pictures (decision 614): { pictures: records, get(file) }
  // files (of a chat): when the backup file itself is gone (Android cleared the app's cache) this throws, as a chat without
  // its files is no restored chat. Pictures and git histories come when the chats are written: named, and the settings still come
  const gone = () => blob.slice(0, 2).arrayBuffer().then(() => false, () => true); // (or only this one cannot be read: no memory for it)
  const getOr = async (name, files = false) => {
    try {
      return await z.get(name);
    } catch (e) {
      if (e.unread && files && (await gone())) throw e;
      damaged.push(e.unread ? `${name} could not be read (${e.why})` : e.message);
      return null;
    }
  };
  for (const name of z.names) {
    // ([^]: a file's name can have a line break in it, "Icon\r" of a Mac; it was left out without a word before decision 741)
    let m = name.match(/^workspaces\/([^/]+)\/([^]+)$/);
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
    damaged.push('extra/local.json (this app’s own lists: usage, learned abilities)');
  }
  // what the lists name and the zip does not have, and the other way round: named like a damaged file (decision 741; it was left out without a word)
  for (const [id, files] of Object.entries(meta || {})) for (const p of Object.keys(files || {})) if (!z.has(`workspaces/${id}/${p}`)) damaged.push(`workspaces/${id}/${p} is missing in it`);
  if (z.has('history.json')) {
    try {
      const list = JSON.parse(strFromU8(await z.get('history.json'))).pictures;
      for (const r of Array.isArray(list) ? list : []) if (typeof r?.file === 'string' && !z.has(r.file)) damaged.push(`${r.file} is missing in it`);
      if (Array.isArray(list)) history = { pictures: list.filter((r) => typeof r?.file === 'string' && r.file.startsWith('pictures/') && z.has(r.file)), get: getOr };
    } catch {
      damaged.push('the list of the picture history');
    }
  }
  const listed = new Set(history?.pictures.map((r) => r.file));
  for (const name of z.names) if (/^pictures\/./.test(name) && !listed.has(name)) damaged.push(`${name} is not on the list of the picture history`);
  const ws = async (id) => {
    const paths = byChat.get(id);
    if (!paths) return null;
    const files = Object.create(null);
    for (const path of paths) {
      const d = await getOr(`workspaces/${id}/${path}`, true);
      if (d) files[path] = wsFile(meta, id, path, d);
    }
    return files;
  };
  // how big all of it is, for the question whether it fits (restoreroom.js, decision 751): plain, and as it is in the zip
  const big = (name) => {
    const { comp = 0, plain = 0 } = z.info(name) || {};
    const c = Math.min(comp, blob.size); // (a damaged list can name any size)
    return { plain: Math.min(plain, c * 1032), comp: Math.min(c, plain) };
  };
  const sizes = { json: big('backup.json'), ws: {}, pics: {}, history: {}, kv: {} };
  for (const [id, paths] of byChat) sizes.ws[id] = paths.map((p) => big(`workspaces/${id}/${p}`)).reduce((a, b) => ({ plain: a.plain + b.plain, comp: a.comp + b.comp, n: a.n + 1 }), { plain: 0, comp: 0, n: 0 });
  for (const id of Object.keys(picFiles)) sizes.pics[id] = big(`pics/${id}`).plain;
  for (const r of history?.pictures || []) sizes.history[r.file] = big(r.file).plain;
  for (const name of z.names) if (name.startsWith('extra/kv/')) sizes.kv[name.slice(9, -5)] = big(name).plain;
  return { data, ws, sizes, wsCount: byChat.size, damaged, art: artFiles, pics: picFiles, ...(history?.pictures.length ? { history } : {}), ...(meta ? { meta } : {}), ...(Object.keys(kv).length || local ? { extra: { kv, local } } : {}) };
}

/**
 * Apply a parsed backup. mode 'merge' keeps everything on the phone and adds what's missing
 * (newer copy of a chat wins, a file only the phone has stays); 'replace' puts the backup's chats and settings in
 * place of the phone's (keeping the current API keys if the backup has none). What the backup does not have is deleted
 * last, when everything else is written (decision 650): a restore that failed half way had deleted every chat first. One
 * that fails puts back what it had written over. Then the rest of the backup: pictures, art, git histories, and last(settings)
 * – the caller's own part, the settings among it. The chats' Linux folders are touched after all that, since clearing them
 * takes longest and Android may close the app in it; what no backup has stays in them for a chat the backup has: git,
 * installs, files over the limit of a sync. When something of the rest cannot be written, or last() fails or gives how many
 * things it could not write, the rest is done once more after that: a full phone has space then. What last() throws then is
 * thrown, with .written: the chats are the backup's.
 * Returns { settings, stats }; stats.linuxLeft: the Linux folders that could not be cleared, [{ id, why }]; stats.lost: how
 * many pictures and git histories could not be written.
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

/**
 * Skills and saved tools are called by their name, and another phone's have ids of their own (its copies of the app's
 * skills, too): of two with one name only the first could be used or changed, and a model's server refuses two tools with
 * the same name (decision 716). mine: the ids of those here. The same one is left out, and so is one of the app's own that
 * nobody changed; one you changed there takes the place of an untouched one here, any other gets another name (and is yours).
 */
function ownNames(list, mine, sep) {
  const text = (x) => JSON.stringify([x.description, x.instructions, x.code, x.parameters, Object.entries(x.files || {}).sort()]);
  const out = list.filter((x) => mine.has(x.id));
  const taken = new Map(out.map((x) => [x.name, x]));
  for (const x of list) {
    if (mine.has(x.id)) continue;
    const has = taken.get(x.name);
    if (has && (text(x) === text(has) || untouchedBuiltin(x))) continue;
    if (has && x.source === 'builtin' && untouchedBuiltin(has)) {
      const add = { ...x, id: has.id, enabled: has.enabled };
      out[out.indexOf(has)] = add;
      taken.set(x.name, add);
      continue;
    }
    let name = x.name;
    for (let n = 2; taken.has(name); n++) name = `${String(x.name).slice(0, 36).replace(/[-_]+$/, '')}${sep}${n}`; // (a skill is looked up without doubled hyphens)
    const add = name === x.name ? x : { ...x, name };
    if (has && x.source === 'builtin') Object.assign(add, { source: 'user', builtinHash: undefined });
    if (has && x.pack && x.pack === has.pack) Object.assign(add, { pack: undefined, packKey: undefined }); // the pack's own is here: it goes with that, yours stays
    taken.set(name, add);
    out.push(add);
  }
  return out;
}

/** The chats and workspaces a backup has, by id: its chats, the workspaces they work in and the ones made by name. */
const idsIn = (data) => new Set([...(data.conversations || []).flatMap((c) => [c.id, c.workspace]), ...(data.settings?.workspaces || []).map((w) => w?.id)].filter(Boolean));
/** The chats and workspaces with a history of the app's own git (Files › Git). */
const gitIds = () => kvMove.keys().then((l) => l.filter((k) => k.startsWith('git:')).map((k) => k.slice(4)));
/** Where the branches and tags of such a history are; the rest of it (its index) changes without a commit too. */
const refsOf = (h) => JSON.stringify(Object.entries(h?.git || {}).filter(([p]) => /^(HEAD|packed-refs|refs\/.+)$/.test(p)).map(([p, b]) => [p, typeof b === 'string' ? b : new TextDecoder().decode(b)]).sort(([a], [b]) => (a < b ? -1 : 1)));
/** Does the backup's history (its entry in the zip) end elsewhere than the one here? One that cannot be read here: it may. */
async function otherHistory(id, entry) {
  let there;
  try {
    const text = typeof entry === 'function' ? await entry() : entry;
    if (text == null) return false; // damaged in the zip: not put back
    there = refsOf(decodeValue(text));
  } catch {
    return false; // (the same)
  }
  return kvMove.get('git:' + id).then((h) => refsOf(h) !== there, () => true);
}
/** The database was lost, and the chats came back without their files (756, 758): the next merge brings those too, also one you begin days later.
 * It keeps when that was, the first time and the last ("<ms> <ms>"): a backup made since has none of them, and merging it does not end this (decision 762). */
export function filesGone(set) {
  try {
    if (set) localStorage.setItem('ocm_filesgone', `${lostAt()[0] || Date.now()} ${Date.now()}`);
    else if (set === false) localStorage.removeItem('ocm_filesgone');
    const at = localStorage.getItem('ocm_filesgone') || '';
    if (set != null) lossSaved = keepLoss(at);
    return !!at;
  } catch {
    return false;
  }
}
/** Also in the database, and that one counts: localStorage reaches the disk up to a minute late, and closed before that the files were not looked for any more. */
let lossSaved = null;
const keepLoss = async (at) => {
  try {
    await lossMark.put(at);
  } catch {
    /* it is in localStorage */
  }
};
async function lossRead() {
  try {
    await lossSaved;
    const at = await lossMark.get();
    if (at === undefined) return;
    if (at) localStorage.setItem('ocm_filesgone', at);
    else localStorage.removeItem('ocm_filesgone');
  } catch {
    /* what localStorage has */
  }
}
/** [the first time, the last time], or [] when nothing was lost, or it is not known when (an earlier version kept only "1") */
function lostAt() {
  try {
    const [a, b = a] = (localStorage.getItem('ocm_filesgone') || '').split(' ').map(Number);
    return a > 1 && b > 1 ? [a, b] : [];
  } catch {
    return [];
  }
}
/** Was a backup of this date made after that? (not known: no) */
const madeSince = (date, at) => Date.parse(date) > at;
/** Has a message a grey square where a picture was? (a chat of the second copy, decision 758) */
const greyIn = (x) => x === GONE || (!!x && typeof x === 'object' && !ArrayBuffer.isView(x) && Object.values(x).some(greyIn));
/**
 * Before Replace: the chats here with a git project in their Linux folder. → { stay: [ids the backup has], go: [ids], unsure:
 * [ids that go too, with a folder too big to look through], and of the app's own git (Files › Git): older: [ids whose history
 * becomes the backup's, another one], lost: [ids whose history goes with the chat] }
 */
export async function gitBefore(data, extra = null) {
  const here = idsIn(data);
  const out = { stay: [], go: [], unsure: [], older: [], lost: [] };
  for (const id of await gitIds()) {
    if (!here.has(id)) out.lost.push(id);
    else if (Object.hasOwn(extra?.kv || {}, 'git:' + id) && (await otherHistory(id, extra.kv['git:' + id]))) out.older.push(id);
  }
  for (const id of new Set([...(await conversations.ids()), ...(await workspaces.ids())])) {
    const git = await hasGit(id);
    if (git) out[here.has(id) ? 'stay' : 'go'].push(id);
    else if (git === null && !here.has(id)) out.unsure.push(id);
  }
  return out;
}

export async function applyBackup({ data, ws, sizes = null, rest: leave = 0, art: artFiles = {}, pics: picFiles = {}, extra = null, damaged = null }, mode, current, last = null, { filesToo = false } = {}) {
  await lossRead();
  // a backup made since the loss: a file you deleted since does not come back from it, so only the chats that have no files at all get theirs
  const since = !filesToo && madeSince(data.exportedAt, lostAt()[1]);
  filesToo ||= filesGone();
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
    if (settings.agentKeys || agentKeyOf.size) settings.agentKeys = [...(settings.agentKeys || []).filter((k) => !agentKeyOf.has(k.id) && ![...agentKeyOf.values()].some((c) => String(c.name).toLowerCase() === String(k.name).toLowerCase())), ...agentKeyOf.values()];
    settings.mcpServers = (settings.mcpServers || []).map((m) => (m.token || m.oauth || !mcpOf.get(m.id) ? m : { ...m, ...(mcpOf.get(m.id).token ? { token: mcpOf.get(m.id).token } : {}), ...(mcpOf.get(m.id).oauth ? { oauth: mcpOf.get(m.id).oauth } : {}) }));
    // the headers too (decision 273) – unless the backup has its own
    settings.mcpServers = settings.mcpServers.map((m) => (m.headers || !mcpOf.get(m.id)?.headers ? m : { ...m, headers: mcpOf.get(m.id).headers }));
    // …and those in its command or address (decisions 762, 765)
    for (const k of ['command', 'url']) settings.mcpServers = settings.mcpServers.map((m) => (typeof m[k] === 'string' && mcpOf.get(m.id)?.[k] ? { ...m, [k]: withKeysOf(m[k], mcpOf.get(m.id)[k]) } : m));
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
    // what a mod that comes with it had saved (decision 762)
    const hadMod = new Set((current.mods || []).map((x) => x.id));
    for (const key of ['modData', 'modPrefs']) {
      const more = Object.entries(b[key] || {}).filter(([id]) => !hadMod.has(id) && settings.mods.some((x) => x.id === id));
      if (more.length) settings[key] = { ...Object.fromEntries(more), ...current[key] };
    }
    for (const [key, sep] of [['agentSkills', '-'], ['skills', '_']]) settings[key] = ownNames(settings[key], new Set((current[key] || []).map((x) => x.id)), sep);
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
  const linuxLeft = [];
  // between two chats: enough room for the next one? Else it ends here in good order, before the phone is full (decision 751)
  const room = await roomWatch(leave);
  const filesOf = (id) => sizes?.ws[id]?.plain || 0;
  // (Replace writes only the files that differ from those here: the saving of them looks at the room itself)
  const roomFor = (c) => room(2 * weight(c) + (mode === 'replace' && existing.has(c.id) ? 0 : filesOf(c.id) + (c.workspace && c.workspace !== c.id ? filesOf(c.workspace) : 0)));
  /** Everything of the backup that is not a chat or its files. What cannot be written is counted, and left out. */
  let lost = 0;
  let extras = 0;
  const putRest = async () => {
    lost = extras = 0;
    for (const [id, url] of Object.entries(artFiles)) {
      if (mode === 'replace' || !(await art.get(id))) await room(url.length).then(() => art.put(id, url)).catch(() => lost++);
    }
    // decision 486: the chats' pictures (the same picture is the same id: one already here is that picture)
    for (const [id, d] of Object.entries(picFiles)) {
      if (await pics.get(id).catch(() => null)) continue;
      const bytes = typeof d === 'function' ? await d() : d;
      if (bytes?.length) await room(bytes.length).then(() => pics.put(id, new Blob([bytes], { type: picType(id) }))).catch(() => lost++);
    }
    if (!extra) return;
    // the extras of "Export everything": a chat's git history and index come back with the chat (decision 218)
    const restored = new Set([...(data.conversations || []).flatMap((c) => [c.id, c.workspace]), ...named].filter(Boolean)); // a shared workspace has its own git history
    for (const [k, v] of Object.entries(extra.kv || {})) {
      const m = /^(git|vec):(.+)$/.exec(k);
      if (!m || !restored.has(m[2])) continue;
      if (mode !== 'replace' && (await kvMove.get(k).catch(() => null)) != null) continue;
      let value;
      try {
        const text = typeof v === 'function' ? await v() : v;
        if (text == null) continue; // damaged in the zip: named in the restore's report
        value = decodeValue(text);
      } catch {
        continue; // one damaged entry: the rest still come back
      }
      await room(weight(value)).then(() => kvMove.put(k, value)).then(() => extras++, () => lost++);
    }
    if (extra.local) extras += putLocalEntries(extra.local);
  };
  if (mode === 'replace') {
    const here = idsIn(data);
    const run = await beginReplace(LIMITS.fileBytes);
    const placed = new Map(); // id → its workspace, replaced in the database (sandbox.js replaceWorkspace)
    const undo = []; // how to put back what was here, the last one first
    const gone = new Set();
    const live = new Map((await liveReplies.all().catch(() => [])).map(({ id, ...x }) => [id, x]));
    const locked = []; // the locked chats that go: their pictures in the picture history go too (decision 619)
    const putFiles = async (id) => {
      if (placed.has(id)) return;
      const r = await replaceWorkspace(id, (await filesIn(id)) || null, run);
      placed.set(id, r);
      undo.unshift(r.undo);
    };
    try {
      for (const c of data.conversations || []) {
        await roomFor(c);
        await putFiles(c.id);
        // decision 546: the workspace it works in, when that is a deleted chat's (no chat brings it back)
        if (c.workspace) await putFiles(c.workspace);
        const cur = existing.get(c.id);
        // a reply that was still being written here: its saved copy (livecopy.js) would be laid over the restored chat
        await conversations.put(c, 'backup', null);
        undo.unshift(() => (cur ? conversations.put(cur, 'backup', live.get(c.id) || null) : conversations.remove(c.id)));
        added++;
      }
      for (const id of named) await putFiles(id); // decision 559: also when no chat of the backup works in them
      for (const id of await workspaces.ids()) if (!here.has(id)) gone.add(id);
      for (const id of await gitIds()) if (!here.has(id)) gone.add(id); // a history alone, its chat long deleted
      for (const [id, c] of existing) {
        if (inBackup.has(id)) continue;
        if (!here.has(id)) gone.add(id);
        if (c.locked) locked.push(c);
        await conversations.remove(id);
        undo.unshift(() => conversations.put(c, 'backup'));
      }
      const made = locked.length ? await pictures.list().catch(() => []) : [];
      await replaceWritten(run, [...gone], locked.flatMap((c) => madeInChat(made, c.id, c.messages).map((r) => r.id)));
    } catch (e) {
      // twice: on a full phone one may fit only after the others gave their space back
      let left = undo;
      let full = false; // refused by the look at the room (decision 751): a moment later there may be more
      for (let n = 0; (n < 2 || (full && n < 5)) && left.length; n++) {
        const again = [];
        if (full) await new Promise((r) => setTimeout(r, 2500));
        full = false;
        for (const back of left) await back().catch((x) => ((full ||= !!x?.full), again.push(back)));
        left = again;
      }
      if (left.length) Object.assign(e, { notBack: left.length, again: run.stashed.length > 0 }); // said by the caller
      await (left.length ? cancelReplace() : endReplace(run).catch(() => {})); // what is not back keeps its copy, for the next start
      throw e;
    }
    // the chats are the backup's now, whatever comes: from here on nothing is undone, only finished or said
    await copyReplaced(inBackup).catch(() => {}); // decision 758
    for (const id of new Set([...existing.keys(), ...inBackup])) {
      await liveReplies.remove(id).catch(() => {});
      await phoneReviews.removeAll(id).catch(() => {}); // …and phone changes of a reply that is not there any more
    }
    let late = null;
    /** → true when all of it is written */
    const rest = async () => {
      late = null;
      try {
        await putRest();
        return !(await last?.(settings)) && !lost;
      } catch (e) {
        late = Object.assign(e, { written: true });
        return false;
      }
    };
    const settled = await rest();
    if (settled) await replaceSettled(run);
    // only now the Linux folders. A chat the backup does not have goes with all of its own
    for (const [id, r] of placed) {
      const why = await r.clear().catch((e) => e.message);
      if (why) linuxLeft.push({ id, why });
    }
    await forgetReplaced(gone, inBackup).catch(() => {});
    if (!settled) await rest(); // on a full phone it may fit now
    await endReplace(run).catch(() => {}); // (left there, the next start finds nothing more to do)
    if (late) throw late;
  } else {
    await finishReplace().catch(() => {}); // an unfinished Replace must not delete later what this brings
    const again = new Set();
    /** The files of one whose chat is here already: beside what you made there since the loss (decision 762). */
    const filesBack = async (id) => {
      const here = again.has(id) ? 1 : await workspaces.get(id).catch(() => 1); // (what cannot be read now is not touched)
      if (here === 1 || (here && since)) return;
      again.add(id);
      await room(filesOf(id));
      const files = await filesIn(id);
      if (files) await mergeWorkspace(id, files);
    };
    await mergeMark.put().catch(() => {}); // closed from here on, the next start says so (decision 745). The caller ends it, once the settings are saved
    for (const c of data.conversations || []) {
      const cur = existing.get(c.id);
      if (filesToo && c.workspace && !inBackup.has(c.workspace)) await filesBack(c.workspace); // a deleted chat's, that this one works in
      if (cur && (cur.updatedAt || 0) >= (c.updatedAt || 0)) {
        // filesToo: the database was lost and the chats saved again from the page, without their files (decision 756)
        if (filesToo) await filesBack(c.id);
        // …or without their photos, and you went on in it: grey squares become the photos again, the words stay yours
        if (greyIn(cur.messages)) {
          const was = weight(cur.messages);
          const messages = keepPics(cur.messages, c.messages);
          if (weight(messages) !== was) await room(weight(messages)), await conversations.put({ ...cur, messages }, 'backup');
        }
        continue;
      }
      await roomFor(c);
      const files = await filesIn(c.id);
      if (files) await mergeWorkspace(c.id, files); // before the chat: when this fails, merging again does it again
      if (c.workspace && c.workspace !== c.id && !inBackup.has(c.workspace) && !(await workspaces.get(c.workspace).catch(() => true))) {
        const shared = await filesIn(c.workspace);
        if (shared) await workspaces.put({ id: c.workspace, files: shared });
      }
      // a chat locked here stays locked, also when the other phone's copy never was (decision 650)
      if (cur && greyIn(c.messages)) c.messages = keepPics(c.messages, cur.messages); // (it was made after such a loss; the photos here stay)
      await conversations.put(cur?.locked ? { ...c, locked: cur.locked, ...(cur.lockName ? { lockName: cur.lockName } : {}) } : c, 'backup');
      await liveReplies.remove(c.id).catch(() => {}); // (as in Replace)
      added++;
    }
    for (const id of named) {
      if (filesToo) await filesBack(id);
      if (await workspaces.get(id).catch(() => true)) continue; // one here stays as it is (one that cannot be read now is there: not written over, decision 604)
      await room(filesOf(id));
      const files = await filesIn(id);
      if (files) await workspaces.put({ id, files });
    }
  }
  if (mode !== 'replace') {
    await putRest();
    await last?.(settings);
  }
  if (mode === 'replace' || !madeSince(data.exportedAt, lostAt()[0])) filesGone(false);
  return { settings, stats: { chats: added, personas: (settings.personas || []).length, memories: (settings.memories || []).length, ...(extra ? { extras } : {}), ...(damaged?.length ? { damaged: [...new Set(damaged)] } : {}), ...(linuxLeft.length ? { linuxLeft } : {}), ...(lost ? { lost } : {}) } };
}
