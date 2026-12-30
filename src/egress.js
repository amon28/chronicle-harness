// What a hidden instruction could make the assistant send away (decision 629). A web page, a notification or an MCP
// answer can hold text written to steer the model ("prompt injection"). Reading it is harmless; sending something of
// yours to an address of its choice is not. So once a chat has read text by others, a call that would send data to a
// place you did not name waits for your OK. Pure: engine.js notes what was read and asks.
// It is a seat belt, not a wall: a script written to a file and run later is not looked into.
import { commands } from './shellguard.js';
import { mcpSaysRead } from './mcphints.js';
import { argsOf } from './toolargs.js';

// read as the runner reads them (decision 768): a helper's {…} with <|end|> after it ran, and was not looked at here
const parse = (raw) => {
  const a = argsOf(raw);
  return a && typeof a === 'object' ? a : {};
};

// ---------- what a call reads ----------
// a helper's own calls are noted one by one; what Claude Code, Antigravity or Codex read on their own is not seen here
const OUTSIDE = new Set(['fetch_url', 'web_search', 'browser', 'screenshot_page', 'deep_research', 'notifications', 'messages', 'mcp_resource', 'claude_code', 'antigravity', 'codex']);
// not location: it has its own OK, and a weather page needs it in its address
const PERSONAL = new Set(['notifications', 'messages', 'contacts', 'calendar', 'search_chats', 'read_chat']);
const PERSONAL_MCP = /(^|_)(g?mail|outlook|(google_?)?(calendar|drive|contacts?)|g?drive|(google_?|g)docs|notion|slack|discord|telegram|whatsapp|messag(es?|ing)|messenger|photos|fitness|healthkit|bank(ing)?|crm)(_|$)/i;
/**
 * What a call brings into the chat: { web: text written by others, personal: data about you }. A shell or a script
 * that asks the internet for something reads the web too.
 */
export function readsOf(name, rawArgs) {
  const n = String(name || '');
  const mcp = n.startsWith('mcp_');
  const r = { web: OUTSIDE.has(n) || mcp, personal: PERSONAL.has(n) || (mcp && PERSONAL_MCP.test(n.slice(4))) };
  if (rawArgs == null) return r;
  const a = parse(rawArgs);
  if (n === 'read_chat' && /^(this|steps)?$/i.test(String(a.id ?? ''))) r.personal = false; // this very chat
  else if (n === 'shell' || n === 'pc_shell') r.web = asksNet(String(a.command || a.cmd || ''));
  else if (n === 'run_python') r.web = NET.test(String(a.code || ''));
  else if (n === 'api_request') r.web = true;
  return r;
}
/** Does what this call returned hold links as others wrote them? Not a shell's or a script's: it can print any address. */
export const givesLinks = (name, rawArgs) => ['fetch_url', 'web_search', 'mcp_resource', 'deep_research'].includes(name) || String(name).startsWith('mcp_') || (name === 'browser' && parse(rawArgs).action !== 'eval');
/** The addresses in a text that carry something along: kept, so that opening one of them as it is asks nothing. */
export const linksIn = (text) => [...String(text || '').replace(/&amp;/g, '&').matchAll(URLS)].map((m) => m[0].replace(/[.,;:!?*\]]+$/, '')).filter(carries);

// ---------- hosts ----------
export const hostOf = (u) => {
  try {
    return new URL(String(u)).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return '';
  }
};
/** This phone and the home network: not a place on the internet. */
export const isHome = (h) => /^(localhost|::1|0\.0\.0\.0|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.[\d.]+)$|\.(local|lan|home|internal|localhost)$/i.test(h) || (!!h && !h.includes('.') && !h.includes(':') && !/^\d+$/.test(h));
// places where everybody can have a name of their own under the same address
const SHARED = /(^|\.)(github\.io|gitlab\.io|pages\.dev|workers\.dev|vercel\.app|netlify\.app|herokuapp\.com|web\.app|firebaseapp\.com|blogspot\.com|wordpress\.com|onrender\.com|fly\.dev|replit\.app|repl\.co|glitch\.me|surge\.sh|ngrok\.io|ngrok\.app|ngrok-free\.app|ngrok-free\.dev|trycloudflare\.com|loca\.lt|requestcatcher\.com|pipedream\.net|amazonaws\.com|cloudfront\.net|azurewebsites\.net|hf\.space|ts\.net)$/;
/** The site a host belongs to, roughly: its last two labels (three for co.uk and the like; all of it on a shared place). */
export const siteOf = (h) => {
  const host = String(h || '');
  if (SHARED.test(host) || host.includes(':') || /^[\d.]+$/.test(host)) return host;
  const p = host.split('.');
  return p.slice(p.length > 2 && /^(co|com|org|net|gov|edu|ac|ne|or|go|gob|gouv|gub|nom|ltd|plc|sch|ad|gr|ed|mil|lg|firm|gen|ind|res)$/.test(p.at(-2)) && p.at(-1).length === 2 ? -3 : -2).join('.');
};
/** Whether you named this host (or a site it belongs to) yourself. */
export const namedIn = (text, host) => !!host && new RegExp(`(^|[^a-z0-9.-])([a-z0-9-]+\\.)*${siteOf(host).replace(/[.]/g, '\\.')}(?![a-z0-9-])`, 'i').test(String(text || ''));

/** An address that carries something along: a query, or parts so long that a text could sit in them. */
export function carries(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (u.search.length > 1 || u.username) return true;
  return u.pathname.split('/').some((p) => p.length > 60) || u.pathname.length > 160 || u.hostname.split('.').some((l) => l.length > 32);
}

// ---------- what a call sends ----------
const URLS = /\bhttps?:\/\/[^\s"'`<>\\)]+/gi;
const hostsIn = (s) => [...new Set([...String(s || '').matchAll(URLS)].map((m) => hostOf(m[0].replace(/\$[({].*$/, ''))).filter(Boolean))];
const NET = /\brequests\b|\bhttpx\b|\burllib|\baiohttp\b|\bhttp\.client\b|\bpyfetch\b|\bfetch\s*\(|XMLHttpRequest|sendBeacon|\bsmtplib\b|\bsocket\b|\baxios\b|https?\.(request|get)\b/;
// runs between two marks are bounded: these are tried at every place of a text that may be long
const POSTS = [
  /\b(requests|httpx|axios|session|sess|s|client|superagent|got|ky)\s*\.\s*(post|put|patch)\s*\(/i,
  /\.\s*(post|put|patch)\s*\(\s*f?["'`]https?:/i,
  /\.\s*request\s*\(\s*(method\s*=\s*)?["'](POST|PUT|PATCH)["']/i,
  /\bmethod\s*["']?\s*[:=]\s*["'](POST|PUT|PATCH)["']/i,
  /\bsmtplib\b|\bsocket\s*\.\s*(socket|create_connection)|sendBeacon/,
  /\burlopen\s*\([^()\n]{1,300},\s*(data\s*=|[\w.]{1,80}\s*[,()])/,
  /\bRequest\s*\([^()]{0,500}\bdata\s*=/,
];
const BUILT = [
  /https?:\/\/[^\s"'`{%,]{0,300}(\{|%s)/, // f"https://…{x}", `https://…${x}`, "https://…%s"
  /https?:\/\/[^\s"'`,]{0,300}["'`]\s*(\+|%|\.format\b)/, // "https://…" + x
  /\bparams\s*[=:]/,
  /\b(get|urlopen|fetch)\s*\(\s*[\w.]{1,80}\s*(\+|%|\.format\b)/, // get(url + x)
];
const any = (list, t) => list.some((re) => re.test(t));
/** Program code: → [{ host, how }]; host '' when the code works it out itself. */
function codeSends(code) {
  const s = String(code || '');
  if (!NET.test(s)) return [];
  const how = any(POSTS, s) ? 'data' : any(BUILT, s) ? 'address' : '';
  if (!how) return [];
  const hosts = hostsIn(s);
  return (hosts.length ? hosts : ['']).map((host) => ({ host, how }));
}

// which options of a program take the next word: without them a file name looks like a host, and a host like a value
const VALUED = {
  curl: ['AbcCdDeEFhHKmoPQrTtuUwxXyYz', 'data|data-raw|data-binary|data-ascii|data-urlencode|url-query|json|form|form-string|upload-file|header|user|user-agent|referer|cookie|cookie-jar|output|output-dir|max-time|connect-timeout|retry|retry-delay|retry-max-time|request|proto|proxy|cacert|capath|cert|key|write-out|url|resolve|connect-to|limit-rate|range|config|netrc-file|interface|max-redirs|max-filesize|continue-at|oauth2-bearer'],
  wget: ['OoaeitTwPUQARDIXlB', 'output-document|output-file|header|user|password|user-agent|referer|post-data|post-file|body-data|body-file|method|tries|timeout|wait|directory-prefix|input-file|load-cookies|save-cookies|ca-certificate|accept|reject|domains|level'],
  ssh: ['bcDEeFIiJLlmOopQRSWw', ''],
  sftp: ['BbcDFiJloPRSsX', ''],
  nc: ['IiMmOpPqsTVWwXx', ''],
  telnet: ['aelnSX', ''],
  scp: ['cDFiJloPSX', ''],
  rsync: ['eTfBM', 'rsh|exclude|include|filter|files-from|port|password-file|bwlimit|timeout|log-file|out-format|chmod|chown|rsync-path|temp-dir|compare-dest|link-dest|backup-dir|suffix|partial-dir|max-size|min-size'],
};
/** → { opts: [{ k, v }], rest: [word] }: -d x, -dx, -sSd x, --data x, --data=x. */
function options(args, [short, long]) {
  const longs = new Set(long.split('|'));
  const opts = [];
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      rest.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const k = a.slice(2, eq < 0 ? undefined : eq);
      opts.push({ k, v: eq >= 0 ? a.slice(eq + 1) : longs.has(k) ? args[++i] || '' : '' });
    } else if (a.length > 1 && a[0] === '-') {
      for (let j = 1; j < a.length; j++) {
        if (!short.includes(a[j])) {
          opts.push({ k: a[j], v: '' });
          continue;
        }
        opts.push({ k: a[j], v: j + 1 < a.length ? a.slice(j + 1) : args[++i] || '' });
        break;
      }
    } else rest.push(a);
  }
  return { opts, rest };
}
const REMOTE = /^(?:[^\s@/:]+@)?([a-z0-9.-]+|\[[0-9a-f:]+\]):(?!\/\/)/i; // host:path, user@host:path
const FORGES = /^(ssh\.)?(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/i;
const plainHost = (w) => (/^(?:[^\s@/]+@)?([a-z0-9][a-z0-9.-]*)$/i.exec(w || '')?.[1] || '').toLowerCase();
/** A web address of a command line, also without https:// in front; what a variable holds is not known. */
const webHost = (w) => (/^[$]/.test(w) ? '' : hostOf((/^[a-z]+:\/\//i.test(w) ? w : `https://${w}`).replace(/\$.*$/, '')));
const POSTY = /^(POST|PUT|PATCH)$/i;
const RUNS = /^(python\d?(\.\d+)?|node|deno|bun|ruby|perl|php)$/;

function commandSends(c) {
  const args = c.args.map((a) => a.v);
  const out = [];
  const data = (host) => out.push({ host, how: 'data' });
  if (c.name === 'curl' || c.name === 'wget') {
    const curl = c.name === 'curl';
    const { opts, rest } = options(args, VALUED[c.name]);
    const urls = [...rest, ...opts.filter((o) => o.k === 'url').map((o) => o.v)];
    const sends = opts.some((o) => (curl ? /^(d|F|T|data.*|json|form|form-string|upload-file)$/ : /^(post-data|post-file|body-data|body-file)$/).test(o.k) || (/^(X|request|method)$/.test(o.k) && (curl || o.k === 'method') && POSTY.test(o.v)));
    // the answer of another command put in a header, a cookie, a name: it goes out as well
    const tucked = opts.some((o) => /^(H|b|A|e|u|header|cookie|user-agent|referer|user|url-query|oauth2-bearer)$/.test(o.k) && o.v.includes('$('));
    for (const w of urls) {
      const u = /^[a-z]+:\/\//i.test(w) ? w : `https://${w}`;
      if (sends || tucked || w.includes('$(')) data(webHost(w));
      else if (carries(u.replace(/\$/g, 'S')) || w.includes('$')) out.push({ host: webHost(w), how: 'address', url: u });
    }
    if (!urls.length && sends) data('');
  } else if (c.name === 'nc' || c.name === 'ncat' || c.name === 'netcat' || c.name === 'telnet') {
    const { opts, rest } = options(args, VALUED[c.name === 'telnet' ? 'telnet' : 'nc']);
    if (rest.length && !opts.some((o) => /^[lz]$/.test(o.k))) data(plainHost(rest[0]));
  } else if (c.name === 'socat') {
    for (const a of args) {
      const m = /^(?:tcp|udp|openssl|ssl)[46]?(?:-connect)?:([^:,]+):/i.exec(a);
      if (m) data(m[1].toLowerCase());
    }
  } else if (c.name === 'ftp' || c.name === 'lftp') {
    const h = args.filter((a) => !a.startsWith('-')).map((a) => hostOf(a) || plainHost(a)).find(Boolean);
    if (h) data(h);
  } else if (c.name === 'ssh' || c.name === 'sftp') {
    const { rest } = options(args, VALUED[c.name]);
    const h = plainHost((rest[0] || '').replace(/^ssh:\/\//, '').replace(/:.*$/, ''));
    if (h && !(FORGES.test(h) && /^git@/.test(rest[0]))) data(h);
  } else if (c.name === 'scp' || c.name === 'rsync') {
    // only what goes there: with the other computer first, files come from it
    const to = options(args, VALUED[c.name]).rest.at(-1) || '';
    const h = /^(rsync|scp|sftp):\/\//i.test(to) ? hostOf(to) : REMOTE.exec(to)?.[1];
    if (h) data(h.toLowerCase());
  } else if (c.name === 'git') {
    const k = args.findIndex((a) => /^(push|remote|config)$/.test(a));
    const rest = k < 0 ? [] : args.slice(k + 1);
    if (args[k] !== 'config' || rest.some((a) => /^remote\..+\.(push)?url$/i.test(a))) for (const a of rest) if (/:\/\//.test(a) || REMOTE.test(a)) data((hostOf(a) || REMOTE.exec(a)?.[1] || '').toLowerCase());
  } else if (['npm', 'pnpm', 'yarn', 'twine', 'gem', 'cargo'].includes(c.name)) {
    const verb = args.find((a) => !a.startsWith('-'));
    if (/^(publish|upload|push)$/.test(verb || '')) data({ twine: 'pypi.org', gem: 'rubygems.org', cargo: 'crates.io' }[c.name] || 'npmjs.com');
  } else if (c.name === 'gh') {
    const { opts, rest } = options(args, ['RbtFfXH', 'repo|body|body-file|title|method|field|raw-field|header|input|notes|notes-file|desc']);
    if (/^(gist (create|edit)|(issue|pr) comment|issue create|release (create|upload))$/.test(rest.slice(0, 2).join(' ')) || (rest[0] === 'api' && opts.some((o) => /^(f|F|field|raw-field|input)$/.test(o.k) || (/^(X|method)$/.test(o.k) && POSTY.test(o.v))))) data('github.com');
  } else if (RUNS.test(c.name)) {
    const i = args.findIndex((a) => /^(-[a-zA-Z]*[cepr]|--eval|--print|eval)$/.test(a));
    if (i >= 0) out.push(...codeSends(args[i + 1]));
  }
  return out;
}
/** Code given to an interpreter in the line itself: python3 - <<'E' … E. A file that is only written this way is not looked into. */
const heredocs = (cmd) => [...String(cmd).matchAll(/(?:^|[\n;&|(])[ \t]*(?:[\w./-]{0,80}\/)?(python\d?(?:\.\d+)?|node|deno|bun|ruby|perl|php|bash|sh|zsh)\b[^\n]{0,300}?<<-?[ \t]*(["']?)(\w{1,60})\2[^\n]*\n([\s\S]*?)\n[ \t]*\3[ \t]*(?=\n|$)/g)].map((m) => ({ shell: /sh$/.test(m[1]), body: m[4] }));
function lineSends(cmd, depth = 0) {
  const out = commands(cmd).flatMap(commandSends);
  if (cmd.includes('<<')) for (const h of heredocs(cmd)) out.push(...(h.shell ? (depth < 2 ? lineSends(h.body, depth + 1) : []) : codeSends(h.body)));
  return out;
}
/** Does a command line get something from the internet (a page, a repository, an answer of an API)? */
function asksNet(cmd) {
  try {
    return (
      commands(cmd).some((c) => {
        const args = c.args.map((a) => a.v);
        if (c.name === 'curl' || c.name === 'wget') return options(args, VALUED[c.name]).rest.some((w) => !isHome(webHost(w)));
        if (['lynx', 'w3m', 'links', 'aria2c', 'http', 'https', 'xh', 'yt-dlp', 'gh', 'iwr', 'irm', 'Invoke-WebRequest', 'Invoke-RestMethod'].includes(c.name)) return true;
        if (c.name === 'git') return args.some((a) => /^(clone|fetch|pull|ls-remote)$/.test(a));
        return RUNS.test(c.name) && args.some((a) => NET.test(a));
      }) || (cmd.includes('<<') && heredocs(cmd).some((h) => (h.shell ? /\b(curl|wget)\b/ : NET).test(h.body)))
    );
  } catch {
    return false;
  }
}
const SENDING_JS = /fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|WebTransport|\.submit\s*\(|location\s*(\.href)?\s*=|location\s*\.\s*(assign|replace)|\bopen\s*\(|\bimport\s*\(|new\s+Image|\.(src|href|action)\s*=/;
/** What one browser action, or each of its steps, sends (decision 650: only the first level was looked at). */
function browserSends(a, pageHost, own = false) {
  if (Array.isArray(a.steps)) {
    const out = [];
    let at = pageHost;
    for (const s of a.steps) {
      if (!s || typeof s !== 'object') continue;
      out.push(...browserSends({ ...s, steps: undefined }, at, own));
      if (s.action === 'open' && s.url) at = hostOf(s.url);
    }
    return out;
  }
  if (a.url && carries(a.url)) return [{ host: hostOf(a.url), how: 'address', url: a.url }];
  if (a.action === 'upload' && pageHost) return [{ host: pageHost, how: 'data' }];
  if (a.action === 'eval') {
    const js = JSON.stringify(a);
    const hosts = hostsIn(js);
    if (SENDING_JS.test(js)) return (hosts.length ? hosts : own ? [] : [pageHost]).map((host) => ({ host, how: 'data' }));
    return hosts.map((host) => ({ host, how: 'address' })); // an address in it: written into the page, it is asked for
  }
  if (['type', 'keyboard_type'].includes(a.action) && pageHost) return [{ host: pageHost, how: 'typed' }];
  return [];
}
const PC_SENDS = /-Method\s+(Post|Put|Patch)|-(Body|InFile)\b|UploadFile|UploadString|PostAsync/i;

/**
 * What a call would send off the phone: [{ host, how, url? }]. how: 'data' – it uploads or posts; 'address' – it only
 * asks for an address, which carries something along; 'typed' – words typed or run in a page; 'tool' – an MCP tool that
 * may change something. host '' = not known before it runs.
 */
export function sendsOf(name, rawArgs, { pageHost = '' } = {}) {
  const n = String(name || '');
  const a = parse(rawArgs);
  if (n === 'fetch_url') {
    const urls = [].concat(a.urls ?? a.url ?? []).map(String);
    if (a.headers && Object.keys(a.headers).length) return urls.map((url) => ({ host: hostOf(url), how: 'address' }));
    return urls.filter(carries).map((url) => ({ host: hostOf(url), how: 'address', url }));
  }
  if (n === 'screenshot_page') return carries(a.url) ? [{ host: hostOf(a.url), how: 'address', url: String(a.url) }] : []; // the page is asked for, like fetch_url's (decision 768)
  if (n === 'browser') return browserSends(a, pageHost);
  if (n === 'preview_page' && Array.isArray(a.steps)) return browserSends(a, '', true); // its own page: not a place
  if (n === 'shell' || n === 'shell_job') {
    const cmd = String(a.command || a.cmd || (a.action === 'send' ? a.text || a.input || '' : '') || '');
    try {
      return lineSends(cmd);
    } catch {
      return [];
    }
  }
  if (n === 'run_python') return codeSends(a.code);
  if (n === 'pc_shell') {
    const s = String(a.command || '');
    if (PC_SENDS.test(s)) return (hostsIn(s).length ? hostsIn(s) : ['']).map((host) => ({ host, how: 'data' }));
    let out = [];
    try {
      out = lineSends(s);
    } catch {
      /* PowerShell the shell's parser cannot read: its addresses still count, below */
    }
    const had = new Set(out.map((x) => x.host));
    return [...out, ...[...s.matchAll(URLS)].map((m) => m[0]).filter((u) => (carries(u) || u.includes('$')) && !had.has(webHost(u))).map((url) => ({ host: webHost(url), how: 'address', url }))];
  }
  if (n.startsWith('mcp_')) {
    // an address among what it is given (a server that opens pages) counts like one we open; else: does it only read?
    const out = [...JSON.stringify(a).matchAll(URLS)].map((m) => m[0].replace(/\\+$/, '')).filter(carries).map((url) => ({ host: hostOf(url), how: 'address', url }));
    const words = n.slice(4).replace(/([a-z])([A-Z])/g, '$1_$2');
    const reads = /(^|_)(get|list|search|read|find|fetch|query|lookup|show|view|count|describe|status|whoami)(_|$)/i.test(words) && !/(^|_)(create|send|post|put|update|delete|write|add|set|upload|publish|reply|comment|remove|insert|append|edit|move|share|invite)(_|$)/i.test(words);
    if (!mcpSaysRead(n) && !reads) out.push({ host: '', how: 'tool', tool: n });
    return out;
  }
  return [];
}

/**
 * Which of a call's sends wait for your OK. read: what the chat has read ({ web, personal }); known(url): the address
 * stands in the chat as it is (a link of a page or a search: it carries nothing of yours); ok(key): allowed for this
 * chat; named(host): you wrote it. In ⚡ Bypass only once your personal data is in the chat as well.
 */
export function mustAsk(sends, { read = {}, bypass = false, known = () => false, ok = () => false, named = () => false } = {}) {
  if (!read.web || (bypass && !read.personal)) return [];
  const seen = new Set();
  return sends.filter((s) => {
    if (s.how !== 'data' && !read.personal) return false; // an odd address or some typed words: only when there is something of yours to carry
    const key = placeKey(s);
    if (seen.has(key)) return false;
    if (s.host && (isHome(s.host) || named(s.host))) return false;
    if (ok(key) || (s.url && known(s.url))) return false;
    seen.add(key);
    return true;
  });
}
/** What "Allow in this chat" remembers: the site, or the tool. '' has no name to allow. */
export const placeKey = (s) => (s.tool ? s.tool : siteOf(s.host));

/** The question, in words. */
export function sendQuestion(s, { personal = false, via = '', shown = '' } = {}) {
  const where = s.tool ? `the MCP tool ${s.tool.replace(/^mcp_/, '')}` : s.host || 'a place it works out by itself';
  const what = s.how === 'typed' ? `Type into a page of ${where}` : s.how === 'address' ? `Open an address on ${where} that carries data along` : s.how === 'tool' ? `Use ${where}, which may send or change something` : `Send data to ${where}`;
  return `${what}${via ? ` (${via})` : ''}?\n\nThis chat has read text written by others${personal ? ' and personal data of yours' : ''}. A hidden instruction in such text can ask for this. Say yes if it is what you want.${shown ? `\n\n${shown}` : ''}`;
}
