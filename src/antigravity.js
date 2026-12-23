// Google Antigravity in Linux (decision 589): the official, unmodified Antigravity CLI (`agy`), installed with Google's
// own install script and driven over ACP (`agy acp`) through the same bridge as Claude Code – what Google's terms name
// as permitted: "wrapping it with a third-party user interface (e.g., via agent client protocol)".
//
// and "calling it as a tool or subagent from another harness". The same terms forbid using its credentials outside it,
// bypassing it, and using it as "a raw model proxy for an external agent loop or inference backend". So:
// - the sign-in is Antigravity's own, done by the user in the 🐧 terminal; Chronicle never reads, copies or shows it,
//   and asks only `agy login --status`, of which it takes the exit code (yes or no);
// - it runs as itself, always the whole program: its own chats and one-on-one roleplays, and tasks a model hands it
//   (decision 590). Background text jobs (titles, summaries, memory) come close to using it as a bare model, so they
//   run only when the user, told of that, switched them on (decision 594; off by default).
import { bridgeUrl, cleanCwd, makeBridge, parseInstall } from './claudecode.js';
import { runShell } from './shell.js';
import { guardKeptInBypass, SECRET_PATH } from './permissions.js';
import { shellDanger } from './shellguard.js';

export const AGY_ID = 'acp_agy_phone';
export const AGY_NAME = 'Antigravity';
export const AGY_DIR = '/root/.cache/chronicle-antigravity';
const INSTALL_URL = 'https://antigravity.google/cli/install.sh';
/** A model id for a value of Antigravity's own list (the picker, the 🧠 level kept for it, favourites). */
export const agyModelId = (value) => 'agy:' + (value || 'default');

// where Google's installer puts it, also when the shell's PATH does not have it yet
const FIND = 'A=$(command -v agy || true); [ -n "$A" ] || { [ -x /root/.local/bin/agy ] && A=/root/.local/bin/agy; }';

export function agyInstallScript() {
  return [
    'set -u',
    'if command -v apk >/dev/null 2>&1; then echo "@@FAIL Antigravity needs Debian (glibc), and this Linux is Alpine: Settings › Connections › Linux terminal › Switch to Debian"; exit 1; fi',
    'export DEBIAN_FRONTEND=noninteractive',
    'if ! command -v curl >/dev/null 2>&1 || ! command -v python3 >/dev/null 2>&1; then',
    '  echo "apt-get install ca-certificates curl python3 procps"',
    '  apt-get update -q >/dev/null || { echo "@@FAIL apt-get update (no connection?)"; exit 1; }',
    '  apt-get install -y -q --no-install-recommends ca-certificates curl python3 procps || { echo "@@FAIL apt"; exit 1; }',
    'fi',
    // it updates itself in the background: an update cut off by Android would leave none. Updates come from the card
    '{ mkdir -p /etc/profile.d && echo "export AGY_CLI_DISABLE_AUTO_UPDATE=true" > /etc/profile.d/antigravity-no-autoupdate.sh; } 2>/dev/null || true',
    'export AGY_CLI_DISABLE_AUTO_UPDATE=true',
    FIND,
    'if [ -n "$A" ]; then',
    '  echo "== agy update"',
    '  "$A" update || { echo "@@FAIL agy update"; exit 1; }',
    'else',
    `  echo "== Google's installer: ${INSTALL_URL}"`,
    '  T=$(mktemp -d)',
    `  curl -fsSL "${INSTALL_URL}" -o "$T/install.sh" || { rm -rf "$T"; echo "@@FAIL the installer did not download"; exit 1; }`,
    '  bash "$T/install.sh" --dir /root/.local/bin; R=$?; rm -rf "$T"',
    '  [ "$R" = 0 ] || { echo "@@FAIL the installer stopped ($R)"; exit 1; }',
    'fi',
    FIND,
    'V=$("$A" --version 2>&1 | head -n 1) || true',
    'case "$V" in [0-9]*) ;; *) echo "@@FAIL agy does not run: $V"; exit 1;; esac',
    '[ -e /usr/local/bin/agy ] || ln -s "$A" /usr/local/bin/agy 2>/dev/null || true',
    'echo "@@VERSIONS"',
    'echo "agy $V"',
    'echo "@@DONE"',
  ].join('\n');
}
export function agyInstallCmd({ dir = AGY_DIR } = {}) {
  return [
    '# ocm-agy install',
    `D='${dir}'; mkdir -p "$D"`,
    `cat > "$D/install.sh" <<'OCM_EOF_AGY'`,
    agyInstallScript(),
    'OCM_EOF_AGY',
    'rm -f "$D/install.exit"; : > "$D/install.log"',
    `setsid nohup sh -c 'sh "$0/install.sh"; echo $? > "$0/install.exit"' "$D" > "$D/install.log" 2>&1 < /dev/null &`,
    'echo $! > "$D/install.pid"',
    'echo "@@STARTED"',
  ].join('\n');
}
export function agyPollCmd({ dir = AGY_DIR } = {}) {
  return [
    '# ocm-agy poll',
    `D='${dir}'`,
    'echo "@@LOG"',
    'tail -c 8000 "$D/install.log" 2>/dev/null',
    'echo',
    'echo "@@STATE"',
    'if [ -f "$D/install.exit" ]; then echo "exit $(cat "$D/install.exit")"; elif [ -f "$D/install.pid" ] && kill -0 "$(cat "$D/install.pid")" 2>/dev/null; then echo running; else echo none; fi',
  ].join('\n');
}
/** Installed, and signed in or not: of the sign-in only the command's exit code is looked at. */
export function agyStatusCmd({ dir = AGY_DIR } = {}) {
  return [
    '# ocm-agy status',
    `D='${dir}'`,
    'export AGY_CLI_DISABLE_AUTO_UPDATE=true',
    FIND,
    'if [ -n "$A" ]; then echo "@@AGY $("$A" --version 2>/dev/null | head -n 1)"; if "$A" login --status >/dev/null 2>&1; then echo "@@AUTH yes"; else echo "@@AUTH no"; fi; fi',
    'if [ -f "$D/install.pid" ] && [ ! -f "$D/install.exit" ] && kill -0 "$(cat "$D/install.pid")" 2>/dev/null; then echo "@@INSTALLING"; fi',
    'echo "@@END"',
  ].join('\n');
}
export function parseAgyStatus(out) {
  const t = String(out || '');
  const version = /^@@AGY (\d[\w.+-]*)/m.exec(t)?.[1] || '';
  return { installed: !!version, version, auth: /^@@AUTH (yes|no)/m.exec(t)?.[1] || 'unknown', installing: /^@@INSTALLING/m.test(t), answered: /^@@END/m.test(t) };
}

// ---------- its usage, by its own `agy usage` (decision 595) ----------
export const agyUsageCmd = () => ['# ocm-agy usage', 'export AGY_CLI_DISABLE_AUTO_UPDATE=true', FIND, '[ -n "$A" ] || { echo "@@NONE"; exit 0; }', 'echo "@@USAGE"', 'timeout 40 "$A" usage --json 2>&1', 'echo', 'echo "@@END"'].join('\n');
const PERIOD = { '5h': '5-hour', weekly: 'weekly' };
/**
 * `agy usage --json` → { windows: [{ key, label, pct, resetsAt }], at } in the shape of Claude Code's usage (pct: used), or
 * null. It says what is left, by group of models: { command: { data: { groups: [{ name, buckets: [{ window: "5h" |
 * "weekly", remaining_fraction, reset_time, disabled }] }] } } }.
 */
/** The persona as text added to Antigravity's own instructions (decision 598): the _meta its ACP server documents. */
export const appendMeta = (meta, text) => (text ? { ...meta, antigravity: { ...meta?.antigravity, systemPrompt: { append: text } } } : meta);

export function parseAgyUsage(out, now = Date.now()) {
  const t = String(out || '');
  const body = t.includes('@@USAGE') ? t.split('@@USAGE')[1].split('@@END')[0] : t;
  let j = null;
  try {
    j = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
  const groups = [j?.command?.data?.groups, j?.data?.groups, j?.groups].find(Array.isArray) || [];
  const windows = [];
  for (const g of groups) {
    for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
      const left = Number(b?.remaining_fraction);
      if (!b || b.disabled === true || b.remaining_fraction == null || !Number.isFinite(left)) continue;
      const at = Date.parse(b.reset_time || '');
      const group = String(g.name || '').replace(/\s*models?$/i, '').trim().slice(0, 40);
      windows.push({ key: b.window === '5h' ? '5h' : b.window === 'weekly' ? 'week' : 'other', group, label: [group, PERIOD[b.window] || String(b.name || b.window || 'limit').slice(0, 40)].filter(Boolean).join(' · '), pct: Math.round(Math.max(0, Math.min(1, 1 - left)) * 1000) / 10, resetsAt: at > 86400000 ? at : null });
    }
  }
  return windows.length ? { windows, at: now } : null;
}

// ---------- the pictures it makes (decision 595) ----------
// Its image tool takes no path: it saves in Antigravity's own folder, and says where ("Generated image is saved at …")
const PIC = /\/[^\s"'<>()[\]]*?\/\.gemini\/antigravity-cli\/brain\/[\w-]+\/(?:[\w.-]+\/)*[\w.-]+\.(?:png|jpe?g|webp|gif)/gi;
/** The pictures of Antigravity's own folder a turn names: in the result of its image tool, and as links in its text. */
export function agyPictures(parts) {
  const out = new Set();
  for (const p of parts || []) {
    const said = p?.t === 'text' ? [...String(p.s || '').matchAll(/\]\(<?(?:file:\/\/)?([^)>]+)/g)].map((m) => m[1]).join('\n') : /image/i.test(p?.title || '') || /image is saved at/i.test(p?.output || '') ? String(p.output || '') : '';
    for (const m of said.matchAll(PIC)) if (!m[0].includes('..')) out.add(m[0]);
  }
  return [...out].slice(0, 12);
}
/** Copy them into the chat's folder (images/): only real files inside its picture folder, at most 25 MB each. → "@@PIC <from> <name>" */
export function agyPicturesCmd(paths, folder) {
  const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  return [
    '# ocm-agy pictures',
    `D=${q(folder)}`,
    'R=$(realpath "$HOME/.gemini/antigravity-cli/brain" 2>/dev/null) || exit 0',
    'mkdir -p "$D/images" || exit 0',
    ...paths.map((p) => `P=${q(p)}; F=$(realpath "$P" 2>/dev/null); case "$F" in "$R"/*) if [ -f "$F" ] && [ "$(wc -c < "$F")" -lt 26214400 ]; then N=$(basename "$F"); cp "$F" "$D/images/$N" && printf '@@PIC %s\n' "$P"; fi;; esac`),
    'echo "@@END"',
  ].join('\n');
}
/** The paths of the pictures that were copied, by where they came from: { from: 'images/<name>' }. */
export function parseAgyPictures(out) {
  const got = {};
  for (const m of String(out || '').matchAll(/^@@PIC (.+)$/gm)) got[m[1]] = 'images/' + m[1].split('/').pop();
  return got;
}
/** A turn's text with those paths said as where they are now, in the chat's files. */
export function movedPictures(text, got) {
  let t = String(text || '');
  for (const [from, to] of Object.entries(got)) t = t.split('file://' + from).join(to).split(from).join(to);
  return t;
}

// ---------- ⚡ Bypass in its chats (decision 595) ----------
/**
 * Its permission question answered by the chat's own ⚡ Bypass → the option to pick, or null: ask the user. Only a plain
 * "allow it this once, or not" question, never one with several ways to say yes (a question to the user) and never
 * "always". What Bypass keeps for the user (your keys, sign-ins and tokens, an SSH push that asks) is still asked.
 */
export function agyBypassPick(p, { guard = true, askPush = false } = {}) {
  const opts = p?.options || [];
  const once = opts.filter((o) => o?.kind === 'allow_once');
  if (once.length !== 1 || !opts.some((o) => String(o?.kind || '').startsWith('reject')) || opts.some((o) => !/^(allow|reject)_/.test(String(o?.kind || '')))) return null;
  const c = p.toolCall || {};
  const all = JSON.stringify([c.title, c.rawInput, c.content, c.locations]) || '';
  const raw = c.rawInput && typeof c.rawInput === 'object' ? c.rawInput : {};
  const cmd = String(raw.command || raw.CommandLine || raw.command_line || raw.cmd || (c.kind === 'execute' ? c.title : '') || '');
  if (guard && SECRET_PATH.test(all)) return null;
  if (cmd && guardKeptInBypass(shellDanger(cmd, { askPush }), cmd, guard)) return null;
  return once[0].optionId;
}

export const agyBridge = makeBridge({
  name: AGY_NAME,
  id: 'antigravity',
  dir: AGY_DIR,
  run: { need: [FIND, '[ -n "$A" ] || { echo "@@FAIL not-installed"; exit 0; }'], env: 'AGY_CLI_DISABLE_AUTO_UPDATE=true', cmd: '"$A" acp' },
});
export const agyStatus = async ({ exec = runShell } = {}) => parseAgyStatus((await agyBridge.exec(exec, agyStatusCmd(), 40000))?.output);
export async function agyInstall({ exec = runShell } = {}) {
  const r = await agyBridge.exec(exec, agyInstallCmd(), 30000);
  if (!/@@STARTED/.test(String(r?.output || ''))) throw new Error('The install did not start: ' + String(r?.output || '').slice(-300));
}
export const agyUsage = async ({ exec = runShell } = {}) => String((await agyBridge.exec(exec, agyUsageCmd(), 60000))?.output || '');
/** → { from: 'images/<name>' } of the ones that are now in the chat's folder. */
export const agyCopyPictures = async (paths, folder, { exec = runShell } = {}) => parseAgyPictures((await agyBridge.exec(exec, agyPicturesCmd(paths, folder), 60000))?.output);
export const agyPoll = async ({ exec = runShell } = {}) => parseInstall((await agyBridge.exec(exec, agyPollCmd(), 20000))?.output);
export const agyEntry = (port, cwd) => ({ id: AGY_ID, name: AGY_NAME, url: bridgeUrl(port), phone: true, cwd: cleanCwd(cwd) });

export const AGY_SIGN_IN = 'Antigravity is not signed in. Open the 🐧 terminal, type `agy login --no-browser` and follow its own sign-in there (Chronicle never sees it), then send again.';
export function agyErrorText(e) {
  const own = String(e?.message || e || '').trim().slice(0, 800);
  return e?.code === -32000 ? AGY_SIGN_IN : `Antigravity in Linux: ${own || 'it failed without saying why'}`;
}
