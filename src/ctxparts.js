// What takes the most space in a chat's context (decision 637): the pieces of the next request, as it is really sent –
// old results already shortened, folded steps as their record – each with the message it belongs to.
import { PRUNE_OVER } from './context.js';
import { slug } from './mcp.js';

const tok = (n) => Math.ceil(n / 3.6);
const IMAGE = 1100;
const sizeOf = (content) => (typeof content === 'string' ? tok(content.length) : (content || []).reduce((n, p) => n + (p.type === 'text' ? tok(p.text.length) : IMAGE), 0));

/**
 * hist: the chat's part of the request, each entry with _mi (its message). → [{ mi, kind: 'tool' | 'user' | 'assistant',
 * call?, tokens }], biggest first. A tool call's arguments count with its result: a file written is in them.
 */
export function bigParts(hist, messages) {
  const calls = new Map(); // of the message at hand (ids are only unique within a reply)
  const own = new Map();
  const out = [];
  let mi = -1;
  for (const x of hist) {
    const at = x._mi;
    if (at === undefined) continue;
    if (at !== mi) {
      calls.clear();
      mi = at;
      for (const r of messages[at]?.rounds || []) for (const c of r.calls || []) if (!calls.has(c.id)) calls.set(c.id, { c, tokens: 0 });
    }
    for (const t of x.tool_calls || []) {
      const k = calls.get(t.id);
      if (k) k.tokens += tok((t.function.arguments || '').length);
    }
    if (x.role === 'tool') {
      const k = calls.get(x.tool_call_id);
      if (k) out.push({ mi: at, kind: 'tool', call: k.c, tokens: k.tokens + sizeOf(x.content) });
      continue;
    }
    if (!own.has(at)) {
      own.set(at, { mi: at, kind: messages[at]?.role === 'user' ? 'user' : 'assistant', tokens: 0 });
      out.push(own.get(at));
    }
    own.get(at).tokens += sizeOf(x.content);
  }
  return out.filter((p) => p.tokens > 0).sort((a, b) => b.tokens - a.tokens);
}

/** Would "Shorten" save anything for this call? (Its result or its arguments are long, and it is not short already.) */
export const canShorten = (p) => p.kind === 'tool' && !p.call.short && p.tokens > 700 && (String(p.call.result || '').length > PRUNE_OVER || String(p.call.arguments || '').length > PRUNE_OVER);

/** The tools of a request by where they come from → [{ name, count, tokens }], biggest first. */
export function toolGroups(defs, { servers = [], mods = [] } = {}) {
  // the longest name first: "docs_old" is not "docs"
  const from = [...servers.map((s) => [`mcp_${slug(s.name)}_`, `MCP server ${s.name}`]), ...mods.map((m) => [`mod_${m.id.replace(/-/g, '_')}__`, `Mod ${m.name}`]), ['tool_', 'Saved tools']].sort((a, b) => b[0].length - a[0].length);
  const by = new Map();
  for (const d of defs || []) {
    const n = d.function?.name || '';
    const name = from.find(([p]) => n.startsWith(p))?.[1] || (n === 'load_tools' ? 'Names of the tools that wait (load_tools)' : 'The app’s own tools');
    const g = by.get(name) || { name, count: 0, tokens: 0 };
    g.count++;
    g.tokens += tok(JSON.stringify(d).length);
    by.set(name, g);
  }
  return [...by.values()].sort((a, b) => b.tokens - a.tokens);
}
