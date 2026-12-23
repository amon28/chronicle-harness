// A roleplay preset's prefill (the text a reply starts with) for models that take none (decision 608). Most models go on
// from a last message of their own; the Claude API refuses one, and Claude Code, Antigravity and Codex have no such
// thing – there the prefill did nothing, without a word. They are asked for it instead. Pure.

/** The prefill as an instruction. */
export const prefillAsk = (text) => `Start your reply with exactly this text, then go on from it as one piece of writing:\n${String(text || '').trim()}`;

const odd = (s, rx) => (s.match(rx) || []).length % 2 === 1;
/**
 * The reply without the prefill it repeats: it is not shown for other models either. One that opens a mark ("*", a
 * quote) stays – without it the mark's other end would be left alone.
 */
export function stripPrefill(reply, prefill) {
  const p = String(prefill || '').trim();
  const s = String(reply || '');
  const t = s.trimStart();
  if (!p || !t.startsWith(p)) return s;
  if (!/[\p{L}\p{N}]/u.test(p) || odd(p, /\*/g) || odd(p, /"/g) || (p.match(/“/g) || []).length !== (p.match(/”/g) || []).length) return s;
  const rest = t.slice(p.length);
  if (/^[\p{L}\p{N}]/u.test(rest) && /[\p{L}\p{N}]$/u.test(p)) return s; // the start of a longer word: not a repeat
  return rest.trim() ? rest.trimStart() : s;
}
