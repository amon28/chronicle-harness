// Decision 759: when is it said that the phone's storage gets too full? evictrule.js knows below how many free bytes Android's browser part
// may delete the app's database; this says it earlier (half as much again: 3 GB for 2), once, and not again before something changed.
import { evictRisk } from './evictrule.js';

const MB = 1 << 20;
const GB = 1024 * MB;
const DAY = 86400e3;
const EARLY = 1.5;
/** Free room from which nothing is ever said, whatever the phone. */
export const PLENTY = 2 * GB * EARLY;

/**
 * free, total, used: bytes; free 0: not known. → { level: '' | 'soon' | 'now' (it can be deleted at any moment), free,
 * from: with less than this it is dangerous, need: so much more makes it safe again }
 */
export function roomState({ free, total, used }) {
  const { danger, from } = evictRisk({ free, total, used });
  const line = from * EARLY;
  return { free, from, need: free > 0 ? Math.max(0, line - free) : 0, level: !(free > 0) || free >= line ? '' : danger ? 'now' : 'soon' };
}

/** What was said last ({ at, free, level, no: “Not now” was tapped }), as it still counts: made room is a new start. */
export function stillSaid(last, s) {
  if (!last || !(s.free > 0)) return last || null;
  if (s.free > s.from * 2) return null;
  return last.level === 'now' && s.free > s.from * 1.15 ? { ...last, level: 'soon' } : last;
}
/** Is it time to say it (again)? At once when it became dangerous, or only half of what was free then is left; else some days later. */
export function sayIt(s, last, now) {
  if (!s.level) return false;
  if (!last) return true;
  if ((s.level === 'now' && last.level !== 'now') || s.free < last.free / 2) return true;
  return Math.abs(now - last.at) > DAY * (!last.no ? 1 : s.level === 'now' ? 3 : 7);
}

/** "1.9 GB", never more than there is (up: never less than is needed). */
export function roomText(n, up = false) {
  const round = up ? Math.ceil : Math.floor;
  return n >= GB || (up && n > 1000 * MB) ? `${round((n / GB) * 10) / 10} GB` : `${up ? Math.ceil(n / MB / 10) * 10 : Math.floor(n / MB)} MB`;
}
// good: what would come back by itself is in the second copy now (decision 758, copyGood). No copy, an old one, or not known: all of it can be lost
const loses = (good) => (good ? 'delete the app’s database. Your chats’ words, characters and settings come back by themselves; most pictures and files in chats do not' : 'delete the app’s database: all your chats, characters and settings');
export const roomWords = (s, good) => ({
  title: `Only ${roomText(s.free)} is free on this phone`,
  text: `${s.level === 'now' ? `Android’s browser part wants ${roomText(s.from)}, and can now ${loses(good)}.` : `With less than ${roomText(s.from)}, Android’s browser part can ${loses(good)}.`} Make about ${roomText(s.need, true)} of room.`,
});

/** On the Storage page. */
export const roomLine = (s, good) => `${roomText(s.free)} is free on this phone. Make about ${roomText(s.need, true)} of room: with less than ${roomText(s.from)} Android’s browser part can delete ${good ? 'most pictures and files in your chats. Words, characters and settings come back by themselves.' : 'all your chats.'}`;

/** Before a download of so many bytes: '' or what is said when too little would be left after it. */
export function downloadWords(bytes, { free, total }, when = 'After it', good) {
  if (!(free > 0) || !(bytes >= 100 * MB)) return '';
  const s = roomState({ free: Math.max(1, free - bytes), total });
  return s.level ? `${when} about ${roomText(s.free)} would be free on this phone. With less than ${roomText(s.from)}, Android’s browser part can ${loses(good)}. Settings › Storage shows what can go first.` : '';
}
