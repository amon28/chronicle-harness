// Mods: small JavaScript add-ons that extend the harness – tools for the agent, slash commands, hooks on requests and
// replies, a status chip, a little saved data and (only where allowed) network access.
// Each mod runs in its own sandboxed iframe (opaque origin, no storage, no DOM access to the app, Content-Security-Policy
// that blocks every network request). The only way out is postMessage to the host below, which checks the permissions the
// user approved. See docs/MODS.md.
import { themeCss, themeRefused, themeSaid } from './modtheme.js';
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { JAIL } from './jail.js';
import { shim } from './modshim.js';
import { framed, frameChannel } from './runscript.js';
import { unsafe } from './websearch.js';

export const PERMISSIONS = {
  tools: 'Give the assistant new tools to call',
  commands: 'Add slash commands (/name) to the message box',
  chat: 'Read what you write and what the assistant replies (to react to it or change what you send)',
  request: 'Read and change the whole prompt before it is sent to the model (system prompt, memories, history)',
  storage: 'Keep a little data of its own on this phone',
  search: 'Add its own search sources to the assistant’s web search',
  panel: 'Show its own panel (a page of text, or one you can tap) in the chat menu',
  buttons: 'Add its own buttons beside the message box and, if it may also read the chat, under messages',
  theme: 'Change the colours of the app',
  edit: 'Rewrite replies: what it returns is what you see and what is kept',
  model: 'Ask an AI model by itself (uses your allowance; at most 30 times an hour)',
  blocks: 'Draw code blocks of its own kind in messages',
  roleplay: 'In roleplays: read the characters’ names and the scene sheet, change the sheet, and give the character notes it follows',
  send: 'Write into the message box and send messages by itself (uses your allowance; at most 30 times an hour)',
  share: 'Work together with your other mods: offer them things and use what they offer (what one may see can reach the other)',
  toolhook: 'See every tool call the assistant makes (with its arguments and result), and block it, change it or have you asked first',
};
// permissions that expose your conversations or reach the network are marked as sensitive in the install screen
export const SENSITIVE = new Set(['chat', 'request', 'toolhook', 'edit', 'model', 'roleplay', 'send', 'share']);
export const isNetPerm = (p) => /^net:[a-z0-9.-]+$/i.test(p) || p === 'net:*';
export const permOk = (p) => p in PERMISSIONS || isNetPerm(p);
export const describePerm = (p) => (p === 'net:*' ? 'Connect to ANY website (can send data anywhere)' : isNetPerm(p) ? `Connect to ${p.slice(4)} (and nothing else)` : PERMISSIONS[p] || p);

/** Is version a newer than b? ("1.10.0" > "1.9", "2.0.0" > "2.0.0-beta") */
export function isNewer(a, b) {
  const cut = (v) => String(v || '0').trim().replace(/^v/i, '').split('+')[0].split('-');
  const [x, y] = [cut(a), cut(b)];
  const [p, q] = [x[0], y[0]].map((v) => v.split('.').map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(p.length, q.length); i++) if ((p[i] || 0) !== (q[i] || 0)) return (p[i] || 0) > (q[i] || 0);
  return !x[1] && !!y[1];
}

export const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const MAX_CODE = 400_000;

/** The settings a mod declares → cleaned; its values are kept apart from mod.storage. */
export function cleanModSettings(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list.slice(0, 20) : []) {
    if (!/^[a-zA-Z][\w-]{0,30}$/.test(s?.key || '') || out.some((x) => x.key === s.key)) continue;
    const type = ['text', 'switch', 'number', 'choice'].includes(s.type) ? s.type : 'text';
    const options = type === 'choice' ? (Array.isArray(s.options) ? s.options : []).slice(0, 40).map((o) => String(o).slice(0, 80)) : undefined;
    if (type === 'choice' && !options.length) continue;
    const base = { key: s.key, type, label: String(s.label || s.key).slice(0, 80), hint: String(s.hint || '').slice(0, 200), ...(options ? { options } : {}) };
    out.push({ ...base, default: modSettingValue(base, s.default) });
  }
  return out;
}
/** A value as this setting may hold it (anything else: its default). */
export function modSettingValue(s, v) {
  if (s.type === 'switch') return v === undefined ? !!s.default : !!v;
  if (s.type === 'number') return v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : s.default || 0;
  if (s.type === 'choice') return s.options.includes(String(v)) ? String(v) : s.default ?? s.options[0];
  return v === undefined ? s.default || '' : String(v).slice(0, 2000);
}

/** A mod file: JavaScript starting with a comment `/*! @mod { …manifest json… } *​/`, or a zip with mod.json + main.js. */
export function parseModSource(text) {
  const m = String(text || '').match(/^\s*\/\*[!*]?\s*@mod\s*(\{[\s\S]*?\})\s*\*\//);
  if (!m) throw new Error('This file has no mod header. It must start with /*! @mod { "id": "…", "name": "…", "permissions": […] } */');
  let manifest;
  try {
    manifest = JSON.parse(m[1]);
  } catch (e) {
    throw new Error('The mod header is not valid JSON: ' + e.message);
  }
  return { manifest: validateManifest(manifest), code: String(text) };
}
export function parseModFiles(files) {
  const jsonKey = Object.keys(files).find((p) => /(^|\/)mod\.json$/i.test(p));
  if (!jsonKey) throw new Error('The zip has no mod.json');
  const base = jsonKey.includes('/') ? jsonKey.slice(0, jsonKey.lastIndexOf('/') + 1) : '';
  let manifest;
  try {
    manifest = JSON.parse(files[jsonKey]);
  } catch (e) {
    throw new Error('mod.json is not valid JSON: ' + e.message);
  }
  const main = base + (manifest.main || 'main.js');
  if (!(main in files)) throw new Error(`The zip has no ${manifest.main || 'main.js'}`);
  return { manifest: validateManifest(manifest), code: files[main] };
}
export function validateManifest(m) {
  const id = slug(m?.id || m?.name);
  if (id.length < 2) throw new Error('The mod needs an id (lowercase words with hyphens)');
  const permissions = [...new Set(Array.isArray(m.permissions) ? m.permissions.map(String) : [])];
  const bad = permissions.filter((p) => !permOk(p));
  if (bad.length) throw new Error(`Unknown permission${bad.length > 1 ? 's' : ''}: ${bad.join(', ')}`);
  // services (decision 583): requires – not started before they are there; provides – only said, so the app can name the mod
  const services = (l) => [...new Set(Array.isArray(l) ? l.map(String) : [])].filter((x) => /^[a-z][a-z0-9-]{1,30}$/.test(x)).slice(0, 10);
  const requires = services(m.requires);
  const provides = services(m.provides);
  if ((requires.length || provides.length) && !permissions.includes('share')) throw new Error('A mod with "requires" or "provides" needs the "share" permission');
  return { ...(requires.length ? { requires } : {}), ...(provides.length ? { provides } : {}), id, name: String(m.name || id).slice(0, 60), version: String(m.version || '1.0.0').slice(0, 20), description: String(m.description || '').slice(0, 400), author: String(m.author || '').slice(0, 60), permissions };
}
export function checkCode(code) {
  if (!String(code || '').trim()) throw new Error('The mod has no code');
  if (code.length > MAX_CODE) throw new Error('The mod is too big (limit 400 KB)');
}

// ---------- the sandboxed runtime (modshim.js) ----------
/** The page the iframe loads: a CSP that forbids everything but this one inline script. */
export function modDocument(token, manifest, code, services = {}) {
  const body = shim(token, manifest, services, code.split('\n').length).replace('/*MODCODE*/', () => code.replace(/<\/script/gi, '<\\/script'));
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'"></head><body><script>${JAIL}
${body.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}

/** The hooks a mod may have, by permission. The app checks too: inside the frame a mod could cheat its own check. */
const HOOK_PERM = { beforeRequest: 'request', afterReply: 'chat', userMessage: 'chat', chatOpen: 'chat', settingsChanged: '', editReply: 'edit', beforeTool: 'toolhook', afterTool: 'toolhook', sceneChange: 'roleplay', stateChanged: 'storage' };
/** What a mod says it registered → only what its permissions cover (decision 583). */
export function allowedParts(m, has) {
  const l = (x, perm) => (has(perm) && Array.isArray(x) ? x.slice(0, 60).filter((p) => p && typeof p === 'object') : []);
  return {
    tools: l(m.tools, 'tools'),
    commands: l(m.commands, 'commands'),
    sources: l(m.sources, 'search'),
    panels: l(m.panels, 'panel'),
    buttons: l(m.buttons, 'buttons').filter((b) => b.place !== 'message' || has('chat')),
    blocks: l(m.blocks, 'blocks').filter((b) => /^[a-z][a-z0-9-]{1,30}$/.test(b?.name)),
    services: l(m.services, 'share').filter((x) => /^[a-z][a-z0-9-]{1,30}$/.test(x?.name) && Array.isArray(x.fns)),
    guard: !!m.guard && has('toolhook'),
    hooks: (Array.isArray(m.hooks) ? m.hooks : []).map(String).filter((h) => (h.startsWith('mod:') ? has('share') : Object.hasOwn(HOOK_PERM, h) && (!HOOK_PERM[h] || has(HOOK_PERM[h])))),
  };
}

/** The app's own slash commands: one of a mod's with such a name is not used (decision 633). */
export const OWN_COMMANDS = new Set(['impersonate', 'compact', 'plan', 'goal', 'review', 'best', 'btw', 'council', 'recap', 'cards', 'voice', 'learn', 'imagine', 'guide', 'polish', 'unpolish']);
const TIMEOUT = { button: 90000, tool: 30000, command: 90000, block: 15000, hook: 2500, guard: 20000 };
/** Calls of a mod that no drawing of a panel sets off, and how often in a row a panel is drawn again for a change that came while it was being drawn (see ownPanels). */
const ELSEWHERE = new Set(['command', 'button', 'tool', 'source', 'guard']);
const ROUNDS = 5;
/** How much a mod may keep with one reply (mod.state), as JSON. */
export const MAX_STATE = 20_000;
/** What still works while a guard is broken: looking at mods, and the install screen – so it can be mended. */
const MENDING = new Set(['list_mods', 'read_mod', 'save_mod']);

const CREDENTIALS = /^(authorization|cookie|proxy-authorization)$/i;
const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};
let goStream = null;
/** On the phone: does the host resolve to a private address? (GoStream.checkPublic, the check fetch_url makes) */
const nativePublic = (url) => (goStream ||= registerPlugin('GoStream')).checkPublic({ url });
async function sendOnce(url, method, headers, body) {
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.request({ url, method, headers, data: body, responseType: 'text', connectTimeout: 15000, readTimeout: 20000, disableRedirects: true });
    return { status: r.status, headers: r.headers || {}, text: typeof r.data === 'string' ? r.data : JSON.stringify(r.data) };
  }
  const r = await fetch(url, { method, headers, body, credentials: 'omit', redirect: 'manual' });
  // the browser does not say where a redirect goes (an opaque answer), so it cannot be checked – and is not followed
  if (r.type === 'opaqueredirect') throw new Error(`${url} redirects, and the browser does not say where to – not followed`);
  return { status: r.status, headers: Object.fromEntries(r.headers), text: await r.text() };
}

/**
 * A mod's request. Redirects are followed here, one hop at a time (decision 273): each hop must be https, not a local
 * address (and, on the phone, not resolve to one) and on a host the mod's net: permission covers – CapacitorHttp
 * following them itself let a permitted host send the request on anywhere, a private address included. A hop to
 * another origin drops Authorization, Cookie and Proxy-Authorization. Exported for testing (send, isPublic: stand-ins).
 */
export async function modFetch(url, opts = {}, { allowed = () => true, send = sendOnce, isPublic = Capacitor.isNativePlatform() ? nativePublic : null } = {}) {
  let method = String(opts.method || 'GET').toUpperCase();
  let headers = Object.fromEntries(Object.entries(opts.headers || {}).map(([k, v]) => [String(k), String(v)]));
  let body = opts.body == null ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  let hop = String(url);
  for (let hops = 0; ; hops++) {
    const why = unsafe(hop);
    if (why) throw new Error(hops ? `${url} redirects to ${hop}, which is not opened (${why})` : `Won't open that address (${why})`);
    if (!/^https:\/\//i.test(hop)) throw new Error(hops ? `${url} redirects to ${hop} – only https:// addresses are opened` : 'Only https:// addresses');
    const host = hostOf(hop);
    if (!allowed(host)) throw new Error(hops ? `${url} redirects to ${host}, which this mod may not connect to (it must list "net:${host}" in its permissions)` : `This mod may not connect to ${host || 'that address'} (it must list "net:${host}" in its permissions)`);
    if (isPublic)
      try {
        await isPublic(hop);
      } catch (e) {
        throw new Error(`Won't open ${host}: ${String(e?.message || e).replace(/^Error:\s*/, '') || 'it is on a private network'}`);
      }
    const r = await send(hop, method, headers, body);
    const loc = r.status >= 300 && r.status < 400 ? Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === 'location')?.[1] : null;
    if (!loc) {
      let text = String(r.text ?? '');
      if (text.length > 2_000_000) text = text.slice(0, 2_000_000);
      return { status: r.status, ok: r.status >= 200 && r.status < 300, body: text };
    }
    if (hops >= 5) throw new Error(`${url} redirects too many times`);
    let next;
    try {
      next = new URL(String(loc), hop).href;
    } catch {
      throw new Error(`${hop} redirects to an address that is not valid`);
    }
    if (new URL(next).origin !== new URL(hop).origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !CREDENTIALS.test(k)));
    // 307 and 308 repeat the request as it was; 301, 302 and 303 become a plain GET, as browsers do
    if (r.status !== 307 && r.status !== 308) {
      method = 'GET';
      body = undefined;
      headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'content-type'));
    }
    hop = next;
  }
}

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
/** A mistake in the mod's grammar, or ''. Only compiled here, never run: in the frame such a script says nothing at all. */
export function syntaxError(code) {
  try {
    new AsyncFunction(code);
    return '';
  } catch (e) {
    return e instanceof SyntaxError ? `The code has a syntax error: ${e.message}` : ''; // (not allowed to compile here: the frame decides)
  }
}

/**
 * Where that mistake is: { line, text }, or null. The compiler above does not say, a page's error event does – so the code
 * is handed to a closed frame that cannot run it: a mistake anywhere stops the whole script, and should there be none
 * after all, the first word in it is a throw.
 */
export function syntaxPlace(code) {
  return new Promise((resolve) => {
    let f = null;
    const done = (v) => {
      clearTimeout(t);
      window.removeEventListener('message', heard);
      f?.remove();
      resolve(v);
    };
    const key = 's' + Math.random().toString(36).slice(2);
    const lines = String(code).split('\n');
    const heard = (e) => {
      if (!f || e.source !== f.contentWindow || e.data?.key !== key) return;
      const line = Number(e.data.line) - 1;
      done(line >= 1 && line <= lines.length ? { line, text: lines[line - 1].trim().slice(0, 160) } : null);
    };
    const t = setTimeout(() => done(null), 1500);
    window.addEventListener('message', heard);
    try {
      f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.setAttribute('aria-hidden', 'true');
      f.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
      // (all on one line: the code starts on the second)
      const first = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'"></head><body><script>addEventListener('error', (e) => { e.preventDefault(); parent.postMessage({ key: '${key}', line: e.lineno }, '*'); });</script>`;
      f.srcdoc = `${first}<script>throw 0; (async () => {\n${String(code).replace(/<\/script/gi, '<\\/script')}\n});</script></body></html>`;
      document.body.append(f);
    } catch {
      done(null);
    }
  });
}
const placeText = (p) => (p?.line ? ` (main.js line ${p.line}: ${p.text})` : '');

const plainData = (v, deep = 0) => {
  if (v == null || typeof v !== 'object') return true;
  const k = Object.prototype.toString.call(v);
  if (k === '[object Date]') return true;
  if ((k !== '[object Object]' && k !== '[object Array]') || deep > 40) return false;
  return Object.values(v).every((x) => plainData(x, deep + 1));
};

export class ModInstance {
  constructor(manifest, code, host) {
    this.manifest = manifest;
    this.code = code;
    this.host = host;
    this.token = 'm' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    this.pending = new Map();
    this.rounds = new Map(); // panel → how many of its last drawings missed a change (see ownPanels)
    this.seq = 0;
    this.ready = false;
    this.error = '';
    this.tools = [];
    this.commands = [];
    this.hooks = [];
    this.sources = [];
    this.panels = [];
    this.buttons = [];
    this.blocks = [];
    this.services = [];
    this.status = '';
    this.logs = [];
    this.channel = null;
  }

  start() {
    const wrong = syntaxError(this.code);
    if (wrong)
      return syntaxPlace(this.code).then((p) => {
        const error = wrong + placeText(p);
        if (!this.stopped) this.fail(error);
        return { ok: false, error };
      });
    return new Promise((resolve) => {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts'); // no same-origin, no popups, no forms, no top navigation
      f.setAttribute('aria-hidden', 'true');
      f.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
      this.frame = f;
      this.resolveStart = resolve;
      // the frame's own page gets a MessagePort; window messages are not listened to (decision 273)
      this.channel = frameChannel(f, { tag: '__mod', token: this.token, onMessage: (m) => this.handle(m), onLeft: () => this.left() });
      this.startTimer = setTimeout(() => this.fail('The mod did not finish starting within 6 seconds'), 6000);
      this.host.mark?.(this.manifest.id, 'start');
      f.srcdoc = framed(modDocument(this.token, this.manifest, this.code, this.has('share') ? this.host.services?.() || {} : {}));
      document.body.append(f);
    });
  }
  fail(msg) {
    this.host.unmark?.(this.manifest.id, 'start');
    this.error = msg;
    this.ready = false;
    clearTimeout(this.startTimer);
    this.resolveStart?.({ ok: false, error: msg });
    this.resolveStart = null;
    this.host.changed();
    this.host.relink?.();
  }
  /** The mod's frame loaded another page (decision 273): it is not the mod any more, so it is stopped. */
  left() {
    this.fail('The mod loaded another page into its frame, so it was stopped (a mod runs only in its own page)');
    this.stop();
  }
  stop() {
    this.stopped = true;
    this.host.unmark?.(this.manifest.id, 'start');
    this.resolveStart?.({ ok: false, error: 'The mod was stopped' });
    this.resolveStart = null;
    this.channel?.close();
    clearTimeout(this.startTimer);
    for (const p of this.pending.values()) p.reject(new Error('The mod was stopped'));
    this.pending.clear();
    this.frame?.remove();
    this.ready = false;
  }
  post(m) {
    this.channel?.post({ __host: this.token, ...m });
  }
  /** A line in the mod's log (Mods screen), with the time. */
  note(text) {
    this.logs.push(`${new Date().toTimeString().slice(0, 8)} ${String(text).slice(0, 500)}`);
    this.noted = (this.noted || 0) + 1;
    if (this.logs.length > 200) this.logs.shift();
    this.host.logged?.(this.manifest?.id);
  }
  /** A line of its code, as said in its log and to the assistant that wrote it: " (main.js line 12: …)". */
  place(at) {
    const n = Number(at) || 0;
    const text = n > 0 ? this.code.split('\n')[n - 1]?.trim().slice(0, 160) : '';
    return text ? placeText({ line: n, text }) : '';
  }
  has(p) {
    return this.manifest.permissions.includes(p);
  }
  async handle(m) {
    if (!m || m.__mod !== this.token) return;
    switch (m.type) {
      case 'ready':
        clearTimeout(this.startTimer);
        this.host.unmark?.(this.manifest.id, 'start');
        try {
          Object.assign(this, allowedParts(m, (p) => this.has(p)));
        } catch (e) {
          this.fail(`What it registered cannot be read: ${e.message}`);
          this.stop();
          break;
        }
        this.ready = true;
        this.resolveStart?.({ ok: true, tools: this.tools.length, commands: this.commands.length, hooks: this.hooks });
        this.resolveStart = null;
        this.host.guardSeen?.(this);
        this.host.changed();
        this.host.relink?.();
        break;
      case 'parts': // added or taken away while it runs (decision 583)
        if (!this.ready) break;
        Object.assign(this, allowedParts(m, (p) => this.has(p)));
        this.host.guardSeen?.(this);
        this.host.changed();
        this.host.relink?.();
        break;
      case 'emit':
        if (this.has('share')) this.host.emit(this, String(m.event || ''), m.data);
        break;
      case 'refresh':
        this.host.refresh?.(this.manifest.id, String(m.name || ''));
        break;
      case 'error':
        this.fail((m.error || 'The mod failed to start') + this.place(m.at));
        break;
      case 'status':
        this.status = m.text || '';
        // only its chip is drawn again: a status can change all the time, and with all of it the Mods list was redrawn
        // under what you were typing in a mod's settings (decision 605)
        (this.host.statusChanged || this.host.changed).call(this.host);
        break;
      case 'toast':
        // six in ten seconds: the screen stays yours (decision 650)
        this.toasts = (this.toasts || []).filter((t) => Date.now() - t < 10000);
        if (this.toasts.length >= 6) {
          this.note(`not shown, too many at once: ${m.text}`);
          break;
        }
        this.toasts.push(Date.now());
        this.host.toast(`${this.manifest.name}: ${m.text}`);
        break;
      case 'log':
        this.note(String(m.text) + this.place(m.at));
        break;
      case 'result': {
        this.host.unmark?.(this.manifest.id, 'call'); // it answered: what freezes from here is not its doing
        const p = this.pending.get(m.id);
        if (p) {
          this.pending.delete(m.id);
          if (p.kind === 'panel' && !p.missed) this.rounds.delete(p.name);
          if (m.ok) p.resolve(m.value);
          else {
            const e = new Error(m.error || 'failed');
            e.place = this.place(m.at); // for the log, and for the assistant that wrote it: not for a pop-up
            if (e.place) this.note(`${p.what}: ${e.message}${e.place}`);
            p.reject(e);
          }
        }
        break;
      }
      case 'settings': // sent at once, so a mod may read one while it starts
        this.options = cleanModSettings(m.list);
        if (this.ready) this.host.changed();
        break;
      case 'theme':
        if (!this.has('theme')) break;
        this.theme = themeCss(m.theme);
        this.themeOff = themeRefused(m.theme);
        this.themeSaid = themeSaid(m.theme);
        this.themeSides = ['dark', 'light'].filter((s) => themeCss({ [s]: m.theme?.[s] }));
        for (const t of this.themeOff) this.note(`mod.theme: ${t}`);
        if (this.ready) this.host.changed();
        break;
      case 'setting':
      case 'ask':
      case 'app':
      case 'service':
      case 'state.get':
      case 'state.set':
      case 'dialog':
      case 'storage.get':
      case 'storage.set':
      case 'storage.remove':
      case 'fetch':
        this.reply(m);
        break;
    }
  }
  async reply(m) {
    try {
      let value;
      if (m.type === 'fetch') {
        value = await modFetch(m.url, m.opts || {}, { allowed: (host) => this.has('net:*') || this.manifest.permissions.some((p) => p.toLowerCase() === 'net:' + host) });
      } else if (m.type === 'setting') {
        const s = this.options?.find((x) => x.key === m.k);
        if (!s) throw new Error(`This mod has no setting "${m.k}"`);
        value = this.host.setting(this.manifest.id, s);
      } else if (m.type === 'ask') {
        if (!this.has('model')) throw new Error('No model permission');
        value = await this.host.askModel(this.manifest, String(m.prompt || ''), String(m.system || ''));
      } else if (m.type === 'service') {
        value = await this.host.callService(this, String(m.name || ''), String(m.fn || ''), Array.isArray(m.args) ? m.args : []);
      } else if (m.type === 'app') {
        const what = String(m.what || '');
        const perm = { 'chat.info': 'chat', 'chat.messages': 'chat', 'chat.insert': 'send', 'chat.send': 'send', 'rp.get': 'roleplay', 'rp.scene': 'roleplay', 'rp.note': 'roleplay' }[what];
        if (!perm || !this.has(perm)) throw new Error(`No ${perm || what} permission`);
        value = await this.host.appCall(this.manifest, what, m.args, m.at);
      } else if (m.type === 'dialog') {
        value = await this.dialog(m);
      } else if (m.type === 'state.get' || m.type === 'state.set') {
        if (!this.has('storage')) throw new Error('No storage permission');
        this.usesState = true;
        value = await this.host.appCall(this.manifest, m.type, m.v, m.at, m.type === 'state.set' ? this.ownPanels(m.by) : []);
      } else {
        if (!this.has('storage')) throw new Error('No storage permission');
        const data = this.host.data(this.manifest.id);
        if (m.type === 'storage.get') value = Object.hasOwn(data, m.k) ? data[m.k] : null;
        else if (m.type === 'storage.set') {
          // plain data only (decision 650): what is in a Map or a Blob was not counted, and gone in a backup
          if (!plainData(m.v)) throw new Error('mod.storage keeps texts, numbers, lists and plain objects – not a Map, a Set or a Blob');
          const next = { ...data, [m.k]: m.v };
          if (JSON.stringify(next).length > 256_000) throw new Error('Storage is full (256 KB per mod)');
          this.host.setData(this.manifest.id, next);
          value = true;
        } else {
          const next = { ...data };
          delete next[m.k];
          this.host.setData(this.manifest.id, next);
          value = true;
        }
      }
      this.post({ type: 'reply', id: m.id, ok: true, value });
    } catch (err) {
      this.post({ type: 'reply', id: m.id, ok: false, error: String(err.message || err) });
    }
  }
  /** mod.confirm and mod.choose: only while something you started is running; its time does not run out meanwhile. */
  async dialog(m) {
    if (![...this.pending.values()].some((p) => p.tap)) throw new Error('mod.confirm and mod.choose work only while a button, a command or a tap in a panel is being answered');
    if (this.asking) throw new Error('One question at a time');
    const list = Array.isArray(m.options) ? m.options.filter((o) => o?.label) : null;
    if (list && !list.length) throw new Error('mod.choose needs a list of options');
    if (!String(m.text || '').trim()) throw new Error('mod.confirm and mod.choose need a text');
    this.asking = true;
    for (const p of this.pending.values()) p.hold();
    try {
      return await this.host.dialog(this.manifest, { text: String(m.text).slice(0, 600), yes: String(m.yes || ''), no: String(m.no || ''), ...(list ? { options: list.slice(0, 30) } : {}) });
    } finally {
      this.asking = false;
      for (const p of this.pending.values()) p.go();
    }
  }
  /**
   * mod.state was set by this call of the mod (null: none, a timer of its own) → the panels that are not drawn again for
   * it. A panel answering a call of its page never is: the answer would not arrive, and what is typed there would be
   * lost. One that is only being drawn is, when the change clearly comes from elsewhere: it may have read the value from
   * before (and that drawing takes the place of a page you tapped anyway). After all else – a drawing, what a drawing can
   * set off (its page's first call, stateChanged, a service, another mod's event) or something unknown – every panel at
   * work is left out, or a panel that sets the value in its drawing would go round for ever.
   */
  ownPanels(by) {
    const busy = [...this.pending.values()].filter((p) => p.kind === 'panel' || p.kind === 'panelMessage');
    const elsewhere = !by || ELSEWHERE.has(by.kind) || (by.kind === 'panelMessage' && by.tap) || (by.kind === 'hook' && by.name !== 'stateChanged' && !by.name.startsWith('mod:'));
    const again = new Set();
    // by can name the wrong call (after a wait the app cannot follow): so only a few times in a row
    if (elsewhere) for (const p of busy) if (p.kind === 'panel' && p.round < ROUNDS) (p.missed = true), again.add(p.name);
    for (const n of again) this.rounds.set(n, 1 + Math.min(...busy.filter((p) => p.kind === 'panel' && p.name === n).map((p) => p.round)));
    return busy.map((p) => p.name).filter((n) => !again.has(n));
  }
  /** tap: something you tapped or typed yourself (see dialog). */
  invoke(kind, name, payload, timeout, { tap = false } = {}) {
    if (!this.ready) return Promise.reject(new Error(this.error || 'The mod is not running'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      let t = null;
      const run = () => {
        t = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`${this.manifest.name} took too long (${Math.round(timeout / 1000)} s)`));
        }, timeout);
      };
      run();
      const p = { kind, name, what: `${kind} ${name}`, tap, round: (kind === 'panel' && this.rounds.get(name)) || 0, hold: () => clearTimeout(t), go: () => this.pending.has(id) && run(), resolve: (v) => (clearTimeout(t), resolve(v)), reject: (e) => (clearTimeout(t), reject(e)) };
      this.pending.set(id, p);
      this.host.mark?.(this.manifest.id, 'call');
      this.post({ type: 'invoke', id, kind, name, tap, ...payload });
    });
  }
}

/**
 * Where on screen each part of a running mod is, one line each (decision 582): for the assistant that installed it, and
 * the Mods screen. An assistant that is not told guesses, and sends the user to a menu that is not there.
 */
export function whereParts(inst) {
  const names = (l, f = (x) => x.label || x.name) => l.map(f).join(', ');
  const btn = (b) => `${b.icon ? b.icon + ' ' : ''}${b.label || b.name}`;
  const at = (place) => (inst.buttons || []).filter((b) => b.place === place);
  const under = at('message');
  const sides = new Set(under.map((b) => b.on || ''));
  const out = [];
  if (at('box').length) out.push(`Button beside the message box (the row of chips under it): ${names(at('box'), btn)}`);
  if (under.length) out.push(`Button under ${sides.size === 1 && sides.has('assistant') ? "each of the assistant's messages" : sides.size === 1 && sides.has('user') ? "each of the user's messages" : 'each message'}: ${names(under, btn)}`);
  const cmds = (inst.commands || []).filter((c) => !OWN_COMMANDS.has(c.name));
  const taken = (inst.commands || []).filter((c) => OWN_COMMANDS.has(c.name));
  if (cmds.length) out.push(`Typed in the message box, also in its “/” menu: ${names(cmds, (c) => '/' + c.name)}`);
  if (taken.length) out.push(`Not used, because the app has its own command of that name (give it another): ${names(taken, (c) => '/' + c.name)}`);
  if (inst.panels?.length) out.push(`Page at the chat's ⋮ › More › Mod panels: ${names(inst.panels, btn)}`);
  const pinned = (inst.panels || []).filter((p) => p.pin);
  if (pinned.length) out.push(`Also always on screen, in a strip above the message box: ${names(pinned, btn)}`);
  if (at('menu').length) out.push(`Item in the chat's ⋮ menu: ${names(at('menu'), btn)}`);
  if (inst.blocks?.length) out.push(`Draws code blocks in messages: ${names(inst.blocks, (b) => '\`\`\`' + b.name)}`);
  if (inst.services?.length) out.push(`Offered to other mods: ${names(inst.services, (x) => `${x.name} (${x.fns.join(', ')})`)}`);
  if (inst.status) out.push(`Status chip under the message box: ${inst.status}`);
  if (inst.tools?.length) out.push(`Tool for the assistant, in chats with 🛠 Tools on (nothing on screen): ${names(inst.tools)}`);
  if (inst.sources?.length) out.push(`Asked with every web search: ${names(inst.sources)}`);
  if (inst.theme) out.push(...inst.themeSaid);
  if (inst.themeOff?.length) out.push(`Colours not used: ${inst.themeOff.join('; ')}`);
  if (inst.options?.length) out.push(`Its own settings: Settings › Tools & agent › Mods, tap the mod's name: ${names(inst.options)}`);
  const quiet = (inst.hooks || []).filter((h) => h !== 'settingsChanged');
  if (inst.guard) out.push('Checks every tool call the assistant makes before it runs (nothing on screen until it refuses one or has you asked)');
  if (quiet.length) out.push(`Works by itself, nothing to tap: ${quiet.join(', ')}`);
  return out;
}

/** All running mods + what the app asks of them. */
export class ModHost {
  constructor({ marks = null, getSettings, save, toast, onChange, onStatus = onChange, ask = null, app = null, onRefresh = null, onLog = null, dialog = null }) {
    this.marks = marks;
    this.askYou = dialog;
    this.saidAt = new Map(); // mod id|what → when a failure was last shown
    this.app = app;
    this.refresh = onRefresh;
    this.logged = onLog;
    this.sent = new Map(); // mod id → when it sent a message by itself in the last hour
    this.waiting = new Map(); // mod id → the services it waits for (decision 583)
    this.told = '';
    this.ask = ask;
    this.asked = new Map(); // mod id → when it asked a model in the last hour
    this.getSettings = getSettings;
    this.save = save;
    this.toast = toast;
    this.onChange = onChange;
    this.onStatus = onStatus;
    this.running = new Map();
  }
  changed() {
    this.onChange?.();
  }
  statusChanged() {
    this.onStatus?.();
  }
  list() {
    return this.getSettings().mods || [];
  }
  data(id) {
    const all = this.getSettings().modData || {};
    return (Object.hasOwn(all, id) && all[id]) || {};
  }
  /** Which mods check tool calls is kept with them: one that does and is not running must not be passed by (decision 633). */
  guardSeen(inst) {
    const rec = this.list().find((r) => r.id === inst.manifest.id);
    if (!rec || !!rec.guards === !!inst.guard) return;
    if (inst.guard) rec.guards = true;
    else delete rec.guards;
    this.save();
  }
  async dialog(manifest, q) {
    if (!this.askYou) throw new Error('Not available here');
    return this.askYou(manifest, q);
  }
  /** A hook that failed was skipped: said, but not at every call. */
  failed(inst, what, e) {
    if (!e.place) inst.note?.(`${what}: ${e.message}`);
    const key = `${inst.manifest.id}|${what}`;
    if (Date.now() - (this.saidAt.get(key) || 0) < 60000) return;
    this.saidAt.set(key, Date.now());
    this.toast(`${inst.manifest.name}: ${e.message}`);
  }
  /** What a handler is told about where it is; the chat's title only for a mod that may read chats. */
  about(inst, about) {
    if (!about) return {};
    const { title, ...chat } = about.chat || {};
    return { ...about, chat: ['chat', 'request', 'edit'].some((p) => inst.has(p)) ? { ...chat, title: title || '' } : chat };
  }
  setData(id, v) {
    const s = this.getSettings();
    (s.modData ||= {})[id] = v;
    this.save();
  }
  /** The value of one of a mod's own settings (state.settings.modPrefs: beside its storage, which it writes itself). */
  setting(id, s) {
    return modSettingValue(s, (this.getSettings().modPrefs || {})[id]?.[s.key]);
  }
  setSetting(id, s, v) {
    const all = (this.getSettings().modPrefs ||= {});
    all[id] = { ...all[id], [s.key]: modSettingValue(s, v) };
    this.save();
    const inst = this.running.get(id);
    if (inst?.ready && inst.hooks.includes('settingsChanged')) inst.invoke('hook', 'settingsChanged', { payload: { key: s.key, value: all[id][s.key] } }, TIMEOUT.hook).catch((e) => inst.note?.('settingsChanged: ' + e.message));
  }
  /** mod.ask: one prompt to a model, for a mod with the "model" permission. */
  async askModel(manifest, prompt, system) {
    if (!this.ask) throw new Error('Not available here');
    if (!prompt.trim()) throw new Error('mod.ask needs a prompt');
    if (prompt.length + system.length > 40000) throw new Error('The prompt is too long (limit 40,000 characters)');
    this.hourly(this.asked, manifest.id, 'This mod asked a model 30 times in the last hour – that is the limit');
    return this.ask(prompt, system, manifest);
  }
  hourly(map, id, why) {
    const now = Date.now();
    const seen = (map.get(id) || []).filter((t) => now - t < 3600e3);
    if (seen.length >= 30) throw new Error(why);
    map.set(id, [...seen, now]);
  }
  /** mod.chat and mod.roleplay: the app's side is app/mods-ui.js. */
  async appCall(manifest, what, args, at, own = []) {
    if (!this.app) throw new Error('Not available here');
    if (what === 'chat.send') this.hourly(this.sent, manifest.id, 'This mod sent 30 messages in the last hour – that is the limit');
    return this.app(manifest, what, args, at, own);
  }
  // --- mods working together (decision 583; the idea is Cordis's: services, and plugins that wait for them) ---
  /** The running mods in the order of the list (the user can move one up): the order hooks run in. */
  insts() {
    const at = new Map(this.list().map((r, i) => [r.id, i]));
    return [...this.running.entries()].sort((a, b) => (at.get(a[0]) ?? 1e9) - (at.get(b[0]) ?? 1e9)).map(([, i]) => i);
  }
  /** Is the mod meant for this kind of chat? (rec.where, set by the user: '' everywhere, 'chat', 'rp') rp undefined: not about a chat. */
  fits(inst, rp) {
    if (rp === undefined) return true;
    const w = this.list().find((r) => r.id === inst.manifest.id)?.where;
    return !w || (w === 'rp') === !!rp;
  }
  live(rp) {
    return this.insts().filter((i) => i.ready && this.fits(i, rp));
  }
  provider(name) {
    return this.insts().find((i) => i.ready && (i.services || []).some((s) => s.name === name));
  }
  /** { name: { fns, by } } – by changes when another mod, or the same one started again, offers it. */
  services() {
    const out = {};
    for (const i of this.insts()) if (i.ready) for (const s of i.services || []) out[s.name] ||= { fns: s.fns, by: i.token };
    return out;
  }
  missing(rec) {
    const have = this.services();
    return (rec.requires || []).filter((n) => !have[n]);
  }
  /** After any change: mods that lost a service they require stop and wait, those whose services are there start, the rest are told. */
  relink() {
    if (this.linking) return;
    this.linking = true;
    try {
      for (let again = true; again; ) {
        again = false;
        for (const rec of this.list()) {
          if (!rec.requires?.length || rec.enabled === false || !this.running.has(rec.id)) continue;
          const miss = this.missing(rec);
          if (!miss.length) continue;
          this.stopOne(rec.id);
          this.waiting.set(rec.id, miss);
          again = true;
        }
      }
      for (const [id] of [...this.waiting]) {
        const rec = this.list().find((r) => r.id === id);
        if (!rec || rec.enabled === false) this.waiting.delete(id);
        else if (!this.missing(rec).length) this.startOne(rec);
        else this.waiting.set(id, this.missing(rec));
      }
    } finally {
      this.linking = false;
    }
    const now = this.services();
    const mark = JSON.stringify(now);
    if (mark === this.told) return;
    this.told = mark;
    for (const i of this.running.values()) if (i.has('share')) i.post({ type: 'services', services: now });
  }
  async callService(from, name, fn, args) {
    if (!from.has('share')) throw new Error('No share permission');
    const inst = this.provider(name);
    if (!inst || !inst.services.find((s) => s.name === name).fns.includes(fn)) throw new Error(`No mod offers ${name}.${fn} right now`);
    inst.busy = (inst.busy || 0) + 1;
    try {
      if (inst.busy > 50) throw new Error(`${inst.manifest.name} is asked too much at once`); // two mods calling each other in a circle
      return await inst.invoke('service', name, { args: { fn, args } }, TIMEOUT.tool);
    } finally {
      inst.busy--;
    }
  }
  emit(from, event, data) {
    for (const i of this.insts()) if (i !== from && i.ready && i.hooks.includes('mod:' + event)) i.invoke('hook', 'mod:' + event, { payload: { from: from.manifest.id, data } }, TIMEOUT.tool).catch((e) => i.note(`mod:${event}: ${e.message}`));
  }
  // --- code blocks of a mod's own kind ---
  blockNames(rp) {
    return new Set(this.live(rp).flatMap((i) => (i.blocks || []).map((b) => b.name)));
  }
  blockHints(rp) {
    return this.live(rp).flatMap((i) => (i.blocks || []).filter((b) => b.hint).map((b) => `\`\`\`${b.name}: ${b.hint}`));
  }
  async renderBlock(name, text, rp) {
    const inst = this.live(rp).find((i) => (i.blocks || []).some((b) => b.name === name));
    if (!inst) return null;
    return pageOf(await inst.invoke('block', name, { args: String(text).slice(0, 50000) }, TIMEOUT.block));
  }
  themeCss() {
    return [...this.running.values()].filter((i) => i.ready && i.theme).map((i) => i.theme).join('\n');
  }
  buttonList(place, rp) {
    const out = [];
    for (const inst of this.live(rp)) for (const b of inst.buttons || []) if (b.place === place) out.push({ ...b, id: inst.manifest.id, mod: inst.manifest.name });
    return out;
  }
  async pressButton(id, name, ctx, about) {
    const inst = this.running.get(id);
    if (!inst?.ready) throw new Error('That mod is not running');
    return inst.invoke('button', name, { args: inst.has('chat') ? ctx : {}, ctx: this.about(inst, about) }, TIMEOUT.button, { tap: true });
  }
  async panelMessage(id, name, data, about, tap = false) {
    const inst = this.running.get(id);
    if (!inst?.ready) throw new Error('That mod is not running');
    return inst.invoke('panelMessage', name, { args: data, ctx: this.about(inst, about) }, TIMEOUT.button, { tap });
  }
  /** Noted before a mod's code runs, taken back when it answered (or a moment later, for a call): what is left was a freeze. */
  mark(id, kind) {
    if (!this.marks) return;
    this.marks.add(kind, id);
    if (kind === 'call') setTimeout(() => this.marks.drop(kind, id), 1500);
  }
  unmark(id, kind) {
    this.marks?.drop(kind, id);
  }
  async startAll() {
    // (one installed in the first moments runs already)
    // decision 650: a mod with an endless loop stood in the app's own way at every start, before it could be switched off.
    // Who was starting (or at work) when the app froze is off; of several, each is started alone, after the others.
    const { start = [], call = [] } = this.marks?.take() || {};
    const bad = new Set([...call, ...(start.length === 1 ? start : [])]);
    const froze = this.list().filter((m) => m.enabled !== false && bad.has(m.id));
    for (const m of froze) m.enabled = false;
    if (froze.length) {
      this.save();
      this.toast(`${froze.map((m) => m.name).join(', ')} did not let the app go on last time, so it is off now (🧩 Mods)`);
    }
    const due = this.list().filter((m) => m.enabled !== false && !this.running.has(m.id));
    await Promise.all(due.filter((m) => !start.includes(m.id)).map((m) => this.startOne(m)));
    for (const m of due.filter((x) => start.includes(x.id))) if (!this.running.has(m.id)) await this.startOne(m);
    this.started = true; // from here on, a mod that is not there was not just late
  }
  async startOne(rec) {
    this.stopOne(rec.id, true);
    this.waiting.delete(rec.id);
    const miss = this.missing(rec);
    if (miss.length) {
      this.waiting.set(rec.id, miss);
      this.changed();
      this.relink();
      return { ok: true, waiting: miss };
    }
    const inst = new ModInstance({ id: rec.id, name: rec.name, version: rec.version, permissions: rec.permissions || [] }, rec.code, this);
    this.running.set(rec.id, inst);
    return inst.start();
  }
  /** again: it is started right after, so the others hear of its services once it is back. */
  stopOne(id, again = false) {
    const had = this.running.get(id);
    had?.stop();
    this.running.delete(id);
    this.waiting.delete(id);
    this.changed();
    if (!again && had) this.relink();
  }
  instance(id) {
    return this.running.get(id);
  }
  // --- what the app uses ---
  toolDefs(rp) {
    const out = [];
    for (const inst of this.live(rp)) {
      for (const t of inst.tools) out.push({ type: 'function', function: { name: toolName(inst.manifest.id, t.name), description: `[mod: ${inst.manifest.name}] ${t.description}`.slice(0, 900), parameters: t.parameters } });
    }
    return out;
  }
  /** Search sources that mods added: asked alongside the built-in engines whenever the assistant uses web_search. */
  searchSources(rp) {
    const out = [];
    for (const inst of this.live(rp)) for (const s of inst.sources || []) out.push({ mod: inst.manifest.name, name: s.name, inst });
    return out;
  }
  /** → [{ source: 'Mod · name', results: [{title, url, snippet}] , error? }] (a failing source never breaks the search) */
  async runSearchSources(query, opts = {}) {
    const list = this.searchSources(opts.rp);
    return Promise.all(
      list.map(async (s) => {
        const label = `${s.mod} · ${s.name}`;
        try {
          const raw = await s.inst.invoke('source', s.name, { args: { query, opts } }, TIMEOUT.tool);
          const results = (Array.isArray(raw) ? raw : raw?.results || [])
            .map((r) => ({ title: String(r?.title || '').slice(0, 200), url: String(r?.url || '').slice(0, 500), snippet: String(r?.snippet || r?.text || '').slice(0, 500) }))
            .filter((r) => r.title || r.snippet)
            .slice(0, opts.max || 8);
          return { source: label, results };
        } catch (e) {
          return { source: label, results: [], error: String(e.message || e) };
        }
      }),
    );
  }
  async callTool(fullName, args, ctx = {}, about = null) {
    for (const inst of this.running.values()) {
      const t = inst.tools.find((x) => toolName(inst.manifest.id, x.name) === fullName);
      if (t) return stringify(await inst.invoke('tool', t.name, { args, ctx: { ...this.about(inst, about), ...ctx } }, TIMEOUT.tool));
    }
    throw new Error(`No mod tool called ${fullName}`);
  }
  commands(rp) {
    const out = [];
    for (const inst of this.live(rp)) for (const c of inst.commands) if (!OWN_COMMANDS.has(c.name)) out.push({ cmd: c.name, title: `${c.description || c.name} · ${inst.manifest.name}`, mod: inst.manifest.id });
    return out;
  }
  async runCommand(cmd, args, ctx = {}, about = null) {
    for (const inst of this.live(ctx.rp)) {
      if (!OWN_COMMANDS.has(cmd) && inst.commands.some((c) => c.name === cmd)) {
        const r = await inst.invoke('command', cmd, { args, ctx: { ...this.about(inst, about), ...ctx } }, TIMEOUT.command, { tap: true });
        return r && typeof r === 'object' && r.open ? { ...r, mod: inst.manifest.id } : r;
      }
    }
    return undefined;
  }
  chips(rp) {
    return this.live(rp).filter((i) => i.status).map((i) => ({ id: i.manifest.id, name: i.manifest.name, text: i.status }));
  }
  /** Run a hook through every mod that registered it, one after another. A slow or failing mod is skipped. */
  async runHook(event, payload, rp, about = null) {
    let cur = payload;
    for (const inst of this.live(rp)) {
      if (!inst.hooks.includes(event)) continue;
      try {
        const r = await inst.invoke('hook', event, { payload: cur, ctx: this.about(inst, about) }, TIMEOUT.hook);
        if (r != null && event === 'userMessage' && typeof r === 'string') cur = r;
        else if (event === 'editReply' && typeof r === 'string' && r.trim()) cur = { ...cur, content: r.slice(0, 200000) };
      } catch (e) {
        this.failed(inst, event, e);
      }
    }
    return cur;
  }
  /** News for one mod alone (stateChanged). */
  tell(inst, event, payload, about) {
    inst.invoke('hook', event, { payload, ctx: this.about(inst, about) }, TIMEOUT.hook).catch((e) => this.failed(inst, event, e));
  }
  /** Let mods with the "request" permission adjust the prompt just before it is sent. */
  async beforeRequest(messages, info, rp, about = null) {
    let cur = messages;
    for (const inst of this.live(rp)) {
      if (!inst.hooks.includes('beforeRequest')) continue;
      try {
        cur = applyRequestEdit(cur, await inst.invoke('hook', 'beforeRequest', { payload: requestView(cur, info), ctx: this.about(inst, about) }, TIMEOUT.hook));
      } catch (e) {
        this.failed(inst, 'beforeRequest', e);
      }
    }
    return cur;
  }
  /** Panels mods added: [{ mod, name, description, icon, id }] */
  panelList(rp) {
    const out = [];
    for (const inst of this.live(rp)) for (const p of inst.panels || []) out.push({ id: inst.manifest.id, mod: inst.manifest.name, ...p });
    return out;
  }
  async renderPanel(id, name, about = null) {
    const inst = this.running.get(id);
    if (!inst?.ready) throw new Error('That mod is not running');
    const v = await inst.invoke('panel', name, { ctx: this.about(inst, about) }, TIMEOUT.tool);
    return pageOf(v);
  }
  /**
   * The guards (mod.guard, decision 633), asked where the app checks every call – the assistant's own, a helper's, the
   * side chat's, a script's, an agent's. They can only refuse a call or have you asked, never let through what your own
   * rules stop. A guard that fails, is too slow or is not running refuses: a lock that opens when it breaks is none.
   * → { block, mod } | { asks: [{ mod, id, text, key }] } | null
   */
  async guard(name, args, rp, about = null) {
    const asks = [];
    for (const rec of this.list()) {
      if (rec.enabled === false) continue;
      let inst = this.running.get(rec.id);
      if (!rec.guards && !inst?.guard && !(inst?.resolveStart && (rec.permissions || []).includes('toolhook'))) continue;
      if (rp !== undefined && rec.where && (rec.where === 'rp') !== !!rp) continue;
      const mend = MENDING.has(name);
      if (!inst?.ready && !mend) inst = await this.whenReady(rec.id);
      if (inst?.ready && !inst.guard) continue; // it has none any more
      if (!inst?.ready) {
        if (mend || !rec.guards) continue; // (one that never ran is not known to be a guard)
        const why = this.waiting.has(rec.id) ? `it waits for another mod (${this.waiting.get(rec.id).join(', ')})` : inst?.error || 'it did not start';
        return { mod: rec.name, block: `the mod “${rec.name}” checks tool calls and is not running (${why.slice(0, 300)}), so nothing is run until the user restarts it or switches it off: Settings › Tools & agent › Mods.` };
      }
      let r;
      try {
        r = await inst.invoke('guard', 'guard', { payload: { name, args }, ctx: this.about(inst, about) }, TIMEOUT.guard);
      } catch (e) {
        if (mend) continue;
        this.failed(inst, 'guard', e);
        return { mod: rec.name, block: `the mod “${rec.name}” checks tool calls and failed on this one: ${e.message}. The user can restart it or switch it off: Settings › Tools & agent › Mods.` };
      }
      if (typeof r?.block === 'string') return { mod: rec.name, block: r.block.trim().slice(0, 2000) || 'not allowed' };
      if (typeof r?.ask === 'string') asks.push({ mod: rec.name, id: rec.id, text: r.ask.trim().slice(0, 1000), key: typeof r.key === 'string' ? r.key.slice(0, 200) : '' });
    }
    return asks.length ? { asks } : null;
  }
  /** Could any mod have something to say about a tool call here? (cheap, asked before every call) */
  guarded() {
    return this.list().some((r) => r.enabled !== false && (r.guards || (r.permissions || []).includes('toolhook')));
  }
  /** A mod that is just starting (the app was opened a moment ago): waited for, at most as long as a start may take. */
  async whenReady(id, ms = 6500) {
    const end = Date.now() + ms;
    for (;;) {
      const inst = this.running.get(id);
      if (inst?.ready || inst?.error || this.waiting.has(id) || Date.now() > end || (!inst && this.started)) return inst;
      await new Promise((r) => setTimeout(r, 60));
    }
  }
  /**
   * Mods with the "toolhook" permission see each tool call before it runs. A hook may return
   * { block: 'reason' } to stop it, or { args: {...} } to change what it is called with.
   * → { block?: string, mod?: string, args: object }
   */
  async beforeTool(name, args, rp, about = null) {
    let cur = args;
    for (const inst of this.live(rp)) {
      if (!inst.hooks.includes('beforeTool')) continue;
      try {
        const r = await inst.invoke('hook', 'beforeTool', { payload: { name, args: cur }, ctx: this.about(inst, about) }, TIMEOUT.hook);
        if (r && typeof r === 'object') {
          if (typeof r.block === 'string' && r.block.trim()) return { block: `${inst.manifest.name}: ${r.block.slice(0, 2000)}`, mod: inst.manifest.name, args: cur };
          if (r.args && typeof r.args === 'object' && !Array.isArray(r.args)) cur = r.args;
        }
      } catch (e) {
        this.failed(inst, 'beforeTool', e);
      }
    }
    return { args: cur };
  }
  /** After a tool ran: a hook may return { result: 'text' } to replace what the assistant sees. */
  async afterTool(name, args, result, rp, about = null, ok = true) {
    let cur = result;
    for (const inst of this.live(rp)) {
      if (!inst.hooks.includes('afterTool')) continue;
      try {
        const r = await inst.invoke('hook', 'afterTool', { payload: { name, args, result: cur, ok }, ctx: this.about(inst, about) }, TIMEOUT.hook);
        if (r && typeof r === 'object' && typeof r.result === 'string') cur = r.result.slice(0, 60000);
      } catch (e) {
        this.failed(inst, 'afterTool', e);
      }
    }
    return cur;
  }
  /**
   * One part of a running mod run by the assistant that wrote it (manage_mod test, decision 635). What it gives back is
   * told, not done: no text goes into the message box, no page opens. What the part does itself (a request, its storage)
   * is real. → { value, error, logs: the lines it logged meanwhile }
   */
  async tryPart(id, part, name, input, about) {
    const inst = this.running.get(id);
    if (!inst?.ready) throw new Error(inst?.error || 'The mod is not running');
    const lists = { tool: inst.tools, command: inst.commands, button: inst.buttons, panel: inst.panels, block: inst.blocks, search: inst.sources };
    const said = (l) => (l || []).map((x) => x.name).join(', ') || 'none';
    if (lists[part] && !lists[part].some((x) => x.name === name)) throw new Error(`This mod has no ${part} “${name}” (it has: ${said(lists[part])})`);
    if (part === 'hook' && !inst.hooks.includes(name)) throw new Error(`This mod has no handler for “${name}” (it has: ${inst.hooks.join(', ') || 'none'})`);
    if (part === 'guard' && !inst.guard) throw new Error('This mod has no mod.guard');
    const ctx = this.about(inst, about);
    let data = input;
    try {
      data = JSON.parse(input);
    } catch {
      /* a text */
    }
    const obj = data && typeof data === 'object' ? data : {};
    const calls = {
      tool: () => ['tool', name, { args: obj, ctx }, TIMEOUT.tool],
      command: () => ['command', name, { args: String(input ?? ''), ctx }, TIMEOUT.command, { tap: true }],
      button: () => ['button', name, { args: inst.has('chat') ? { text: '', draft: '', ...obj } : {}, ctx }, TIMEOUT.button, { tap: true }],
      panel: () => ['panel', name, { ctx }, TIMEOUT.tool],
      message: () => ['panelMessage', name, { args: data, ctx }, TIMEOUT.button, { tap: true }],
      block: () => ['block', name, { args: String(input ?? '') }, TIMEOUT.block],
      search: () => ['source', name, { args: { query: String(input ?? ''), opts: {} } }, TIMEOUT.tool],
      guard: () => ['guard', 'guard', { payload: { name: '', args: {}, ...obj }, ctx }, TIMEOUT.guard],
      hook: () => ['hook', name, { payload: data ?? {}, ctx }, TIMEOUT.hook],
    };
    if (!calls[part]) throw new Error(`part is one of: ${Object.keys(calls).join(', ')}`);
    const from = inst.noted || 0;
    const out = {};
    try {
      out.value = await inst.invoke(...calls[part]());
    } catch (e) {
      out.error = e.message + (e.place || '');
    }
    const n = (inst.noted || 0) - from;
    return { ...out, logs: n > 0 ? inst.logs.slice(-n) : [] };
  }
  hasHook(event, rp) {
    return this.live(rp).some((i) => i.hooks.includes(event));
  }
}

/** The name the model sees: at most 64 characters, and two that begin alike stay two (decision 633). */
export function toolName(modId, tool) {
  const s = `mod_${modId.replace(/-/g, '_')}__${tool}`;
  if (s.length <= 64) return s;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${s.slice(0, 56)}_${(h >>> 0).toString(36)}`;
}
const pageOf = (v) => (typeof v?.html === 'string' ? { html: v.html.slice(0, 400000) } : stringify(v));
const stringify = (v) => (v == null ? '(no output)' : typeof v === 'string' ? v : JSON.stringify(v, null, 2));

/** A plain-text view of the request for a beforeRequest hook (images and tool turns are summarized, never exposed raw). */
export function requestView(messages, info = {}) {
  const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p.type === 'text' ? p.text : '[image]')).join('\n') : '');
  const [first, ...rest] = messages;
  return {
    model: info.model || '',
    persona: info.persona || null,
    system: first?.role === 'system' ? text(first.content) : '',
    messages: (first?.role === 'system' ? rest : messages).map((m) => ({ role: m.role, content: m.role === 'tool' ? '[tool result]' : text(m.content) || (m.tool_calls ? '[tool call]' : '') })),
  };
}

/** What a beforeRequest hook may change: the system prompt, and messages added after it / at the end. Nothing else. */
export function applyRequestEdit(messages, edit) {
  if (!edit || typeof edit !== 'object') return messages;
  const out = [...messages];
  const ok = (m) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.length < 40000;
  const clean = (l) => (Array.isArray(l) ? l.filter(ok).slice(0, 10).map((m) => ({ role: m.role, content: m.content })) : []);
  if (typeof edit.system === 'string' && out[0]?.role === 'system' && typeof out[0].content === 'string') out[0] = { ...out[0], content: edit.system.slice(0, 200000) };
  const pre = clean(edit.prepend);
  if (pre.length) out.splice(out[0]?.role === 'system' ? 1 : 0, 0, ...pre);
  // a preset's start of the reply stays the last thing the model reads: it writes on from there
  const post = clean(edit.append);
  if (post.length) out.splice(out.at(-1)?.prefill ? out.length - 1 : out.length, 0, ...post);
  return out;
}
