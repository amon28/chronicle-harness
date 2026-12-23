// Settings › Claude Code in Linux › Memory (decision 404): what the app's programs hold, read from /proc in the phone's
// Linux. Android lets an app see only its own processes there, so the list is Chronicle's: the app, proot, the bridge,
// the adapter and one Claude Code per open session. Pure: the script and the reading of its output.

/** The biggest 12 programs (memory in kB, pid, name, command line), their sum, and the phone's memory. */
// (through cat: a program that ends between the list and its reading made mawk, Debian's and Ubuntu's awk, stop with no
// answer at all – decision 648)
export const MEM_SCRIPT = [
  `cat /proc/[0-9]*/status 2>/dev/null | awk '/^Name:/{n=$2} /^Pid:/{p=$2} /^VmRSS:/{print $2, p, n}' | sort -rn | head -n 12 | while read -r r p n; do c=$(tr '\\000\\n' '  ' 2>/dev/null < "/proc/$p/cmdline" | cut -c1-200); printf '%s\\t%s\\t%s\\t%s\\n' "$r" "$p" "$n" "$c"; done`,
  `cat /proc/[0-9]*/status 2>/dev/null | awk '/^VmRSS:/{s+=$2; k++} END{print "@@ALL", s+0, k+0}'`,
  `awk '/^(MemTotal|MemAvailable|SwapTotal|SwapFree):/{sub(":","",$1); print "@@" $1, $2}' /proc/meminfo 2>/dev/null`,
].join('\n');

/** What a program is, by its command line. */
export function kindOf(name = '', cmd = '') {
  const s = `${cmd} ${name}`;
  if (/acp-bridge\.py/.test(s)) return 'bridge';
  if (/claude-(agent|code)-acp/.test(s)) return 'adapter';
  if (/codex-acp/.test(s)) return 'codexAdapter';
  if (/(^|[\s/])codex(\s|$)|@openai\/codex/.test(s)) return 'codex';
  if (/(^|[\s/])agy(\s|$)/.test(s)) return 'agy';
  if (/(^|[\s/])claude(\s|$)|@anthropic-ai\/claude-code|claude-code\/cli/.test(s)) return 'claude';
  if (/(^|\/)proot(\s|$)|libproot/.test(s)) return 'proot';
  if (/^dev\.chronicle/.test(name) || /^dev\.chronicle/.test(cmd)) return 'app';
  return 'other';
}
const LABEL = { bridge: 'bridge to an agent', adapter: 'Claude Code adapter', claude: 'Claude Code – one per open session', codexAdapter: 'Codex adapter', codex: 'Codex', agy: 'Antigravity', proot: 'proot (runs Linux)', app: 'Chronicle' };

/** The script's output → { procs: [{ kb, pid, name, cmd, kind }], allKb, count, totalKb, availKb, swapKb, swapFreeKb } */
export function parseMem(out) {
  const r = { procs: [], allKb: 0, count: 0, totalKb: 0, availKb: 0, swapKb: 0, swapFreeKb: 0 };
  for (const line of String(out || '').split('\n')) {
    const at = /^@@(\w+) (\d+)(?: (\d+))?/.exec(line);
    if (at) {
      if (at[1] === 'ALL') [r.allKb, r.count] = [Number(at[2]), Number(at[3] || 0)];
      else if (at[1] === 'MemTotal') r.totalKb = Number(at[2]);
      else if (at[1] === 'MemAvailable') r.availKb = Number(at[2]);
      else if (at[1] === 'SwapTotal') r.swapKb = Number(at[2]);
      else if (at[1] === 'SwapFree') r.swapFreeKb = Number(at[2]);
      continue;
    }
    const [kb, pid, name = '', cmd = ''] = line.split('\t');
    if (!/^\d+$/.test(kb || '') || !/^\d+$/.test(pid || '')) continue;
    r.procs.push({ kb: Number(kb), pid: Number(pid), name, cmd: cmd.trim(), kind: kindOf(name, cmd.trim()) });
  }
  return r;
}

const mb = (kb) => (kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(1)} GB` : `${Math.round(kb / 1024)} MB`);

/** The report as text. sessions: each agent's chats with an open session, [{ name, chats: their titles }] (decision 644). */
export function memText(m, sessions = []) {
  const lines = [];
  if (m.totalKb) lines.push(`Phone: ${mb(m.availKb)} free of ${mb(m.totalKb)}${m.swapKb ? ` · swap ${mb(m.swapKb - m.swapFreeKb)} used of ${mb(m.swapKb)}` : ''}`);
  if (m.count) lines.push(`Chronicle's programs: ${mb(m.allKb)} in ${m.count} (memory shared between them is counted in each, so it is a bit less)`);
  for (const [name, kinds] of [['Claude Code', ['claude']], ['Codex', ['codex', 'codexAdapter']], ['Antigravity', ['agy']]]) {
    const mine = m.procs.filter((p) => kinds.includes(p.kind));
    if (mine.length) lines.push(`${name} processes: ${mine.length}, ${mb(mine.reduce((s, p) => s + p.kb, 0))}`);
  }
  for (const { name, chats } of sessions) lines.push(`Chats with an open ${name} session: ${chats.length ? `${chats.length} – ${chats.join(', ')}` : 'none'}`);
  if (m.procs.length) {
    lines.push('', 'Biggest programs:');
    for (const p of m.procs.filter((x) => x.kb >= 1024)) lines.push(`  ${mb(p.kb).padStart(7)}  ${LABEL[p.kind] || p.name || '?'} (pid ${p.pid})`);
  }
  return lines.join('\n');
}
