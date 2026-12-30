// The edge between surfaces. The shell's /workspace is a real directory under the app's files dir,
// bound into proot; /phone is the linked phone folder, bound when Android gives us a path and mirrored
// otherwise. Both are reconciled by hash and identity, not copied blind: a file deleted on either side
// is deleted on the other, and a file that cannot cross is remembered as refused instead of retried.
import { wsPut, wsDelete, saveWorkspace, workspaceSaved, sandbox, fileMap, wasReplaced } from './sandbox.js';
import { listFolder, readPhoneFile, folderLocalPath, exportLinuxFile, canExportLinux, copyIntoShell, canCopyIntoShell, phoneExists } from './phonefolder.js';
import { saveToPhone } from './phonetools.js';
import { sha256Hex } from './hash.js';
import { reconcile, conflictName } from './mirror.js';
import * as fs from './shellfs.js';

export const WORK = '/workspace';
export const PHONE = '/phone';

/** One home per artifact; everything else is a cache. These are the cache's limits. */
export const LIMITS = {
  // The workspace is memory (a wasm heap capped at 256 MB), so a crossing costs about the file's
  // size in heap on both sides of the bridge. 32 MiB measured fine; 64 MiB ran the heap out and
  // used to leave a zero-byte file behind, which is why writes are chunked and atomic now.
  fileBytes: 32 * 1024 * 1024, // one file in or out of the shell
  totalBytes: 128 * 1024 * 1024, // per command
  phoneFiles: 2000, // how deep to walk the linked folder
  phoneFile: 32 * 1024 * 1024,
};

/** A big file changed this recently is still being written (a recording): it is saved once it stops changing. */
const GROWING_MS = 15000;
const MB = (n) => (n / 1048576).toFixed(1) + ' MB';
export const workDir = fs.workDir;
const phoneDir = fs.phoneDir;

const hashCache = new WeakMap(); // File object -> sha256 (wsPut replaces the object, so this cannot go stale)
async function fileHash(f) {
  let h = hashCache.get(f);
  if (!h) {
    h = await sha256Hex(f.data);
    hashCache.set(f, h);
  }
  return h;
}

// the mtime decides a first meeting (no agreement yet): without it the shell's copy always looked newer
const memoryEntry = async (f) => ({ size: f.data.byteLength, mtime: f.mtime || 0, hash: await fileHash(f), exec: !!f.exec, ...(f.by ? { by: f.by } : {}), ...(typeof f.mode === 'number' ? { mode: f.mode & 0o777 } : {}) });

const memorySide = (w) => ({
  atomic: true, // a workspace file is replaced whole or not at all: an empty one was written empty
  async list() {
    const out = new Map();
    for (const [p, f] of Object.entries(w.files || {})) out.set(p, await memoryEntry(f));
    return out;
  },
  // the tools keep writing while a sync runs (a job's files come back in the background): what is there right now
  current: async (p) => (w.files[p] ? memoryEntry(w.files[p]) : null),
  async read(p) {
    return w.files[p].data;
  },
  async write(p, bytes, entry) {
    // one call, so the mode is in the same message the bytes travel in
    const exec = typeof entry?.exec === 'boolean' ? entry.exec : undefined;
    const mode = typeof entry?.mode === 'number' ? entry.mode & 0o777 : undefined;
    // the file keeps the date it has in the shell (touch -d, an unpacked archive): not the moment it was copied
    const key = wsPut(w, p, bytes, { exec, mode, by: 'the shell', mtime: entry?.mtime, exact: true }); // the shell's path is the key, as it is
    const f = w.files[key] || {};
    return { size: bytes.byteLength, hash: await sha256Hex(bytes), exec: !!f.exec, ...(typeof f.mode === 'number' ? { mode: f.mode } : {}) };
  },
  async remove(p) {
    wsDelete(w, p, { exact: true });
  },
  has: async (p) => !!w.files[p],
});

const diskSide = (dir) => ({
  list: () => fs.listTree(dir),
  read: (p) => fs.readFile(dir, p),
  exec: (p) => fs.isExecutable(dir, p),
  async write(p, bytes, entry) {
    const exec = typeof entry?.exec === 'boolean' ? entry.exec : undefined;
    const mode = typeof entry?.mode === 'number' ? entry.mode & 0o777 : undefined;
    const after = await fs.writeFile(dir, p, bytes, { exec, mode, mtime: entry?.mtime });
    // the mode it now has, so an agreement includes it
    const out = { size: after.size, mtime: after.mtime };
    if (typeof after.mode === 'number') out.mode = after.mode;
    out.exec = typeof after.exec === 'boolean' ? after.exec : !!exec;
    return out;
  },
  remove: (p) => fs.removeFile(dir, p),
  has: (p) => fs.exists(dir, p),
  stat: (p) => fs.statEntry(dir, p),
});

/**
 * How the two directories are mounted for this chat. The workspace is always a real bind; the phone
 * folder is bound when Android exposes a plain directory, mirrored otherwise.
 */
export async function mountSpec(ctx, convId) {
  const folder = ctx?.phone?.folder?.() || null;
  const mounts = [];
  let workHost = null;
  let error = '';
  try {
    workHost = await fs.hostPath(workDir(convId));
    mounts.push(workHost + ':' + WORK);
  } catch (e) {
    // no writable app storage (the web build, or a broken install): run without a shared workspace
    error = 'the shell workspace could not be mounted (' + String((e && e.message) || e) + '), so /workspace is not shared this time';
  }
  let mode = 'none';
  if (folder) {
    // bound straight into the shell only in Auto mode: a bind writes to the phone at once, so in Review and
    // Read-only the folder is a copy instead, and what the shell changed goes through the chat's mode on the way out
    const direct = (ctx?.phone?.mode?.() || 'ask') === 'auto';
    const host = direct ? await folderLocalPath(folder).catch(() => null) : null;
    if (host) {
      mounts.push(host + ':' + PHONE);
      mode = 'bind';
    } else {
      try {
        mounts.push((await fs.hostPath(phoneDir(convId))) + ':' + PHONE);
        mode = 'mirror';
      } catch (e) {
        error = error || 'the phone folder could not be shared (' + String((e && e.message) || e) + ')';
      }
    }
  }
  return { mounts: mounts.join(';'), mode, folder, workHost, error };
}

const overwriteListeners = new Set();
/** Told of every file changed on both sides in a sync (ask_model jobs mark it a conflict, decision 182). */
export const onOverwrite = (fn) => (overwriteListeners.add(fn), () => overwriteListeners.delete(fn));

/**
 * The workspace and the shell's /workspace, reconciled in both directions. One sync per chat at a time: Claude Code's
 * tool calls and a helper's shell steps each sync, and two at once each decide on a listing the other one is changing.
 */
const syncing = new Map(); // convId -> the last sync started (the next one waits for it)
export function syncWork(w, convId, opts = {}) {
  const key = workDir(convId); // per folder: chats sharing a workspace (decision 546) take turns too
  const run = (syncing.get(key) || Promise.resolve()).then(() => syncOnce(w, convId, opts));
  const tail = run.catch(() => {});
  syncing.set(key, tail);
  tail.then(() => syncing.get(key) === tail && syncing.delete(key));
  return run;
}

async function syncOnce(w, convId, { prefer = 'a' } = {}) {
  if (wasReplaced(w)) throw new Error('a backup was put in place of these files');
  w.shellState = fileMap(w.shellState); // keyed by the shell's file names: a file called __proto__ is just a file
  // copies of node_modules / .git the app took before they stayed in the shell: the shell still has them
  // (they were agreed with it), so the app's copy only costs memory – dropped once
  // (and a half of a big copy that crossed before decision 734 was reviewed)
  const half = (p) => fs.isHalf(p) || (p.endsWith(fs.HALF) && !!w.phoneCopies?.[p.slice(0, -fs.HALF.length)]?.copying); // (<name>.chronicle-copy: how the first version of 734 called it)
  const dropped = Object.keys(w.files).filter((p) => (fs.shellOnly(p) || half(p)) && w.shellState[p]?.b);
  for (const p of dropped) {
    delete w.files[p];
    delete w.shellState[p];
  }
  if (dropped.length && sandbox.convId === w.id) sandbox.remove(dropped);
  const pruned = dropped.length;
  // saved only when this sync changed something (decision 244): a save copies every file of the chat into the
  // database on the screen's thread – with a few MB of files that froze typing for seconds after every Claude Code
  // reply and every tool it used, though nothing had changed
  let dirty = pruned > 0;
  const mem = memorySide(w);
  const side = { ...mem, write: (...x) => ((dirty = true), mem.write(...x)), remove: (...x) => ((dirty = true), mem.remove(...x)) };
  const same = (x, y) => x === y || JSON.stringify(x) === JSON.stringify(y);
  const state = new Proxy(w.shellState, {
    set(t, k, v) {
      if (!(k in t) || !same(t[k], v)) dirty = true;
      t[k] = v;
      return true;
    },
    deleteProperty(t, k) {
      if (k in t) dirty = true;
      delete t[k];
      return true;
    },
  });
  const r = await reconcile(side, diskSide(workDir(convId)), state, { ...LIMITS, prefer, ignore: (p) => fs.shellOnly(p) || half(p) });
  const notes = [];
  if (pruned) notes.push('dropped the app\'s copy of ' + pruned + ' file' + (pruned === 1 ? '' : 's') + ' under node_modules/.git (they stay in the shell)');
  // said first and in full: a partial scan is the one thing that must not be mistaken for "nothing changed"
  if (r.incomplete.b)
    notes.push(
      'the shell\'s /workspace could not be compared in full: ' + r.incomplete.b + '. Files past that point may be missing from list_files and read_file; nothing was deleted because of it' +
        (r.held.length ? ' (' + r.held.length + ' file' + (r.held.length === 1 ? '' : 's') + ' not seen in the shell were kept, e.g. ' + r.held.slice(0, 3).join(', ') + ')' : '') +
        '. Keep big trees (clones, builds, caches) outside /workspace, e.g. under /root, or delete them when done'
    );
  if (r.up) notes.push(r.up + ' file' + (r.up === 1 ? '' : 's') + ' into /workspace');
  if (r.down) notes.push(r.down + ' file' + (r.down === 1 ? '' : 's') + ' back from /workspace');
  if (r.deletedA || r.deletedB) notes.push((r.deletedA + r.deletedB) + ' deleted on both sides (' + r.deleted.slice(0, 4).join(', ') + ')');
  if (r.empty?.length) notes.push('an EMPTY file crossed: ' + r.empty.slice(0, 3).map((e) => e.path + ' (written by ' + e.from + ')').join(', ') + ' - 0 bytes; if that was not meant, the write that made it failed');
  if (r.cleared?.length) notes.push('removed the empty placeholder of ' + r.cleared.slice(0, 3).join(', ') + ' (the real file stays on the side it was written on)');
  if (r.undeletable?.length) notes.push('could NOT delete ' + r.undeletable.slice(0, 3).join(', ') + ' - it is still there; will try again');
  if (r.failed?.length) notes.push('could NOT copy ' + r.failed.slice(0, 3).map((f) => f.path + ' (' + f.error + ')').join(', ') + (r.failed.length > 3 ? ' and ' + (r.failed.length - 3) + ' more' : '') + ' - each stays as it is on the side that has it and is tried again next time');
  if (r.skipped.length) notes.push('too big for the chat workspace (over ' + MB(LIMITS.fileBytes) + '), kept in the shell only: ' + r.skipped.slice(0, 3).join(', ') + (r.skipped.length > 3 ? ' and ' + (r.skipped.length - 3) + ' more' : '') + ' – to give one to the user, phone_write from_shell /workspace/<path> (any size)');
  // the directories that stay in the shell: said when the set changes, not on every command
  const ex = r.excluded.join('\n');
  if (ex !== (w.shellExcluded || '')) {
    w.shellExcluded = ex;
    dirty = true;
    if (r.excluded.length) notes.push('not mirrored into the app (they stay in the shell; list_files and read_file do not show them): ' + r.excluded.slice(0, 4).join(', ') + (r.excluded.length > 4 ? ' and ' + (r.excluded.length - 4) + ' more' : ''));
  }
  if (r.revived.length) notes.push('kept ' + r.revived.slice(0, 3).join(', ') + (r.revived.length > 3 ? ' and ' + (r.revived.length - 3) + ' more' : '') + ': deleted on one side but changed on the other since, so the changed copy was put back');
  if (r.merged?.length)
    notes.push(
      'MERGED: ' + r.merged.slice(0, 3).join(', ') + (r.merged.length > 3 ? ' and ' + (r.merged.length - 3) + ' more' : '') +
        ' had text added at the end on both sides since the last sync: both additions are in the file now, the older one first',
    );
  if (r.merged?.length) for (const fn of overwriteListeners) fn(convId, r.merged.map((path) => ({ path, merged: true })));
  if (r.overwritten?.length) {
    // the newer write wins, so one sync can lose on either side: said per side
    for (const lostApp of [true, false]) {
      const list = r.overwritten.filter((o) => (o.lost === 'a') === lostApp);
      if (!list.length) continue;
      const kept = list.filter((o) => o.kept).map((o) => o.kept);
      notes.push(
        'CONFLICT: ' +
          list.slice(0, 3).map((o) => o.path).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '') +
          ' had been changed on both sides since the last sync: ' +
          (lostApp ? 'the copy on disk is the file now (the newer write), and the edit made in the app (write_file, edit_file, Python)' : 'the app\'s copy is the file now (the newer write), and the change made on disk (by the shell, the terminal, or Claude Code in its folder)') +
          (kept.length ? ' is kept as ' + kept.slice(0, 3).join(', ') + ' – merge them and delete the conflict copy' : ' was replaced - read the file again before relying on it')
      );
    }
    for (const fn of overwriteListeners) fn(convId, r.overwritten);
  }
  // only what really collided, each said with what was lost where (a file that only grew, or an empty copy that was
  // only "nothing yet", is no longer here: those cross quietly)
  if (r.conflicts.length) {
    const side = (s) => (s === 'a' ? "the app's copy" : "the shell's copy");
    const other = (s) => (s === 'a' ? "the shell's" : "the app's");
    const said = (r.why || []).slice(0, 3).map((x) =>
      x.kind === 'first' ? `${x.path}: different content on both sides before they were ever synced – ${side(x.lost)} (${x.lostBytes} bytes) was replaced by ${other(x.lost)}, the newer one`
      : x.kind === 'emptied' ? `${x.path}: ${side(x.lost)} became EMPTY since the last sync (a failed write?) – refilled from ${other(x.lost)}, nothing lost`
      : `${x.path}: changed while it was being copied – left as it is on both sides, tried again next time`);
    const rest = r.conflicts.length - said.length;
    notes.push((said.length ? said.join('; ') : 'the two copies of ' + r.conflicts.slice(0, 3).join(', ') + ' disagreed') + (rest > 0 ? ' (and ' + rest + ' more)' : ''));
  }
  if (dirty) saveWorkspace(w);
  return { ...r, note: notes.join('; '), saved: dirty };
}

/**
 * Before a command: the phone folder into its directory, then the workspace into the shell.
 * Never throws: a bridge problem is reported and the command still runs.
 */
export async function prepareShell({ w, ctx, convId, mount, refreshPhone = false }) {
  const notes = [];
  const m = mount || (await mountSpec(ctx, convId));
  const folder = m.folder || null;
  try {
    if (folder && m.mode === 'mirror') {
      const r = await syncPhoneIn(folder, convId, w, { refresh: refreshPhone });
      if (r.note) notes.push(r.note);
    }
    if (!m.workHost) notes.push(m.error || 'the shell workspace is not mounted');
    else {
      const r = await syncWork(w, convId, { prefer: 'a' }); // before the command, the app's copy is the newer one
      if (r.note) notes.push(r.note);
    }
  } catch (e) {
    notes.push('the shell workspace did not sync: ' + String((e && e.message) || e));
  }
  return { mode: m.mode, note: notes.join('; ') };
}

/** After a command: what the shell wrote comes back, and deletes made in the shell land in the app. */
export async function collectShell({ w, ctx, convId, mode = 'none', mounted = true }) {
  const notes = [];
  let files = 0;
  try {
    if (!mounted) return { note: '', files: 0 }; // nothing was mounted, so there is nothing to bring back
    const r = await syncWork(w, convId, { prefer: 'b' }); // after the command, the shell's copy is the newer one
    files = r.down;
    if (r.note) notes.push(r.note);
  } catch (e) {
    notes.push('bringing files back failed: ' + String((e && e.message) || e));
  }
  const folder = ctx?.phone?.folder?.() || null;
  // (a guest – the side chat – only looks: what the chat itself has not saved yet stays the chat's to save)
  if (folder && mode === 'mirror' && !ctx.phone.guest && !wasReplaced(w)) {
    try {
      const r = await syncPhoneOut(folder, convId, w, ctx);
      if (r.note) notes.push(r.note);
    } catch (e) {
      notes.push('saving to the phone failed: ' + String((e && e.message) || e));
    }
  }
  return { note: notes.filter(Boolean).join('; '), files };
}

// ---------- the phone folder, when it cannot be bound ----------

// phoneState.out[path]: the shell's copy as it was when the phone last had the same bytes (and their hash). A copy that
// differs from it has a change the phone does not have: a save that failed, tried again after the next command. back: the
// hash of what the phone gave back after a save, when that was something else (a provider that changes line ends): the
// app's own all the same. tried: { size, mtime, n } how often that version was saved so. staged: { size, mtime, hash } the
// version that waits for the review: it is sent only once it was accepted. phoneState.uri: the folder all this is about.
// phoneState.look: paths the phone has and did not list, looked at one by one before the next command
const NOT_SENT = { size: -1, mtime: 0 }; // a file of the shell the phone never had (was: its record from before the phone got one of that name, decision 734)
const TRIES = 3;
const differs = (e, sent) => e.size !== sent.size || e.mtime !== sent.mtime;
const startsWith = (all, start) => start.length <= all.length && start.every((b, i) => b === all[i]);
/**
 * What the last syncPhoneIn could not see: true, the whole folder; or a Set of paths. The user may have written there, so
 * nothing is saved over it until it was seen.
 */
const unseen = new WeakMap(); // workspace ->

const stateOf = (w) => (w.phoneState = { ...w.phoneState, in: fileMap(w.phoneState?.in), out: fileMap(w.phoneState?.out) });
/** Another folder is linked than the one /phone is a copy of. (No uri: a record from before it was kept.) */
const isOther = (w, folder) => !!w.phoneState?.uri && w.phoneState.uri !== folder.uri;

/**
 * Another folder was linked: /phone becomes its copy. What the one before has goes; what was never saved there goes to
 * /workspace, never into the new folder. → what to say. Throws when a file could not be moved: /phone then stays as it is.
 */
async function leaveFolder(folder, convId, w) {
  const st = stateOf(w);
  if (!isOther(w, folder)) {
    st.uri = folder.uri;
    st.name = folder.name;
    return '';
  }
  const dir = phoneDir(convId);
  const to = 'not saved to ' + (String(st.name || 'the phone').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 60) || 'the phone') + ' ' + new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
  let moved = 0;
  for (let round = 0; round < 20; round++) {
    const tree = await fs.listTree(dir);
    for (const [p, e] of tree) {
      const sent = st.out[p];
      // (skipped: the user said "not now", or turned it down; asked again just before: a job may have written it meanwhile)
      const same = st.in[p] && !st.in[p].skipped && sent && !sent.skipped && !differs(e, sent) && !differs((await fs.statEntry(dir, p)) || sent, sent);
      if (same) await fs.removeFile(dir, p);
      else {
        await fs.moveFile(dir, p, workDir(convId), to + '/' + p);
        moved++;
      }
      delete st.in[p]; // when this breaks off and the first folder is linked again, it is copied anew
      delete st.out[p];
    }
    // (.git, node_modules: whole, as nobody looked into them)
    for (const p of tree.excluded || []) {
      await fs.moveFile(dir, p, workDir(convId), to + '/' + p);
      moved++;
    }
    for (const [p] of tree.halves) if (!onTheWay.has(dir + '/' + p)) await fs.removeFile(dir, p);
    if (!tree.incomplete) break;
    if (!tree.size) throw new Error(tree.incomplete);
  }
  w.phoneState = { in: fileMap(), out: fileMap(), uri: folder.uri, name: folder.name };
  saveWorkspace(w);
  return moved ? 'another phone folder is linked now. What was in /phone and not known to be saved in the one before is in /workspace/' + to : '';
}

/**
 * The linked folder into its directory. Unchanged files cost one listing, not a read. A file whose change in the shell is
 * not on the phone yet is not copied over it: a save that failed put the old file back, with a new date.
 */
export async function syncPhoneIn(folder, convId, w, { refresh = false } = {}) {
  let entries = [];
  let cut = false;
  let part = false; // Android said that it could not list all of it
  const notes = [];
  unseen.set(w, true);
  try {
    const left = await leaveFolder(folder, convId, w);
    if (left) notes.push(left);
  } catch (e) {
    return { note: 'another phone folder is linked now, but the copy of the one before could not be cleared out of /phone (' + String((e && e.message) || e) + '): nothing is copied from the phone or saved to it until that works' };
  }
  const state = w.phoneState.in;
  try {
    const all = await listFolder(folder, '', true, LIMITS.phoneFiles);
    cut = all.length >= LIMITS.phoneFiles; // the listing stopped at the limit: what it did not reach is not "deleted"
    part = !!all.incomplete;
    entries = all.filter((e) => !e.isDir && !fs.isHalf(e.path));
  } catch (e) {
    return { note: [...notes, 'could not read the phone folder: ' + String((e && e.message) || e)].join('; ') };
  }
  const blind = new Set();
  unseen.set(w, blind);
  const seen = new Set();
  // what the shell changed and the listing did not show, although it is there
  if (w.phoneState.look?.length) {
    const listed = new Set(entries.map((e) => e.path));
    for (const p of w.phoneState.look) {
      if (listed.has(p)) continue;
      const x = await phoneExists(folder, p).catch(() => null);
      if (!x) blind.add(p);
      else if (x.exists && !x.isDir) entries.push({ path: p, size: x.size, mtime: 0, looked: true });
    }
  }
  const big = [];
  const ours = [];
  const held = [];
  const both = [];
  let wrote = 0;
  let tree = null; // looked at only when something changed on the phone
  // (no record: never met, the phone's copy counts; refused: the folder is read-only, so the change never goes there)
  const pending = (p, mine) => {
    const sent = w.phoneState.out[p];
    return !!mine && !!sent && !sent.refused && differs(mine, sent) && mine;
  };
  // now: asked again, before it is taken out (a job may have written it since the look at the tree)
  const unsent = async (p, now = false) => {
    if (!w.phoneState.out[p]) return false;
    if (now) return pending(p, await fs.statEntry(phoneDir(convId), p));
    tree ||= await fs.listTree(phoneDir(convId));
    // (a listing that is not whole, or a folder it never looks into: the file itself is asked)
    return pending(p, tree.get(p) || (tree.incomplete || fs.shellOnly(p) ? await fs.statEntry(phoneDir(convId), p) : null));
  };
  // deleted on the phone, or only not listed? One question for a whole folder that is gone
  const dirs = new Map();
  const gone = async (p) => {
    const at = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    try {
      if (at && !dirs.has(at)) dirs.set(at, (await phoneExists(folder, at)).exists);
      return (at && !dirs.get(at)) || !(await phoneExists(folder, p)).exists;
    } catch {
      return false;
    }
  };
  for (const e of entries) {
    if (!e.path) continue;
    seen.add(e.path);
    const known = state[e.path];
    const key = { size: e.size || 0, mtime: e.mtime || 0 };
    if (!e.looked && known && known.size === key.size && known.mtime === key.mtime) {
      if (!known.skipped) continue;
      if (key.size > LIMITS.phoneFile) {
        big.push(e.path + ' (' + MB(key.size) + ')');
        continue;
      }
      if (await fs.statEntry(phoneDir(convId), e.path)) {
        ours.push(e.path);
        continue;
      }
      // (the shell's own has another name by now: the phone's comes in)
    }
    // a big file of the shell's own that the user did not want on the phone ("Not now"): it stays, whatever the phone has
    // under that name now, and that is said until it has another name (734)
    const no = w.phoneState.out[e.path];
    if (no?.was || (no?.skipped && Math.max(no.size, key.size) > LIMITS.phoneFile)) {
      const here = await fs.statEntry(phoneDir(convId), e.path);
      if (here && (no.was || !differs(here, no))) {
        w.phoneState.out[e.path] = { ...NOT_SENT, was: no.was || no };
        state[e.path] = { ...key, skipped: true };
        if (key.size > LIMITS.phoneFile) big.push(e.path + ' (' + MB(key.size) + ')');
        else ours.push(e.path);
        continue;
      }
    }
    if (key.size > LIMITS.phoneFile) {
      // too big to mirror on every command: phone_import brings it in when it is needed (streamed, any size). A copy
      // of an older version is taken out, so the shell never works on a stale file
      const mine = await unsent(e.path, true);
      const sent = w.phoneState.out[e.path];
      if (mine) {
        // the app's own: as big as what it saved, or as the one a failed save put back, or a part of a new one (app closed)
        const half = !!sent.sending && key.size <= mine.size;
        if (known?.size !== key.size && sent.size !== key.size && !half && (known || sent.size >= 0)) {
          blind.add(e.path); // the user's, and too big to keep it beside: the shell's waits
          both.push(e.path + ' (too big to keep both, so the change in the shell is not saved: give it another name)');
          continue;
        }
        state[e.path] = { ...key, skipped: known ? !!known.skipped : !half };
        held.push(e.path);
        continue;
      }
      if (sent?.saved && sent.size === key.size) {
        state[e.path] = { ...key, skipped: false }; // what the shell saved there: it is in /phone
        continue;
      }
      if (sent || (known && !known.skipped)) {
        await fs.removeFile(phoneDir(convId), e.path).catch(() => {});
        delete w.phoneState.out[e.path];
      }
      state[e.path] = { ...key, skipped: true };
      big.push(e.path + ' (' + MB(key.size) + ')');
      continue;
    }
    try {
      let mine = await unsent(e.path);
      const bytes = await readPhoneFile(folder, e.path, LIMITS.phoneFile);
      const hash = await sha256Hex(bytes);
      const sent = w.phoneState.out[e.path];
      // a job that is still running may have written it since the look at the tree (a file of a cloud takes its time)
      mine ||= pending(e.path, sent ? await fs.statEntry(phoneDir(convId), e.path) : null);
      if (mine && sent.staged?.hash === hash && !differs(mine, sent.staged)) {
        // accepted in the review: the phone has it now
        w.phoneState.out[e.path] = { size: mine.size, mtime: mine.mtime, hash };
        state[e.path] = { ...key, skipped: false, hash };
        continue;
      }
      const gaveBack = !!sent?.back && hash === sent.back;
      if (mine || gaveBack) {
        // what the phone has is the app's own (as it was given back), or the file from before the change (its size must do
        // in a record from before the hashes), or what was kept already, or the beginning of the change itself (a save cut
        // short): nothing to keep. Anything else was written there meanwhile, and the next save would go over it
        const nothing = gaveBack || hash === known?.hash || (sent.hash ? hash === sent.hash : bytes.length === sent.size);
        // (a change too big for the app's memory is not read to compare it)
        if (!nothing && (mine.size > LIMITS.phoneFile || !startsWith(await fs.readFile(phoneDir(convId), e.path), bytes))) {
          const taken = (n) => tree.has(n) || !!state[n] || entries.some((x) => x.path === n); // (state: deleted on the phone, taken out below)
          const as = conflictName(e.path, taken);
          if (taken(as)) {
            blind.add(e.path); // looked at again next time
            both.push(e.path + ' (it has 99 conflict copies already, so the change in the shell is not saved)');
            continue;
          }
          await fs.writeFile(phoneDir(convId), as, bytes);
          both.push(e.path + ' (the phone\'s version is kept as ' + as + ')');
        } else if (mine) held.push(e.path);
        state[e.path] = { ...key, skipped: false, hash };
        continue;
      }
      const after = await fs.writeFile(phoneDir(convId), e.path, bytes);
      // remembered by the PHONE's size and date (that is what the next listing is compared with)
      state[e.path] = { ...after, ...key, skipped: false };
      // the phone already has these bytes: the shell has not changed this file
      w.phoneState.out[e.path] = { ...after, hash };
      wrote++;
    } catch {
      blind.add(e.path); // unreadable: try again next time
    }
  }
  const kept = [];
  for (const p of Object.keys(state)) {
    if (seen.has(p) || cut || part) continue;
    if (!(await gone(p))) {
      kept.push(p);
      continue;
    }
    delete state[p];
    if (w.phoneState.out[p]?.was) w.phoneState.out[p] = w.phoneState.out[p].was; // the name is free again: not asked a second time about the same file
    if (await unsent(p, true)) {
      held.push(p); // deleted on the phone, changed in the shell: the change is kept, and saved
      continue;
    }
    if (w.phoneState.out[p]?.skipped) continue; // the shell's own version, which the phone never had: it can be the only one (734)
    delete w.phoneState.out[p];
    await fs.removeFile(phoneDir(convId), p); // deleted on the phone
    notes.push('removed from /phone: ' + p);
  }
  saveWorkspace(w);
  if (cut) notes.push('the phone folder has more than ' + LIMITS.phoneFiles + ' entries: only the first ' + LIMITS.phoneFiles + ' were copied into /phone, and nothing was removed from /phone because of it – link a smaller folder');
  if (kept.length) notes.push('the phone did not list all of the folder, so /phone may have an older version of ' + kept.slice(0, 5).join(', ') + (kept.length > 5 ? ' and ' + (kept.length - 5) + ' more' : ''));
  if (held.length) notes.push('changed in the shell and not saved to the phone yet, so not copied from it (the save is tried again after the command): ' + held.slice(0, 5).join(', ') + (held.length > 5 ? ' and ' + (held.length - 5) + ' more' : ''));
  if (both.length) notes.push('CONFLICT: changed on the phone while the change in the shell was not saved yet: ' + both.slice(0, 3).join(', ') + (both.length > 3 ? ' and ' + (both.length - 3) + ' more' : '') + ' – merge them and delete the conflict copy');
  if (ours.length) notes.push('not copied into /phone, as the shell has a file of its own of that name there, which is not on the phone (give it another name to get the phone\'s): ' + ours.slice(0, 5).join(', ') + (ours.length > 5 ? ' and ' + (ours.length - 5) + ' more' : ''));
  if (wrote) notes.unshift(wrote + ' phone file' + (wrote === 1 ? '' : 's') + ' copied into /phone');
  // said every time, so the assistant does not go looking for them in /phone or under /storage
  if (big.length) notes.push('not in /phone (over ' + MB(LIMITS.phoneFile) + ', copied only when asked): ' + big.slice(0, 5).join(', ') + (big.length > 5 ? ' and ' + (big.length - 5) + ' more' : '') + ' – phone_import one with to_shell:true to get it at /phone/<path>');
  return { note: notes.join('; '), wrote };
}

/**
 * Is this file in /phone a copy Chronicle made of the phone's, unchanged – so that it may go? Not what the shell made (saved
 * to the phone, or "Not now": it can be the only one there is). copy: the mark since decision 734 was reviewed; a record
 * from before it counts when the phone's side is known for the same path and size.
 */
export function isPhoneCopy(w, path, e) {
  const rec = w.phoneState?.out?.[path];
  const on = w.phoneState?.in?.[path];
  if (!e || !rec || differs(e, rec) || rec.skipped || rec.saved || rec.staged || rec.back || rec.refused) return false;
  return !!rec.copy || (!!on && !on.skipped && on.size === rec.size && !(on.hash && rec.hash && on.hash !== rec.hash));
}

export const onTheWay = new Set(); // the halves being written now: <folder>/<name>
/**
 * One phone file streamed by Android into dir under a name of its own (half: fs.halfFor), so two copies at once never share
 * a half one. place(entry) then looks at the target again and puts it there; what it leaves lying goes. → place's answer
 */
export async function copyApart(folder, path, dir, half, onProgress, place) {
  const key = dir + '/' + half;
  onTheWay.add(key);
  try {
    const { bytes } = await copyIntoShell(folder, path, key, onProgress);
    const now = await fs.statEntry(dir, half);
    if (!now || now.size !== bytes) throw new Error('the copy does not have the whole file');
    return await place({ ...now, path: half });
  } finally {
    if (await fs.statEntry(dir, half)) await fs.removeFile(dir, half);
    onTheWay.delete(key);
  }
}

/**
 * A file too big to mirror, brought into the shell's /phone copy on request (decision 224): streamed by Android, any
 * size. Remembered as in sync both ways, so the next command neither copies it again nor offers to save it back. A file
 * the shell made or changed there is never written over.
 * → { ok, where, bytes, already } – already: /phone is the folder itself (bound), nothing to copy.
 */
export async function bringIntoShell(folder, convId, w, path, { bound = false, onProgress } = {}) {
  if (bound) return { ok: true, where: PHONE + '/' + path, already: true };
  if (!canCopyIntoShell()) return { ok: false, why: 'this needs the Android app' };
  try {
    await leaveFolder(folder, convId, w);
  } catch (e) {
    return { ok: false, why: 'the copy of the folder linked before could not be cleared out of /phone: ' + String((e && e.message) || e) };
  }
  const dir = phoneDir(convId);
  const listed = (await listFolder(folder, path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', false).catch(() => [])).find((e) => e.path === path);
  const own = (here) => {
    const had = w.phoneState.out[path];
    if (here && had?.saved && !differs(here, had) && listed?.size === here.size) return { ok: true, where: PHONE + '/' + path, bytes: here.size }; // the shell made it and saved it there: the same file
    return here && !isPhoneCopy(w, path, here) ? { ok: false, why: PHONE + '/' + path + ' has a file or a change of the shell\'s own that is not saved to the phone yet, and this would go over it. Move it to another name first (or run a command to have it saved, when the folder is not read-only)' } : null;
  };
  const stays = own(await fs.statEntry(dir, path));
  if (stays) return stays;
  return await copyApart(folder, path, dir, fs.halfFor(path), onProgress, async (now) => {
    const here = await fs.statEntry(dir, path); // looked at again: the copy took its time
    const mine = own(here);
    if (mine) return mine;
    if (here) await fs.removeFile(dir, path);
    if (await fs.exists(dir, path)) return { ok: false, why: PHONE + '/' + path + ' is a folder in the shell' };
    await fs.moveFile(dir, now.path, dir, path);
    stateOf(w);
    w.phoneState.in[path] = { size: listed?.size ?? now.size, mtime: listed?.mtime || 0, skipped: false };
    // (the hash tells a later edit on the phone from this version, also one of the same size)
    w.phoneState.out[path] = { size: now.size, mtime: now.mtime, copy: true, ...(now.size <= LIMITS.phoneFile ? { hash: await sha256Hex(await fs.readFile(dir, path)) } : {}) };
    saveWorkspace(w);
    return { ok: true, where: PHONE + '/' + path, bytes: now.size };
  });
}

/** What the shell wrote under /phone goes to the linked folder, following this chat's mode. */
export async function syncPhoneOut(folder, convId, w, ctx) {
  const state = stateOf(w).out;
  const tree = await fs.listTree(phoneDir(convId));
  if (isOther(w, folder)) {
    const mine = [...tree].filter(([p, e]) => !state[p] || differs(e, state[p])).map(([p]) => p);
    return { note: mine.length ? 'NOT saved: another phone folder was linked while this ran, and these were written for the one before: ' + mine.slice(0, 5).join(', ') + (mine.length > 5 ? ' and ' + (mine.length - 5) + ' more' : '') + ' (they move to /workspace before the next command)' : '', saved: 0, staged: 0 };
  }
  // written down before the first one is sent: when the app is closed in the middle of a save, the phone may have half of
  // a file, and without the mark that half would be taken for the user's and copied over the whole one
  const fresh = [...tree.keys()].filter((p) => !state[p]);
  for (const p of fresh) state[p] = NOT_SENT;
  if (fresh.length) {
    saveWorkspace(w);
    await workspaceSaved(w.id, 5000);
  }
  const blind = unseen.get(w);
  const saved = [];
  const staged = [];
  const refused = [];
  const skipped = [];
  const growing = [];
  const unsure = [];
  const failed = [];
  const hidden = [];
  let away = false; // the folder does not answer at all: the other files are not tried one by one
  const cannot = async (p, why) => {
    failed.push(p + ' (' + why.replace(/^Could(n't write| not save it): /, '') + ')');
    away = await listFolder(folder, '', false, 1).then(() => false, () => true);
  };
  // staged for a review that is still to come in this reply: nothing new
  const waits = (p, e) => !!state[p].staged && !differs(e, state[p].staged) && !!ctx?.phone?.stage?.has(p);
  const changed = [...tree].filter(([p, e]) => differs(e, state[p]) && !waits(p, e));
  // The user, or another app, may have written there while the command ran: the folder is listed once more, and a file
  // that is not as the shell last saw it is saved over only when it holds nothing of theirs
  let now = [];
  let why = '';
  if (changed.length && blind !== true) {
    try {
      now = await listFolder(folder, '', true, LIMITS.phoneFiles);
    } catch (e) {
      away = true;
      why = ' (' + String((e && e.message) || e) + ')';
    }
  }
  const there = new Map(now.map((x) => [x.path, x]));
  const free = async (p, e) => {
    const k = w.phoneState.in[p];
    const sent = state[p];
    const x = there.get(p) || (await phoneExists(folder, p));
    if (!there.has(p) && k && now.incomplete) return false; // it was there, and the folder is not listed whole
    if (x.isDir || (!there.has(p) && !x.exists)) return true; // (a folder of that name: saving says so)
    if (there.has(p) && k && x.mtime && k.size === (x.size || 0) && k.mtime === x.mtime) return true;
    if ((x.size || 0) > LIMITS.phoneFile) return e.size > LIMITS.phoneFile && x.size === sent.size; // (as big as what the shell saved there)
    const bytes = await readPhoneFile(folder, p, LIMITS.phoneFile);
    const hash = await sha256Hex(bytes);
    if (![k?.hash, sent.hash, sent.back].includes(hash) && (e.size > LIMITS.phoneFile || !startsWith(await fs.readFile(phoneDir(convId), p), bytes))) return false;
    if (there.has(p)) w.phoneState.in[p] = { size: x.size || 0, mtime: x.mtime || 0, skipped: false, hash };
    return true;
  };
  for (const [p, e] of changed) {
    if (!away && blind !== true && !blind?.has(p)) {
      if (w.phoneState.in[p]?.skipped && state[p].size < 0) {
        hidden.push(p); // too big for /phone, so the shell never had it: the command cannot have meant to replace it
        continue;
      }
      // (read-only: nothing is saved, so the phone is not asked about each of them after every command)
      if ((ctx?.phone?.mode?.() || 'ask') !== 'readonly' && !(await free(p, e).catch(() => false))) {
        unsure.push(p);
        continue;
      }
    }
    if (away || blind === true || blind?.has(p)) {
      (away ? failed : unsure).push(p + (away ? why : ''));
      why = '';
      continue;
    }
    const known = (state[p] = { ...state[p], refused: false }); // (the chat's mode may be another one by now)
    if (e.size > LIMITS.phoneFile) {
      // too big to carry through the app's memory: streamed by Android from the shell's copy straight into the folder
      if (!canExportLinux()) {
        state[p] = { ...e, skipped: true };
        skipped.push(p + ' (' + MB(e.size) + ')');
        continue;
      }
      // still being written (a recording): saved once it stops changing, not copied again after every command
      if (e.mtime && Date.now() - e.mtime < GROWING_MS) {
        growing.push(p + ' (' + MB(e.size) + ' so far)');
        continue;
      }
      const m = ctx?.phone?.mode?.() || 'ask';
      if (m === 'readonly') {
        refused.push(p);
        state[p] = { ...known, refused: !known.pending };
        continue;
      }
      if (m === 'ask') {
        const yes = 'Save it';
        const ans = ctx?.ask ? await ctx.ask(`The shell made ${p} (${MB(e.size)}) in /phone. Save it into “${folder.name}”?`, [yes, 'Not now'], ctx.signal) : null;
        if (ans !== yes) {
          state[p] = { ...e, skipped: true }; // asked once for this version of the file
          skipped.push(p + ' (you said not now)');
          continue;
        }
      }
      // written down before: when the app is closed in the middle, the half of a new one is known as the app's own
      if (!there.has(p)) {
        state[p] = { ...known, sending: true };
        saveWorkspace(w);
        await workspaceSaved(w.id, 5000);
      }
      try {
        const r = await exportLinuxFile(phoneDir(convId) + '/' + p, { folder, path: p, base: 'shell' }, (done, total) => ctx?.onStatus?.(`saving ${p} to the phone – ${Math.round((done / Math.max(1, total)) * 100)}%`));
        if (r.bytes !== e.size) {
          state[p] = { size: r.bytes, mtime: e.mtime }; // it grew meanwhile: this is what the phone has, the rest goes next time
          skipped.push(p + ' (only ' + MB(r.bytes) + ' of ' + MB(e.size) + ' written)');
          continue;
        }
        // (undo removes a new one; one that was there is not kept at this size, and undo says so)
        ctx?.phone?.log?.push({ path: p, kind: r.existed === false ? 'new' : 'replace', before: null, at: folder });
        state[p] = { ...e, saved: true };
        saved.push(p + ' (' + MB(e.size) + ')');
      } catch (err) {
        state[p] = known; // (a new one that failed was taken away again)
        await cannot(p, String((err && err.message) || err));
      }
      continue;
    }
    let r;
    let hash;
    try {
      const bytes = await fs.readFile(phoneDir(convId), p);
      hash = await sha256Hex(bytes);
      r = await saveToPhone(ctx, folder, p, bytes);
    } catch (err) {
      await cannot(p, String((err && err.message) || err)); // the other files go on
      continue;
    }
    if (!r.ok && r.why === 'read-only') {
      refused.push(p);
      state[p] = { ...known, refused: !known.pending }; // (made before the chat was read-only and not saved then: it still waits)
    } else if (!r.ok) {
      const n = (known.tried && !differs(e, known.tried) ? known.tried.n : 0) + 1;
      state[p] = n < TRIES ? { ...known, back: r.back, tried: { size: e.size, mtime: e.mtime, n } } : { ...e, hash, back: r.back };
      skipped.push(p + ' (read-back differs' + (n < TRIES ? '' : ': the folder\'s app changes what it is given, so this version is not tried again') + ')');
    } else {
      // staged is not sent: until it is accepted it is offered again (the app may be closed before the review)
      state[p] = r.staged ? { ...known, staged: { size: e.size, mtime: e.mtime, hash } } : { ...e, hash };
      (r.staged ? staged : saved).push(p);
    }
  }
  // what still waits stays waiting, also through a command in read-only mode
  if ((ctx?.phone?.mode?.() || 'ask') !== 'readonly') for (const [p, e] of changed) if (state[p] && differs(e, state[p])) state[p] = { ...state[p], refused: false, pending: true };
  // what the phone's own files in such a folder became in the shell (a listing does not go into it)
  const inside = [];
  const within = (tree.excluded || []).map((d) => d + '/');
  const known = within.length ? Object.keys(state).filter((p) => within.some((d) => p.startsWith(d))).slice(0, 100) : [];
  await Promise.all(
    known.map(async (p) => {
      const e = await fs.statEntry(phoneDir(convId), p);
      if (!e || !differs(e, state[p]) || (state[p].told && !differs(e, state[p].told))) return;
      state[p] = { ...state[p], told: { size: e.size, mtime: e.mtime } };
      inside.push(p);
    }),
  );
  w.phoneState.look = unsure.slice(0, 500);
  // (a listing that is not whole, or a folder it never looks into: not gone)
  const gone = tree.incomplete ? [] : Object.keys(state).filter((p) => !tree.has(p) && !fs.shellOnly(p));
  for (const p of gone) delete state[p]; // files removed in the shell are not deleted on the phone: too easy to lose data
  saveWorkspace(w);
  const notes = [];
  if (saved.length) notes.push('saved to the phone: ' + saved.slice(0, 6).join(', ') + (saved.length > 6 ? ' and ' + (saved.length - 6) + ' more' : ''));
  if (staged.length) notes.push('staged for review (phone): ' + staged.slice(0, 6).join(', '));
  if (refused.length) notes.push('NOT saved - the phone folder is read-only: ' + refused.slice(0, 6).join(', '));
  if (failed.length) notes.push('saving to the phone failed: ' + failed.slice(0, 5).join(', ') + (failed.length > 5 ? ' and ' + (failed.length - 5) + ' more' : '') + (away ? ' – the folder does not answer' : '') + ' (tried again after the next command)');
  const only = (tree.excluded || []).join('\n'); // said when it changes, not after every command
  if (only !== (w.phoneState.excluded || '')) {
    w.phoneState.excluded = only;
    saveWorkspace(w);
    if (only) notes.push('never saved to the phone, what is in these stays in the shell (phone_write from_shell saves one file of them): ' + tree.excluded.slice(0, 4).join(', ') + (tree.excluded.length > 4 ? ' and ' + (tree.excluded.length - 4) + ' more' : ''));
  }
  if (inside.length) notes.push('changed in the shell and NOT saved to the phone (a folder of that name stays in the shell): ' + inside.slice(0, 5).join(', ') + (inside.length > 5 ? ' and ' + (inside.length - 5) + ' more' : ''));
  if (hidden.length) notes.push('NOT saved: the phone has another file of the same name, which is not in /phone. Give yours another name: ' + hidden.slice(0, 5).join(', '));
  if (unsure.length) notes.push('not saved yet, as the phone may have a newer version that the command did not see (tried again after the next one): ' + unsure.slice(0, 5).join(', ') + (unsure.length > 5 ? ' and ' + (unsure.length - 5) + ' more' : ''));
  if (skipped.length) notes.push('not saved: ' + skipped.slice(0, 3).join(', '));
  if (growing.length) notes.push('still being written, saved to the phone once it stops changing: ' + growing.slice(0, 3).join(', '));
  return { note: notes.join('; '), saved: saved.length, staged: staged.length };
}

/** The review is over: what was turned down is not offered again, and what was accepted is on the phone (what failed waits). */
export function phoneTurnedDown(w, paths, accepted = []) {
  const out = w?.phoneState?.out;
  for (const p of [...(paths || []), ...accepted]) {
    if (!out?.[p]?.staged) continue;
    out[p] = { ...out[p].staged, ...(accepted.includes(p) ? {} : { skipped: true }) };
  }
  if (out && (paths?.length || accepted.length)) saveWorkspace(w);
}
