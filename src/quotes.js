// Words picked in a chat (decision 609): quoted in your next message, read aloud from there, kept as a lorebook entry.
// Pure functions; app/selectbar.js has the bar and app/composer.js the chips.

/** The most one quote carries: a whole long reply is in the chat already. */
export const QUOTE_MAX = 6000;
// The first line of a quote. It is part of the message's own text, so every model and every agent reads it the same way.
const HEAD = /^>\s*\[Quoted from [^\]\n]+\]\s*$/;

/** One quote as it stands in the message: a block quote that says whose words they are. */
export const quoteBlock = ({ text, from = 'your reply' }) =>
  [`> [Quoted from ${from}]`, '>', ...String(text || '').trim().slice(0, QUOTE_MAX).split('\n').map((l) => (l.trim() ? `> ${l}` : '>'))].join('\n');

/** Your message with its quotes in front – after it when it is a /command, which has to stay the first thing in it. */
export function withQuotes(text, quotes = []) {
  const own = String(text || '').trim();
  const list = quotes.map(quoteBlock);
  return (own.startsWith('/') ? [own, ...list] : [...list, own]).filter(Boolean).join('\n\n');
}

/** A message's parts: { own: what you wrote yourself, quoted: [the words you quoted] }. */
export function splitQuotes(text) {
  const own = [];
  const quoted = [];
  let block = null;
  for (const line of String(text ?? '').split('\n')) {
    if (HEAD.test(line)) quoted.push((block = []));
    else if (block && /^>/.test(line)) block.push(line.replace(/^>\s?/, ''));
    else {
      block = null;
      own.push(line);
    }
  }
  if (!quoted.length) return { own: String(text ?? ''), quoted: [] };
  return { own: own.join('\n').replace(/\n{3,}/g, '\n\n').trim(), quoted: quoted.map((b) => b.join('\n').trim()) };
}

/** Only letters and digits, lower case, and where each one was: the page's text and its Markdown agree on those. */
function bare(s) {
  let text = '';
  const at = [];
  for (let i = 0; i < s.length; ) {
    const c = String.fromCodePoint(s.codePointAt(i));
    if (/[\p{L}\p{N}]/u.test(c)) {
      const low = c.toLowerCase();
      for (let k = 0; k < low.length; k++) at.push(i);
      text += low;
    }
    i += c.length;
  }
  return { text, at };
}

/**
 * The part of a reply (Markdown) from the words picked on screen to its end. `before`: the text on screen in front of
 * them, to tell the third "he said" from the first. → '' when the words are not in it.
 */
export function contentFrom(content, picked, before = '') {
  const src = bare(String(content || ''));
  const want = bare(String(picked || '')).text.slice(0, 60);
  if (!want) return '';
  const near = bare(String(before || '')).text.length;
  let best = -1;
  for (let i = src.text.indexOf(want); i >= 0; i = src.text.indexOf(want, i + 1)) if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
  if (best < 0) return '';
  let start = src.at[best];
  while (start > 0 && /[*_"“«'‘(~`]/.test(content[start - 1])) start--; // the mark that opens it: an action, a line of speech
  return content.slice(start);
}

const NOT_NAMES = new Set('a an and as at but by for from he her here his how i if in it its my no not now of on once one or our she so some that the their then there these they this those to we what when where which while who why with yes you your'.split(' '));
/** Words to find a lorebook entry by: the names in the text, the most used first (at most three). */
export function guessKeys(text) {
  const t = String(text || '');
  const low = new Set(t.match(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}'’-]*/gu) || []);
  const seen = new Map(); // name → { n, sure }
  for (const m of t.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'’-]+(?: \p{Lu}[\p{L}\p{N}'’-]+)*/gu)) {
    const words = m[0].replace(/['’]s\b/g, '').split(' ');
    while (words.length && NOT_NAMES.has(words[0].toLowerCase())) words.shift();
    const name = words.join(' ');
    // a word also written small is an ordinary one that began a sentence
    if (name.length < 2 || (words.length === 1 && low.has(name.toLowerCase()))) continue;
    const was = seen.get(name) || { n: 0, sure: false };
    // several words, or a capital inside a sentence: a name. At its start it may be any word
    seen.set(name, { n: was.n + 1, sure: was.sure || words.length > 1 || /[\p{L}\p{N},;] $/u.test(t.slice(0, m.index)) });
  }
  const all = [...seen];
  const names = all.some(([, v]) => v.sure) ? all.filter(([, v]) => v.sure) : all;
  return names.sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([k]) => k);
}
