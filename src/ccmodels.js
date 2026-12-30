// Claude Code in Linux as models in the normal model picker (decision 165). Pure: what the ACP adapter's
// `configOptions` offer (models, effort), which chat goes to Claude Code, and the subscription usage that the
// adapter's local "/usage" command answers with. Nothing here signs in or reads Claude Code's credentials: the user's
// own Claude Code CLI answers, over ACP (claudecode.js, acp-ui.js).
//
// Verified in @agentclientprotocol/claude-agent-acp 0.107.0 (dist/): session/new, session/load and
// session/set_config_option answer with `configOptions` – a "model" select (id "model", category "model"), an
// "effort" select (id "effort", category "thought_level") only when the current model supports effort, "mode",
// and sometimes Fast mode / ultracode / agent. The model and effort are set with session/set_config_option
// { sessionId, configId, value }; there is no session/set_model in its v1 handlers. A config_option_update
// session update carries the whole new list. "/usage" (exactly) is run by Claude Code locally – no model turn – and
// comes back as agent_message_chunk text: the adapter's formatUsageResponse markdown, "**5-hour limit** — **32%** ·
// Resets Nov 14, 3:00 PM UTC", one line per window.
import { cardPicText } from './cardpics.js';

/** A Chronicle model id for a Claude Code model value ("cc:opus"). */
export const CC_PREFIX = 'cc:';
export const ccModelId = (value) => CC_PREFIX + String(value || 'default');
export const isCcModelId = (id) => typeof id === 'string' && id.startsWith(CC_PREFIX);
export const ccValueOf = (id) => (isCcModelId(id) ? id.slice(CC_PREFIX.length) : null);
export const CC_SECTION = 'Claude Code (your subscription)';

/** Select options can be flat or grouped ({ group, name, options: [...] }). */
const flat = (opts) => (Array.isArray(opts) ? opts.flatMap((o) => (o && Array.isArray(o.options) ? o.options : [o])) : []).filter((o) => o && typeof o.value === 'string');
const findOpt = (configOptions, id, category) => (Array.isArray(configOptions) ? configOptions : []).find((o) => o && (o.id === id || (category && (o.category === category || o.id === category))) && (o.type === 'select' || (o.type == null && Array.isArray(o.options))));

/** configOptions → { models: [{ value, name, description }], model, effort: { current, levels, hasDefault } | null } */
export function readConfig(configOptions) {
  const m = findOpt(configOptions, 'model', 'model');
  const e = findOpt(configOptions, 'effort', 'thought_level');
  const models = flat(m?.options).map((o) => ({ value: o.value, name: String(o.name || o.value).slice(0, 80), ...(o.description ? { description: String(o.description).slice(0, 160) } : {}) }));
  const ev = flat(e?.options).map((o) => o.value);
  return {
    models,
    model: typeof m?.currentValue === 'string' ? m.currentValue : null,
    effort: e ? { current: typeof e.currentValue === 'string' ? e.currentValue : 'default', levels: ev.filter((v) => v !== 'default'), hasDefault: ev.includes('default') } : null,
  };
}

/** "claude-opus-5-5" → "Opus 5.5", "mythos" → "Mythos": a name for a model that Claude Code itself gave none. */
export function ccNameOf(value) {
  const v = String(value || '');
  const m = /^(?:claude-)?([a-z]+)(?:-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?)?(\[1m\])?$/.exec(v);
  return m ? m[1][0].toUpperCase() + m[1].slice(1) + (m[2] ? ` ${m[2]}${m[3] ? '.' + m[3] : ''}` : '') + (m[4] ? ' (1M)' : '') : v;
}
/** Decision 736: a chat's model asked for by name is listed under its bare id, as long as it runs. */
const bare = (m) => m.name === m.value && m.value !== 'default';

/**
 * The model list kept between app runs: what the last session offered, and which effort levels each model had.
 * keep (Claude Code): what it offered before and does not now stays in `lost` (keptModels says when that is shown).
 */
export function mergeModelCache(cache, configOptions, { own = true, keep = false } = {}) {
  const cfg = readConfig(configOptions);
  const out = { models: cache?.models || [], effort: { ...(cache?.effort || {}) }, at: cache?.at || 0 };
  if (cfg.models.length) out.models = cfg.models;
  if (keep) {
    const before = [...(cache?.models || []), ...(cache?.lost || [])];
    out.models = out.models.map((m) => (bare(m) ? before.find((b) => b.value === m.value && !bare(b)) || { ...m, name: ccNameOf(m.value) } : m));
    const lost = before.filter((b, i) => b.value !== 'default' && !out.models.some((m) => m.value === b.value) && before.findIndex((x) => x.value === b.value) === i);
    if (lost.length) out.lost = lost.slice(0, 20);
    if (cache?.refused?.length) out.refused = cache.refused;
  }
  if (cfg.model) {
    out.effort[cfg.model] = cfg.effort ? cfg.effort.levels : [];
  }
  // the agent's own pick: only from a session where the chat named no model (own)
  const current = (own && cfg.model) || cache?.current;
  if (current) out.current = current;
  if (cfg.models.length || cfg.model) out.at = Date.now();
  return out;
}

/**
 * Settings with which Claude Code fetches no feature flags, and then lists only the models built into it, not the ones
 * Anthropic's list has for your plan (decision 736). The first two count with any value, also "0" (Claude Code's own
 * documentation); the others only when they say yes. env: { name: value } → the name of the first one set, or ''.
 */
export const QUIET = { DISABLE_TELEMETRY: 1, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: 1, DO_NOT_TRACK: 0, CLAUDE_CODE_DISABLE_FEATURE_FLAGS: 0, DISABLE_GROWTHBOOK: 0 };
export const quietIn = (env) => Object.keys(QUIET).find((k) => (QUIET[k] ? String(env?.[k] ?? '') : /^(1|true|yes|on)$/i.test(env?.[k] ?? ''))) || '';
/**
 * The models Claude Code offered here before and leaves out now: shown only while such a setting is why (`quiet`); without
 * one, its list is right as it is. more: values known in other ways (favourites). Not the ones it refused by name, nor
 * one it lists under another value.
 */
export function keptModels(cache, more = []) {
  const listed = cache?.models || [];
  if (!listed.length) return [];
  const seen = new Map((cache.lost || []).map((m) => [m.value, m]));
  for (const v of [...Object.keys(cache.effort || {}), ...more]) if (v !== 'default' && !seen.has(v)) seen.set(v, { value: v, name: ccNameOf(v) });
  return [...seen.values()].filter((m) => !cache.refused?.includes(m.value) && !listed.some((x) => x.value === m.value || x.name === m.name));
}
/** Why the list is shorter, for the picker. quiet: { name, where: 'settings' | 'app' | 'env' }; kept: how many are still shown. */
export function quietText(quiet, kept = 0) {
  const where = { settings: 'in Claude Code’s settings.json', app: 'in your saved variables' }[quiet.where] || 'in Linux';
  return `${quiet.name} is set ${where}, so Claude Code lists only the models built into it. ${kept ? 'The ones it leaves out are still here and are asked for by name.' : 'Others of your plan may be missing.'}`;
}

/** The picker's entries: Chronicle model objects (not in state.models – helpers and fallbacks never pick them). */
export function ccModelEntries(cache) {
  const list = cache?.models?.length ? cache.models : [{ value: 'default', name: 'Claude Code – default model', placeholder: true }];
  return list.map((o) => {
    const levels = cache?.effort?.[o.value] || [];
    return {
      id: ccModelId(o.value),
      name: o.name,
      ccValue: o.value,
      source: 'claudecode',
      ...(o.description ? { description: o.description } : {}),
      ...(o.placeholder ? { placeholder: true } : {}),
      ...(o.kept ? { kept: true } : {}),
      capabilities: { reasoning: { supported: levels.length > 0, effort: levels } },
    };
  });
}

const ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
/**
 * Chronicle's 🧠 effort for this model → the adapter's effort value. The chip offers the adapter's own levels, so
 * this is mostly the same word; a level the current model does not have goes to the nearest one, and none
 * ("default") is Claude Code's own setting. → a value to set, or null when the model has no effort option.
 */
export function mapEffort(want, effort) {
  if (!effort) return null;
  const levels = effort.levels || [];
  if (!want || want === 'default') return effort.hasDefault ? 'default' : null;
  if (levels.includes(want)) return want;
  const i = ORDER.indexOf(want);
  if (i < 0 || !levels.length) return effort.hasDefault ? 'default' : null;
  let best = null;
  for (const l of levels) {
    const j = ORDER.indexOf(l);
    if (j < 0) continue;
    if (!best || Math.abs(j - i) < Math.abs(ORDER.indexOf(best) - i) || (Math.abs(j - i) === Math.abs(ORDER.indexOf(best) - i) && j < ORDER.indexOf(best))) best = l;
  }
  return best || (effort.hasDefault ? 'default' : null);
}

/**
 * What to send so the session runs `model`: [configId, value] or null (already, or not offered).
 * byName: also one that is not in the list – Claude Code runs models it does not list, and says no itself (decision 736).
 */
export function modelStep(configOptions, model, { byName = false } = {}) {
  if (!model) return null;
  const cfg = readConfig(configOptions);
  if (!cfg.models.length || cfg.model === model) return null;
  return (byName && model !== 'default') || cfg.models.some((o) => o.value === model) ? ['model', model] : null;
}
/** Does the session run `model`, maybe under another value ("claude-fable-5-2" is listed as "fable", named Fable 5.2)? */
export function runsModel(configOptions, model, name = ccNameOf(model)) {
  const cfg = readConfig(configOptions);
  return cfg.model === model || (cfg.model !== 'default' && cfg.models.find((o) => o.value === cfg.model)?.name === name);
}
/** …and the effort step after it (checked against the options as the model step left them). */
export function effortStep(configOptions, want) {
  const cfg = readConfig(configOptions);
  const v = mapEffort(want, cfg.effort);
  // its own id: 'effort' (claude-agent-acp), 'thought_level' (Antigravity)
  return v && v !== cfg.effort.current ? [findOpt(configOptions, 'effort', 'thought_level').id, v] : null;
}

/**
 * Which Claude Code model a chat uses, or null for a normal chat. A chat picked for Claude Code keeps it
 * (`conv.acp.cc`); the card's "Claude Code (phone)" chats keep their agent (its default model, or one picked); a chat with
 * no messages of its own yet follows the last pick (settings.ccPick), as new chats follow the last model – but not
 * roleplay or group chats (those pick for themselves; a group: decision 622), and only while Claude Code is set up
 * (`ready`).
 * preset: the Claude Code model a roleplay's preset names (decision 388). A new roleplay with that preset starts on
 * it, unless a model was picked by hand in the chat (`conv.modelPin`), as a preset's normal model does.
 */
export function ccModelFor(conv, settings, { ready = false, agentId = 'acp_claude_phone', rp = false, follow = true, preset = '' } = {}) {
  if (!conv) return null;
  if (conv.acp) return conv.acp.agentId === agentId ? conv.acp.model || 'default' : null;
  if (!ready || rp) return null;
  if ((conv.messages || []).some((m) => !m.greeting)) return null;
  if (preset && !conv.modelPin) return preset;
  // a new chat in a folder with its own model (decision 614) starts on that, not on the last pick
  if (conv.pinOwn && conv.modelPin) return null;
  return follow && settings?.ccPick ? settings.ccPick : null;
}

/** At send: make the chat a Claude Code chat when its model says so. → true when it goes to Claude Code. */
export function routeToClaudeCode(conv, settings, opts = {}) {
  const v = ccModelFor(conv, settings, opts);
  if (!v) return false;
  if (!conv.acp) conv.acp = { agentId: opts.agentId || 'acp_claude_phone', cc: true, model: v };
  return true;
}

/**
 * The first prompt of a new Claude Code session in a chat that already has messages (a chat switched over, or back):
 * the conversation so far, so Claude Code is not starting blind. The newest part is kept when it is long.
 */
// a new session gets the chat so far: up to ~250,000 characters (~60K tokens), the newest kept – it was 12,000, which
// left a long roleplay with a few pages of its story (decision 252). Roleplays name the speakers.
export const EARLIER_MAX = 250000;
/** Whether a new session given these messages as text misses the start of them (decision 608: then the story memory goes too). */
export const earlierIsCut = (messages, max = EARLIER_MAX) => (messages || []).reduce((n, m) => n + (typeof m.content === 'string' && !m.hidden ? m.content.length + 2 : 0), 0) > max * 0.98;
export function withEarlierTurns(messages, text, max = EARLIER_MAX, { userName = 'User', charName = 'Assistant', nameOf = () => '' } = {}) {
  // the greeting (the roleplay's opening, the one picked among its alternates) is part of the story (decision 281): it
  // was left out, so Claude Code answered the user's first line with an opening of its own
  const earlier = (messages || []).filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.hidden && !(m.acpUnsent && m.role === 'assistant') && typeof m.content === 'string' && m.content.trim());
  if (!earlier.length) return text;
  const who = (m) => nameOf(m) || charName; // a group: each reply under its speaker's name (decision 622)
  const line = (m) => (m.greeting ? `${who(m)} (the story's opening – already written, continue from it): ${cardPicText(m.content.trim())}` : `${m.role === 'user' ? userName : who(m)}: ${cardPicText(m.content.trim())}`);
  let body = earlier.map(line).join('\n\n');
  if (body.length > max) body = '…' + body.slice(-max);
  return `Earlier in this chat (before you joined it, for context):\n\n${body}\n\n---\n\n${text}`;
}

// ---------- subscription usage (the adapter's "/usage" markdown) ----------
const unescape = (s) => s.replace(/\\([\\`*_[\]<>|])/g, '$1');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ZONES = { UTC: 0, GMT: 0, Z: 0, PST: -8, PDT: -7, MST: -7, MDT: -6, CST: -6, CDT: -5, EST: -5, EDT: -4, AKST: -9, AKDT: -8, HST: -10 };

/** "Nov 14, 3:00 PM UTC" (Intl "en", short month, the zone of Linux) → epoch ms, or null. The year is the one that puts it nearest to now. */
export function parseResetText(text, now = Date.now()) {
  const m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{1,2}):(\d{2})[\s  ]*([AP]M)?[\s  ]*(.*)$/i.exec(String(text || '').trim());
  if (!m) return null;
  const mon = MONTHS.indexOf(m[1].toLowerCase());
  if (mon < 0) return null;
  let h = Number(m[3]) % (m[5] ? 12 : 24);
  if (m[5] && m[5].toUpperCase() === 'PM') h += 12;
  const zone = m[6].trim().toUpperCase();
  let off;
  const g = /^(?:GMT|UTC)([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zone);
  if (g) off = (g[1] === '-' ? -1 : 1) * (Number(g[2]) * 60 + Number(g[3] || 0));
  else if (zone in ZONES) off = ZONES[zone] * 60;
  else if (!zone) off = 0;
  else return null;
  const y = new Date(now).getUTCFullYear();
  const at = (yr) => Date.UTC(yr, mon, Number(m[2]), h, Number(m[4])) - off * 60000;
  return [y - 1, y, y + 1].map(at).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

/** Which window a label is: '5h', 'week', 'opus', 'sonnet' or a model-scoped week ('model'). */
function windowKey(label) {
  const l = label.toLowerCase();
  if (/5-hour|five.hour|session/.test(l)) return '5h';
  if (/all models|^weekly$/.test(l)) return 'week';
  if (l === 'weekly · opus') return 'opus';
  if (l === 'weekly · sonnet') return 'sonnet';
  return 'model';
}

/**
 * The "/usage" reply → { windows: [{ key, label, pct, resetsAt }], at } or null when it has no limits in it (an
 * API-key sign-in, an answer in another shape, an error). The account e-mail / organisation are never in it and are
 * not looked for; the plan line ("Claude max subscription usage") is left out too.
 */
export function parseUsageMarkdown(md, now = Date.now()) {
  const windows = [];
  for (const line of String(md || '').split('\n')) {
    const m = /^\*\*(.+?)\*\*\s*[—–-]\s*\*\*(\d+(?:\.\d+)?)%\*\*(?:\s*·\s*Resets\s+(.+))?\s*$/.exec(line.trim());
    if (!m) continue;
    const label = unescape(m[1]).trim();
    const pct = Math.max(0, Math.min(100, Number(m[2])));
    windows.push({ key: windowKey(label), label, pct, resetsAt: m[3] ? parseResetText(m[3], now) : null });
  }
  return windows.length ? { windows, at: now } : null;
}

const SHORT = { '5h': '5h', week: 'wk', month: 'mo' };
/** A plan's limits in one line, the fullest of each length: "5h 7% · wk 50%". Every limit is named, whatever its length (decision 632). */
export function usageLine(windows) {
  const most = new Map();
  for (const w of windows || []) {
    const name = SHORT[w.key] || /^\d+\s?[a-z]\b/i.exec(String(w.label || '').split(' · ').pop())?.[0].replace(/\s/, '') || 'limit';
    most.set(name, Math.max(most.get(name) ?? 0, Math.max(0, Math.min(100, w.pct))));
  }
  const at = (n) => (Object.values(SHORT).indexOf(n) + 1 || 9);
  return [...most].sort((a, b) => at(a[0]) - at(b[0])).slice(0, 3).map(([n, p]) => `${n} ${Math.round(p)}%`).join(' · ');
}
/**
 * The usage as it stands now (decision 479): a window whose reset time passed after Claude Code was last asked is back
 * at 0 (`wasReset`) – before, it kept the old figure with "resets now" until Claude Code was asked again, which in the
 * background happens only while it runs.
 */
export function usageNow(u, now = Date.now()) {
  if (!u?.windows) return u;
  return { ...u, windows: u.windows.map((w) => (w.resetsAt && w.resetsAt <= now && (u.at || 0) < w.resetsAt ? { ...w, pct: 0, wasReset: true } : w)) };
}
/** A reset has passed since Claude Code was last asked: what it said is out of date. */
export const resetSinceAsked = (u, now = Date.now()) => !!u?.windows?.some((w) => w.resetsAt && w.resetsAt <= now && (u.at || 0) < w.resetsAt);
/** The next reset still to come, or 0. */
export function nextReset(u, now = Date.now()) {
  const t = Math.min(...(u?.windows || []).map((w) => w.resetsAt).filter((x) => x > now));
  return Number.isFinite(t) ? t : 0;
}

/** Minutes east of UTC of a zone at a time: "" = the phone's own, GMT+8 / PST / an IANA name (Asia/Manila); null if unknown. */
function zoneOffset(zone, at) {
  if (!zone) return -new Date(at).getTimezoneOffset();
  const g = /^(?:GMT|UTC)\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(zone);
  if (g) return (g[1] === '-' ? -1 : 1) * (Number(g[2]) * 60 + Number(g[3] || 0));
  if (zone.toUpperCase() in ZONES) return ZONES[zone.toUpperCase()] * 60;
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(at));
    const v = (k) => Number(p.find((x) => x.type === k)?.value);
    const wall = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'));
    return Math.round((wall - Math.floor(at / 6e4) * 6e4) / 6e4);
  } catch {
    return null;
  }
}

/**
 * A reset time as Claude Code's own /usage writes it (decision 481): "2pm (Asia/Manila)", "Dec 18, 5am (Asia/Manila)",
 * "Dec 18 at 5:00 AM", and the adapter's "Dec 18, 5:00 AM GMT+8". A time with no day is the next time it comes.
 */
export function parseResetLoose(text, now = Date.now()) {
  const strict = parseResetText(text, now);
  if (strict) return strict;
  let t = String(text || '').trim().replace(/\.$/, '');
  let zone = '';
  const z = /\(([^)]+)\)\s*$/.exec(t) || /\s+((?:GMT|UTC)\s*[+-]\d{1,2}(?::?\d{2})?|[A-Za-z]+\/[A-Za-z_/+-]+|[A-Z]{2,5})$/.exec(t);
  if (z) {
    zone = z[1].trim();
    t = t.slice(0, z.index).trim();
  }
  const m = /^(?:(?:on\s+)?(?:[A-Za-z]{3}[a-z]*,?\s+)?([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s*(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/i.exec(t) || /^(?:(?:on\s+)?([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s*(?:at\s+)?)?(\d{1,2}):(\d{2})()$/i.exec(t);
  if (!m) return null;
  let h = Number(m[3]) % (m[5] ? 12 : 24);
  if (m[5] && /^p/i.test(m[5])) h += 12;
  const min = Number(m[4] || 0);
  if (zoneOffset(zone, now) == null) return null;
  // the wall-clock time in that zone → UTC (looked at twice, for a summer-time change in between)
  const toUtc = (wall) => {
    let u = wall - zoneOffset(zone, wall) * 6e4;
    const o = zoneOffset(zone, u);
    if (o != null) u = wall - o * 6e4;
    return u;
  };
  if (m[1]) {
    const mon = MONTHS.indexOf(m[1].toLowerCase());
    if (mon < 0) return null;
    const y = new Date(now).getUTCFullYear();
    return [y - 1, y, y + 1].map((yr) => toUtc(Date.UTC(yr, mon, Number(m[2]), h, min))).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
  }
  const here = new Date(now + zoneOffset(zone, now) * 6e4); // the date in that zone now
  const day = (d) => toUtc(Date.UTC(here.getUTCFullYear(), here.getUTCMonth(), here.getUTCDate() + d, h, min));
  return day(0) > now - 6e4 ? day(0) : day(1);
}

/**
 * Claude Code's own /usage text (decision 481): the adapter sends it when its structured read of the usage fails or
 * takes over 5 s – likely in the phone's Linux. "Current session ███ 15% used Resets 2pm (Asia/Manila)", "Current week
 * (all models)", "Current week (Fable)"; the label, the figure and the reset on one line or on lines of their own.
 */
export function parseUsagePlain(text, now = Date.now()) {
  const lines = String(text || '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .split('\n')
    .map((l) => l.replace(/[█▉▊▋▌▍▎▏░▒▓│▕▐■□]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const windows = [];
  let cur = null;
  for (const l of lines) {
    const reset = /\bResets?\s+(?:at\s+)?(.+)$/i.exec(l);
    const pct = /(\d+(?:\.\d+)?)\s*%/.exec(reset ? l.slice(0, reset.index) : l);
    const head = (pct ? l.slice(0, pct.index) : reset ? l.slice(0, reset.index) : l).replace(/[·:—–|-]+\s*$/, '').replace(/^[#*>\s-]+|\**$/g, '').trim();
    const w = /^(?:current\s+)?(session|5-hour(?:\s+limit)?|five-hour(?:\s+limit)?|week(?:ly)?)\b(?:\s*[·(]\s*([^)]+?)\)?)?$/i.exec(head);
    if (w) {
      const weekly = /^week/i.test(w[1]);
      const which = (w[2] || '').trim();
      const label = !weekly ? '5-hour limit' : !which || /^all/i.test(which) ? 'Weekly · all models' : `Weekly · ${which}`;
      cur = { key: windowKey(label), label, pct: null, resetsAt: null };
      windows.push(cur);
    }
    if (!cur) continue;
    if (pct && cur.pct == null) cur.pct = Math.max(0, Math.min(100, Number(pct[1])));
    if (reset && cur.resetsAt == null) cur.resetsAt = parseResetLoose(reset[1], now);
  }
  const got = windows.filter((x) => x.pct != null);
  return got.length ? { windows: got, at: now } : null;
}
/** The usage from either form of Claude Code's answer, or null. */
export const parseUsageAnswer = (text, now = Date.now()) => parseUsageMarkdown(text, now) || parseUsagePlain(text, now);

const pctText = (p) => `${Math.round(p)}%`;
/** "5 h: 32% · week: 61%" for the picker's section header (sep ': '), "5 h 32% · week 61%" for the drawer (sep ' '). */
export function usageSummary(u, sep = ': ', now = Date.now()) {
  if (!u?.windows?.length) return '';
  u = usageNow(u, now);
  const five = u.windows.find((w) => w.key === '5h');
  const week = u.windows.find((w) => w.key === 'week');
  return [five && `5 h${sep}${pctText(five.pct)}`, week && `week${sep}${pctText(week.pct)}`].filter(Boolean).join(' · ');
}
