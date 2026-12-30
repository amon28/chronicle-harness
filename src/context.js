// Keeping a long agent chat inside the model's context without losing what matters:
//  - spill: a huge tool result is saved in full to .out/ and the model gets its start and end plus where the rest is;
//  - prune: old tool results (already acted on) are cut to a short head when they are sent again;
//  - search_chats / read_chat: the assistant can look things up in your earlier chats.
// Pure functions here; tools.js and engine.js wire them in.
import { keyArg } from './foldcontext.js';
import { errorLines } from './errorlines.js';
import { searchPattern, wordStart } from './foldtext.js';

export const SPILL_AT = 16000; // a result longer than this is spilled
export const SPILL_KEEP = 12 * 1024; // what the model still sees of it (start + end)
export const SPILL_DIR = '.out';
export const SPILL_FILES = 30; // older spills are deleted

/** Where the full text of a cut result is. trimResult finds the path by these words and ccSpillHint (cctools.js) the advice. */
export const savedNote = (chars, path) => `The full output (${chars} chars) is saved in ${path} – read parts of it with read_file (start_line / offset) or search it with grep_files (path ".out") instead of running this again.`;

/** → { text, spilled } – the head and tail of a long result, with a pointer to the full file. */
export function spillText(full, path) {
  if (full.length <= SPILL_AT) return { text: full, spilled: false };
  const head = Math.floor(SPILL_KEEP * 0.7);
  const tail = SPILL_KEEP - head;
  const cutHead = full.lastIndexOf('\n', head) > head * 0.8 ? full.lastIndexOf('\n', head) : head;
  const cutTail = full.indexOf('\n', full.length - tail) > 0 && full.indexOf('\n', full.length - tail) < full.length - tail * 0.8 ? full.indexOf('\n', full.length - tail) + 1 : full.length - tail;
  const where = path ? savedNote(full.length, path) : `${full.length - (cutHead + full.length - cutTail)} chars were left out.`;
  return { text: `${full.slice(0, cutHead)}\n\n… [${full.length - cutHead - (full.length - cutTail)} chars not shown. ${where}] …\n\n${full.slice(cutTail)}`, spilled: !!path };
}

/**
 * A long skill's sections with their lines in the saved copy (decision 580): the model gets the start and end of it, and
 * without this it never learned that the part it needed was in the middle.
 */
export function sectionList(full, path) {
  let code = false;
  const heads = [];
  full.split('\n').forEach((l, i) => {
    if (/^\s*```/.test(l)) code = !code;
    else if (!code && /^##? \S/.test(l)) heads.push(`${i + 1}: ${l.replace(/^#+ /, '').slice(0, 80)}`);
  });
  if (heads.length < 2) return '';
  return `\n\n[This skill is long and its middle is not shown above. Its sections, by line in ${path}: ${heads.slice(0, 60).join(' · ')}. Read the ones that matter for this task with read_file (start_line, end_line) before you go on.]`;
}

export const spillName = (tool, now = Date.now()) => {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `${SPILL_DIR}/${tool.replace(/[^\w-]+/g, '_').slice(0, 30)}-${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${Math.random().toString(36).slice(2, 5)}.txt`;
};

/**
 * Spill files beyond the newest SPILL_FILES: → paths to delete. Newest by the file's time (mtimeOf(path)): the name
 * starts with the tool, so sorting names kept 30 old shell-… files and deleted a list_files-… result the moment it
 * was written - while the model was being told to read it. Names decide only between files of the same time.
 */
export const oldSpills = (paths, mtimeOf = () => 0, now = Date.now()) =>
  paths
    // a helper's version that was put aside (decision 618) is the only copy there is: it stays for a week
    .filter((p) => p.startsWith(SPILL_DIR + '/') && !(p.startsWith(SPILL_DIR + '/helper-') && now - (mtimeOf(p) || 0) < 7 * 864e5))
    .sort((a, b) => (mtimeOf(b) || 0) - (mtimeOf(a) || 0) || (a < b ? 1 : a > b ? -1 : 0))
    .slice(SPILL_FILES);

// ---------- pruning ----------
export const PRUNE_OVER = 1500; // results shorter than this are kept as they are
export const KEEP_ROUNDS = 8; // the newest rounds of the reply being written are always sent in full
export const PRUNE_STEP = 10; // rounds are trimmed ten at a time, so the start of the prompt (and the provider's cache) stays the same between steps

const TRIM_HEAD = 300;
const TRIM_TAIL = 150;
const TRIM_ERRORS = 3;
// where the app saved the full text (savedNote), said in lines of its own: a path that merely stands in an output is not it
const SAVED = /^(?:… \[\d+ chars not shown\. |\[)The full output \(\d+ chars\) is saved in (\.out\/[\w-]+\.txt) /gm;

/** A trimmed old result: the head, up to 3 error-like lines from the middle, the tail, and a note (with where the full text is saved). Deterministic; body <= ~900 chars. */
// the same old results are trimmed again for every request and on every chat opened: each one once (decision 258). Keyed
// by the result text itself (the chat holds it anyway); a few thousand kept.
const trimmed = new Map();
const TRIM_KEEP = 4000;
export function trimResult(text) {
  const s = String(text ?? '');
  if (s.length <= PRUNE_OVER) return s;
  const hit = trimmed.get(s);
  if (hit !== undefined) return hit;
  const out = trimNow(s);
  if (trimmed.size >= TRIM_KEEP) trimmed.delete(trimmed.keys().next().value);
  trimmed.set(s, out);
  return out;
}
function trimNow(s) {
  const evidence = (s.match(/\[surface=[^\]]*\]\s*$/) || [''])[0];
  const body = s.slice(0, s.length - evidence.length).trimEnd();
  const h = body.slice(0, TRIM_HEAD);
  const nl = h.lastIndexOf('\n');
  const head = nl > TRIM_HEAD * 0.6 ? h.slice(0, nl) : h;
  const tailStart = Math.max(head.length, body.length - TRIM_TAIL);
  const tail = body.slice(tailStart).trimStart();
  const errors = errorLines(body.slice(head.length, tailStart), TRIM_ERRORS);
  const saved = [...new Set([...body.matchAll(SAVED)].map((m) => m[1]))].slice(0, 2); // only the newest SPILL_FILES are kept: it may be gone
  const parts = [head];
  if (errors.length) parts.push('…', ...errors);
  if (tail) parts.push('…', tail);
  return `${parts.join('\n')}\n… [older tool result trimmed: ${s.length} chars – you already used it; ${saved.length ? `the full output is in ${saved.join(' and ')}, if it is still there: look there with read_file or grep_files before you run this again` : 'call the tool again (or read the file) if you need the details'}]${evidence ? '\n' + evidence : ''}`;
}

/** How many of the current reply's rounds get trimmed results (0 while the reply is short). */
export const roundsToTrim = (n) => Math.max(0, Math.floor((n - KEEP_ROUNDS) / PRUNE_STEP) * PRUNE_STEP);

/**
 * Whether a reply's own old results go short: while it is written, and – `keep` – also once it is finished, the same ones
 * as in its last request. They used to come back in full in the next message, so the provider's cache ended at the first
 * of them, and a turn or two later they were trimmed again.
 */
export const trimsItself = (m, keep) => !!(m.streaming || keep) && !!m.rounds?.length;

/** What the system prompt says of the workspace: the same with and without files in it (the first file written changed it). */
export const FILES_LINE = '- Files from earlier in this chat, or attached by the user, may already be in the workspace: list_files shows them.';

/**
 * The index from which messages keep their tool results in full: at least the last `turns` user messages. The line
 * moves in steps of `step` user turns, not at every one (decision 199): moving it trims older results, which changes
 * the prompt from there on and costs the provider's cache – so it is done in batches, a few turns at a time.
 */
export function pruneBoundary(messages, turns = 2, step = 3) {
  const users = [];
  messages.forEach((m, i) => m.role === 'user' && users.push(i));
  const k = users.length - turns;
  if (k <= 0) return 0;
  return users[Math.floor(k / step) * step] ?? 0;
}

// ---------- your earlier chats ----------
const words = (q) => [...new Set(String(q || '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}_.-]{2,}/gu) || [])];
const textOfMsg = (m) => [m.content || '', ...(m.rounds || []).map((r) => r.content || '')].join('\n');

/** → [{ id, title, at, score, snippet }] best first. convs: [{ id, title, messages, updatedAt }]. */
export function searchChats(convs, query, { exclude = null, max = 8, since = 0, before = 0 } = {}) {
  const terms = words(query);
  if (!terms.length) return [];
  // a word matches where a word starts (decision 270): "cat" no longer finds every "locate" and "education", while
  // "plan" still finds "planning"
  // (“cafe” finds “Café” and the other way round: decision 744)
  const res = terms.map((w) => searchPattern(w));
  const pos = (t, k) => wordStart(t, res[k]);
  const has = (t, k) => pos(t, k) >= 0;
  const inRange = (t) => (!since || t >= since) && (!before || t < before);
  const out = [];
  for (const c of convs) {
    if (c.id === exclude || !c.messages?.length) continue;
    const title = String(c.title || '');
    const msgs = c.messages.filter((m) => !m.hidden && (!(since || before) || inRange(m.at || c.updatedAt || 0)));
    if (!msgs.length) continue;
    let score = 0;
    let best = { n: 0, text: '', at: 0 };
    const said = new Set(); // the words its messages have
    for (const m of msgs) {
      const t = textOfMsg(m);
      if (!t) continue;
      const n = terms.reduce((k, _, i) => k + (has(t, i) ? (said.add(i), 1) : 0), 0);
      if (!n) continue;
      score += n;
      if (n > best.n) best = { n, text: t, at: m.at || 0 };
    }
    score += terms.reduce((k, _, i) => k + (has(title, i) ? 3 : 0), 0);
    if (!score) continue;
    const all = terms.every((_, i) => has(title, i) || said.has(i));
    let snippet = '';
    if (best.text) {
      const at = Math.max(0, Math.min(...terms.map((_, i) => pos(best.text, i)).filter((i) => i >= 0)) - 80);
      snippet = (at ? '…' : '') + best.text.slice(at, at + 240).replace(/\s+/g, ' ').trim() + (best.text.length > at + 240 ? '…' : '');
    }
    out.push({ id: c.id, title: c.title || 'Untitled chat', at: best.at || c.updatedAt || c.messages.at(-1)?.at || 0, score: score + (all ? 10 : 0), snippet });
  }
  return out.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, max);
}

/**
 * A chat as text for the assistant: its summary (if compacted) and the messages, from `from`. `upto` stops before
 * that message (the part of this chat that was compacted); `detail` adds each tool call with its argument and result.
 */
export function chatTranscript(c, { from = 0, maxChars = 12000, upto = null, detail = false } = {}) {
  const lines = [];
  if (c.summary?.text && from === 0 && upto == null) lines.push(`[Summary of the earlier part]\n${c.summary.text}\n`);
  const all = c.messages || [];
  const msgs = upto == null ? all : all.slice(0, upto);
  let i = Math.max(0, from);
  let size = lines.join('\n').length;
  for (; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.hidden) continue; // you hid it from the AI (its number stays, so the others keep theirs)
    const tools = (m.rounds || []).flatMap((r) => r.calls.map((x) => x.name)).join(', ');
    const steps = detail ? (m.rounds || []).flatMap((r) => r.calls.map((x) => `\n  [${x.name} ${keyArg(x.name, x.arguments).slice(0, 160)}] ${x.status === 'error' ? 'FAILED: ' : '→ '}${String(x.result ?? '').replace(/\s+/g, ' ').trim().slice(0, 600)}`)).join('') : '';
    const line = `#${i} ${m.role === 'user' ? 'User' : 'Assistant'}${tools && !detail ? ` [used ${tools}]` : ''}: ${textOfMsg(m).trim()}${steps}`;
    if (size + line.length > maxChars && lines.length) break;
    lines.push(line.length > maxChars ? line.slice(0, maxChars) + '…' : line);
    size += line.length + 1;
  }
  const more = i < msgs.length ? `\n… [${msgs.length - i} more messages – read_chat with from=${i}]` : '';
  return lines.join('\n') + more;
}

/**
 * Tool turns written out as text, for a request sent without tools (the wrap-up at the step limit): some providers
 * refuse assistant tool_calls and role:'tool' messages when no tools are offered. Also for a provider that refuses
 * them (decision 408). The model's own turns keep only what it said (decision 445): a call written out in them – as
 * "→ make_image({…})" was – is what a model then copies, a long chat full of them ends with its calls written as text
 * instead of made. The call goes with its result, in the note after it; a turn that said nothing is left out.
 */
export function flattenToolTurns(messages = []) {
  const calls = new Map();
  const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p.type === 'text' ? p.text : '')).join('\n') : '');
  const out = [];
  let flattened = false;
  for (const m of messages) {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      m.tool_calls.forEach((c) => calls.set(c.id, c.function || {}));
      const { tool_calls: _t, ...rest } = m;
      const said = text(m.content).trim();
      if (said && said !== '(working)') out.push({ ...rest, content: said });
    } else if (m.role === 'tool') {
      const c = calls.get(m.tool_call_id);
      const args = String(c?.arguments || '').trim();
      const how = c ? `your ${c.name} call${args && args !== '{}' ? ` with ${args.length > 400 ? args.slice(0, 400) + '…' : args}` : ''}` : 'a tool';
      // decision 535: said to come from the app – Muse Ember took each result as the user writing again and greeted
      // them and restated its plan at every step; the results of one step go together, as one message
      const piece = `[Result of ${how} – from the app, not a message from the user]\n${text(m.content)}`;
      const prev = out.at(-1);
      if (prev?.flatResult) prev.content += `\n\n${piece}`;
      else out.push({ role: 'user', content: piece, flatResult: true });
      flattened = true;
    } else out.push(m);
  }
  for (const m of out) delete m.flatResult;
  // …and the model is told once what those messages are (at the end of the system prompt, when there is one)
  const sys = out[0]?.role === 'system' && typeof out[0].content === 'string' ? out[0] : null;
  if (flattened && sys && !sys.content.includes(FLAT_NOTE)) out[0] = { ...sys, content: `${sys.content}\n\n${FLAT_NOTE}` };
  return out;
}
/** What a model whose tool results come as text is told about them (decision 535). */
export const FLAT_NOTE = 'Tool results come back to you as user messages that begin with "[Result of your … call – from the app, not a message from the user]". They are not the user writing: carry on with the task from where you were – do not greet the user again or restate your plan.';

/**
 * Calls a model wrote out as text in its reply – "→ name({json})", the form tool turns were once written in (decision
 * 445) – for tools it was offered. → { calls: [{ name, arguments }], rest: the text without them }
 */
export function textToolCalls(content, names = []) {
  const s = String(content || '');
  const calls = [];
  const cut = [];
  const re = /(?:→|->)\s*([A-Za-z_][\w.-]{0,63})\(\s*\{/g;
  let m;
  while ((m = re.exec(s))) {
    if (!names.includes(m[1])) continue;
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let str = false;
    let end = -1;
    for (let i = open; i < s.length; i++) {
      const ch = s[i];
      if (str) {
        if (ch === '\\') i++;
        else if (ch === '"') str = false;
      } else if (ch === '"') str = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) break;
    const close = /^\s*\)/.exec(s.slice(end + 1));
    if (!close) continue;
    let args;
    try {
      args = JSON.parse(s.slice(open, end + 1));
    } catch {
      continue;
    }
    calls.push({ name: m[1], arguments: JSON.stringify(args) });
    cut.push([m.index, end + 1 + close[0].length]);
    re.lastIndex = end + 1;
  }
  let rest = s;
  for (const [a, b] of cut.reverse()) rest = rest.slice(0, a) + rest.slice(b);
  return { calls, rest: rest.replace(/\n{3,}/g, '\n\n').trim() };
}

/**
 * A provider that refused the tool turns themselves (decision 408): SubQ Savant through a gateway answered "HTTP 400 –
 * Upstream request failed: [validation_error] Validation failed: input/4/output: must be string; … must be array" to a
 * role:'tool' message whose content was a string. The request is sent again with the tool turns written out as text
 * (flattenToolTurns), and the model is remembered for a week (FLAT_TOOLS_MS) so the next steps do not hit it again.
 */
export const toolTurnsRefused = (err) => {
  const t = String(err?.message || err || '');
  return /\b400\b|validation/i.test(t) && /\b(input|messages)\/\d+\/(output|tool_call_id|call_id|tool_calls)\b|function_call_output/i.test(t);
};
export const FLAT_TOOLS_MS = 7 * 24 * 3600 * 1000;

/** A provider that refused the reasoning sent back on an assistant turn (decision 444): a 400 that names it. */
export const reasoningEchoRefused = (err) => {
  const t = String(err?.message || err || '');
  return /\b(400|422)\b|invalid|unsupported|unrecognized|not permitted|extra (inputs|fields)/i.test(t) && /reasoning|encrypted[ _]content/i.test(t); // (612: OpenAI says "the encrypted content … could not be verified")
};
/** Whether this model refused its reasoning back less than a week ago. */
export const reasoningBackRefused = (settings, model, now = Date.now()) => now - (settings?.noReasoningBack?.[model] || 0) < FLAT_TOOLS_MS;
/** The messages without reasoning on the assistant turns. */
export const hasReasoningBack = (m) => m?.role === 'assistant' && (m.reasoning_content != null || m.reasoning != null || m.oaiReasoning != null);
export const withoutReasoning = (messages = []) => messages.map((m) => (hasReasoningBack(m) ? (({ reasoning_content: _a, reasoning: _b, oaiReasoning: _c, ...rest }) => rest)(m) : m));
/** Whether this model's tool turns go as text: it refused them less than a week ago. */
export const flatToolsFor = (settings, model, now = Date.now()) => now - (settings?.flatToolTurns?.[model] || 0) < FLAT_TOOLS_MS;

/** The note for the last request at the step limit: say where things stand, no more tools. */
export const wrapUpNote = (steps, goal = false, spent = '') =>
  `[Chronicle: ${spent ? `this reply has used ${spent}, the most the user set for one reply` : `you have used all ${steps} tool steps`}${goal ? ' for this stretch of the goal' : ''} – no more tools in this reply. In a few short lines tell the user: what is done (with the files or results), what is left, and the next step. Do not apologise or repeat the work.]`;
