// What MCP servers say about their tools (decision 201): `annotations.readOnlyHint` / `destructiveHint` from
// tools/list. The MCP spec says to treat them as untrusted unless the server is trusted, so a read-only hint counts
// only for a server the user marked as trusted (Settings › Connections › MCP servers › Test › "Trust its read-only labels"); then
// its read-only tools are not treated as writes (plan mode lets them through, 🛡 Ask first does not ask, they run
// side by side with other reads). A destructive hint is always shown when you are asked. Never loosens "Never".
const hints = new Map(); // tool name as offered (mcp_server_tool) → { readOnly, destructive }

/** Called by mcp.js as it lists a server's tools. */
export function noteMcpTool(name, annotations, trusted, server = null, tool = '') {
  const a = annotations && typeof annotations === 'object' ? annotations : {};
  const owner = () => (Array.isArray(server) ? server.map((s) => ownerOf(s)).sort().join(' | ') : server ? ownerOf(server, tool) : ''); // asked for each time: ✏ changes the server a running reply holds
  hints.set(name, { owner, readOnly: !!trusted && a.readOnlyHint === true && a.destructiveHint !== true, destructive: a.destructiveHint === true && a.readOnlyHint !== true, saysRead: a.readOnlyHint === true && a.destructiveHint !== true });
}
const KEY_NAME = /key|token|secret|passw|pwd|credential|^auth(orization)?$|^sig(nature)?$|^code$/i;
/**
 * Whose tool a name is – what an OK of yours was for (decision 723): the server at its address (or its command) and the
 * tool's own name there. The path counts, as one host can have many servers; a key in the query does not, as it is
 * still the same server with a new one.
 */
export function ownerOf(server, tool = '') {
  let site = '';
  let rest = String(server.command || '');
  try {
    const u = new URL(server.url);
    site = u.origin;
    rest = [u.pathname.replace(/\/+$/, ''), ...[...u.searchParams].filter(([k]) => !KEY_NAME.test(k)).map((q) => q.join('=')).sort()].join('\n');
  } catch {
    /* a command */
  }
  let h = 0;
  for (let i = 0; i < rest.length; i++) h = (Math.imul(h, 31) + rest.charCodeAt(i)) | 0; // not the text itself: a key can stand in it
  return `${server.id} ${site} ${h} ${tool}`;
}
export const mcpOwner = (name) => hints.get(String(name || ''))?.owner() || '';
export const mcpReadOnly = (name) => !!hints.get(String(name || ''))?.readOnly;
/** The label as it is, trusted or not: for the question about sending (decision 629), where the worry is text the chat read, not the server. */
export const mcpSaysRead = (name) => !!hints.get(String(name || ''))?.saysRead;
export const mcpDestructive = (name) => !!hints.get(String(name || ''))?.destructive;
/** For tests. */
export const clearMcpHints = () => hints.clear();
