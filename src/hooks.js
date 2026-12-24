// Hooks, as in Claude Code: your own shell commands that run at fixed points of the agent loop, in the chat's Linux
// (with /workspace mounted). They make rules the model cannot forget: format after every edit, refuse a dangerous
// command, run the tests before the agent may say it is done.
//   pre_tool  – before a tool runs.   exit 2 = the call is blocked and the output tells the agent why.
//   post_tool – after a tool ran.     Any output (or a non-zero exit) is added to the tool's result.
//   stop      – when the agent would end its reply. exit 2 = it is told the output and must carry on (at most 3 times).
//   prompt    – when you send a message. Its output is given to the agent as context for that message.
// Any other non-zero exit is reported but does not block. The hook sees CHRONICLE_EVENT, TOOL_NAME, TOOL_ARGS (JSON)
// and TOOL_RESULT (first 4000 chars) as environment variables, and the shell starts in /workspace. TOOL_ARGS_FILE is a
// file with the same JSON: a program can take about 128 KB in one variable, so arguments longer than that (a big
// write_file) are in the file and in the shell's own $TOOL_ARGS. A pre_tool hook that could not run a program because
// of that blocks the call: it could not check it (decision 602).

export const HOOK_EVENTS = [
  ['pre_tool', 'Before a tool runs'],
  ['post_tool', 'After a tool ran'],
  ['stop', 'When the reply would end'],
  ['prompt', 'When you send a message'],
];

export const newHook = () => ({ id: 'hk_' + Math.random().toString(36).slice(2, 10), name: '', event: 'post_tool', matcher: '', command: '', timeout: 60, enabled: true });

/**
 * The enabled hooks for an event; tool events also filter on the tool name (matcher: a regex, empty = every tool).
 * toolName may be a list: a call known under two names (ask_model, which is asked about as delegate – decision 608).
 */
/** The tool filter as a pattern; '*' is every tool, as in Claude Code; null when it cannot be read (the card says so, decision 650). */
export function matcherOf(text) {
  if (/^\s*\*?\s*$/.test(text || '')) return /^/;
  try {
    return new RegExp(`^(?:${text})$`);
  } catch {
    return null;
  }
}
export function hooksFor(list, event, toolName = '') {
  return (list || []).filter((h) => {
    if (!h || h.enabled === false || h.event !== event || !String(h.command || '').trim()) return false;
    if (!/tool/.test(event)) return true;
    const re = matcherOf(h.matcher);
    return !!re && [].concat(toolName).some((n) => re.test(n));
  });
}

const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

const LONG_ARGS = 100000; // bytes; Linux refuses to start a program with a variable over 128 KB
/**
 * The command as run: variables exported first, then cd /workspace (when there is one). All of it in a subshell, as it
 * shares the chat's shell: an `exit 2` there closed that shell, its cd and variables stayed behind, and a TOOL_ARGS over
 * 128 KB made every later command of the chat fail (decision 602).
 */
export function hookScript(hook, { event, toolName = '', args = '', result = '' } = {}) {
  const env = { CHRONICLE_EVENT: event, TOOL_NAME: toolName, TOOL_ARGS: typeof args === 'string' ? args : JSON.stringify(args || {}), TOOL_RESULT: String(result || '').slice(0, 4000) };
  // too long to hand to a program: a hook that reads $TOOL_ARGS in the shell, or the file, still gets all of it. A
  // pre_tool hook that names neither may be a program that wants the variable: it is exported, the program does not start
  // (exit 126), and runHooks blocks the call
  const inShell = new TextEncoder().encode(env.TOOL_ARGS).length > LONG_ARGS && (event !== 'pre_tool' || /\$\{?TOOL_ARGS|TOOL_ARGS_FILE/.test(hook.command));
  const exports = Object.entries(env).map(([k, v]) => `${k === 'TOOL_ARGS' && inShell ? `unset ${k}; ` : 'export '}${k}=${q(v)}`).join('; ');
  const file = '(umask 077; printf %s "$TOOL_ARGS" > "$TOOL_ARGS_FILE")';
  return `( export TOOL_ARGS_FILE="/tmp/.chronicle-hook-$$"; ( ${exports}; ${file}; [ -d /workspace ] && cd /workspace; ${hook.command}\n); hook_exit=$?; rm -f "$TOOL_ARGS_FILE"; exit $hook_exit )`;
}

/**
 * Run hooks one after another. run(script, timeoutSeconds) → { exit, output }.
 * → { blocked: { hook, output } | null, notes: [text…] }
 */
export async function runHooks(list, info, run) {
  const notes = [];
  for (const h of list) {
    let r;
    try {
      r = await run(hookScript(h, info), Math.max(1, Math.min(600, Number(h.timeout) || 60)));
    } catch (e) {
      notes.push(`[hook "${h.name || h.command.slice(0, 30)}" could not run: ${e?.message || e}]`);
      continue;
    }
    const label = h.name || h.command.split('\n')[0].slice(0, 40);
    const out = String(r.output || '').trim().slice(-4000);
    if (r.exit === 2) return { blocked: { hook: label, output: out || '(no output)' }, notes };
    // 126: a program could not start – mostly "Argument list too long". Nothing was checked, so nothing is let through (decision 602)
    if (r.exit === 126 && info.event === 'pre_tool') return { blocked: { hook: label, output: `The hook could not check this call (exit 126)${out ? ': ' + out : ''}\nIf the arguments are long, the hook has to read them from the file $TOOL_ARGS_FILE instead of the variable TOOL_ARGS. A smaller call may pass.` }, notes };
    if (r.exit !== 0) notes.push(`[hook "${label}" exited ${r.exit}]${out ? '\n' + out : ''}`);
    else if (out && info.event !== 'pre_tool') notes.push(`[hook "${label}"]\n${out}`);
  }
  return { blocked: null, notes };
}

/** A tool's result after your post-tool hooks ran on it: what they printed, or their refusal, is added to its text. */
export async function withPostHooks(res, list, info, run) {
  const h = await runHooks(list, { event: 'post_tool', result: res.result, ...info }, run).catch((e) => ({ blocked: null, notes: [`[hooks could not run: ${e?.message || e}]`] }));
  const extra = [...h.notes, ...(h.blocked ? [`[hook "${h.blocked.hook}" exited 2 – treat this as a problem to fix]\n${h.blocked.output}`] : [])];
  return extra.length ? { ...res, result: `${res.result}\n\n${extra.join('\n\n')}` } : res;
}
