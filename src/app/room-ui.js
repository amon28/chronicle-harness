// Decision 759: a notice before the phone gets so full that Android's browser part may delete the app's database (roomwarn.js: when).
// The free room is the number freeroom.js asks for anyway while the app is on the screen; nothing more is done while there is plenty.
import { el, state } from './core.js';
import { freeSpace, onLook, storageSize } from '../freeroom.js';
import { PLENTY, downloadWords, roomState, roomWords, sayIt, stillSaid } from '../roomwarn.js';
import { copyGood } from '../secondcopy.js';
import { openRoomPage } from './storage-ui.js';

const KEY = 'ocm_roomSaid';
let said; // (kept here too: a full phone may refuse localStorage)
const last = () => {
  if (said === undefined)
    try {
      said = JSON.parse(localStorage.getItem(KEY) || 'null');
    } catch {
      said = null;
    }
  return said;
};
function keep(v) {
  if (JSON.stringify(v) === JSON.stringify(last())) return;
  said = v;
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v));
    else localStorage.removeItem(KEY);
  } catch {
    /* then only until the app is closed */
  }
}

let bar = null;
let now = null; // what it says
let first = 0; // when the app was ready
const START = 8000; // the start is over, and an update was said
let tallest = [0, 0]; // [width, height] of the page without a keyboard
const measure = () => (tallest = [innerWidth, tallest[0] === innerWidth ? Math.max(tallest[1], innerHeight) : innerHeight]);
measure();
window.addEventListener('resize', () => {
  measure();
  if (bar) bar.hidden = busy();
});
const typing = () => innerHeight < tallest[1] * 0.8 && !!document.activeElement?.matches('input, textarea, [contenteditable="true"]');
/** A reply is written, or something else is on the screen: it waits. */
const busy = () =>
  document.hidden || state.runs.size > 0 || typing() || document.body.classList.contains('drawer-open') || !!document.querySelector('.sheet.open, .update-banner, .art-view, .pic-gallery, .who-panel.open, .info-pop, #pty-view:not([hidden]), .mic-btn.listening, #voice-mode:not([hidden])');

/** used is asked for only when it matters: what the browser part counts as this app's data. */
let used = { at: -Infinity };
async function usedNow() {
  if (Date.now() - used.at > 300e3) used = { at: Date.now(), n: (await Promise.race([navigator.storage?.estimate?.(), new Promise((r) => setTimeout(r, 2000))]).catch(() => null))?.usage };
  return used.n;
}
let looking = false;
async function look(free) {
  if (looking || !document.body.dataset.ready) return;
  first ||= Date.now();
  if (bar) bar.hidden = busy();
  if (free >= PLENTY && !bar && !last()) return;
  looking = true;
  try {
    let s = roomState({ free, total: storageSize() });
    if (free > 0 && free < s.from && !busy()) s = roomState({ free, total: storageSize(), used: await usedNow() });
    if (bar && !(free > 0)) return void (bar.hidden = true); // Android did not say this once: not with a number nobody knows, but not gone for a day either
    if (bar && !s.level) return drop(); // there is room again
    keep(stillSaid(last(), s));
    if (!bar && copyGood() == null && Date.now() - first < 60000) return; // what it says depends on the second copy, which is looked at 20 s after the start (758)
    if (busy() || Date.now() - first < START || !state.convs.some((c) => !c.temp)) return;
    if (bar || sayIt(s, last(), Date.now())) show(s);
  } finally {
    looking = false;
  }
}
onLook((free) => void look(free).catch((e) => console.warn('room notice', e)));

function drop() {
  bar?.remove();
  bar = null;
}
const quiet = (b) => (clearTimeout(b._quiet), (b._quiet = setTimeout(() => b.setAttribute('aria-live', 'off'), 5000)));
function show(s) {
  const { title, text } = roomWords(s, copyGood());
  now = s;
  if (bar) {
    // it stays, with the numbers of now; that it became dangerous is read out too
    if (s.level === 'now' && last()?.level === 'soon') {
      bar.setAttribute('aria-live', 'polite');
      quiet(bar);
      keep({ at: Date.now(), free: s.free, level: 'now' });
    }
    bar._title.textContent = title;
    bar._text.textContent = text;
    return;
  }
  bar = el('div', 'room-note');
  bar.setAttribute('role', 'status');
  bar.append((bar._title = el('b')), (bar._text = el('span')));
  const go = el('button', 'primary-btn small', 'Make room');
  const later = el('button', 'ghost-btn small', 'Not now');
  const answer = () => {
    keep({ at: Date.now(), free: now.free, level: now.level, no: true });
    drop();
  };
  go.onclick = () => (answer(), openRoomPage());
  later.onclick = answer;
  const row = el('div', 'room-acts');
  row.append(later, go);
  bar.append(row);
  document.body.append(bar);
  const b = bar;
  // (read out once: words that come into a status that is there already; not again with each new number)
  setTimeout(() => ((b._title.textContent = title), (b._text.textContent = text)), 50);
  quiet(b);
  keep({ at: Date.now(), free: s.free, level: s.level });
}

/** Before a big download: what to say when it would leave too little ('': nothing). coming: bytes of those that run already. */
export async function roomAfter(bytes, coming = 0, when) {
  const free = await freeSpace(1500);
  return downloadWords(bytes, { free: free && Math.max(1, free - coming), total: storageSize() }, when, copyGood());
}
