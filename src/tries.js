// /best (decision 615): one task done two or three times, each in a copy of the chat with files of its own, then side by
// side with "Take this one". Pure functions; app/tries-ui.js starts them, compares and takes over.
import { asksFirst } from './planmode.js';
import { argsOf } from './toolargs.js';

/** "/best 3 fix the test" → { n, task }, null when it is not /best. */
export function parseBest(text) {
  const m = /^\/best(?:\s+([\s\S]*))?$/i.exec(String(text || '').trim());
  if (!m) return null;
  const [, n, rest] = /^(?:([23])(?=\s|$)\s*)?([\s\S]*)$/.exec((m[1] || '').trim());
  return { n: n ? Number(n) : 0, task: rest.trim() };
}

/** Written under the task in each copy. */
export const attemptNote = (i, n) =>
  `[From the Chronicle app: this is attempt ${i} of ${n} at this task, each in its own copy of the chat and its files. The user compares them afterwards and takes one. Do the whole task your own way, and check it. Work only in this chat's files (/workspace): what reaches further – pushing, publishing, the phone folder, the user's PC, their settings, memories or other chats – is blocked here, because it would happen once for each attempt. Say at the end in a few lines what you did differently from the obvious way, if anything, and what is left.]`;

// what an attempt may change: its own files, and the programs in the app's Linux (shared by all chats, as ever)
const INSIDE = new Set(['write_file', 'edit_file', 'apply_patch', 'delete_file', 'move_file', 'run_python', 'run_script', 'shell', 'shell_job', 'ralph_loop', 'phone_import', 'pc_import']);
// not a "change" to plan mode, but not something to do two or three times
const NEVER = new Set(['memory', 'calendar', 'phone_control', 'make_image', 'show_image', 'schedule_task', 'start_chat', 'claude_code', 'antigravity', 'codex']);
// between the program and its order: options, each with a value or without, also one in quotes
const WORD = String.raw`(?:"[^"]*"|'[^']*'|[^\s"';&|])`;
const OPTS = String.raw`(?:-${WORD}*\s+(?:(?!-)${WORD}+\s+)?)*?`;
const SENDS = new RegExp(String.raw`\bgit\s+${OPTS}push\b|\bgh\s+${OPTS}(?:pr|release|issue|repo|workflow|api|gist)\b|\b(?:npm|pnpm|yarn|cargo|twine|docker)\s+${OPTS}(?:publish|upload|push)\b`);
const PHONE = /(?:^|[\s"'=:(<>])\/(?:sdcard|storage|mnt\/(?:sdcard|media_rw))(?![\w-])/; // the phone's own files, for a shell that sees them
const reaches = (cmd) => ((c) => SENDS.test(c) || PHONE.test(c))(String(cmd || '').replace(/\\\r?\n/g, ' '));

export const ATTEMPT_REFUSAL =
  'Not run: this is one of several attempts at a task, and each works only in its own copy of the files. Leave this step out and say what is left to do; the user can ask for it once they have taken an attempt.';
/** Why this call may not run in an attempt, or ''. said: the words for it, where it is not an attempt (a helper with files of its own, decision 618) */
export function outsideAttempt(name, args, said = '') {
  const n = String(name || '');
  const a = argsOf(args);
  const no = said || ATTEMPT_REFUSAL;
  if (n === 'shell' && reaches(a.command)) return no;
  if (n === 'shell_job' && reaches(a.text)) return no;
  if (NEVER.has(n)) return no;
  return !INSIDE.has(n) && !n.startsWith('tool_') && asksFirst(n, args) ? no : '';
}

/** Is the reply being made here an attempt's? (its task is the last thing the user said there – a message of your own ends it) */
export const inAttempt = (conv) => !!conv?.messages?.findLast((m) => m.role === 'user' && !m.fromApp && !m.scheduled)?.attempt;

export const sameFile = (a, b) => {
  if (!a || !b) return !a && !b;
  return a === b || (a.data.byteLength === b.data.byteLength && !!a.exec === !!b.exec && a.data.every((x, i) => x === b.data[i]));
};

/** Files an attempt changed that were changed here too since it began: taking it would write over that. */
export const clashes = (changes, files) => changes.filter((c) => !c.path.startsWith('.out/') && !sameFile(files[c.path] || null, c.before || null)).map((c) => c.path);

/** The messages an attempt added, as they come into the chat it was made for: the task as you wrote it, without undo points of the copy. */
export function attemptMessages(messages) {
  const at = messages.findLastIndex((m) => m.role === 'user' && m.attempt);
  if (at < 0) return [];
  return messages.slice(at).filter((m) => !m.streaming).map((m) => {
    const { attempt, checkpoint: _c, halted: _h, ...rest } = structuredClone(m);
    return attempt ? { ...rest, content: attempt.task } : rest;
  });
}

/** How much of a reply there is: a stopped one that went on afterwards is no longer the half-made one. */
export const sizeOf = (m) => String(m?.content || '').length + 1000000 * (m?.rounds?.length || 0);

/**
 * How an attempt stands: 'waiting' | 'working' | 'asks' | 'done' | 'failed'. was: how it ended, as noted then – all there
 * is to go by while its messages are not loaded (after a restart).
 */
export function attemptState(conv, { running = false, asking = false, stopped = false, loaded = true, was = '' } = {}) {
  if (asking) return 'asks';
  if (running) return 'working';
  if (!loaded) return was || 'waiting';
  const last = conv?.messages?.at(-1);
  if (!last || last.role === 'user') return 'waiting';
  // stopped by you, or cut off with the app: half made, and "Take this one" would bring half of its files
  return last.error || last.cut || stopped || (last.halted != null && last.halted === sizeOf(last)) ? 'failed' : 'done';
}
