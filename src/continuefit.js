// Continue in a short chat length: the app's window keeps only the last message, which is the reply that was cut off, and
// the message of yours it answers was gone. Here it stays – shortened when there is no room for all of it.
const LEAST = 600; // letters of your message that may use the room kept for the answer
const NOTHING = 100; // with less than this left of it, it says nothing

const wordsOf = (m) => (typeof m.content === 'string' ? m.content : (m.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n'));

/**
 * → what of your message goes in front of the cut reply: the message itself, a shorter one, or null.
 * ask: your message as it would be sent; size: tokens of a list of messages; used: tokens of everything else; budget:
 * the room without the answer's; tokens: all of the room; onPhone: src/ondevice.js fits it, nothing is cut here.
 */
export function askThatFits(ask, { size, used, budget, tokens, onPhone = false }) {
  if (!ask) return null;
  if (onPhone || used + size([ask]) <= budget) return ask;
  const text = wordsOf(ask);
  const empty = size([{ ...ask, content: '' }]);
  const perLetter = (size([{ ...ask, content: 'x'.repeat(3600) }]) - empty) / 3600;
  const letters = (room) => Math.floor((room - used - empty) / perLetter) - 5; // 5: the mark where it was shortened
  const n = Math.max(letters(budget), Math.min(LEAST, letters(tokens)));
  if (text.length <= n) return { ...ask, content: text }; // (its pictures were too much)
  if (n < NOTHING) return null;
  const head = Math.ceil(n * 0.6);
  return { ...ask, content: `${text.slice(0, head)}\n…\n${text.slice(head - n)}` };
}
