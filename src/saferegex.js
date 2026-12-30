// Patterns from imported cards, lorebooks and regex scripts run on the page itself, where nothing can stop them. One like
// (a+)+$ takes twice as long with every letter: 27 letters froze the app for half a minute (decision 650).

const seen = new Map();
/**
 * Does this pattern run away? Only one with a repeated group can; such a one is tried on short texts made for that, and
 * is given up on at the first size that takes long. A repeated group that is fine – (?:\w+ )+ – stays allowed.
 */
export function runsAway(source, flags = '') {
  const src = String(source || '');
  if (!/\)[*+{]/.test(src)) return false;
  const id = `${flags}/${src}`;
  if (seen.has(id)) return seen.get(id);
  let bad = false;
  try {
    const rx = new RegExp(src, flags.replace(/[gy]/g, ''));
    // (signs and other letters too: (-+)+$ froze on a line of dashes, decision 718)
    const own = [...new Set(src.replace(/\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|[a-z0-9])/gi, '').match(/[^a-z0-9\s()[\]{}^$?\\]/giu) || [])].slice(0, 12);
    // what the repeated parts may be made of: the pattern's own letters, and one of each common kind
    const units = [...new Set(['a', 'A', '0', ' ', '\n', '_', '*', '"', '.', 'a ', ...(src.match(/[a-z0-9]/gi) || []).slice(0, 12), ...own])];
    bad = units.some((u) => ['\u0001', '!'].some((end) => slow(rx, u, end)));
  } catch {
    /* not a pattern: whoever uses it says so */
  }
  if (seen.size > 500) seen.clear();
  seen.set(id, bad);
  return bad;
}
function slow(rx, unit, end) {
  for (const n of [14, 18, 22, 26]) {
    const text = unit.repeat(Math.ceil(n / unit.length)) + end;
    // the quicker of two: something else may have held the phone up
    let best = Infinity;
    for (let i = 0; i < 2 && best > 6; i++) {
      const t = performance.now();
      rx.test(text);
      best = Math.min(best, performance.now() - t);
    }
    if (best > 6) return true;
  }
  return false;
}
