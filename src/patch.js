// apply_patch: the patch format Codex-style models are trained on (also plain unified diffs), applied to the workspace.
//   *** Begin Patch
//   *** Add File: path        (every line starts with +)
//   *** Update File: path     (optionally *** Move to: new/path), then hunks: "@@ …" headers and lines starting ' ', '-', '+'
//   *** Delete File: path
//   *** End Patch
// Hunks are found by their context and removed lines, in order; trailing whitespace may differ. All or nothing.

/** → [{ op: 'add'|'update'|'delete', path, moveTo?, lines?: string[], hunks?: [[{ t, s }]] }] */
export function parsePatch(text) {
  const src = String(text || '').replace(/\r\n/g, '\n');
  if (/^\*\*\* Begin Patch/m.test(src)) return parseCodex(src);
  if (/^((---|\+\+\+) |diff --git a\/)/m.test(src)) return parseUnified(src);
  throw new Error('Not a patch: start with "*** Begin Patch" (or give a unified diff with ---/+++ lines).');
}

/**
 * What a hunk's header says of its place (decision 768): "@@ -12,3 +12,4 @@ class B" → line and near, "@@ function start() {" →
 * anchors (one header under another: "@@ class A", "@@ start()").
 */
function hunkAt(header, before) {
  // (also half of it: "@@ -12 @@", "@@ line 12 @@", as the app's own diffs say it)
  const m = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@(.*)/.exec(header) || /^@@ (?:-|lines? )(\d+)(?:,(\d+))?()\s*(?:@@\s*)?$/.exec(header);
  const anchor = (m ? m[3] : header.replace(/^@@+|@@\s*$/g, '')).trim();
  const chain = anchor ? [...((!m && !before?.length && before?.anchors) || []), anchor] : null;
  return Object.assign([], m ? { line: Number(m[1]), only: m[2] === '0' } : {}, chain && (m ? { near: chain } : { anchors: chain }));
}

function parseCodex(src) {
  const lines = src.split('\n');
  const ops = [];
  let cur = null;
  let hunk = null;
  for (const line of lines) {
    let m;
    if (/^\*\*\* End of File/.test(line) && hunk) hunk.end = true;
    if (/^\*\*\* (Begin|End) Patch/.test(line) || /^\*\*\* End of File/.test(line)) continue;
    if ((m = /^\*\*\* Add File: (.+)$/.exec(line))) ops.push((cur = { op: 'add', path: m[1].trim(), lines: [] }));
    else if ((m = /^\*\*\* Delete File: (.+)$/.exec(line))) ops.push((cur = { op: 'delete', path: m[1].trim() }));
    else if ((m = /^\*\*\* Update File: (.+)$/.exec(line))) {
      ops.push((cur = { op: 'update', path: m[1].trim(), hunks: [] }));
      hunk = null;
    } else if ((m = /^\*\*\* Move to: (.+)$/.exec(line)) && cur?.op === 'update') cur.moveTo = m[1].trim();
    else if (cur?.op === 'add') {
      if (line.startsWith('+')) cur.lines.push(line.slice(1));
      else if (line.trim()) throw new Error(`In "Add File: ${cur.path}" every line must start with "+": ${line.slice(0, 60)}`);
    } else if (cur?.op === 'update') {
      if (line.startsWith('@@')) cur.hunks.push((hunk = hunkAt(line, hunk)));
      else if (/^[ +-]/.test(line) || line === '') {
        if (!hunk) cur.hunks.push((hunk = []));
        hunk.push({ t: line === '' ? ' ' : line[0], s: line.slice(1) });
      } else throw new Error(`Unexpected line in "Update File: ${cur.path}": ${line.slice(0, 60)}`);
    } else if (line.trim()) throw new Error(`Unexpected line outside a file section: ${line.slice(0, 60)}`);
  }
  for (const o of ops) if (o.op === 'update') o.hunks = o.hunks.map(trimBlankTail).filter((h) => h.some((l) => l.t !== ' '));
  if (!ops.length) throw new Error('The patch has no file sections (*** Add File / *** Update File / *** Delete File).');
  return ops;
}

// a blank line right before the next header is usually just spacing, not a context line
const trimBlankTail = (h) => {
  const out = Object.assign([...h], h);
  while (out.length && out[out.length - 1].t === ' ' && out[out.length - 1].s === '') out.pop();
  return out;
};

function parseUnified(src) {
  const ops = [];
  let cur = null;
  let hunk = null;
  let was = null;
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      cur = hunk = was = null;
      // git writes no ---/+++ for an empty file that is new or deleted, a model may leave them out: both were lost without a word
      const next = lines.findIndex((l, k) => k > i && l.startsWith('diff --git '));
      const part = lines.slice(i + 1, next < 0 ? undefined : next);
      const names = part.some((l) => /^(--- |rename |copy |GIT binary|Binary files)/.test(l)) ? null : /^diff --git a\/(.+) b\/(.+?)\s*$/.exec(line);
      const kind = part.map((l) => /^(new|deleted) file mode /.exec(l)?.[1]).find(Boolean) || (part.some((l) => l.startsWith('@@')) ? 'changed' : '');
      if (names && kind) ops.push((cur = kind === 'new' ? { op: 'add', path: names[2], lines: [], unified: true } : kind === 'deleted' ? { op: 'delete', path: names[1] } : { op: 'update', path: names[1], hunks: [] }));
    }
    // git's own rename, with or without changes: left out without a word before
    if (!hunk && line.startsWith('rename from ')) was = line.slice(12).trim();
    if (!hunk && was && line.startsWith('rename to ')) ops.push((cur = { op: 'update', path: was, moveTo: line.slice(10).trim(), hunks: [] }));
    // (in a hunk "--- x" / "+++ y" can also be a changed line that begins with "-- ": a file's own has its "@@" next, or a /dev/null)
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ') && (!hunk || /^(@@|diff --git )/.test(lines.slice(i + 2).find(Boolean) || '') || /^(---|\+\+\+) \/dev\/null\s*$/m.test(`${line}\n${lines[i + 1]}`))) {
      const from = line.slice(4).replace(/\t.*$/, '').trim().replace(/^a\//, '');
      const to = lines[i + 1].slice(4).replace(/\t.*$/, '').trim().replace(/^b\//, '');
      i++;
      if (from === '/dev/null') ops.push((cur = { op: 'add', path: to, lines: [], unified: true }));
      else if (to === '/dev/null') ops.push((cur = { op: 'delete', path: from }));
      else if (!(cur?.moveTo === to && cur.path === from)) ops.push((cur = { op: 'update', path: from, ...(to !== from ? { moveTo: to } : {}), hunks: [] }));
      hunk = null;
    } else if (line.startsWith('@@')) {
      if (cur?.op === 'update') cur.hunks.push((hunk = hunkAt(line, hunk)));
    } else if (cur && /^[ +-]/.test(line)) {
      if (cur.op === 'add') {
        if (line.startsWith('+')) cur.lines.push(line.slice(1));
      } else if (cur.op === 'update') {
        if (!hunk) cur.hunks.push((hunk = [])); // no "@@" at all: "applied" was said, and nothing was changed
        hunk.push({ t: line[0], s: line.slice(1) });
      }
    } else if (hunk && line === '') {
      hunk.push({ t: ' ', s: '', maybe: true }); // an empty line of the file whose space was lost, or only spacing
    } else if (line.startsWith('\\')) continue; // "\ No newline at end of file"
  }
  for (const o of ops) for (const h of o.hunks || []) while (h.at(-1)?.maybe) h.pop();
  for (const o of ops) if (o.hunks) o.hunks = o.hunks.filter((h) => h.some((l) => l.t !== ' ')); // (as above)
  if (!ops.length) throw new Error('No file sections found in the diff.');
  return ops;
}

const same = (a, b) => a === b || a.trimEnd() === b.trimEnd();

/** The lines a header's words can mean: the same line, else one that begins with them, else one that has them ("class B" is "class B:", not "class Bar"). */
function named(lines, words) {
  const w = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/^(?=\w)/, '(?<!\\w)').replace(/(?<=\w)$/, '(?!\\w)');
  for (const re of [`^\\s*${w}\\s*$`, `^\\s*${w}`, w].map((x) => new RegExp(x))) {
    const hits = lines.flatMap((l, i) => (re.test(l) ? [i] : []));
    if (hits.length) return hits;
  }
  return [];
}
const DEF = String.raw`(?:function\*?|def|class|func|fn|fun|sub|interface|struct|enum|impl|trait|module|namespace|object|type|const|let|var)`;
/**
 * A header whose words stand nowhere as written ("function two(other, names)", "two()", "B.two", "class B: def two(self)"):
 * its names, one under another, each only where something of that name begins. A name that is not there → no place.
 */
function begins(lines, words) {
  const names = words.replace(/\([^)]*\)?/g, ' ').split(/[^\w$]+/).filter((x) => /^[A-Za-z_$]/.test(x) && !new RegExp(`^(?:${DEF}|in|export|default|async|public|private|protected|static|void|pub)$`).test(x));
  return names.map((x) => {
    const w = x.replace(/\$/g, '\\$');
    const re = new RegExp(`(?<![\\w$.])${DEF}\\s+${w}(?![\\w$])|^(?!\\s*(?:return|await|new|if|while|for|else|yield|throw|case)\\b)\\s*(?:[\\w<>\\[\\]*&]+\\s+)*${w}\\s*\\((?!.*(?:=>|\\bfunction\\b))[^;]*\\{\\s*$`);
    return lines.flatMap((l, i) => (re.test(l) ? [i] : []));
  });
}
/** …of headers one under another: where the last one stands after the ones before it. */
const under = (lines, chain) =>
  chain
    .flatMap((a) => ((hits) => (hits.length ? [hits] : begins(lines, a)))(named(lines, a)))
    .reduce((from, hits) => (from ? [...new Set(from.map((s) => hits.find((i) => i >= s)))].filter((i) => i != null) : hits), null) || [];

/**
 * Apply hunks to a file's text. Throws with the hunk that did not match. The lines a hunk only names stay as the file has
 * them, Windows line ends too; the same lines in several places: the one its header means, and where that is not clear
 * nothing is changed (decision 768). notes: what a reader should check is added to it.
 */
export function applyHunks(text, hunks, path = 'the file', notes = []) {
  if (/\r\n/.test(text) && !/(^|[^\r])\n/.test(text)) return applyHunks(text.replace(/\r\n/g, '\n'), hunks, path, notes).replace(/\n/g, '\r\n');
  const eol = text.endsWith('\n') || !text;
  const lines = text.split('\n');
  if (eol) lines.pop();
  let pos = 0;
  const done = []; // by how much the hunks so far shifted what the headers count
  let off = 0; // …and by how much the header of the last one was wrong: the next are often wrong by the same
  const places = (old) => lines.flatMap((_, i) => (i + old.length <= lines.length && old.every((s, k) => same(lines[i + k], s)) ? [i] : []));
  const oldOf = (h) => h.filter((l) => l.t !== '+').map((l) => l.s);
  const unclear = (n, what) => new Error(`Hunk ${n + 1} of ${path} was not applied, and nothing was changed: ${what} Name the function or class above them in the header ("@@ def name(self):"), or give more lines of context.`);
  const placeOf = (h, n) => {
    const old = oldOf(h);
    const moved = done.reduce((sum, d) => sum + (h.line && d.line > h.line ? 0 : d.by), 0);
    if (!old.length) {
      if (h.only) return Math.min(lines.length, h.line + moved);
      if (h.end) return lines.length;
      const at = h.anchors && under(lines, h.anchors);
      const next = at?.filter((i) => i >= pos) || [];
      if (at?.length === 1 || next.length === 1 || (pos && next.length)) return (next[0] ?? at[0]) + 1;
      if (at || (h.line && h.line + moved < lines.length)) throw unclear(n, 'it only adds lines, and its "@@" header does not say after which one.');
      return lines.length;
    }
    const all = places(old);
    if (all.length < 2) return all[0] ?? -1;
    if (h.end && all.at(-1) + old.length === lines.length) return all.at(-1);
    const want = h.line - 1 + moved;
    const exact = [...new Set([want, want + off])].filter((i) => all.includes(i));
    if (exact.length === 1) return exact[0];
    const later = all.filter((i) => i >= pos);
    const free = later.length ? later : all; // (hunks out of order)
    const words = h.anchors || h.near;
    const heads = words ? under(lines, words) : [];
    let meant = [...new Set(heads.map((s) => all.find((i) => i + old.length > s)))].filter((i) => i != null); // (the named line may be one of the hunk's own)
    if (meant.length > 1 && meant.some((i) => i >= pos)) meant = meant.filter((i) => i >= pos);
    if (meant.length === 1) return meant[0];
    if (h.line && !exact.length) {
      const far = (i) => Math.abs(i - want - off);
      const [a, b] = [...free].sort((x, y) => far(x) - far(y));
      if (b == null || far(a) * 2 <= far(b)) return a;
    } else if (!h.line && pos && (!words || meant.length)) {
      // the next one after the hunk before: mostly right, so it is taken and said
      const from = meant.length ? meant : free;
      if (from.length > 1) notes.push(`(${path}, hunk ${n + 1}: its lines stand in several places; the first after hunk ${n} was changed (line ${from[0] + 1}), not line ${from.slice(1, 6).map((i) => i + 1).join(', ')}${from.length > 6 ? ' …' : ''}. Check that this is the one you meant.)`);
      return from[0];
    }
    // as many hunks as places: each its own
    if (hunks.slice(n).filter((x) => oldOf(x).join('\n') === old.join('\n')).length >= free.length) return free[0];
    throw unclear(n, `its lines stand in ${all.length} places (line ${all.slice(0, 8).map((i) => i + 1).join(', ')}${all.length > 8 ? ' …' : ''}), and its "@@" header does not say which one is meant.`);
  };
  hunks.forEach((asked, n) => {
    const h = asked.some((l) => l.maybe) && !places(oldOf(asked)).length ? Object.assign(asked.filter((l) => !l.maybe), { line: asked.line, only: asked.only, near: asked.near, anchors: asked.anchors }) : asked;
    const old = oldOf(h);
    const at = placeOf(h, n);
    if (at < 0) throw new Error(`Hunk ${n + 1} of ${path} does not match the file. These lines were expected:\n${old.slice(0, 12).join('\n')}${old.length > 12 ? '\n…' : ''}\nRead the file again and make the patch from its current text.`);
    if (h.line && old.length) off = at - (h.line - 1 + done.reduce((sum, d) => sum + (d.line > h.line ? 0 : d.by), 0));
    let k = at;
    const neu = h.flatMap((l) => (l.t === '+' ? [l.s] : l.t === '-' ? (k++, []) : [lines[k++]]));
    lines.splice(at, old.length, ...neu);
    pos = at + neu.length;
    done.push({ line: h.line || 0, by: neu.length - old.length });
  });
  return lines.join('\n') + (eol && lines.length ? '\n' : '');
}
