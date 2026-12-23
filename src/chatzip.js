// Several chats, with the files they made, as one .zip (decision 614): chats/<name>.chronicle.json – each the same file as
// Export chat › Chronicle chat – and, only when asked, files/<n>/… Files can hold keys: the ones that do, or look like it,
// stay out and are named before anything is written. chats.json says which files belong to which chat.
import { isAgentPrivate, isClaudeSignInCopy } from './claudesecrets.js';
import { cleanPath, fileMap } from './sandbox.js';
import { STORED, zipDate } from './backupzip.js';
import { ZipWriter } from './zipwrite.js';

export const CHATS_ZIP_FORMAT = 'chronicle-chats';
const VERSION = 1;
const TEXT_MAX = 4 * 1024 * 1024; // looked through for keys; a bigger file is data, not settings
const TOKEN = /\b(?:gh[oprsu]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-[A-Za-z0-9_-]{32,}|AIza[0-9A-Za-z_-]{35}|AKIA[0-9A-Z]{16}|xox[abprs]-[0-9A-Za-z-]{20,}|hf_[A-Za-z0-9]{30,})/;
const KEY_FILE = /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)(_sk)?|\.netrc|\.git-credentials|[^/]*\.(p12|pfx|jks|keystore|ppk))$/i;
const ENV_FILE = /(^|\/)\.env(\.[^/]*)?$/i;

/** Every key and token in what splitSecrets (store.js) took out of the settings, as a flat list. */
export function secretValues(x, out = []) {
  if (typeof x === 'string') {
    if (x.length >= 6) out.push(x); // (as short as a key for agents may be, agentkeys.js)
  } else if (x && typeof x === 'object') for (const v of Object.values(x)) secretValues(v, out);
  return out;
}

/** Why a chat's file stays out of the export ('' when it goes in). secrets: the app's own saved keys. */
export function keepOut(path, bytes, secrets = []) {
  if (isClaudeSignInCopy(path, bytes) || isAgentPrivate('/root/' + path) || /(^|\/)\.(codex\/auth|gemini\/oauth_creds)\.json$/.test(path)) return 'a copy of an agent’s sign-in';
  if (KEY_FILE.test(path)) return 'a key file';
  if (ENV_FILE.test(path) && !/\.(example|sample|template)$/i.test(path)) return 'keys are usually kept in it';
  if (!bytes?.byteLength || bytes.byteLength > TEXT_MAX) return '';
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text) || text.startsWith('PuTTY-User-Key-File-')) return 'a private key';
  if (secrets.some((v) => text.includes(v))) return 'one of your saved keys is in it';
  if (TOKEN.test(text)) return 'something that looks like a key is in it';
  return '';
}

/** A chat's file as text without the app's saved keys, should one have been typed into the chat. */
export function withoutKeys(json, secrets = []) {
  let s = json;
  for (const v of secrets) {
    const inJson = JSON.stringify(v).slice(1, -1);
    if (s.includes(inJson)) s = s.split(inJson).join('[a key was here]');
  }
  return s;
}

/**
 * The zip, in pieces to write(bytes). chats: [{ title, file: { name, bytes } | async () => it, space? }] – space: the key
 * of the workspace the chat works in; files(space) → its files ({ path: { data, mtime, mode, exec } }) or null. A
 * workspace two chats share is in it once. → { chats, files, left: [{ path, why }] }
 */
export async function writeChatsZip(chats, { files = null, secrets = [], onProgress, now = Date.now() } = {}, write) {
  const parts = [];
  const zip = new ZipWriter((b) => parts.push(b));
  const flush = async () => {
    for (const p of parts.splice(0)) await write(p);
  };
  const enc = new TextEncoder();
  const add = async (name, bytes, mtime) => {
    const f = zip.file(name, { store: STORED.test(name), mtime });
    for (let o = 0; o < bytes.length || !o; o += 1 << 20) {
      f.push(bytes.subarray(o, o + (1 << 20)), o + (1 << 20) >= bytes.length);
      await flush();
    }
  };
  const manifest = { format: CHATS_ZIP_FORMAT, version: VERSION, app: 'Chronicle', exportedAt: new Date(now).toISOString(), chats: [], meta: {} };
  const spaces = new Map(); // workspace key → its folder in the zip
  const left = [];
  const names = new Set();
  let n = 0;
  for (const [i, c] of chats.entries()) {
    onProgress?.(`Saving chats… ${i + 1} of ${chats.length}`);
    const file = typeof c.file === 'function' ? await c.file() : c.file;
    let name = file.name;
    for (let k = 2; names.has(name); k++) name = file.name.replace(/(\.chronicle)?\.json$/, `-${k}$&`);
    names.add(name);
    await add(`chats/${name}`, enc.encode(withoutKeys(new TextDecoder().decode(file.bytes), secrets)));
    const entry = { file: `chats/${name}`, title: c.title || '' };
    if (files && c.space) {
      if (!spaces.has(c.space)) {
        const got = (await files(c.space)) || {};
        const dir = `files/${spaces.size + 1}`;
        const meta = {};
        for (const [path, f] of Object.entries(got)) {
          const why = keepOut(path, f.data, secrets);
          if (why) {
            left.push({ path, why });
            continue;
          }
          await add(`${dir}/${path}`, f.data, zipDate(f.mtime));
          meta[path] = { mtime: f.mtime || 0, ...(typeof f.mode === 'number' ? { mode: f.mode } : {}), ...(typeof f.exec === 'boolean' ? { exec: f.exec } : {}) };
          n++;
        }
        const some = Object.keys(meta).length > 0;
        if (some) manifest.meta[dir] = meta;
        spaces.set(c.space, some ? dir : '');
      }
      if (spaces.get(c.space)) entry.files = spaces.get(c.space);
    }
    manifest.chats.push(entry);
  }
  await add('chats.json', enc.encode(JSON.stringify(manifest, null, 1)));
  zip.end();
  await flush();
  return { chats: chats.length, files: n, left };
}

/** What an opened zip (zipread.js) of chats holds: [{ file, title, dir, count, bytes }]; throws when it is not one. */
export async function readChatsZip(z) {
  let m;
  try {
    m = JSON.parse(new TextDecoder().decode(await z.get('chats.json')));
  } catch (e) {
    throw new Error(`The list of chats in the zip could not be read (${e.message})`);
  }
  if (m?.format !== CHATS_ZIP_FORMAT) throw new Error('This zip was not made by Export chats');
  if (!(Number(m.version) >= 1)) throw new Error('This zip has no version – it may be damaged');
  if (m.version > VERSION) throw new Error('These chats were exported by a newer version of the app. Update the app to import them.');
  const inDir = new Map();
  for (const name of z.names) {
    const d = /^(files\/\d+)\/(.+)$/.exec(name);
    if (!d) continue;
    const e = inDir.get(d[1]) || { count: 0, bytes: 0 };
    e.count++;
    e.bytes += z.size(name);
    inDir.set(d[1], e);
  }
  const chats = (Array.isArray(m.chats) ? m.chats : []).filter((c) => typeof c?.file === 'string' && c.file.startsWith('chats/') && z.has(c.file));
  if (!chats.length) throw new Error('There is no chat in this zip');
  return { chats: chats.map((c) => ({ file: c.file, title: String(c.title || '').slice(0, 80), dir: inDir.has(c.files) ? c.files : '', ...(inDir.get(c.files) || { count: 0, bytes: 0 }) })), meta: m.meta && typeof m.meta === 'object' ? m.meta : {} };
}

/** The files of one folder of the zip as a workspace holds them. Names from a file are not trusted: none leads outside. */
export async function filesFromZip(z, dir, meta = {}, damaged = []) {
  const out = fileMap();
  for (const name of z.names) {
    if (!name.startsWith(dir + '/')) continue;
    const raw = name.slice(dir.length + 1);
    const path = cleanPath(raw);
    if (!path) continue;
    try {
      const data = await z.get(name);
      const k = Object.hasOwn(meta, raw) ? meta[raw] || {} : {};
      const f = { data, mtime: k.mtime > 0 ? k.mtime : Date.now() };
      if (typeof k.mode === 'number') (f.mode = k.mode & 0o777), (f.exec = (f.mode & 0o111) !== 0);
      else if (typeof k.exec === 'boolean') f.exec = k.exec;
      out[path] = f;
    } catch (e) {
      damaged.push(e.message);
    }
  }
  return out;
}
