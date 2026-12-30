// Keys for agents (decision 597): passwords and API keys the user saves once (Settings › Connections), which agents use
// by name. Three kinds:
//   api       the app adds it to a request to one of its hosts (api_request) – the model never gets the value
//   password  the app types it into a password field on one of its sites (browser type with secret)
//   env       a variable in the Linux shell – programs there need the value itself, so an agent in Linux can read it;
//             it is only hidden in what tools give back
// The values are in the secure store (store.js) and in no backup made without keys (backup.js).
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { bytesFromB64 } from './bytes64.js';

export const KINDS = [
  ['api', 'API key – the app adds it to requests'],
  ['password', 'Password – the app types it on a website'],
  ['env', 'Variable in Linux – programs there can read it'],
];
export const MIN_LEN = 6; // a shorter value cannot be hidden in text without tearing up ordinary words
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/i;
const HEADER = /^[A-Za-z][A-Za-z0-9-]{0,59}$/;
// variables that change how programs load or run, or which account an agent uses
const ENV_NO = /^(PATH|HOME|USER|SHELL|PWD|OLDPWD|IFS|ENV|PS\d|TERM|LANG|TMPDIR|SHELLOPTS|BASHOPTS|BASH_.*|PROMPT_COMMAND|LD_.*|LC_.*|GIT_(SSH|EXEC|CONFIG|ASKPASS|PROXY).*|NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|NODE_TLS_.*|PYTHON(PATH|HOME|STARTUP|INSPECT)|PERL5?(LIB|OPT)|RUBY(LIB|OPT)|JAVA_TOOL_OPTIONS|(HTTPS?|ALL|NO)_PROXY|SSL_CERT_.*|OCM_.*)$/i;
const AGENT_NO = /^(ANTHROPIC|CLAUDE|GEMINI|GOOGLE|ANTIGRAVITY|AGY|OPENAI|CODEX)_/i;
// never from the model: who the request is for, who it is from, and what else would steer it past the host check
const HEADERS_NO = /^(host|authorization|proxy-.*|cookie|connection|content-length|transfer-encoding|te|upgrade|expect|forwarded|x-forwarded-.*|x-original-.*|x-rewrite-.*|x-http-method.*|x-method-override|:.*)$/i;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

let keys = [];
const gone = []; // deleted or given another value since the start: a request or a program under way may still hold the old one, so it stays hidden (decision 730)
let masks = null;
const said = new Map(); // "[key x]" → every value these words have stood for since the start
const MASK = /\[(?:key |GitHub token\])/;
/** The user's keys (settings.agentKeys, with their values): at start and after every change. */
export function setAgentKeys(list) {
  const had = keys;
  keys = Array.isArray(list) ? list : [];
  gone.push(...had.filter((k) => k.value && ![...keys, ...gone].some((x) => x.value === k.value && (x.user || '') === (k.user || ''))));
  masks = null;
}
export const agentKeys = () => keys;
let own = []; // [{ name, value, secret?, given }] the app's own: the phone's models for programs in Linux (decision 620)
/**
 * The app's own variables for Linux, beside the user's: given to the shells of chats (never to Claude Code, Antigravity
 * or Codex, which are not to change over to them) while `given`; a secret one is hidden in text also when it is not.
 */
export function setOwnVars(list, note = '') {
  own = Array.isArray(list) ? list : [];
  ownNote = note;
  masks = null;
}
let ownNote = '';
/** What the assistant's shell prompt says about them, while they are given. */
export const ownVarNote = () => (own.some((v) => v.given) ? ownNote : '');
/** The same variables as lines for a shell the user opened (the terminal, which has none of the saved keys). */
export const ownVarLines = () => own.filter((v) => v.given).map((v) => `export ${v.name}=${shq(v.value)}`);
const usable = (k) => k.enabled !== false && !!k.value;
export const findKey = (name) => keys.find((k) => k.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null;

/** What the user typed as a site → its host name, or '' (no wildcards, no addresses, no ports, public names only). */
export function cleanHost(text) {
  let s = String(text || '').trim().toLowerCase();
  if (!s) return '';
  if (!/^[a-z]+:\/\//.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    const h = u.hostname.replace(/\.$/, '');
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return '';
    return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(h) && !/\.(localhost|local|lan|internal|home|arpa)$/.test(h) ? h : '';
  } catch {
    return '';
  }
}
export const splitHosts = (text) => String(text || '').split(/[\s,;]+/).filter(Boolean);

/** What is wrong with a key before it is saved, in the user's words ('' = fine). others: the names already taken. */
export function keyProblem(k, others = []) {
  const env = k.kind === 'env';
  if (!(env ? ENV_NAME : NAME).test(k.name || '')) return env ? 'The name must be a variable name, like MY_API_KEY' : 'Give it a name: letters, digits, - and _ (like weather-api)';
  if (others.some((n) => n.toLowerCase() === k.name.toLowerCase())) return `There is already a key called ${k.name}`;
  if (env && ENV_NO.test(k.name)) return `${k.name} steers Linux itself – choose another name`;
  if (String(k.value || '').length < MIN_LEN) return `Too short: under ${MIN_LEN} characters it could not be hidden in what agents see`;
  if (/\0/.test(k.value) || (!env && /[\r\n]/.test(k.value))) return 'The value must be one line';
  if (env) return '';
  if (!k.hosts?.length) return k.kind === 'password' ? 'Say which website it is for' : 'Say which address it is for (like api.example.com)';
  const bad = k.hosts.find((h) => cleanHost(h) !== h);
  if (bad) return `${bad} is not a web address this can be limited to (a full name like api.example.com, https only)`;
  if (k.kind === 'api') {
    if (/[^\x20-\x7e]/.test(k.value) && k.how !== 'basic' && k.how !== 'query') return 'The value has characters a header cannot carry';
    if (k.how === 'header' && (!HEADER.test(k.header || '') || /^(host|cookie|content-length|connection|transfer-encoding)$/i.test(k.header))) return 'Give the header’s name, like X-Api-Key';
    if (k.how === 'query' && !/^[\w.-]{1,60}$/.test(k.header || '')) return 'Give the parameter’s name, like key';
    if (k.how === 'basic' && (!k.user || /[:\r\n]/.test(k.user))) return 'Give the user name (without a colon)';
  }
  return '';
}

// ---------- hiding ----------
const b64 = (s) => {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};
const json = (s) => JSON.stringify(s).slice(1, -1);
/** Every way a key's value may be written. */
function masksOf(k, add) {
  const v = String(k.value || '');
  if (!v) return;
  for (const f of [v, json(v), encodeURIComponent(v), encodeURIComponent(v).replace(/%20/g, '+'), new URLSearchParams([['', v]]).toString().slice(1), json(v).replace(/\//g, '\\/'), b64(v), b64(v).replace(/=+$/, ''), b64(v).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')]) add(f, k.name);
  if (k.user) add(b64(`${k.user}:${v}`), k.name);
  if (/\n/.test(v)) for (const line of v.split(/\r?\n/)) if (line.trim().length >= 16) add(line.trim(), k.name);
}
function maskList() {
  if (masks) return masks;
  const out = new Map();
  const add = (v, name) => v && v.length >= MIN_LEN && !out.has(v) && out.set(v, `[key ${name}]`);
  for (const k of keys) masksOf(k, add); // a switched-off key is hidden too: a program may still hold it
  for (const v of own) if (v.secret) for (const f of [v.value, b64(v.value), b64(v.value).replace(/=+$/, '')]) add(f, v.name);
  for (const k of gone) masksOf(k, add);
  if (github) masksOf({ name: '', value: github }, (v) => v.length >= MIN_LEN && !out.has(v) && out.set(v, '[GitHub token]'));
  for (const [v, to] of out) said.set(to, (said.get(to) || new Set()).add(v));
  // longest first: one value may be part of another
  return (masks = [...out].sort((a, b) => b[0].length - a[0].length));
}
const anyKeys = () => !!(keys.length || own.length || gone.length || github);
let github = ''; // the sign-in the shell holds as a file: a copy of it read by another tool, or in base64, showed it (decision 768)
export function hideGithub(token) {
  if (github && token && token !== github) gone.push({ name: 'GitHub', value: github }); // renewed or replaced: what runs may still hold the old one
  github = String(token || '');
  masks = null;
}
/** Text for a model, the log or the screen: a saved value (also as base64 or URL-encoded) shows as [key name]. */
export function maskKeys(text) {
  if (typeof text !== 'string' || !anyKeys()) return text;
  let s = text;
  for (const [v, to] of maskList()) if (s.includes(v)) s = s.split(v).join(to);
  return s;
}
/**
 * …and back, in a file that holds the value: a model that reads "[key x]" there and saves the file again would have put
 * these words in the value's place (decision 768). Only what `held` (the file as it is) has in it already. Where the
 * words stand for more than one thing there (a key in two forms, or a text that has just these words), each line that
 * is as the model saw it gets its own back; for another line nothing is guessed: it throws, and nothing is written.
 */
export function unmaskIn(text, held) {
  if (typeof text !== 'string' || !held || !anyKeys() || !MASK.test(text)) return text;
  const there = maskList().filter(([v]) => held.includes(v));
  let s = text;
  for (const to of new Set([...there.map(([, x]) => x), ...said.keys()])) {
    if (!s.includes(to)) continue;
    const now = there.some(([, x]) => x === to); // a key renamed, or a token renewed, since the model read it: by the words it saw then
    const what = new Set();
    let rest = held;
    for (const [v, x] of there) {
      if (!rest.includes(v)) continue; // only as a part of a longer one
      if (now ? x === to : said.get(to).has(v)) what.add(v);
      rest = rest.split(v).join('\0');
    }
    if (what.size && rest.includes(to)) what.add(to); // the file has the words themselves too
    if (what.size === 1) s = s.split(to).join([...what][0]);
    else if (what.size) {
      const was = new Map(); // a line as it was shown → what it is
      for (const l of held.split(/\r?\n/)) {
        const shown = maskKeys(l).trimEnd();
        if (shown !== l.trimEnd() || l.includes(to)) was.set(shown, was.has(shown) && was.get(shown) !== l ? null : l); // null: two lines that look the same
      }
      s = s.split('\n').map((l) => {
        if (!l.includes(to)) return l;
        const real = was.get(maskKeys(l).trimEnd()); // (another of its keys may be back in it by now)
        if (real == null) throw new Error(`Nothing was changed: "${to}" stands for a saved key that you do not see, and in this file for more than one thing, so it is not clear what belongs in the line "${maskKeys(l).trim().slice(0, 120)}". Leave the lines with ${to} exactly as they are (edit_file on the other lines), or tell the user.`);
        return real + (l.endsWith('\r') ? '\r' : '');
      }).join('\n');
    }
  }
  return s;
}
/** Edits as the model wrote them, where the file holds a saved key it only saw as "[key x]" (decision 768). */
export const realEdits = (edits, held) => edits.map((e) => ({ ...e, old_text: unmaskIn(e?.old_text ?? e?.old, held), new_text: unmaskIn(e?.new_text ?? e?.new, held) }));
/** The same for everything a tool gives back except pictures and files (bytes). */
export function maskDeep(x, depth = 0) {
  if (typeof x === 'string') return maskKeys(x);
  if (!anyKeys() || !x || typeof x !== 'object' || depth > 8 || ArrayBuffer.isView(x) || x instanceof ArrayBuffer) return x;
  if (Array.isArray(x)) return x.map((v) => maskDeep(v, depth + 1));
  if (Object.getPrototypeOf(x) !== Object.prototype) return x;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, maskDeep(v, depth + 1)]));
}
export function maskResult(res) {
  if (!res || !anyKeys()) return res;
  return { ...res, result: maskDeep(res.result), ...(res.display ? { display: maskDeep(res.display) } : {}) };
}

// ---------- Linux ----------
const shq = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
const envKeys = (agents) => keys.filter((k) => k.kind === 'env' && usable(k) && ENV_NAME.test(k.name) && !ENV_NO.test(k.name) && !/\0/.test(k.value) && (!agents || (k.agents && !AGENT_NO.test(k.name))));
/** The variables Claude Code, Antigravity and Codex start with: only the ones the user ticked for them. */
export const agentEnvLines = () => exportLines(envKeys(true));
export const agentEnv = () => Object.fromEntries(envKeys(true).map((k) => [k.name, k.value]));
/** Takes out what an earlier run of these lines put in, then sets the variables. In no file and no process's arguments. */
function exportLines(list) {
  return ['for _k in $OCM_KEY_NAMES; do unset "$_k"; done; unset _k OCM_KEY_NAMES', ...list.map((k) => `export ${k.name}=${shq(k.value)}`), ...(list.length ? [`export OCM_KEY_NAMES='${list.map((k) => k.name).join(' ')}'`] : [])];
}
/**
 * The same variables as a file that every bash Claude Code, Antigravity or Codex starts reads first ($BASH_ENV, decision 600):
 * a key saved, changed or taken away while they run is there with their next command, without a restart. In Linux's
 * /tmp, for its user only, and gone when they stop.
 */
export const keysFile = (id) => `/tmp/.ocm-keys-${String(id).replace(/[^\w-]/g, '')}.sh`;
export function keysFileCmd(id) {
  const f = keysFile(id);
  // printf is the shell's own: the values are in no process's arguments
  return `(umask 077; rm -f '${f}.new'; printf '%s\\n' ${shq(agentEnvLines().join('\n'))} > '${f}.new' && mv -f '${f}.new' '${f}')`;
}
const given = new Set(); // the shells that hold variables now
/** Before a command: the chat's shell gets the variables as they are now (a restarted shell too), or loses them. */
export async function syncShellKeys(exec, shellId) {
  const list = envKeys(false);
  for (const v of own) if (v.given && !list.some((k) => k.name === v.name)) list.push(v); // one of the user's of the same name wins
  if (!list.length && !given.has(shellId)) return;
  await exec([...exportLines(list), 'true'].join('\n'), 20000);
  if (list.length) given.add(shellId);
  else given.delete(shellId);
}

// ---------- the request ----------
let goStream = null;
const nativePublic = (url) => (goStream ||= registerPlugin('GoStream')).checkPublic({ url });
const bytesOf = (b) => bytesFromB64(String(b || '').replace(/\s+/g, ''));
/** One request, no redirect followed. → { status, headers, text | bytes } */
async function sendOnce(url, method, headers, body, timeoutMs) {
  if (globalThis.__ocmKeyHttp) return globalThis.__ocmKeyHttp(url, method, headers, body);
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.request({ url, method, headers, data: body, responseType: 'arraybuffer', connectTimeout: 15000, readTimeout: timeoutMs, disableRedirects: true });
    // Capacitor gives an error's body and JSON as text or an object, the rest as base64
    const type = String(Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '');
    if (typeof r.data !== 'string') return { status: r.status, headers: r.headers || {}, text: JSON.stringify(r.data ?? '') };
    if (r.status >= 400 || /application\/json/i.test(type)) return { status: r.status, headers: r.headers || {}, text: r.data };
    return { status: r.status, headers: r.headers || {}, bytes: bytesOf(r.data) };
  }
  const r = await fetch(url, { method, headers, body, credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  if (r.type === 'opaqueredirect') throw new Error('it redirects, and the browser does not say where to – not followed');
  return { status: r.status, headers: Object.fromEntries(r.headers), bytes: new Uint8Array(await r.arrayBuffer()) };
}
/** The address and headers with the key in them – only for https on one of its hosts, else an error. */
export function withKey(url, headers, key) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`${url} is not an address`);
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) throw new Error('Only plain https:// addresses (no port, no sign-in in the address)');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!key.hosts?.includes(host)) throw new Error(`The key ${key.name} is only for ${(key.hosts || []).join(', ')} – not sent to ${host}`);
  const h = { ...headers };
  if (key.how === 'query') {
    u.searchParams.delete(key.header);
    u.searchParams.append(key.header, key.value);
  } else {
    const name = key.how === 'header' ? key.header : 'Authorization';
    for (const k of Object.keys(h)) if (k.toLowerCase() === name.toLowerCase()) delete h[k];
    h[name] = key.how === 'basic' ? `Basic ${b64(`${key.user}:${key.value}`)}` : key.how === 'header' ? key.value : `Bearer ${key.value}`;
  }
  return { url: u.href, headers: h };
}
function cleanHeaders(input) {
  const out = {};
  const left = [];
  for (const [k, v] of Object.entries(input && typeof input === 'object' ? input : {})) {
    if (HEADERS_NO.test(k) || !HEADER.test(k) || /[\r\n\0]/.test(String(v))) left.push(k);
    else out[k] = String(v);
  }
  return { headers: out, left };
}
/** Sends it, following redirects only while they stay on the key's hosts. Exported for tests (send, isPublic). */
export async function keyRequest(key, { url, method = 'GET', headers = {}, body, timeoutMs = 60000 }, { send = sendOnce, isPublic = Capacitor.isNativePlatform() ? nativePublic : null } = {}) {
  let hop = String(url);
  for (let hops = 0; ; hops++) {
    const q = withKey(hop, headers, key);
    if (isPublic) await isPublic(hop);
    const r = await send(q.url, method, q.headers, body, timeoutMs);
    const loc = r.status >= 300 && r.status < 400 ? Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === 'location')?.[1] : null;
    if (!loc) return { ...r, url: hop };
    let next;
    try {
      next = new URL(String(loc), hop);
    } catch {
      return { ...r, url: hop };
    }
    const same = next.protocol === 'https:' && !next.port && key.hosts.includes(next.hostname.toLowerCase());
    if (!same || hops >= 5) return { ...r, url: hop, text: '', bytes: undefined, redirect: next.href };
    if (r.status !== 307 && r.status !== 308 && method !== 'HEAD') {
      method = 'GET';
      body = undefined;
      headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'content-type'));
    }
    hop = next.href;
  }
}

// ---------- the tools ----------
const describeKey = (k) => {
  const off = k.enabled === false ? ' – switched off by the user' : k.value ? '' : ' – has no value now (the user must enter it again)';
  const use = k.kind === 'env' ? `$${k.name} in the Linux shell${k.agents && !AGENT_NO.test(k.name) ? ' (Claude Code, Antigravity and Codex too, from their next command)' : ''}` : k.kind === 'password' ? `password for ${k.hosts.join(', ')}${k.user ? ` (user name: ${k.user})` : ''}: browser action type with secret "${k.name}"` : `API key for ${k.hosts.join(', ')}: api_request with key "${k.name}"`;
  return `- ${k.name}: ${use}${k.note ? ` – ${k.note}` : ''}${off}`;
};
export const keyDefs = () => [
  {
    type: 'function',
    function: {
      name: 'saved_keys',
      description: 'The passwords and API keys the user saved for agents: you use them by name and never see a value. action list: their names, what each is for and how to use it. action request: ask the user for one that is missing – they get a form in the app and type it there, so never ask for a password or a key in the chat. Say which site it is for and why.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'request'] },
          kind: { type: 'string', enum: KINDS.map(([k]) => k), description: 'request: api = the app adds it to your api_request calls (prefer this); password = typed on a website in the browser; env = a variable for a program in Linux that needs the value itself' },
          name: { type: 'string', description: 'request: a short name (weather-api); for env the variable (MY_API_KEY)' },
          host: { type: 'string', description: 'request, api and password: the exact host it is for (api.example.com)' },
          how: { type: 'string', enum: ['bearer', 'header', 'basic', 'query'], description: 'request, api: how the service wants it. bearer (default): Authorization: Bearer; header: a header of its own; basic: user name + password; query: a parameter in the address' },
          header: { type: 'string', description: 'request: the header (how header) or parameter (how query)' },
          reason: { type: 'string', description: 'request: why, in one sentence the user reads' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'api_request',
      description: "An https request with one of the user's saved API keys (saved_keys lists them). The app adds the key itself, only for the key's own hosts; do not put a key or an Authorization header in it. Returns the status and the body.",
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'The name of the saved key' },
          url: { type: 'string' },
          method: { type: 'string', enum: METHODS, description: 'Default GET' },
          headers: { type: 'object', description: 'Other headers, e.g. {"Accept":"application/json"}' },
          body: { description: 'Text, or an object / array sent as JSON' },
          save_to: { type: 'string', description: 'Write the answer to this workspace file instead of returning it (audio, pictures, long answers)' },
          max_chars: { type: 'integer', description: 'How much of the answer to return (default 12000, up to 60000)' },
          timeout_s: { type: 'integer', description: 'Default 60, up to 300' },
        },
        required: ['key', 'url'],
        additionalProperties: false,
      },
    },
  },
];
/** One line for the system prompt while there are keys. */
export function keysPrompt() {
  const l = keys.filter(usable);
  if (!l.length) return '';
  return `- The user saved keys for you: ${l.map((k) => (k.kind === 'env' ? `$${k.name} (Linux)` : `${k.name} (${k.hosts.join(', ')})`)).join('; ')}. Use them by name (saved_keys says how); you never see a value. Never print, copy out or write down a value, and never ask for one in the chat – saved_keys action request opens a form.`;
}

const no = (result, error) => ({ ok: false, result, display: { error } });
/**
 * May this chat use this key now? The user is asked the first time in each chat, in ⚡ Bypass too, unless the key says
 * "without asking". → '' or why not. ctx.keys: { granted(id), grant(id), request(spec) } – absent for helper agents.
 */
export async function mayUse(key, ctx, what) {
  if (!ctx.keys) return 'Saved keys are not given to helper agents: do this step in the main chat.';
  if (key.enabled === false) return `The user switched the key ${key.name} off.`;
  if (!key.value) return `The key ${key.name} has no value on this phone: the user must enter it again (Settings › Connections › Keys for agents).`;
  if (key.ask === false || ctx.keys.granted(key.id)) return '';
  if (!ctx.ask) return `The key ${key.name} needs the user's OK in this chat first, and nobody is here to answer.`;
  ctx.onStatus?.('waiting for your OK…');
  const yes = 'Allow in this chat';
  const a = await ctx.ask(`Let the agent use your key “${key.name}” in this chat?\n\nIt goes only to ${key.hosts.join(', ')}. The agent does not see it, but can do there what the key allows.\n\nFirst use: ${what}`, [yes, 'Only this once', 'Not now'], ctx.signal);
  if (a === yes) ctx.keys.grant(key.id);
  else if (a !== 'Only this once') return `The user did not allow the key ${key.name}${a && a !== 'Not now' ? ` (${String(a).slice(0, 300)})` : ''}. Do not try another way to get at it.`;
  return '';
}

export async function runKeysTool(args, ctx) {
  if (args.action !== 'request') {
    return { ok: true, result: keys.length ? `${keys.map(describeKey).join('\n')}\n\nYou never see the values.` : 'The user saved no keys for agents. saved_keys action request asks for one (a form in the app).', display: { path: `${keys.length} keys` } };
  }
  if (!ctx.keys || !ctx.ask) return no('A key can only be asked for while the user is here, by the chat itself (not a helper agent or a scheduled run).', 'unavailable');
  const kind = KINDS.some(([k]) => k === args.kind) ? args.kind : 'api';
  const name = String(args.name || '').trim();
  const have = findKey(name);
  if (have) return no(`There is already a key of that name:\n${describeKey(have)}\nOnly the user changes it (Settings › Connections › Keys for agents).`, 'exists');
  const host = cleanHost(args.host);
  const spec = { kind, name, hosts: kind === 'env' ? [] : [host], how: ['bearer', 'header', 'basic', 'query'].includes(args.how) ? args.how : 'bearer', header: String(args.header || '').slice(0, 60), user: kind === 'api' && args.how === 'basic' ? 'user' : '' };
  const why = kind !== 'env' && !host ? 'Give host: the exact name of the site, like api.example.com (https, a public name, no port).' : keyProblem({ ...spec, value: 'x'.repeat(20) });
  if (why) return no(why, 'bad request');
  const reason = String(args.reason || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const enter = 'Enter it';
  ctx.onStatus?.('waiting for you…');
  const a = await ctx.ask(`The agent needs ${kind === 'password' ? 'a password' : 'a key'}: “${name}”${host && kind !== 'env' ? ` for ${host}` : ' for programs in Linux'}.${reason ? `\n\nWhy: ${reason}` : ''}\n\nYou type it into a form in the app, not into the chat.${kind === 'env' ? ' Programs in Linux will be able to read it.' : ` It is sent only to ${host}; the agent never sees it.`}`, [enter, 'Not now'], ctx.signal);
  const saved = a === enter ? await ctx.keys.request({ ...spec, user: '' }, ctx.signal) : null;
  if (!saved) return no(`The user did not save a key${a && a !== enter && a !== 'Not now' ? `. They said: ${String(a).slice(0, 300)}` : ''}. Do not ask for it in the chat; go on without it or say what is blocked.`, 'declined');
  return { ok: true, result: `Saved.\n${describeKey(saved)}`, display: { path: `key ${saved.name}` } };
}

const TEXTUAL = /^(text\/|application\/(json|xml|javascript|x-ndjson|x-www-form-urlencoded|graphql|yaml|[\w.+-]+\+(json|xml)))/i;
/** save(path, bytes) → the path it was written to. */
export async function runApiRequest(args, ctx, { save } = {}) {
  const key = findKey(args.key);
  if (!key) return no(`There is no saved key called ${args.key || '(none given)'}. ${keys.length ? `The user has: ${keys.map((k) => k.name).join(', ')}.` : 'The user saved none.'} saved_keys action request asks for one.`, 'no key');
  if (key.kind !== 'api') return no(key.kind === 'env' ? `${key.name} is a variable for programs in Linux: use $${key.name} in a command.` : `${key.name} is a website password: use the browser's type action with secret "${key.name}".`, 'wrong kind');
  const method = String(args.method || 'GET').toUpperCase();
  if (!METHODS.includes(method)) return no(`method must be one of ${METHODS.join(', ')}`, 'bad method');
  withKey(args.url, {}, key); // the host first: nothing is asked for an address it is not for
  const { headers, left } = cleanHeaders(args.headers);
  const has = (n) => Object.keys(headers).some((k) => k.toLowerCase() === n);
  let body;
  if (args.body != null && method !== 'GET' && method !== 'HEAD') {
    body = typeof args.body === 'string' ? args.body : JSON.stringify(args.body);
    if (!has('content-type')) headers['Content-Type'] = typeof args.body !== 'string' || /^\s*[[{]/.test(body) ? 'application/json' : 'text/plain; charset=utf-8';
  }
  if (!has('user-agent')) headers['User-Agent'] = 'Chronicle';
  const shown = `${method} ${String(args.url).slice(0, 300)}`;
  const why = await mayUse(key, ctx, shown);
  if (why) return no(why, 'not allowed');
  ctx.onStatus?.(shown.slice(0, 80));
  const r = await keyRequest(key, { url: args.url, method, headers, body, timeoutMs: Math.min(300, Math.max(3, Number(args.timeout_s) || 60)) * 1000 });
  const type = String(Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '');
  const ok = r.status >= 200 && r.status < 300;
  const notes = [];
  if (left.length) notes.push(`(Not sent, only the app sets these: ${left.join(', ')})`);
  if (r.redirect) notes.push(`It redirects to ${r.redirect} – not followed: the key is not for that address. Without the key, fetch_url can open it.`);
  if (r.status === 401 || r.status === 403) notes.push('The service refused the key: it may be wrong, expired, or not allowed to do this. Tell the user; do not try to look at it.');
  const text = r.text != null ? r.text : !r.bytes?.length ? '' : !type || TEXTUAL.test(type) ? new TextDecoder().decode(r.bytes) : null;
  const head = `HTTP ${r.status}${type ? ` · ${type}` : ''}`;
  const display = { path: shown.slice(0, 120), ...(ok ? {} : { error: `HTTP ${r.status}` }) };
  if (args.save_to && ok && save) {
    const bytes = text != null ? new TextEncoder().encode(maskKeys(text)) : r.bytes;
    const p = save(String(args.save_to), bytes);
    return { ok, result: [head, `Saved to /workspace/${p} (${bytes.length} bytes)`, ...notes].join('\n'), display };
  }
  const max = Math.min(60000, Math.max(500, Number(args.max_chars) || 12000));
  // hidden before it is cut: half a value at the cut would not be recognised
  const safe = text == null ? `(${r.bytes.length} bytes that are not text – use save_to)` : maskKeys(text);
  return { ok, result: [head, ...notes, '', safe.length > max ? `${safe.slice(0, max)}\n… [${safe.length - max} more characters – save_to keeps all of it]` : safe || '(empty)'].join('\n'), display };
}

/** The password for the browser's type action, when it may be typed on the page at `url`. Throws with the reason. */
export async function passwordFor(name, url, ctx) {
  const key = findKey(name);
  if (!key) throw new Error(`There is no saved key called ${name} (saved_keys lists them)`);
  if (key.kind !== 'password') throw new Error(`${key.name} is not a website password – it cannot be typed into a page`);
  const check = (at) => {
    let u = null;
    try {
      u = new URL(at);
    } catch {
      /* no page */
    }
    if (u?.protocol !== 'https:' || u.port || !key.hosts.includes(u.hostname.toLowerCase())) throw new Error(`The password ${key.name} is only for https://${key.hosts.join(', https://')} – this page is ${u ? u.origin : 'not a website'}. Nothing was typed.`);
  };
  check(url);
  const why = await mayUse(key, ctx, `type it on ${new URL(url).host}`);
  if (why) throw new Error(why);
  return { value: key.value, hosts: key.hosts, check };
}
