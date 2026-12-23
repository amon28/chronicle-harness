// Small changes to an existing persona, character or lorebook – instead of rewriting the whole thing.
// Pure functions: they take what read_persona returns and give back only what changes.
import { applyEdits } from './codeedit.js';

export const CARD_FIELDS = ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt', 'post_history_instructions', 'depth_prompt', 'creator_notes', 'alternate_greetings', 'tags'];
// a persona that is not a full card still has a greeting and alternate greetings when it is used for roleplay (decision 265)
export const PERSONA_FIELDS = ['name', 'description', 'prompt', 'emoji', 'greeting', 'alternate_greetings'];
const LISTS = ['alternate_greetings', 'tags'];
const NOT_TEXT = [...LISTS, 'emoji'];

/**
 * cur: read_persona's result. args: { set, edits, add_greetings, remove_greetings }.
 * → { persona: {name?, description?, prompt?, emoji?} | null, card: full new card | null, changed: [labels] }
 */
export function planPersonaEdit(cur, args) {
  const isChar = !!cur.character;
  const allowed = isChar ? CARD_FIELDS : PERSONA_FIELDS;
  const set = args.set && typeof args.set === 'object' ? args.set : {};
  const bad = Object.keys(set).filter((k) => !allowed.includes(k));
  if (bad.length) throw new Error(`Unknown field${bad.length > 1 ? 's' : ''} ${bad.join(', ')} for a ${isChar ? 'character' : 'chat persona'} – use ${allowed.join(', ')}`);
  const target = isChar ? { ...(cur.card || {}) } : { name: cur.name, description: cur.description || '', prompt: cur.prompt || '', greeting: cur.greeting || '', alternate_greetings: [...(cur.alternate_greetings || [])] };
  // the character's note (depth prompt) is edited as text; its depth and role stay as they were
  const depth = isChar ? cur.card?.depth_prompt || null : null;
  if (isChar) target.depth_prompt = depth?.prompt || '';
  const changed = [];
  for (const [k, v] of Object.entries(set)) {
    target[k] = LISTS.includes(k) ? (Array.isArray(v) ? v.map(String) : [String(v)]) : String(v ?? '');
    changed.push(k);
  }
  const byField = new Map();
  for (const e of Array.isArray(args.edits) ? args.edits : []) {
    const f = e.field || (isChar ? 'description' : 'prompt');
    if (!allowed.includes(f) || NOT_TEXT.includes(f)) throw new Error(`edits can change a text field (${allowed.filter((x) => !NOT_TEXT.includes(x)).join(', ')}), not "${f}"`);
    if (!byField.has(f)) byField.set(f, []);
    byField.get(f).push(e);
  }
  for (const [f, list] of byField) {
    const { text, replaced } = applyEdits(String(target[f] ?? ''), list, f);
    target[f] = text;
    changed.push(`${f} (${replaced} edit${replaced === 1 ? '' : 's'})`);
  }
  // extra greetings (swipes on the first message) – a character's and a roleplay persona's alike
  const add = (Array.isArray(args.add_greetings) ? args.add_greetings : []).map(String).filter((g) => g.trim());
  const rm = new Set((Array.isArray(args.remove_greetings) ? args.remove_greetings : []).map(Number).filter((n) => n >= 1));
  if (add.length || rm.size) {
    const had = target.alternate_greetings || [];
    const missing = [...rm].filter((n) => n > had.length);
    if (missing.length) throw new Error(`There ${had.length === 1 ? 'is' : 'are'} ${had.length} extra greeting${had.length === 1 ? '' : 's'} – no number ${missing.join(', ')} to remove (read_persona lists them)`);
    target.alternate_greetings = [...had.filter((_, i) => !rm.has(i + 1)), ...add];
    if (add.length) changed.push(`+${add.length} greeting${add.length === 1 ? '' : 's'}`);
    if (rm.size) changed.push(`−${rm.size} greeting${rm.size === 1 ? '' : 's'}`);
  }
  if (!changed.length && args.image == null && !String(args.image_path || '').trim() && args.look == null && args.tools == null && !Array.isArray(args.toolset) && !Array.isArray(args.add_tools) && !Array.isArray(args.remove_tools) && !Array.isArray(args.tool_kits) && !(Array.isArray(args.draw_portraits) && args.draw_portraits.length))
    throw new Error('Nothing to change: give set, edits, add_greetings/remove_greetings, image, image_path, look, tools, toolset, add_tools, remove_tools or draw_portraits');
  if (isChar) {
    const text = target.depth_prompt;
    if (text.trim() || depth) target.depth_prompt = { depth: depth?.depth ?? 4, role: depth?.role || 'system', ...(depth || {}), prompt: text };
    else delete target.depth_prompt;
  }
  return isChar ? { persona: null, card: target, changed } : { persona: target, card: null, changed };
}

const keyOf = (e) => String(e.name || e.comment || (e.keys || [])[0] || '').toLowerCase();
/** Find an entry by its title or one of its keys. */
const findEntry = (entries, q) => {
  const s = String(q || '').toLowerCase().trim();
  return entries.findIndex((e) => keyOf(e) === s || (e.keys || []).some((k) => String(k).toLowerCase() === s));
};

/**
 * entries: the lorebook's entries (app format). args: { add: [...], update: [{ entry, keys?, content?, edits?, … }], remove: [names] }.
 * newEntry() makes a blank app entry. → { entries, changed: [labels] }
 */
export function planLoreEdit(entries, args, newEntry) {
  const out = entries.map((e) => ({ ...e }));
  const changed = [];
  for (const q of Array.isArray(args.remove) ? args.remove : []) {
    const i = findEntry(out, q);
    if (i < 0) throw new Error(`No entry "${q}" to remove (name or one of its keys)`);
    changed.push(`removed “${keyOf(out[i])}”`);
    out.splice(i, 1);
  }
  // decision 529: keys as a list or as "a, b" text; each update says which fields it changed, or that it changed nothing
  const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((k) => String(k).trim()).filter(Boolean);
  for (const u of Array.isArray(args.update) ? args.update : []) {
    const i = findEntry(out, u.entry);
    if (i < 0) throw new Error(`No entry "${u.entry}" to update (name or one of its keys)`);
    const e = out[i];
    const was = JSON.stringify(e);
    const did = [];
    const set = (field, label, v) => {
      if (JSON.stringify(e[field]) !== JSON.stringify(v)) did.push(label);
      e[field] = v;
    };
    if (u.keys != null) set('keys', 'keys', list(u.keys));
    const sec = u.secondary_keys ?? u.secondaryKeys;
    if (sec != null) set('secondaryKeys', 'secondary keys', list(sec));
    if (u.name != null) set('name', 'name', String(u.name));
    if (u.content != null) set('content', 'content', String(u.content));
    if (Array.isArray(u.edits) && u.edits.length) set('content', 'content (edits)', applyEdits(String(e.content || ''), u.edits, `entry “${keyOf(e)}”`).text);
    for (const k of ['constant', 'enabled']) if (typeof u[k] === 'boolean') set(k, k, u[k]);
    for (const k of ['sticky', 'cooldown', 'delay', 'probability', 'order', 'depth']) if (u[k] != null) set(k, k, Number(u[k]) || 0);
    if (u.group != null) set('group', 'group', String(u.group));
    if (u.group_weight != null) set('groupWeight', 'group weight', Number(u.group_weight) || 0);
    if (u.position) set('position', 'position', String(u.position));
    changed.push(JSON.stringify(e) === was ? `“${keyOf(e)}” unchanged (what was given is what it already had)` : `updated “${keyOf(e)}” (${[...new Set(did)].join(', ')})`);
  }
  for (const a of Array.isArray(args.add) ? args.add : []) {
    const keys = list(a.keys);
    if (!String(a.content || '').trim()) throw new Error('A new entry needs content');
    const e = { ...newEntry(), name: String(a.name || keys[0] || ''), keys, content: String(a.content), constant: !!a.constant };
    const sec = list(a.secondary_keys ?? a.secondaryKeys);
    if (sec.length) e.secondaryKeys = sec;
    if (a.enabled === false) e.enabled = false;
    for (const k of ['sticky', 'cooldown', 'delay', 'probability', 'order', 'depth']) if (a[k] != null) e[k] = Number(a[k]) || 0;
    if (a.group) Object.assign(e, { group: String(a.group), groupWeight: Number(a.group_weight ?? 100) });
    if (a.position) e.position = String(a.position);
    out.push(e);
    changed.push(`added “${keyOf(e)}”${e.enabled === false ? ' (off)' : ''}`);
  }
  if (!changed.length) throw new Error('Nothing to change: give add, update or remove');
  return { entries: out, changed };
}
