// A persona's toolset, like a DeepSeek preset that only carries the tools it needs: which tool groups its chats get.
// persona.toolset = { web: false, shell: false, … } – only the switched-off groups are stored; missing = on.
// persona.tools = true / false / undefined – tools on or off when a chat with it starts (undefined = the app default).

export const TOOL_GROUPS = [
  ['web', '🔍 Web search & reading pages'],
  ['python', '🐍 Python (and your saved tools)'],
  ['files', '📁 Workspace files (read, write, edit, search)'],
  ['shell', '💻 Linux shell'],
  ['browser', '🧭 Browser control'],
  ['preview', '🖼 Page previews'],
  ['image', '🎨 Pictures made on this phone'],
  ['delegate', '🤝 Helper agents'],
  ['claudecode', '💻 Claude Code tasks (your Claude plan)'],
  ['antigravity', '🪐 Antigravity tasks (your Google account)'],
  ['codex', '⌨ Codex tasks (your ChatGPT account)'],
  ['creator', '🎭 Create personas, characters, lorebooks, snippets, recipes, packs, mods, MCP servers'],
  ['phone', '📱 Phone folder'],
  ['pc', '🖥 Files on my PC'],
  ['intents', '📲 Other apps (dialer, maps, calendar, alarms…)'],
  ['device', '🗓 Phone data (calendar, contacts, location, places nearby)'],
  ['phonectl', '📶 Phone status & controls'],
  ['private', '🔒 Sensitive phone access (notifications, texts & calls, place triggers)'],
  ['skills', '📚 Skills'],
  ['autonomy', '🎯 Goals, schedules, scripts, searching old chats, starting new chats'],
  ['mcp', '🔌 MCP servers'],
  ['mods', '🧩 Mod tools'],
];

/** Presets for the editor: which groups stay on. */
export const TOOLSET_PRESETS = {
  all: TOOL_GROUPS.map(([k]) => k),
  research: ['web', 'files', 'delegate'],
  coding: ['web', 'python', 'files', 'shell', 'preview', 'delegate', 'claudecode', 'antigravity', 'codex', 'skills', 'autonomy', 'mcp'],
  roleplay: ['web', 'image'],
  none: [],
};

/** enabledTools with the persona's switched-off groups removed. */
export function applyToolset(enabled, toolset) {
  if (!toolset) return enabled;
  const out = { ...enabled };
  for (const [k, on] of Object.entries(toolset)) if (on === false && k in out) out[k] = k === 'skills' ? [] : false;
  if (toolset.mcp === false) out.mcp = false;
  if (toolset.mods === false) out.mods = false;
  return out;
}

// ---------- what is switched off, said to the assistant (decision 699) ----------
const OFF_START = '- Tool groups that are off:';
const OFF_WORDS = { files: 'workspace files', claudecode: 'Claude Code tasks', antigravity: 'Antigravity tasks', codex: 'Codex tasks', creator: 'making personas, characters, lorebooks, mods', intents: 'other apps, alarms', device: 'calendar, contacts, location', phonectl: 'phone status and controls', private: 'notifications, texts, calls', image: 'making pictures', autonomy: 'goals, schedules, scripts, old chats, start_chat' };
const offWord = (k) => OFF_WORDS[k] || (TOOL_GROUPS.find(([g]) => g === k)?.[1] || k).replace(/^\S+ /, '').replace(/ \(.*\)$/, '').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
/**
 * One line: which groups are off, and where the USER switches them on – in the persona (its own switches or its kits) or in
 * the app's settings. '' when nothing is off. persona, settings: group keys (groupsOff in app/core.js).
 */
export function offLine({ name = '', persona = [], settings = [], kits = false } = {}) {
  const parts = [];
  const words = (list) => list.map(offWord).join('; ');
  if (persona.length) parts.push(`${words(persona)} (Personas › ${String(name).replace(/\s+/g, ' ').trim().slice(0, 40) || 'this persona'} › 🛠 Tools${kits ? ' › its tool kit' : ''})`);
  if (settings.length) parts.push(`${words(settings)} (Settings › Tools & agent)`);
  return parts.length ? `${OFF_START} ${parts.join('; ')}. Only the user can turn these on: say so when one is needed.` : '';
}
/** An agent's prompt with that line as its last one, and the same prompt without it, to the letter. */
export const withOff = (prompt, line) => [prompt, line].filter(Boolean).join('\n\n');
export const withoutOff = (t) => {
  const i = t.startsWith(OFF_START) ? 0 : t.lastIndexOf(`\n\n${OFF_START}`);
  return i < 0 || t.indexOf('\n', i + 2) >= 0 ? t : t.slice(0, i);
};
/**
 * What a change an assistant asks for would switch on in a persona: groups that are off now (as stored, and as its kits
 * give them) and single tools. → words, [] when it only takes away. The persona of its own chat is not opened by it.
 */
export function opensTools(p, next, kits) {
  const offs = (x) => new Set(Object.entries(x || {}).filter(([, on]) => on === false).map(([k]) => k));
  const a = personaToolset(p, kits);
  const b = personaToolset(next, kits);
  const out = new Set();
  for (const [was, now] of [[a, b], [{ toolset: p?.toolset, toolPicks: p?.toolPicks }, { toolset: next?.toolset, toolPicks: next?.toolPicks }]]) {
    const still = offs(now.toolset);
    for (const k of offs(was.toolset)) if (!still.has(k)) out.add(offWord(k));
    if (offs(was.toolset).size) for (const n of now.toolPicks?.on || []) if (!was.toolPicks?.on?.includes(n)) out.add(n);
    for (const n of was.toolPicks?.off || []) if (!now.toolPicks?.off?.includes(n)) out.add(n);
  }
  return [...out];
}

/** The stored form of a set of groups that stay on. */
export const toolsetFrom = (onKeys) => {
  const off = Object.fromEntries(TOOL_GROUPS.filter(([k]) => !onKeys.includes(k)).map(([k]) => [k, false]));
  return Object.keys(off).length ? off : undefined;
};

/**
 * Single tools on top of the groups: persona.toolPicks = { on: [names], off: [names] }. "on" gives a chat one tool of a
 * group that is switched off for the persona (a light persona that still keeps notes with memory, or reads the
 * calendar); "off" takes one away from a group that is on. Only tools the user has on in Settings can be given.
 * defs: the chat's tools after the groups; fullDefs(): the tools with every group the user has on. → the chat's tools.
 */
export function applyToolPicks(defs, picks, fullDefs) {
  if (!picks || (!picks.on?.length && !picks.off?.length)) return defs;
  const nameOf = (d) => d.function?.name;
  const off = new Set(picks.off || []);
  const out = defs.filter((d) => !off.has(nameOf(d)));
  if (picks.on?.length) {
    const have = new Set(out.map(nameOf));
    const want = new Set(picks.on);
    for (const d of fullDefs()) if (want.has(nameOf(d)) && !have.has(nameOf(d)) && !off.has(nameOf(d))) out.push(d);
  }
  return out;
}

/** The stored form of the picks: only what differs from the groups (a tool given whose group is on is not kept). */
export function picksFrom(on, off, groupOf, groupsOn) {
  const inOn = (n) => (groupOf[n] || []).some((g) => groupsOn.has(g));
  const o = [...on].filter((n) => !inOn(n)).sort();
  const f = [...off].filter((n) => inOn(n)).sort();
  return o.length || f.length ? { ...(o.length ? { on: o } : {}), ...(f.length ? { off: f } : {}) } : undefined;
}

// ---------- tool kits (decision 453): named sets of tools, made once and given to personas ----------
// settings.toolKits = [{ id, name, groups: [keys], on: [tool names], off: [tool names] }]
// persona.toolKits = [kit ids] – when it names a kit that exists, the kits decide the persona's tools (its own
// groups and picks are kept for when every kit is taken off it, but not used).

export const KITS_MAX = 30;

/** A kit as it is stored: a name (≤ 40), known groups, and tool names. null when it has no name. */
export function cleanKit(k) {
  const name = String(k?.name || '').trim().slice(0, 40);
  if (!name) return null;
  const known = new Set(TOOL_GROUPS.map(([g]) => g));
  const names = (a) => [...new Set((Array.isArray(a) ? a : []).map((n) => String(n || '').trim()).filter((n) => /^[\w.:-]{1,80}$/.test(n)))].sort();
  return { id: String(k.id || '').trim() || 'kit_' + Math.random().toString(36).slice(2, 10), name, groups: [...new Set((k.groups || []).filter((g) => known.has(g)))], on: names(k.on), off: names(k.off) };
}

/** The persona's kits that exist, in its order. */
export const kitsOf = (p, kits) => (p?.toolKits || []).map((id) => (kits || []).find((k) => k.id === id)).filter(Boolean);

/**
 * The tools a persona's chats get: from its kits when it has any (their groups together, the single tools any kit
 * adds, and the ones a kit takes out unless another adds them by name), else its own toolset and picks.
 * → { toolset, toolPicks, kits }
 */
export function personaToolset(p, kits) {
  const mine = kitsOf(p, kits);
  if (!mine.length) return { toolset: p?.toolset, toolPicks: p?.toolPicks, kits: [] };
  const groups = [...new Set(mine.flatMap((k) => k.groups || []))];
  const on = [...new Set(mine.flatMap((k) => k.on || []))].sort();
  const given = new Set(on);
  const off = [...new Set(mine.flatMap((k) => k.off || []))].filter((n) => !given.has(n)).sort();
  const toolPicks = on.length || off.length ? { ...(on.length ? { on } : {}), ...(off.length ? { off } : {}) } : undefined;
  return { toolset: toolsetFrom(groups), toolPicks, kits: mine };
}
