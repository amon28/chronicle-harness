// The page an MCP server gives with a tool's result (MCP Apps, decision 620), under the tool's card. What such a page
// may say and what runs around it is in ../mcpapp.js; here: the question before the first one of a server, the frame,
// what it may ask of the app, the full screen, and keeping it alive while the chat is drawn again.
import { $, el, hooks, state, toast } from './core.js';
import { chooseOne } from './choose.js';
import { persist } from './chatlist.js';
import { mcpPages, saveSettings } from '../store.js';
import { logError } from '../errorlog.js';
import { cachedTools, readResource } from '../mcp.js';
import { agreed, appDocument, createHost, justCame, lookOf, newOrigins, nowShown, pageOf, resultFor } from '../mcpapp.js';
import { sigOf } from '../stages.js';
import { scrollBottom } from './render.js';

const LIVE = 4; // pages at once: each is a web page of its own in memory
const views = new Map(); // a result's id → its page on screen: { app, call, conv, box, body, frame, token, host, full, stop }
const heights = new Map(); // …and how tall it was, so a page that comes back does not push the chat about
const hidden = new Set(); // put away by you, until the app starts again
// a page that hangs takes the app with it, and opened by itself it would do so each time its chat is opened: one that was
// opening when the app went away waits for your tap (decision 621)
const OPENING = 'ocm-app-opening';
const opening = new Set();
const noteOpening = (id, on) => {
  on ? opening.add(id) : opening.delete(id);
  opening.size ? localStorage.setItem(OPENING, JSON.stringify([...opening])) : localStorage.removeItem(OPENING);
};
const stuck = new Set((() => {
  try {
    return JSON.parse(localStorage.getItem(OPENING) || '[]');
  } catch {
    return [];
  }
})());
localStorage.removeItem(OPENING);
// left or closed in the ordinary way meanwhile: nothing hangs, or this would not be heard
const leftWell = () => (opening.clear(), localStorage.removeItem(OPENING));
window.addEventListener('pagehide', leftWell);
document.addEventListener('visibilitychange', () => document.hidden && leftWell());
const canMove = typeof Element.prototype.moveBefore === 'function'; // moves a frame without loading it again
const park = el('div', 'mcp-app-park');
document.body.append(park);
const serverOf = (app) => (state.settings.mcpServers || []).find((s) => s.id === app.server && s.enabled !== false);

// ---------- its place in the chat ----------
let waiting = new Set();
/** The place for a call's page, or null. Called while a message is drawn; filled once it is in the chat. */
hooks.mcpAppBox = (c) => {
  const app = c.display?.app;
  if (!app?.id || !['done', 'error', 'cancelled'].includes(c.status)) return null;
  const sv = serverOf(app);
  if (!sv || sv.pages?.on === false) return null;
  const box = el('div', 'mcp-app');
  box._src = `app:${app.id}`; // drawn again while the reply goes on, it counts as the same (patchStreaming)
  box._call = c;
  if (!waiting.size) queueMicrotask(place);
  waiting.add(box);
  return box;
};
/** Before a part of the chat is drawn again: its living pages wait outside it, for their new place. */
hooks.parkApps = (root) => {
  for (const [id, v] of views) if (root.contains(v.frame)) canMove ? park.moveBefore(v.frame, null) : forget(id); // an older WebView makes it anew from the saved result
  if (park.children.length && !waiting.size) queueMicrotask(place);
};
function place() {
  const list = [...waiting].filter((b) => b.isConnected);
  const late = [...waiting].filter((b) => !b.isConnected);
  waiting = new Set();
  // a message put in a moment later than it was drawn
  if (late.length) requestAnimationFrame(() => late.forEach((b) => b.isConnected && !b.childNodes.length && fill(b)));
  for (const b of list) fill(b);
  for (const [id, v] of views) {
    if (!v.frame.isConnected) forget(id); // it went with its message
    else if (park.contains(v.frame)) close(id, 'The chat was closed');
  }
}
const near =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((es) => {
        for (const e of es)
          if (e.isIntersecting) {
            near.unobserve(e.target);
            if (e.target.isConnected) open(e.target);
          }
      }, { rootMargin: '200px' })
    : null;
function fill(box) {
  const { app } = box._call.display;
  const v = views.get(app.id);
  if (v && canMove && v.frame.isConnected) {
    v.call = box._call;
    dress(v, box);
    v.body.moveBefore(v.frame, null);
    if (v.full) enter(v);
    return;
  }
  const sv = serverOf(app);
  if (!sv?.pages) return askFirst(box, sv);
  if (hidden.has(app.id)) return offer(box, 'Show its page');
  if (stuck.has(app.id)) return offer(box, 'Show its page', `The app closed while the page of ${nameOf(box)} was opening, so it is not opened by itself.`);
  const h = heights.get(app.id);
  if (h) box.style.minHeight = `${h}px`;
  if (near) near.observe(box);
  else open(box);
}
const btn = (label, fn, cls = '') => {
  const b = el('button', `ghost-btn small ${cls}`.trim(), label);
  b.type = 'button';
  b.onclick = fn;
  return b;
};
function note(box, text, ...buttons) {
  const row = el('div', 'mcp-app-ask');
  row.append(el('div', 'hint', text));
  if (buttons.length) {
    const bs = el('div', 'row gap-sm wrap');
    bs.append(...buttons);
    row.append(bs);
  }
  box.style.minHeight = '';
  box.replaceChildren(row);
}
const nameOf = (box) => box._call.display.server || 'This server';
const offer = (box, label, why = '') =>
  note(box, `🔌 ${why || `${nameOf(box)} has a page for this result.`}`, btn(label, () => {
    hidden.delete(box._call.display.app.id);
    stuck.delete(box._call.display.app.id);
    open(box, true);
  }));
/** Asked once per server, at its first page. */
function askFirst(box, sv) {
  const say = (on) => {
    sv.pages = { on, hosts: [], no: [] };
    saveSettings(state.settings);
    // the other pages of this server that wait for the same answer
    for (const b of document.querySelectorAll('.mcp-app')) if (b !== box && b._call && serverOf(b._call.display.app) === sv && !views.has(b._call.display.app.id)) on ? fill(b) : b.remove();
    on ? open(box, true) : box.remove();
  };
  note(box, `🔌 ${nameOf(box)} wants to show a page of its own here, with buttons and pictures. It runs in a closed frame: it sees this tool's result, not your chat, and any tool it calls goes through your permissions.`, btn('Show its pages', () => say(true)), btn('Not for this server', () => say(false)));
}
/** Addresses it wants to reach and you have not said anything about yet. → once answered */
async function askHosts(sv, fresh) {
  const host = (x) => x.replace(/^\w+ \w+:\/\//, '');
  const send = fresh.filter((x) => x.startsWith('send ')).map(host);
  const load = fresh.filter((x) => x.startsWith('load ')).map(host);
  leave();
  const a = await chooseOne(
    `${sv.name}: may its page go online?`,
    [{ label: 'Allow these addresses', value: 'yes' }, { label: 'Show it without internet', value: 'no' }],
    [load.length ? `It wants to load scripts, pictures or fonts from: ${load.join(', ')}.` : '', send.length ? `It wants to exchange data with: ${send.join(', ')}. ` : '', 'What the tool answered, and what you type into the page, can reach these addresses. Asked once for this server.'].filter(Boolean).join(' '),
  );
  if (a !== 'yes' && a !== 'no') return false;
  const p = (sv.pages ||= { on: true });
  const k = a === 'yes' ? 'hosts' : 'no';
  p[k] = [...new Set([...(p[k] || []), ...fresh])];
  saveSettings(state.settings);
  return true;
}

// ---------- the page ----------
/** From its server right after the call; for an older result the kept copy, so opening a chat asks no server. */
async function pageFor(sv, app, mayAsk) {
  const key = sigOf(`${app.server}|${app.uri}`);
  const kept = () => mcpPages.get(key);
  if (!mayAsk) return kept();
  try {
    const page = pageOf(await readResource(sv, app.uri), app.uri);
    mcpPages.put(key, page).catch(() => {});
    return page;
  } catch (e) {
    const old = await kept();
    if (old) return old;
    throw e;
  }
}
/** The chat was drawn again while the page loaded or you were asked: your tap counts for the box that is there now. */
const again = (app, conv) => {
  const b = state.current === conv && [...document.querySelectorAll('.mcp-app')].find((x) => x._call?.display.app?.id === app.id);
  if (b && !views.has(app.id)) open(b, true);
};
async function open(box, tap = false) {
  const c = box._call;
  const { app } = c.display;
  const sv = serverOf(app);
  const conv = state.current;
  if (!sv || !conv) return;
  const result = resultFor(app);
  if (!result) return note(box, `🔌 This result was too big to keep with the chat, so ${nameOf(box)}'s page cannot be shown again. Ask for it once more to see it.`);
  if (!box.childNodes.length) box.append(el('div', 'hint', `🔌 Loading the page of ${nameOf(box)}…`));
  const fresh = justCame(app);
  let page;
  try {
    page = await pageFor(sv, app, fresh || tap);
  } catch (e) {
    return box.isConnected && offer(box, 'Try again', `The page of ${nameOf(box)} did not load: ${String(e?.message || e).slice(0, 200)}`);
  }
  if (!box.isConnected || state.current !== conv) return tap ? again(app, conv) : undefined;
  if (!page) return offer(box, 'Load its page', `The page of ${nameOf(box)} is no longer kept on this phone.`);
  const ask = newOrigins(page, sv.pages);
  if (ask.length) {
    if (!tap) return offer(box, 'Show its page', `${nameOf(box)} has a page for this result. It wants to go online – you are asked first.`); // no sheet over what you are typing
    if (!(await askHosts(sv, ask))) return offer(box, 'Show its page');
    if (!box.isConnected) return again(app, conv);
  }
  nowShown(app);
  mount(box, conv, sv, page, { fresh, result });
}
const dark = () => getComputedStyle(document.documentElement).colorScheme.includes('light') === false;
const tallest = () => Math.round(window.innerHeight * 0.7);
const look = () => {
  const css = getComputedStyle(document.documentElement);
  return { theme: dark() ? 'dark' : 'light', styles: { variables: lookOf((k) => css.getPropertyValue(`--${k}`)) } };
};
const sizes = (v) => (v.full ? { width: v.body.clientWidth, height: v.body.clientHeight } : { width: v.body.clientWidth, maxHeight: tallest() });

function mount(box, conv, sv, page, { fresh, result }) {
  const { app } = box._call.display;
  close(app.id, 'Shown elsewhere');
  const frame = el('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.title = `${sv.name}: ${app.tool}`;
  const hosts = agreed(page, sv.pages);
  const v = { app, call: box._call, conv, frame, token: crypto.randomUUID(), full: false, stop: new AbortController(), errors: 0 };
  const tool = cachedTools(sv)?.tools.find((t) => t.name === app.tool);
  const args = (() => {
    try {
      return JSON.parse(v.call.arguments || '{}');
    } catch {
      return {};
    }
  })();
  const busy = (t) => v.status && (v.status.textContent = t);
  v.host = createHost({
    post: (msg) => frame.contentWindow?.postMessage({ mcpApp: v.token, msg }, '*'), // '*': a closed frame has no address
    hosts,
    input: args,
    result,
    cancelled: v.call.status === 'cancelled' ? 'The user stopped it' : '',
    fresh,
    context: () => ({
      toolInfo: { tool: { name: app.tool, ...(tool?.description ? { description: tool.description } : {}), inputSchema: tool?.inputSchema || { type: 'object' } } },
      ...look(),
      displayMode: v.full ? 'fullscreen' : 'inline',
      availableDisplayModes: fills ? ['inline', 'fullscreen'] : ['inline'],
      containerDimensions: sizes(v),
      locale: navigator.language,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      userAgent: 'chronicle',
      platform: 'mobile',
      deviceCapabilities: { touch: navigator.maxTouchPoints > 0, hover: matchMedia('(hover: hover)').matches },
    }),
    act: {
      callTool: async (name, a) => {
        busy(`${name}…`);
        try {
          const r = await hooks.mcpPageCall(conv, app.server, name, a, {
            signal: v.stop.signal,
            onWait: (t) => {
              leave(); // the question is a sheet of the app's: it has to be seen
              busy(t);
            },
          });
          busy(r?.isError ? `${name} ✗` : `${name} ✓`);
          return r;
        } catch (e) {
          busy(`${name} ✗`);
          throw e;
        }
      },
      readResource: (uri) => {
        const s = serverOf(app);
        if (!s) throw new Error('This server is switched off');
        return readResource(s, uri, { signal: v.stop.signal });
      },
      openLink: async (url) => {
        leave();
        const yes = (await chooseOne('Open this link in your browser?', [{ label: 'Open', value: true }, { label: 'Not now', value: false }], `The page of ${sv.name} wants to open: ${url}`)) === true;
        if (yes) import('./extras.js').then((m) => m.openExternal(url)).catch(() => window.open(url, '_blank'));
        return yes;
      },
      say: (text) => {
        if (state.current !== conv) throw new Error('Its chat is not open');
        const i = $('#input');
        i.value = i.value.trim() ? `${i.value.trimEnd()} ${text}` : text;
        i.dispatchEvent(new Event('input', { bubbles: true }));
        leave();
        toast('In the message box – you send it');
      },
      tell: (text) => {
        const a = v.call.display.app;
        if ((a.tells || '') === text) return;
        if (text) a.tells = text;
        else delete a.tells;
        dressTold(v);
        persist(conv);
      },
      mode: (want) => {
        if (want === 'fullscreen') enter(v);
        else if (v.full) leave();
        return v.full ? 'fullscreen' : 'inline';
      },
      size: (h) => {
        if (!(h > 0)) return;
        v.height = Math.max(48, Math.min(tallest(), Math.ceil(h)));
        heights.set(app.id, v.height + 40);
        if (v.full) return;
        v.frame.style.height = `${v.height}px`;
        scrollBottom(); // only while the chat follows its end
      },
      log: (t) => /^(error|critical|alert|emergency)/.test(t) && v.errors++ < 3 && logError('tool', `The page of ${sv.name}: ${t}`, { tool: app.tool }),
    },
  });
  views.set(app.id, v);
  dress(v, box);
  noteOpening(app.id, true);
  setTimeout(() => noteOpening(app.id, false), 4000); // (does not come while a page hangs)
  frame.srcdoc = appDocument(v.token, page.html, hosts);
  v.body.append(frame);
  // the oldest out of sight make room
  for (const [id, x] of views) {
    if (views.size <= LIVE) break;
    const r = x.box.getBoundingClientRect();
    if (id === app.id || (r.bottom > 0 && r.top < window.innerHeight)) continue;
    const b = x.box;
    close(id, 'Out of sight');
    b.replaceChildren();
    b.style.minHeight = `${Math.round(r.height)}px`;
    near?.observe(b);
  }
}
/** The bar and the place for the frame, in a box of the chat. */
function dress(v, box) {
  const inner = el('div', 'mcp-app-in');
  const bar = el('div', 'mcp-app-bar');
  v.status = el('span', 'mcp-app-status dim');
  v.fullBtn = btn('⛶', () => (v.full ? leave() : enter(v)));
  v.fullBtn.setAttribute('aria-label', 'Full screen');
  v.fullBtn.hidden = !fills;
  const away = btn('Hide', () => {
    leave();
    hidden.add(v.app.id);
    if (v.call.display.app.tells) {
      delete v.call.display.app.tells; // put away: the assistant is not told of it any more
      persist(v.conv);
    }
    const b = v.box;
    close(v.app.id, 'Hidden by the user');
    offer(b, 'Show its page');
  });
  bar.append(el('span', 'mcp-app-name', `🔌 ${v.call.display.server || ''}`), v.status, v.fullBtn, away);
  v.told = el('div', 'hint mcp-app-told', 'The assistant is told what this page shows, with your next message.');
  v.body = el('div', 'mcp-app-body');
  inner.append(bar, v.body, v.told);
  box.style.minHeight = '';
  box.replaceChildren(inner);
  Object.assign(v, { box, inner });
  dressTold(v);
}
const dressTold = (v) => (v.told.hidden = !v.call.display.app.tells);

function forget(id) {
  const v = views.get(id);
  if (!v) return;
  views.delete(id);
  v.stop.abort();
}
/** Taken away: the page is told first and gets a moment to answer, out of sight. */
function close(id, reason) {
  const v = views.get(id);
  if (!v) return;
  const { frame, host } = v;
  forget(id);
  if (canMove && frame.isConnected) park.moveBefore(frame, null);
  closing.set(frame, { token: v.token, host });
  host.close(reason).finally(() => {
    closing.delete(frame);
    frame.remove();
  });
}
const closing = new Map();

window.addEventListener('message', (e) => {
  const m = e.data;
  if (typeof m?.mcpApp !== 'string') return;
  const v = [...views.values()].find((x) => e.source === x.frame.contentWindow) || [...closing].map(([frame, x]) => ({ frame, ...x })).find((x) => e.source === x.frame.contentWindow);
  if (v && m.mcpApp === v.token) v.host.handle(m.msg, m.tapped === true);
});

// ---------- the full screen ----------
// the top layer: nothing around it (a message paints only inside itself) cuts it off, and the frame is not moved
const fills = typeof HTMLElement.prototype.showPopover === 'function';
function enter(v) {
  if (!fills || !v.host.canFill()) return;
  for (const x of views.values()) if (x !== v && x.full) leave();
  v.box.style.height = `${v.box.offsetHeight}px`; // the chat stays where it is behind it
  v.full = true;
  v.inner.setAttribute('popover', 'manual');
  v.inner.showPopover();
  v.frame.style.height = '';
  v.fullBtn.textContent = '✕';
  v.fullBtn.setAttribute('aria-label', 'Leave the full screen');
  v.host.changed({ displayMode: 'fullscreen', containerDimensions: sizes(v) });
}
function leave() {
  const v = [...views.values()].find((x) => x.full);
  if (!v) return false;
  v.full = false;
  if (v.inner.isConnected && v.inner.matches(':popover-open')) v.inner.hidePopover();
  v.inner.removeAttribute('popover');
  v.box.style.height = '';
  v.frame.style.height = v.height ? `${v.height}px` : '';
  v.fullBtn.textContent = '⛶';
  v.fullBtn.setAttribute('aria-label', 'Full screen');
  v.host.changed({ displayMode: 'inline', containerDimensions: sizes(v) });
  return true;
}
hooks.leaveAppPage = leave; // Android's back button
document.addEventListener('keydown', (e) => e.key === 'Escape' && leave() && e.stopPropagation());

// ---------- kept in step with the app ----------
const tellAll = (part) => {
  for (const v of views.values()) v.host.changed(part(v));
};
new MutationObserver(() => tellAll(look)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => setTimeout(() => tellAll(look), 0));
let resized = 0;
window.addEventListener('resize', () => {
  clearTimeout(resized);
  resized = setTimeout(() => tellAll((v) => ({ containerDimensions: sizes(v) })), 200);
});
