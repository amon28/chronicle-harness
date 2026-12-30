// What each one in a roleplay wears now, for its pictures (decision 753). It is worked out from the messages every time,
// never counted along: the newest braces (or clothes told without them) for a person, backwards through the versions on screen, so a swipe, a retry, an edit
// or a deleted reply cannot upset it, and an old picture drawn again gets what was worn then. What you set by hand is kept
// with the chat (conv.wear). Pure.
import { outfitWords, peopleFinder, readPicture, wearOf, OUTFIT_NAME, OUTFIT_WORDS } from './outfits.js';
import { everyoneOf, macroNames, picTags, wearKey } from './rppics.js';

const MAX_SET = 60;
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f{}｛｝]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/**
 * What was set by hand: [{ who, cast?, outfit | words | story, since, at }], oldest first. who: the id of the character or of
 * your persona; cast: one of the card's cast, by name; since: the time of the last reply when it was set.
 */
export function cleanWear(v) {
  const out = [];
  for (const e of Array.isArray(v) ? v : []) {
    const who = typeof e?.who === 'string' ? e.who.slice(0, 80) : '';
    const what = e?.story === true ? { story: true } : text(e?.outfit, OUTFIT_NAME) ? { outfit: text(e.outfit, OUTFIT_NAME) } : text(e?.words, OUTFIT_WORDS) ? { words: text(e.words, OUTFIT_WORDS) } : null;
    if (!who || !what) continue;
    const cast = text(e.cast, OUTFIT_NAME);
    out.push({ who, ...(cast ? { cast } : {}), ...what, since: Number(e.since) || 0, at: Number(e.at) || 0 });
  }
  return out.slice(-MAX_SET);
}
const keyOf = (e) => wearKey({ id: e.who, cast: e.cast });

/** When each message was: its time, always later than the one before it (a chat from a file may have none, a clock may be set back). */
function times(messages) {
  let t = 0;
  return messages.map((m) => (t = Number(m?.at) > t ? Number(m.at) : t + 0.001));
}
const isReply = (m) => m?.role === 'assistant';
/** The time of the last reply. */
export function lastReplyAt(messages = []) {
  const t = times(messages);
  for (let i = messages.length - 1; i >= 0; i--) if (isReply(messages[i])) return t[i];
  return 0;
}

/** You set what somebody wears: choice { outfit } | { words } | { story: true }. → the new conv.wear (undefined: nothing set) */
export function setWear(conv, person, choice, now = Date.now()) {
  const since = lastReplyAt(conv.messages);
  const key = wearKey(person);
  const list = cleanWear(conv.wear).filter((e) => keyOf(e) !== key || e.since < since);
  // "as the story says": what was set before stays true for the pictures from then
  if (!choice.story || list.some((e) => keyOf(e) === key)) list.push({ who: String(person.id), ...(person.cast ? { cast: person.cast } : {}), ...choice, since, at: now });
  const out = cleanWear(list);
  return out.length ? out : undefined;
}
/** A copy of a chat that ends earlier: what was set later did not happen in it. */
export function wearUpTo(conv) {
  const end = lastReplyAt(conv.messages);
  const out = cleanWear(conv.wear).filter((e) => e.since <= end);
  return out.length ? out : undefined;
}

/**
 * What each one wears → Map(wearKey → { by: 'story' | 'hand' | 'default', words, say, name?, sure? }) for those with outfits.
 * people: as for picRequest. at: { msg, key } – for the picture with this key in this reply (nothing: now, after the last
 * reply). only: just these keys – the walk ends as soon as each is found. sure: set by hand after this reply was written, so it also beats what the reply itself says.
 */
export function wornNow(conv, people, at = null, only = null) {
  const everyone = everyoneOf(people);
  const out = new Map();
  const left = new Map();
  for (const p of everyone) if (p?.look?.outfits?.length && (!only || only.has(wearKey(p)))) left.set(wearKey(p), p.look.outfits);
  if (!left.size) return out;
  const messages = conv?.messages || [];
  const found = at?.msg ? messages.indexOf(at.msg) : messages.length;
  const end = found < 0 ? messages.length : found;
  const when = times(messages);
  const outfits = new Map(left);
  const story = new Map(); // key → { text, i }
  const find = peopleFinder(everyone.map((p) => ({ name: p?.name, aliases: p?.aliases })));
  const names = macroNames(everyone);
  for (let i = Math.min(end, messages.length - 1); i >= 0 && left.size; i--) {
    const m = messages[i];
    if (!isReply(m)) continue;
    const has = (c) => typeof c === 'string' && picTags(c).some((t) => t.key === at.key);
    // (a picture that waited its turn while you swiped: its own version of the reply)
    const content = i === end && at?.key && Array.isArray(m.alts) && !has(m.content) ? (m.alts.find((a) => has(a?.content)) || m).content : m.content;
    if (typeof content !== 'string' || !/\(\s*imagine\s*:/i.test(content)) continue;
    let tags = picTags(content);
    if (i === end && at?.key) {
      const k = tags.findIndex((t) => t.key === at.key);
      if (k >= 0) tags = tags.slice(0, k + 1);
    }
    // {{char}}: whoever wrote that reply
    const by = everyone.find((p) => p && !p.me && !p.cast && p.id === m.personaId)?.name;
    for (const t of tags.reverse()) {
      if (t.scene) continue;
      const got = new Map();
      const { braces, said } = readPicture(t, find, { ...names, ...(by ? { char: by } : {}), outfits: (n) => everyone[n]?.look?.outfits });
      for (const b of braces) {
        if (!b.text) continue;
        for (const k of new Set(b.who.map((n) => wearKey(everyone[n])))) if (left.has(k)) got.set(k, [...(got.get(k) || []), b.text]);
      }
      // clothes said without braces stay on as well, where the words are clear
      for (const [n, words] of said) if (words && left.has(wearKey(everyone[n])) && !got.has(wearKey(everyone[n]))) got.set(wearKey(everyone[n]), [words]);
      for (const [k, texts] of got) {
        story.set(k, { texts, i });
        left.delete(k);
      }
    }
  }
  // set by hand: for this reply's pictures and later ones – of whichever version it was set under
  const shown = messages[end];
  const until = shown ? Math.max(when[end], ...(Array.isArray(shown.alts) ? shown.alts : []).map((a) => Number(a?.at) || 0)) : Infinity;
  const set = new Map();
  for (const e of cleanWear(conv?.wear)) if (e.since <= until && e.since >= (set.get(keyOf(e))?.since ?? 0)) set.set(keyOf(e), e);
  for (const [k, list] of outfits) {
    const s = story.get(k);
    const h = set.get(k);
    const hand = h && !h.story && (!s || h.since >= when[s.i]) ? (h.outfit ? list.find((o) => o.name.toLowerCase() === h.outfit.toLowerCase()) : { words: h.words }) : null;
    if (hand) out.set(k, { by: 'hand', words: hand.name ? outfitWords(hand) : hand.words, say: hand.name || hand.words, ...(hand.name ? { name: hand.name } : {}), ...(shown && h.since >= when[end] ? { sure: true } : {}) });
    else if (s) {
      const all = s.texts.map((t) => wearOf(list, t));
      out.set(k, { by: 'story', words: all.map((x) => x.words).join(', '), say: all.map((x) => x.say).join(', '), ...(all[0].name ? { name: all[0].name } : {}), ...(all[0].extra ? { extra: all[0].extra } : {}) });
    } else out.set(k, { by: 'default', words: outfitWords(list[0]), say: list[0].name, name: list[0].name });
  }
  return out;
}

const TALK = 6; // messages: whoever was not named in them is not in the scene
const MOST = 8;
const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
/** Who of those with outfits is in the scene: the chat's characters, you, and the cast named in the last messages. At most MOST, in their order. → [person] */
export function inScene(conv, people) {
  const everyone = everyoneOf(people);
  const mine = new Map();
  everyone.forEach((p, i) => p?.look?.outfits?.length && !mine.has(wearKey(p)) && mine.set(wearKey(p), i));
  if (!mine.size) return [];
  const find = peopleFinder(everyone.map((p) => ({ name: p?.name, aliases: p?.aliases })));
  const named = new Set(); // the one named last first
  for (const m of (conv?.messages || []).filter((x) => !x?.hidden && typeof x?.content === 'string' && x.content).slice(-TALK).reverse()) {
    if (isReply(m) && m.personaId) named.add(wearKey({ id: m.personaId })); // who wrote it is there, named or not
    for (const h of find(m.content.slice(-8000)).reverse()) for (const i of h.who) named.add(wearKey(everyone[i]));
  }
  const keys = [...mine.keys()];
  const is = (k) => everyone[mine.get(k)];
  const rank = (k) => (is(k).me || is(k) === everyone[0] ? -1 : named.has(k) ? [...named].indexOf(k) : 1e6);
  return keys
    .filter((k) => !is(k).cast || named.has(k))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MOST)
    .sort((a, b) => keys.indexOf(a) - keys.indexOf(b))
    .map(is);
}
/** …and what the chat's model is told of them, '' when nobody has outfits: "Mari: now "school uniform"; also "swimsuit" (at the beach)." */
export function wearLines(conv, people) {
  const who = inScene(conv, people);
  if (!who.length) return '';
  const now = wornNow(conv, people, null, new Set(who.map(wearKey)));
  const lines = (when) =>
    who
      .map((p) => {
        const w = now.get(wearKey(p));
        const rest = p.look.outfits.filter((o) => o.name !== w.name).map((o) => `"${o.name}"${when && o.when ? ` (${o.when})` : ''}`);
        const is = w.name ? `"${w.name}"${w.extra ? `, ${cut(w.extra, 100)}` : ''}` : cut(w.words, 120);
        return `${p.name}: now ${is}${rest.length ? `; ${w.name ? 'also' : 'has'} ${rest.join(', ')}` : ''}.`;
      })
      .join(' ');
  const all = lines(true);
  return all.length > 1500 ? lines(false) : all;
}
/** For "Picture this": what the writer of a message, you, and whoever it names wear in it – the clothes themselves, not an outfit's name. '' without outfits. */
export function clothesAt(conv, people, msg) {
  const everyone = everyoneOf(people);
  const now = wornNow(conv, people, { msg });
  if (!now.size) return '';
  const named = new Set(peopleFinder(everyone.map((p) => ({ name: p?.name, aliases: p?.aliases })))(String(msg?.content || '').slice(-8000)).flatMap((h) => h.who.map((i) => wearKey(everyone[i]))));
  const out = new Map();
  for (const p of everyone) {
    const k = wearKey(p);
    if (!now.has(k) || out.has(k) || !(named.has(k) || (!p.cast && !p.me && p.id === msg?.personaId) || (p.me && msg?.role === 'user'))) continue;
    out.set(k, `${p.name}: ${now.get(k).words}`);
  }
  return [...out.values()].slice(0, MOST).join('; ');
}
