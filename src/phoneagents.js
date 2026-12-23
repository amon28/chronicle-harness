// The coding agents in the phone's own Linux beside Claude Code (decision 601): Google's Antigravity (589) and OpenAI's
// Codex. Pure: what the rest of the app needs to know of each one by name, so a new agent is a row here and a module
// of its own (antigravity.js, codex.js) instead of another "or it is this one" in thirty places.
//
//   id: its entry in settings.acpAgents, and a chat's conv.acp.agentId · key: short name for its ids in the page,
//   its hooks and its caches · prefix: before one of its model values, in a model id · tool: the tool that hands it
//   a task · account: whose limits it uses, as the user reads it · prefs: its settings
export const PHONE_AGENTS = [
  { id: 'acp_agy_phone', key: 'agy', name: 'Antigravity', prefix: 'agy:', tool: 'antigravity', icon: '🪐', account: 'your Google account', prefs: { usage: 'showAgyUsage', jobs: 'agyJobs', tool: 'toolAntigravity' }, jobsFolder: 'agy-jobs' },
  { id: 'acp_codex_phone', key: 'codex', name: 'Codex', prefix: 'codex:', tool: 'codex', icon: '⌨', account: 'your ChatGPT account', prefs: { usage: 'showCodexUsage', jobs: 'codexJobs', tool: 'toolCodex' }, jobsFolder: 'codex-jobs' },
];
export const phoneAgent = (id) => PHONE_AGENTS.find((a) => a.id === id) || null;
/** Whose model id this is ("agy:gemini…" → Antigravity's row), or null: a normal model, or Claude Code's. */
export const agentOfModel = (id) => (typeof id === 'string' && PHONE_AGENTS.find((a) => id.startsWith(a.prefix))) || null;
/** The value inside it: "codex:gpt-6.3" → "gpt-6.3"; "" for the agent's own pick ("codex:default"). */
export const agentModelValue = (id) => {
  const a = agentOfModel(id);
  const v = a ? id.slice(a.prefix.length) : '';
  return v === 'default' ? '' : v;
};
