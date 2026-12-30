// 🎭 Stages (decision 572): a small page above a chat that follows it – meters, dice, a map, a mini-game. The page is
// the user's own (written by hand, by a model, or a ready-made one). It runs in a frame inside a frame, both without
// this app's origin: the outer one is ours and forbids every address, so the page can load nothing and cannot leave
// for another page with what it was told of the chat (WebRTC, which no such rule covers, is taken away: jail.js).
// Pure: the documents, the state kept with each reply.
import { JAIL, noShadowHtml } from './jail.js';

const BLOCK = /\s*<stage>([\s\S]*?)(?:<\/stage>|$)\s*/i;
/** The reply without its <stage> block (also while it is still being written). */
export function stripStage(text) {
  const s = String(text || '');
  if (!s.includes('<')) return s; // (every message of a long chat comes through here when it is opened: decision 750)
  if (!/<stage>/i.test(s)) return s.replace(/\s*<[a-z]{0,5}$/i, (m) => (m.trim().length > 2 && '<stage>'.startsWith(m.trim().toLowerCase()) ? '' : m));
  return s.replace(BLOCK, '\n').trimEnd();
}
/** What the reply told the stage: the block's JSON, or null. */
export function stageData(text) {
  const m = /<stage>([\s\S]*?)<\/stage>/i.exec(String(text || ''));
  if (!m) return null;
  try {
    return JSON.parse(m[1].replace(/^\s*```(?:json)?|```\s*$/g, '').trim());
  } catch {
    return null;
  }
}

export const sigOf = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${text.length}:${(h >>> 0).toString(36)}`;
};
const MAX_STATE = 20000;
const MAX_TELL = 1500;
const isReply = (m) => m?.role === 'assistant' && !m.streaming && !m.error && !!String(m.content || '').trim();
/** Is what the stage kept with this reply still about the reply as it reads now, and this stage's? */
export const stageFits = (m, stageId) => m?.stage?.id === stageId && m.stage.of === sigOf(m.content || '');

/**
 * What the stage has to be told now: the last reply, new to it → { kind: 'reply', msg, state (before it) }; one it knows
 * → { kind: 'restore', msg, state }; no reply yet → { kind: 'start', state }.
 */
export function stageStep(conv, stageId) {
  const list = (conv?.messages || []).filter(isReply).filter((m) => !m.greeting);
  const before = (n) => {
    for (let i = n; i >= 0; i--) if (stageFits(list[i], stageId)) return list[i].stage.state ?? null;
    return conv?.stageStart?.id === stageId ? (conv.stageStart.state ?? null) : null;
  };
  const msg = list.at(-1);
  if (!msg) return { kind: 'start', msg: null, state: before(-1) };
  if (stageFits(msg, stageId)) return { kind: 'restore', msg, state: msg.stage.state ?? null };
  return { kind: 'reply', msg, state: before(list.length - 2) };
}
/** Keeps what the stage saved or wants said, with the reply it is about (or as the chat's start). */
export function keepStage(conv, stageId, msg, { state, tell }) {
  if (state !== undefined && JSON.stringify(state ?? null).length > MAX_STATE) throw new Error('A stage can keep at most 20,000 characters with a reply');
  const at = msg ? (stageFits(msg, stageId) ? msg.stage : (msg.stage = { id: stageId, of: sigOf(msg.content || '') })) : conv.stageStart?.id === stageId ? conv.stageStart : (conv.stageStart = { id: stageId });
  if (state !== undefined) at.state = state;
  if (tell !== undefined) at.tell = String(tell || '').slice(0, MAX_TELL);
}
/** What the stage wants the next reply to know, or ''. */
export function stageTells(conv) {
  const id = conv?.stageId;
  if (!id) return '';
  const own = [...(conv.messages || [])].reverse().find((m) => stageFits(m, id) && m.stage.tell !== undefined);
  const t = own ? own.stage.tell : conv.stageStart?.id === id ? conv.stageStart.tell : '';
  return t?.trim() ? `[From the panel beside this chat – follow it, never mention it]\n${t.trim()}` : '';
}

const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const inScript = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

const API = `(() => {
  const on = {};
  let at = null;
  const out = (m) => parent.postMessage({ stage: 1, at, ...m }, '*');
  const run = async (ev) => {
    at = ev.at ?? null;
    if (ev.state !== undefined) stage.state = ev.state;
    if (ev.names) stage.names = ev.names;
    if (ev.scene) stage.scene = ev.scene;
    if (ev.type === 'peek') return out({ type: 'shown', text: document.body.innerText.slice(0, 1500) });
    try {
      for (const f of on[ev.type] || []) await f(ev);
    } catch (e) { out({ type: 'error', text: String(e && e.message || e) }); }
  };
  window.stage = {
    state: null, names: { char: '', user: '' }, scene: {},
    on(type, f) { (on[type] ||= []).push(f); },
    save(state) { stage.state = state; out({ type: 'save', state: JSON.parse(JSON.stringify(state ?? null)) }); },
    tell(text) { out({ type: 'tell', text: String(text ?? '') }); },
    say(text) { out({ type: 'say', text: String(text ?? '') }); },
  };
  addEventListener('message', (e) => { if (e.source === parent && e.data && e.data.stageEvent) run(e.data.stageEvent); });
  addEventListener('error', (e) => out({ type: 'error', text: e.message }));
  addEventListener('load', () => {
    out({ type: 'ready' });
    let h = 0; // as tall as what it shows (the app sets the limits)
    const size = () => { const n = Math.ceil(document.body.getBoundingClientRect().height); if (n !== h) out({ type: 'size', height: (h = n) }); };
    new ResizeObserver(size).observe(document.body);
    size();
  });
})();`;

/** The frame's document: ours, with the user's page in a frame of its own inside. look: { name: css value } */
export function stageDocument(token, html, look = {}, api = API) {
  const vars = Object.entries(look).map(([k, v]) => `--${k}:${String(v).replace(/[;{}<]/g, '')}`).join(';');
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}; frame-src 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{${vars}}html,body{margin:0}body{box-sizing:border-box;display:flow-root;padding:10px 12px;font:15px/1.4 system-ui,sans-serif;color:var(--text);background:var(--bg)}button{font:inherit;color:var(--text);background:var(--bg-3);border:1px solid var(--line);border-radius:10px;padding:8px 12px;min-height:40px}</style><script>${JAIL}${api}</script></head><body>${noShadowHtml(html)}</body></html>`;
  const relay = `const inner = document.querySelector('iframe'), T = ${inScript(token)};
addEventListener('message', (e) => {
  if (e.source === inner.contentWindow && e.data && e.data.stage) parent.postMessage({ ...e.data, stage: T }, '*');
  else if (e.source === parent && e.data && e.data.stage === T) inner.contentWindow.postMessage({ stageEvent: e.data.event }, '*');
});`;
  // frame-src 'none' here is what keeps the page inside from going to an address; its own document is not one
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}; frame-src 'none'"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block;overflow:hidden}</style></head><body><iframe sandbox="allow-scripts" srcdoc="${escAttr(page)}"></iframe><script>${relay}</script></body></html>`;
}

/** What a stage's page must keep to: for the ✨ button's model and for agents (read_stage, decision 576). */
export const STAGE_RULES = `A stage is one small HTML page shown in a panel above a roleplay chat on a phone (about 390 px wide, 260 px high, light or dark): body content with <style> and <script>, no <html> or <head>. Everything inline: it has no internet, no files, no localStorage, no iframes. Use the colours var(--bg), var(--bg-3), var(--text), var(--line), var(--accent). Touch targets at least 40 px.

The page has a global object "stage":
- stage.on('start', fn): a new chat, no reply yet. stage.on('reply', fn(e)): a new reply came: e.text (the reply), e.you (the user's last message), e.data (see below). stage.on('restore', fn): show stage.state again (the chat was opened, or an older version of a reply is shown).
- stage.state: what you saved with the reply before (null at first). In 'reply', compute the new state from it and call stage.save(newState). Never add things up anywhere else: a reply can be taken back.
- stage.names.char, stage.names.user; stage.scene: an object with the scene sheet's fields, if the user keeps one.
- stage.tell(text): an instruction every next reply follows until you call it again ('' ends it).
- stage.say(text): puts text into the user's message box; they send it themselves. Use it for dice and choices.
To get numbers or facts from the replies, call stage.tell in 'start' and 'reply' with an instruction such as: End every reply with <stage>{"trust": -2 to 2}</stage>, how much it changed. The block is hidden from the user and arrives as e.data (null when it is missing: then keep the state).
Draw in one function show() from stage.state, called by all three events.`;
export const STAGE_WRITER = `You write "stages". ${STAGE_RULES}

Answer with the page's HTML only, in one \`\`\`html block.`;
/** The page in a model's answer. */
export function stageFromAnswer(text) {
  const s = String(text || '');
  const m = /```(?:html)?\s*\n([\s\S]*?)(?:```|$)/i.exec(s);
  const html = (m ? m[1] : s).trim();
  return /<\w+[\s>]/.test(html) ? html : '';
}

export const READY_STAGES = [
  {
    name: 'Bonds',
    about: 'Trust, affection and tension, moved by each reply',
    html: `<style>.r{display:grid;grid-template-columns:82px 1fr 34px;gap:10px;align-items:center;margin:12px 0}.b{height:10px;border-radius:5px;background:var(--bg-3);overflow:hidden}.b i{display:block;height:100%;background:var(--accent);transition:width .4s}h3{margin:0;font-size:15px}</style>
<h3 id="who"></h3><div id="list"></div>
<script>
const KEYS = ['trust', 'affection', 'tension'];
const FRESH = { trust: 20, affection: 10, tension: 10 };
const ASK = 'End every reply with <stage>{"trust": n, "affection": n, "tension": n}</stage>, where each n from -5 to 5 says how much this reply changed how {{char}} feels about {{user}}. Now (0 to 100): ';
function show() {
  const s = stage.state || FRESH;
  document.getElementById('who').textContent = stage.names.char + ' → ' + stage.names.user;
  document.getElementById('list').innerHTML = KEYS.map((k) => '<div class="r"><span>' + k + '</span><div class="b"><i style="width:' + s[k] + '%"></i></div><b>' + s[k] + '</b></div>').join('');
}
const ask = () => stage.tell(ASK + KEYS.map((k) => k + ' ' + (stage.state || FRESH)[k]).join(', ') + '. Let these show in how {{char}} acts.');
stage.on('start', () => { show(); ask(); });
stage.on('restore', show);
stage.on('reply', (e) => {
  const s = { ...(stage.state || FRESH) };
  for (const k of KEYS) s[k] = Math.max(0, Math.min(100, s[k] + Math.max(-5, Math.min(5, Number(e.data && e.data[k]) || 0))));
  stage.save(s); show(); ask();
});
</script>`,
  },
  {
    name: 'Dice and pack',
    about: 'Health, coins, things carried, and a d20 that goes into your message',
    html: `<style>.t{display:flex;gap:16px;margin-bottom:10px}.d{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}#items{color:var(--text)}</style>
<div class="t"><b id="hp"></b><b id="gold"></b></div>
<div class="d"><button data-m="0">🎲 d20</button><button data-m="2">🎲 d20+2</button><button data-m="5">🎲 d20+5</button></div>
<div id="items"></div>
<script>
const FRESH = { hp: 20, gold: 10, items: ['a small knife'] };
function show() {
  const s = stage.state || FRESH;
  document.getElementById('hp').textContent = '❤ ' + s.hp + '/20';
  document.getElementById('gold').textContent = '🪙 ' + s.gold;
  document.getElementById('items').textContent = '🎒 ' + (s.items.join(', ') || 'nothing');
}
function ask() {
  const s = stage.state || FRESH;
  stage.tell('{{user}} has ' + s.hp + ' of 20 health, ' + s.gold + ' coins, and carries: ' + (s.items.join(', ') || 'nothing') + '. When {{user}} gives a dice result, 10 or more succeeds, 20 is brilliant, 1 a disaster. If the reply changes any of this, end it with <stage>{"hp": change, "gold": change, "add": ["thing"], "remove": ["thing"]}</stage>.');
}
stage.on('start', () => { show(); ask(); });
stage.on('restore', show);
stage.on('reply', (e) => {
  const s = JSON.parse(JSON.stringify(stage.state || FRESH)), d = e.data || {};
  s.hp = Math.max(0, Math.min(20, s.hp + (Number(d.hp) || 0)));
  s.gold = Math.max(0, s.gold + (Number(d.gold) || 0));
  const gone = [].concat(d.remove || []).map((x) => String(x).toLowerCase());
  s.items = s.items.filter((x) => !gone.includes(x.toLowerCase())).concat([].concat(d.add || []).map(String)).slice(-30);
  stage.save(s); show(); ask();
});
document.querySelectorAll('button').forEach((b) => b.onclick = () => {
  const r = 1 + Math.floor(Math.random() * 20), m = Number(b.dataset.m);
  stage.say('🎲 ' + (r + m) + (m ? ' (' + r + '+' + m + ')' : ''));
});
</script>`,
  },
];
