// What mods put on screen beside the message box and the chat (mod.panel, mod.block; decisions 578, 583): the pages in
// ⋮ › More › Mod panels, the strips above the message box, their own code blocks – and what mods may ask of the open
// chat (mod.chat, mod.roleplay). The Mods screen itself is mods-ui.js.
import { richBlocks } from '../markdown.js';
import { dropState, keepNote, keepState, noteAt, stateAt } from '../modstate.js';
import { stageDocument } from '../stages.js';
import { parseTracker } from '../tracker.js';
import { conversations } from '../store.js';
import { chooseOne } from './choose.js';
import { chatShut } from './lock-ui.js';
import { chatDeleted, loadMessages, messagesLoaded, openSheet, persist } from './chatlist.js';
import { $, chatPersona, convIsRp, el, hooks, renderMarkdown, state, toast, uid, userName } from './core.js';
import { modHost } from './modhost.js';
import { wordsOf } from '../notices.js';

const isRp = () => convIsRp(state.current);
const here = () => (state.current ? hooks.modAbout(state.current) : null); // where a page is opened or tapped: the chat on screen

// a panel's page (render() gave { html }): in the same closed frame as a stage; panel.call(data) asks the mod's onMessage
const PANEL_API = `(() => {
  const waits = new Map();
  let n = 0;
  const out = (m) => parent.postMessage({ stage: 1, ...m }, '*');
  window.panel = {
    call(data) { return new Promise((res, rej) => { waits.set(++n, [res, rej]); out({ type: 'call', id: n, data: data === undefined ? null : JSON.parse(JSON.stringify(data)) }); }); },
    refresh() { out({ type: 'refresh' }); },
    close(r) { out({ type: 'close', insert: r && typeof r === 'object' && r.insert != null ? String(r.insert) : '' }); },
  };
  addEventListener('message', (e) => {
    const m = e.source === parent && e.data && e.data.stageEvent;
    const w = m && waits.get(m.id);
    if (!w) return;
    waits.delete(m.id);
    m.ok ? w[0](m.value) : w[1](new Error(m.error));
  });
  addEventListener('error', (e) => out({ type: 'error', text: e.message }));
  addEventListener('unhandledrejection', (e) => out({ type: 'error', text: String(e.reason && e.reason.message || e.reason) }));
  addEventListener('load', () => {
    let h = 0;
    const size = () => { const v = Math.ceil(document.body.getBoundingClientRect().height); if (v !== h) out({ type: 'size', height: (h = v) }); };
    new ResizeObserver(size).observe(document.body);
    size();
  });
})();`;
/** The live frames: frame window → { frame, token, id, mod, name, max, errors, redraw }. */
const pages = new Set();
function mountPage(box, html, p, { max = '70dvh', min = 80, redraw = () => {} } = {}) {
  for (const x of pages) if (!x.frame.isConnected) pages.delete(x); // also those of a message drawn again: its box is another one (decision 605)
  const frame = el('iframe', 'mod-page');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.title = p.name;
  const css = getComputedStyle(document.documentElement);
  const look = Object.fromEntries(['bg', 'bg-3', 'text', 'line', 'accent'].map((k) => [k, css.getPropertyValue(`--${k}`).trim()]));
  const x = { frame, token: uid(), panel: p, errors: 0, max, min, redraw };
  pages.add(x);
  frame.srcdoc = stageDocument(x.token, html, look, PANEL_API);
  box.replaceChildren(frame);
}
window.addEventListener('message', async (e) => {
  const m = e.data;
  if (!m?.stage) return;
  const p = [...pages].find((x) => e.source === x.frame.contentWindow && m.stage === x.token);
  if (!p) return;
  if (m.type === 'size') p.frame.style.height = `min(${Math.max(p.min, Math.min(4000, Number(m.height) || 0))}px, ${p.max})`;
  else if (m.type === 'refresh') p.redraw();
  else if (m.type === 'close') {
    // panel.close({ insert }) from a tap in it: its page goes, and what it made is in the message box for you to send
    if (navigator.userActivation?.isActive === false) return;
    if (openPanel && $('#panel-body').contains(p.frame)) openSheet('#panel-sheet', false);
    if (m.insert) hooks.modResult({ insert: m.insert });
  }
  else if (m.type === 'error') {
    modHost.instance(p.panel.id)?.note(`${p.panel.name}: ${m.text}`);
    if (p.errors++ < 2) toast(`${p.panel.mod}: ${String(m.text).slice(0, 160)}`, 4000);
  } else if (m.type === 'call') {
    let a;
    try {
      if (p.panel.block) throw new Error('a block has no onMessage');
      const value = await modHost.panelMessage(p.panel.id, p.panel.name, m.data, here(), navigator.userActivation?.isActive !== false);
      a = { ok: true, value };
    } catch (err) {
      a = { ok: false, error: String(err.message || err) };
    }
    if (p.frame.isConnected) p.frame.contentWindow?.postMessage({ stage: p.token, event: { id: m.id, ...a } }, '*');
  }
});

// ---------- ⋮ › More › Mod panels ----------
let openPanel = null;
function showPanelList() {
  openPanel = null;
  $('#panel-body').replaceChildren();
  $('#panel-title').textContent = '🧩 Panels';
  $('#panel-body').hidden = true;
  $('#panel-refresh').hidden = $('#panel-back').hidden = true;
  const list = $('#panel-list');
  list.hidden = false;
  list.innerHTML = '';
  for (const p of modHost.panelList(isRp())) {
    const b = el('button', 'menu-item');
    b.append(document.createTextNode(`${p.icon || '🧩'} ${p.name} `), el('span', 'dim', `· ${p.mod}${p.description ? ' – ' + p.description : ''}`));
    b.onclick = () => showPanel(p);
    list.append(b);
  }
  if (!list.children.length) list.append(el('p', 'hint', 'No mod has added a panel.'));
}
/** Two drawings of a panel can run at once: the older one is not shown over the newer. */
const newer = (o, n) => n > (o.shown || 0) && !!(o.shown = n);
const drawn = { n: 0 };
async function showPanel(p) {
  openPanel = p;
  const n = ++drawn.n;
  $('#panel-title').textContent = `${p.icon || '🧩'} ${p.name}`;
  $('#panel-list').hidden = true;
  const body = $('#panel-body');
  body.hidden = false;
  $('#panel-refresh').hidden = $('#panel-back').hidden = false;
  if (!body.childNodes.length) body.textContent = 'Loading…';
  try {
    const out = await modHost.renderPanel(p.id, p.name, here());
    if (openPanel !== p || !newer(drawn, n)) return;
    if (typeof out === 'string') body.innerHTML = renderMarkdown(out, { highlight: false });
    else mountPage(body, out.html, p, { redraw: () => showPanel(p) });
  } catch (e) {
    if (openPanel === p && newer(drawn, n)) body.textContent = 'Could not load this panel: ' + e.message;
  }
}
$('#cm-panels').onclick = () => {
  openSheet('#chat-menu', false);
  showPanelList();
  openSheet('#panel-sheet', true);
};
/** { open: 'Page' } from a mod's button or command: that page of its own. */
hooks.openModPanel = (id, name) => {
  const p = modHost.panelList(isRp()).find((x) => x.id === id && (name === true || x.name === String(name)));
  if (!p) return toast(`${modHost.instance(id)?.manifest.name || 'The mod'} has no page “${String(name).slice(0, 40)}” here`, 4000);
  $('#panel-body').replaceChildren();
  showPanel(p);
  openSheet('#panel-sheet', true);
};
/** mod.confirm and mod.choose: the app's own small menu, headed by the mod's name; closed without a choice = no. */
hooks.modDialog = (manifest, { text, options, yes, no }) =>
  chooseOne(
    `🧩 ${manifest.name} asks`,
    options ? options.map((o) => ({ label: o.label, value: o.value })) : [{ label: yes || 'Yes', value: true }, { label: no || 'No', value: false }],
    text,
  ).then((v) => (options ? v : v === true));
$('#panel-refresh').onclick = () => openPanel && showPanel(openPanel);
$('#panel-back').onclick = showPanelList;

// ---------- the strips above the message box: panels with pin: true ----------
const strips = new Map(); // mod id|panel name → { node, body, token }
const folded = () => (state.settings.modFolded ||= {});
async function drawStrip(key) {
  const s = strips.get(key);
  if (!s || s.body.hidden) return;
  const n = (s.n = (s.n || 0) + 1);
  try {
    const out = await modHost.renderPanel(s.p.id, s.p.name, here());
    if (strips.get(key) !== s || !newer(s, n)) return;
    if (typeof out === 'string') s.body.innerHTML = renderMarkdown(out, { highlight: false });
    else mountPage(s.body, out.html, s.p, { max: '30dvh', min: 24, redraw: () => drawStrip(key) });
  } catch (e) {
    if (newer(s, n)) s.body.textContent = e.message;
  }
}
/** The strips this chat should have; one that is there already is left as it is (a page keeps its state). */
function syncStrips() {
  const box = $('#mod-strips');
  const want = state.current ? modHost.panelList(isRp()).filter((p) => p.pin) : [];
  const keys = new Set();
  for (const p of want) {
    const key = `${p.id}|${p.name}`;
    keys.add(key);
    const token = modHost.instance(p.id).token;
    if (strips.get(key)?.token === token) continue;
    strips.get(key)?.node.remove();
    const node = el('section', 'mod-strip');
    node.setAttribute('aria-label', `${p.name} · ${p.mod}`);
    const bar = el('button', 'mod-strip-bar');
    const body = el('div', 'mod-strip-body md');
    const s = { node, body, token, p };
    const fold = (off) => {
      body.hidden = off;
      bar.textContent = `${p.icon || '🧩'} ${p.name} ${off ? '▴' : '▾'}`;
      bar.setAttribute('aria-expanded', String(!off));
    };
    fold(!!folded()[key]);
    bar.onclick = () => {
      if (body.hidden) delete folded()[key];
      else folded()[key] = 1;
      hooks.modsSave?.();
      fold(!body.hidden);
      drawStrip(key);
    };
    node.append(bar, body);
    box.append(node);
    strips.set(key, s);
    drawStrip(key);
  }
  for (const [key, s] of [...strips]) {
    if (keys.has(key)) continue;
    s.node.remove();
    strips.delete(key);
  }
  box.hidden = !strips.size;
}
let refreshT = new Map();
/** mod.refresh(name): the panel is drawn again where it is on screen; many calls at once are one. */
hooks.modRefresh = (id, name) => {
  const key = `${id}|${name}`;
  if (refreshT.has(key)) return;
  refreshT.set(
    key,
    setTimeout(() => {
      refreshT.delete(key);
      if (strips.has(key)) drawStrip(key);
      if (openPanel?.id === id && openPanel.name === name && $('#panel-sheet').classList.contains('open')) showPanel(openPanel);
    }, 200),
  );
};

// ---------- code blocks of a mod's own kind ----------
richBlocks.mods = (root) => {
  const names = modHost.blockNames(isRp());
  if (!names.size) return;
  for (const w of root.querySelectorAll('.code-wrap[data-lang]:not([data-done])')) {
    if (!names.has(w.dataset.lang) || w.closest('.streaming-msg')) continue;
    w.dataset.done = '1';
    const name = w.dataset.lang;
    const pre = w.querySelector('pre');
    modHost
      .renderBlock(name, pre?.textContent || '', isRp())
      .then((out) => {
        if (out == null || !w.isConnected) return;
        const box = el('div', 'mod-block md');
        w.insertBefore(box, pre);
        if (typeof out === 'string') box.innerHTML = renderMarkdown(out);
        else mountPage(box, out.html, { id: '', name, mod: name, block: true }, { max: '60dvh', min: 24 });
        w.classList.add('diagram');
        const btns = w.querySelector('.code-btns');
        if (btns && !btns.querySelector('[data-diagram-toggle]')) {
          const b = el('button', 'code-btn', '</> Code');
          b.dataset.diagramToggle = '1';
          btns.prepend(b);
        }
      })
      .catch((e) => toast(`${name}: ${e.message}`, 4000)); // its code box stays as it was
  }
};

// ---------- what a mod may ask of the open chat ----------
/** at: the chat (and reply) a mod's handler was told of; without it the chat on screen. own: the panels not to draw again for it. */
hooks.modApp = async (manifest, what, args, at = null, own = []) => {
  const conv = at?.chat && at.chat !== state.current?.id ? (state.convs || []).find((c) => c.id === at.chat) : state.current;
  if (!conv) throw new Error(at?.chat ? 'That chat is not there any more' : 'No chat is open');
  if (what === 'state.get' || what === 'state.set') {
    if (!messagesLoaded(conv)) await loadMessages(conv);
    if (what === 'state.get') return stateAt(conv, manifest.id, at?.reply);
    if (!keepState(conv, manifest.id, args, at?.reply)) return true;
    if (state.current === conv) {
      const inst = modHost.instance(manifest.id);
      // (two panels whose drawings set it one right after the other: both made it)
      if (inst) made.set(manifest.id, { mark: markOf(inst, conv, stateAt(conv, manifest.id)), own: own.length ? [...own, ...(made.get(manifest.id)?.own || [])] : [] });
      tellState();
    }
    if (!state.runs?.has(conv.id)) persist(conv); // (a reply being written is saved with it)
    return true;
  }
  if (conv !== state.current && chatShut(conv)) throw new Error('That chat is locked');
  const rp = convIsRp(conv);
  const me = chatPersona(conv);
  if (what === 'chat.info') return { id: conv.id, title: conv.title || '', roleplay: rp, model: conv.model || state.settings.model || '', persona: { id: me?.id || '', name: me?.name || '' }, messages: conv.messages.length };
  if (what === 'chat.messages') return conv.messages.filter((m) => !m.streaming).slice(-Math.max(1, Math.min(50, Number(args) || 10))).map((m) => ({ role: m.role, content: wordsOf(m).slice(0, 20000), at: m.at || 0 }));
  if (what === 'chat.insert') {
    const i = $('#input');
    const t = args.slice(0, 20000);
    i.value = i.value.trim() ? `${i.value.trimEnd()} ${t}` : t;
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (what === 'chat.send') {
    if (!args.trim()) throw new Error('mod.chat.send needs a text');
    if (!conv.messages.some((m) => !m.greeting)) throw new Error('This chat has no message yet: put the text in the box (mod.chat.insert) and let the user send it');
    hooks.sendToChat(conv.id, args.slice(0, 20000));
    return true;
  }
  if (!rp) throw new Error('That chat is not a roleplay');
  if (what === 'rp.get') return { character: me?.card?.nickname || me?.name || '', user: userName(conv), scene: Object.fromEntries(parseTracker(conv.tracker?.text || '')), sceneOn: !!hooks.trackerOn(conv), note: noteAt(conv, manifest.id, at?.reply), conversation: { id: conv.id, title: conv.title || '' } };
  if (what === 'rp.scene') return hooks.modScene(conv, args && typeof args === 'object' ? args : {}).then(() => true);
  if (what === 'rp.note') {
    if (!messagesLoaded(conv)) await loadMessages(conv);
    if (keepNote(conv, manifest.id, args.trim().slice(0, 1500), at?.reply) && conv.messages.some((m) => !m.greeting) && !state.runs?.has(conv.id)) persist(conv);
    return true;
  }
  throw new Error('Unknown request');
};

// ---------- mod.state (decision 634) ----------
const told = new Map(); // mod id → the chat on screen and its value there, as the mod was last told
let telling = 0;
const made = new Map(); // mod id → the value set since the last look, and the panels not to draw again for it (mods.js, ownPanels)
const markOf = (inst, conv, value) => `${inst.token}|${conv.id}|${JSON.stringify(value)}`;
/**
 * The value on screen is another one now (another chat, a swipe, Retry, a deleted reply, or the mod set it): the mod
 * hears it (stateChanged) and its pages on screen are drawn again – but not the page that made the change, nor one that
 * is answering your tap (own): drawing it again would throw away what is typed there. A page that is only being drawn at
 * that moment is drawn once more: it may have read the value from before.
 */
function tellState() {
  if (telling) return;
  telling = requestAnimationFrame(() => {
    telling = 0;
    const last = new Map(made);
    made.clear();
    const conv = state.current;
    if (!conv || !messagesLoaded(conv)) return;
    for (const inst of modHost.live(isRp())) {
      if (!inst.usesState && !inst.hooks.includes('stateChanged')) continue;
      const id = inst.manifest.id;
      const value = stateAt(conv, id);
      const mark = markOf(inst, conv, value);
      if (told.get(id) === mark) continue;
      const first = !told.has(id);
      told.set(id, mark);
      if (inst.hooks.includes('stateChanged')) modHost.tell(inst, 'stateChanged', value, hooks.modAbout(conv));
      if (first && value === null) continue; // its pages were just drawn with that
      const own = last.get(id)?.mark === mark ? last.get(id).own : []; // (another chat or a swipe since: not its value)
      for (const p of inst.panels) if (!own.includes(p.name)) hooks.modRefresh(id, p.name);
    }
  });
}
/** A mod was removed: what it kept in the chats goes too. */
hooks.modStateGone = async (id) => {
  told.delete(id);
  await hooks.loadAllMessages?.();
  for (const c of state.convs || []) {
    if (c.guardOks?.length) c.guardOks = c.guardOks.filter((k) => !k.startsWith(id + ':'));
    if (dropState(c, id) && !c.temp && !chatDeleted(c.id)) await conversations.put(c).catch(() => {});
  }
};

// ---------- kept in step with the chat on screen ----------
let shown = '';
/** Called whenever the chat is drawn: the chips, strips and buttons are the ones for this kind of chat. Cheap when nothing changed. */
hooks.modSync = () => {
  tellState();
  const now = `${isRp()}|${!!state.current}`;
  if (now === shown) return;
  shown = now;
  hooks.modChips?.();
  syncStrips();
  $('#cm-panels').hidden = !modHost.panelList(isRp()).length;
};
/** A mod started, stopped, or changed what it offers. */
hooks.modParts = () => {
  tellState();
  syncStrips();
  $('#cm-panels').hidden = !modHost.panelList(isRp()).length;
};
