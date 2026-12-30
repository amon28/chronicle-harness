// A small line diff (longest common subsequence) for comparing two versions of a prompt or a file.

/** How many pieces at the start and at the end are the same in both: only what lies between needs the table (old × new cells). */
function sameEnds(A, B) {
  let s = 0;
  let e = 0;
  const max = Math.min(A.length, B.length);
  while (s < max && A[s] === B[s]) s++;
  while (e < max - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  return [s, e];
}

/** Do A and B look like two texts with over `max` changes? Some pieces of A, each looked for where `max` changes can have moved it. */
function apart(A, B, max) {
  const long = A.length > 16 * max; // `max` changes are then a sixteenth of it at most: fewer looks are enough, and half of them gone says it
  const looks = long ? 8 : 16;
  let gone = 0;
  for (let k = 1; k <= looks; k++) {
    const i = Math.floor(((k * 0.6180339887) % 1) * A.length); // uneven steps: a pattern in the text cannot fall in with them
    const to = Math.min(B.length, i + max + 1);
    let j = Math.max(0, i - max);
    while (j < to && B[j] !== A[i]) j++;
    if (j >= to) gone++;
  }
  return gone === looks || (long && gone > 4);
}

/**
 * Myers' method, from the end to the start: its work grows with the number of changes, not with old × new. Row d says how far d
 * changes reach: for each k (pieces of A less pieces of B, -d to d in steps of 2), how many pieces of A.
 * → the rows, or null when they would hold more than `room` numbers, or take about as many comparisons.
 */
function reach(A, B, room) {
  const n = A.length;
  const m = B.length;
  const rows = [];
  const least = Math.abs(n - m);
  let left = (least + 1) * (least + 2) > 2 * room ? -1 : room + n + m;
  for (let d = 0; ; d++) {
    if ((d + 1) * (d + 2) > 2 * room || left < 0) return null;
    const was = rows[d - 1];
    const row = new Int32Array(d + 1);
    for (let q = 0; q <= d && left >= 0; q++) {
      const k = 2 * q - d;
      let x = d ? Math.max(q ? was[q - 1] + 1 : 0, q < d ? was[q] : 0) : 0;
      const from = x;
      while (x < n && x - k < m && A[n - 1 - x] === B[m - 1 - x + k]) x++;
      left -= x - from;
      row[q] = x;
    }
    rows.push(row);
    if (row[(n - m + d) / 2] >= n) return rows;
  }
}

/** Calls put(t, s) for each piece, in order; false: too much to compare. Rows or table, the result is the very same. */
function compare(A, B, limit, put) {
  const n = A.length;
  const m = B.length;
  const big = n * m > limit;
  let rows = null;
  // the rows hold no more than the largest table; for a smaller text they are given up early, as the table is there
  if (!(big && apart(A, B, Math.floor(Math.sqrt(2 * limit))))) rows = reach(A, B, big ? limit : (n * m) / 32);
  if (big && !rows) return false;
  let L;
  if (!rows) {
    L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  let i = 0;
  let j = 0;
  let d = rows ? rows.length - 1 : 0; // changes still to come
  while (i < n && j < m) {
    if (A[i] === B[j]) (put(' ', A[i]), i++, j++);
    else {
      // take a piece out where that is as short as putting one in; with rows: where the rest is then d - 1 changes
      const out = rows ? rows[--d][(n - i - 1 - (m - j) + d) / 2] >= n - i - 1 : L[i + 1][j] >= L[i][j + 1];
      if (out) put('-', A[i++]);
      else put('+', B[j++]);
    }
  }
  while (i < n) put('-', A[i++]);
  while (j < m) put('+', B[j++]);
  return true;
}
const kept = (list) => list.map((s) => ({ t: ' ', s }));

/** → [{ t: ' ' | '+' | '-', s }] */
export function lineDiff(a, b) {
  const all = String(a || '').split('\n');
  const now = String(b || '').split('\n');
  const [first, last] = sameEnds(all, now);
  const A = all.slice(first, all.length - last);
  const B = now.slice(first, now.length - last);
  const out = kept(all.slice(0, first));
  const end = kept(all.slice(all.length - last));
  const put = (t, s) => out.push({ t, s });
  if (!compare(A, B, 2_000_000, put)) {
    for (const s of A) put('-', s);
    for (const s of B) put('+', s);
  }
  return out.concat(end);
}

export const diffStats = (ops) => ({ added: ops.filter((o) => o.t === '+').length, removed: ops.filter((o) => o.t === '-').length });

/** Collapse long unchanged stretches: keeps `ctx` lines around changes. */
export function collapseDiff(ops, ctx = 2) {
  const keep = ops.map((o) => o.t !== ' ');
  const near = keep.map((_, i) => keep.slice(Math.max(0, i - ctx), i + ctx + 1).some(Boolean));
  const out = [];
  let skipped = 0;
  ops.forEach((o, i) => {
    if (near[i]) {
      if (skipped) out.push({ t: '…', s: `${skipped} unchanged line${skipped === 1 ? '' : 's'}` });
      skipped = 0;
      out.push(o);
    } else skipped++;
  });
  if (skipped) out.push({ t: '…', s: `${skipped} unchanged line${skipped === 1 ? '' : 's'}` });
  return out;
}

/** A word-level diff for prose (spaces kept as their own pieces): → [{ t: ' ' | '+' | '-', s }], neighbours merged. */
export function wordDiff(a, b) {
  const all = String(a || '').split(/(\s+)/).filter(Boolean);
  const now = String(b || '').split(/(\s+)/).filter(Boolean);
  const [first, last] = sameEnds(all, now);
  const A = all.slice(first, all.length - last);
  const B = now.slice(first, now.length - last);
  const out = [];
  const push = (t, s) => s && (out.length && out[out.length - 1].t === t ? (out[out.length - 1].s += s) : out.push({ t, s }));
  const end = all.slice(all.length - last).join('');
  push(' ', all.slice(0, first).join(''));
  if (!compare(A, B, 4_000_000, push)) {
    push('-', A.join(''));
    push('+', B.join(''));
  }
  push(' ', end);
  return out;
}
