// Projects the chat cloned outside /workspace (under /root, to keep the mirrored workspace small) are not mirrored into
// the app, so a shell command that edits one would get no done check and no line on the changes card. After a shell
// command that may write, git says which files in those clones are now changed, each with its content hash; what is
// new or different since the last look is what this command changed (decision 402). Pure: shell.js runs the script.

const MARK = '\u001e'; // starts each clone's part of the output
const q = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";

/**
 * One command line that prints, for each clone, a mark line with its path and then "<sha1> <file>" for every changed
 * file in it (tracked or new, not ignored) and "- <file>" for a deleted one. In a subshell, so the shell's own folder
 * stays where it was; at most 300 files and 5 s per clone; a missing folder prints nothing.
 */
export function placesScript(places) {
  return places
    .map((p) => {
      const t = `"\${TMPDIR:-/tmp}/.ocm-pl$$"`;
      const h = `"\${TMPDIR:-/tmp}/.ocm-ph$$"`;
      return `( cd ${q(p)} 2>/dev/null && [ -e .git ] || exit 0; printf '\\036%s\\n' ${q(p)}; timeout 5 git status --porcelain=v1 -uall --no-renames -z 2>/dev/null | tr '\\0' '\\n' | head -n 300 | cut -c4- > ${t}; while IFS= read -r f; do [ -f "$f" ] && printf '%s\\n' "$f"; done < ${t} > ${h}; [ -s ${h} ] && git hash-object --stdin-paths < ${h} | paste -d' ' - ${h}; grep -vxF -f ${h} ${t} | sed 's/^/- /'; rm -f ${t} ${h} )`;
    })
    .join('; ');
}

/** The script's output → { [clone]: { [file]: sha1 or '-' } }. Lines from anything else are ignored. */
export function parsePlaces(out) {
  const now = {};
  let cur = null;
  for (const line of String(out || '').split('\n')) {
    if (line.startsWith(MARK)) {
      cur = line.slice(1).trim();
      if (cur) now[cur] = {};
      continue;
    }
    const m = /^([0-9a-f]{40,64}|-) (.+)$/.exec(line);
    if (cur && m) now[cur][m[2]] = m[1];
  }
  return now;
}

/**
 * The files changed since the last look: changed now and new, or with other content than then. A file that is no
 * longer changed (committed, or put back) is not counted. → ['/root/proj/src/a.js', …]
 */
export function placesDelta(before = {}, now = {}) {
  const out = [];
  for (const [place, files] of Object.entries(now)) {
    const was = before[place] || {};
    for (const [f, h] of Object.entries(files)) if (was[f] !== h) out.push(place.replace(/\/+$/, '') + '/' + f);
  }
  return out;
}

/** The line the model gets with the command's result. */
export function outsideNote(paths) {
  const list = paths.slice(0, 12).join(', ') + (paths.length > 12 ? ` and ${paths.length - 12} more` : '');
  return `[Changed outside /workspace, in the shell only: ${list}. These are not in the app's files: Undo does not bring them back and the changes card lists them without diffs – git diff in that folder shows them.]`;
}
