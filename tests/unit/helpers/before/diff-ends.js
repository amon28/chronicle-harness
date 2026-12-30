// src/diff.js as fast-diff left it, with its switch on (lineDiff and wordDiff only): what run.mjs and the test compare with. The
// limit can be lifted: the table then says what a long text should give.

const cutEnds = () => true;

/** How many pieces at the start and at the end are the same in both: only what lies between needs the table (old × new cells). */
function sameEnds(A, B) {
  let s = 0;
  let e = 0;
  if (!cutEnds()) return [s, e];
  const max = Math.min(A.length, B.length);
  while (s < max && A[s] === B[s]) s++;
  while (e < max - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  return [s, e];
}
const kept = (list) => list.map((s) => ({ t: ' ', s }));

/** → [{ t: ' ' | '+' | '-', s }] */
export function lineDiff(a, b, limit = 2_000_000) {
  const all = String(a || '').split('\n');
  const now = String(b || '').split('\n');
  const [first, last] = sameEnds(all, now);
  const A = all.slice(first, all.length - last);
  const B = now.slice(first, now.length - last);
  const out = kept(all.slice(0, first));
  const end = kept(all.slice(all.length - last));
  const n = A.length;
  const m = B.length;
  if (n * m > limit) return [...out, ...A.map((s) => ({ t: '-', s })), ...B.map((s) => ({ t: '+', s })), ...end]; // too big to compare line by line
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) (out.push({ t: ' ', s: A[i] }), i++, j++);
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: '-', s: A[i++] });
    else out.push({ t: '+', s: B[j++] });
  }
  while (i < n) out.push({ t: '-', s: A[i++] });
  while (j < m) out.push({ t: '+', s: B[j++] });
  return out.concat(end);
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
  if (A.length * B.length > 4_000_000) {
    push('-', A.join(''));
    push('+', B.join(''));
    push(' ', end);
    return out;
  }
  const n = A.length;
  const m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) (push(' ', A[i]), i++, j++);
    else if (L[i + 1][j] >= L[i][j + 1]) push('-', A[i++]);
    else push('+', B[j++]);
  }
  while (i < n) push('-', A[i++]);
  while (j < m) push('+', B[j++]);
  push(' ', end);
  return out;
}
