// Words that go up (decision 661): how a person says certain words – "dayli^ght", the "li" high – cannot be told to NeuTTS.
// The user writes such words down for a voice, and NeuLift.java raises the pitch there once the words are spoken. Here:
// what was written down, and which words of a text it means. Pure.
import { sentences } from './neuact.js';

/** Semitones: what the slider allows, and where it starts. */
export const LIFT_UP = { min: 1, max: 9, start: 4 };
const LETTERS = /[\p{L}\p{M}\p{N}'’]+/gu;
/** As NeuLift.plain() has it. */
const plain = (s) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const rawOf = (text) => (String(text).match(LETTERS) || []).filter(plain);
const JOINED = /^(l|d|j|m|t|s|n|c|qu|jusqu|lorsqu|puisqu|un|dell|all|nell|dall|sull|quell)$/;
/** "daylight's" is said with "daylight" in it, "l'amour" with "amour": that word, and which part of the whole it is. */
function inside(raw) {
  const [a, b, more] = raw.split(/['’]/).map(plain);
  if (more != null || !b || !a) return null;
  if (b === 's') return { word: a, from: 0, part: a.length / (a.length + 1) };
  return JOINED.test(a) ? { word: b, from: a.length / (a.length + b.length), part: b.length / (a.length + b.length) } : null;
}
const round = (x) => Math.round(x * 1000) / 1000;

/**
 * Where in a word the syllable is that the ^ stands after → { at, wide }, parts of the word's length: by its letters, a
 * vowel twice as long as a consonant. The sound then tells it more exactly. lang: where an e at the end is not heard.
 */
export function syllable(word, mark, lang = 'en') {
  const w = word.toLowerCase();
  // one character is one syllable
  if (/^[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(w)) {
    const n = [...w].length;
    const i = Math.max(0, [...w.slice(0, mark)].length - 1);
    return { at: round((i + 0.5) / n), wide: round(1 / n) };
  }
  const bits = [...w.matchAll(/((?:(?<=.)y(?![aeiou])|(?!y)\p{L}(?<=[aeiouàáâãäåæèéêëìíîïòóôõöøùúûüœıаеёиоуыэюя]))\p{M}*)+|(?<=[iu])gh(?![aeiou])|(.)\2|th|sh|ch|ph|ck|./gu)].map((m) => ({
    from: m.index,
    to: m.index + m[0].length,
    vowel: !!m[1],
    long: m[1] ? (m[0].length > 1 ? 2.5 : 2) : /^gh$/.test(m[0]) || /^['’]$/.test(m[0]) ? 0 : 1,
  }));
  // an e at the end that is not heard, unless it is all there is: alone, walked, sometimes – but little, wanted, houses
  const end = bits.filter((b) => b.vowel).at(-1);
  const mute = lang === 'en' ? (/[^aeiou]e$/.test(w) && !/[bcdfgkptz]le$/.test(w)) || (/[^aeioutd]ed$/.test(w) && !/^(hundr|sacr|nak|wick|kindr|hatr|rugg|crook)ed$/.test(w)) || /([^aeiousxzcgh]|th)es$/.test(w) : lang === 'fr' && /[^aeiou]es?$/.test(w);
  if (mute && bits.filter((b) => b.vowel).length > 1) Object.assign(end, { vowel: false, long: 0 });
  const vowels = bits.filter((b) => b.vowel);
  const it = vowels.filter((b) => b.from < mark).at(-1) || vowels[0];
  if (!it) return { at: -1, wide: 1 };
  const all = bits.reduce((n, b) => n + b.long, 0);
  const before = bits.slice(0, bits.indexOf(it)).reduce((n, b) => n + b.long, 0);
  // two vowels side by side can be two syllables: go^ing, goi^ng
  const where = it.to - it.from > 1 && mark > it.from && mark <= it.to ? (mark - it.from - 0.5) / (it.to - it.from) : 0.5;
  return { at: round((before + it.long * where) / all), wide: round(Math.min(1, (it.long + 1) / all)) };
}

/** The lines that were written down. Words with a comma between them are a list when each has its own ^, else one phrase. */
function linesOf(marks, lang) {
  // some keyboards type another ^, or put it on the letter; French and Portuguese have letters with one
  let s = String(marks || '').replace(/[ˆ＾]/g, '^');
  if (lang !== 'fr' && lang !== 'pt') s = s.normalize('NFD').replace(/\u0302/g, '^').normalize('NFC');
  return s.split('\n').flatMap((l) => {
    const bits = l.split(/[,;]/).filter((b) => b.trim());
    return bits.every((b) => b.includes('^')) ? bits : [l];
  }).filter((l) => plain(l));
}
/** → [{ words: ['broad', 'daylight'], lifts: [{ i, at, wide }] }] */
export function readLifts(marks, lang = 'en') {
  return linesOf(marks, lang).map((line) => {
    const words = [];
    const lifts = [];
    for (const [raw] of line.matchAll(/[\p{L}\p{M}\p{N}'’^]+/gu)) {
      const w = plain(raw);
      if (!w) continue;
      const bare = raw.replace(/\^/g, '');
      let cut = 0;
      for (const m of raw.matchAll(/\^/g)) lifts.push({ i: words.length, ...syllable(bare, m.index - cut++, lang) });
      words.push(w);
    }
    // nothing marked: the last word, where it is loudest
    if (words.length && !lifts.length) lifts.push({ i: words.length - 1, at: -1, wide: 1 });
    return { words, lifts };
  }).filter((l) => l.words.length);
}

/** Only what can be set: { marks, up, last }, without what is as it was. */
export function cleanLift(l) {
  const marks = String(l?.marks || '').slice(0, 4000);
  const up = Number(l?.up);
  return {
    ...(marks.trim() ? { marks } : {}),
    ...(l?.last === true ? { last: true } : {}),
    ...(l?.up != null && Number.isFinite(up) && up !== LIFT_UP.start ? { up: Math.max(LIFT_UP.min, Math.min(LIFT_UP.max, up)) } : {}),
  };
}

// small words nobody leans on; a language without a list goes by the length
const SMALL = new Set(
  'a an the and or but if of to in on at by for from with as is am are was were be been do does did have has had it its he him his she her hers they them their we us our you your me my i this that these those there here so then than not no yes can could will would should may might must just too very up down out off over'.split(' '),
);
/**
 * Which words of a text go up: [{ word, nth, of, near, at, wide, up }], nth: which one of the same words it is, of how many;
 * near: where in the text's letters it is, 0 to 1 – what is said can have the word more often ("$5" is "five dollars").
 * set: { marks, up, last }; last: also the last word of each sentence that means something. own: from inlineLifts().
 */
export function liftsIn(text, set, lang = 'en', own = []) {
  const { marks, up = LIFT_UP.start, last } = cleanLift(set);
  if (!marks && !last && !own.length) return [];
  const raw = rawOf(text);
  const words = raw.map(plain);
  const within = raw.map(inside);
  const hit = new Map(); // index of the word → where it goes up
  for (const l of readLifts(marks, lang)) {
    for (let i = 0; i + l.words.length <= words.length; i++) {
      if (!l.words.every((w, k) => w === words[i + k] || w === within[i + k]?.word)) continue;
      for (const { i: k, at, wide } of l.lifts) {
        const whole = l.words[k] === words[i + k] || at < 0 ? { from: 0, part: 1 } : within[i + k];
        const to = at < 0 ? at : round(whole.from + at * whole.part);
        hit.set(`${i + k}/${to}`, { i: i + k, at: to, wide: round(wide * whole.part) });
      }
    }
  }
  // a ^ in the text itself counts for that one word, whatever is written down for it
  for (const { i } of own) for (const [k, h] of hit) if (h.i === i) hit.delete(k);
  for (const { i, at, wide } of own) hit.set(`${i}/${at}`, { i, at, wide });
  if (last && lang !== 'zh') {
    let from = 0;
    for (const s of sentences(text)) {
      const said = rawOf(s);
      const own = said.map(plain);
      const means = own.map((w, k) => ((lang === 'en' ? !SMALL.has(w) && !/n['’]t$/i.test(said[k]) && !SMALL.has(plain(said[k].split(/['’]/)[0])) : w.length > (lang === 'ko' ? 0 : 3)) ? k : -1)).filter((k) => k >= 0);
      const k = own.length ? (means.at(-1) ?? own.length - 1) : -1;
      if (k >= 0 && ![...hit.values()].some((h) => h.i === from + k)) hit.set(`${from + k}/-1`, { i: from + k, at: -1, wide: 1 });
      from += own.length;
    }
  }
  const upTo = [0];
  for (const w of words) upTo.push(upTo.at(-1) + w.length);
  const same = (i, to) => words.slice(0, to).filter((w) => w === words[i]).length;
  return [...hit.values()].sort((a, b) => a.i - b.i || a.at - b.at).map(({ i, at, wide }) => ({ word: words[i], nth: same(i, i), of: same(i), near: round((upTo[i] + upTo[i + 1]) / 2 / upTo.at(-1)), at, wide, up }));
}
const CARET = /(?<=\p{L}\p{M}*)[\^ˆ＾](?![\p{N}\s]*\p{N})/gu; // not "x^2"
/** The text without the ^ a word in it has, and where they were: { text, own: [{ i: the word's index, at, wide }] } (decision 664) */
export function inlineLifts(text, lang = 'en') {
  const own = [];
  let i = 0;
  const bare = String(text).replace(/[\p{L}\p{M}\p{N}'’^ˆ＾]+/gu, (raw) => {
    const word = raw.replace(CARET, '');
    let cut = 0;
    for (const m of raw.matchAll(CARET)) own.push({ i, ...syllable(word, m.index - cut++, lang) });
    if (plain(word)) i++;
    return word;
  });
  return { text: bare, own };
}
/** How many words and phrases are written down. */
export const liftCount = (marks, lang) => linesOf(marks, lang).length;
/** The words written down, to be heard: each a sentence, without the marks. The last eight: new ones are put at the end. */
export const liftSample = (marks, lang) => linesOf(marks, lang).slice(-8).map((l) => l.replace(/\^/g, '').trim()).map((l) => (/[.!?…]$/.test(l) ? l : `${l}.`)).join(' ');
