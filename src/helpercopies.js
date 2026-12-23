// Several helpers that write, at the same time (decision 618): each works in a copy of the chat's files, and what it
// changed is put into the chat's files afterwards, three-way – against the files as they were when it began. Where the
// chat's file changed too, in the same place, nothing is written over: the chat's version stays, the helper's is put aside,
// and the assistant is told both. Pure functions; app/helpercopy.js opens and closes the copies.
import { merge3 } from './merge3.js';
import { sameFile } from './tries.js';
import { SHOT_DIR } from './shotttl.js';

export const WRITERS_AT_ONCE = 3;
/** Who is asking, for the gate that checks each call (it starts as every helper's does). */
export const COPY_VIA = 'a helper agent in its own copy';
export const COPY_REFUSAL =
  'Not run: you are one of several helpers working at the same time, each only in its own copy of the files. Pushing, publishing, the phone folder, the user\'s PC, settings, memories and other apps are not for a helper. Leave this step out and say in your answer what is left to do.';
export const COPY_NOTE =
  'You work in your own copy of the files: other helpers work at the same time in theirs, and neither sees the other\'s changes. When you are done, your changes are put into the chat\'s files by the app – so change only what your task is about (no reformatting, no renaming, no edits elsewhere): the same lines changed twice become a conflict. Installed packages (node_modules, virtual environments) and the .git folder are not in the copy; do not install them again only to run a check – say what should be checked. A command still running when you answer is stopped. Files over 32 MB of the chat are not in the copy; one you make is put into the chat\'s /workspace. Screenshots stay behind: say what they showed.';

const MAX_TEXT = 1024 * 1024; // comparing bigger files line by line takes too long on a phone
const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** Its text, or null: not a text, too big, or in another encoding, whose letters the joining would damage (decision 621). */
const textIn = (f) => {
  if (f.data.byteLength > MAX_TEXT || f.data.subarray(0, 8192).includes(0)) return null;
  try {
    return dec.decode(f.data);
  } catch {
    return null;
  }
};

/** The places of a merged text where both sides changed the same lines, with two lines around each. */
export function conflictParts(text, { max = 1500 } = {}) {
  const lines = String(text).split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^<{7} /.test(lines[i])) continue;
    let z = i;
    while (z < lines.length - 1 && !/^>{7} /.test(lines[z])) z++;
    out.push(lines.slice(Math.max(0, i - 2), z + 3).join('\n'));
    i = z;
  }
  const all = out.join('\n…\n');
  return all.length > max ? `${all.slice(0, max)}\n… [cut: read both files]` : all;
}

/**
 * What a helper changed in its copy, against the chat's files now. base: the files when it began; ours: the chat's now;
 * theirs: the copy's. → { put: [[path, file]], del: [path], conflicts: [{ path, why, theirs, parts? }] }
 * why: 'both' (the same lines), 'they-deleted' (it deleted what was changed here), 'we-deleted' (the other way round),
 * 'whole' (not a text, or too big, to be put together).
 */
export function mergeCopy(base, ours, theirs, { them = 'the helper' } = {}) {
  const put = [];
  const del = [];
  const conflicts = [];
  for (const path of new Set([...Object.keys(base), ...Object.keys(theirs)])) {
    // long results and screenshots it kept for itself
    if (path.startsWith('.out/') || path.startsWith(SHOT_DIR)) continue;
    const [b, o, t] = [base[path] || null, ours[path] || null, theirs[path] || null];
    if (sameFile(b, t) || sameFile(o, t)) continue; // nothing new, or the same change
    if (sameFile(b, o)) {
      if (t) put.push([path, t]);
      else del.push(path);
    } else if (!t) conflicts.push({ path, why: 'they-deleted', theirs: null });
    else if (!o) conflicts.push({ path, why: 'we-deleted', theirs: t });
    else {
      const [bt, ot, tt] = [b ? textIn(b) : '', textIn(o), textIn(t)];
      if (bt == null || ot == null || tt == null) {
        conflicts.push({ path, why: 'whole', theirs: t });
        continue;
      }
      const m = merge3(bt, ot, tt, { us: 'the chat', them });
      if (m.conflicts) conflicts.push({ path, why: 'both', theirs: t, parts: conflictParts(m.text) });
      // made runnable by it: kept; else as the chat has it
      else put.push([path, { ...(!!t.exec !== !!b?.exec ? t : o), data: new TextEncoder().encode(m.text) }]);
    }
  }
  return { put, del, conflicts };
}

const WHY = {
  both: 'both changed the same lines',
  'they-deleted': 'the helper deleted it, and it was changed in the chat meanwhile',
  'we-deleted': 'the helper changed it, and it was deleted in the chat meanwhile',
  whole: 'both changed it, and it cannot be put together line by line',
};
const some = (list, n = 30) => list.slice(0, n).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');

/** What happened to the copy's changes, for the assistant that started the helper. '' when it changed nothing and all is said. */
export function copyReport(c) {
  if (!c) return '';
  const out = [];
  if (c.failed) out.push(c.aside?.length ? `The helper did not finish, so nothing of it was put into the chat's files. What it had changed is in ${c.dir}/: ${some(c.aside)}.` : 'The helper did not finish, and had changed no files.');
  else if (!c.files.length && !c.conflicts.length) out.push('It worked in its own copy of the files and changed none.');
  if (c.files.length) out.push(`It worked in its own copy; put into the chat's files: ${some(c.files)}.`);
  if (c.big?.length) out.push(`Big files it made, now in the shell's /workspace (too big for the chat's files): ${some(c.big)}.`);
  if (c.lost?.length) out.push(`⚠ Big files it made could NOT be kept: ${some(c.lost)} – make them again if they are needed.`);
  if (c.stopped) out.push(`It left ${c.stopped === 1 ? 'a command' : `${c.stopped} commands`} running, stopped with its copy.`);
  if (c.conflicts.length) {
    out.push(`⚠ CONFLICT – not written over, the chat's version stays:`);
    for (const x of c.conflicts) out.push(`- ${x.path}: ${WHY[x.why]}.${x.at ? ` The helper's version: ${x.at}` : ''}${x.parts ? `\n${x.parts}` : ''}`);
    out.push('Settle each one yourself now: read both versions and edit the file in the chat so that it does what both changes were for, or ask the user when they contradict each other.');
  }
  return out.join('\n');
}
