// Reading aloud like an audiobook (decision 616): what is read, in which pieces, and when it stops. Pure; the player is
// app/reader-ui.js, the voices are src/speech.js.
import { speechPieces } from './elevenlabs.js';
import { wordsOf } from './notices.js';

// Pieces are short because "pause" stops the voice and "play" begins the piece again: a phone's voice cannot be stopped
// in the middle of a word and go on there. An online voice gets longer ones – its tone carries on within one.
export const PIECE_PHONE = 350;
export const PIECE_ONLINE = 900;
const CHARS_A_MINUTE = 900; // a usual reading voice at normal speed

/** One message's parts [{ text, voice, engine }] in pieces: [{ ...part, key }] (key: the message they belong to). */
export function piecesOf(parts, key, online = () => false) {
  return parts.flatMap((p) => speechPieces(p.text, online(p) ? PIECE_ONLINE : PIECE_PHONE).map((text) => ({ ...p, text, key })));
}
/** Is this message something to read when the whole chat is read? Not commands, app notes, failed or unfinished replies. */
export const isReadable = (m) => !!m && !m.streaming && !m.error && !m.fromApp && !m.scheduled && !m.shellCmd && !m.shellOut && !!wordsOf(m).trim();

/** How long the pieces from `at` take, in words: "about 12 min". */
export function timeLeft(pieces, at = 0, rate = 1) {
  const min = pieces.slice(at).reduce((n, p) => n + p.text.length, 0) / CHARS_A_MINUTE / (rate || 1);
  if (min < 1) return 'under a minute';
  if (min < 90) return `about ${Math.round(min)} min`;
  return `about ${(min / 60).toFixed(1).replace(/\.0$/, '')} h`;
}

/** The first piece of the message after (dir 1) or before (dir -1) the one at `at`; -1 when there is none. */
export function otherMessage(pieces, at, dir) {
  const key = pieces[at]?.key;
  if (dir > 0) return pieces.findIndex((p, i) => i > at && p.key !== key);
  let i = at;
  while (i >= 0 && pieces[i].key === key) i--;
  if (i < 0) return -1;
  const k = pieces[i].key;
  while (i > 0 && pieces[i - 1].key === k) i--;
  return i;
}

export const SLEEP = [
  { label: 'Off', value: 'off' },
  { label: 'After this message', value: 'msg' },
  ...[10, 20, 30, 45, 60].map((n) => ({ label: `In ${n} minutes`, value: String(n) })),
];
/**
 * Does the sleep timer end it before the piece at `next`? sleep: null | { at: time } | { key: the message to finish }.
 * A piece is always said to its end: it stops between two sentences, not in one.
 */
export const asleep = (sleep, next, now = Date.now()) => !!sleep && (sleep.at ? now >= sleep.at : !next || next.key !== sleep.key);
