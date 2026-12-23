// ⭐ Bookmarked messages count for more (decision 609): what one says stays with the assistant once the older messages are
// summed up or left out, and whoever writes the summary, the story memory or a character's notes is told which they are.
import { stripChoices } from './choices.js';

export const STAR_CHARS = 1200; // of one message
export const STAR_TOTAL = 5000; // of all of them (about 1400 tokens): what goes with every message

const kept = (m) => !!m?.star && !m.hidden && !m.streaming && !!String(m.content || '').trim();
/** In front of a bookmarked message in what a helper model reads; '' for any other. */
export const starMark = (m) => (kept(m) ? '⭐ ' : '');
/** What the mark means, for that helper model; '' when nothing in what it reads is bookmarked. */
export const starHint = (messages) =>
  (messages || []).some(kept) ? 'The messages marked ⭐ were bookmarked by the user as important: keep what they say (facts, numbers, names, promises, decisions), exact where that matters, even if you have to leave out more of the rest.\n\n' : '';

/**
 * The bookmarked messages before `upto` – no longer sent themselves – word for word, for the prompt. When there are too
 * many the newest bookmarks win; they stand in the chat's order. → '' when there are none
 */
export function starredBlock(messages, upto, { who = (m) => (m.role === 'user' ? 'The user' : 'You'), each = STAR_CHARS, total = STAR_TOTAL } = {}) {
  const all = (messages || []).slice(0, Math.max(0, upto || 0)).map((m, i) => ({ m, i })).filter(({ m }) => kept(m));
  if (!all.length) return '';
  const pick = [];
  let used = 0;
  for (const x of [...all].sort((a, b) => b.m.star - a.m.star)) {
    const said = stripChoices(String(x.m.content)).trim();
    const text = said.length > each ? `${said.slice(0, each)}…` : said;
    if (pick.length && used + text.length > total) continue;
    used += text.length;
    pick.push({ ...x, text });
  }
  const left = all.length - pick.length;
  return `## Messages the user bookmarked\nEarlier messages of this chat that the user marked as important, word for word. Keep to them.${left ? ` (${left} more did not fit.)` : ''}\n\n${pick
    .sort((a, b) => a.i - b.i)
    .map(({ m, text }) => `${who(m)}: ${text}`)
    .join('\n\n')}`;
}
