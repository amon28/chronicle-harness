// How much of a roleplay reply being written can be read already when several voices read it (decision 613). Pure.

/** How far a reply being written has finished paragraphs, outside a code block. */
export function paragraphsOf(body) {
  const end = body.lastIndexOf('\n') + 1;
  // a block is open until the line that closes it is done: read before that, its code was said, and words after it could be lost
  const fences = [...body.slice(0, end).matchAll(/^[ \t]*(?:```|~~~)/gm)].map((m) => m.index);
  return fences.length % 2 ? fences.at(-1) : end;
}

/**
 * The same, and of the paragraph being written the sentences before its first quote: they are the narrator's, whoever
 * speaks after them. Only for a chat known to put speech in quotes. What is said cannot be taken back: where something
 * could still change how the words are read – a formula, code, _italics_, a picture or link, a comment, an open
 * *action*, a script's "Mira:" –, the paragraph is waited for.
 */
export function soonUpto(body) {
  const at = paragraphsOf(body);
  if ((body.match(/```|~~~/g) || []).length % 2) return at; // a code block is open, wherever it began
  const p = body.slice(at);
  const q = p.search(/["“”„«»「」『』]/);
  const t = q < 0 ? p : p.slice(0, q);
  if (/[$`_[<\\]/.test(t) || /^[\s*]*[^:\n]{2,40}:/.test(t)) return at;
  let best = 0;
  for (const m of t.matchAll(/[.!?…][*)\]]*\s/g)) {
    const end = m.index + m[0].length;
    if ((t.slice(0, end).match(/\*/g) || []).length % 2 === 0) best = end;
  }
  return at + best;
}
