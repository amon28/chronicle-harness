// OpenCode Go API client.
// On Android (Capacitor) requests go through the native GoStream plugin, which
// streams over HttpURLConnection and so isn't subject to browser CORS rules.
// In a plain browser, requests go to an optional proxy (see /proxy).
import { hideOwnKeys } from './ownkeys.js';
import { agentOfModel } from './phoneagents.js';
import { isMistral, mistralToolIds, signedCalls, wantsSignatures } from './toolids.js';
import { picturesRefused, plainNetworkError, streamErrorText, withRetryAfter } from './transient.js';
import { bridgeBytes } from './bridgebytes.js';
import { oneListener } from './onelistener.js';
import { modelAbilities } from './modelcaps.js';
import { Capacitor, registerPlugin, CapacitorHttp } from '@capacitor/core';
import { recordUsage, chatIdOf, sourceOf } from './usage.js';
import { isLocalModel, localModels, streamLocal, syncOnDevice } from './localllm.js';
import { POINT_BEFORE } from './rp.js';
import { responsesBody, responsesEvents, responsesOnly } from './responses.js';
import { ANTHROPIC_BASE, ANTHROPIC_DEFAULT_MODEL, anthropicBase, anthropicModel, anthropicParams, goStreamFetch, listAnthropicModels, runAnthropicStream, describeAnthropicError } from './anthropic.js';
import { b64FromBytes, bytesFromB64 } from './bytes64.js';

export const GO_BASE = import.meta.env.VITE_GO_BASE || 'https://opencode.ai/inference/go';
const CHAT_PATH = '/openai/v1/chat/completions';
const RESPONSES_PATH = '/openai/v1/responses';
const MODELS_PATH = '/v1/models';
// Same usage endpoint the opencode CLI polls for the Go allowance meters.
const USAGE_URL = import.meta.env.VITE_GO_USAGE_URL || 'https://opencode.ai/zen/go/v1/usage';
const CLIENT_NAME = 'chronicle';
const USER_AGENT = `${CLIENT_NAME}/1.1 (Android)`;

const isNative = Capacitor.isNativePlatform();
const GoStream = isNative ? oneListener(registerPlugin('GoStream')) : null;

export const needsProxy = !isNative;

function baseUrl(settings) {
  if (!isNative && settings.proxyUrl) return settings.proxyUrl.replace(/\/+$/, '');
  return GO_BASE;
}

// Mirrors the session headers the opencode CLI sends with every model request
// (x-opencode-session routes the request + enables prompt caching on Go).
function headers(settings, sessionId) {
  const h = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    Authorization: `Bearer ${settings.apiKey}`,
    'x-opencode-session': sessionId,
  };
  if (isNative) {
    Object.assign(h, {
      'User-Agent': USER_AGENT,
      'x-opencode-client': CLIENT_NAME,
      'x-opencode-session-id': sessionId,
      'x-session-affinity': sessionId,
    });
  } else h['x-client'] = USER_AGENT;
  return h;
}

/**
 * OpenCode Go allowance: { rolling, weekly, monthly } each { percent, limited, resetsAt(ms) },
 * or null if the key can't see usage (403).
 */
export async function getUsage(settings) {
  if (!settings.apiKey) return null;
  const h = { Authorization: `Bearer ${settings.apiKey}` };
  // The opencode CLI sends the Console workspace (org) id with this request.
  if (settings.workspaceId) h['x-opencode-org-id'] = settings.workspaceId;
  // This endpoint doesn't answer CORS preflights, so on Android it must go through native HTTP.
  const url = globalThis.__ocmUsageUrl || USAGE_URL; // tests point it at the mock server
  const res = isNative ? await nativeGet(url, { ...h, 'User-Agent': USER_AGENT }) : await webGet(url, h);
  if (res.status === 403) return null;
  if (res.status >= 400) throw new Error(describeError(res.status, res.body));
  const { usage } = JSON.parse(res.body);
  const meter = (m) =>
    m && {
      percent: Number(m.percent) || 0,
      limited: m.status === 'rate-limited',
      resetsAt: typeof m.resetsAt === 'number' ? (m.resetsAt < 1e12 ? m.resetsAt * 1000 : m.resetsAt) : Date.parse(m.resetsAt),
    };
  return usage ? { rolling: meter(usage.rolling), weekly: meter(usage.weekly), monthly: meter(usage.monthly) } : null;
}

// OpenCode Zen (pay-as-you-go) also lists free models – e.g. "Crouton Alpha Free" – that aren't in the
// Go list. They're served from Zen's own endpoint; the app routes requests per model.
const ZEN_MODELS_URL = 'https://opencode.ai/zen/v1/models';
const ZEN_CHAT_BASE = 'https://opencode.ai/inference/openai/v1';
const modelRoutes = {}; // model id -> chat completions base URL (Zen) or { provider, apiModel } (custom endpoints)
let providersById = {};
// OpenCode Go models offered only through the Responses API (decision 550) -> the thinking levels they take
const responsesModels = new Map();
/** Whether this model's requests go to OpenCode Go's Responses API. */
export const usesResponses = (model) => responsesModels.has(String(model || ''));
export function setModelRoutes(models, providers) {
  if (providers) providersById = Object.fromEntries(providers.map((p) => [p.id, p]));
  for (const k of Object.keys(modelRoutes)) delete modelRoutes[k];
  responsesModels.clear();
  for (const m of models || []) {
    if (!m.source && responsesOnly(m)) responsesModels.set(m.id, m.capabilities?.reasoning?.effort || []);
    if (m.source === 'zen') modelRoutes[m.id] = m.api?.['chat-completions']?.base_url || ZEN_CHAT_BASE;
    else if (m.source === 'custom') modelRoutes[m.id] = { providerId: m.providerId, apiModel: m.apiModel, ...(m.anthropic ? { anthropic: m.anthropic } : {}), ...(m.responsesOnly ? { responsesOnly: true } : {}) };
  }
}

/**
 * Where a model's requests go (decision 420). A custom endpoint's model id is "<endpoint id>:<model>": when no model
 * list named it this time (the endpoint did not answer at a start, a persona still names it) it is found by its
 * endpoint all the same – it was sent to OpenCode Go before ("Model pv…:local-pc isn't included in OpenCode Go").
 * An id of an endpoint that is no longer in Settings is refused, not sent to OpenCode.
 */
export function routeOf(model) {
  const id = String(model || '');
  const known = modelRoutes[id];
  // (the list of an earlier start still has the models of an endpoint that was removed: they went to OpenCode, decision 715)
  if (known) return known.providerId && !providersById[known.providerId] ? { missing: known.providerId } : known;
  const i = id.indexOf(':');
  if (i <= 0) return null;
  const pid = id.slice(0, i);
  if (providersById[pid]) return { providerId: pid, apiModel: id.slice(i + 1) };
  if (/^pv[0-9a-z-]{1,12}$/i.test(pid)) return { missing: pid };
  return null;
}

// ---------- custom OpenAI-compatible endpoints (e.g. Chub's https://inference.chub.ai/soji/v1) ----------
export const PROVIDER_PRESETS = {
  // Chub sits behind Cloudflare, which rejects the native HTTP client; its API allows browser (CORS) requests,
  // so it goes through the WebView's own fetch (a real Chrome), with only the CH-API-KEY header.
  chub: { name: 'Chub (Soji)', baseUrl: 'https://inference.chub.ai/soji/v1', auth: 'ch-api-key', via: 'browser', models: 'soji', context: 32768, tools: false },
  openai: { name: 'OpenAI-compatible', baseUrl: 'https://', auth: 'bearer', via: 'native', models: '', context: 32768, tools: true },
  // Claude with the user's own API key from platform.claude.com (decision 164) – through the official SDK, not the
  // OpenAI-compatible path. "models" is only the fallback when the live list (client.models.list()) can't be read.
  anthropic: { kind: 'anthropic', name: 'Anthropic (Claude)', baseUrl: ANTHROPIC_BASE, via: 'native', models: ANTHROPIC_DEFAULT_MODEL, context: 1000000, tools: true, vision: true },
};
export const isAnthropic = (p) => p?.kind === 'anthropic';

/** The SDK client for an Anthropic provider (the SDK is loaded the first time Claude is used). */
async function anthropicClient(p) {
  const mod = await import('@anthropic-ai/sdk');
  const A = mod.default;
  if (!p.apiKey) throw new Error('Add your Anthropic API key (from platform.claude.com › API keys) in Settings › Account & models › Custom endpoints › Anthropic (Claude).');
  // Android: through the native GoStream plugin like every other provider (background-safe, no CORS);
  // the web build: the browser's fetch (Anthropic answers CORS for direct browser access)
  const native = isNative && p.via !== 'browser';
  const client = new A({
    apiKey: p.apiKey,
    authToken: null,
    baseURL: anthropicBase(p.baseUrl),
    dangerouslyAllowBrowser: true, // the key is the user's own and stays on this phone
    fetch: native ? goStreamFetch(GoStream) : (url, init) => globalThis.fetch(url, init),
  });
  return { A, client };
}

export function providerHeaders(p) {
  const h = { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' };
  if (p.apiKey) {
    if (p.auth === 'ch-api-key' || p.auth === 'both-chub') h['CH-API-KEY'] = p.apiKey;
    if (p.auth === 'x-api-key') h['x-api-key'] = p.apiKey;
    if (p.auth === 'bearer' || p.auth === 'both-chub' || !p.auth) h.Authorization = `Bearer ${p.apiKey}`;
  }
  if (isNative && p.via !== 'browser') h['User-Agent'] = USER_AGENT;
  return h;
}
const viaBrowser = (p) => !isNative || p?.via === 'browser';
async function providerGet(p, url) {
  if (!viaBrowser(p)) return httpGet(url, providerHeaders(p), 15000);
  const { Accept, ...h } = providerHeaders(p);
  delete h['Content-Type'];
  const r = await fetch(url, { headers: h });
  return { status: r.status, body: await r.text() };
}
const trimBase = (u) => String(u || '').trim().replace(/\/+$/, '').replace(/\/(chat\/completions|responses)$/, '');

/**
 * What is left on an endpoint that says so (decision 195): DeepSeek's balance (GET {origin}/user/balance – its API has
 * no usage history; that is on platform.deepseek.com). → { text, available } for the Settings row, or null when the
 * endpoint has no such call.
 */
export const hasBalance = (p) => {
  try {
    return /(^|\.)deepseek\.com$/i.test(new URL(String(p?.baseUrl || '')).hostname);
  } catch {
    return false;
  }
};
export async function providerBalance(p) {
  if (!hasBalance(p)) return null;
  const r = await providerGet(p, new URL(p.baseUrl).origin + '/user/balance');
  if (r.status >= 400) throw new Error(describeError(r.status, r.body));
  const j = JSON.parse(r.body || '{}');
  const sign = { USD: '$', CNY: '¥' };
  const money = (cur, v) => `${sign[cur] ?? (cur ? cur + ' ' : '')}${(Number(v) || 0).toFixed(2)}`;
  const parts = (j.balance_infos || []).map((b) => `${money(b.currency, b.total_balance)} left` + (Number(b.granted_balance) > 0 ? ` (${money(b.currency, b.granted_balance)} of it granted)` : ''));
  return { text: parts.join(', ') || 'no balance', available: j.is_available !== false };
}

/**
 * What a Claude endpoint has spent (decision 208), from Anthropic's Usage and Cost Analytics API with the Admin key
 * the user added (an ordinary API key cannot read it – nor can any key read the credit balance). Daily buckets from
 * the start of this month (UTC), by model. Anthropic's figures run 4–24 h behind and are before credits.
 * → { today, week, month, monthName, models: [[name, dollars]], refreshed } or null without an Admin key.
 */
export const hasSpend = (p) => isAnthropic(p) && !!String(p?.adminKey || '').trim();
export const COST_BETA = 'analytics-usage-cost-2026-08-24';
export function sumSpend(rows, now = Date.now()) {
  const day = (t) => Math.floor(Date.parse(t) / 86400000);
  const today = Math.floor(now / 86400000);
  let todayC = 0;
  let week = 0;
  let month = 0;
  const byModel = new Map();
  for (const r of rows || []) {
    const cents = Number(r?.cost?.amount) || 0;
    const d = day(r.starting_at);
    month += cents;
    if (d >= today - 6) week += cents;
    if (d === today) todayC += cents;
    const m = r?.group?.model || 'other';
    byModel.set(m, (byModel.get(m) || 0) + cents);
  }
  const $ = (c) => c / 100;
  return { today: $(todayC), week: $(week), month: $(month), models: [...byModel].sort((a, b) => b[1] - a[1]).map(([m, c]) => [m, $(c)]) };
}
export async function providerSpend(p, now = new Date()) {
  if (!hasSpend(p)) return null;
  const base = anthropicBase(p.baseUrl);
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const headers = { 'x-api-key': String(p.adminKey).trim(), 'anthropic-version': '2026-10-21', 'anthropic-beta': COST_BETA };
  const rows = [];
  let refreshed = null;
  let page = '';
  for (let i = 0; i < 10; i++) {
    const q = `starting_at=${encodeURIComponent(iso(start))}&ending_at=${encodeURIComponent(iso(tomorrow))}&time_bucket_width=1d&group_by[]=model&order_by=time&limit=1000${page ? `&page=${encodeURIComponent(page)}` : ''}`;
    const r = await httpGet(`${base}/v1/organizations/analytics/cost?${q}`, headers, 20000);
    if (r.status === 401 || r.status === 403) throw new Error(`Anthropic did not accept the Admin key (HTTP ${r.status}) – it must be an Admin API key (sk-ant-admin…), not an ordinary one`);
    if (r.status >= 400) throw new Error(describeError(r.status, r.body));
    const j = JSON.parse(r.body || '{}');
    rows.push(...(j.data || []));
    refreshed = j.data_refreshed_at || refreshed;
    if (!j.has_more || !j.next_page) break;
    page = j.next_page;
  }
  return { ...sumSpend(rows, now.getTime()), monthName: now.toLocaleString(undefined, { month: 'long', timeZone: 'UTC' }), refreshed };
}

/** Models offered by a custom endpoint: GET {base}/models, plus any model names typed in by the user. */
export async function listProviderModels(p) {
  if (isAnthropic(p)) return listAnthropicProvider(p);
  const manual = String(p.models || '').split(',').map((x) => x.trim()).filter(Boolean);
  let fetched = [];
  let error = null;
  try {
    const r = await providerGet(p, trimBase(p.baseUrl) + '/models');
    if (r.status >= 400) throw new Error(describeError(r.status, r.body));
    const j = JSON.parse(r.body);
    fetched = (j.data || j.models || []).map((m) => (typeof m === 'string' ? { id: m } : m)).filter((m) => m.id);
  } catch (e) {
    error = e.message;
  }
  const seen = new Set();
  const list = [...fetched, ...manual.map((id) => ({ id }))].filter((m) => !seen.has(m.id) && seen.add(m.id));
  return {
    error,
    models: list.map((m) => {
      // each model's own abilities when the provider lists them (OpenRouter, Mistral, models.dev…), else the provider's switches
      const a = modelAbilities(m, p);
      return {
        id: `${p.id}:${m.id}`,
        apiModel: m.id,
        name: `${m.name || m.id}`,
        source: 'custom',
        providerId: p.id,
        providerName: p.name,
        description: m.description || `${p.name} · ${m.id}`,
        limit: { context: a.context, output: a.output },
        // a reasoning model offers the usual three 🧠 levels (decision 507: none were offered, and none were sent)
        capabilities: { tools: { supported: a.tools }, reasoning: a.reasoning ? { supported: true, effort: ['low', 'medium', 'high'] } : { supported: false } },
        modalities: { input: a.vision ? ['text', 'image/jpeg', 'image/png'] : ['text'] },
        // the price the provider lists (OpenRouter's pricing) – usage priced these at $0 before (decision 275)
        ...(a.cost ? { cost: a.cost } : {}),
        ...(responsesOnly(m) ? { responsesOnly: true } : {}), // its list says so, as OpenCode's does (decision 612)
        // decision 507: which abilities the endpoint's switches decided, and a name only typed in (not listed by it)
        switches: a.switches,
        ...(!fetched.some((f) => f.id === m.id) ? { typed: true } : {}),
        type: 'chat',
      };
    }),
  };
}

async function listAnthropicProvider(p) {
  let fetched = [];
  let error = null;
  let A = null;
  try {
    const c = await anthropicClient(p);
    A = c.A;
    fetched = await listAnthropicModels(c.client, p);
  } catch (e) {
    error = hideOwnKeys(describeAnthropicError(e, A));
  }
  // a model name typed in (or the default) when the list can't be read; without capability data it is
  // assumed to take adaptive thinking and every effort level
  const have = new Set(fetched.map((m) => m.apiModel));
  const manual = String(p.models || '').split(',').map((x) => x.trim()).filter((id) => id && !have.has(id));
  return { error, models: [...fetched, ...(error ? manual.map((id) => anthropicModel(p, { id })) : [])] };
}

const isFreeModel = (m) => m?.cost?.text?.input?.price === 0 && (m?.cost?.text?.output?.price ?? 0) === 0;

async function listZenFree(settings) {
  // the list is public; sending a Go key here can be rejected ("Invalid credential")
  const res = await fetch(ZEN_MODELS_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.data || []).filter((m) => (!m.type || m.type === 'chat') && isFreeModel(m) && m.api?.['chat-completions']);
}

/** Go models, plus (optionally) OpenCode Zen's free models that Go doesn't list. */
export async function listModels(settings) {
  const providers = (settings.providers || []).filter((p) => p.enabled !== false && p.baseUrl);
  const [go, zen, ...custom] = await Promise.allSettled([
    settings.apiKey ? listGoModels(settings) : Promise.resolve([]),
    settings.prefs?.zenFree !== true ? Promise.resolve([]) : listZenFree(settings),
    ...providers.map((p) => listProviderModels(p)),
  ]);
  const local = localModels(settings.ondevice?.installed, settings.ondevice);
  if (go.status === 'rejected' && !local.length && !custom.some((c) => c.status === 'fulfilled' && c.value.models.length)) throw go.reason;
  const goList = go.status === 'fulfilled' ? go.value : [];
  const ids = new Set(goList.map((m) => m.id));
  const extra = zen.status === 'fulfilled' ? zen.value.filter((m) => !ids.has(m.id)).map((m) => ({ ...m, source: 'zen' })) : [];
  const customModels = custom.flatMap((c) => (c.status === 'fulfilled' ? c.value.models : []));
  const all = [...goList, ...extra, ...customModels, ...local];
  setModelRoutes(all, settings.providers || []);
  // OpenCode's list did not come (no connection yet after a start, a timeout) while another provider's did (decision
  // 193): the caller must not take this for the whole list – OpenCode's models did not go away
  if (settings.apiKey && go.status === 'rejected') all.goFailed = String(go.reason?.message || go.reason || 'failed');
  if (zen.status === 'rejected') all.zenFailed = String(zen.reason?.message || zen.reason || 'failed'); // …and its free models (decision 764)
  // …and the same for each custom provider that did not answer this time: its models are not gone either
  all.failedProviders = providers.filter((p, i) => custom[i].status === 'rejected' || custom[i].value?.error).map((p) => p.id);
  return all;
}

async function listGoModels(settings) {
  const url = baseUrl(settings) + MODELS_PATH;
  // The models endpoint allows CORS, so try it directly first in the browser.
  const tryUrls = isNative || !settings.proxyUrl ? [GO_BASE + MODELS_PATH] : [url, GO_BASE + MODELS_PATH];
  let lastErr;
  for (const u of tryUrls) {
    try {
      const res = await fetch(u, { headers: settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {} });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      return (json.data || []).filter((m) => !m.type || m.type === 'chat');
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/**
 * Any request (used for MCP). Android: native HTTP (no CORS). Resolves { status, headers, body }. For an MCP server that talks while it works (decision 612): onText(piece, ctl) gets
 * the answer as it comes – ctl.hold() stops the clock (the user is being asked something), ctl.go() starts it again,
 * ctl.done() is enough read. timeoutMs 0 = kept open until `signal` ends it (its text goes to onText only).
 * manual: a redirect is answered as it is, not followed (Android; decision 723).
 */
export function httpRequest(url, { method = 'GET', headers = {}, body = null, timeoutMs = 30000, onText = null, signal = null, manual = false } = {}) {
  let timer = 0;
  let expire = () => {};
  const hold = () => clearTimeout(timer);
  const go = () => {
    hold();
    if (timeoutMs) timer = setTimeout(() => expire(), timeoutMs);
  };
  if (!isNative) {
    const ctrl = new AbortController();
    expire = () => ctrl.abort();
    go();
    if (signal?.aborted) ctrl.abort();
    signal?.addEventListener('abort', expire);
    return fetch(url, { method, headers, body, signal: ctrl.signal })
      .then(async (r) => {
        const meta = { status: r.status, headers: Object.fromEntries([...r.headers].map(([k, v]) => [k.toLowerCase(), v])) };
        if (!onText || !r.ok || !r.body) return { ...meta, body: await r.text() };
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        const ctl = { hold, go, done: () => reader.cancel().catch(() => {}), ...meta };
        let out = '';
        for (let p = await reader.read(); !p.done; p = await reader.read()) {
          const text = dec.decode(p.value, { stream: true });
          if (timeoutMs) out += text;
          onText(text, ctl);
        }
        return { ...meta, body: out };
      })
      .finally(() => {
        hold();
        signal?.removeEventListener('abort', expire);
      });
  }
  return new Promise((resolve, reject) => {
    const id = `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let out = '';
    let meta = { status: 0, headers: {} };
    const subs = [];
    const cleanup = () => subs.forEach((s) => s.then((h) => h.remove()));
    // timed out: the request on the phone is let go too (decision 476: it held a connection for up to 5 minutes)
    const drop = () => GoStream.cancel?.({ id })?.catch?.(() => {});
    const stop = () => end(() => (drop(), reject(new Error('Stopped'))));
    expire = () => end(() => (drop(), reject(new Error('Request timed out'))));
    let ended = false;
    function end(fn) {
      if (ended) return;
      ended = true;
      hold();
      signal?.removeEventListener('abort', stop);
      cleanup();
      fn();
    }
    go();
    signal?.addEventListener('abort', stop);
    const ctl = { hold, go: () => !ended && go(), done: () => end(() => (drop(), resolve({ ...meta, body: out }))) };
    subs.push(GoStream.addListener('response', (e) => e.id === id && (meta = { status: e.status, headers: e.headers || {} })));
    subs.push(
      GoStream.addListener('chunk', (e) => {
        if (e.id !== id || ended) return;
        if (timeoutMs || !onText) out += e.data;
        onText?.(e.data, ctl);
      }),
    );
    subs.push(GoStream.addListener('done', (e) => e.id === id && end(() => resolve({ ...meta, body: out }))));
    subs.push(GoStream.addListener('error', (e) => e.id === id && end(() => (e.status ? resolve({ status: e.status, headers: e.headers || {}, body: e.body || '' }) : reject(new Error(e.message || 'Network error'))))));
    const h = { ...headers };
    if (method !== 'GET' && method !== 'POST') h['X-Http-Method'] = method;
    if (signal?.aborted) return stop();
    Promise.all(subs)
      .then(() => !ended && GoStream.start({ id, url, headers: h, body: body ?? (method === 'POST' ? '' : undefined), ...(manual ? { manual } : {}) }))
      .catch((err) => end(() => reject(err)));
  });
}

/** One request with a binary body and answer (git). → { status, headers, body: Uint8Array } */
export async function bytesRequest({ url, method = 'GET', headers = {}, body = null, guard = false, lanAllow = [] }) {
  if (!isNative) {
    const r = await fetch(url, { method, headers, body });
    return { status: r.status, headers: Object.fromEntries([...r.headers].map(([k, v]) => [k.toLowerCase(), v])), body: new Uint8Array(await r.arrayBuffer()) };
  }
  const r = await GoStream.fetchBytes({ url, method, headers, ...(body ? { bodyB64: b64FromBytes(body) } : {}), ...(guard ? { guard: true } : {}), ...(lanAllow.length ? { lanAllow } : {}) });
  return { status: r.status, headers: r.headers || {}, body: await bridgeBytes(r, { b64Key: 'bodyB64', pathKey: 'bodyPath' }) }; // a big answer comes as a file
}

/** GET any URL. Android: native HTTP (no CORS, custom User-Agent). Browser: fetch (CORS applies). */
export function httpGet(url, headers = {}, timeoutMs = 20000, { lanAllow = [] } = {}) {
  if (isNative) return nativeGet(url, headers, timeoutMs, lanAllow);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const { 'User-Agent': _ua, ...h } = headers; // browsers don't allow setting it
  return fetch(url, { headers: h, signal: ctrl.signal })
    .then(async (r) => ({ status: r.status, body: await r.text() }))
    .finally(() => clearTimeout(t));
}
export const canFetchAnySite = isNative;

async function webGet(url, headers) {
  const res = await fetch(url, { headers });
  return { status: res.status, body: await res.text() };
}

/** Plain GET through the native GoStream plugin (no CORS). Resolves { status, body }. */
function nativeGet(url, headers, timeoutMs = 20000, lanAllow = []) {
  return new Promise((resolve, reject) => {
    const id = `get-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let body = '';
    const subs = [];
    const cleanup = () => subs.forEach((s) => s.then((h) => h.remove()));
    const timer = setTimeout(() => {
      cleanup();
      GoStream.cancel({ id }).catch(() => {});
      reject(new Error('Request timed out'));
    }, timeoutMs);
    const end = (fn) => {
      clearTimeout(timer);
      cleanup();
      fn();
    };
    subs.push(
      GoStream.addListener('chunk', (e) => {
        if (e.id !== id) return;
        const first = !body;
        body += e.data;
        // a PDF: its bytes are no use as text – the caller reads it another way (webread.js). Let go here, or one past
        // the phone's size limit for a page would be refused before anyone saw that it is a PDF (decision 606)
        if (first && body.startsWith('%PDF')) end(() => (GoStream.cancel({ id }).catch(() => {}), resolve({ status: 200, body })));
      }),
    );
    subs.push(GoStream.addListener('done', (e) => e.id === id && end(() => resolve({ status: 200, body }))));
    subs.push(
      GoStream.addListener('error', (e) => {
        if (e.id !== id) return;
        end(() => (e.status ? resolve({ status: e.status, body: e.body || '' }) : reject(new Error(e.message || 'Network error'))));
      }),
    );
    Promise.all(subs)
      .then(() => GoStream.start({ id, url, headers, guard: true, ...(lanAllow.length ? { lanAllow } : {}) }))
      .catch((err) => end(() => reject(err)));
  });
}

/**
 * Incremental SSE parser. Calls onEvent(dataString) for each `data:` event. Its `.end()`, once the server has sent
 * everything, reads what is left (decision 603): a last event the server did not close with a blank line – or, when no
 * event ever came, the whole body as plain JSON (onJson), the way some endpoints answer an error or a reply they did
 * not stream. Both were thrown away before: an empty reply, with no word about why.
 */
export function sseParser(onEvent, onJson = null) {
  let buf = '';
  let events = 0;
  let plain = ''; // what came that is not an event, while there is none
  const read = (raw) => {
    const data = raw
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) return void (!events && (plain += raw + '\n'));
    events++;
    onEvent(data);
  };
  const parse = (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, '');
      read(raw);
    }
  };
  parse.end = () => {
    const rest = buf;
    buf = '';
    if (rest.trim()) read(rest);
    if (events || !onJson) return;
    const body = plain.replace(/^:.*$/gm, '').trim(); // without the ": still working" lines
    if (!/^[{[]/.test(body)) return;
    let j;
    try {
      j = JSON.parse(body);
    } catch {
      return; // cut off half way, or not JSON
    }
    onJson(Array.isArray(j) ? j[0] : j);
  };
  return parse;
}

const describeError = (status, body) => hideOwnKeys(errorText(status, body));
function errorText(status, body) {
  // HTML error pages (Cloudflare & co.): show the page title / heading instead of raw markup
  if (/^\s*<(!doctype|html)/i.test(body || '')) {
    const pick = (re) => (body.match(re)?.[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const h = pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || pick(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const cf = /cloudflare|cf-ray|challenge-platform|Attention Required/i.test(body);
    return `HTTP ${status} – ${[title, h && h !== title ? h : ''].filter(Boolean).join(': ') || 'HTML error page'}${cf ? ' (blocked by Cloudflare)' : ''}`;
  }
  try {
    const j = JSON.parse(body);
    // Cloudflare's JSON error pages (e.g. Chub's "520 unknown origin error"): a problem on the provider's side
    if (j?.cloudflare_error || (j?.error_code && /cloudflare/i.test(j?.type || ''))) {
      const title = String(j.title || '').replace(/^Error \d+:\s*/i, '');
      return `HTTP ${status} – Cloudflare error ${j.error_code || status}${title ? ` (${title})` : ''}. This is a problem on the provider's servers${j.zone ? ` (${j.zone})` : ''}, not on your phone${j.retryable ? ' – it usually clears up if you try again in a minute' : ''}.`;
    }
    const msg = j?.error?.message || j?.message || body;
    const type = j?.error?.type ? `${j.error.type}: ` : '';
    return `HTTP ${status} – ${type}${msg}`;
  } catch {
    return `HTTP ${status}${body ? ' – ' + body.slice(0, 400) : ''}`;
  }
}

export const SAMPLER_KEYS = ['max_tokens', 'top_p', 'min_p', 'top_k', 'frequency_penalty', 'presence_penalty', 'repetition_penalty'];

/**
 * Stream a chat completion.
 * handlers: { onContent(text), onReasoning(text), onUsage(usage, extra), onDone(), onError(err) }
 * Returns { cancel() }.
 */
/**
 * A background job (learning, helper, advisor…) on the user's Claude Code subscription (decision 169): the model id is
 * "claude-code:<Claude Code model value>", and the app registers the runner (a hidden Claude Code session, no tools).
 */
export const CC_MODEL = 'claude-code:';
export const isCcModel = (id) => typeof id === 'string' && id.startsWith(CC_MODEL);
/**
 * A background job's model that is an agent in the phone's Linux, not one of the app's own list: Claude Code's, or
 * "agy:…" / "codex:…" (decisions 594, 601), which run only while the user's switch for that agent is on.
 */
export const isAgentModel = (id) => isCcModel(id) || !!agentOfModel(id);
let ccTextRunner = null;
export const setCcTextRunner = (fn) => (ccTextRunner = fn);

/**
 * Sampler settings a model refused (decision 286): a preset's min_p, top_k or repetition_penalty is not taken by every
 * provider, and one that does not know a parameter refuses the whole request ("unsupported_parameter … min_p"). The
 * reply is sent again without it, and it is left out for that model from then on (kept on this phone). The preset
 * keeps it for the models that take it.
 */
const DROPPABLE = ['temperature', 'stop', ...SAMPLER_KEYS];
const UNSUPPORTED_KEY = 'ocm_unsupported_params';
let unsupported = null;
function unsupportedMap() {
  if (unsupported) return unsupported;
  unsupported = {};
  try {
    const j = JSON.parse(globalThis.localStorage?.getItem(UNSUPPORTED_KEY) || '{}');
    if (j && typeof j === 'object') unsupported = j;
  } catch {
    /* none kept */
  }
  return unsupported;
}
export const unsupportedParams = (model) => [...(unsupportedMap()[model] || [])];
/** model: '' = all of them, 'pv1:' = every model of that endpoint. */
export function forgetUnsupported(model) {
  const m = unsupportedMap();
  if (model?.endsWith(':')) for (const k of Object.keys(m)) k.startsWith(model) && delete m[k];
  else if (model) delete m[model];
  else for (const k of Object.keys(m)) delete m[k];
  try {
    globalThis.localStorage?.setItem(UNSUPPORTED_KEY, JSON.stringify(m));
  } catch {
    /* kept in memory only */
  }
}
function learnUnsupported(model, param) {
  const m = unsupportedMap();
  m[model] = [...new Set([...(m[model] || []), param])];
  try {
    globalThis.localStorage?.setItem(UNSUPPORTED_KEY, JSON.stringify(m));
  } catch {
    /* kept in memory only */
  }
}
/**
 * Which API an endpoint of your own is asked with (decision 612): "chat" (/chat/completions, what nearly every one
 * has) or "responses" (/responses, OpenAI's newer one – some models are only there). On Auto a model starts on chat
 * completions; one that is refused there because it wants the other is asked there, and that is remembered for it.
 */
const API_KEY_LS = 'ocm_endpoint_api';
let learnedApi = null;
function apiMap() {
  if (learnedApi) return learnedApi;
  learnedApi = {};
  try {
    const j = JSON.parse(globalThis.localStorage?.getItem(API_KEY_LS) || '{}');
    if (j && typeof j === 'object' && !Array.isArray(j)) learnedApi = j;
  } catch {
    /* none kept */
  }
  return learnedApi;
}
function saveApiMap() {
  try {
    globalThis.localStorage?.setItem(API_KEY_LS, JSON.stringify(apiMap()));
  } catch {
    /* kept in memory only */
  }
}
/** What Auto found for an endpoint's models: [the model's name there, …] that use the Responses API. */
export const learnedResponses = (providerId) => Object.keys(apiMap()).filter((k) => k.startsWith(providerId + ':') && apiMap()[k] === 'responses').map((k) => k.slice(providerId.length + 1));
/** The endpoint was changed (another address, another choice): Auto finds out again. */
export function forgetApi(providerId) {
  for (const k of Object.keys(apiMap())) if (!providerId || k.startsWith(providerId + ':')) delete apiMap()[k];
  saveApiMap();
  if (providerId && endsMap()[providerId]) delete endsMap()[providerId], saveEnds();
}
/**
 * The endpoints that say how an answer ended (a finish reason, or [DONE]). One that never does looks like a connection
 * that ended early each time; the jobs that must be whole ask for the difference (decision 715, src/wholejobs.js).
 */
const ENDS_LS = 'ocm_endpoint_ends';
let ends = null;
function endsMap() {
  if (ends) return ends;
  ends = {};
  try {
    const j = JSON.parse(globalThis.localStorage?.getItem(ENDS_LS) || '{}');
    if (j && typeof j === 'object' && !Array.isArray(j)) ends = j;
  } catch {
    /* none kept */
  }
  return ends;
}
function saveEnds() {
  try {
    globalThis.localStorage?.setItem(ENDS_LS, JSON.stringify(endsMap()));
  } catch {
    /* kept in memory only */
  }
}
function apiFor(model, route, provider) {
  if (!provider || isAnthropic(provider)) return 'chat';
  if (provider.api === 'responses' || provider.api === 'chat') return provider.api;
  return apiMap()[model] || (route?.responsesOnly ? 'responses' : 'chat');
}
/**
 * Whether a refusal says the model is on the other API: OpenAI names it ("only supported in v1/responses and not in
 * v1/chat/completions"), a server without the path answers 404 or 405 – but not when it is the model it did not find.
 */
export function wantsOtherApi(text, current) {
  const t = String(text || '');
  const status = Number(/\bHTTP (\d{3})\b/.exec(t)?.[1]) || 0;
  if (status < 400 || status >= 500 || [401, 402, 403, 408, 429].includes(status)) return false;
  const other = current === 'chat' ? /\bv1\/responses\b|\bresponses (api|endpoint)\b/i : /\bchat[/ ]completions\b/i;
  if (other.test(t)) return true;
  return (status === 404 || status === 405) && !/\bmodel\b[^.]*\b(not found|not exist|unknown|not available)\b|\b(unknown|invalid|no such) model\b|model_not_found/i.test(t);
}

/** The parameter a refused request names, when it is one this request sent and could do without. */
export function refusedParam(text, sent) {
  const t = String(text || '');
  if (!/\b4(00|22)\b|unsupported|unrecogni[sz]ed|unknown|not supported|not permitted|not allowed|extra (inputs|fields)|invalid/i.test(t)) return null;
  if (!/unsupported|unrecogni[sz]ed|unknown|not supported|not permitted|not allowed|extra (inputs|fields)|invalid param|invalid argument|does not support|must be verified to generate/i.test(t)) return null;
  const named = (k) => new RegExp(`(^|[^a-z_])${k}([^a-z_]|$)`, 'i').test(t);
  // the Responses API's own names for them (decision 612)
  const also = { stream_options: 'include_usage', reasoning_summary: 'reasoning[._]summary|generate reasoning summaries', reasoning_effort: 'reasoning[._]effort', max_tokens: 'max_output_tokens', include: 'encrypted[ _.]content' };
  return sent.find((k) => named(k) || (also[k] && named(`(?:${also[k]})`))) || null;
}
let onParamDropped = null;
/** The app is told when a parameter was left out, to say so once (decision 286). */
export const setParamDroppedListener = (fn) => (onParamDropped = fn);
let onPicturesRefused = null;
/** …and when a model that said nothing of pictures answered only without them (decision 715): (model, sessionId). */
export const setPicturesRefusedListener = (fn) => (onPicturesRefused = fn);
const hasPicture = (m) => Array.isArray(m?.content) && m.content.some((p) => p?.type === 'image_url');
const withoutPictures = (messages) =>
  messages.map((m) => {
    if (!hasPicture(m)) return m;
    const n = m.content.filter((p) => p?.type === 'image_url').length;
    return { ...m, content: [...m.content.map((p) => p?.text).filter(Boolean), `[${n === 1 ? 'A picture was here' : `${n} pictures were here`}, which you cannot see]`].join('\n') };
  });

export function streamChat(settings, opts, handlers) {
  let inner = null;
  let cancelled = false;
  let emitted = false;
  let tries = 0;
  let switched = ''; // Auto tried the other API (decision 612): what the first one said
  let unseen = false; // sent again without its pictures
  const seen = (fn) => (...a) => {
    emitted = true;
    return fn?.(...a);
  };
  const go = () => {
    const skip = new Set(unsupportedParams(opts.model));
    const samplers = opts.samplers ? Object.fromEntries(Object.entries(opts.samplers).filter(([k]) => !skip.has(k))) : opts.samplers;
    const o = { ...opts, samplers, temperature: skip.has('temperature') ? undefined : opts.temperature };
    const sent = DROPPABLE.filter((k) => (k === 'temperature' ? typeof o.temperature === 'number' : k === 'stop' ? o.samplers?.stop?.length : typeof o.samplers?.[k] === 'number'));
    // an OpenAI-compatible endpoint is asked for its token counts and given the 🧠 level (decision 507); one that does not
    // know them refuses the request, which is then sent without them – and without them for that model from then on
    const r = routeOf(opts.model);
    const provider = r?.providerId && !r.missing ? providersById[r.providerId] : null;
    const own = !!provider && !isAnthropic(provider);
    if (own) {
      o.skipParams = skip;
      const was = apiFor(opts.model, r, provider);
      o.api = switched ? (was === 'chat' ? 'responses' : 'chat') : was;
      const thinks = opts.reasoningEffort && opts.reasoningEffort !== 'off' && !skip.has('reasoning_effort');
      if (o.api === 'responses') {
        // refusals say which of these to leave out: summaries need a verified account at OpenAI, a model that does not
        // think has no sealed thinking to give
        if (!skip.has('include')) sent.push('include');
        if (thinks && !skip.has('reasoning_summary')) sent.push('reasoning_summary');
      } else {
        if (!skip.has('stream_options')) sent.push('stream_options');
        if (marksCache(provider, r) && !skip.has('cache_control')) sent.push('cache_control');
      }
      if (thinks) sent.push('reasoning_effort');
      if (provider.maxTokens && !skip.has('max_tokens') && !sent.includes('max_tokens')) sent.push('max_tokens'); // (the endpoint's own Max reply, decision 715)
    }
    inner = streamChatOnce(settings, o, {
      ...handlers,
      onDone: (...a) => {
        if (unseen && !cancelled) onPicturesRefused?.(opts.model, opts.sessionId);
        // Auto: it answered on the other API – there from now on
        if (switched && !cancelled) {
          apiMap()[opts.model] = o.api;
          saveApiMap();
        }
        return handlers.onDone?.(...a);
      },
      onContent: seen(handlers.onContent),
      onReasoning: seen(handlers.onReasoning),
      onToolCallDelta: seen(handlers.onToolCallDelta),
      onError: (e) => {
        // it reads text only, and its list did not say so: the pictures of the chat are named instead (decision 715)
        // – asked only where the app knows nothing of it (notePictures), and not when it is a parameter that was refused
        const p = !cancelled && !emitted && tries < 6 && refusedParam(e?.message || e, sent);
        if (!p && !unseen && !cancelled && !emitted && opts.messages?.some(hasPicture) && opts.notePictures?.(opts.model) && picturesRefused(e?.message || e, [opts.model, r?.apiModel, String(r?.apiModel || '').split('/').pop()])) {
          unseen = true;
          opts = { ...opts, messages: withoutPictures(opts.messages) };
          return go();
        }
        const auto = own && provider.api !== 'chat' && provider.api !== 'responses';
        if (auto && !cancelled && !emitted && !switched && wantsOtherApi(e?.message || e, o.api)) {
          switched = String(e?.message || e);
          return go();
        }
        // the other API is not there either: what the first one said is the useful word
        if (!p) return handlers.onError?.(switched && !emitted && wantsOtherApi(e?.message || e, o.api) ? new Error(switched) : e);
        tries++;
        learnUnsupported(opts.model, p);
        onParamDropped?.(opts.model, p);
        go();
      },
    });
  };
  go();
  return {
    cancel() {
      cancelled = true;
      inner?.cancel();
    },
  };
}

/** Claude through OpenRouter: like Anthropic's own API it only caches what the request marks (decision 627). */
export const marksCache = (provider, route) => /(^|\.)openrouter\.ai$/i.test(hostOf(provider?.baseUrl)) && /^~?anthropic\//i.test(String(route?.apiModel || ''));
const hostOf = (u) => {
  try {
    return new URL(String(u)).hostname;
  } catch {
    return '';
  }
};
/**
 * The cache marks of such a request: the end of the system prompt, and the end of the chat's history. When nothing
 * follows the history that is the field for the whole request, which OpenRouter puts on the last part; when notes that
 * change every turn come after it (memories, the scene sheet), a mark of its own on the last part before them. And one
 * before the first note at a depth, which moves with every turn (rp.js chooses the place): on the user's message, as
 * OpenRouter's own examples have it (an assistant's message goes as plain text there).
 */
export function withCacheMarks(messages, hour = false) {
  const cc = hour ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };
  const marked = (m) => {
    const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? [...m.content] : [];
    const at = parts.findLastIndex((p) => p?.type === 'text' && p.text?.trim());
    return at < 0 ? m : { ...m, content: parts.map((p, i) => (i === at ? { ...p, cache_control: cc } : p)) };
  };
  const list = [...(messages || [])];
  let head = 0;
  while (list[head]?.role === 'system') head++;
  if (head) list[head - 1] = marked(list[head - 1]);
  let at = list.findIndex((m, i) => i >= head && m?.[POINT_BEFORE]) - 1;
  while (at >= head && (list[at].role !== 'user' || marked(list[at]) === list[at])) at--;
  let last = list.length - 1;
  while (last >= head && list[last].role === 'system') last--;
  if (at >= head && at < last) list[at] = marked(list[at]);
  if (last < head || last === list.length - 1) return { messages: list, cache_control: cc };
  list[last] = marked(list[last]);
  return { messages: list };
}

/** The chat-completions request's optional fields: token counts, max tokens, 🧠 level, samplers, tools. */
function chatBodyExtras(body, { provider, skipParams, reasoningEffort, temperature, samplers, tools }) {
  // token counts: OpenCode always, an endpoint of your own unless it refused them (decision 507 – it never asked, so
  // OpenAI, DeepSeek… sent none: no figures under the reply, nothing in the usage history or the daily budget)
  if (!provider || (provider.streamUsage !== false && !skipParams?.has('stream_options'))) body.stream_options = { include_usage: true };
  if (provider && provider.maxTokens && !skipParams?.has('max_tokens')) body.max_tokens = Number(provider.maxTokens);
  // "off" (decision 204): OpenCode Go's switch for models that can stop thinking – what OpenCode's own client sends them
  if (reasoningEffort === 'off' && !provider) body.thinking = { type: 'disabled' };
  else if (reasoningEffort && reasoningEffort !== 'off' && (!provider || !skipParams?.has('reasoning_effort'))) body.reasoning_effort = reasoningEffort;
  if (typeof temperature === 'number') body.temperature = temperature;
  // per character / per chat sampler overrides – only sent when set
  for (const k of SAMPLER_KEYS) if (typeof samplers?.[k] === 'number' && Number.isFinite(samplers[k])) body[k] = samplers[k];
  if (samplers?.stop?.length) body.stop = samplers.stop;
  if (tools?.length && !(provider && provider.tools === false)) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
}

/** Token counts as numbers: a server that sends "1000" had them put one after the other under the reply (decision 715). */
const asNumbers = (u) => (Object.values(u).some((v) => typeof v === 'string') ? JSON.parse(JSON.stringify(u), (_, v) => (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : v)) : u);

/** A model reached over the Claude API with the user's own key: it takes no prefill (decision 608). */
export const isClaudeApi = (id) => isAnthropic(providersById[routeOf(id)?.providerId]);

function streamChatOnce(settings, { model, messages, sessionId, reasoningEffort, temperature, samplers, tools, kind, source, skipParams, roleplay, whole, api }, handlers) {
  // a model offered only through the Responses API (decision 550); every other way gets no sealed reasoning items
  // (an endpoint of your own: as it is set, or what Auto found – decision 612)
  const viaResponses = !isAgentModel(model) && !isLocalModel(model) && (api === 'responses' || (usesResponses(model) && !routeOf(model)));
  if (!viaResponses && messages?.some((m) => m && m.oaiReasoning)) messages = messages.map(({ oaiReasoning: _o, ...m }) => m);
  // a roleplay prefill is marked for the Claude API only (decision 608); a field they do not know makes some providers refuse
  if (messages?.some((m) => m && m.prefill) && !isClaudeApi(model)) messages = messages.map(({ prefill: _p, ...m }) => m);
  if (isAgentModel(model)) {
    const agent = agentOfModel(model);
    if (ccTextRunner) return ccTextRunner({ value: model.slice((agent?.prefix || CC_MODEL).length), messages, sessionId, agentId: agent?.id || '', effort: reasoningEffort }, handlers);
    queueMicrotask(() => handlers.onError?.(new Error(`${agent?.name || 'Claude Code'} is not set up on this phone`)));
    return { cancel() {} };
  }
  if (isLocalModel(model)) {
    syncOnDevice(settings?.ondevice); // a GGUF added from Hugging Face is known even before the model list loads
    return streamLocal({ model, messages, temperature, sessionId, samplers, tools, reasoningEffort, roleplay, whole }, handlers, (p) => handlers.onReasoning?.(`Downloading the on-device model… ${p}%\n`));
  }
  const route = routeOf(model);
  if (route?.missing) {
    queueMicrotask(() => handlers.onError?.(new Error(`This model's custom endpoint is no longer in Settings › Account & models › Custom endpoints – pick another model`)));
    return { cancel() {} };
  }
  const provider = route?.providerId ? providersById[route.providerId] : null;
  const usageKind = () => kind || (String(sessionId).match(/-(memory|title|compact|group)$/)?.[1]) || (tools?.length ? 'agent' : 'chat');
  if (isAnthropic(provider)) return streamAnthropicChat({ provider, route, messages, reasoningEffort, samplers, tools, longCache: settings?.prefs?.cacheHour === true, record: (u) => recordUsage(model, u, usageKind(), chatIdOf(sessionId), sourceOf(source, sessionId, kind)) }, handlers);
  // the Claude thinking blocks kept on a stored reply mean nothing to other providers (and some refuse unknown fields)
  if (messages?.some((m) => m && m.anthropic)) messages = messages.map(({ anthropic: _a, ...m }) => m);
  if (provider && isMistral(hostOf(provider.baseUrl))) messages = mistralToolIds(messages);
  if (provider && wantsSignatures(hostOf(provider.baseUrl), route.apiModel)) messages = signedCalls(messages);
  const body = viaResponses
    ? provider
      ? responsesBody({ model: route.apiModel, messages, tools: provider.tools === false ? null : tools, reasoningEffort, temperature, samplers: { max_tokens: (!skipParams?.has('max_tokens') && Number(provider.maxTokens)) || undefined, ...samplers }, own: true, skip: skipParams })
      : responsesBody({ model, messages, tools, reasoningEffort, temperature, samplers, efforts: responsesModels.get(model) })
    : {
        model: provider ? route.apiModel : model,
        messages,
        stream: true,
      };
  if (!viaResponses && marksCache(provider, route) && !skipParams?.has('cache_control')) Object.assign(body, withCacheMarks(body.messages, settings?.prefs?.cacheHour === true));
  if (!viaResponses) chatBodyExtras(body, { provider, skipParams, reasoningEffort, temperature, samplers, tools });
  // Tool calls arrive as fragments (index, id, name, argument chunks) across many deltas.
  const toolCalls = [];
  const placeOf = new Map(); // a stream's index → the newest call that came with it

  let finished = false;
  let finishReason = '';
  let sawDone = false;
  let sawEnd = false; // …said by the server itself
  let lastUsage = null;
  let opencode = null;
  const finish = (err) => {
    if (finished) return;
    finished = true;
    // an endpoint that says what was stored, not for how long: as long as we asked (decision 627)
    if (body.messages && settings?.prefs?.cacheHour === true && lastUsage?.prompt_tokens_details?.cache_write_tokens && marksCache(provider, route)) lastUsage.cache_creation_1h_tokens ??= lastUsage.prompt_tokens_details.cache_write_tokens;
    // told once, at the end (decision 603): some endpoints send the count so far with every piece, and the reply showed
    // all of them added up
    if (lastUsage || opencode) handlers.onUsage?.(lastUsage || undefined, opencode || undefined);
    if (lastUsage) recordUsage(model, lastUsage, usageKind(), chatIdOf(sessionId), sourceOf(source, sessionId, kind));
    if (err) handlers.onError?.(err);
    else {
      const calls = toolCalls.filter((c) => c && c.name);
      calls.forEach((c, i) => (c.id ||= `call_${Date.now().toString(36)}_${i}`));
      if (calls.length) handlers.onToolCalls?.(calls);
      const said = !!finishReason || sawEnd;
      if (provider && said && !endsMap()[provider.id]) (endsMap()[provider.id] = 1), saveEnds();
      // why it ended: the provider's finish_reason ('stop', 'length' = hit the max-tokens limit …), or
      // 'incomplete' when the connection ended without a finish reason or [DONE] marker
      handlers.onDone?.(finishReason || (sawDone ? 'stop' : 'incomplete'), { maxTokens: body.max_tokens ?? body.max_output_tokens, ...(provider && !said && !sawDone && !endsMap()[provider.id] ? { neverSaysEnd: true } : {}), ...(resp.reasoning?.length ? { oaiReasoning: resp.reasoning } : {}), ...(resp.came ? { came: resp.came } : {}) });
    }
  };

  // the Responses API's events (decision 550): its tool calls fill the same list, its sealed reasoning items go to onDone
  const resp = { toolCalls };
  const onResp = viaResponses ? responsesEvents(resp, handlers) : null;
  const parse = sseParser(
    (data) => {
      if (data === '[DONE]') {
        sawDone = sawEnd = true;
        return;
      }
      let j;
      try {
        j = JSON.parse(data);
      } catch {
        return;
      }
      take(j);
    },
    // the whole answer in one piece, not streamed (decision 603): read as if it had come as one event
    (j) => {
      if (!j || typeof j !== 'object') return;
      if (onResp && !j.type && Array.isArray(j.output)) {
        j.output.forEach((item, i) => take({ type: 'response.output_item.done', item, output_index: i }));
        return take({ type: `response.${j.status || 'completed'}`, response: j });
      }
      if (onResp && j.error) return take({ type: 'error', ...j });
      const c = j.choices?.[0];
      if (c) sawDone = true; // it is all here, also without a finish reason
      take(c?.message && !c.delta ? { ...j, choices: [{ ...c, delta: c.message }] } : j);
    },
  );
  function take(j) {
    if (finished || !j) return;
    if (onResp) {
      onResp(j);
      if (resp.error) return finish(new Error(hideOwnKeys(resp.error)));
      if (resp.finishReason) finishReason = resp.finishReason;
      if (resp.usage) lastUsage = resp.usage;
      return;
    }
    if (j.error) {
      finish(new Error(hideOwnKeys(streamErrorText(j.error))));
      return;
    }
    if (j.choices?.[0]?.finish_reason) finishReason = j.choices[0].finish_reason;
    const delta = j.choices?.[0]?.delta || {};
    const reasoning = delta.reasoning_content ?? delta.reasoning ?? delta.reasoning_text;
    // with the field it came in (decision 444): a tool step sends it back in the same one
    if (reasoning) handlers.onReasoning?.(reasoning, typeof delta.reasoning_content === 'string' ? 'reasoning_content' : typeof delta.reasoning === 'string' ? 'reasoning' : '');
    // Mistral's thinking models send a list: { type: 'thinking', thinking: [text parts] } and text parts (decision 715:
    // the reply read "[object Object][object Object]")
    if (Array.isArray(delta.content))
      for (const p of delta.content) {
        const words = p?.type === 'thinking' ? (Array.isArray(p.thinking) ? p.thinking.map((x) => x?.text || '').join('') : p.thinking) : p?.text;
        if (words) p.type === 'thinking' ? handlers.onReasoning?.(words, '') : handlers.onContent?.(words);
      }
    else if (delta.content) handlers.onContent?.(delta.content);
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        // another id and another name at the same index is the next call: some servers say 0 for each of them (decision
        // 715: two calls became one, "read_fileread_file")
        const was = tc.index == null ? null : toolCalls[placeOf.get(tc.index)];
        const cur = was && !(tc.id && was.id && tc.id !== was.id && tc.function?.name) ? was : { id: '', name: '', arguments: '' };
        if (cur !== was) placeOf.set(tc.index, toolCalls.push(cur) - 1);
        if (tc.extra_content) cur.extra_content = tc.extra_content; // Gemini signs its calls and wants that back in the next step
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.arguments += tc.function.arguments;
        handlers.onToolCallDelta?.(toolCalls.filter(Boolean));
      }
    }
    if (j.usage) lastUsage = asNumbers(j.usage);
    if (j.opencode) opencode = j.opencode;
  }

  const url = viaResponses && provider ? trimBase(provider.baseUrl) + '/responses' : viaResponses ? baseUrl(settings) + RESPONSES_PATH : provider ? trimBase(provider.baseUrl) + '/chat/completions' : typeof route === 'string' ? route + '/chat/completions' : baseUrl(settings) + CHAT_PATH;
  const hdrs = provider ? providerHeaders(provider) : headers(settings, sessionId);
  const payload = JSON.stringify(body);

  if (isNative && !(provider && provider.via === 'browser')) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const subs = [];
    const cleanup = () => subs.forEach((s) => s.then((h) => h.remove()));
    subs.push(GoStream.addListener('chunk', (e) => e.id === id && parse(e.data)));
    subs.push(
      GoStream.addListener('done', (e) => {
        if (e.id !== id) return;
        cleanup();
        parse.end();
        finish();
      }),
    );
    subs.push(
      GoStream.addListener('error', (e) => {
        if (e.id !== id) return;
        cleanup();
        finish(withRetryAfter(new Error((e.status ? describeError(e.status, e.body || '') : plainNetworkError(e.message) || e.message || 'Network error') + (body.thinking && e.status === 400 ? ' – OpenCode may not take 🧠 off for this model: tap 🧠 back to default.' : '')), e.headers));
      }),
    );
    Promise.all(subs)
      .then(() => GoStream.start({ id, url, headers: hdrs, body: payload }))
      .catch((e) => {
        cleanup();
        finish(e);
      });
    return {
      cancel() {
        GoStream.cancel({ id }).catch(() => {});
        cleanup();
        finish();
      },
    };
  }

  const ctrl = new AbortController();
  (async () => {
    try {
      const res = await fetch(url, { method: 'POST', headers: hdrs, body: payload, signal: ctrl.signal });
      if (!res.ok) throw withRetryAfter(new Error(describeError(res.status, await res.text()) + (body.thinking && res.status === 400 ? ' – OpenCode may not take 🧠 off for this model: tap 🧠 back to default.' : '')), res.headers);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        parse(dec.decode(value, { stream: true }));
      }
      parse.end();
      finish();
    } catch (e) {
      if (e.name === 'AbortError') return finish();
      if (e instanceof TypeError && provider) {
        finish(new Error(`Could not reach ${provider.name} (${e.message}). If it blocks browser requests, switch “Connect via” to “App network” in its settings.`));
      } else if (e instanceof TypeError && !settings.proxyUrl) {
        finish(
          new Error(
            'Request blocked by the browser (CORS). OpenCode Go can only be called from the Android app, or from the web through a proxy — set a Proxy URL in Settings.',
          ),
        );
      } else finish(e);
    }
  })();
  return {
    cancel() {
      ctrl.abort();
    },
  };
}

/** streamChat for a model of an Anthropic provider: the converted request, streamed with the official SDK. */
function streamAnthropicChat({ provider, route, messages, reasoningEffort, samplers, tools, record, longCache }, handlers) {
  let inner = null;
  let cancelled = false;
  const { params, hasThinking } = anthropicParams({
    model: route.apiModel,
    messages,
    tools: provider.tools === false ? undefined : tools,
    effort: reasoningEffort,
    samplers,
    maxTokens: provider.maxTokens,
    caps: route.anthropic || {},
    longCache,
  });
  anthropicClient(provider)
    .then(({ A, client }) => {
      if (cancelled) return handlers.onDone?.('stop', { maxTokens: params.max_tokens });
      inner = runAnthropicStream({ client, A, params, hasThinking, onUsageRecord: record }, handlers);
    })
    .catch((e) => handlers.onError?.(e));
  return {
    cancel() {
      cancelled = true;
      inner?.cancel();
    },
  };
}

/** Download a file as bytes (native HTTP on Android – no CORS limits; fetch on the web). */
export async function fetchBytes(url, { timeoutMs = 45000, method = 'GET', json = null } = {}) {
  if (isNative) {
    const r = await CapacitorHttp.request({ method, url, responseType: 'blob', connectTimeout: timeoutMs, readTimeout: timeoutMs, ...(json ? { headers: { 'Content-Type': 'application/json' }, data: json } : {}) });
    if (r.status < 200 || r.status >= 300) throw new Error(`Download failed (${r.status})`);
    const b64 = typeof r.data === 'string' ? r.data : '';
    return bytesFromB64(b64.replace(/^data:[^,]*,/, ''));
  }
  const res = await fetch(url, json ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) } : { method });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

/** chub.ai / characterhub character link → "creator/slug", or null. */
export function chubPath(link) {
  const m = String(link || '').trim().match(/^(?:https?:\/\/)?(?:www\.|venus\.)?(?:chub\.ai|characterhub\.org)\/characters\/([\w.~-]+\/[\w.~-]+)/i);
  return m ? m[1].replace(/\/+$/, '') : null;
}
/** botbooru.com character page link → its post id, or null. */
export function botbooruId(link) {
  const m = String(link || '').trim().match(/^(?:https?:\/\/)?(?:www\.)?botbooru\.com\/post\/(\d+)/i);
  return m ? m[1] : null;
}
export const botbooruCardUrl = (id) => `https://botbooru.com/download/png/${id}`;
/** Download the card for a pasted / shared character link from a supported site. → { bytes, name } */
export async function downloadCardFromLink(link) {
  const chub = chubPath(link);
  if (chub) return { bytes: await downloadChubCard(chub), name: chub.split('/').pop() + '.png' };
  const bb = botbooruId(link);
  if (bb) {
    const bytes = await fetchBytes(botbooruCardUrl(bb));
    if (bytes?.[0] !== 0x89) throw new Error('BotBooru did not send a card (it may need you to be signed in – use Browse BotBooru)');
    return { bytes, name: `botbooru-${bb}.png` };
  }
  throw new Error('Paste a chub.ai or botbooru.com character link');
}
/** The full card PNG Chub serves for a character (card data embedded). */
export const chubCardUrl = (path) => `https://avatars.charhub.io/avatars/${path}/chara_card_v2.png`;
/** Download a Chub character card: the card PNG from Chub's image host, or Chub's download API as a fallback. */
export async function downloadChubCard(path) {
  const isPng = (b) => b?.[0] === 0x89 && b?.[1] === 0x50;
  let firstErr;
  try {
    const b = await fetchBytes(chubCardUrl(path));
    if (isPng(b)) return b;
  } catch (e) {
    firstErr = e;
  }
  try {
    const b = await fetchBytes('https://api.chub.ai/api/characters/download', { method: 'POST', json: { format: 'tavern', fullPath: path, version: 'main' } });
    if (isPng(b)) return b;
    throw new Error('Chub did not send a character card');
  } catch (e) {
    throw firstErr || e;
  }
}
