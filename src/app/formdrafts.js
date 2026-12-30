// What you typed in the editor of a character, of a persona of yours or of a lorebook and did not save is there again when the
// app was closed meanwhile (decision 756; the skill editor has its own since 744). Closed by you, saved or not, it goes.
import { onRoom } from '../freeroom.js';
import { newEntry } from '../lore.js';
import { readWords, writeWords } from '../queuestore.js';
import { saveSettings, settingsKept } from '../store.js';
import { state, toast } from './core.js';
const KEY = 'ocm_formdrafts'; // editor:record → { field: { was, v } }; of a lorebook: { name, made, entries: the changed ones }
const load = () => {
  try {
    return JSON.parse(readWords(KEY) || '{}') || {};
  } catch {
    return {};
  }
};
function put(id, draft) {
  const all = load();
  if (!draft && !all[id]) return;
  delete all[id];
  if (draft) all[id] = draft;
  writeWords(KEY, Object.keys(all).length ? JSON.stringify(all) : null);
}
const said = (more = '') => toast(more ? `The texts you typed here before the app was closed are back${more}. Nothing is saved yet.` : 'What you typed here before the app was closed is back. It is not saved yet.', 6000);
const open = new Map(); // 'pe', 'me', 'lb' (over one of these) → { id, draft, more: something else than a text was changed }
const unsaved = new Map(); // id → its draft: you tapped Save, and the settings are not in the database yet (a full phone; the review of 756)
let timer = 0;
const now = () => {
  clearTimeout(timer);
  for (const o of open.values()) put(o.id, o.draft());
};
addEventListener('pagehide', now);
document.addEventListener('visibilitychange', () => document.hidden && now());
/** An editor was left, and what was typed thrown away (or saved before: formSaved). gone: what it was about is deleted. */
export function formClosed(kind, gone = false) {
  const o = open.get(kind);
  if (!o) return;
  open.delete(kind);
  if (gone) unsaved.delete(o.id);
  put(o.id, unsaved.get(o.id) || null);
}
/** Save was tapped. saving: that save of the settings. Until it is done, or there is room for it, what you typed stays. */
export async function formSaved(kind, saving) {
  const o = open.get(kind);
  if (!o) return;
  open.delete(kind);
  const draft = o.draft();
  unsaved.set(o.id, draft);
  await saving;
  if (settingsKept()) return stored();
  if (!draft) return;
  // (the next new one is another one)
  const id = /:new/.test(o.id) ? `${o.id.split('#')[0]}#${Date.now()}` : o.id;
  if (id !== o.id) (unsaved.delete(o.id), put(o.id, null));
  unsaved.set(id, draft);
  put(id, draft);
}
function stored() {
  for (const id of unsaved.keys()) if (![...open.values()].some((o) => o.id === id)) put(id, null);
  unsaved.clear();
}
onRoom(async () => {
  if (!unsaved.size) return;
  await saveSettings(state.settings);
  if (settingsKept()) stored();
});
/** This was deleted: what was typed about it goes too. */
export const forgetForm = (id) => (unsaved.delete(id), put(id, null));
const typedIn = new WeakSet(); // the editors that are listened to
function watch(box, id, draft, fields = null) {
  const kind = id.split(':')[0];
  open.set(kind, { id, draft, fields });
  if (typedIn.has(box)) return;
  typedIn.add(box);
  box.addEventListener('input', (e) => {
    const o = open.get(kind);
    if (o?.fields && !o.fields.includes(e.target)) o.more = true;
    clearTimeout(timer);
    timer = setTimeout(now, 700);
  });
}
/** An editor was filled (and is guarded): its text fields are kept as you type. "pe:new#…": a new one of its own kind, offered in "pe:new" too. → the ids of the fields that came back */
export function keepForm(box, id) {
  const fields = [...box.querySelectorAll('textarea[id], input[id]')].filter((f) => f.type === 'textarea' || f.type === 'text');
  const all = load(), key = [id, ...Object.keys(all).filter((k) => k.startsWith(id + '#'))].find((k) => all[k] && !unsaved.has(k));
  const had = all[key], saved = unsaved.get(id);
  const was = new Map(fields.map((f) => [f, saved?.[f.id]?.was ?? f.value]));
  let more = had?.[MORE];
  watch(box, id, () => {
    const typed = fields.filter((f) => f.value !== was.get(f)).map((f) => [f.id, { was: was.get(f), v: f.value }]);
    return typed.length ? { ...Object.fromEntries(typed), ...(more || open.get(id.split(':')[0])?.more ? { [MORE]: 1 } : {}) } : null;
  }, fields);
  if (!had) return [];
  // (a field that is another now, by the assistant or a restore, stays as it is)
  const mine = fields.filter((f) => had[f.id]), back = mine.filter((f) => had[f.id].was === f.value);
  put(key, null);
  for (const f of back) {
    f.value = had[f.id].v;
    f.dispatchEvent(new Event('input', { bubbles: true }));
  }
  put(id, open.get(id.split(':')[0]).draft());
  if (!back.length) toast('What you typed here before the app was closed is not put back: the text was changed since.', 6000);
  else said(`${more ? ', but not the look, a picture or what you chose' : ''}${back.length < mine.length ? `${more ? '; and' : ', but'} a text that was changed since stays as it is now` : ''}`);
  return back.map((f) => f.id);
}
const MORE = '+'; // (no field's id)
const sum = (text) => {
  let h = 7;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return h;
};
/** The same for a lorebook, whose fields write into it as you type. made: it is not saved yet. draw(name): shows what came back. */
export function keepBook(box, book, { made, touched, name, draw }) {
  const was = new Map(book.entries.map((e) => [e.id, JSON.stringify(e)])), first = name(), id = 'lb:' + book.id, saved = unsaved.get(id), had = saved ? null : load()[id];
  // entry → what it was, and has been while you typed: any save of the settings takes the book as it is then. In another state at the next start, somebody else wrote it
  const states = { ...(saved || had)?.states };
  const seen = (e, text = JSON.stringify(e)) => {
    const l = (states[e.id] ||= []), h = sum(text);
    if (l.at(-1) !== h) l.push(h);
    if (l.length > 200) l.splice(1, 1);
  };
  watch(box, id, () => {
    const entries = book.entries.filter((e) => touched.has(e.id) && JSON.stringify(e) !== was.get(e.id));
    for (const e of entries) {
      if (!states[e.id] && was.has(e.id)) seen(e, was.get(e.id));
      if (states[e.id]) seen(e);
    }
    const all = [...(saved?.entries || []).filter((e) => !entries.some((x) => x.id === e.id)), ...entries];
    const named = name() !== first ? name() : saved?.name;
    return all.length || named != null ? { ...(named != null ? { name: named } : {}), ...(made || saved?.made ? { made: 1 } : {}), entries: all, states } : null;
  });
  open.get('lb').again = (entries) => { // (one you typed in is in the settings as it is from now on: it is still the one you typed in)
    for (const e of book.entries) if (touched.has(e.id)) (!states[e.id] && was.has(e.id) && seen(e, was.get(e.id)), seen(e));
    for (const e of entries) was.set(e.id, JSON.stringify(e));
  };
  if (!had) return;
  let beside = false;
  for (const e of had.entries) {
    const at = book.entries.findIndex((x) => x.id === e.id), now = JSON.stringify(book.entries[at]);
    if (at < 0) book.entries.push(e);
    else if (!states[e.id] || states[e.id].includes(sum(now)) || now === JSON.stringify(e)) book.entries[at] = e;
    else {
      // changed by the assistant, the chat or a restore since: yours stands beside it
      const mine = { ...e, id: newEntry().id };
      book.entries.splice(at + 1, 0, mine);
      touched.add(mine.id);
      beside = true;
      continue;
    }
    touched.add(e.id);
  }
  draw(had.name ?? first);
  now(); // (as it is now: else the same start again put a second one beside it)
  said(beside ? '. An entry was changed since: yours is beside it' : '');
}
/** The assistant changed the lorebook that is open in its editor (decision 760). entries: what it is without what you typed. */
export const bookChanged = (entries) => open.get('lb')?.again(entries);
/** The ids of lorebooks that were begun and never saved. */
export const begunBooks = () => Object.entries(load()).filter(([k, d]) => k.startsWith('lb:') && d.made).map(([k]) => k.slice(3));
