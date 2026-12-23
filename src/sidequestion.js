// /btw: the small side chat (pure; app/btw.js shows it). See app/btw.js.
import { mcpReadOnly } from './mcphints.js';
import { isWriteCall } from './planmode.js';

const NOTE_START = '[A quick side question from the user – "by the way". Answer it briefly from the conversation above.';
const NOTE_END = 'This answer is not added to the chat; the work in progress (if any) carries on separately, so do not continue it here.]';
export const BTW_NOTE = `${NOTE_START} You cannot use tools now. ${NOTE_END}`;
/** With tools that only look (decision 615). */
export const BTW_TOOLS_NOTE = `${NOTE_START} Look things up first with the tools offered now when the conversation does not have the answer (the tools named earlier are not all there: only these). They only look: here you cannot write files, run commands that change something, or start work – say what would have to be done instead. ${NOTE_END}`;
const AGAIN = '[Next side question, beside the chat as before:]';

// What the side chat may use (decision 615): the tools plan mode lets through because they only look. Left out of
// those: what steers the chat itself (its to-do list, goal, questions, helpers), shows something under a reply that is
// not there, or reads the user's own data (messages, contacts, place) – a side question has no need of it.
const SIDE_TOOLS = new Set([
  'web_search', 'fetch_url', 'screenshot_page',
  'list_files', 'read_file', 'grep_files', 'glob_files', 'find_symbol', 'repo_map', 'view_images',
  'shell', 'shell_job',
  'search_chats', 'read_chat', 'use_skill', 'doctor', 'picture_settings',
  'list_personas', 'read_persona', 'read_lorebook', 'read_stage', 'list_mods', 'read_mod',
  'phone_list', 'phone_read', 'pc_list', 'pc_search', 'pc_read',
]);
export const sideMayUse = (name) => SIDE_TOOLS.has(name) || mcpReadOnly(name);
/** The tool definitions it is offered, out of the chat's own. */
export const sideToolDefs = (defs) => (defs || []).filter((d) => sideMayUse(d.function?.name));
/** Why one call may not run, or '' (plan mode's own test: `rm` in the shell is a change, `ls` is not). */
export const sideRefusal = (name, args) =>
  !sideMayUse(name) ? `${name} is not available in a side question.` : isWriteCall(name, args) ? `Not run: a side question only looks, and this ${name} call changes something. Say what would have to be done; the user can ask for it in the chat.` : '';

/** The request: the chat as the next reply would see it, tool calls written out as text, then the side chat so far. */
export function btwMessages(history, question, { before = [], tools = false } = {}) {
  const out = [];
  const names = new Map();
  for (const m of history) {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      for (const c of m.tool_calls) names.set(c.id, c.function?.name || 'tool');
      const calls = m.tool_calls.map((c) => `[called ${c.function?.name} ${String(c.function?.arguments || '').slice(0, 300)}]`).join('\n');
      out.push({ role: 'assistant', content: [m.content, calls].filter((x) => x && x !== '(working)').join('\n') || '(working)' });
    } else if (m.role === 'tool') out.push({ role: 'user', content: `[result of ${names.get(m.tool_call_id) || 'a tool'}]\n${String(m.content || '').slice(0, 3000)}` });
    else {
      const { role, content } = m; // reasoning fields and the like are left out
      out.push({ role, content });
    }
  }
  const note = tools ? BTW_TOOLS_NOTE : BTW_NOTE;
  // the note stands once, at the first question: a follow-up then only adds to the end (the prompt cache keeps the rest)
  [...before, { q: question }].forEach((x, i) => {
    out.push({ role: 'user', content: `${i ? AGAIN : note}\n\n${x.q}` });
    if (x.a) out.push({ role: 'assistant', content: x.a });
  });
  return out;
}

/** One question with its answer as it is quoted into the message box, or '' when it has no answer. */
export const sideQuote = ({ shown, q, a }) => (a?.trim() ? `Side question: ${String(shown || q).trim()}\n\nAnswer: ${a.trim()}` : '');
/** The side chat as messages of a chat of its own. */
export const sideAsMessages = (thread, { model, personaId, at = Date.now() } = {}) =>
  thread.filter((x) => x.a?.trim()).flatMap((x, i) => [
    { role: 'user', content: x.q, at: at + i * 2 },
    { role: 'assistant', content: x.a, model, personaId, at: at + i * 2 + 1 },
  ]);
