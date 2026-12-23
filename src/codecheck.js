// The code checker (decision 592): after an agent's edits, the project's OWN type checker and linter run in the chat's
// Linux, and what they say about the changed files goes back with the edit. Only what the project (or Linux) already
// has is used: tsc, eslint, ruff / pyflakes, pyright, mypy, go vet, shellcheck / bash -n. Nothing is installed.
// Pure: the script, reading its output, and the note. engine.js runs it.

const KIND = { ts: 'ts', tsx: 'ts', mts: 'ts', cts: 'ts', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', vue: 'js', svelte: 'js', py: 'py', pyi: 'py', go: 'go', sh: 'sh', bash: 'sh' };
export const kindOf = (p) => (/(^|\/)(node_modules|\.git|\.out|dist|build|vendor)\//.test(p) ? '' : KIND[(/\.(\w+)$/.exec(p) || [])[1]?.toLowerCase()] || '');
/** Of these files, the ones a checker might know (at most 40). */
export const checkable = (paths) => [...new Set(paths || [])].filter(kindOf).slice(0, 40);

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** eslint's JSON (which holds the whole source) → "file:line:col: rule message" for errors only. */
const ESLINT_LINES = "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{let r;try{r=JSON.parse(s)}catch{process.exit(0)}for(const f of r)for(const m of f.messages)if(m.severity===2)console.log(f.filePath+':'+(m.line||1)+':'+(m.column||1)+': '+(m.ruleId||'parse')+' '+String(m.message).split('\\n')[0])})";

/**
 * The script. files: paths in the workspace; whole: also the checks that read the whole project (types, go vet).
 * Each tool prints "@@CHECK <tool> <folder>", its lines, "@@END <exit>"; "@@DONE" at the end.
 */
export function checkScript(files, { root = '/workspace', whole = true, tmp = '/tmp/chronicle-check' } = {}) {
  const by = {};
  for (const f of checkable(files)) (by[kindOf(f)] ||= []).push(`${root}/${f}`);
  const list = (...k) => k.flatMap((x) => by[x] || []).map(q).join(' ');
  const L = [
    '(',
    `R=${q(root)}; T=${q(tmp)}; mkdir -p "$T"`,
    // the changed files' names: their lines come first when a tool says more than is read here
    `printf '%s\\n' ${checkable(files).map((f) => q(f.split('/').pop())).join(' ')} | sort -u > "$T/names"`,
    // the nearest folder from $1 up to the workspace that holds one of the other names
    'up() { d=$1; shift; while :; do for n in "$@"; do [ -e "$d/$n" ] && { echo "$d"; return 0; }; done; case "$d" in "$R"|/|.) return 1;; esac; d=$(dirname "$d"); done; }',
    // $1 the tool, $2 its folder, then the command; run in that folder, its lines cut
    'run() { t=$1; cd "$2" || return; shift 2; echo "@@CHECK $t $PWD"; "$@" > "$T/out" 2>"$T/err"; x=$?; [ "$t" = go ] && cat "$T/err" >> "$T/out"; if [ "$t" = eslint ]; then node -e "$J" < "$T/out"; else cat "$T/out"; fi > "$T/lines"; { grep -F -f "$T/names" "$T/lines"; grep -vF -f "$T/names" "$T/lines"; } | head -n 60 | cut -c1-240; [ "$(wc -l < "$T/lines")" -gt 60 ] && echo "@@CUT"; echo "@@END $x"; }',
    `J=${q(ESLINT_LINES)}`,
  ];
  if (by.ts && whole)
    L.push(
      'SEEN=" "',
      `for f in ${list('ts')}; do P=$(up "$(dirname "$f")" tsconfig.json) || continue; case "$SEEN" in *" $P "*) continue;; esac; SEEN="$SEEN$P "; B=$(up "$P" node_modules/.bin/tsc) || continue`,
      // a "solution" tsconfig (Vite's) checks nothing by itself: the app's own one
      '  C=tsconfig.json; [ -f "$P/tsconfig.app.json" ] && C=tsconfig.app.json',
      // …or a package's (Nx: tsconfig.lib.json); one that names no files and none of these is not run: "no errors" would be untrue
      '  if [ "$C" = tsconfig.json ] && tr -d " \\t\\r\\n" < "$P/tsconfig.json" | grep -q "\\"files\\":\\[\\]" && ! grep -q "\\"include\\"" "$P/tsconfig.json"; then C=; for n in lib src build; do [ -f "$P/tsconfig.$n.json" ] && { C=tsconfig.$n.json; break; }; done; [ -n "$C" ] || continue; fi',
      '  run tsc "$P" "$B/node_modules/.bin/tsc" --noEmit -p "$C" --pretty false --incremental --tsBuildInfoFile "$T/$(echo "$P" | cksum | cut -d" " -f1).tsbuildinfo"',
      'done',
    );
  if (by.ts || by.js)
    L.push(
      `for f in ${list('ts', 'js')}; do E=$(up "$(dirname "$f")" node_modules/.bin/eslint) || continue; C=$(up "$(dirname "$f")" eslint.config.js eslint.config.mjs eslint.config.cjs eslint.config.ts .eslintrc.js .eslintrc.cjs .eslintrc.json .eslintrc.yml .eslintrc.yaml .eslintrc) || continue; printf '%s\\t%s\\t%s\\n' "$C" "$E" "$f"; done > "$T/es"`,
      `cut -f1,2 "$T/es" | sort -u > "$T/esd"; while IFS="$(printf '\\t')" read -r C E; do set --; while IFS="$(printf '\\t')" read -r c e f; do [ "$c" = "$C" ] && set -- "$@" "$f"; done < "$T/es"; run eslint "$C" "$E/node_modules/.bin/eslint" -f json "$@" < /dev/null; done < "$T/esd"`,
    );
  if (by.py) {
    const py = list('py');
    const first = q(by.py[0]);
    L.push(
      `D=$(dirname ${first}); V=$(up "$D" .venv/bin venv/bin) || V=; [ -n "$V" ] && for v in .venv venv; do [ -d "$V/$v/bin" ] && PATH="$V/$v/bin:$PATH"; done; export PATH`,
      `if command -v ruff >/dev/null 2>&1; then run ruff "$R" ruff check --output-format concise --force-exclude --no-cache ${py}; elif python3 -c "import pyflakes" 2>/dev/null; then run pyflakes "$R" python3 -m pyflakes ${py}; fi`,
    );
    if (whole)
      L.push(
        `P=$(up "$D" pyrightconfig.json mypy.ini .mypy.ini pyproject.toml setup.cfg) || P=`,
        'if [ -n "$P" ]; then',
        `  if command -v pyright >/dev/null 2>&1 && { [ -f "$P/pyrightconfig.json" ] || grep -qs "tool.pyright" "$P/pyproject.toml"; }; then run pyright "$P" pyright ${py}`,
        `  elif command -v mypy >/dev/null 2>&1 && { [ -f "$P/mypy.ini" ] || [ -f "$P/.mypy.ini" ] || grep -qs "tool.mypy" "$P/pyproject.toml" || grep -qs "^.mypy" "$P/setup.cfg"; }; then run mypy "$P" mypy --no-error-summary --no-color-output --show-column-numbers --cache-dir "$T/mypy" ${py}; fi`,
        'fi',
      );
  }
  if (by.go && whole) L.push(`SEEN=" "; for f in ${list('go')}; do D=$(dirname "$f"); case "$SEEN" in *" $D "*) continue;; esac; SEEN="$SEEN$D "; up "$D" go.mod >/dev/null && command -v go >/dev/null 2>&1 && run go "$D" go vet .; done`);
  if (by.sh) L.push(`for f in ${list('sh')}; do if command -v shellcheck >/dev/null 2>&1; then run shellcheck "$R" shellcheck -S error -f gcc "$f"; elif command -v bash >/dev/null 2>&1; then run bash "$R" sh -c 'bash -n "$1" 2>&1' x "$f"; fi; done`);
  L.push('echo "@@DONE"', ')');
  return L.join('\n');
}

/** What a tool's line says: { file, line, col, msg } with the file as the tool wrote it, or null. */
function lineOf(tool, l) {
  let m;
  if (tool === 'tsc') m = /^(.+?)\((\d+),(\d+)\): error (TS\d+: .*)$/.exec(l);
  else if (tool === 'pyright') m = /^\s*(\/.+?):(\d+):(\d+) - error: (.*)$/.exec(l);
  else if (tool === 'mypy') m = /^(.+?):(\d+):(\d+): error: (.*)$/.exec(l);
  else if (tool === 'shellcheck') m = /^(.+?):(\d+):(\d+): error: (.*)$/.exec(l);
  else if (tool === 'bash') return (m = /^(.+?): line (\d+): (.*)$/.exec(l)) ? { file: m[1], line: +m[2], col: 0, msg: m[3] } : null;
  else m = /^(?:vet: )?(.+?):(\d+):(\d+):? (.*)$/.exec(l); // eslint (as printed here), ruff, pyflakes, go vet
  return m ? { file: m[1], line: +m[2], col: +m[3], msg: m[4].replace('[*] ', '') } : null;
}
/** → { done, cut: a tool said more than was read, tools: [names that ran], errors: [{ tool, file (in the workspace), line, col, msg }] } */
export function parseCheck(output, { root = '/workspace' } = {}) {
  const tools = [];
  const runs = []; // each tool in each folder it ran in: a repo can hold several projects
  const errors = [];
  let cur = null;
  const text = String(output || '');
  for (const l of text.split('\n')) {
    const at = /^@@CHECK (\w+) (.*)$/.exec(l);
    if (at) {
      cur = { tool: at[1], dir: at[2], errors: [] };
      continue;
    }
    if (!cur) continue;
    const end = /^@@END (\d+)/.exec(l);
    if (end) {
      // it failed without naming one error: it could not run here (a broken config, a missing plugin) – not a finding
      if (end[1] === '0' || cur.errors.length) {
        if (!tools.includes(cur.tool)) tools.push(cur.tool);
        runs.push(`${cur.tool}|${cur.dir}`);
        errors.push(...cur.errors);
      }
      cur = null;
      continue;
    }
    const e = lineOf(cur.tool, l);
    if (!e) continue;
    const abs = e.file.startsWith('/') ? e.file : `${cur.dir}/${e.file.replace(/^\.\//, '')}`;
    const parts = [];
    for (const s of abs.split('/')) s === '..' ? parts.pop() : s && s !== '.' && parts.push(s);
    const full = '/' + parts.join('/');
    cur.errors.push({ run: `${cur.tool}|${cur.dir}`, tool: cur.tool, file: full.startsWith(root + '/') ? full.slice(root.length + 1) : full, line: e.line, col: e.col, msg: e.msg.trim() });
  }
  return { done: /^@@DONE/m.test(text), cut: /^@@CUT/m.test(text), tools, runs, errors };
}

const key = (e) => `${e.file}|${e.msg}`;
const show = (e) => `${e.file}:${e.line}${e.col ? ':' + e.col : ''} ${e.msg.slice(0, 300)}`;
/**
 * What the agent reads: every error in the files it changed, and in other files those that were not there at the last
 * check (the first time nothing is known: only how many). st: { known: { 'tool|folder': Set }, had: Set of tools } – kept per chat. '' = nothing to say.
 */
export function checkNote(found, files, st, { max = 15 } = {}) {
  if (!found.tools.length) return '';
  const mine = new Set(files);
  const here = found.errors.filter((e) => mine.has(e.file));
  const rest = found.errors.filter((e) => !mine.has(e.file));
  const known = (st.known ||= {}); // by tool and folder
  const before = rest.filter((e) => !known[e.run]);
  const fresh = found.cut || st.cut ? [] : rest.filter((e) => known[e.run] && !known[e.run].has(key(e)));
  for (const r of found.runs) known[r] = new Set(found.errors.filter((e) => e.run === r).map(key));
  st.cut = found.cut;
  // which tools had something to say: "gone" only when one of those ran again and is clean (decision 596)
  const was = st.had || new Set();
  const had = found.tools.some((t) => was.has(t));
  const waits = [...was].filter((t) => !found.tools.includes(t));
  st.had = new Set([...waits, ...here.map((e) => e.tool), ...fresh.map((e) => e.tool)]);
  const by = found.tools.join(', ');
  if (!here.length && !fresh.length) return had ? `✓ ${by}: ${waits.length ? 'its' : 'the'} errors are gone.${waits.length ? ` ${waits.join(', ')} has not run again yet.` : ''}` : `✓ ${by}: no errors in ${files.length === 1 ? 'it' : 'these files'}.${before.length ? ` (${before.length}${found.cut ? ' or more' : ''} in other files, from before or from this edit: the first check cannot tell.)` : ''}`;
  const out = [];
  if (here.length) out.push(`⚠ ${by}: ${here.length} error${here.length === 1 ? '' : 's'} in the file${files.length === 1 ? '' : 's'} you changed (some may be from before):`, ...here.slice(0, max).map(show));
  if (here.length > max) out.push(`… and ${here.length - max} more`);
  if (fresh.length) out.push(`${here.length ? 'And new' : `⚠ ${by}: ${fresh.length} new error${fresh.length === 1 ? '' : 's'}`} in other files since the last check:`, ...fresh.slice(0, 8).map(show));
  if (fresh.length > 8) out.push(`… and ${fresh.length - 8} more`);
  return out.join('\n');
}
