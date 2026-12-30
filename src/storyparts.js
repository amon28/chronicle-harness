// The story memory of a long roleplay is written in parts: one request took the last 60,000
// characters, so a rebuild of 400 messages left out the first 322 and still said it covered them all.
import { tuned } from './ondevice.js';
import { P } from './prompts.js';

/** About this many characters of the chat go into one request to a provider's model. */
export const PART_CHARS = 50000;
/** An update that runs by itself makes at most this many requests after one reply; the next reply goes on. */
export const AUTO_PARTS = 8;
/** A part is never smaller: with less room the memory itself is too long for the model. */
export const LEAST_PART = 1000;

/**
 * What one request on a phone model has room for besides its instructions and its answer (characters; ondevice.js counts
 * 3 to a token): with the chat length and the longest reply set in its ⚙. share: less of it, for a text with more tokens.
 */
export function phoneStoryRoom(m, share = 1) {
  const { ctx = 4096, maxOut = 0 } = tuned(m) || {};
  return Math.floor((ctx - Math.max(maxOut, Math.min(2048, ctx / 4))) * 3 * share - 250 - P('story').length);
}

/**
 * The chat cut into parts between its messages. lines: [{ end, text }] – end: the chat is read up to there with it.
 * → [{ text, upto }]; a message longer than a part is cut itself: its pieces but the last have upto null (nothing more is
 * read to its end) and rest, what is left of it.
 */
export function storyParts(lines, room = PART_CHARS) {
  const most = Math.max(LEAST_PART, Math.floor(room));
  const parts = [];
  let now = null;
  const close = () => now && (parts.push(now), (now = null));
  for (const { end, text } of lines) {
    if (now && now.text.length + 2 + text.length > most) close();
    let rest = text;
    while (rest.length > most) {
      parts.push({ text: rest.slice(0, most), upto: null, rest: rest.slice(most) });
      rest = rest.slice(most);
    }
    now = { text: now ? `${now.text}\n\n${rest}` : rest, upto: end };
  }
  close();
  return parts;
}

/** How often a story memory too long for the model is asked for, before the lines that came are added – or it is left. */
export const STORY_TRIES = 3;
/**
 * Is the next update by itself due, after ones that failed (conv.storyTry: { upto, model, n, cuts, free, at })? Asked
 * after every reply, a memory that never fits cost a request each time, for ever (decision 715). every: as many messages
 * later, then twice that… up to four times; one that cost nothing (no network, a refusal) at once, the first time.
 */
export function storyDue(t, { from, length, every, model }) {
  if (!t || t.upto !== from || t.model !== model) return true;
  if (t.cuts >= STORY_TRIES) return false;
  return (t.free && t.n === 1) || length >= t.at + every * Math.min(t.n, 4);
}
/** What the next try is told, after answers that were too long. */
export const shorter = (t) => (t?.cuts ? `\n\nIMPORTANT: your last answer was too long and was cut off. Write at most ${t.cuts > 1 ? 100 : 200} words this time: only what matters most, one short line each.` : '');

const HEAD = /^(?:#+ .*|\*\*[^*]+\*\*:?|[^-*•].{0,40}:)$/;
/** The lines of a cut-off answer that are whole (of a single line, its whole sentences); no heading with nothing under it. */
export function wholeLines(text) {
  const t = String(text || '');
  const at = t.lastIndexOf('\n');
  const lines = (at > 0 && t.slice(0, at).trim() ? t.slice(0, at) : /^[\s\S]*[.!?…。！？]["”’*)]*(?=\s|$)/.exec(t)?.[0] || '').trim().split('\n');
  while (lines.length && (!lines.at(-1).trim() || HEAD.test(lines.at(-1).trim()))) lines.pop();
  return lines.join('\n');
}
/** The longest a memory gets by such lines: the prompt asks for about 400 words, and half as much again. */
export const MOST_ADDED = 4000;
/**
 * A cut-off answer never takes the memory's place: its new whole lines go under it. '' when there are none, or when they
 * would make it longer than that – then it stays as it is, and the messages are still to be read.
 */
export function addPart(had, half) {
  const have = new Set(had.split('\n').map((l) => l.trim()));
  const add = wholeLines(half).split('\n').filter((l) => l.trim() && !have.has(l.trim()) && !(had && HEAD.test(l.trim())));
  const all = (had ? [had, ...add] : add).join('\n');
  return add.length && all.length <= MOST_ADDED ? all : '';
}
