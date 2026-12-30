// Who says what in a roleplay reply (decision 613): the quoted words go to the voice of whoever says them, the rest to a
// narrator. Found from the text alone – the names around a quote – never by asking a model. A quote nobody can be found
// for is the character's own. Pure.
import { mentionMatcher } from './storypeople.js';
import { speechText } from './speech.js';

const OPEN = '\uE000'; // an *action* starts and ends here: kept through the clean-up, which takes the asterisks away
const CLOSE = '\uE001';
const ACTS = /[\uE000\uE001]/g;
/** The gender a look's picture words name ('f', 'm' or ''): it decides whom "she says" can be. */
export function lookGender(words) {
  const t = String(words || '').toLowerCase();
  const f = /\b(?:\d?girls?|woman|female|lady)\b/.test(t);
  const m = /\b(?:\d?boys?|man|male)\b/.test(t);
  return f === m ? '' : f ? 'f' : 'm';
}

// a quote that is only a word in the narration – the so-called "captain" laughed – is nobody's speech
const isWord = (said, before, after) => said.split(/\s+/).length <= 3 && !/[.!?…,—–-]$/.test(said) && /[\p{Ll}]\s$/u.test(before) && /^(?:\s\p{Ll}|[.,;)])/u.test(after);

/** The quotes of a paragraph: [{ at, end, from, to }] – at…end with the marks, from…to the words. One left open runs to the end. */
function quotesOf(p) {
  const out = [];
  let open = -1;
  let close = '';
  const turned = /[«»]/.exec(p)?.[0] === '»'; // »…«, as in German books (decision 722)
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (open < 0) {
      const ends = { '"': '"', '“': '”', '„': '“”', [turned ? '»' : '«']: turned ? '«»' : '»', '「': '」', '『': '』' }[c];
      if (!ends) continue;
      open = i;
      close = ends;
    } else if (close.includes(c)) {
      out.push({ at: open, end: i + 1, from: open + 1, to: i });
      open = -1;
    }
  }
  if (open >= 0) out.push({ at: open, end: p.length, from: open + 1, to: p.length });
  return out.filter((q) => p.slice(q.from, q.to).trim() && !isWord(p.slice(q.from, q.to).trim(), p.slice(0, q.at), p.slice(q.end)));
}
const HAS_QUOTE = /["“„«「『][^"”»」』\n]{2,}["”“»」』]|»[^«»\n]{2,}«/;
/** Does this text put what is said in quotes? Then its plain words are narration; else they are what the character says. */
export const usesQuotes = (text) => HAS_QUOTE.test(String(text || ''));

// a name after one of these is someone the sentence is about, not who acts in it
const NOT_ACTING = /(?:^|\s)(?:at|to|toward|towards|with|of|from|for|by|on|onto|behind|beside|near|past|and|or|than|like|about|into|over|under|against|before|after|around|between|next|sees|watches|hugs|kisses|eyes|tells|told|asks|asked|gives|gave)\s+$/i;
const SHE = /^(she|her|he|his|him|they|their)\b/i;

/**
 * A reply in pieces, in order: [{ text, who }] – who: a key of `people` (or `self`), null for the narrator.
 * people: [{ key, names, g? }] in the order that wins a shared name; self: the key of the character whose reply it is.
 * quotes: do this chat's replies put speech in quotes (usesQuotes, of the ones before too)? Without quotes the plain
 * words are the character's and the *actions* the narrator's.
 */
export function speakersOf(md, { people = [], self = 'self', quotes = null } = {}) {
  // the *actions* are marked first: the clean-up below takes the asterisks away
  const marked = String(md || '')
    .replace(/\*\*([^*\n]+)\*\*/g, '\uE002$1\uE002')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, `$1${OPEN}$2${CLOSE}`)
    .replace(/\uE002/g, '**');
  const text = speechText(marked);
  const inQuotes = quotes ?? usesQuotes(text);
  const find = mentionMatcher(people).find;
  const gender = new Map(people.map((p) => [p.key, p.g || '']));
  const recent = []; // who acted, the newest first: whom "she says" means
  const acted = (key) => (recent.includes(key) && recent.splice(recent.indexOf(key), 1), recent.unshift(key));
  const pronoun = (word) => {
    const g = /^(she|her)$/i.test(word) ? 'f' : /^(he|his|him)$/i.test(word) ? 'm' : '';
    if (!g) return recent.includes(self) || !recent.length ? self : recent[0];
    const sure = recent.find((k) => gender.get(k) === g);
    if (sure) return sure;
    const may = recent.filter((k) => !gender.get(k));
    return may.includes(self) || !may.length ? self : may[0];
  };
  // who acts in a stretch of narration: the last sentence about someone counts. first: only one that begins with them
  const actor = (t, first = false) => {
    let who = null;
    for (const m of t.matchAll(/[^.!?…\n]+(?:[.!?…]+|$)/g)) {
      const s = m[0].replace(/^[\s,;:)\]—–-]+/, '');
      if (!s) continue;
      const names = find(s);
      const lead = names.find((n) => (first ? !n.start : !NOT_ACTING.test(s.slice(0, n.start)))) || null;
      const pro = SHE.exec(s)?.[1];
      if (pro && !(lead && lead.start === 0)) who = pronoun(pro);
      else if (/^I\b/.test(s)) who = self;
      else if (lead) acted((who = lead.key));
    }
    return who;
  };

  const out = [];
  const put = (t, who, act) => {
    if (t) out.push({ text: t, who, act });
  };
  // the narration in a stretch, its *actions* apart (they can be left out)
  let inAct = false;
  const tell = (t, plain = null) => {
    for (const x of t.split(/([\uE000\uE001])/)) {
      if (x === OPEN || x === CLOSE) inAct = x === OPEN;
      else put(x, inAct ? null : plain, inAct);
    }
  };
  let before = null; // the last paragraph ended with "Mira turned around:" – the next one is hers
  for (const para of text.split(/(\n+)/)) {
    if (!para.trim()) {
      put(para, null, false);
      continue;
    }
    const qs = quotesOf(para);
    const told = (a, b) => para.slice(a, b).replace(ACTS, '');
    // "Mira: …" as in a script
    const label = /^[\uE000\uE001\s]*([^:\n"“„«「『]{2,40}):(?=\s|$|["“„«「『])/.exec(para);
    const named = label && find(label[1]).find((n) => n.start === 0 && n.end === label[1].trimEnd().length);
    if (named) acted(named.key);
    if (!qs.length) {
      const own = named ? named.key : self;
      if (named && !inQuotes) {
        tell(para.slice(0, label[0].length));
        tell(para.slice(label[0].length), own);
      } else tell(para, inQuotes ? null : own);
      const who = actor(told(0, para.length));
      before = /[:,]\s*$/.test(told(0, para.length)) ? who || named?.key || null : null;
      continue;
    }
    let last = named?.key || null; // who spoke in this paragraph before
    let at = 0;
    qs.forEach((q, i) => {
      const lead = told(at, q.at);
      const tail = told(q.end, qs[i + 1]?.at ?? para.length);
      const ahead = actor(lead);
      tell(para.slice(at, q.at));
      let who = null;
      const clause = /^[\s,]*([^.!?…\n]*)/.exec(tail)[1];
      if (clause) {
        const n = find(clause)[0];
        const pre = n && clause.slice(0, n.start).trim();
        // "…" Mira says · "…" says Mira · "…" dijo Mira (one or two small words before the name, in any language)
        if (n && (!pre || (/^\p{Ll}[\p{L}\p{M}'’-]*(?:\s\p{Ll}[\p{L}\p{M}'’-]*)?$/u.test(pre) && !SHE.test(pre) && !NOT_ACTING.test(clause.slice(0, n.start))))) who = n.key;
        // "…" she says: whoever acted in this paragraph, else whom "she" can mean
        else if (SHE.test(clause)) who = ahead || last || pronoun(SHE.exec(clause)[1]);
        else if (/^I\b/.test(clause)) who = self;
      }
      who = who || ahead || last || (i === 0 ? before : null) || (lead.trim() ? null : actor(tail, true)) || self;
      acted(who);
      const said = para.slice(q.at, q.end);
      if (said.search(ACTS) >= 0) inAct = said.lastIndexOf(OPEN) > said.lastIndexOf(CLOSE); // an *action* that ends inside the quote
      put(said.replace(ACTS, ''), who, false);
      last = who;
      at = q.end;
    });
    tell(para.slice(at));
    const rest = told(at, para.length);
    const who = actor(rest);
    before = /[:,]\s*$/.test(rest) ? who || last : null;
  }
  return out;
}

const heard = (t) => /[\p{L}\p{N}]/u.test(t);
const chars = (t) => t.replace(/\s+/g, '').length;
/**
 * The pieces to read, each in its voice: [{ text, voice, engine }]. voiceOf(who) → { voice, engine }, who null: the
 * narrator. Pieces next to each other in one voice are one piece, so a voice paid by the character is asked for no
 * more characters than when one voice reads it all. dialogueOnly / skipActions: as in speechText. skip: how many
 * characters (blanks not counted) of it were read already. → { parts, chars } – chars: how many there are in all.
 */
export function voicedParts(pieces, voiceOf, { dialogueOnly = false, skipActions = false, skip = 0 } = {}) {
  const parts = [];
  let n = 0;
  let gap = ''; // what stood between two pieces and is not read itself
  for (const p of pieces) {
    if (!p.text.trim()) {
      gap += p.text;
      continue;
    }
    if ((skipActions && p.act) || (dialogueOnly && p.who == null)) {
      gap += ' ';
      continue;
    }
    let t = p.text;
    const size = chars(t);
    if (n + size <= skip) {
      n += size;
      continue;
    }
    if (n < skip) {
      // the first characters of it were read
      let left = skip - n;
      let i = 0;
      for (; i < t.length && left; i++) if (!/\s/.test(t[i])) left--;
      t = t.slice(i);
    }
    n += size;
    const v = voiceOf(p.who);
    const prev = parts.at(-1);
    if (prev && prev.voice === v.voice && prev.engine === v.engine) prev.text += gap + t;
    else if (!heard(t) && prev) prev.text += gap + t; // a lone "…" is nobody's own piece
    else parts.push({ text: t, ...v });
    gap = '';
  }
  return { parts: parts.map((p) => ({ ...p, text: p.text.replace(/["“”„«»「」『』]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim() })).filter((p) => heard(p.text)), chars: n };
}
