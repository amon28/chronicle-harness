// The living lorebook (decision 290, owner: "is a dynamic lorebook for rp possible? when a character gets introduced
// or an information gets updated the lorebook will get updated too"). After roleplay replies a helper model reads the
// newest messages and adds entries for what the story introduced, or updates an entry whose facts changed. The entries
// go into a lorebook of the chat's own (the character's shared one is never touched), they apply at once, and the
// reply that caused them shows what changed, with Undo.
import { newEntry, newLorebook } from './lore.js';

export const LIVING_LORE_SYSTEM = `You keep a roleplay's lorebook (world info) up to date as the story goes on.
A lorebook entry is a short fact sheet about ONE specific thing – a named person, a place, a group, an item, an ability, or a rule of the world. It is added to the prompt when its keywords come up.
You get the story's own entries (which you may change), the names of the entries it already has elsewhere (never repeat those), what the story memory keeps, and the newest messages.
Do:
- "add" an entry for someone or something the newest messages introduced that will clearly matter again (a new character who got a name and a part in the story, a place they will return to, an important item, a rule).
- "update" one of the story's own entries when a lasting fact about it changed (moved, changed job or relationship, a secret came out). Rewrite the whole content as what is true NOW: replace what no longer holds, never add a history of what happened.
Never:
- invent anything the messages do not establish;
- add the main characters themselves (their cards describe them), someone or something only mentioned in passing, or passing details (clothes, food, moods, gestures);
- record events, scenes or what was said: the story memory keeps those;
- change an entry that only came up again without new facts.
Entry format: "name" (short title), "keys" (2–6 words people would write when it comes up, with nicknames), "content" (1–3 plain sentences, present tense, third person, concrete facts).
At most 2 changes. If nothing needs to change – most of the time – return an empty list.
Reply with ONLY JSON: {"changes": [{"op": "add" | "update", "name": "...", "keys": ["..."], "content": "..."}]}`;
const MAX_CHANGES = 2; // at a time, and a content's length (decision 567: they were 4 and 1200)
const MAX_CONTENT = 700;
/** At most n characters, ending with a whole sentence where there is one. */
const short = (s, n) => {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const end = Math.max(...['. ', '! ', '? ', '。'].map((x) => cut.lastIndexOf(x)));
  return end > n / 2 ? cut.slice(0, end + 1) : cut;
};

/**
 * A name or a fact without its case and punctuation, to compare it. \p{M}: the vowel signs of Hindi, Thai… – without them
 * मीना and मोना were one person, and what was new about one was written over the other (decision 718). One of signs alone (🐉) is itself.
 */
export const norm = (s) => {
  const t = String(s || '').normalize('NFC').toLowerCase().replace(/[\ufe00-\ufe0f]/g, '');
  return t.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim() || t.trim();
};

export function buildLivingRequest({ recent, own = [], elsewhere = [], story = '', charName, userName }) {
  const mine = own.length ? own.map((e) => `- ${e.name} [keys: ${(e.keys || []).join(', ')}]: ${String(e.content || '').replace(/\s+/g, ' ').slice(0, 700)}`).join('\n') : '(none yet)';
  const other = elsewhere.length ? elsewhere.map((n) => `- ${n}`).join('\n') : '(none)';
  return `Roleplay between ${charName} and ${userName}.\n\nTHE STORY'S OWN ENTRIES (you may update these):\n${mine}\n\nENTRIES IT HAS ELSEWHERE (never add these again):\n${other}\n\n${story ? `THE STORY MEMORY KEEPS (events – not for the lorebook):\n${story.slice(0, 3000)}\n\n` : ''}NEWEST MESSAGES:\n${recent}`;
}

/** Model text → at most MAX_CHANGES clean changes. An "update" of an entry the story does not own becomes nothing. */
export function parseLivingChanges(text, { own = [], elsewhere = [], main = [] } = {}) {
  let json;
  try {
    const m = String(text || '').match(/\{[\s\S]*\}/);
    json = JSON.parse(m ? m[0] : text);
  } catch {
    return [];
  }
  const list = Array.isArray(json) ? json : json?.changes;
  if (!Array.isArray(list)) return [];
  const ownBy = new Map(own.map((e) => [norm(e.name), e]));
  const taken = new Set([...elsewhere, ...main].map(norm));
  const out = [];
  for (const raw of list) {
    const content = short(String(raw?.content || '').trim(), MAX_CONTENT);
    const keys = [...new Set((Array.isArray(raw?.keys) ? raw.keys : String(raw?.keys || '').split(',')).map((k) => String(k).trim()).filter(Boolean))].slice(0, 6);
    const name = String(raw?.name || keys[0] || '').trim().slice(0, 60);
    if (!content || !name) continue;
    const mine = ownBy.get(norm(name));
    if (mine) {
      // an "add" of something the story already has is an update of it; one with nothing new is left out
      if (norm(mine.content) === norm(content) && (!keys.length || keys.every((k) => (mine.keys || []).some((x) => norm(x) === norm(k))))) continue;
      out.push({ op: 'update', name: mine.name, keys: keys.length ? keys : mine.keys || [], content });
    } else if (raw?.op !== 'update' || !taken.has(norm(name))) {
      if (taken.has(norm(name)) || !keys.length) continue;
      out.push({ op: 'add', name, keys, content });
      taken.add(norm(name));
      ownBy.set(norm(name), { name, keys, content });
    }
    if (out.length >= MAX_CHANGES) break;
  }
  return out;
}

/** What the entries say, by name: to see which ones changed while a model read them. */
export const asListed = (entries) => new Map(entries.map((e) => [norm(e.name), JSON.stringify([e.keys || [], e.content])]));
/** The changes whose entry is as it was read: not one you changed, added or deleted since (decision 718). */
export const untouched = (changes, read, now) => changes.filter((c) => read.get(norm(c.name)) === now.get(norm(c.name)));

/** The chat's own lorebook: found by its chat id, or made (and put on the chat). → { book, made } */
export function chatBook(lorebooks, conv, title) {
  let book = lorebooks.find((b) => b.chatId === conv.id);
  if (book) return { book, made: false };
  book = { ...newLorebook(`${title || 'Story'} – living lore`), chatId: conv.id, living: true };
  lorebooks.push(book);
  conv.lorebookIds = [...new Set([...(conv.lorebookIds || []), book.id])];
  return { book, made: true };
}

/** Apply the changes to the book. → what changed, to show and to undo: [{ op, id, name, before? }] */
export function applyLivingChanges(book, changes, now = Date.now()) {
  const done = [];
  for (const c of changes) {
    if (c.op === 'update') {
      const e = book.entries.find((x) => norm(x.name) === norm(c.name));
      if (!e) continue;
      done.push({ op: 'update', id: e.id, name: e.name, before: { content: e.content, keys: [...(e.keys || [])] }, after: { content: c.content, keys: [...c.keys] } });
      e.content = c.content;
      e.keys = c.keys;
      e.updatedAt = now;
    } else {
      const e = { ...newEntry(), name: c.name, keys: c.keys, content: c.content, auto: true, addedAt: now };
      book.entries.push(e);
      // decision 558: the whole entry, to bring it back when the reply that added it is shown again
      done.push({ op: 'add', id: e.id, name: e.name, entry: JSON.parse(JSON.stringify(e)) });
    }
  }
  return done;
}

/** Undo: an added entry goes, an updated one gets its words back (newest first). */
export function undoLivingChanges(book, done) {
  for (const c of [...done].reverse()) {
    const i = book.entries.findIndex((x) => x.id === c.id);
    if (i < 0) continue;
    if (c.op === 'add') book.entries.splice(i, 1);
    else Object.assign(book.entries[i], { content: c.before.content, keys: c.before.keys });
  }
}

/** "📖 Lorebook: added Daniel, Patricia · updated Emily" */
export function livingSummary(done) {
  const add = done.filter((c) => c.op === 'add').map((c) => c.name);
  const upd = done.filter((c) => c.op === 'update').map((c) => c.name);
  return [add.length ? `added ${add.join(', ')}` : '', upd.length ? `updated ${upd.join(', ')}` : ''].filter(Boolean).join(' · ');
}

/** What an entry says, without when it was written. */
const facts = (e) => JSON.stringify(Object.keys(e).filter((k) => !['updatedAt', 'addedAt'].includes(k) && e[k] !== undefined).sort().map((k) => [k, e[k]]));

/**
 * Decision 558: the lorebook follows the reply you see. A reply retried, cut off by an edit or deleted takes its
 * changes out (marked `off`, kept with that version of the reply); swiped back, they come back. An entry changed since
 * (by hand or by a later reply) is left as it is, and one you deleted stays deleted (decision 560). → whether the book changed.
 */
export function hideLivingChanges(book, done) {
  let changed = false;
  for (const c of [...done].reverse()) {
    if (c.off) continue;
    c.off = true;
    const i = book.entries.findIndex((x) => x.id === c.id);
    if (i < 0) {
      if (c.op === 'add') c.gone = true; // deleted by hand: not brought back when this reply is shown again
      continue;
    }
    const e = book.entries[i];
    if (c.op === 'add') {
      if (c.entry && facts(e) !== facts(c.entry)) continue; // yours now, or a later reply's
      book.entries.splice(i, 1);
      changed = true;
    } else if (c.before && (!c.after || (e.content === c.after.content && JSON.stringify(e.keys || []) === JSON.stringify(c.after.keys)))) {
      Object.assign(e, { content: c.before.content, keys: [...c.before.keys] });
      changed = true;
    }
  }
  return changed;
}
export function showLivingChanges(book, done) {
  let changed = false;
  for (const c of done) {
    if (!c.off) continue;
    delete c.off;
    const e = book.entries.find((x) => x.id === c.id);
    if (c.gone) delete c.gone;
    else if (c.op === 'add') {
      if (!e && c.entry) {
        book.entries.push(JSON.parse(JSON.stringify(c.entry)));
        changed = true;
      }
    } else if (e && c.after && c.before && e.content === c.before.content) {
      Object.assign(e, { content: c.after.content, keys: [...c.after.keys] });
      changed = true;
    }
  }
  return changed;
}
