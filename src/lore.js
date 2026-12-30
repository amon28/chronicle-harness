// Lorebooks / world info, following SillyTavern's World Info semantics:
// - primary keys (plain or /regex/flags), optional secondary keys with logic AND ANY / AND ALL / NOT ANY / NOT ALL
// - constant entries, probability, case sensitivity, whole-word matching
// - position: before the character definition, after it, or injected into the chat at a depth with a role
// - insertion order (lower = earlier), scan depth, token budget, recursive scanning

import { mergeForm } from './mergeform.js';
import { runsAway } from './saferegex.js';
import { UNSPACED, wordAt } from './wordedge.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// decision 561: a big lorebook made thousands of regular expressions per message, each run over the whole text. They are
// kept, and a plain one-word key is looked up in the set of the text's words instead.
const compiled = new Map();
function rxOf(source, flags) {
  const id = flags + '/' + source;
  let r = compiled.get(id);
  if (!r) {
    if (compiled.size > 4000) compiled.clear();
    compiled.set(id, (r = new RegExp(source, flags)));
  }
  return r;
}
// lower case as the regular expressions' "i" sees it for a–z (ſ is their only other letter that lower case leaves)
const lower = (s) => s.toLowerCase().replace(/ſ/g, 's');
let seen = { text: null };
// (a word in Latin letters ends where Japanese, Chinese, Thai or Korean goes on: そこでAlexは, decision 718)
const NO_WORD = new RegExp(`(?:[^\\p{L}\\p{N}_]|[${UNSPACED}\\p{sc=Hangul}])+`, 'u');
/** The text in lower case, and its words (split before lowering: İ becomes two characters, one of them no letter). */
function scanned(text) {
  if (seen.text !== text) seen = { text, low: lower(text), words: null };
  return seen;
}
const wordsOf = (text) => {
  const s = scanned(text);
  return (s.words ||= new Set(text.split(NO_WORD).map(lower)));
};

/** The keys typed in one line, separated by commas; a comma inside a /regex/ belongs to it (decision 650). */
export const splitKeys = (text) =>
  [...String(text || '').matchAll(/\s*(\/(?:\\.|[^/\\\n])+\/[a-z]*(?=\s*(?:,|$))|[^,]*)(?:,|$)/g)].map((m) => m[1].trim()).filter(Boolean);

function keyMatches(key, text, { caseSensitive = false, wholeWords = true } = {}) {
  const k = String(key).trim();
  if (!k) return false;
  const rx = k.match(/^\/(.+)\/([a-z]*)$/i);
  if (rx) {
    try {
      return !runsAway(rx[1], rx[2]) && new RegExp(rx[1], rx[2]).test(text);
    } catch {
      return false;
    }
  }
  // keys in a–z only: other letters have pairs that lower case alone does not bring together (Σ/ς)
  const plain = /^[\x20-\x7e]+$/.test(k);
  if (plain && !caseSensitive && wholeWords && /^\w+$/.test(k)) return wordsOf(text).has(k.toLowerCase());
  if (plain && !scanned(text).low.includes(k.toLowerCase())) return false;
  const flags = caseSensitive ? 'u' : 'iu';
  if (!wholeWords || /\s/.test(k)) return rxOf(esc(k), flags).test(text);
  return wordAt(text, rxOf(esc(k), 'g' + flags)) >= 0;
}

function entryActive(e, text, names) {
  if (e.constant) return true;
  const opt = { caseSensitive: !!e.caseSensitive, wholeWords: e.wholeWords !== false };
  const has = (k) => keyMatches(names && /\{\{|<(?:user|bot)>/i.test(k) ? names(String(k)) : k, text, opt);
  if (!(e.keys || []).some(has)) return false;
  const sec = (e.secondaryKeys || []).filter((k) => String(k).trim());
  if (!e.selective || !sec.length) return true;
  const hits = sec.map(has);
  switch (e.logic || 'and_any') {
    case 'and_all':
      return hits.every(Boolean);
    case 'not_any':
      return !hits.some(Boolean);
    case 'not_all':
      return !hits.every(Boolean);
    default:
      return hits.some(Boolean);
  }
}

const groupsOf = (e) => String(e.group || '').split(',').map((g) => g.trim().toLowerCase()).filter(Boolean);
/**
 * Of the entries that start now, one per group (decision 571, SillyTavern's inclusion groups): one that is still on
 * from before, else one drawn by weight. A group that already has its entry takes no other.
 */
function onePerGroup(starting, picked, stuck) {
  let left = starting;
  const taken = new Set([...picked].flatMap((h) => groupsOf(h.entry)));
  const names = new Set(starting.flatMap((h) => groupsOf(h.entry)));
  for (const g of names) {
    const inIt = left.filter((h) => groupsOf(h.entry).includes(g));
    if (!inIt.length) continue;
    let win = null;
    if (!taken.has(g)) {
      win = inIt.find((h) => stuck(h.entry));
      if (!win) {
        const weight = (h) => Math.max(0, Number(h.entry.groupWeight ?? 100) || 0);
        let r = Math.random() * inIt.reduce((n, h) => n + weight(h), 0);
        win = inIt.find((h) => (r -= weight(h)) < 0) || inIt[0];
      }
    }
    left = left.filter((h) => h === win || !inIt.includes(h));
  }
  return left;
}

// How close an entry's meaning has to be to the last messages (decision 612): a lorebook's own choice. Normal is a
// little stricter than recall (0.35): a wrong entry misleads the story.
const NEAR_MIN = { strict: 0.5, normal: 0.4, loose: 0.3 };
const NEAR_MAX = 3;
/** The entries of these books that are compared by meaning: [{ id, text }]. One that is always on needs no finding. */
export const nearTexts = (books) =>
  books
    .flatMap((b) => b.entries || [])
    .filter((e) => e.enabled !== false && !e.constant && e.content?.trim())
    .slice(0, 1500)
    .map((e) => ({ id: e.id, text: `${e.name || e.keys?.[0] || ''}: ${e.content.trim()}`.slice(0, 1000) }));
/** Of the likenesses found (Map entry id → 0–1), the ones that start: at most three, each close enough for its own book. */
export function pickNear(books, sims) {
  const min = new Map(books.flatMap((b) => (b.entries || []).map((e) => [e.id, NEAR_MIN[b.nearness] || NEAR_MIN.normal])));
  return new Map([...sims].filter(([id, s]) => s >= (min.get(id) ?? 1)).sort((a, b) => b[1] - a[1]).slice(0, NEAR_MAX));
}

/**
 * books: lorebooks; scanText: recent messages (+ draft); opts.budgetTokens.
 * near: Map of the entries whose meaning fits the last messages (decision 571) → how much – they start as if a key was
 * there, and their hit says so (`near`).
 * names: fills in the {{char}} and {{user}} of a key (decision 718: such an entry never started).
 * An entry's `group` (names, comma separated): of the entries of one group that start, one is picked, by weight.
 * Returns { before, after, depth: [{depth, role, content}], hits, over, text } — `text` = before+after (legacy); `over`: the
 * entries that started and were left out because their book's budget was used up (decision 744).
 */
export function activeLore(books, scanText, { budgetTokens = 2048, turn = null, timers = {}, near = null, names = null } = {}) {
  // timed effects (SillyTavern): delay = not before message N; sticky = stays on N messages after it fires;
  // cooldown = can't fire again for N messages after it ends. `timers` is the chat's memory: { [entryId]: { sticky, cooldown } }
  const timed = turn != null;
  const next = timed ? JSON.parse(JSON.stringify(timers || {})) : {};
  // over, or started by a reply that is not there any more: retried or deleted (decision 650: a retry lacked the entry)
  for (const id of Object.keys(next)) if (((next[id].sticky || 0) <= turn && (next[id].cooldown || 0) <= turn) || next[id].at >= turn) delete next[id];
  const stuck = (e) => timed && (next[e.id]?.sticky || 0) > turn;
  const cooling = (e) => timed && (next[e.id]?.cooldown || 0) > turn;
  const delayed = (e) => timed && Number(e.delay) > 0 && turn < Number(e.delay);
  const all = [];
  for (const book of books) for (const e of book.entries || []) if (e.enabled !== false && e.content?.trim()) all.push({ book, entry: e });
  const picked = new Set();
  let text = scanText;
  const recursive = books.some((b) => b.recursive !== false);
  for (let step = 0; step < (recursive ? 4 : 1); step++) {
    // each pass scans what was known before it, so results don't depend on entry order
    const scan = text;
    let added = false;
    const starting = [];
    for (const h of all) {
      if (picked.has(h)) continue;
      if (step > 0 && h.entry.excludeRecursion) continue; // only the messages can start it, not another entry's text
      if (delayed(h.entry)) continue;
      if (!stuck(h.entry)) {
        if (cooling(h.entry)) continue;
        if (!entryActive(h.entry, scan, names)) {
          if (step > 0 || !near?.has(h.entry.id)) continue;
          h.near = near.get(h.entry.id);
        }
        const p = h.entry.probability;
        if (p != null && p < 100 && Math.random() * 100 >= p) continue;
      }
      starting.push(h);
    }
    for (const h of onePerGroup(starting, picked, stuck)) {
      if (!stuck(h.entry)) {
        if (timed && (Number(h.entry.sticky) > 0 || Number(h.entry.cooldown) > 0)) {
          const st = Number(h.entry.sticky) || 0;
          const end = turn + st;
          next[h.entry.id] = { at: turn, ...(st ? { sticky: end } : {}), ...(Number(h.entry.cooldown) > 0 ? { cooldown: end + Number(h.entry.cooldown) } : {}) };
        }
      }
      picked.add(h);
      added = true;
      if (recursive && h.entry.recurse !== false) text += '\n' + h.entry.content; // activated entries can trigger others next pass
    }
    if (!added) break;
  }
  // budget: constants first, then by insertion order
  const ordered = [...picked].sort((a, b) => (b.entry.constant ? 1 : 0) - (a.entry.constant ? 1 : 0) || (a.entry.order ?? 100) - (b.entry.order ?? 100));
  // each book within its own budget (decision 475: the smallest book's budget held the entries of all of them – a
  // 300-token character book cut a 4000-token world book to 300)
  const budget = (b) => (b.budgetTokens || budgetTokens) * 3.6;
  const kept = [];
  const over = [];
  const used = new Map();
  for (const h of ordered) {
    const u = used.get(h.book) || 0;
    if (u + h.entry.content.length > budget(h.book)) {
      over.push(h);
      continue;
    }
    used.set(h.book, u + h.entry.content.length);
    kept.push(h);
  }
  kept.sort((a, b) => (a.entry.order ?? 100) - (b.entry.order ?? 100));
  const fmt = (list) => list.map((h) => h.entry.content.trim()).join('\n');
  const before = fmt(kept.filter((h) => (h.entry.position || 'before') === 'before'));
  const after = fmt(kept.filter((h) => h.entry.position === 'after'));
  const depth = kept.filter((h) => h.entry.position === 'depth').map((h) => ({ depth: h.entry.depth ?? 4, role: h.entry.role || 'system', content: h.entry.content.trim() }));
  return { before, after, depth, hits: kept, over, text: [before, after].filter(Boolean).join('\n'), timers: next };
}

/** What was left out over the budget, as lines to show, one for each book (activeLore's `over`): the entries with their size, and the budget. */
export function overLines(over, budgetTokens = 2048) {
  const n = (x) => Math.round(x).toLocaleString('en-US');
  return [...new Set((over || []).map((h) => h.book))].map((b) => {
    const list = over.filter((h) => h.book === b).map(({ entry: e }) => `“${String(e.name || e.keys?.[0] || 'an entry').slice(0, 60)}” (~${n(e.content.length / 3.6)} tokens)`);
    return `Left out, over the budget: ${list.slice(0, 8).join(', ')}${list.length > 8 ? ` and ${list.length - 8} more` : ''}. The lorebook “${b.name || 'Lorebook'}” sends at most ${n(b.budgetTokens || budgetTokens)} tokens at once.`;
  });
}

/**
 * An entry that is in every request, whatever is said: always on, with nothing that can turn it off (chance, a group,
 * the timers). Any other one comes and goes, also an "always on" one with a chance or a cooldown.
 */
export const steadyEntry = (e) => !!e.constant && (e.probability == null || Number(e.probability) >= 100) && !groupsOf(e).length && !(Number(e.sticky) > 0) && !(Number(e.cooldown) > 0) && !(Number(e.delay) > 0);
/**
 * The entries that got in (`hits`), for a request whose start should stay the same (research/bench/lore-after-chat).
 * `x`: what is done to each text (the macros). For the places before and after the character: `was` = the block with all
 * of its entries, `now` = with the steady ones only; `late` = all the others in their order, to stand after the chat.
 * Entries at a depth are not in it: they have their own place.
 */
export function splitLore(hits, x = (t) => t) {
  const block = (list) => (list.length ? `[World info]\n${list.map((h) => h.t).join('\n')}` : '');
  const all = { before: [], after: [] };
  for (const h of hits) all[h.entry.position || 'before']?.push({ steady: steadyEntry(h.entry), t: h.entry.content.trim() });
  const place = (list) => {
    for (const h of list) h.t = x(h.t);
    return { was: block(list), now: block(list.filter((h) => h.steady)) };
  };
  return { before: () => place(all.before), after: () => place(all.after), late: () => block([...all.before, ...all.after].filter((h) => !h.steady)) };
}

export const newLorebook = (name = 'New lorebook') => ({ id: 'lb_' + Math.random().toString(36).slice(2, 10), name, entries: [], scanDepth: 4, budgetTokens: 2048, recursive: true });
/**
 * "Discard" in the lorebook editor, whose fields write into the book as you type: `book` is put back to `was`, the copy
 * from when the editor opened. Only the entries in `touched` (ids you changed, added or deleted) go back: what a chat's
 * living lorebook (decision 290) wrote into the others meanwhile stays (decision 604).
 */
export function discardEdits(book, was, touched) {
  const had = new Set(was.entries.map((e) => e.id));
  const now = new Map(book.entries.map((e) => [e.id, e]));
  const entries = [...was.entries.map((e) => (!e.id || touched.has(e.id) ? e : now.get(e.id))).filter(Boolean), ...book.entries.filter((e) => e.id && !had.has(e.id) && !touched.has(e.id))];
  for (const k of Object.keys(book)) delete book[k];
  return Object.assign(book, was, { entries });
}
/**
 * The assistant's new entries for a book that is open in its editor (decision 760). open: the entries there now; was: when it was
 * opened; touched: the ids of those you changed, added or deleted. What you typed in a field stays, field by field.
 * → { entries, was: as it was opened, with what the assistant did: what Discard goes back to }
 */
export function withTyped(open, was, next, touched) {
  const at = (list, id) => list.find((e) => e.id === id);
  const entries = next.filter((e) => !touched.has(e.id) || at(open, e.id)).map((e) => {
    const mine = touched.has(e.id) && at(open, e.id), old = mine && at(was, e.id);
    return mine ? mergeForm(old || {}, old || {}, mine, e) : e;
  });
  const base = next.flatMap((e) => {
    const old = at(was, e.id), mine = at(open, e.id);
    if (!touched.has(e.id)) return [structuredClone(e)];
    return old ? [mine ? mergeForm(old, mine, old, e) : old] : []; // (one you added is not in it)
  });
  return { entries: [...entries, ...open.filter((e) => touched.has(e.id) && !at(next, e.id))], was: [...base, ...was.filter((e) => touched.has(e.id) && !at(next, e.id))] };
}
export const newEntry = () => ({
  id: 'le_' + Math.random().toString(36).slice(2, 10),
  name: '',
  keys: [],
  secondaryKeys: [],
  selective: false,
  logic: 'and_any',
  content: '',
  enabled: true,
  constant: false,
  order: 100,
  position: 'before',
  depth: 4,
  role: 'system',
  probability: 100,
  caseSensitive: false,
  wholeWords: true,
  sticky: 0,
  cooldown: 0,
  delay: 0,
});

// ---------- importing ----------
const ST_POSITION = { 0: 'before', 1: 'after', 2: 'before', 3: 'after', 4: 'depth', 5: 'before', 6: 'after' };
const ST_ROLE = { 0: 'system', 1: 'user', 2: 'assistant' };
const ST_LOGIC = { 0: 'and_any', 1: 'not_all', 2: 'not_any', 3: 'and_all' };

/** A text field of a card or an entry as text (decision 709): some tools write a list of lines, or a number (in an entry it cost the whole book, 718). */
export const txt = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(txt).filter(Boolean).join('\n') : typeof v === 'number' ? String(v) : '');
const keyList = (v) => (Array.isArray(v) ? v.map(txt) : splitKeys(txt(v))).map((k) => k.trim()).filter(Boolean);

/** One entry from a V2/V3 card character_book (incl. SillyTavern's extensions) or an ST World Info file. */
export function importEntry(e, i, prefix) {
  const ext = e.extensions || {};
  // decision 506: SillyTavern's number (4 = at a depth) first – a V2 card's own string only says before/after, and it
  // hid the depth of every such entry (Chronicle's own export writes both too)
  const stPos = typeof ext.position === 'number' ? ext.position : e.position ?? ext.position;
  let position = 'before';
  if (typeof stPos === 'number') position = ST_POSITION[stPos] || 'before';
  else if (stPos === 'after_char') position = 'after';
  const secondary = keyList(e.secondary_keys || e.keysecondary);
  const useProb = ext.useProbability ?? e.useProbability;
  const prob = ext.probability ?? e.probability;
  return {
    ...newEntry(),
    id: `${prefix}_${i}`,
    name: txt(e.comment) || txt(e.name),
    keys: keyList(e.keys || e.key),
    secondaryKeys: secondary,
    selective: !!(e.selective ?? ext.selective) && secondary.length > 0,
    logic: ST_LOGIC[ext.selectiveLogic ?? e.selectiveLogic] || 'and_any',
    content: txt(e.content),
    enabled: e.enabled !== false && !e.disable,
    constant: !!e.constant,
    order: e.insertion_order ?? e.order ?? 100,
    position,
    depth: ext.depth ?? e.depth ?? 4,
    role: ST_ROLE[ext.role ?? e.role] || 'system',
    probability: useProb === false || prob == null ? 100 : Number(prob),
    caseSensitive: !!(e.case_sensitive ?? ext.case_sensitive ?? e.caseSensitive),
    wholeWords: (ext.match_whole_words ?? e.matchWholeWords) !== false,
    sticky: Number(ext.sticky ?? e.sticky) || 0,
    cooldown: Number(ext.cooldown ?? e.cooldown) || 0,
    delay: Number(ext.delay ?? e.delay) || 0,
    ...(String(ext.group ?? e.group ?? '').trim() ? { group: String(ext.group ?? e.group).trim(), groupWeight: Number(ext.group_weight ?? e.groupWeight ?? 100) } : {}),
    // SillyTavern's recursion switches (decision 506): its text starts no other entry / only the messages start it
    ...(ext.prevent_recursion || e.preventRecursion ? { recurse: false } : {}),
    ...(ext.exclude_recursion || e.excludeRecursion ? { excludeRecursion: true } : {}),
  };
}

/**
 * A lorebook as a SillyTavern World Info file (decision 506: FEATURES listed World Info export, and only a character's
 * own book could leave the app, inside its card). Read back by importLorebook as it is.
 */
export function worldInfoJson(book) {
  const entries = {};
  (book.entries || []).forEach((e, uid) => {
    entries[uid] = {
      uid,
      key: e.keys || [],
      keysecondary: e.secondaryKeys || [],
      comment: e.name || '',
      content: e.content || '',
      constant: !!e.constant,
      selective: !!e.selective,
      selectiveLogic: { and_any: 0, not_all: 1, not_any: 2, and_all: 3 }[e.logic || 'and_any'],
      order: e.order ?? 100,
      position: e.position === 'depth' ? 4 : e.position === 'after' ? 1 : 0,
      depth: e.depth ?? 4,
      role: { system: 0, user: 1, assistant: 2 }[e.role || 'system'],
      disable: e.enabled === false,
      probability: e.probability ?? 100,
      useProbability: (e.probability ?? 100) < 100,
      caseSensitive: !!e.caseSensitive,
      matchWholeWords: e.wholeWords !== false,
      preventRecursion: e.recurse === false,
      excludeRecursion: !!e.excludeRecursion,
      sticky: Number(e.sticky) || 0,
      cooldown: Number(e.cooldown) || 0,
      delay: Number(e.delay) || 0,
      group: e.group || '',
      groupWeight: Number(e.groupWeight ?? 100),
    };
  });
  // the book's own settings beside the entries: SillyTavern takes them from its own, this app reads them back (decision 604)
  return { name: book.name || 'Lorebook', scan_depth: book.scanDepth || 4, token_budget: book.budgetTokens || 2048, recursive_scanning: book.recursive !== false, entries, ...(book.byMeaning ? { by_meaning: true, ...(book.nearness ? { nearness: book.nearness } : {}) } : {}) };
}

/** A lorebook from a card's character_book, an ST World Info JSON ({entries:{…}}), or a V2 book JSON. */
export function importLorebook(json, fallbackName, id) {
  const book = json?.character_book || json?.data?.character_book || (json?.data?.entries ? json.data : json) || {}; // (data: a V3 lorebook file)
  const raw = (Array.isArray(book.entries) ? book.entries : Object.values(book.entries || {})).filter((e) => e && typeof e === 'object');
  if (!raw.length) throw new Error('No lorebook entries found');
  const entries = raw.map((e, i) => importEntry(e, i, id)).filter((e) => e.content.trim());
  return {
    id,
    name: txt(book.name) || txt(json.name) || fallbackName || 'Lorebook',
    entries,
    scanDepth: book.scan_depth || book.scanDepth || 4,
    budgetTokens: book.token_budget || 2048,
    recursive: book.recursive_scanning !== false,
    ...(book.by_meaning || raw.some((e) => e.vectorized || e.extensions?.vectorized) ? { byMeaning: true, ...(['strict', 'loose'].includes(book.nearness) ? { nearness: book.nearness } : {}) } : {}), // SillyTavern marks single entries
  };
}
