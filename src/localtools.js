// Tools for the phone's own models (decision 299). LiteRT-LM and llama.cpp take plain chat turns, not tool definitions,
// so the app does what a server's chat template would: it lists a few tools in the instructions, reads
// <tool_call>{json}</tool_call> out of the reply (Qwen's own format; Gemma follows it from the instructions), and gives
// results back as <tool_response> turns. A 2–4B model with a 4–8K chat cannot carry the cloud set (3–8K tokens), so it
// gets a small one, described in a line each.

/** The tools a phone model gets, when they are on in the chat – the ones a small model uses well. */
export const PHONE_TOOLS = ['web_search', 'fetch_url', 'list_files', 'read_file', 'write_file', 'edit_file', 'memory', 'make_image'];

const firstSentence = (s) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  const m = /^(.{20,}?[.!?])\s/.exec(t + ' ');
  return (m ? m[1] : t).slice(0, 160);
};
function slimParam(p) {
  const out = { type: p.type || 'string' };
  if (p.enum) out.enum = p.enum;
  if (p.items) out.items = { type: p.items.type || 'string' };
  if (p.description && p.description.length <= 70) out.description = p.description;
  return out;
}

/** The phone set out of the chat's tools, each cut to its first sentence and short parameter notes. */
export function phoneToolDefs(defs = []) {
  return PHONE_TOOLS.map((n) => defs.find((d) => d.function?.name === n))
    .filter(Boolean)
    .map((d) => {
      const p = d.function.parameters || {};
      const props = Object.fromEntries(Object.entries(p.properties || {}).map(([k, v]) => [k, slimParam(v)]));
      return { type: 'function', function: { name: d.function.name, description: firstSentence(d.function.description), parameters: { type: 'object', properties: props, required: p.required || [] } } };
    });
}

/** "web_search(query, num_results?) – Search the web…" */
function signature(d) {
  const p = d.function.parameters || {};
  const req = new Set(p.required || []);
  const args = Object.entries(p.properties || {}).map(([k, v]) => `${k}${req.has(k) ? '' : '?'}${v.enum ? `: ${v.enum.join('|')}` : v.type && v.type !== 'string' ? `: ${v.type}` : ''}`);
  return `- ${d.function.name}(${args.join(', ')}) – ${d.function.description}`;
}

export function toolBlock(defs) {
  // the format first: a cut of long instructions takes their end, and the format is what a call needs most
  return [
    '## Tools',
    'To use a tool, write exactly this and stop – nothing after it:',
    '<tool_call>{"name": "web_search", "arguments": {"query": "…"}}</tool_call>',
    'The result comes back in <tool_response>. Then answer the user from it, or call another tool. Use a tool only when the answer needs it (news, a page, a file, a picture); otherwise just answer. Never make up a result.',
    'Tools:',
    ...defs.map(signature),
  ].join('\n');
}

const CHARS_PER_TOKEN = 3; // as the engines count (ondevice.js)
/** JSON as Python's json.dumps writes it – the spacing these models learned, so a call written back matches theirs. */
const dumps = (v) =>
  Array.isArray(v) ? `[${v.map(dumps).join(', ')}]` : v && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${dumps(x)}`).join(', ')}}` : JSON.stringify(v ?? null);
const callText = (c) => {
  let args = c.arguments;
  try {
    args = typeof args === 'string' ? JSON.parse(args || '{}') : args || {};
  } catch {
    return `<tool_call>{"name": ${JSON.stringify(c.name)}, "arguments": ${args}}</tool_call>`; // as it was (cut off, say)
  }
  return `<tool_call>${dumps({ name: c.name, arguments: args })}</tool_call>`;
};
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : String(c ?? ''));

/**
 * The chat as plain turns for a phone engine (decision 299):
 * - the tool list first in the instructions (a long card is cut from its end, never the tools) – only when tools are
 *   offered: a request without them (a continuation, a title) still gets the rounds as text, never as the user's words;
 * - the model's calls written back as it writes them (its text, then the call);
 * - each result as a <tool_response> named by its call, all the results of a step sharing half of what the chat has
 *   left after the instructions and the answer, each cut from its end.
 */
export function withTools(messages, defs, ctx = 4096) {
  const list = messages || [];
  const block = defs?.length ? toolBlock(defs) : '';
  const sysLen = block.length + list.filter((m) => m.role === 'system').reduce((n, m) => n + textOf(m.content).length, 0);
  const avail = ctx * CHARS_PER_TOKEN - Math.min(sysLen, ctx * CHARS_PER_TOKEN * 0.5) - Math.min(1024, ctx / 4) * CHARS_PER_TOKEN;
  const stepCap = Math.max(900, Math.floor(avail * 0.5));
  const names = new Map();
  const out = block ? [{ role: 'system', content: block }] : [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.role === 'assistant' && m.tool_calls?.length) {
      for (const c of m.tool_calls) names.set(c.id, c.function?.name || c.name);
      const calls = m.tool_calls.map((c) => callText({ name: c.function?.name || c.name, arguments: c.function?.arguments ?? c.arguments }));
      const text = textOf(m.content);
      out.push({ role: 'assistant', content: (text && text !== '(working)' ? text : '') + calls.join('\n') });
    } else if (m.role === 'tool') {
      let k = i;
      while (k + 1 < list.length && list[k + 1].role === 'tool') k++;
      const cap = Math.floor(stepCap / (k - i + 1));
      for (; i <= k; i++) {
        const t = list[i];
        const body = textOf(t.content);
        const cut = body.length > cap ? body.slice(0, cap) + `\n[… ${body.length - cap} more characters cut]` : body;
        out.push({ role: 'user', content: `<tool_response name="${t.name || names.get(t.tool_call_id) || ''}">\n${cut}\n</tool_response>` });
      }
      i = k;
    } else out.push(m);
  }
  return out;
}
/** Does this chat hold tool steps (calls or results) a phone engine must be given as text? */
export const hasToolTurns = (messages) => (messages || []).some((m) => m.role === 'tool' || m.tool_calls?.length);

const OPEN = /<\|?tool_call\|?>/g;
/** Where the {…} that starts at i ends (strings and escapes respected); -1 when the text ends first. */
function objectEnd(s, i) {
  let depth = 0;
  let str = false;
  let esc = false;
  for (let j = i; j < s.length; j++) {
    const ch = s[j];
    if (str) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') str = false;
    } else if (ch === '"') str = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return j + 1;
  }
  return -1;
}
const parseJson = (s) => {
  for (const x of [s, s.replace(/,\s*([}\]])/g, '$1')]) {
    try {
      return JSON.parse(x);
    } catch {
      /* next */
    }
  }
  return null;
};
let seq = 0;
const idOf = () => `call_local_${Date.now().toString(36)}_${seq++}`;
function toCall(o, ok) {
  if (!o || typeof o !== 'object') return null;
  const name = o.name || o.tool || o.function?.name;
  if (typeof name !== 'string' || !ok(name)) return null;
  const args = o.arguments ?? o.parameters ?? o.args ?? o.function?.arguments ?? {};
  return { id: idOf(), name, arguments: typeof args === 'string' ? args : JSON.stringify(args) };
}

/**
 * The calls in a finished reply, and the reply's text without them (never the markup).
 * - In <tool_call> tags any tool name counts: one the chat does not have is answered "not available", as from a server.
 * - Without tags only a reply that is nothing but a known tool's JSON is a call.
 * - A call the reply ends inside: when the reply was cut (its length), its arguments go as they are, so the tool
 *   says they were cut off; when it simply ended, a missing last brace is forgiven.
 */
export function parseToolCalls(text, names, { cut = false } = {}) {
  const set = names instanceof Set ? names : new Set(names);
  const all = String(text || '');
  const opens = [...all.matchAll(OPEN)];
  const calls = [];
  if (opens.length) {
    for (const m of opens) {
      const from = m.index + m[0].length;
      const brace = all.indexOf('{', from);
      if (brace < 0 || !/^\s*(?:```(?:json)?\s*)?$/.test(all.slice(from, brace))) continue;
      const end = objectEnd(all, brace);
      if (end > 0) {
        const c = toCall(parseJson(all.slice(brace, end)), Boolean);
        if (c) calls.push(c);
        continue;
      }
      const body = all.slice(brace);
      const name = /"(?:name|tool)"\s*:\s*"([^"]+)"/.exec(body)?.[1];
      if (!name) continue;
      if (cut) {
        const a = /"(?:arguments|parameters)"\s*:\s*/.exec(body);
        calls.push({ id: idOf(), name, arguments: a ? body.slice(a.index + a[0].length) : '{' });
      } else {
        const c = toCall(parseJson(body.replace(/\s*(?:```)?\s*$/, '') + '}') || parseJson(body + '}}'), Boolean);
        if (c) calls.push(c);
      }
    }
    return { text: all.slice(0, opens[0].index).replace(/\s+$/, ''), calls };
  }
  // no tags: a reply that is only a call, as JSON or in a ```json fence
  const bare = /^\s*(?:```(?:json)?\s*)?(\{[\s\S]*\})\s*(?:```)?\s*$/.exec(all);
  const c = bare && toCall(parseJson(bare[1]), (n) => set.has(n));
  if (c) return { text: '', calls: [c] };
  return { text: all.replace(/\s+$/, ''), calls };
}

// a reply that could still be a bare call: an optional ```json fence, then {"name" or {"tool" (or the start of it)
const MAYBE_BARE = /^\s*(?:`{1,3}(?:j(?:s(?:o(?:n)?)?)?)?\s*)?(?:\{\s*(?:"(?:n(?:a(?:m(?:e(?:")?)?)?)?|t(?:o(?:o(?:l(?:")?)?)?)?)?)?\s*)?$/;
const LOOKS_BARE = /^\s*(?:```(?:json)?\s*)?\{\s*"(?:name|tool)"\s*:/;

/**
 * Streams a reply's text while holding back anything from "<tool_call" on, so a call is never shown as words; a reply
 * that starts like a bare call is held only while it still could be one.
 */
export function toolCallFilter() {
  let all = '';
  let shown = 0;
  let stopped = false;
  return {
    push(piece) {
      all += piece;
      if (stopped) return '';
      const at = all.search(OPEN);
      if (at >= 0) {
        stopped = true;
        const out = all.slice(shown, at);
        shown = at;
        return out;
      }
      if (MAYBE_BARE.test(all) || LOOKS_BARE.test(all)) return '';
      // hold back a tail that could be the start of a tag ("<", "<tool", "<|tool_c")
      const lt = all.lastIndexOf('<');
      const safe = lt >= 0 && all.length - lt < 12 && /^<\|?t?o?o?l?_?c?a?l?l?$/.test(all.slice(lt)) ? lt : all.length;
      const out = all.slice(shown, safe);
      shown = safe;
      return out;
    },
    /** What is left to show of the finished reply's text (held back, and not a call). */
    rest(finalText) {
      const out = finalText.slice(Math.min(shown, finalText.length));
      shown = Math.max(shown, finalText.length);
      return out;
    },
    get text() {
      return all;
    },
  };
}
