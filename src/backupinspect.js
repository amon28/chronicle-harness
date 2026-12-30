// “Check a backup” (decision 741): what is in a backup zip, and does it fit together? Only read, a piece at a time: a chat is in
// memory while it is counted, never all of them, so 3 GB is no more work for the memory than 3 MB. No app imports: it runs in a worker.
// On a computer pc-files.py does the same with its own copy (check_backup there) and answers the same report. Words: checkwords.js.
import { strFromU8 } from 'fflate';
import { PIECES } from './backupold.js';
import { LEFT_OUT } from './backupzip.js';
import { picIdOk } from './dbnames.js';
import { holdsKeys } from './secretsout.js';
import { isGzip, openZip } from './zipread.js';

const MOST_NAMED = 20;
const PIC = /ocmpic:([0-9a-f]{16,64}\.(?:png|jpg|webp|gif))/g; // picstore.js PIC_REF

/**
 * Takes a JSON text in pieces and gives its parts: member(key, value) for each one of the outer object; for the list `each`, item(value, text) for
 * each entry instead, so that the whole of it is never in memory. Throws where it is not JSON; fatal false: a byte that is no letter becomes "�", as in a text read whole.
 */
export function jsonParts({ each, member, item, fatal = true }) {
  const utf8 = new TextDecoder('utf-8', { fatal, ignoreBOM: true });
  let state = 'start'; // start, key?, key, colon, value, item?, item, afterItem, after, end
  let key = null;
  let kept = []; // the pieces of the value that is being taken in
  let depth = 0;
  let inText = false;
  let slashes = 0; // how many \ stand right before the next byte
  let plain = false; // a number, true, false or null: it ends where something else begins
  let at = 0; // for the message
  const no = (why = 'something else than JSON') => {
    throw new Error(`${why}, near byte ${at}`);
  };
  const space = (c) => c === 32 || c === 10 || c === 13 || c === 9;
  const text = (parts) => {
    let s = '';
    for (const p of parts) s += utf8.decode(p, { stream: true });
    return s + utf8.decode();
  };
  /** The value from b[i] on; → where it ends, or -1: it goes on in the next piece */
  const take = (b, i, begin) => {
    if (begin) {
      const c = b[i];
      (depth = 0), (slashes = 0), (inText = c === 34), (plain = !(inText || c === 123 || c === 91)), (kept = []);
      if (!plain && !inText) depth = 1;
      if (plain && !/[-0-9tfn]/.test(String.fromCharCode(c))) no();
    }
    const from = i;
    let p = begin ? i + 1 : i;
    for (; p < b.length; ) {
      if (inText) {
        const q = b.indexOf(34, p);
        const end = q < 0 ? b.length : q;
        let k = end;
        while (k > p && b[k - 1] === 92) k--;
        slashes = end - k + (k === p ? slashes : 0);
        if (q < 0) {
          p = b.length;
          break;
        }
        p = q + 1;
        if (slashes % 2 === 0) inText = false;
        slashes = 0;
        if (!inText && !depth) return kept.push(b.slice(from, p)), p;
        continue;
      }
      const c = b[p];
      if (plain) {
        if (c === 44 || c === 125 || c === 93 || space(c)) return kept.push(b.slice(from, p)), p;
      } else if (c === 34) inText = true;
      else if (c === 123 || c === 91) depth++;
      else if ((c === 125 || c === 93) && !--depth) return kept.push(b.slice(from, p + 1)), p + 1;
      p++;
    }
    kept.push(b.slice(from));
    return -1;
  };
  const push = (b) => {
    for (let i = 0; i < b.length; ) {
      if (state === 'key' || state === 'value' || state === 'item') {
        const e = take(b, i, false);
        if (e < 0) break;
        i = done(e);
        continue;
      }
      const c = b[i];
      if (space(c) || (state === 'start' && c === [0xef, 0xbb, 0xbf][at + i])) { // (the mark some editors put before a text)
        i++;
        continue;
      }
      if (state === 'start') state = c === 123 ? 'key?' : no();
      else if (state === 'key?' || state === 'key!') {
        if (c === 125 && state === 'key?') state = 'end';
        else if (c === 34) {
          state = 'key';
          const e = take(b, i, true);
          i = e < 0 ? b.length : done(e);
          continue;
        } else no();
      } else if (state === 'colon') state = c === 58 ? 'value?' : no();
      else if (state === 'value?' && key === each && c === 91) state = 'item?';
      else if (state === 'value?' || ((state === 'item?' || state === 'item!') && !(c === 93 && state === 'item?'))) {
        state = state === 'value?' ? 'value' : 'item';
        const e = take(b, i, true);
        i = e < 0 ? b.length : done(e);
        continue;
      } else if (state === 'item?') state = (member(key, null), 'after');
      else if (state === 'afterItem') state = c === 44 ? 'item!' : c === 93 ? (member(key, null), 'after') : no();
      else if (state === 'after') state = c === 44 ? 'key!' : c === 125 ? 'end' : no();
      else no('there is more after its end');
      i++;
    }
    at += b.length;
  };
  const done = (e) => {
    const t = text(kept);
    kept = [];
    let v;
    try {
      v = JSON.parse(t);
    } catch {
      no(); // (the browser's own words have a part of the text in them: a chat's)
    }
    if (state === 'key') (key = v), (state = 'colon');
    else if (state === 'value') member(key, v), (state = 'after');
    else item(v, t), (state = 'afterItem');
    return e;
  };
  return { push, end: () => state === 'end' || no('it ends too early') };
}

/**
 * blob: the file (or farblob.js). verify: also unpack every file and compare its checksum here (on the phone Android does that, ZipCheck.java).
 * onProgress(done, total) in bytes of the file. → { why: it is no backup that can be read, or '', size, entries, app, build, at, everything, keys, chats, messages, locked,
 * personas, memories, files, fileBytes, filesIn, pictures, art, history, extras, bad: [{ name, why }], badCount, problems: [{ kind, n?, why?, names? }] }.
 * Throws only when the file cannot be read (then nothing is known). Names of files in locked chats are left out.
 */
export async function inspectBackup(blob, { verify = false, onProgress = null } = {}) {
  const r = { why: '', size: blob.size, entries: 0, app: '', build: 0, at: '', everything: false, keys: false, chats: 0, messages: 0, locked: 0, personas: 0, memories: 0, files: 0, fileBytes: 0, filesIn: 0, pictures: 0, art: 0, history: 0, extras: 0, bad: [], badCount: 0, problems: [] };
  const problem = (kind, more = {}) => void r.problems.push({ kind, ...more });
  const unread = (e) => {
    if (e.unread) throw e;
  };
  let z;
  try {
    if (blob.size >= 2 && (await isGzip(blob))) return { ...r, why: 'it is a .tar.gz (the Linux home archive?), not a backup of the app' };
    z = await openZip(blob);
  } catch (e) {
    unread(e);
    return { ...r, why: /^no zip directory/.test(e.message) ? 'it is no zip, or it was cut short while it was saved' : e.message };
  }
  r.entries = z.names.length;
  if (z.odd) problem('zip');
  if (z.twice) problem('twice', { n: z.twice });
  if (!z.has('backup.json')) return { ...r, why: z.has('chats.json') ? 'it holds single chats you exported, not everything: “Import chats…” brings them back' : z.has('history.json') ? 'it holds the Image Studio’s pictures you exported, not everything: its history brings them back' : 'backup.json is missing: it is a zip, but no backup of this app' };
  const bad = new Map();
  let read = 0;
  const total = z.names.reduce((n, x) => n + z.info(x).comp, 0);
  if (total > blob.size) return { ...r, why: 'its list of files is damaged: the files lie over one another' }; // (also a small file that would take for ever)
  /** All of a file, a piece at a time: its checksum is compared at its end. → '' or what is wrong with it */
  const through = async (name, take = () => {}) => {
    try {
      let out = 0;
      let odd = null;
      if (z.info(name).sealed) throw new Error('it is encrypted');
      for await (const c of z.stream(name, { strict: true })) {
        out += c.length;
        if (out > z.size(name)) throw new Error(`${name} is longer than the list says`);
        try {
          if (!odd) take(c);
        } catch (e) {
          odd = e; // (read on: is it damaged, or was it written like that?)
        }
        onProgress?.(read + (z.info(name).comp * out) / Math.max(1, z.size(name)), total);
      }
      if (out !== z.size(name)) throw new Error(`${name} is shorter than the list says`);
      read += z.info(name).comp;
      if (odd) throw Object.assign(odd, { odd: true });
      return '';
    } catch (e) {
      unread(e);
      if (!e.odd) bad.set(name, e.message.replace(name, 'it'));
      return e.message;
    }
  };
  /** A small file as JSON, or null. */
  const json = async (name) => {
    if (!z.has(name)) return null;
    const parts = [];
    if (await through(name, (c) => parts.push(c.slice()))) return undefined;
    try {
      return JSON.parse(strFromU8(new Uint8Array(await new Blob(parts).arrayBuffer())));
    } catch {
      return undefined;
    }
  };

  // backup.json, a chat at a time
  const locked = new Set();
  const refs = new Set();
  const ids = [];
  let app = '';
  let has = false;
  let set = false;
  const walk = jsonParts({
    each: 'conversations',
    member: (k, v) => {
      if (k === 'app') app = String(v);
      else if (k === 'build') r.build = Number(v) || 0;
      else if (k === 'exportedAt') r.at = String(v || '');
      else if (k === 'everything') r.everything = v === true;
      else if (k === 'conversations') has = v === null;
      else if (k === 'settings' && v && typeof v === 'object' && !Array.isArray(v)) {
        set = true;
        r.keys = holdsKeys(v);
        r.personas = Array.isArray(v.personas) ? v.personas.length : 0;
        r.memories = Array.isArray(v.memories) ? v.memories.length : 0;
      }
    },
    item: (c, text) => {
      if (!c || typeof c !== 'object' || !c.id) throw new Error('one of the chats is none');
      r.chats++;
      ids.push(c.id);
      r.messages += Array.isArray(c.messages) ? c.messages.length : 0;
      if (c.locked) (r.locked++, locked.add(c.id), c.workspace && locked.add(c.workspace));
      for (const m of text.matchAll(PIC)) refs.add(m[1]);
    },
  });
  let why = await through('backup.json', walk.push);
  if (!why) {
    try {
      walk.end();
    } catch (e) {
      why = e.message;
    }
  }
  r.app = app;
  const known = !why; // which chats are locked
  if (why) problem('json', bad.has('backup.json') ? {} : { why });
  else if (app !== 'chronicle' && app !== 'opencode-mobile') return { ...r, why: 'it is a zip with a backup.json, but not one of this app' }; // (the app's earlier name: those restore too)
  else if (!has) problem('json', { why: 'it has no list of chats' });
  else if (!set) problem('settings');

  // the files, and does the list of them agree?
  let meta = await json('workspaces.json');
  if (meta === undefined || (meta !== null && (typeof meta !== 'object' || Array.isArray(meta)))) (problem('list'), (meta = null));
  const own = (o, k) => o && typeof o === 'object' && Object.hasOwn(o, k);
  const chatsWith = new Set();
  let unlisted = 0;
  const pics = new Set();
  for (const name of z.names) {
    let m = name.match(/^workspaces\/([^/]+)\/([^]+)$/);
    if (m) {
      r.files++;
      r.fileBytes += z.size(name);
      chatsWith.add(m[1]);
      if (meta && !(own(meta, m[1]) && own(meta[m[1]], m[2]))) unlisted++;
    } else if ((m = name.match(/^pics\/([^/]+)$/)) && picIdOk(m[1])) (r.pictures++, pics.add(m[1]));
    else if (/^art\/[^/]+\.txt$/.test(name)) r.art++;
    else if (/^pictures\/./.test(name)) r.history++;
    else if (/^extra\/kv\/.+\.json$/.test(name)) r.extras++;
  }
  r.filesIn = chatsWith.size;
  const gone = [];
  let goneCount = 0;
  if (meta) for (const [id, files] of Object.entries(meta)) for (const p of Object.keys(files || {})) if (!z.has(`workspaces/${id}/${p}`)) (goneCount++, gone.length < MOST_NAMED && gone.push(`workspaces/${id}/${p}`));
  const name = (n) => {
    const m = n.match(/^workspaces\/([^/]+)\/([^]+)$/);
    return !m || (known && !locked.has(m[1])) ? n : 'workspaces/';
  };
  if (goneCount) problem('gone', { n: goneCount, names: gone.map(name) });
  if (unlisted) problem('unlisted', { n: unlisted });
  // the Image Studio's pictures come back by their list (decision 614)
  if (r.history || z.has('history.json')) {
    const l = (await json('history.json'))?.pictures;
    const named = new Set((Array.isArray(l) ? l : []).map((x) => x?.file).filter((x) => typeof x === 'string' && x.startsWith('pictures/')));
    const n = [...named].filter((x) => !z.has(x)).length + z.names.filter((x) => /^pictures\/./.test(x) && !named.has(x)).length;
    if (n) problem('history', { n });
  }
  // the automatic backup notes which chats and files are in it (decision 740): a help for the next backup that no restore looks at, so never more than a note
  const list = await json(PIECES);
  if (list === undefined || (list !== null && !Array.isArray(list.chats))) problem('pieces');
  else if (known && list) {
    const inIt = new Set([...ids, ...z.names]);
    const lacks = [...list.chats, ...(Array.isArray(list.files) ? list.files : [])].filter((x) => !inIt.has(x?.[0])).length;
    if (lacks || list.chats.length !== ids.length) problem('count', { n: lacks });
  }
  // pictures that could not be read when it was made: noted since decision 741
  const left = await json(LEFT_OUT);
  const missing = new Set((Array.isArray(left?.pictures) ? left.pictures : []).map(String));
  if (missing.size) problem('left', { n: Math.max(missing.size, Number(left.count) || 0), names: [...missing].slice(0, MOST_NAMED) });
  const shown = [...refs].filter((id) => !pics.has(id) && !missing.has(`pics/${id}`));
  if (shown.length) problem('shown', { n: shown.length, names: shown.slice(0, MOST_NAMED).map((id) => `pics/${id}`) });

  if (verify) for (const n of z.names) if (!['backup.json', 'workspaces.json', 'history.json', PIECES, LEFT_OUT].includes(n)) await through(n);
  onProgress?.(total, total);
  bad.delete(PIECES); // (said above)
  r.badCount = bad.size;
  r.bad = [...bad].slice(0, MOST_NAMED).map(([n, w]) => ({ name: name(n), why: name(n) === n ? w : 'it is damaged' }));
  r.hidden = [...locked]; // for the names Android gives (joinBad); not shown
  r.known = known;
  return r;
}

/** Android's own reading of every checksum (ZipCheck.java) put into the report. */
export function joinChecked(r, c) {
  if (r.why) return r;
  if (c.why) return { ...r, problems: [{ kind: 'zip' }, ...r.problems.filter((p) => p.kind !== 'zip')] }; // a restore can read more than other programs do
  const hide = new Set(r.hidden);
  const name = (n) => {
    const m = String(n).match(/^workspaces\/([^/]+)\//);
    return !m || (r.known && !hide.has(m[1])) ? n : 'workspaces/';
  };
  const theirs = (c.bad || []).filter((b) => b.name !== PIECES);
  const odd = (c.bad || []).length - theirs.length;
  const more = r.bad.filter((b) => !theirs.some((x) => x.name === b.name)); // what only this reading could not read: a restore reads it the same way
  const problems = odd && !r.problems.some((p) => p.kind === 'pieces') ? [...r.problems, { kind: 'pieces' }] : r.problems;
  return { ...r, problems, bad: [...more, ...theirs.map((b) => ({ name: name(b.name), why: b.why }))].slice(0, MOST_NAMED), badCount: (c.badCount || 0) - odd + more.length };
}
