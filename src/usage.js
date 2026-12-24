// Local usage log: tokens per day and model, for every request the app makes
// (chat replies, tool steps, memory, titles, compaction…). Stored in localStorage, ~90 days.
import { isFree } from './models.js';
import { LONG_PROMPT } from './claudeprices.js';

const KEY = 'ocm.usageLog';
const KEEP_DAYS = 90;

const dayKey = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

/**
 * A model's price per million tokens, and whether one is known (decision 275). A model with no price (a custom
 * endpoint that lists none, one no longer in the list) counted as $0 – the usage view now says "price unknown" for it.
 * Free ones, the on-device model and Claude Code (the subscription) are known to cost nothing per token.
 */
export function modelPrice(models, id) {
  const m = (models || []).find((x) => x.id === id);
  const p = m?.cost?.text || {};
  const known = typeof p.input?.price === 'number' || typeof p.output?.price === 'number' || /^(local|cc|agy|codex):/.test(String(id || '')) || m?.source === 'local' || m?.source === 'claudecode' || m?.source === 'antigravity' || m?.source === 'codex' || (!!m && isFree(m));
  return { p, known };
}
/**
 * The tokens of one request as the log keeps them (decision 612): in (all of the prompt), out, cached (read from the
 * provider's cache), w5 / w1 (stored in it for five minutes / an hour – Anthropic asks more for those than for plain
 * input), and hi: the same again when the prompt is so long that a model may ask more for the whole request.
 */
const num = (v) => Number(v) || 0;
export function tokensOf(usage) {
  const u = usage || {};
  // as numbers: a server that sends "1000" had them put one after the other (decision 650)
  const x = { in: num(u.prompt_tokens ?? u.input_tokens), out: num(u.completion_tokens ?? u.output_tokens), cached: num(u.prompt_tokens_details?.cached_tokens ?? u.cache_read_input_tokens) };
  const write = u.cache_creation_input_tokens ?? u.prompt_tokens_details?.cache_write_tokens; // OpenRouter's name for it (decision 627)
  if (write == null) return x; // not Anthropic's API: none of this is billed apart
  const w1 = num(u.cache_creation_1h_tokens);
  if (write - w1 > 0) x.w5 = write - w1;
  if (w1) x.w1 = w1;
  if (x.in > LONG_PROMPT) x.hi = { ...x };
  return x;
}
/** Adds one request's (or one day's) tokens to a sum. */
export function addTokens(sum, x) {
  for (const k of ['in', 'out', 'cached']) sum[k] = (sum[k] || 0) + (x[k] || 0);
  for (const k of ['w5', 'w1']) if (x[k]) sum[k] = (sum[k] || 0) + x[k];
  if (x.hi) addTokens((sum.hi ||= {}), x.hi);
  return sum;
}
const flatValue = (p, x) => {
  const input = p.input?.price || 0;
  const cache = p.input?.cache || {};
  const [cached, w5, w1] = [x.cached || 0, x.w5 || 0, x.w1 || 0];
  return ((x.in - cached - w5 - w1) * input + cached * (cache.read ?? input) + w5 * (cache.write ?? input) + w1 * (cache.write1h ?? input) + x.out * (p.output?.price || 0)) / 1e6;
};
/** What tokens cost at a price; requests with a very long prompt at the model's price for those, when it has one. */
export const tokenValue = (p, x) => flatValue(p, x) + (p.long && x.hi ? flatValue(p.long, x.hi) - flatValue(p, x.hi) : 0);

const CHATS_KEY = 'ocm.usageChats';
const SESSION_SUFFIX = /-(memory|title|compact|group|story|vision|helper|lore|card-edit|tidy|episode|tracker|correct|polish|delegate|btw|advisor|council|recap)$/;
/** The chat a request belonged to (side requests use `<chat id>-<kind>` as their session id). */
export const chatIdOf = (sessionId) => String(sessionId || '').replace(SESSION_SUFFIX, '');
function loadChats() {
  try {
    return JSON.parse(localStorage.getItem(CHATS_KEY) || '{}');
  } catch {
    return {};
  }
}
function recordChat(chatId, model, x) {
  if (!chatId) return;
  const all = loadChats();
  const c = (all[chatId] ||= { t: 0, models: {} });
  const m = (c.models[model] ||= { in: 0, out: 0, cached: 0, reqs: 0 });
  addTokens(m, x);
  m.reqs += 1;
  c.t = Date.now();
  const ids = Object.keys(all);
  if (ids.length > 300) for (const id of ids.sort((a, b) => all[a].t - all[b].t).slice(0, ids.length - 300)) delete all[id];
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(all));
  } catch {
    /* full */
  }
}

// ---------- where the tokens went: per day, per source (reply, a tool, an MCP server, a helper job) and model ----------
const SRC_KEY = 'ocm.usageSrc';
const SRC_NAMES = { reply: 'Replies', memory: 'Memory', title: 'Chat titles', compact: 'Compaction', group: 'Group turn-taking', story: 'Story memory', tracker: 'Scene tracker', lore: 'Lore suggestions', vision: 'Image reading', helper: 'Helpers', correct: 'Corrections', polish: 'Polish', delegate: 'Helper agents', 'card-edit': 'Card editing', tidy: 'Memory tidy-up', episode: 'Episodes', test: 'Prompt tests', persona: 'Persona creation', btw: 'Side questions (/btw)', advisor: 'Advisor', council: 'Council (/council)', recap: 'Recaps (/recap)' };
/** A readable name for a source key. */
export function sourceName(src) {
  const s = String(src || 'reply');
  if (s.startsWith('tool:')) return `Tool: ${s.slice(5)}`;
  if (s.startsWith('mcp:')) return `MCP: ${s.slice(4)}`;
  return SRC_NAMES[s] || s;
}
/** The source of a request from what the app knows: an explicit one, else the side-request suffix of the session id. */
export function sourceOf(source, sessionId, kind) {
  if (source) return source;
  const sid = String(sessionId || '');
  const suf = sid.match(/-(memory|title|compact|group|story|vision|helper|lore|card-edit|tidy|episode|tracker|correct|polish|btw|advisor|council|recap)$/)?.[1];
  if (suf) return suf;
  const pre = sid.match(/^(card-edit|persona|shorten|tidy|test)\b/)?.[1];
  if (pre) return pre === 'shorten' ? 'tidy' : pre;
  return kind === 'helper' ? 'helper' : 'reply';
}
/** The tools a step's tokens are put down to: the tool calls of the round just before it. MCP tools by server. */
export function sourceOfCalls(calls, mcpServers = []) {
  const names = (calls || []).map((c) => c?.name).filter(Boolean);
  if (!names.length) return 'reply';
  const n = names[0];
  if (n.startsWith('mcp_')) {
    const server = mcpServers.find((s) => n.startsWith(`mcp_${s}_`));
    return `mcp:${server || n.slice(4).split('_')[0]}`;
  }
  return n === 'delegate' ? 'delegate' : `tool:${n}`;
}
function recordSource(src, model, t) {
  let all;
  try {
    all = JSON.parse(localStorage.getItem(SRC_KEY) || '{}');
  } catch {
    all = {};
  }
  const day = (all[dayKey()] ||= {});
  const x = ((day[src] ||= {})[model] ||= { in: 0, out: 0, cached: 0, reqs: 0 });
  addTokens(x, t);
  x.reqs += 1;
  const cutoff = dayKey(Date.now() - KEEP_DAYS * 864e5);
  for (const k of Object.keys(all)) if (k < cutoff) delete all[k];
  try {
    localStorage.setItem(SRC_KEY, JSON.stringify(all));
  } catch {
    /* full */
  }
}
/** The last `days` days by source, biggest first: [{ src, name, in, out, reqs, value }]. */
export function sourceSpend(models, days = 30) {
  let all;
  try {
    all = JSON.parse(localStorage.getItem(SRC_KEY) || '{}');
  } catch {
    all = {};
  }
  const from = dayKey(Date.now() - (days - 1) * 864e5);
  const out = {};
  for (const [d, srcs] of Object.entries(all)) {
    if (d < from) continue;
    for (const [src, byModel] of Object.entries(srcs)) {
      const r = (out[src] ||= { src, name: sourceName(src), in: 0, out: 0, reqs: 0, value: 0, unpriced: false });
      for (const [model, x] of Object.entries(byModel)) {
        const { p, known } = modelPrice(models, model);
        r.in += x.in;
        r.out += x.out;
        r.reqs += x.reqs;
        r.value += tokenValue(p, x);
        if (!known && x.in + x.out) r.unpriced = true;
      }
    }
  }
  return Object.values(out).sort((a, b) => b.in + b.out - (a.in + a.out));
}

export function recordUsage(model, usage, kind = 'chat', chatId = '', source = 'reply') {
  if (!usage) return;
  const x = tokensOf(usage);
  if (!x.in && !x.out) return;
  recordChat(chatId, model, x);
  recordSource(source || 'reply', model, x);
  const log = load();
  const day = (log[dayKey()] ||= {});
  const m = (day[model] ||= { in: 0, out: 0, cached: 0, reqs: 0, kinds: {} });
  addTokens(m, x);
  m.reqs += 1;
  m.kinds[kind] = (m.kinds[kind] || 0) + 1;
  const cutoff = dayKey(Date.now() - KEEP_DAYS * 864e5);
  for (const k of Object.keys(log)) if (k < cutoff) delete log[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(log));
  } catch {
    /* full */
  }
}

/** { days: [{day, in, out, reqs, value}], models: [{model, in, out, reqs, value}], totals: {today, week, month} } */
export function usageSummary(models, days = 30) {
  const log = load();
  const value = (id, x) => tokenValue(modelPrice(models, id).p, x);
  const unknown = (id, x) => !modelPrice(models, id).known && x.in + x.out > 0;
  const list = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(Date.now() - i * 864e5);
    const day = log[k] || {};
    const row = { day: k, in: 0, out: 0, reqs: 0, value: 0, unpriced: false };
    for (const [id, x] of Object.entries(day)) {
      row.in += x.in;
      row.out += x.out;
      row.reqs += x.reqs;
      row.value += value(id, x);
      if (unknown(id, x)) row.unpriced = true;
    }
    list.push(row);
  }
  const byModel = {};
  for (const k of Object.keys(log)) {
    if (k < dayKey(Date.now() - (days - 1) * 864e5)) continue;
    for (const [id, x] of Object.entries(log[k])) {
      const t = (byModel[id] ||= { model: id, in: 0, out: 0, cached: 0, reqs: 0, value: 0 });
      addTokens(t, x);
      t.reqs += x.reqs;
    }
  }
  for (const t of Object.values(byModel)) {
    t.value = value(t.model, t);
    t.unpriced = unknown(t.model, t);
  }
  const sum = (rows) => rows.reduce((a, r) => ({ in: a.in + r.in, out: a.out + r.out, reqs: a.reqs + r.reqs, value: a.value + r.value, unpriced: a.unpriced || r.unpriced }), { in: 0, out: 0, reqs: 0, value: 0, unpriced: false });
  return {
    days: list,
    models: Object.values(byModel).sort((a, b) => b.in + b.out - (a.in + a.out)),
    totals: { today: sum(list.slice(-1)), week: sum(list.slice(-7)), month: sum(list) },
  };
}

/** Tokens used today (all requests). */
export function todayTokens() {
  const day = load()[dayKey()] || {};
  return Object.values(day).reduce((n, x) => n + x.in + x.out, 0);
}
export const todayKey = dayKey;

/** Per chat, biggest first: [{ id, in, out, reqs, value, t }]. */
export function chatSpend(models) {
  const rows = [];
  for (const [id, c] of Object.entries(loadChats())) {
    const r = { id, in: 0, out: 0, reqs: 0, value: 0, t: c.t, unpriced: false };
    for (const [model, x] of Object.entries(c.models)) {
      const { p, known } = modelPrice(models, model);
      r.in += x.in;
      r.out += x.out;
      r.reqs += x.reqs;
      r.value += tokenValue(p, x);
      if (!known && x.in + x.out) r.unpriced = true;
    }
    rows.push(r);
  }
  return rows.sort((a, b) => b.in + b.out - (a.in + a.out));
}

/**
 * What one chat has used so far, with its helpers and side requests (decision 630): { tokens, value }. A run's own share
 * is the difference between two of these. The on-device model costs nothing and is not counted.
 */
export function chatTotals(models, chatId) {
  const sum = { tokens: 0, value: 0 };
  for (const [model, x] of Object.entries(loadChats()[chatId]?.models || {})) {
    if (model.startsWith('local:')) continue;
    sum.tokens += x.in + x.out;
    sum.value += tokenValue(modelPrice(models, model).p, x);
  }
  return sum;
}
export const fmtUsd = (v) => `$${v < 1 ? v.toFixed(3).replace(/0$/, '') : v.toFixed(2)}`;
/** The limit one reply has passed, in words, or ''. from / now: chatTotals; usd and millions: 0 = no limit. */
export function passedLimit(from, now, { usd = 0, millions = 0 } = {}) {
  const value = now.value - from.value;
  const tokens = now.tokens - from.tokens;
  if (usd > 0 && value >= usd) return `${fmtUsd(value)} (limit ${fmtUsd(usd)})`;
  if (millions > 0 && tokens >= millions * 1e6) return `${(tokens / 1e6).toFixed(tokens < 1e6 ? 2 : 1)}M tokens (limit ${millions}M)`;
  return '';
}

export const clearUsage = () => {
  localStorage.removeItem(KEY);
  localStorage.removeItem(CHATS_KEY);
  localStorage.removeItem(SRC_KEY);
};
