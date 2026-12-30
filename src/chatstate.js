// What each chat remembers between visits: the message you were typing and where you were reading.
// Small; stored by queuestore.js. Your words are never dropped for others; of the places alone, the most recent stay.
import { readWords, writeWords } from './queuestore.js';
const KEY = 'ocm_chatstate';
const MAX = 60;
const LONGEST = 500000; // letters of one draft (a cut at 20,000 lost the end of a long one)
/** The record of no chat: words typed in a new chat, put aside while a chat with a draft of its own is open. */
export const CARRIED = 'new';
function load() {
  try {
    return JSON.parse(readWords(KEY) || '{}') || {};
  } catch {
    return {};
  }
}
const store = (all) => writeWords(KEY, JSON.stringify(all));
/**
 * at: the message you were reading, off: how many pixels of it were above the view.
 * Remember (or forget, when both are empty) a chat's draft and reading position. line: the draft was put there at a
 * start and you have not seen it yet – the names of files to attach again. → false: only until the app closes.
 */
export function rememberChat(id, { draft = '', at = null, off = 0, line = null } = {}, now = Date.now()) {
  if (!id) return true;
  const all = load();
  const words = String(draft).trim() ? String(draft).slice(0, LONGEST) : '';
  const rec = words || at != null || line ? { ...(words ? { draft: words } : {}), ...(at != null ? { at, ...(off > 0 ? { off } : {}) } : {}), ...(line ? { line } : {}), t: now } : null;
  if (!rec && !all[id]) return true;
  delete all[id];
  if (rec) all[id] = rec;
  const places = Object.keys(all).filter((k) => k !== id && !all[k].draft && !all[k].line).sort((a, b) => all[a].t - all[b].t);
  for (const k of places.slice(0, Math.max(0, Object.keys(all).length - MAX))) delete all[k];
  return store(all);
}
/** → { draft, at, off } for a chat ('' and null when nothing is remembered), and { line, t } for a draft you have not seen yet. */
export function recallChat(id) {
  const s = load()[id];
  return { draft: s?.draft || '', at: s?.at ?? null, ...(s?.off > 0 ? { off: s.off } : {}), ...(s?.line ? { line: s.line, t: s.t } : {}) };
}
/** The chats whose draft you have not seen since it was put there at a start: [id, files to attach again]. */
export const unseenDrafts = () => Object.entries(load()).flatMap(([id, s]) => (s.line ? [[id, s.line]] : []));
/** Only these chats exist: what belongs to others goes (a restored backup replaced them). */
export function keepOnly(ids) {
  const all = load();
  const gone = Object.keys(all).filter((k) => k !== CARRIED && !ids.has(k));
  for (const k of gone) delete all[k];
  if (gone.length) store(all);
}
/** A chat was deleted: its draft goes too. No id: every chat was; what you typed in a new one stays (keep: the new ones, 750). */
export function forgetChat(id, keep = []) {
  const all = load();
  for (const k of id ? [id] : Object.keys(all).filter((x) => x !== CARRIED && !keep.includes(x))) delete all[k];
  store(all);
}
/** Words typed in a new chat are put aside, after any that wait already. → stored? */
export function carryWords(text) {
  const had = recallChat(CARRIED).draft;
  if (!String(text || '').trim() || had === text) return true;
  return rememberChat(CARRIED, { draft: had ? `${had}\n\n${text}` : text });
}
/** The words put aside, for the box of a new chat; they are its draft from now on. */
export function carriedWords() {
  const { draft } = recallChat(CARRIED);
  if (draft) rememberChat(CARRIED, {});
  return draft;
}
