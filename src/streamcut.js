// Where the finished part of a reply that is still arriving ends: behind its newest blank line outside a code fence and
// outside $$ maths. Everything before it is drawn once and kept, only the rest is drawn again on every update.

const fences = (s) => (s.match(/^\s*(```|~~~)/gm) || []).length;
const dollars = (s) => (s.match(/\$\$/g) || []).length;

/** → the length of text that is finished; `from`: how much of it was before (balanced, so only the rest is counted) */
export function finishedUpTo(text, from) {
  let cut = from;
  // once from the front, adding up from blank line to blank line (neither a fence nor $$ goes across one)
  let f = 0;
  let d = 0;
  let at = from;
  for (let i = text.indexOf('\n\n', from + 1); i > 0; i = text.indexOf('\n\n', i + 1)) {
    const part = text.slice(at, i);
    f += fences(part);
    d += dollars(part);
    at = i;
    if (f % 2 === 0 && d % 2 === 0) cut = i + 2;
  }
  return cut;
}
