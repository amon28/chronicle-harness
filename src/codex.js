// OpenAI Codex in Linux (decision 601): the official, unmodified Codex CLI (npm @openai/codex, Apache-2.0), reached over
// ACP through its adapter (npm @agentclientprotocol/codex-acp, Apache-2.0) and the same bridge as Claude Code and
// Antigravity. The same rules as theirs: the sign-in is Codex's own, done by the user in the 🐧 terminal; Chronicle never
// reads, copies or shows it (~/.codex/auth.json is on every "never" list the others' files are on), and asks only
// `codex login status`, of which it takes the exit code. It always runs as itself, the whole program.
import { FINISH_DPKG } from './pkg.js';
import { bridgeUrl, cleanCwd, INSTALL_STATE, makeBridge, NODE_DIST, NODE_MIN, parseInstall } from './claudecode.js';
import { runShell } from './shell.js';
import { SECRET_PATH } from './permissions.js';
import { shellDanger, shellReadOnly } from './shellguard.js';
import { phoneAgent } from './phoneagents.js';
import { ownFailure, sessionIds } from './antigravity.js';

export const CODEX_ID = 'acp_codex_phone';
export const CODEX_NAME = phoneAgent(CODEX_ID).name;
export const CODEX_DIR = '/root/.cache/chronicle-codex';
export const CODEX_PKG = '@openai/codex';
export const CODEX_ACP_PKG = '@agentclientprotocol/codex-acp';
export const CODEX_ACP_BIN = 'codex-acp';

export function codexInstallScript() {
  return [
    'set -u',
    'chmod 1777 /tmp /var/tmp 2>/dev/null',
    'echo "== Linux packages"',
    'if command -v apk >/dev/null 2>&1; then',
    '  apk add --no-cache nodejs npm python3 ripgrep git curl || { echo "@@FAIL apk"; exit 1; }',
    'else',
    '  export DEBIAN_FRONTEND=noninteractive',
    '  echo "apt-get install ca-certificates curl xz-utils python3 ripgrep git procps"',
    `  ${FINISH_DPKG}`,
    '  apt-get update -q >/dev/null || { echo "@@FAIL apt-get update (no connection?)"; exit 1; }',
    '  apt-get install -y -q --no-install-recommends ca-certificates curl xz-utils python3 ripgrep git procps || { echo "@@FAIL apt"; exit 1; }',
    // Debian's own Node is too old: Node's own build, checked against its checksums (as for Claude Code)
    '  major=$(node --version 2>/dev/null | sed -n "s/^v\\([0-9]*\\).*/\\1/p")',
    `  if [ -z "$major" ] || [ "$major" -lt ${NODE_MIN} ]; then`,
    '    case "$(uname -m)" in aarch64|arm64) NA=arm64;; x86_64|amd64) NA=x64;; *) NA=;; esac',
    `    NB=${NODE_DIST}`,
    '    NF=$(curl -fsSL "$NB/SHASUMS256.txt" | grep -o "node-v[0-9.]*-linux-$NA\\.tar\\.xz" | head -n 1)',
    '    [ -n "$NA" ] && [ -n "$NF" ] || { echo "@@FAIL no Node download for $(uname -m)"; exit 1; }',
    '    echo "== Node from nodejs.org: $NF"',
    '    T=$(mktemp -d)',
    '    if (cd "$T" && curl -fsSLO "$NB/$NF" && curl -fsSL "$NB/SHASUMS256.txt" | grep " $NF\\$" | sha256sum -c - >/dev/null && tar -xJf "$NF" -C /usr/local --strip-components=1 --no-same-owner --exclude=CHANGELOG.md --exclude=README.md --exclude=LICENSE); then rm -rf "$T"; else rm -rf "$T"; echo "@@FAIL the Node download did not arrive or did not match its checksum"; exit 1; fi',
    '    hash -r 2>/dev/null',
    '  fi',
    'fi',
    'nv=$(node --version 2>/dev/null || echo none)',
    'major=$(echo "$nv" | sed -n "s/^v\\([0-9]*\\).*/\\1/p")',
    `if [ -z "$major" ] || [ "$major" -lt ${NODE_MIN} ]; then echo "@@FAIL Codex's adapter needs Node ${NODE_MIN} or newer, this Linux has $nv"; exit 1; fi`,
    `echo "== npm install -g ${CODEX_PKG}"`,
    `npm install -g ${CODEX_PKG} || { echo "@@FAIL npm ${CODEX_PKG}"; exit 1; }`,
    // the adapter brings a Codex of its own (another ~400 MB): without it, it runs the one just installed (CODEX_PATH)
    `echo "== npm install -g ${CODEX_ACP_PKG}"`,
    `npm install -g --omit=optional ${CODEX_ACP_PKG} || { echo "@@FAIL npm ${CODEX_ACP_PKG}"; exit 1; }`,
    'hash -r 2>/dev/null',
    'V=$(codex --version 2>&1 | head -n 1) || true',
    'case "$V" in *[0-9].[0-9]*) ;; *) echo "@@FAIL codex does not run: $V"; exit 1;; esac',
    `command -v ${CODEX_ACP_BIN} >/dev/null 2>&1 || { echo "@@FAIL ${CODEX_ACP_BIN} is not there after its install"; exit 1; }`,
    'echo "@@VERSIONS"',
    'echo "codex ${V##* }"',
    'echo "node $(node --version)"',
    'echo "@@DONE"',
  ].join('\n');
}
export function codexInstallCmd({ dir = CODEX_DIR } = {}) {
  return [
    '# ocm-codex install',
    `D='${dir}'; mkdir -p "$D"`,
    `cat > "$D/install.sh" <<'OCM_EOF_CODEX'`,
    codexInstallScript(),
    'OCM_EOF_CODEX',
    'rm -f "$D/install.exit"; : > "$D/install.log"',
    `setsid nohup sh -c 'sh "$0/install.sh"; echo $? > "$0/install.exit"' "$D" > "$D/install.log" 2>&1 < /dev/null &`,
    'echo $! > "$D/install.pid"',
    'echo "@@STARTED"',
  ].join('\n');
}
export function codexPollCmd({ dir = CODEX_DIR } = {}) {
  return [
    '# ocm-codex poll',
    `D='${dir}'`,
    // before the log: when it ends in between, the log would be without its end, and a good install "failed" (decision 724)
    INSTALL_STATE,
    'echo "@@LOG"',
    'tail -c 8000 "$D/install.log" 2>/dev/null',
    'echo',
    'echo "@@STATE"',
    'echo "$S"',
  ].join('\n');
}
/** Installed (Codex and its adapter), and signed in or not: of the sign-in only the command's exit code is looked at. */
export function codexStatusCmd({ dir = CODEX_DIR } = {}) {
  return [
    '# ocm-codex status',
    `D='${dir}'`,
    `if command -v codex >/dev/null 2>&1 && command -v ${CODEX_ACP_BIN} >/dev/null 2>&1; then echo "@@CODEX $(codex --version 2>/dev/null | head -n 1 | sed 's/.* //')"; if codex login status >/dev/null 2>&1; then echo "@@AUTH yes"; else echo "@@AUTH no"; fi; fi`,
    'if [ -f "$D/install.pid" ] && [ ! -f "$D/install.exit" ] && kill -0 "$(cat "$D/install.pid")" 2>/dev/null; then echo "@@INSTALLING"; fi',
    'echo "@@END"',
  ].join('\n');
}
export function parseCodexStatus(out) {
  const t = String(out || '');
  const version = /^@@CODEX v?(\d[\w.+-]*)/m.exec(t)?.[1] || '';
  return { installed: !!version, version, auth: /^@@AUTH (yes|no)/m.exec(t)?.[1] || 'unknown', installing: /^@@INSTALLING/m.test(t), answered: /^@@END/m.test(t) };
}

/**
 * Codex reads a project's AGENTS.md but not its CLAUDE.md: `project_doc_fallback_filenames`, its own documented setting,
 * names the second as what to read where the first is missing (decision 643).
 *
 * Two more of Codex's own settings, for the sessions Chronicle starts (decision 626): `CODEX_CONFIG`, the adapter's documented
 * way, "JSON object merged into the Codex session config". Its config.toml is not touched.
 * - memories: its notes between chats, off as OpenAI ships it; the switch is sent both ways, so that it says what is true;
 * - compactAt: the tokens at which it summarises a chat. Codex takes no more than 90% of the model's context, which is
 *   its own point too: sooner is possible, later or never is not.
 */
export const CODEX_COMPACT = [50000, 100000, 150000, 200000];
let own = { memories: false, compactAt: 0 };
export function setCodexOwn({ memories, compactAt } = {}) {
  own = { memories: memories === true, compactAt: CODEX_COMPACT.includes(Number(compactAt)) ? Number(compactAt) : 0 };
  return own;
}
export const codexConfig = () => JSON.stringify({ features: { memories: own.memories }, project_doc_fallback_filenames: ['CLAUDE.md'], ...(own.compactAt ? { model_auto_compact_token_limit: own.compactAt } : {}) });

/**
 * Codex cannot use its own sandbox here (it needs kernel features Android's Linux does not give): `external-sandbox` is
 * its mode for that – it asks before a command that is not plainly read-only, and before an edit. Never
 * `agent-full-access`, which never asks: what is allowed without a question is the chat's own setting (codexPick).
 */
export const codexBridge = makeBridge({
  name: CODEX_NAME,
  id: 'codex',
  dir: CODEX_DIR,
  run: {
    need: [`command -v ${CODEX_ACP_BIN} >/dev/null 2>&1 || { echo "@@FAIL not-installed"; exit 0; }`, 'CLI=$(command -v codex) || { echo "@@FAIL not-installed"; exit 0; }'],
    get env() {
      return `CODEX_PATH="$CLI" CODEX_CONFIG='${codexConfig()}' CODEX_ACP_EXTERNAL_SANDBOX=true INITIAL_AGENT_MODE=external-sandbox NO_BROWSER=1`;
    },
    cmd: CODEX_ACP_BIN,
  },
});
export const codexStatus = async ({ exec = runShell } = {}) => parseCodexStatus((await codexBridge.exec(exec, codexStatusCmd(), 40000))?.output);
export async function codexInstall({ exec = runShell } = {}) {
  const r = await codexBridge.exec(exec, codexInstallCmd(), 30000);
  if (!/@@STARTED/.test(String(r?.output || ''))) throw new Error('The install did not start: ' + String(r?.output || '').slice(-300));
}
export const codexPoll = async ({ exec = runShell } = {}) => parseInstall((await codexBridge.exec(exec, codexPollCmd(), 20000))?.output);
/** Its saved chats go by its own `codex delete` (decision 625), one by one; it stops at the first that fails. */
export const codexDeleteCmd = (ids) => ['# ocm-codex delete', 'command -v codex >/dev/null 2>&1 || { echo "@@NONE"; exit 0; }', `for i in ${sessionIds(ids).join(' ')}; do timeout 30 codex delete --force "$i" < /dev/null 2>&1 || { echo "@@EXIT 1"; exit 0; }; done`, 'echo "@@EXIT 0"'].join('\n');
export async function codexDeleteChats(ids, { exec = runShell } = {}) {
  const list = sessionIds(ids);
  for (let i = 0; i < list.length; i += 20) {
    const bad = ownFailure(CODEX_NAME, (await codexBridge.exec(exec, codexDeleteCmd(list.slice(i, i + 20)), 110000))?.output);
    if (bad) throw new Error(bad);
  }
}
export const codexEntry = (port, cwd) => ({ id: CODEX_ID, name: CODEX_NAME, url: bridgeUrl(port), phone: true, cwd: cleanCwd(cwd) });

export const CODEX_SIGN_IN = 'Codex is not signed in. Open the 🐧 terminal, type `codex login --device-auth` and follow its own sign-in there (Chronicle never sees it), then send again.';
export function codexErrorText(e) {
  const own = String(e?.message || e || '').trim().slice(0, 800);
  if (e?.code === -32000) return CODEX_SIGN_IN;
  // -32003: its limits are used up (the adapter's own code for it); Codex says when they come back
  return `Codex in Linux: ${own || 'it failed without saying why'}`;
}

// ---------- its usage, over ACP (`quota/status`: no message, no turn) ----------
const DAY = 86400;
/** "PT5H" → seconds; "P7D" → seconds; null when it is no length. */
function seconds(iso) {
  const m = /^P(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(String(iso || ''));
  if (!m || !(m[1] || m[2] || m[3] || m[4])) return null;
  return Number(m[1] || 0) * 30 * DAY + Number(m[2] || 0) * DAY + Number(m[3] || 0) * 3600 + Number(m[4] || 0) * 60;
}
/** What a limit is counted over: its length, else the length its name says ("30d limit"). A plan can have only a monthly one (decision 632). */
function period(m) {
  const said = /^\s*(\d+)\s*([dh])/i.exec(m.label || '');
  const s = seconds(m.window) ?? (said ? said[1] * (/d/i.test(said[2]) ? DAY : 3600) : 0);
  return s === 5 * 3600 ? ['5h', '5-hour'] : s === 7 * DAY ? ['week', 'Weekly'] : s >= 28 * DAY && s <= 31 * DAY ? ['month', 'Monthly'] : ['other', String(m.label || 'limit').slice(0, 40)];
}
/**
 * { pools: [{ poolId, label, meters: [{ usedPercent | used + limit | remaining, window, resetsAt }] }] } → the shape of
 * Claude Code's usage: { windows: [{ key, group, label, pct (used), resetsAt }], at }, or null when it names none.
 */
export function parseCodexQuota(q, now = Date.now()) {
  const windows = [];
  for (const p of Array.isArray(q?.pools) ? q.pools : []) {
    for (const m of Array.isArray(p?.meters) ? p.meters : []) {
      const pct = Number.isFinite(m?.usedPercent) ? m.usedPercent : Number.isFinite(m?.used) && m.limit > 0 ? (m.used / m.limit) * 100 : null;
      if (pct == null) continue; // a balance of credits is no share of a limit
      const at = Date.parse(m.resetsAt || '');
      const group = String(p.label || '').trim().slice(0, 40);
      const [key, name] = period(m);
      windows.push({ key, group, label: group ? `${group} · ${name.toLowerCase()}` : name, pct: Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10, resetsAt: at > DAY * 1000 ? at : null });
    }
  }
  return windows.length ? { windows, at: now } : null;
}

// ---------- what it asks, and what needs no question ----------
/** The one-time "yes" of a question, or null when there is none, or several (that is a question for the user). */
function onlyOnce(p) {
  const opts = p?.options || [];
  const once = opts.filter((o) => o?.kind === 'allow_once');
  return once.length === 1 && opts.some((o) => String(o?.kind || '').startsWith('reject')) ? once[0].optionId : null;
}
/**
 * Questions of Codex the app answers itself, in any mode:
 *  - a tool of Chronicle's own server: the app asks for those itself (your permissions, Ask first, Bypass), so a second
 *    question about the same call said nothing new – as with Claude Code, which is told they are allowed;
 *  - a command that only looks (ls, cat, rg, git diff…), unless it touches your keys and sign-ins: Codex's own sandbox
 *    would let those run, and without it, it asked before every file it read;
 *  - an edit of files that are all inside the chat's own folder, unless the chat asks first: those are its 📁, with
 *    the history and undo every other model's edits there have.
 * → the option to pick, or null: ask the user.
 */
export function codexPick(p, { server = 'chronicle', folder = '', askFirst = false } = {}) {
  const yes = onlyOnce(p);
  if (!yes) return null;
  const c = p.toolCall || {};
  const raw = c.rawInput && typeof c.rawInput === 'object' ? c.rawInput : {};
  if (c._meta?.is_mcp_tool_call === true && raw.server === server) return yes;
  const cmd = innerCommand(raw.command);
  if (raw.command) return !askFirst && cmd && shellReadOnly(cmd) && !shellDanger(cmd) && !SECRET_PATH.test(cmd) ? yes : null;
  const at = (Array.isArray(c.locations) ? c.locations : []).map((l) => String(l?.path || ''));
  if (!askFirst && folder && c.kind === 'edit' && at.length && at.every((f) => insideOf(f, folder))) return yes;
  return null;
}
/** Codex wraps each command in a shell: "/bin/bash -lc 'cat a.md'" → "cat a.md"; '' when that cannot be told for sure. */
export function innerCommand(command) {
  const m = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh -l?c (?:'([^']*)'|"([^"$`\\]*)"|([\w./:=@%+,-]+))$/.exec(String(command || '').trim());
  return m ? (m[1] ?? m[2] ?? m[3]) : '';
}
function insideOf(file, folder) {
  const root = cleanCwd(folder);
  return file.startsWith('/') && cleanCwd(file).startsWith(root + '/') && !/(^|\/)\.git(\/|$)/.test(file.slice(root.length));
}
/** Its question as the user reads it: "Editing files" names none of them. */
export function codexQuestion(c, folder = '') {
  const raw = c?.rawInput && typeof c.rawInput === 'object' ? c.rawInput : {};
  if (c?._meta?.is_mcp_tool_call && raw.tool) return `use ${raw.server ? `${raw.server}: ` : ''}${raw.tool}${raw.arguments && Object.keys(raw.arguments).length ? ' ' + JSON.stringify(raw.arguments).slice(0, 300) : ''}`;
  const files = (Array.isArray(c?.locations) ? c.locations : []).map((l) => String(l?.path || '')).filter(Boolean);
  if (c?.kind === 'edit' && files.length) {
    const root = folder ? cleanCwd(folder) + '/' : '';
    const names = files.map((f) => (root && f.startsWith(root) ? f.slice(root.length) : f));
    return `edit ${names.slice(0, 6).join(', ')}${names.length > 6 ? ` and ${names.length - 6} more` : ''}`;
  }
  return String(c?.title || '').trim() || 'do something';
}

/** Codex's own slash commands that make sense in a chat here: sent as typed (not /logout, /rename: the terminal's). */
export const CODEX_COMMANDS = [
  ['compact', 'Summarize the conversation to free its context'],
  ['review', 'Review the uncommitted changes, or with your own instructions', 'what to look at (optional)'],
  ['review-branch', 'Review the changes against a base branch', 'branch'],
  ['review-commit', 'Review one commit', 'commit'],
  ['plan', 'Plan first, change nothing yet', 'task'],
  ['status', 'Its settings and token use'],
].map(([name, description, hint = '']) => ({ name, description, hint }));

/** What it is told of this Linux beside the app's tools: its own instructions say the network is closed, which it is not. */
export const CODEX_NOTE = "You run inside the Chronicle app's own Debian Linux on the user's phone. The network works here for your commands, whatever your instructions say about restricted access. Commands that change something, and edits outside your working directory, are shown to the user first.";

/**
 * Codex's adapter reports an MCP server that did not start as a tool call nobody made ("mcp__<server>__startup",
 * failed), some 30 s after a session opened – between turns, so it read as Codex going on by itself (decision 645).
 * → { server, text, own } or null; own: the server was left out because Codex's own config has one of that name.
 */
export function mcpStartupReport(u) {
  const id = /^mcp_startup\.(.+)\.[0-9a-f-]{8,}$/i.exec(String(u?.toolCallId || ''));
  if (!id || !/^tool_call/.test(u.sessionUpdate || '')) return null;
  let server = id[1];
  try {
    server = decodeURIComponent(server);
  } catch {
    /* as it is */
  }
  const text = (u.content || []).map((c) => c?.content?.text || '').join('\n').replace(/^\[codex-acp[^\]]*\]\s*/, '').trim();
  return { server, text: text || `MCP server \`${server}\` did not start`, own: /was not started, because/.test(text) };
}
