// The ```cards block and the decks it can be kept in (decision 616): reading a block, when a card comes again, and the
// CSV for Anki and Quizlet. Pure; app/flashcards-ui.js shows it. (cards.js is about character cards, not these.)

const MAX_CARDS = 200;
export const NEW_A_DAY = 20; // a deck of 200 new cards is not "due today" all at once
const LONGEST = 365;

const clean = (s, max = 2000) => String(s ?? '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * A block's text → { ok: true, title, cards: [{ q, a, opts? }] } or { ok: false, error } (it finishes "These cards could
 * not be read: …"). The form the model is told: "Q: …" and "A: …" lines (each may run on); a quiz question has its
 * choices as "- [ ] wrong" and "- [x] right". JSON ([{ front, back }]) is read too.
 */
export function parseCards(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, error: 'the block is empty' };
  if (raw.length > 200000) return { ok: false, error: 'the block is too long' };
  let title = '';
  let cards = [];
  if (/^[[{]/.test(raw)) {
    let d;
    try {
      d = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'the JSON has a mistake in it' };
    }
    title = clean(d?.title ?? d?.name, 80);
    for (const c of Array.isArray(d) ? d : Array.isArray(d.cards) ? d.cards : []) cards.push({ q: clean(c?.q ?? c?.front ?? c?.question), a: clean(c?.a ?? c?.back ?? c?.answer) });
  } else {
    let cur = null;
    let at = '';
    for (const line of raw.split('\n')) {
      const q = /^\s*(?:\d+[.)]\s*)?(?:\*\*)?(?:Q|Question|Front)(?:\s*\d+)?\s*:(?:\*\*)?\s*(.*)$/i.exec(line);
      const a = /^\s*(?:\*\*)?(?:A|Answer|Back|Why)\s*:(?:\*\*)?\s*(.*)$/i.exec(line);
      const o = cur && /^\s*[-*]\s*\[( |x)\]\s*(.+)$/i.exec(line);
      const t = !cur && /^\s*(?:Title|Deck)\s*:\s*(.+)$/i.exec(line);
      if (q) cards.push((cur = { q: q[1], a: '' })), (at = 'q');
      else if (a && cur) (cur.a = a[1]), (at = 'a');
      else if (o) (cur.opts ||= []).push({ t: clean(o[2], 300), right: o[1] !== ' ' });
      else if (t) title = clean(t[1], 80);
      else if (cur && !/^\s*-{3,}\s*$/.test(line)) cur[at] += '\n' + line;
    }
    cards = cards.map((c) => ({ ...c, q: clean(c.q), a: clean(c.a) }));
  }
  // choices of which none (or every one) is right are no quiz: the card is shown without them
  cards = cards.map((c) => (c.opts && c.opts.some((o) => o.right) && c.opts.some((o) => !o.right) ? c : { q: c.q, a: c.a || (c.opts || []).map((o) => o.t).join('\n') })).filter((c) => c.q && (c.a || c.opts));
  if (!cards.length) return { ok: false, error: 'it has no "Q: …" with an "A: …" under it' };
  return { ok: true, title, cards: cards.slice(0, MAX_CARDS) };
}

// ---------- decks ----------

const same = (q) => String(q).toLowerCase().replace(/\s+/g, ' ').trim();
export const newDeck = (name, now = Date.now()) => ({ id: uid(), name: clean(name, 80) || 'Cards', cards: [], at: now, updatedAt: now });
/** Puts the cards into the deck; one with the same question is there already and stays as it is. → how many were new */
export function addCards(deck, cards, now = Date.now()) {
  const have = new Set(deck.cards.map((c) => same(c.q)));
  let n = 0;
  for (const c of cards) {
    if (have.has(same(c.q))) continue;
    have.add(same(c.q));
    deck.cards.push({ id: uid(), q: c.q, a: c.a, ...(c.opts ? { opts: c.opts } : {}) });
    n++;
  }
  if (n) deck.updatedAt = now;
  return n;
}
/** The deck that holds all of these cards, if one does. */
export const deckWith = (decks, cards) =>
  (decks || []).find((d) => {
    const have = new Set(d.cards.map((c) => same(c.q)));
    return cards.every((c) => have.has(same(c.q)));
  });

// ---------- when a card comes again ----------
// Days, not hours: a card is due on a calendar day of the phone, so daylight saving and the hour you practise do not
// matter. A card has: due ('2026-12-24'), ivl (days until then), ease (how fast that grows). No due = never practised.

const pad = (n) => String(n).padStart(2, '0');
export function dayOf(now = Date.now(), plus = 0) {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + plus);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** The days until a card comes again after each answer. 0 = again in this practice. */
export function nextDays(card) {
  const ivl = card.ivl || 0;
  const ease = card.ease || 2.5;
  const cap = (n) => Math.min(LONGEST, n);
  if (ivl < 1) return { again: 0, hard: 1, good: 1, easy: 4 };
  const hard = Math.max(1, Math.round(ivl * 1.2));
  const good = Math.max(hard + 1, Math.round(ivl * ease));
  return { again: 0, hard: cap(hard), good: cap(good), easy: cap(Math.max(good + 1, Math.round(ivl * ease * 1.3))) };
}
export const daysText = (n) => (n < 1 ? 'soon' : n === 1 ? '1 day' : n < 30 ? `${n} days` : n < 360 ? `${Math.round(n / 30)} mo` : '1 year');
const EASE = { again: -0.2, hard: -0.15, good: 0, easy: 0.15 };
/** Your answer: again | hard | good | easy. Changes the card (and the deck's count of cards begun today). */
export function gradeCard(deck, card, how, now = Date.now()) {
  const days = nextDays(card)[how];
  if (days === undefined) return card;
  const day = dayOf(now);
  if (!card.due) deck.begun = deck.begun?.day === day ? { day, n: deck.begun.n + 1 } : { day, n: 1 };
  card.ease = Math.max(1.3, Math.round(((card.ease || 2.5) + EASE[how]) * 100) / 100);
  card.ivl = days;
  card.due = dayOf(now, days);
  deck.updatedAt = now;
  return card;
}
/** The deck's cards for today: those that come again, then new ones – at most NEW_A_DAY a day. */
export function dueCards(deck, now = Date.now()) {
  const day = dayOf(now);
  const left = NEW_A_DAY - (deck.begun?.day === day ? deck.begun.n : 0);
  return [...deck.cards.filter((c) => c.due && c.due <= day).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)), ...deck.cards.filter((c) => !c.due).slice(0, Math.max(0, left))];
}
export const dueCount = (decks, now = Date.now()) => (decks || []).reduce((n, d) => n + dueCards(d, now).length, 0);

/**
 * The daily reminder for Android's wake plan (wakeplan.js): the next time of day `at` ('18:30') when a card is due.
 * null when it is off, or nothing is due then. The count is what is due at that moment, as far as known now.
 * done: { day, at } the last one shown – not a second time on that date after a journey to the west (decision 733).
 */
export function cardReminder(decks, at, now = Date.now(), done = null) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at || '');
  if (!m || !decks?.length) return null;
  for (let k = 0; k < 370; k++) {
    const d = new Date(now);
    d.setDate(d.getDate() + k);
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (d.getTime() <= now) continue;
    if (done?.at === at && (done.day === dayOf(d.getTime()) || done.day === dayOf(d.getTime(), 1))) continue; // (or the date before: over the date line)
    const n = dueCount(decks, d.getTime());
    if (n) return { at: d.getTime(), convId: '', kind: 'cards', title: '🎓 Flashcards', body: `${n} card${n === 1 ? '' : 's'} due today – tap to practise.` };
  }
  return null;
}

/** The last one shown: also one Android showed by itself, the page closed or frozen then. planned: { at, day, time }, what it was given. */
export const cardsDone = (planned, at, now, done) => (planned?.time === at && planned.at < now - 10 * 60000 ? { day: planned.day, at } : done);
/** Is it time for it: just now, or up to ten minutes ago; moved: the time zone changed since the last look, which can jump over it – then any time today. */
export function cardsNow(decks, at, now = Date.now(), done = null, moved = false) {
  const r = cardReminder(decks, at, moved ? Math.min(new Date(now).setHours(0, 0, 0, 0) - 1, now - 10 * 60000) : now - 10 * 60000, done);
  return r && r.at <= now ? r : null;
}

// ---------- out and back ----------

const cell = (s) => `"${String(s).replace(/"/g, '""')}"`;
/** front,back – as Anki and Quizlet read it. A quiz card: its choices under the question, the right ones as the back. */
export function decksCsv(deck) {
  const rows = deck.cards.map((c) => {
    if (!c.opts) return [c.q, c.a];
    const right = c.opts.filter((o) => o.right).map((o) => o.t).join('\n');
    return [`${c.q}\n${c.opts.map((o) => `- ${o.t}`).join('\n')}`, c.a ? `${right}\n${c.a}` : right];
  });
  return `front,back\r\n${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
/** A backup merged into this phone: a deck on both sides keeps the copy practised last, with the cards only the other has. */
export function mergeDecks(mine = [], theirs = []) {
  const out = new Map(mine.map((d) => [d.id, d]));
  for (const d of theirs) {
    const cur = out.get(d.id);
    if (!cur) {
      out.set(d.id, d);
      continue;
    }
    const [win, other] = (d.updatedAt || 0) > (cur.updatedAt || 0) ? [d, cur] : [cur, d];
    const ids = new Set(win.cards.map((c) => c.id));
    out.set(d.id, { ...win, cards: [...win.cards, ...other.cards.filter((c) => !ids.has(c.id))] });
  }
  return [...out.values()];
}
/** In exported text a ```cards block is a list of questions and answers. */
export function expandCardBlocks(text) {
  return String(text ?? '').replace(/(^|\n)```cards[ \t]*\n([\s\S]*?)\n```[ \t]*(?=\n|$)/g, (all, lead, body) => {
    const r = parseCards(body);
    if (!r.ok) return all;
    return `${lead}${r.title ? `**${r.title}**\n\n` : ''}${r.cards.map((c, i) => `${i + 1}. **${c.q.replace(/\n/g, ' ')}**${(c.opts || []).map((o) => `\n   - [${o.right ? 'x' : ' '}] ${o.t}`).join('')}${c.a ? `\n   ${c.a.replace(/\n/g, '\n   ')}` : ''}`).join('\n')}`;
  });
}
