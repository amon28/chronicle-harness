// A big file of the linked phone folder for an agent in its own Linux (decision 734). Claude Code, Codex and Antigravity do
// not have the chat shell's /phone: what was copied there they could neither read nor delete. They have every chat's folder
// at /chats/<chat>, so the one copy goes into this chat's folder – the /workspace of the chat's own shell – and there is no
// copy at all when the agent's Linux sees the phone's storage itself (/sdcard, with all files access).
import * as fs from './shellfs.js';
import { fileMap, saveWorkspace, workspaceSaved } from './sandbox.js';
import { canCopyIntoShell, folderLocalPath, listFolder, phoneExists } from './phonefolder.js';
import { copyApart, isPhoneCopy, LIMITS, onTheWay } from './bridge.js';

const differs = (a, b) => a.size !== b.size || a.mtime !== b.mtime;
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const why = (e) => String((e && e.message) || e).replace(/^Could not copy it into Linux: /, '');

/** A path of the phone's storage as Linux has it with all files access: /storage/emulated/0/Movies → /sdcard/Movies. '' for an SD card. */
export const sdcardPath = (host) => {
  const m = /^\/storage\/emulated\/\d+(\/.*)?$/.exec(String(host || ''));
  return m ? '/sdcard' + (m[1] || '') : '';
};

/**
 * What the agent's own Linux sees. The binds are read from the proot its bridge runs in: this command may already run in a
 * newer one (all files access was allowed after the agent was started).
 */
export const lookCmd = (dir, path) =>
  [
    '# ocm-claude look',
    `P=$(cat '${dir}/bridge.pid' 2>/dev/null); T=$(sed -n 's/^TracerPid:[^0-9]*//p' "/proc/$P/status" 2>/dev/null)`,
    'B=""; [ "${T:-0}" != 0 ] && B=$(tr "\\0" "\\n" < "/proc/$T/cmdline" 2>/dev/null)',
    'if printf "%s\\n" "$B" | grep -q ":/chats$"; then echo "@@CHATS yes"; elif [ -n "$B" ]; then echo "@@CHATS no"; fi',
    ...(path ? [`F=${q(path)}; if printf "%s\\n" "$B" | grep -q ":/sdcard$" && [ -f "$F" ] && head -c 1 "$F" >/dev/null 2>&1; then echo "@@DIRECT $(stat -L -c %s "$F")"; fi`] : []),
    'echo "@@END"',
  ].join('\n');
/** → { chats: true | false | null (not known), direct: the file's size there, or -1 } */
export function parseLook(out) {
  const s = String(out || '');
  const c = /^@@CHATS (yes|no)$/m.exec(s)?.[1];
  return { chats: c ? c === 'yes' : null, direct: Number(/^@@DIRECT (\d+)$/m.exec(s)?.[1] ?? -1) };
}

/** What the copies in a chat's folder are of: [path there] → { size, mtime, uri, path, from: { size, mtime } }; copying: the half of one on its way. */
const copiesOf = (w) => (w.phoneCopies = fileMap(w.phoneCopies));
const coming = new Map(); // folder/path → the copy on its way: { job, uri, path, signals: of all who wait for it }

async function onPhone(folder, path) {
  const listed = (await listFolder(folder, path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', false).catch(() => [])).find((e) => e.path === path);
  if (listed) return { size: listed.size || 0, mtime: listed.mtime || 0 };
  return { size: (await phoneExists(folder, path)).size || 0, mtime: 0 };
}
// (a folder that tells no date: a changed file of the same size would pass for the same one)
const isCopyOf = (rec, folder, path, src) => !!rec?.from && !!src.mtime && rec.uri === folder.uri && rec.path === path && !differs(rec.from, src);

/** The copy of this phone file that is in the chat's folder already, unchanged on both sides: its path there, or ''. */
export async function copyInChat(folder, convId, w, path) {
  const list = Object.entries(copiesOf(w)).filter(([, rec]) => rec.uri === folder.uri && rec.path === path);
  if (!list.length) return '';
  const src = await onPhone(folder, path);
  for (const [p, rec] of list) {
    const here = isCopyOf(rec, folder, path, src) && (await fs.statEntry(fs.workDir(convId), p));
    if (here && !differs(here, rec)) return p;
  }
  return '';
}

/**
 * One phone file into the chat's folder, at `as`, streamed by Android. A copy that is there already is used again; one that
 * an older version put where only the chat's own shell sees it (/phone) is moved, not copied a second time.
 * → { ok, path, bytes, already, moved } or { ok: false, why }
 */
export function bringIntoChat(folder, convId, w, path, { as = path, onProgress, signal } = {}) {
  const key = fs.workDir(convId) + '/' + as;
  const now = coming.get(key);
  if (now) {
    if (now.uri !== folder.uri || now.path !== path) return Promise.resolve({ ok: false, why: `${now.path} is being copied to that name now. Give another name with "to"` });
    now.signals.push(signal); // asked again while it is on its way: the same copy, also when the first one was stopped
    return now.job;
  }
  const signals = [signal];
  const job = bring(folder, convId, w, path, { as, onProgress, stopped: () => signals.every((x) => x?.aborted) })
    .catch((e) => ({ ok: false, why: why(e) }))
    .finally(() => coming.delete(key));
  coming.set(key, { job, uri: folder.uri, path, signals });
  return job;
}
/** The names the half of this copy can have. (true: a record of the first version of 734, which called it <name>.chronicle-copy) */
const halvesOf = (p, rec) => (rec?.copying ? [p + fs.HALF, ...(typeof rec.copying === 'string' ? [rec.copying] : [])] : []);
/** Halves of copies the app was closed in: nobody ends them. */
async function clearHalves(work, copies) {
  const gone = new Set((await fs.listTree(work)).halves.map(([p]) => p));
  for (const [p, rec] of Object.entries(copies)) {
    if (!rec.copying || onTheWay.has(work + '/' + rec.copying) || coming.has(work + '/' + p)) continue;
    for (const h of halvesOf(p, rec)) gone.add(h); // (also in a folder the list does not go into)
    if (rec.from) copies[p] = { ...rec, copying: undefined };
    else delete copies[p];
  }
  for (const p of gone) if (!onTheWay.has(work + '/' + p)) await fs.removeFile(work, p);
}
async function bring(folder, convId, w, path, { as, onProgress, stopped }) {
  const work = fs.workDir(convId);
  const copies = copiesOf(w);
  await clearHalves(work, copies);
  const src = await onPhone(folder, path);
  const have = await copyInChat(folder, convId, w, path);
  if (have) return { ok: true, path: have, bytes: src.size, already: true };
  const was = copies[as];
  const here = await fs.statEntry(work, as);
  if (here && (!was || differs(here, was))) return { ok: false, why: `there is another file of that name already (${here.size} bytes), and this would go over it. Give another name with "to"` };
  /** Into place under its name – or, when a file of that name was made there meanwhile, under the next free one. */
  const place = async (from, half, now, how) => {
    const there = await fs.statEntry(work, as);
    if (there && here && !differs(there, here)) await fs.removeFile(work, as); // the older version of this copy
    const name = await fs.moveFile(from, half, work, as);
    delete copies[as];
    copies[name] = { size: now.size, mtime: now.mtime, uri: folder.uri, path, from: src };
    saveWorkspace(w);
    return { ok: true, path: name, bytes: now.size, ...how };
  };
  // the copy in /phone, which only the chat's own shell sees. What the shell made or changed there stays
  const phone = fs.phoneDir(convId);
  const known = !w.phoneState?.uri || w.phoneState.uri === folder.uri;
  const old = known && w.phoneState?.out?.[path] ? await fs.statEntry(phone, path) : null;
  if (stopped()) return { ok: false, why: 'it was stopped' };
  if (old && isPhoneCopy(w, path, old)) {
    const on = w.phoneState.in?.[path];
    const same = !!src.mtime && !!on && !on.skipped && !differs(on, src) && old.size === src.size;
    const r = same ? await place(phone, path, old, { moved: true }) : await fs.removeFile(phone, path); // (or it is of an older version of the file)
    // only now: when it cannot be moved, it is still known as a copy
    const st = (w.phoneState = { ...w.phoneState, in: fileMap(w.phoneState.in), out: fileMap(w.phoneState.out) });
    st.in[path] = { ...src, skipped: true }; // the chat's own shell is told that it is not in /phone
    delete st.out[path];
    saveWorkspace(w);
    if (same) return r;
  }
  const half = fs.halfFor(as);
  copies[as] = { ...was, copying: half };
  saveWorkspace(w);
  try {
    return await copyApart(folder, path, work, half, onProgress, async (now) => {
      if (src.size && now.size !== src.size) throw new Error('the copy does not have the whole file'); // (some folders do not say how big a file is)
      if (stopped()) throw new Error('it was stopped, and the copy is gone again');
      return place(work, half, now, {});
    });
  } catch (e) {
    if (was) copies[as] = was;
    else delete copies[as];
    saveWorkspace(w);
    throw e;
  }
}

/**
 * phone_import for an agent (agent: { name, cwd(), look(path) }): the big files where this agent can read and delete them.
 * files: [{ path, size, to }]. → the text of the answer. Throws, with nothing copied, when no place can be reached.
 */
export async function importForAgent(agent, folder, files, ctx) {
  const conv = ctx.convId || 'main';
  const cwd = await agent.cwd();
  const host = await folderLocalPath(folder);
  const base = sdcardPath(host);
  const saw = parseLook(await agent.look(base ? `${base}/${files[0].path}` : '').catch(() => ''));
  const mode = ctx.phone?.mode?.() || 'ask';
  if (base && saw.direct >= 0 && saw.direct === files[0].size)
    return `Nothing was copied: your Linux sees the phone's storage, so work with ${files.length > 1 ? 'these files' : 'this file'} where ${files.length > 1 ? 'they are' : 'it is'}:\n${files.map((e) => `${base}/${e.path} (${e.size} bytes)`).join('\n')}\nThis is the user's own file, not a copy: never delete it, there is nothing to clean up (only a copy in this chat's folder is yours to delete), and what you change there is changed for the user.${mode === 'auto' ? '' : mode === 'readonly' ? ' The folder is read-only in this chat: only read it.' : ' Changes in this folder go through the user’s review: only read it, and save results with phone_write.'}`;
  if (!cwd || saw.chats === false) throw new Error(`No copy was made of ${files[0].path} (${files[0].size} bytes): ${agent.name}'s Linux cannot reach this chat's folder now, so you could neither use the copy nor delete it. It is still in the phone folder. Restarting ${agent.name} (Settings › Account & models) can help; files up to ${LIMITS.phoneFile / 1048576} MB come into the workspace without it.`);
  if (!canCopyIntoShell()) throw new Error(`${files[0].path} is too big for the workspace, and copying it into the chat's folder needs the Android app.`);
  const lines = [];
  for (const e of files) {
    const name = e.path.split('/').pop();
    ctx.onStatus?.(`copying ${name} into the chat's folder…`);
    const r = await bringIntoChat(folder, conv, ctx.workspace, e.path, { as: e.to, signal: ctx.signal, onProgress: (d, t) => ctx.onStatus?.(`copying ${name} into the chat's folder – ${Math.round((d / Math.max(1, t)) * 100)}%`) });
    if (!r.ok) throw new Error(`Could not copy ${e.path} to ${cwd}/${e.to}: ${r.why}.${lines.length ? ` Copied before it:\n${lines.join('\n')}` : ''}`);
    lines.push(`${cwd}/${r.path} (${r.bytes} bytes${r.already ? ', the copy from before' : r.moved ? ', moved here from where only the chat’s own shell saw it' : ''})`);
  }
  return `In your Linux now, as ${lines.length > 1 ? 'copies' : 'a copy'} in this chat's folder (too big for read_file and run_python):\n${lines.join('\n')}\nThe original stays in the phone folder. When you no longer need the copy, delete it with rm – only this one in the chat's folder, never a file in the phone's own storage (/sdcard): it takes that much room on the phone until then, or until the chat is deleted.`;
}

/** Is the file a copy was made of still in the phone folder? 'there' | 'gone' | 'other' (of another size) | 'unknown' (no answer in 5 s, or no size) */
async function original(uri, path, size) {
  if (!uri) return 'unknown';
  let timer;
  try {
    const x = await Promise.race([phoneExists({ uri }, path), new Promise((_, no) => (timer = setTimeout(() => no(new Error('no answer')), 5000)))]);
    return !x.exists ? 'gone' : !x.size ? 'unknown' : x.size === size ? 'there' : 'other';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
  }
}
export const ORIGINAL_SAYS = {
  gone: 'the phone folder no longer has the original: this is the only copy',
  other: 'the file in the phone folder is another version by now',
  unknown: 'the phone folder does not say whether it still has the original: this may be the only copy',
};
/**
 * What phone_import left in a workspace's Linux folders, for Settings › Storage: the big copies nobody changed, and the
 * halves of copies that never ended. → [{ side: 'work' | 'phone', path, bytes, half?, original?: 'gone' | 'other' | 'unknown' }]
 */
export async function bigCopies(id, w) {
  const out = [];
  const asked = []; // all at once: a folder that does not answer is waited for once
  const look = async (side, dir, recs, isCopy, from) => {
    const halves = new Map((await fs.listTree(dir)).halves);
    for (const [path, rec] of Object.entries(recs || {})) {
      // (also in a folder the list does not go into)
      for (const h of halvesOf(path, rec)) {
        const e = !halves.has(h) && (await fs.statEntry(dir, h));
        if (e) halves.set(h, e);
      }
      if (!(rec?.size > LIMITS.phoneFile)) continue;
      const e = await fs.statEntry(dir, path);
      if (!e || !isCopy(path, e, rec)) continue;
      const c = { side, path, bytes: e.size };
      out.push(c);
      asked.push(original(...from(path), rec.size).then((o) => o !== 'there' && (c.original = o)));
    }
    for (const [path, e] of halves) if (!onTheWay.has(dir + '/' + path)) out.push({ side, path, bytes: e.size, half: true });
  };
  await look('work', fs.workFolder(id), w.phoneCopies, (p, e, rec) => !!rec.from && !differs(e, rec), (p) => [w.phoneCopies[p].uri, w.phoneCopies[p].path]);
  await look('phone', fs.phoneFolder(id), w.phoneState?.out, (p, e) => isPhoneCopy(w, p, e), (p) => [w.phoneState.uri, p]);
  await Promise.all(asked);
  return out;
}
/** One of them (as bigCopies gave it) deleted. knowing: what the user was told of its original, when that is not there. */
export async function dropCopy(id, w, { side, path }, { knowing } = {}) {
  const c = (await bigCopies(id, w)).find((x) => x.side === side && x.path === path);
  if (!c) throw new Error('it was changed, or is gone already');
  if (c.original && c.original !== knowing) throw new Error(ORIGINAL_SAYS[c.original]);
  await fs.removeFile(side === 'work' ? fs.workFolder(id) : fs.phoneFolder(id), path);
  if (c.half) return;
  if (side === 'work') delete copiesOf(w)[path];
  else {
    const st = (w.phoneState = { ...w.phoneState, in: fileMap(w.phoneState.in), out: fileMap(w.phoneState.out) });
    if (st.in[path]) st.in[path] = { ...st.in[path], skipped: true };
    delete st.out[path];
  }
  saveWorkspace(w);
  await workspaceSaved(w.id, 5000);
}
