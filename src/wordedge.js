// Where a word begins and ends, in every script (decision 718): lorebook keys and names are found as whole words. “No letter
// beside it” is only right where words have spaces between them: Japanese, Chinese and Thai write none, Korean joins the
// word and its particle, and the vowels of Hindi, Tamil… are signs, not letters.
// (looked at beside each place found, not in the pattern itself: such patterns took milliseconds each to make)
/** Scripts without spaces between words, as the inside of a character class. */
export const UNSPACED = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}ー';
const unspaced = new RegExp(`[${UNSPACED}]`, 'u');
const katakana = /[\p{sc=Katakana}ー]/u;
const hangul = /\p{sc=Hangul}/u;
const letter = /[\p{L}\p{N}]/u;
// (not the marks of Arabic, Hebrew and Latin letters: with or without them it is the same word)
const sign = /(?![\u0300-\u036f\u0591-\u05c7\u0610-\u065f\u0670\ufe00-\ufe0f])\p{M}/u;
// what follows a Korean noun without a space, up to three of them (에게는, 에서도)
const PARTICLES = /^(?:에서|에게|한테|께서|으로|이랑|하고|처럼|보다|부터|까지|마저|조차|이나|이라|이다|입니다|이었다|였다|이에요|예요|이야|이여|들|씨|님|은|는|이|가|을|를|에|의|도|로|와|과|만|랑|나|라|야|아|여|께|네|요){0,3}(?!\p{sc=Hangul})/u;
/** The character that ends at `i`. */
const before = (text, i) => (i < 1 ? '' : /[\udc00-\udfff]/.test(text[i - 1]) && i > 1 ? text.slice(i - 2, i) : text[i - 1]);
const after = (text, i) => (i < text.length ? String.fromCodePoint(text.codePointAt(i)) : '');

/** Does what stands at start–end of the text stand there as a word of its own? line: _ is a letter. */
export function standsAlone(text, start, end, { line = true } = {}) {
  const letters = [...text.slice(start, end)].filter((c) => !/\p{M}/u.test(c));
  // beside a word of a script with spaces: another letter of one – in そこでAlexは and 그때 Alex는 the name stands alone
  const goesOn = (c) => (letter.test(c) && !unspaced.test(c) && !hangul.test(c)) || (line && c === '_') || sign.test(c);
  const p = before(text, start);
  const n = after(text, end);
  const first = letters[0] || '';
  const last = letters.at(-1) || '';
  if (p && (katakana.test(first) ? katakana.test(p) : hangul.test(first) ? hangul.test(p) : !unspaced.test(first) && goesOn(p))) return false;
  if (!n) return true;
  return katakana.test(last) ? !katakana.test(n) : hangul.test(last) ? !hangul.test(n) || PARTICLES.test(text.slice(end, end + 12)) : unspaced.test(last) || !goesOn(n);
}
/** The place after the character at `i` (two for an emoji: in the middle of it a pattern steps back, and a search never ended). */
export const nextAt = (text, i) => i + (text.codePointAt(i) > 0xffff ? 2 : 1);
/** Where a pattern (flags with g) is found as a word of its own, or -1. */
export function wordAt(text, rx, opts) {
  rx.lastIndex = 0;
  for (let m; (m = rx.exec(text)); rx.lastIndex = nextAt(text, m.index)) if (standsAlone(text, m.index, m.index + m[0].length, opts)) return m.index;
  return -1;
}
