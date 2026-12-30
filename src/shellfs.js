// The app's side of the shell's /workspace and /phone - real directories under the app's files dir,
// bound into proot with "-b <dir>:/workspace".
//
// Two rules learned the hard way, both from a 64 MiB file that was destroyed by its own sync:
//   * a write is never visible under its real name until it is complete: chunk it into a temporary
//     file, check the byte count, then rename. A failed transfer leaves nothing behind.
//   * the bridge is base64, so a whole file in one call costs about three times its size in the heap.
//     Chunks keep that spike at a few megabytes.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { b64FromBytes as b64 } from './bytes64.js';

const modeNative = Capacitor.isNativePlatform() ? registerPlugin('FileMode') : null;
// Settings › Storage's own delete: it takes a symbolic link away and never goes into it
const storeNative = Capacitor.isNativePlatform() ? registerPlugin('ModelStore') : null;
/** Tests install globalThis.__ocmMode with { stat, chmod } and, when they can, { modes, execs }. */
const modeImpl = () => globalThis.__ocmMode || modeNative;

/** Everything the shell sees lives under <filesDir>/shell (Directory.Data). */
export const ROOT = 'shell';
const MAX_ENTRIES = 20000;
/**
 * Directory names that are never mirrored into the app: a package install or a clone puts tens of
 * thousands of files there, and carrying them into the app's memory costs heap and time for nothing.
 * They are not deleted or hidden in the shell - the app just does not keep a copy.
 */
// (also caches a tool makes in the chat's folder – a virtualenv, Python's bytecode, a build cache, decision 259; the same
// list is in FileModePlugin.java)
export const SHELL_ONLY = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.next', '.cache', '.gradle', '.tox', '.mypy_cache', '.pytest_cache', 'target', '.pio', '.dart_tool', '.expo', '.kotlin', '.cxx', '.pnpm-store', '.turbo', '.parcel-cache', '.svelte-kit']);
/** Is this path inside a directory the app does not mirror? */
export const shellOnly = (p) => String(p).split('/').some((s) => SHELL_ONLY.has(s));
const CHUNK = 4 * 1024 * 1024; // base64 of this is ~5.3 MB: the heap spike per call
export const TMP_SUFFIX = '.ocm-tmp';
/** A big file Android is still copying in (decision 734): under a name of its own until it is whole. Never listed as a file: listTree has them in `halves`. */
export const HALF = '.chronicle-copy';
// (only a name the app or Android makes: a file of the chat may end like that too)
const HALF_NAME = /(^|\/)\.([a-z0-9]{1,10}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})\.chronicle-copy$/;
export const isHalf = (p) => HALF_NAME.test(String(p));
export const halfFor = (path) => path.slice(0, path.lastIndexOf('/') + 1) + '.' + Math.random().toString(36).slice(2, 12) + HALF; // (short: the file's own name may be as long as names can be)

/** Tests install globalThis.__ocmFiles with the same shape as the Capacitor plugin. */
const impl = () => globalThis.__ocmFiles || Filesystem;

const unB64 = (s) => {
  const bin = atob(String(s || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

const join = (dir, path) => (path ? dir + '/' + path : dir);
export const rel = (dir, path) => join(ROOT, join(dir, path));

export async function ensureDir(dir) {
  await impl().mkdir({ path: rel(dir, ''), directory: Directory.Data, recursive: true }).catch(() => {});
  return rel(dir, '');
}

/** The absolute directory proot should bind. Creating it first, so the bind cannot fail on a missing path. */
export async function hostPath(dir) {
  const path = await ensureDir(dir);
  const { uri } = await impl().getUri({ path, directory: Directory.Data });
  const host = decodeURIComponent(String(uri).replace(/^file:\/\//, ''));
  if (!host.startsWith('/')) throw new Error('Could not resolve a host path for ' + path + ' (got ' + uri + ')');
  return host;
}

/**
 * Every file under dir, as path -> { size, mtime, mode?, exec? }, with paths relative to dir. Half-written files are ignored.
 *
 * The map also says how much of the tree it saw, because the reconciler reads "not listed" as "deleted":
 *   out.incomplete - '' when every directory was read; otherwise why not (the entry cap was reached, a
 *                    directory could not be read). A caller must not infer a delete from an incomplete listing.
 *   out.halves     - [path, { size, mtime }] of copies that are not finished (HALF).
 *   out.excluded   - directories that are never walked (node_modules, .git): they stay in the shell only.
 */
/** listTree's answer from FileModePlugin.modes({ stat: true }): every file's mode, size and time in one native walk. */
function fromModes(dir, r) {
  const out = new Map();
  out.halves = [];
  const modes = r.files || {};
  for (const [p, st] of Object.entries(r.info || {})) {
    if (p.endsWith(TMP_SUFFIX)) {
      // a transfer that never finished (the app was killed mid-write): it was never visible, drop it
      impl().deleteFile({ path: rel(dir, p), directory: Directory.Data }).catch(() => {});
      continue;
    }
    if (shellOnly(p)) continue;
    const entry = { size: Number(st?.[0]) || 0, mtime: Number(st?.[1]) || 0 };
    if (isHalf(p)) {
      out.halves.push([p, entry]);
      continue;
    }
    const mode = modes[p];
    if (typeof mode === 'number') {
      entry.mode = mode & 0o777;
      entry.exec = (entry.mode & 0o111) !== 0;
    }
    out.set(p, entry);
    if (out.size >= MAX_ENTRIES) {
      out.incomplete = 'more than ' + MAX_ENTRIES.toLocaleString('en-US') + ' files';
      break;
    }
  }
  out.incomplete ||= r.incomplete || '';
  out.excluded = [...(r.excluded || [])];
  return out;
}
export async function listTree(dir) {
  const out = new Map();
  out.halves = [];
  let incomplete = '';
  const excluded = [];
  // only Android reports a mode; without the plugin the listing says nothing about it (rather than
  // saying "not executable", which would chmod every script on every crossing)
  const api = modeImpl();
  // one native call for the whole tree's modes when the plugin can do it, one for the exec bits when
  // it can only do that, a stat per file otherwise
  let modeMap = null;
  let execSet = null;
  let links = new Set(); // symbolic links (Android reports them): never followed, never mirrored
  if (api?.modes) {
    try {
      const r = await api.modes({ path: rel(dir, ''), stat: true });
      // the whole listing in that one call (decision 259): no call per folder
      if (r?.info) return fromModes(dir, r);
      const files = r?.files || {};
      modeMap = files instanceof Map ? files : new Map(Object.entries(files));
      links = new Set(r?.links || []);
    } catch {
      modeMap = null;
    }
  }
  if (!modeMap && api?.execs) {
    try {
      execSet = new Set((await api.execs({ path: rel(dir, '') }))?.paths || []);
    } catch {
      execSet = null;
    }
  }
  const walk = async (sub) => {
    let files = [];
    try {
      files = (await impl().readdir({ path: rel(dir, sub), directory: Directory.Data })).files || [];
    } catch (e) {
      // the root not being there yet is an empty tree; any other directory that cannot be read (chmod 000,
      // an I/O error) is NOT an empty one - its files must not look deleted
      if (sub || (await exists(dir, ''))) incomplete ||= 'could not read ' + (sub || 'the top directory') + ' (' + String((e && e.message) || e).slice(0, 80) + ')';
      return;
    }
    for (const f of files) {
      if (out.size >= MAX_ENTRIES) {
        incomplete ||= 'more than ' + MAX_ENTRIES.toLocaleString('en-US') + ' files (the scan stopped in ' + (sub || 'the top directory') + ')';
        return;
      }
      const p = sub ? sub + '/' + f.name : f.name;
      // a link to ../.. would walk (and mirror, and delete in) the app's own folders: links stay in the shell
      if (links.has(p)) continue;
      if (f.type === 'directory' && SHELL_ONLY.has(f.name)) {
        excluded.push(p); // thousands of files nobody reads through the app: the shell keeps them
        continue;
      }
      if (f.name.endsWith(TMP_SUFFIX)) {
        // a transfer that never finished (the app was killed mid-write): it was never visible, drop it
        impl().deleteFile({ path: rel(dir, p), directory: Directory.Data }).catch(() => {});
        continue;
      }
      if (f.type === 'directory') await walk(p);
      else if (isHalf(p)) out.halves.push([p, { size: f.size || 0, mtime: f.mtime || 0 }]);
      else {
        const entry = { size: f.size || 0, mtime: f.mtime || 0 };
        if (modeMap) {
          const mode = modeMap.get(p);
          if (typeof mode === 'number') {
            entry.mode = mode & 0o777;
            entry.exec = (entry.mode & 0o111) !== 0;
          }
        } else if (execSet) entry.exec = execSet.has(p);
        else if (api) Object.assign(entry, await fileMode(dir, p));
        out.set(p, entry);
      }
    }
  };
  await walk('');
  out.incomplete = incomplete;
  out.excluded = excluded;
  return out;
}

/** One file's entry without a walk (for a path an incomplete listing did not reach), or null when it is not there. */
export async function statEntry(dir, path) {
  try {
    const st = await impl().stat({ path: rel(dir, path), directory: Directory.Data });
    if (st.type === 'directory') return null;
    return { size: st.size || 0, mtime: st.mtime || 0 };
  } catch {
    return null;
  }
}

/**
 * Read a file back from the shell's side. The fast way is the WebView's own file server
 * (convertFileSrc + fetch): raw bytes, no base64. Through the plugin, a 32 MiB file became one 43 MB
 * base64 string across the bridge and a per-character decode loop - why shell -> app measured 3.5 MB/s
 * while app -> shell (chunked writes) did 10. The plugin path stays as the fallback.
 */
export async function readFile(dir, path) {
  if (!globalThis.__ocmFiles && Capacitor.isNativePlatform() && typeof fetch === 'function') {
    try {
      const { uri } = await impl().getUri({ path: rel(dir, path), directory: Directory.Data });
      const res = await fetch(Capacitor.convertFileSrc(uri), { cache: 'no-store' });
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
    } catch {
      /* fall through to the plugin */
    }
  }
  const r = await impl().readFile({ path: rel(dir, path), directory: Directory.Data });
  if (typeof r.data === 'string') return unB64(r.data);
  return new Uint8Array(await r.data.arrayBuffer());
}

/**
 * Write bytes so that the real name only ever holds a complete file: chunk into <path>.ocm-tmp,
 * check the size, then rename over the old copy. On any failure the temporary is removed and the
 * destination is untouched - a short write can never become "the new content".
 */
export async function writeFile(dir, path, bytes, { exec, mode, mtime } = {}) {
  const full = rel(dir, path);
  const tmp = full + TMP_SUFFIX;
  try {
    const total = bytes.byteLength;
    if (total === 0) {
      await impl().writeFile({ path: tmp, data: '', directory: Directory.Data, recursive: true });
    } else {
      for (let off = 0; off < total; off += CHUNK) {
        const part = bytes.subarray(off, Math.min(total, off + CHUNK));
        if (off === 0) await impl().writeFile({ path: tmp, data: b64(part), directory: Directory.Data, recursive: true });
        else await impl().appendFile({ path: tmp, data: b64(part), directory: Directory.Data });
      }
    }
    const st = await impl().stat({ path: tmp, directory: Directory.Data });
    if ((st.size ?? -1) !== total) throw new Error('wrote ' + st.size + ' of ' + total + ' bytes to ' + path);
    // renamed over the old copy first (one step: the name never goes missing, as a shell reading it would see), and
    // only when that is refused is the old copy deleted first (decision 256: deleting first left no file at all when the
    // rename then failed for another reason)
    try {
      await impl().rename({ from: tmp, to: full, directory: Directory.Data });
    } catch {
      await impl().deleteFile({ path: full, directory: Directory.Data }).catch(() => {});
      try {
        await impl().rename({ from: tmp, to: full, directory: Directory.Data });
      } catch (e) {
        // a folder of that name is in the way: one with no file anywhere in it (mkdir, or what a delete left) goes
        if (!(await emptyTree(full))) throw e;
        await impl().rmdir({ path: full, directory: Directory.Data, recursive: true });
        await impl().rename({ from: tmp, to: full, directory: Directory.Data });
      }
    }
    // The mode the caller states is applied as it is: a 644 must not arrive 666, a 600 must keep its
    // protection. A caller that only knows the exec bit keeps the old rule - a script that was
    // executable stays executable, and one the app says is not a script must not keep the bit, or
    // "chmod -x" could never cross back.
    let applied; // the mode this write left behind, when it said anything about it
    if (typeof mode === 'number') applied = mode & 0o777;
    else if (exec) applied = 0o755;
    else if (exec === false && (await isExecutable(dir, path))) applied = 0o644;
    if (applied !== undefined) await setMode(dir, path, applied);
    // the time the file was written where it came from (a helper's Python step), not the moment of this copy
    if (mtime > 0) await modeImpl()?.touch?.({ path: rel(dir, path), mtime: Math.round(mtime) }).catch(() => {});
    const after = await impl().stat({ path: full, directory: Directory.Data });
    const out = { size: after.size ?? total, mtime: after.mtime || 0 };
    if (applied !== undefined) {
      out.mode = applied;
      out.exec = (applied & 0o111) !== 0;
    }
    return out;
  } catch (e) {
    await impl().deleteFile({ path: tmp, directory: Directory.Data }).catch(() => {});
    throw e;
  }
}

/** Is this a directory with no file anywhere under it (folders only)? false for a file, a missing path or an error. */
async function emptyTree(full, depth = 0) {
  if (depth > 32) return false;
  let list;
  try {
    list = (await impl().readdir({ path: full, directory: Directory.Data })).files || [];
  } catch {
    return false;
  }
  for (const e of list) {
    if (e.type !== 'directory' || !(await emptyTree(full + '/' + e.name, depth + 1))) return false;
  }
  return true;
}

/** The mode and the exec bit of one file, when the plugin can tell us. */
export async function fileMode(dir, path) {
  try {
    const r = await modeImpl()?.stat({ path: rel(dir, path) });
    if (!r) return null;
    const mode = typeof r.mode === 'number' ? r.mode & 0o777 : undefined;
    const exec = typeof r.executable === 'boolean' ? r.executable : mode === undefined ? undefined : (mode & 0o111) !== 0;
    if (mode === undefined && exec === undefined) return null;
    return { ...(mode === undefined ? {} : { mode }), ...(exec === undefined ? {} : { exec }) };
  } catch {
    return null;
  }
}

/** Can this file run? (the exec bit Capacitor's stat does not report) */
export async function isExecutable(dir, path) {
  return !!(await fileMode(dir, path))?.exec;
}

export async function setMode(dir, path, mode) {
  try {
    await modeImpl()?.chmod({ path: rel(dir, path), mode });
  } catch {
    /* a mode is a nicety: never fail a crossing over it */
  }
}

/** Is there a file (or anything) at this path? Used to check that a delete really happened. */
export async function exists(dir, path) {
  try {
    await impl().stat({ path: rel(dir, path), directory: Directory.Data });
    return true;
  } catch {
    return false;
  }
}

export async function removeFile(dir, path) {
  await impl().deleteFile({ path: rel(dir, path), directory: Directory.Data }).catch(() => {});
  // and the directories it was the last file in, so "rm -rf out/" does not leave an empty tree behind
  let p = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  while (p) {
    try {
      const { files } = await impl().readdir({ path: rel(dir, p), directory: Directory.Data });
      if (files && files.length) break;
      await impl().rmdir({ path: rel(dir, p), directory: Directory.Data, recursive: true });
    } catch {
      break;
    }
    p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
  }
}

/** Where a chat's /workspace and its copy of the phone folder (/phone, when it cannot be bound) live under ROOT. */
// (a name of dots only is no folder's name: '..' led out of the chats' folders, and a restore cleared there)
const safe = (s) => String(s || 'main').replace(/[^\w.-]/g, '_').slice(0, 48).replace(/^\.+$/, (d) => '_'.repeat(d.length)) || 'main';
/**
 * Decision 546: a chat can work in another chat's workspace (its files, its Linux /workspace, its Claude Code folder).
 * fn(chatId) → the id of the workspace it uses (its own id when none is chosen). Set by the app, which knows the chats.
 */
let keyOf = (id) => id;
export const setWorkspaceOf = (fn) => (keyOf = fn);
export const wsKey = (convId) => keyOf(convId) || convId;
const ownWork = (id) => 'work/' + safe(id);
const ownPhone = (id) => 'phone/' + safe(id);
/** The Linux folder of a workspace, by the workspace's id. */
export const workFolder = ownWork;
export const phoneFolder = ownPhone;
export const workDir = (convId) => ownWork(wsKey(convId));
export const phoneDir = (convId) => ownPhone(wsKey(convId));

/**
 * A chat's files were deleted (Delete all files, Delete chat, Storage › Delete files): the shell's copies go too.
 * Without this the "deleted" files came back with the chat's next shell command, and a deleted chat's files - and
 * its copy of the linked phone folder - stayed in the app's storage for good.
 */
export async function forgetChat(convId) {
  // the workspace's own folders, by its id – never the one a chat points at (that is another chat's)
  await removeDir(ownWork(convId));
  await removeDir(ownPhone(convId));
}

/**
 * What Restore › Replace never takes out of a chat's Linux folder: git and the installs the app keeps no copy of (.git can
 * be a file too, in a submodule), and proot's hidden .l2s. files – they hold the bytes of hard links.
 */
export const staysInLinux = (p) => shellOnly(p) || /(^|\/)\.l2s\.[^/]*$/.test(p);

/** The symbolic links in a folder and whether it has files; null when Android does not say. */
const linksIn = async (dir) => {
  const r = await modeImpl()?.modes?.({ path: rel(dir, '') }).catch(() => null);
  return r && { links: new Set(r.links || []), any: Object.keys(r.files || {}).length > 0 };
};
/** What a restore must know of a chat's two folders before it writes: the links in each, the files of /phone's copy, and whether there are any files. */
export async function linuxSide(id) {
  const work = await linksIn(ownWork(id));
  const phone = await listTree(ownPhone(id));
  return { workLinks: work?.links || new Set(), phoneLinks: (await linksIn(ownPhone(id)))?.links || new Set(), phone, any: phone.size > 0 || (work ? work.any : await exists(ownWork(id), '')) };
}

/** Does this path lead through one of these links? Written there, it would land where the link goes (the phone's own storage at /sdcard). */
export const throughLink = (links, p) => {
  for (let i = p.indexOf('/'); links.size && i > 0; i = p.indexOf('/', i + 1)) if (links.has(p.slice(0, i))) return true;
  return false;
};

/** Is a git project in this chat's Linux folder? null: not found, but the folder could not be looked through to the end. */
export async function hasGit(id) {
  const dir = ownWork(id);
  const r = await modeImpl()?.modes?.({ path: rel(dir, ''), stat: true }).catch(() => null);
  if (r?.excluded?.some((p) => /(^|\/)\.git$/.test(p)) || (await exists(dir, '.git'))) return true;
  if (r?.excluded && !r.incomplete) return false;
  const { files } = await impl().readdir({ path: rel(dir, ''), directory: Directory.Data }).catch(() => ({ files: [] }));
  for (const f of files) if (f.type === 'directory' && (await exists(dir, f.name + '/.git'))) return true;
  return r?.incomplete ? null : false;
}

/**
 * Take the files goes(path, entry) names out of one folder, and the folders that leaves empty; everything else stays. A list
 * that stopped at its limit is asked for again until nothing is left to take; what a program makes meanwhile is not taken, or
 * this might never end. → { why: '' or what could not be cleared, tree: what is there now }
 */
async function clearFiles(dir, goes) {
  const tried = new Set();
  const began = Date.now();
  for (let whole = false, first = true; ; first = false) {
    const tree = await listTree(dir);
    const list = whole ? [] : [...tree, ...(tree.halves || [])].filter(([p, e]) => !tried.has(p) && (first || e.mtime <= began) && goes(p, e)).map(([p]) => p);
    whole = !tree.incomplete; // all of it was seen now: a name that comes later is new
    if (!list.length) {
      const stuck = [...tried].filter((p) => tree.has(p));
      const why = [stuck.length ? `could not delete ${stuck.slice(0, 3).join(', ')}${stuck.length > 3 ? ` and ${stuck.length - 3} more` : ''}` : '', tree.incomplete].filter(Boolean).join('; ');
      return { why, tree };
    }
    const parents = new Set();
    for (let i = 0; i < list.length; i += 16)
      await Promise.all(
        list.slice(i, i + 16).map((p) => {
          tried.add(p);
          for (let at = p.lastIndexOf('/'); at > 0; at = p.lastIndexOf('/', at - 1)) parents.add(p.slice(0, at));
          return impl().deleteFile({ path: rel(dir, p), directory: Directory.Data }).catch(() => {});
        }),
      );
    // the deepest first, each looked at once (removeFile looks after every file: thousands in one folder took too long)
    for (const p of [...parents].sort((a, b) => b.split('/').length - a.split('/').length)) {
      const kids = (await impl().readdir({ path: rel(dir, p), directory: Directory.Data }).catch(() => null))?.files;
      if (kids && !kids.length) await impl().rmdir({ path: rel(dir, p), directory: Directory.Data, recursive: false }).catch(() => {});
    }
  }
}

/**
 * A restored chat's Linux folders: the files work(path, entry) and phone(path, entry) name go, and the links in /workspace
 * link(path) names (the link, never what it leads to); the rest stays. → { why: '' or what could not be cleared, links, tree:
 * the files still in /workspace }
 */
export async function clearShell(id, { work, link, phone }) {
  const dir = ownWork(id);
  const { why: left, tree } = await clearFiles(dir, work);
  const why = [left];
  const links = (await linksIn(dir))?.links || new Set(); // looked at after the files went: a full folder's list stops early
  for (const p of links) {
    if (!link(p)) continue;
    const gone = await impl().deleteFile({ path: rel(dir, p), directory: Directory.Data }).then(() => true, () => exists(dir, p).then((there) => !there));
    if (gone) links.delete(p); // (a link to nothing is refused; a sync writes over it)
    else why.push(`could not delete the link ${p}`);
  }
  await clearFiles(ownPhone(id), (p, e) => !staysInLinux(p) && phone(p, e)); // one left there is known as it is: never sent to the phone
  return { why: why.filter(Boolean).join('; '), links, tree };
}

/** The folders of helpers' copies (decision 618) an app that was closed left behind. prefix: how their ids begin; but: the ones in use. */
export async function removeCopies(prefix, but) {
  const { files } = await impl().readdir({ path: join(ROOT, 'work'), directory: Directory.Data });
  for (const f of files || []) if (f.type === 'directory' && f.name.startsWith(prefix) && !but.has(f.name)) await removeDir('work/' + f.name);
}

/** A file from one chat's folder into another's without reading it (one of gigabytes too). A name that is taken gets a number. → its path there */
export async function moveFile(from, path, to, as = path) {
  let name = as;
  for (let i = 2; await exists(to, name); i++) name = as.replace(/(\.[^./]*)?$/, `-${i}$1`);
  await ensureDir(name.includes('/') ? join(to, name.slice(0, name.lastIndexOf('/'))) : to);
  await impl().rename({ from: rel(from, path), to: rel(to, name), directory: Directory.Data });
  return name;
}

/**
 * Remove a whole directory tree (when a chat's shell workspace is thrown away). On the phone not with Filesystem.rmdir: it
 * goes into symbolic links, so a link to /sdcard/Download in a chat's folder emptied the phone's own Download.
 */
export async function removeDir(dir) {
  const store = globalThis.__ocmModelStore || storeNative;
  const [, side, name] = /^(work|phone)\/([^/]+)$/.exec(dir) || [];
  if (name && store?.removeUsage) return void (await store.removeUsage({ area: side === 'work' ? 'chatWork' : 'chatPhone', names: [name] }).catch(() => {}));
  await impl().rmdir({ path: rel(dir, ''), directory: Directory.Data, recursive: true }).catch(() => {});
}
