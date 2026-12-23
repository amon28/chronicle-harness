/**
 * Two versions of a text that grew from the same one, put together (decision 611: Pull when both sides have commits).
 * What only one side changed is taken; where both changed the same lines, both stay in the text between git's own marks
 * (<<<<<<< ======= >>>>>>>), for you or the assistant to settle.
 */
import { lineDiff } from './diff.js';

export const MARKS = /^(<{7}|>{7})( |$)/m;
/** Does a text still hold both sides of a conflict? */
export const hasMarks = (text) => /^<{7}( |$)/m.test(text) && /^>{7}( |$)/m.test(text);

/** For each line of base: the line of `other` it is kept as, or -1. Same lines at the start and end are matched first (a long file stays quick). */
function kept(base, other) {
  const at = new Int32Array(base.length).fill(-1);
  let a = 0;
  while (a < base.length && a < other.length && base[a] === other[a]) (at[a] = a), a++;
  let z = 0;
  while (z < base.length - a && z < other.length - a && base[base.length - 1 - z] === other[other.length - 1 - z]) z++, (at[base.length - z] = other.length - z);
  let i = a;
  let j = a;
  if (base.length - z > a && other.length - z > a)
    for (const o of lineDiff(base.slice(a, base.length - z).join('\n'), other.slice(a, other.length - z).join('\n'))) {
      if (o.t === ' ') at[i++] = j++;
      else if (o.t === '-') i++;
      else j++;
    }
  return at;
}
const same = (a, b) => a.length === b.length && a.every((l, i) => l === b[i]);

/** → { text, conflicts } (conflicts: how many places both sides changed) */
export function merge3(base, ours, theirs, { us = 'this chat', them = 'the other side' } = {}) {
  const B = String(base).split('\n');
  const O = String(ours).split('\n');
  const T = String(theirs).split('\n');
  const inO = kept(B, O);
  const inT = kept(B, T);
  const out = [];
  let conflicts = 0;
  let b = 0;
  let o = 0;
  let t = 0;
  while (b < B.length || o < O.length || t < T.length) {
    if (b < B.length && inO[b] === o && inT[b] === t) {
      out.push(B[b]);
      b++, o++, t++;
      continue;
    }
    // to the next line all three have
    let n = b;
    while (n < B.length && !(inO[n] >= o && inT[n] >= t)) n++;
    const was = B.slice(b, n);
    const mine = O.slice(o, n < B.length ? inO[n] : O.length);
    const other = T.slice(t, n < B.length ? inT[n] : T.length);
    if (same(mine, other) || same(other, was)) out.push(...mine);
    else if (same(mine, was)) out.push(...other);
    else {
      conflicts++;
      out.push(`<<<<<<< ${us}`, ...mine, '=======', ...other, `>>>>>>> ${them}`);
    }
    b = n;
    o += mine.length;
    t += other.length;
  }
  return { text: out.join('\n'), conflicts };
}
