// The look for processes as it was before one-look (src/procs.js, listCmd): a tr and a grep for every process. What bench.mjs
// and tests/unit/procs.test.js compare with.
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(String(s))));

export function listCmd(shellId) {
  return [
    `S=$(printf '%s' '${b64(shellId)}' | base64 -d)`,
    "up=$(cut -d' ' -f1 /proc/uptime 2>/dev/null); up=${up%.*}",
    'now=$(date +%s)',
    'hz=$(getconf CLK_TCK 2>/dev/null || echo 100)',
    'tagged() { tr "\\0" "\\n" 2>/dev/null < "/proc/$1/environ" | grep -qxF -e "OCM_SHELL=$S" -e "OCM_SHELL=$S:aux"; }',
    'for d in /proc/[0-9]*; do',
    '  p=${d#/proc/}',
    '  tagged "$p" || continue',
    '  st=$(cat "$d/stat" 2>/dev/null) || continue',
    '  rest=${st##*) }',
    '  set -- $rest',
    '  pp=$2; start=${20}',
    '  if [ -n "$up" ]; then age=$(( up - start / hz )); else t=$(stat -c %Y "$d" 2>/dev/null || echo "$now"); age=$(( now - t )); fi',
    '  kind=proc; tagged "$pp" || kind=shell',
    "  cmd=$(tr '\\0' ' ' 2>/dev/null < \"$d/cmdline\" | cut -c1-300)",
    '  printf "%s\\t%s\\t%s\\t%s\\t%s\\n" "$p" "$pp" "$age" "$kind" "$cmd"',
    'done',
    'echo "@@END"',
  ].join('\n');
}
