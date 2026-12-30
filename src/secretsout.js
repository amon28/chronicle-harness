// Which of the settings are keys: left out of a backup (backup.js), and asked for by “Check a backup” (backupinspect.js, in a worker: no app imports here).
export const SECRET_KEYS = ['apiKey', 'exaKey', 'ghToken', 'microlinkKey', 'githubToken', 'githubRefresh', 'githubSshKey', 'civitaiKey', 'elevenKey', 'localApiKey'];
/** An address without the user name and password written into it (https://name:password@host). */
export const withoutLogin = (url) => String(url).replace(/^(\s*[a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1');
const NAME = String.raw`(?:[\w-]{0,60}(?:keys?|tokens?|secrets?)|(?:[\w-]{0,60}[_-])?(?:pass|passwords?|passwd|passphrase|pwd|pat|auth|authorization|bearer|jwt|cookies?|credentials?|sig|signature))(?:[_-]?(?:\d+|header|value|base64|b64))?`;
/** One word of a shell line, as it is quoted: it ends where the next command begins. */
const WORD = String.raw`(?:'(?:[^']|'\\'')*'|"(?:[^"\\]|\\[^])*"|(?:\\[^]|\$\([^)]*\)|\`[^\`]*\`|[^\s'"\\;&|<>()])+)`;
const rx = (s) => new RegExp(s, 'gi');
const HEADER = String.raw`\s(?:-H|--header|'-H'|'--header')(?:=|\s+)`;
/** Where a key stands in a command or an address: what is before it, and the key. */
const NAMED = [
  rx(String.raw`((?:^|[\s(;|]|&&|--env=)(?!-)${NAME}=)(${WORD})`), // NOTION_TOKEN='…' in front, where the registry's Add puts what you typed
  rx(String.raw`(['"](?!-)${NAME}=)([^\s'"\\;&|<>()]*)`), // …in sh -c '…'
  rx(String.raw`(\s--?(?!-|no-)${NAME}(?:=|\s+(?!['"]?-)))(${WORD})`), // --api-key …
  rx(String.raw`(\s'--?(?!-|no-)${NAME}'\s+(?!'?-))(${WORD})`), // '--api-key' '…', as from a plugin (claudeplugin.js)
  rx(String.raw`(\s'--?(?!-|no-)${NAME}=)([^']*)`),
  rx(String.raw`(\s-k\s+)([\w.~+=-]+(?!\S))`),
  rx(String.raw`(${HEADER}'${NAME}\s*:\s*)([^']*)`),
  rx(String.raw`(${HEADER}"${NAME}\s*:\s*)([^"]*)`),
  rx(String.raw`(${HEADER}${NAME}:)(${WORD})`),
  rx(String.raw`("${NAME}"\s*:\s*")([^"\\]*)`), // NAME='{"Authorization": "Bearer …"}'
  rx(String.raw`(\bBearer\s+)([^\s'"]+)`),
  rx(String.raw`([?&]${NAME}=)([^&#\s'"]*)`),
  /(\b[a-z][a-z0-9+.-]{0,30}:\/\/)(?!git@)([^/?#\s'"]*)(?=@)/gi, // name:password@ ({0,30}: 60,000 characters with dots took 1 s)
];
/** Does this piece of an address or command look like a key (long, letters and digits or both cases mixed) and not a name? */
export const looksSecret = (p) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p) ||
  p.split(/[-_.~%+]/).some((x) => (/[a-z]/i.test(x) && /\d/.test(x) && (x.length >= 16 || (x.length >= 10 && /\d\D+\d/.test(x)))) || (x.length >= 20 && /[a-z]/.test(x) && /[A-Z]/.test(x)) || x.length >= 32);
/** Nothing there, a word like none, a number of tokens, a variable or a file: no key. (In '…' a $ is only a letter) */
const noKey = (at, v) => {
  const t = v.replace(/^(['"])([^]*)\1$/, '$2').trim().replace(/^(?:bearer|basic)(\s+|$)/i, '');
  return !t || /[…\uE000]/.test(t) || /^(?:true|false|yes|no|on|off|none|null|oauth2?)$/i.test(t) || (/tokens?\W*$/i.test(at) && /^\d+$/.test(t)) || (v[0] !== "'" && /^\$(?:\w+|\{\w+\}|\([^)]*\))$/.test(t)) || /^(?:~|\.\.?)?\/[\w./-]*\.[a-z]{2,5}$/i.test(t);
};
/** → [text, key, text, key, …, text] */
function apart(line) {
  const keys = [];
  const hide = (at, v) => `${at}\uE000${keys.push(v) - 1}\uE001`;
  let s = String(line).replace(/[\uE000\uE001]/g, '');
  for (const re of NAMED) s = s.replace(re, (all, at, v) => (noKey(at, v) ? all : hide(at, v)));
  // one without a name, told by its looks: a part of an address (not of a program's own source), or a word that no program is started by
  const looks = (v) => /\d/.test(v) && looksSecret(v);
  s = s.replace(/(\bhttps?:\/\/(?!(?:www\.)?git(?:hub|lab)\.com|raw\.githubusercontent\.com)[^\s'"/?#]*)([/?#][^\s'"]*)/gi, (all, host, rest) => host + rest.replace(/([/=])([^/?#&=\uE000\uE001]+)/g, (x, at, v) => (looks(v) ? hide(at, v) : x)));
  s = s.replace(/((?:^|[\s'"])(?:npx|uvx|bunx|pipx|node|python3?|run|install|-y|--yes|-m|-p|--package|--from|--with)['"]?\s+|(?:^|[\s'"=])(?=[\w.~+=-]))(['"]?)([\w.~+-]{10,})(?![^\s'";&|)])/gi, (all, at, q, v) => (at.trim().length > 1 || v[0] === '-' || !looks(v) ? all : hide(at + q, v)));
  return s.split(/\uE000(\d+)\uE001/).map((x, i) => (i % 2 ? keys[x] : x));
}
/**
 * The command or address of an MCP server without the keys written into it: … stands in the place of each (decisions 762, 765). Told by the
 * name before it, or by its looks. (first: NOTION_TOKEN='…' npx …)
 */
export const withoutKeysIn = (line) => apart(line).map((x, i) => (i % 2 ? '…' : x)).join('');
/** Such a line with the keys of the one here in their places. That was changed since: by the names before them, and none to another host. */
export function withKeysOf(line, mine) {
  if (withoutKeysIn(mine) === line) return mine;
  const hosts = (s) => [...s.matchAll(/:\/\/(?:[^/?#\s'"]*@)?([^/?#\s'"]+)/g)].map((m) => m[1]).sort().join();
  if (!line.includes('…') || hosts(line) !== hosts(mine)) return line;
  const name = (at) => /[\w-]*\W*$/.exec(at)[0].replace(/\s+/g, ' ').toLowerCase();
  const [has, own] = [apart(mine), new Map()];
  for (let i = 1; i < has.length; i += 2) if (!own.has(name(has[i - 1]))) own.set(name(has[i - 1]), has[i]);
  const parts = line.split('…');
  return parts.map((x, i) => (i < parts.length - 1 ? x + (own.get(name(x)) ?? '…') : x)).join('');
}
/**
 * Settings without any key or token: the top-level ones, each provider's key, each MCP server's token, sign-in, extra
 * headers (where an API key goes) and the secret of its local bridge (decision 273: those two were exported as they
 * were), and a key in its command or address (762, 765).
 */
export function withoutSecrets(s) {
  SECRET_KEYS.forEach((k) => delete s[k]);
  if (Array.isArray(s.providers)) s.providers = s.providers.map((p) => ({ ...p, apiKey: '', adminKey: '' }));
  if (Array.isArray(s.mcpServers))
    s.mcpServers = s.mcpServers.map((m) => {
      const { token: _t, oauth: _o, headers: _h, bridgeSecret: _b, ...rest } = m; // the sign-in (access + refresh token) is a key too
      for (const k of ['command', 'url']) if (typeof rest[k] === 'string') rest[k] = withoutKeysIn(rest[k]);
      return rest;
    });
  // a PC agent's bridge secret; the phone's own Claude Code agent never stores one (claudecode.js)
  if (Array.isArray(s.acpAgents)) s.acpAgents = s.acpAgents.map(({ secret: _s, ...rest }) => rest);
  if (Array.isArray(s.pcFiles)) s.pcFiles = s.pcFiles.map(({ secret: _s, ...rest }) => rest); // Files on my PC (decision 223)
  // Settings › 🤖 Automation: with its token any app on a phone can run prompts through chronicle://run (decision 604)
  if (Array.isArray(s.automation)) s.automation = s.automation.map((c) => ({ ...c, token: '' }));
  if (s.proxyUrl) s.proxyUrl = withoutLogin(s.proxyUrl);
  if (Array.isArray(s.agentKeys)) s.agentKeys = s.agentKeys.map((k) => ({ ...k, value: '' })); // Keys for agents (decision 597): the names stay, to be filled in again
  // another phone's pairing (decision 322): its code is for one lending session on one Wi-Fi
  if (s.ondevice?.lanUse) s.ondevice = { ...s.ondevice, lanUse: undefined };
  return s;
}
/** Is there any of those in these settings? The same list as withoutSecrets. (pc-files.py has it too: _holds_keys, which knows a key in a command only by the name before it) */
export function holdsKeys(s) {
  const some = (l, f) => Array.isArray(l) && l.some((x) => x && typeof x === 'object' && f(x));
  const filled = (h) => (h && typeof h === 'object' ? Object.keys(h).length > 0 : !!h);
  return !!(
    SECRET_KEYS.some((k) => s[k]) ||
    some(s.providers, (p) => p.apiKey || p.adminKey) ||
    some(s.mcpServers, (m) => m.token || filled(m.oauth) || filled(m.headers) || m.bridgeSecret || ['command', 'url'].some((k) => typeof m[k] === 'string' && apart(m[k]).length > 1)) ||
    some(s.acpAgents, (a) => a.secret) ||
    some(s.pcFiles, (p) => p.secret) ||
    some(s.automation, (c) => c.token) ||
    some(s.agentKeys, (k) => k.value) ||
    s.ondevice?.lanUse ||
    (s.proxyUrl && withoutLogin(s.proxyUrl) !== String(s.proxyUrl))
  );
}
