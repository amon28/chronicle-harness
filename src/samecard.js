// Decision 746: is this the same character card? By what the card says, not by its bytes: the same card comes as two
// different files when a site writes it once as it is and once new (another picture, another order, other line ends).
// What a character was imported from is noted on it (p.imported), so that one you edited afterwards is known again,
// and so that the app can say which words are yours. A character from before has no such note: name and most of the text.
import { textHash } from './hash.js';
import { chubPath, botbooruId } from './api.js';
import { cardSource } from './reimport.js';
import { ownLine } from './readable.js';

/** A field without what a site changes when it writes a card anew: line ends, spaces, how an accent is stored. */
const norm = (t) => String(t ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
export const nameKey = (t) => norm(t).toLowerCase();
const hash = (s) => `${s.length.toString(36)}.${textHash(s)}.${textHash(s + '\u0001')}${textHash([...s.slice(0, 400)].reverse().join(''))}`;

/** What makes a card this card. Its notes, tags and creator are not in here: sites add to them. */
const CORE = [
  ['description', 'description'],
  ['personality', 'personality'],
  ['scenario', 'scenario'],
  ['first_mes', 'first message'],
  ['mes_example', 'example chats'],
  ['system_prompt', 'system prompt'],
  ['post_history_instructions', 'post-history instructions'],
];
/** What an update writes anew as well, but what does not make it another card. */
const BESIDE = { greetings: 'other greetings', note: "character's note", tags: 'tags', notes: 'creator notes' };
const prints = new WeakMap(); // card → its print (a card that is changed is a new object)
/** The fingerprint of a card's text. */
export function cardPrint(card) {
  let was = prints.get(card);
  if (!was) prints.set(card, (was = hash([norm(card.name), ...CORE.map(([k]) => norm(card[k]))].join('\u001f'))));
  return was;
}
const greetings = (c) => (c?.alternate_greetings || []).map(norm).filter(Boolean);
const partsOf = new WeakMap(); // card → its parts, as above
function parts(c) {
  let was = c && partsOf.get(c);
  if (was) return was;
  const d = c?.depth_prompt;
  was = { ...Object.fromEntries(CORE.map(([k]) => [k, hash(norm(c?.[k]))])), greetings: hash(greetings(c).join('\u001f')), note: hash(norm(d?.prompt) && [norm(d.prompt), d.depth ?? 4, d.role || 'system'].join('\u001f')), tags: hash([].concat(c?.tags || []).map(norm).join('\u001f')), notes: hash(norm(c?.creator_notes)) };
  if (c) partsOf.set(c, was);
  return was;
}
const PART_NAMES = { ...Object.fromEntries(CORE), ...BESIDE };
/** The parts that make a copy: a site adds tags and notes when it writes the card anew. */
const textParts = (c) => JSON.stringify({ ...parts(c), tags: 0, notes: 0 });

// all of an entry but its id: its order, its place or its "Always" can be your work as well
const lorePrint = (e) => hash(JSON.stringify(Object.keys(e).sort().filter((k) => k !== 'id' && e[k] != null && e[k] !== '' && e[k] !== false && !(Array.isArray(e[k]) && !e[k].length)).map((k) => [k, k === 'content' ? norm(e[k]) : e[k]])) + (e.enabled === false));
const loreText = (e) => (e.keys || []).map(norm).join(',') + '\u001f' + norm(e.content);
/** An entry that came with a card, not one written in the app (those are called le_…). */
const fromCard = (e) => !/^le_/.test(e?.id || '');
/** The entries a lorebook has from its card. */
export const cardEntries = (b) => (b?.entries || []).filter(fromCard);
export const bookPrint = (b) => hash((b?.entries || []).map(lorePrint).join('\u001f'));

/**
 * The note kept on a character: what it was imported from. raw: the card as it was in the file; card, book: as they were
 * stored (a .charx's pictures point into the app's store by then).
 */
export const importNote = (raw, card, book, { at = Date.now(), item, both } = {}) => ({
  at,
  print: cardPrint(raw),
  name: card.name,
  parts: parts(card),
  ...(book ? { lore: Object.fromEntries(cardEntries(book).map((e) => [e.id, lorePrint(e)])) } : {}),
  ...(item ? { item } : {}), // which download it was: one handed over again after the app was closed is not a second one
  ...(both ? { both: true } : {}), // you said "keep both"
});

/**
 * What you changed in a character since it was imported: [labels], or null when that is not known (imported before
 * decision 746, and no older text kept). Only its text and lorebook: those are what a new card would overwrite.
 */
export function editsOf(p, book) {
  const n = p.imported;
  if (!n?.parts) return p.history?.length ? ['its text'] : null;
  const now = parts(p.card);
  const out = p.name === n.name ? [] : ['name'];
  for (const k of Object.keys(PART_NAMES)) if (n.parts[k] != null && now[k] !== n.parts[k]) out.push(PART_NAMES[k]);
  const lore = loreEdits(n.lore, book);
  if (lore.changed) out.push(`${lore.changed} lorebook ${lore.changed === 1 ? 'entry' : 'entries'}`);
  if (lore.own) out.push(`${lore.own} lorebook ${lore.own === 1 ? 'entry' : 'entries'} of your own`);
  return out;
}
function loreEdits(was, book) {
  const entries = book?.entries || [];
  const cards = entries.filter(fromCard);
  const own = entries.length - cards.length;
  if (!was || !book) return { own, changed: 0 };
  const here = new Set(cards.map((e) => e.id));
  return { own, changed: cards.filter((e) => was[e.id] && was[e.id] !== lorePrint(e)).length + Object.keys(was).filter((id) => !here.has(id)).length };
}

/** The text fields in which this character differs from a card: [{ name, yours: true | false | null }] – null: not known. */
export function differs(p, card) {
  const [now, then, n] = [parts(p.card), parts(card), p.imported?.parts];
  const name = card.name && p.name !== card.name ? [{ name: 'name', yours: n ? p.name !== p.imported.name : null }] : [];
  return [...name, ...Object.keys(PART_NAMES).filter((k) => now[k] !== then[k]).map((k) => ({ name: PART_NAMES[k], yours: n ? n[k] != null && now[k] !== n[k] : null }))];
}

/** The entries of an updated card's lorebook, and the ones you wrote yourself behind them. */
export function mergeLore(old, fresh) {
  const same = new Set(fresh.map(loreText));
  return [...fresh, ...(old || []).filter((e) => !fromCard(e) && !same.has(loreText(e)))];
}
/**
 * Does an update of the card leave this character's lorebook alone? One made or imported by hand (lb_ and eight
 * characters, not lb_p_… as a card's), and one that another character uses, or that came with another one's card.
 */
export function keepsLore(p, personas = []) {
  const id = p.lorebookId || '';
  return /^lb_(?!p_)[0-9a-f]{8}$/.test(id) || (!!id && personas.some((q) => q.id !== p.id && (q.lorebookId === id || id === 'lb_' + q.id)));
}

const words = (c) => {
  const w = CORE.map(([k]) => norm(c?.[k])).join(' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const out = new Set();
  for (let i = 0; i + 2 < w.length && i < 30000; i++) out.add(w[i] + ' ' + w[i + 1] + ' ' + w[i + 2]);
  return out;
};
/** How much of the shorter text is in the other one, 0–1, in runs of three words: high too when you cut or added a lot. */
export function alike(a, b) {
  const [x, y] = [words(a), words(b)].sort((p, q) => p.size - q.size);
  if (x.size < 8) return cardPrint(a) === cardPrint(b) ? 1 : 0; // too little to compare
  let n = 0;
  for (const t of x) if (y.has(t)) n++;
  return n / x.size;
}

const sourceKey = (url) => (chubPath(url) ? 'chub ' + chubPath(url).toLowerCase() : botbooruId(url) ? 'botbooru ' + botbooruId(url) : '');
/** Where a card comes from: { key, sure } – sure: from the page's own link, not from what the card says of itself (a copied card can name the one it was made from). */
const cardFrom = (card, url) => (sourceKey(url) ? { key: sourceKey(url), sure: true } : { key: card?.chub_path ? sourceKey(`https://chub.ai/characters/${card.chub_path}`) : '', sure: false });

/** The characters a card could be, the surest first: → { p, same } or null. same: word for word what was imported, or what is there now. */
export function alreadyHere(personas, card, url = '') {
  const print = cardPrint(card);
  const name = nameKey(card.name);
  const from = cardFrom(card, url);
  let best = null;
  const take = (p, rank) => (!best || rank > best.rank) && (best = { p, rank });
  for (const p of personas) {
    if (!p.cardMode || !p.card) continue;
    if (p.imported?.print === print || cardPrint(p.card) === print) {
      take(p, 4);
      continue;
    }
    const src = sourceKey(cardSource(p));
    if (src && src === from.key && from.sure && p.sourceUrl) {
      take(p, 3);
      continue;
    }
    const named = [p.name, p.imported?.name, p.card.name].some((n) => nameKey(n) === name);
    if (!named || best?.rank > 2) continue;
    // the same page, or no page known: most of the text. Two pages: two cards, unless nearly every word is the same
    const need = src && src === from.key ? 0.3 : src && from.key ? 0.95 : 0.6;
    if (alike(p.card, card) >= need) take(p, 2);
  }
  return best && { p: best.p, same: best.rank === 4 };
}

const DOUBLE = 5000; // a tap so soon after the first one's card came in is still that one: the bar has hardly said it
const NEAR = 15000; // no tap known (the page began by itself, or a site whose buttons the app does not know): files so close together are one
/**
 * The character this very card became by the same tap: one tap can bring two files, the second a minute later. tap: when the
 * button was tapped that brought this file (0: not known); a tap after the first card came in is a new wish, and is asked
 * about. since: files picked together count from then. storedAt: persona id → when its import was done, by the clock of this session.
 */
export function justCame(personas, card, { url = '', at = Date.now(), since, tap = 0, storedAt } = {}) {
  const same = (p, n) => (since != null ? n.at >= since : tap ? tap <= (storedAt?.get(p.id) || n.at) + DOUBLE && n.at - tap < 3600000 : Math.abs(at - n.at) <= NEAR);
  const [print, from] = [cardPrint(card), cardFrom(card, url)];
  return personas.find((p) => {
    const n = p.imported;
    if (!n || !same(p, n)) return false;
    if (n.print === print) return true;
    const src = sourceKey(cardSource(p));
    return !!src && src === from.key && nameKey(n.name) === nameKey(card.name) && alike(p.card, card) >= 0.5;
  });
}

// what a character has beyond its card: kept apart on each copy, so a copy that has them is not just a copy
const OWN = { voice: 'voice', narrator: 'narrator', look: 'look', stageId: 'stage', routine: 'day plan', model: 'model', temperature: 'temperature', samplers: 'samplers', ctxLimit: 'context limit', tools: 'tools', toolset: 'tools', toolPicks: 'tools', toolKits: 'tools', noMemory: 'memory switch', scenarioCard: 'scenario switch', regexScripts: 'rules' };
// compared by themselves, or nothing of yours
const SEEN = new Set(['id', 'name', 'description', 'prompt', 'avatar', 'card', 'cardMode', 'rp', 'lorebookId', 'history', 'hasArt', 'order', 'usedByChat', 'createdAt', 'updatedAt', 'lastUsed', 'lastModels', 'reimportedAt', 'reimportUndo', 'sourcePicHash', 'sourceUrl', 'imported', 'builtin', 'shipped']);
/**
 * Characters that are there more than once: same name, same text (or edited since from the same card). → [[{ p, edits, pic }]]
 * edits: what this one has that the others do not. pic: their pictures differ (from which one yours is, nobody noted). A group in which every one was edited is not offered, nor one you
 * chose to keep twice.
 */
export function copies(personas, lorebookById) {
  const groups = new Map();
  const cheap = new Map();
  for (const p of personas) {
    if (!p.cardMode || !p.card || p.builtin) continue;
    const k = p.imported?.print ? nameKey(p.imported.name) : nameKey(p.name);
    cheap.set(k, [...(cheap.get(k) || []), p]);
  }
  for (const [name, list] of cheap) {
    if (list.length < 2) continue; // most names are there once: nothing is compared for them
    for (const p of list) {
      const k = `${name}\u001f${p.imported?.print || cardPrint(p.card.name === p.name ? p.card : { ...p.card, name: p.name })}`;
      groups.set(k, [...(groups.get(k) || []), p]);
    }
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.filter((p) => !p.imported?.both).length < 2) continue;
    const books = g.map((p) => (p.lorebookId ? bookPrint(lorebookById(p.lorebookId)) : ''));
    const full = g.map((p) => textParts(p.card));
    const rows = g.map((p, i) => {
      const edits = [...(editsOf(p, p.lorebookId ? lorebookById(p.lorebookId) : null) || [])];
      const others = g.filter((q) => q !== p);
      for (const [k, label] of Object.entries(OWN)) if (p[k] != null && !edits.includes(label) && others.some((q) => JSON.stringify(q[k]) !== JSON.stringify(p[k]))) edits.push(label);
      if (ownLine(p) && others.some((q) => ownLine(q) !== p.description)) edits.push('line about it');
      if (Object.keys(p).some((k) => !OWN[k] && !SEEN.has(k) && p[k] != null && others.some((q) => JSON.stringify(q[k]) !== JSON.stringify(p[k])))) edits.push('other settings');
      if (p.lorebookId && books.some((b) => b !== books[i]) && !edits.some((e) => /lorebook/.test(e)) && !p.imported?.lore) edits.push('a different lorebook');
      if (full.some((f) => f !== full[i]) && !p.imported?.parts && !edits.length) edits.push('its text');
      return { p, edits, ...(others.some((q) => (q.avatar?.image || '') !== (p.avatar?.image || '')) ? { pic: true } : {}) };
    });
    if (rows.some((r) => !r.edits.length)) out.push(rows);
  }
  return out;
}
