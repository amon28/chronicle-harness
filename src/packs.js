/**
 * Packs: one file that installs a set of things together – snippets, recipes, skills, MCP servers and chat personas –
 * and can be removed together. A JSON file:
 *   { "chronicle_pack": 1, "id": "writing-kit", "name": "Writing kit", "version": "1.0", "description": "…", "author": "…",
 *     "snippets": [{ cmd, title, text, send? }], "recipes": [{ text }], "skills": [{ name, description, instructions, files? }],
 *     "mcpServers": [{ name, url } | { name, command }], "personas": [{ name, description, prompt }] }
 * Everything installed carries pack: <id>. Installing a newer version replaces the old one's items – what you edited in
 * them is found by comparing with what the pack wrote (packs[].items, decision 614).
 */
import { parseRecipe, revealHidden } from './recipes.js';

const ID_RX = /^[a-z0-9][a-z0-9_-]{1,40}$/;
const arr = (x) => (Array.isArray(x) ? x : []);

/** Validate a pack. → the pack (normalised); throws with what is wrong. */
export function parsePack(input) {
  const p = typeof input === 'string' ? JSON.parse(input) : input;
  if (!p || p.chronicle_pack !== 1) throw new Error('Not a Chronicle pack (it needs "chronicle_pack": 1)');
  if (!ID_RX.test(String(p.id || ''))) throw new Error('A pack needs an id: lowercase letters, digits, - or _');
  const out = { chronicle_pack: 1, id: p.id, name: String(p.name || p.id).slice(0, 60), version: String(p.version || '1').slice(0, 20), description: String(p.description || '').slice(0, 400), author: String(p.author || '').slice(0, 80) };
  out.snippets = arr(p.snippets).map((s) => {
    const cmd = String(s.cmd || '').replace(/^\//, '');
    if (!/^[\w-]{1,24}$/.test(cmd) || !String(s.text || '').trim()) throw new Error(`Snippet "${s.cmd}" needs a command name and text`);
    return { cmd, title: String(s.title || cmd).slice(0, 60), text: String(s.text), send: !!s.send };
  });
  out.recipes = arr(p.recipes).map((r) => {
    const parsed = parseRecipe(String(r.text || ''), r.name);
    return { name: parsed.name, text: String(r.text) };
  });
  out.skills = arr(p.skills).map((k) => {
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(String(k.name || '')) || !k.description || !k.instructions) throw new Error(`Skill "${k.name}" needs a name, description and instructions`);
    return { name: k.name, description: String(k.description).slice(0, 600), instructions: String(k.instructions), files: k.files && typeof k.files === 'object' ? Object.fromEntries(Object.entries(k.files).filter(([, v]) => typeof v === 'string')) : {} };
  });
  out.mcpServers = arr(p.mcpServers).map((m) => {
    if (m.url && !/^https:\/\//.test(m.url)) throw new Error(`MCP server "${m.name}" needs an https:// url`);
    if (!m.url && !String(m.command || '').trim()) throw new Error(`MCP server "${m.name}" needs a url or a command`);
    return m.url ? { name: String(m.name || 'server').slice(0, 30), url: m.url } : { name: String(m.name || 'local').slice(0, 30), command: String(m.command).trim() };
  });
  out.personas = arr(p.personas).map((x) => {
    if (!x.name || !x.prompt) throw new Error('A persona needs a name and a prompt');
    return { name: String(x.name).slice(0, 60), description: String(x.description || '').slice(0, 200), prompt: String(x.prompt) };
  });
  if (!out.snippets.length && !out.recipes.length && !out.skills.length && !out.mcpServers.length && !out.personas.length) throw new Error('This pack has nothing in it');
  return out;
}

/** What installing it would do, for the review screen: { lines, hidden, runs } – runs = commands that will execute code. */
export function reviewPack(p) {
  const lines = [];
  let hidden = 0;
  const scan = (s) => (hidden += revealHidden(s).count);
  for (const s of p.snippets) (lines.push(`⚡ Snippet /${s.cmd} – ${s.title}`), scan(s.text));
  for (const r of p.recipes) (lines.push(`🧪 Recipe /${r.name}`), scan(r.text));
  for (const k of p.skills) (lines.push(`📚 Skill ${k.name} – ${k.description.slice(0, 80)}`), scan(k.instructions), Object.values(k.files).forEach(scan));
  for (const m of p.mcpServers) lines.push(m.url ? `🔌 MCP server ${m.name} – ${m.url}` : `🐧 MCP server ${m.name} – runs: ${m.command}`);
  for (const x of p.personas) (lines.push(`🎭 Persona ${x.name}${x.description ? ' – ' + x.description : ''}`), scan(x.prompt));
  return { lines, hidden, runs: p.mcpServers.filter((m) => m.command).map((m) => m.command) };
}

/** Remove everything a pack installed. → how many items. */
export function uninstallPack(settings, id) {
  let n = 0;
  for (const key of ['snippets', 'recipes', 'agentSkills', 'mcpServers', 'personas']) {
    const before = (settings[key] || []).length;
    settings[key] = (settings[key] || []).filter((x) => x.pack !== id);
    n += before - settings[key].length;
  }
  settings.packs = (settings.packs || []).filter((x) => x.id !== id);
  return n;
}

// ---------- what an update would touch (decision 614) ----------
const KINDS = [
  // [the list in the settings, the pack's list, an item's name, what the pack wrote in it, how it is called]
  ['snippets', 'snippets', (x) => x.cmd, (x) => [x.title, x.text, !!x.send], (n) => `/${n}`],
  ['recipes', 'recipes', (x) => x.name, (x) => [x.text], (n) => `recipe ${n}`],
  ['agentSkills', 'skills', (x) => x.name, (x) => [x.description, x.instructions, Object.entries(x.files || {}).sort()], (n) => `skill ${n}`],
  ['mcpServers', 'mcpServers', (x) => x.name, (x) => [x.url || x.command], (n) => `MCP server ${n}`],
  ['personas', 'personas', (x) => x.name, (x) => [x.name, x.description || '', x.prompt], (n) => `persona ${n}`],
];
/** A short fingerprint of what a pack wrote in an item – without hidden characters, as it is installed. */
function print(v) {
  const s = JSON.stringify(v, (_, x) => (typeof x === 'string' ? revealHidden(x).clean : x));
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
const labelOf = (key) => {
  const [kind, ...name] = key.split(':');
  return KINDS.find((k) => k[0] === kind)[4](name.join(':'));
};
/** The items of a parsed pack: Map key → fingerprint. */
function offered(p) {
  const out = new Map();
  for (const [kind, from, name, what] of KINDS) for (const x of p[from]) out.set(`${kind}:${name(x)}`, print(what(x)));
  return out;
}
/** The items of an installed pack as they are now: Map key → { item, print }. packKey: the name it came with, should you have renamed it. */
function present(settings, id) {
  const out = new Map();
  for (const [kind, , name, what] of KINDS) for (const x of settings[kind] || []) if (x.pack === id) out.set(x.packKey || `${kind}:${name(x)}`, { item: x, print: print(what(x)) });
  return out;
}
/**
 * What installing p over the installed version changes. → null when it is not installed, else { added, changed, gone: labels,
 * mine: [{ key, label, removed }] – items you edited or removed since, known: false when it was installed before the app
 * noted what a pack wrote (then nobody can tell what you edited) }.
 */
export function packChanges(settings, p) {
  const rec = (settings.packs || []).find((x) => x.id === p.id);
  if (!rec) return null;
  const next = offered(p);
  const now = present(settings, p.id);
  const was = rec.items ? new Map(Object.entries(rec.items)) : new Map([...now].map(([k, v]) => [k, v.print]));
  const mine = rec.items ? [...was].filter(([k, v]) => now.get(k)?.print !== v).map(([k]) => ({ key: k, label: labelOf(k), removed: !now.has(k) })) : [];
  return {
    known: !!rec.items,
    added: [...next.keys()].filter((k) => !was.has(k)).map(labelOf),
    changed: [...next].filter(([k, v]) => was.has(k) && was.get(k) !== v).map(([k]) => labelOf(k)),
    gone: [...was.keys()].filter((k) => !next.has(k)).map(labelOf),
    mine,
  };
}

/**
 * Install (or update) a pack into the settings. Hidden characters are removed. Something of yours with the same name is
 * kept, and the pack's copy is skipped. An update keeps what is not the pack's: a persona stays the one its chats use, a
 * skill you switched off stays off, and an MCP server that is still the same keeps its sign-in and its switch – one with
 * another address or command is a new one, switched off (decision 614). keep: keys (packChanges) left as you have them.
 * → { added, skipped: [names] }
 */
export function installPack(settings, p, { uid, newSkill, newPersona }, { keep = new Set() } = {}) {
  const had = present(settings, p.id);
  const old = (settings.packs || []).find((x) => x.id === p.id);
  uninstallPack(settings, p.id); // an update replaces the old version's items
  const clean = (s) => revealHidden(s).clean;
  const prints = offered(p);
  const items = {};
  const skipped = [];
  let added = 0;
  const put = (kind, name, make) => {
    const key = `${kind}:${name}`;
    if (keep.has(key)) return void (items[key] = prints.get(key)); // yours, or removed by you: put back below as it was
    (settings[kind] ||= []).push({ ...make(had.get(key)?.item), pack: p.id, packKey: key });
    items[key] = prints.get(key);
    added++;
  };
  for (const key of keep) {
    const kind = key.split(':')[0];
    if (had.has(key)) (settings[kind] ||= []).push({ ...had.get(key).item, pack: p.id, packKey: key });
    if (!prints.has(key) && had.has(key)) items[key] = ''; // no longer in the pack: from now on simply yours, removed with it
  }
  const taken = (kind, name) => !keep.has(`${kind}:${name}`) && (settings[kind] || []).some((x) => (x.cmd ?? x.name) === name);
  for (const s of p.snippets) {
    if (taken('snippets', s.cmd)) skipped.push('/' + s.cmd);
    else put('snippets', s.cmd, (o) => ({ id: o?.id || 's_' + uid().slice(0, 8), ...s, text: clean(s.text) }));
  }
  for (const r of p.recipes) {
    if (taken('recipes', r.name)) skipped.push('/' + r.name);
    else put('recipes', r.name, (o) => ({ id: o?.id || 'rc_' + uid().slice(0, 8), name: r.name, text: clean(r.text), at: Date.now() }));
  }
  for (const k of p.skills) {
    if (taken('agentSkills', k.name)) skipped.push(k.name);
    else
      put('agentSkills', k.name, (o) => ({
        ...newSkill({ name: k.name, description: clean(k.description), instructions: clean(k.instructions), files: Object.fromEntries(Object.entries(k.files).map(([f, v]) => [f, clean(v)])), source: 'pack' }),
        ...(o ? { id: o.id, enabled: o.enabled } : {}),
      }));
  }
  for (const m of p.mcpServers)
    put('mcpServers', m.name, (o) => {
      if (o && (m.url ? o.url === m.url : !o.url && o.command === m.command)) return o;
      const id = 'mcp_' + uid().slice(0, 8);
      return m.url ? { id, name: m.name, url: m.url, enabled: false } : { id, name: m.name, transport: 'stdio', command: m.command, bridgeSecret: uid() + uid(), enabled: false };
    });
  for (const x of p.personas) put('personas', x.name, (o) => (o ? { ...o, name: x.name, description: x.description, prompt: clean(x.prompt) } : newPersona({ name: x.name, description: x.description, prompt: clean(x.prompt) })));
  (settings.packs ||= []).push({ id: p.id, name: p.name, version: p.version, author: p.author, at: Date.now(), items, ...(old?.from ? { kind: old.kind, from: old.from, entry: old.entry } : {}) });
  return { added, skipped };
}
