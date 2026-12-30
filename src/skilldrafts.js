// What you typed in the skill editor and did not save (decision 744): kept when it is closed, also with the app, and there again
// when that skill or file is opened. Stored with the other unsent words (queuestore.js: on the disk at once).
import { readWords, writeWords } from './queuestore.js';
import { textHash } from './hash.js';
const KEY = 'ocm_skilldrafts';
/** The key of a skill's own two fields, beside those of its files ('' is a new file). */
export const FIELDS = '\0fields';
/** What a text was when you began, small enough to keep: to see that it changed meanwhile. */
export const sigOf = (t) => (t == null ? '' : `${t.length}:${textHash(t)}`);
function load() {
  try {
    return JSON.parse(readWords(KEY) || '{}') || {};
  } catch {
    return {};
  }
}
const store = (all) => writeWords(KEY, Object.keys(all).length ? JSON.stringify(all) : null);
/** Keep what was typed in a file of a skill (null: it is saved, or thrown away). → false: only until the app closes */
export function keepDraft(skill, file, draft) {
  const all = load();
  if (!draft && all[skill]?.[file] === undefined) return true;
  const own = { ...all[skill] };
  delete own[file];
  if (draft) own[file] = draft;
  delete all[skill];
  if (Object.keys(own).length) all[skill] = own;
  return store(all);
}
/** → { file: draft } of a skill */
export const draftsOf = (skill) => load()[skill] || {};
/** Only these skills exist: what was typed in others goes. */
export function keepSkills(ids) {
  const all = load();
  const gone = Object.keys(all).filter((k) => !ids.has(k));
  for (const k of gone) delete all[k];
  if (gone.length) store(all);
}
