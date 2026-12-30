// 🎭 Stages in the app (decision 572): the panel above a chat, and the sheet to pick, write and edit them.
import { $, chatPersona, convIsRp, el, hooks, iconOnly, state, toast, uid, userName } from './core.js';
import { guardBack, guardForm, openSheet, persist } from './chatlist.js';
import { saveSettings } from '../store.js';
import { streamJob } from '../wholejobs.js';
import { cutOff, cutWords } from '../transient.js';
import { parseTracker } from '../tracker.js';
import { READY_STAGES, STAGE_RULES, STAGE_WRITER, keepStage, stageData, stageDocument, stageFromAnswer, stageStep, stripStage } from '../stages.js';
import { stripChoices } from '../choices.js';

if (!Array.isArray(state.settings.stages)) state.settings.stages = [];
const MAX_HTML = 200000;
const byId = (id) => state.settings.stages.find((s) => s.id === id);
const stageOf = (conv = state.current) => (conv?.stageId && byId(conv.stageId)) || null;

let live = null; // { conv, stage, frame, token, ready, told, at: Map(n → msg), n, errors }

function close() {
  live?.frame.remove();
  live = null;
}
function look() {
  const css = getComputedStyle(document.documentElement);
  return Object.fromEntries(['bg', 'bg-3', 'text', 'line', 'accent'].map((k) => [k, css.getPropertyValue(`--${k}`).trim()]));
}
/**
 * A new chat starts with its character's stage (decision 576), until the first message: then it is the chat's own.
 * One picked by hand (also None, '') stays. stageFrom: it came with the character.
 */
function startStage(conv) {
  if (!conv || conv.messages.some((m) => !m.greeting) || (conv.stageId !== undefined && !conv.stageFrom)) return;
  const p = convIsRp(conv) ? chatPersona(conv) : null;
  if (p?.stageId && byId(p.stageId)) Object.assign(conv, { stageId: p.stageId, stageFrom: p.id });
  else if (conv.stageFrom) {
    delete conv.stageId;
    delete conv.stageFrom;
  }
}
/** The panel as the open chat wants it, and the news for its page. Called whenever the chat is drawn; cheap when nothing changed. */
function sync() {
  const conv = state.current;
  startStage(conv);
  const st = stageOf(conv);
  $('#stage-box').hidden = !st;
  if (!st) return close();
  const id = `${conv.id}|${st.id}|${st.at || 0}`;
  if (live?.id !== id) {
    close();
    const frame = el('iframe', 'stage-frame');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.title = st.name;
    live = { id, conv, stage: st, frame, token: uid(), ready: false, told: '', at: new Map(), n: 0, errors: 0 };
    frame.srcdoc = stageDocument(live.token, st.html, look());
    $('#stage-name').textContent = `🎭 ${st.name}`;
    $('#stage-view').style.height = '';
    $('#stage-view').replaceChildren(frame);
  }
  const small = !!conv.stageSmall;
  $('#stage-view').hidden = small;
  $('#stage-fold').textContent = small ? '▾' : '▴';
  $('#stage-fold').setAttribute('aria-label', small ? 'Show the stage' : 'Hide the stage');
  if (live.ready) news();
}
function news() {
  const { conv, stage } = live;
  const step = stageStep(conv, stage.id);
  const text = String(step.msg?.content || '');
  const mark = `${step.kind === 'start' ? 'start' : conv.messages.indexOf(step.msg)}|${text.length}|${text.slice(-60)}|${step.kind === 'start' ? '' : JSON.stringify(step.state)}`;
  if (live.told === mark) return;
  live.told = mark;
  const at = ++live.n;
  live.at.set(at, step.msg);
  live.at.delete(at - 5);
  const me = chatPersona(conv);
  const you = step.msg ? conv.messages.slice(0, conv.messages.indexOf(step.msg)).reverse().find((m) => m.role === 'user')?.content : '';
  send({
    type: step.kind,
    at,
    state: step.state,
    names: { char: me?.card?.nickname || me?.name || '', user: userName(conv) },
    scene: Object.fromEntries(parseTracker(conv.tracker?.text || '')),
    ...(step.kind === 'reply' ? { text: stripStage(stripChoices(text)), you: typeof you === 'string' ? you : '', data: stageData(text) } : {}),
  });
}
const send = (event) => live.frame.contentWindow?.postMessage({ stage: live.token, event }, '*');

window.addEventListener('message', (e) => {
  const m = e.data;
  if (!live || e.source !== live.frame.contentWindow || m?.stage !== live.token) return;
  if (m.type === 'ready') {
    live.ready = true;
    return news();
  }
  if (m.type === 'error') {
    if (live.errors++ < 2) toast(`The stage “${live.stage.name}” has a mistake in it: ${String(m.text).slice(0, 160)}`, 5000);
    return;
  }
  if (m.type === 'size') {
    $('#stage-view').style.height = `min(${Math.max(56, Math.min(2000, Number(m.height) || 0))}px, 40dvh)`;
    return;
  }
  if (m.type === 'say') {
    const i = $('#input');
    const t = String(m.text || '').slice(0, 2000);
    i.value = i.value.trim() ? `${i.value.trimEnd()} ${t}` : t;
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (m.type !== 'save' && m.type !== 'tell') return;
  const { conv, stage } = live;
  const msg = m.at == null ? null : live.at.get(m.at);
  if (m.at != null && !live.at.has(m.at)) return; // about a reply from long ago
  if (msg && !conv.messages.includes(msg)) return; // deleted meanwhile
  try {
    keepStage(conv, stage.id, msg, m.type === 'save' ? { state: m.state ?? null } : { tell: m.text });
  } catch (err) {
    return toast(err.message, 4000);
  }
  // its own news, not something to tell it again
  const step = stageStep(conv, stage.id);
  if (step.kind === 'restore') live.told = `${conv.messages.indexOf(step.msg)}|${step.msg.content.length}|${step.msg.content.slice(-60)}|${JSON.stringify(step.state)}`;
  if (conv.messages.some((x) => !x.greeting)) persist(conv);
});

hooks.stageSync = sync;
$('#stage-fold').onclick = () => {
  state.current.stageSmall = !state.current.stageSmall || undefined;
  sync();
  if (state.current.messages.some((x) => !x.greeting)) persist();
};
$('#stage-open').onclick = () => openStages();

// ---------- the sheet ----------
let editing = null;
function use(id) {
  const c = state.current;
  c.stageId = id || '';
  delete c.stageFrom;
  if (c.messages.some((x) => !x.greeting)) persist();
  sync();
}
function openStages() {
  editing = null;
  render();
  openSheet('#stage-sheet', true);
}
function render() {
  $('#stage-edit').hidden = !editing;
  $('#stage-main').hidden = !!editing;
  if (editing) return;
  const list = $('#stage-list');
  list.innerHTML = '';
  const row = (name, sub, on, pick, ...acts) => {
    const r = el('div', 'persona-item');
    const b = el('button', 'persona-text stage-pick');
    b.append(el('div', 'persona-title', `${on ? '✓ ' : ''}${name}`), el('div', 'persona-desc', sub));
    b.setAttribute('aria-pressed', String(on));
    b.onclick = pick;
    r.append(b, ...acts);
    list.append(r);
  };
  const cur = stageOf()?.id || '';
  row('None', 'This chat has no stage', !cur, () => (use(''), openSheet('#stage-sheet', false)));
  for (const s of state.settings.stages) {
    const ed = iconOnly('✏', 'Edit', 'act act-icon');
    ed.onclick = () => edit(s);
    row(s.name, s.about || 'Your own', s.id === cur, () => (use(s.id), openSheet('#stage-sheet', false)), ed);
  }
  for (const r of readyLeft())
    row(r.name, r.about, false, () => {
      use(takeReady(r));
      openSheet('#stage-sheet', false);
    });
}
/** A ready-made stage becomes one of the user's own → its id. */
function takeReady(r) {
  const s = { id: 'st_' + uid().slice(0, 8), ready: r.name, name: r.name, about: r.about, html: r.html, at: Date.now() };
  state.settings.stages.push(s);
  saveSettings(state.settings);
  return s.id;
}
const readyLeft = () => READY_STAGES.filter((x) => !state.settings.stages.some((s) => s.ready === x.name));
// the character editor's list (decision 576)
hooks.stageOptions = () => [['', 'None'], ...state.settings.stages.map((s) => [s.id, s.name]), ...readyLeft().map((r) => ['ready:' + r.name, r.name])];
hooks.stageTake = (v) => (String(v).startsWith('ready:') ? takeReady(READY_STAGES.find((r) => 'ready:' + r.name === v)) : v || undefined);

/**
 * Runs a page out of sight, in the same closed frame, through a chat's start, a reply and a reopened chat → what it
 * showed, saved and told, and its mistakes. For agents, who cannot see it (decision 576).
 */
async function tryStage(html, { text = 'She smiles and takes your hand.', data = null } = {}) {
  const frame = el('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:260px;border:0;opacity:0;pointer-events:none;z-index:-1';
  const token = uid();
  const got = { errors: [], shown: '' };
  let hit = () => {};
  const listen = (e) => {
    const m = e.data;
    if (e.source !== frame.contentWindow || m?.stage !== token) return;
    if (m.type === 'error') got.errors.push(String(m.text).slice(0, 300));
    else if (m.type === 'save') got.state = m.state ?? null;
    else if (m.type === 'tell') got.tell = String(m.text || '').slice(0, 1500);
    else if (m.type === 'shown') got.shown = String(m.text || '');
    hit(m.type);
  };
  const until = (type, ms) => new Promise((res) => {
    const t = setTimeout(() => res(false), ms);
    hit = (x) => x === type && (clearTimeout(t), res(true));
  });
  const post = (event) => frame.contentWindow?.postMessage({ stage: token, event }, '*');
  const step = async (event) => {
    delete got.tell;
    post({ at: 1, names: { char: 'Mira', user: 'Alex' }, scene: {}, ...event });
    await new Promise((r) => setTimeout(r, 300));
    const seen = until('shown', 2000);
    post({ type: 'peek' });
    if (!(await seen)) got.errors.push(`it stopped answering after the "${event.type}" event`);
    return { shown: got.shown.trim(), ...(got.tell !== undefined ? { tell: got.tell } : {}) };
  };
  window.addEventListener('message', listen);
  try {
    const ready = until('ready', 5000);
    frame.srcdoc = stageDocument(token, html, look());
    document.body.append(frame);
    if (!(await ready)) return { errors: [...got.errors, 'the page did not start within 5 seconds'] };
    const start = await step({ type: 'start', state: null });
    const reply = await step({ type: 'reply', state: got.state ?? null, text, you: 'Hello.', data });
    const state = got.state ?? null;
    const restore = await step({ type: 'restore', state });
    return { errors: [...new Set(got.errors)].slice(0, 5), start, reply: { ...reply, state }, restore };
  } finally {
    window.removeEventListener('message', listen);
    frame.remove();
  }
}
// ---------- a stage that came with a character card (decision 613) ----------
/** What goes into the card of a character with this stage. */
const stageCard = (id) => {
  const s = byId(id) || READY_STAGES.find((r) => 'ready:' + r.name === id);
  return s ? { name: s.name, about: s.about || '', html: s.html } : null;
};
/** The stage in a card someone made: only its name, a line about it and its page, as text. → or null */
const stageFromCard = (v) => (v && typeof v.html === 'string' && v.html.trim() && v.html.length <= MAX_HTML ? { name: String(v.name || 'Stage').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Stage', about: String(v.about || '').replace(/\s+/g, ' ').trim().slice(0, 200), html: v.html } : null);
let offered = null; // { resolve }
const answer = (yes) => {
  const o = offered;
  offered = null;
  openSheet('#stage-ask-sheet', false);
  o?.resolve(yes);
};
/** Asks whether to add it, with its code to read. → the stage's id, or '' – a page you have already is not asked about again. */
async function offerStage(s, who) {
  const have = state.settings.stages.find((x) => x.html === s.html);
  if (have) return have.id;
  const ready = readyLeft().find((r) => r.html === s.html);
  if (ready) return takeReady(ready);
  offered?.resolve(false);
  $('#sa-title').textContent = `Add the stage “${s.name}”?`;
  $('#sa-who').textContent = `It came with ${who}'s card. New chats with ${who} would start with it.`;
  $('#sa-about').textContent = s.about;
  $('#sa-about').hidden = !s.about;
  $('#sa-code').textContent = s.html;
  const yes = await new Promise((resolve) => {
    offered = { resolve };
    openSheet('#stage-ask-sheet', true);
  });
  if (!yes) return '';
  const name = state.settings.stages.some((x) => x.name.toLowerCase() === s.name.toLowerCase()) ? `${s.name} (${who})`.slice(0, 60) : s.name;
  const made = { id: 'st_' + uid().slice(0, 8), name, about: s.about, html: s.html, at: Date.now() };
  state.settings.stages.push(made);
  saveSettings(state.settings);
  return made.id;
}
$('#sa-go').onclick = () => answer(true);
$('#sa-no').onclick = () => answer(false);
// closed another way: it is left out
new MutationObserver(() => offered && !$('#stage-ask-sheet').classList.contains('open') && answer(false)).observe($('#stage-ask-sheet'), { attributes: true, attributeFilter: ['class'] });
const usersOf = (id) => state.settings.personas.filter((p) => p.stageId === id);
/** For the agents' tools read_stage and save_stage (creatortools.js). */
hooks.stages = {
  rules: STAGE_RULES,
  list: () => [...state.settings.stages.map((s) => ({ id: s.id, name: s.name, users: usersOf(s.id).map((p) => p.name) })), ...readyLeft().map((r) => ({ id: 'ready:' + r.name, name: r.name, users: [], ready: true }))],
  read: (id) => byId(id)?.html ?? READY_STAGES.find((r) => 'ready:' + r.name === id)?.html ?? null,
  nameOf: (id) => byId(id)?.name || '',
  try: tryStage,
  card: stageCard,
  fromCard: stageFromCard,
  offer: offerStage,
  max: MAX_HTML,
  save: ({ id, name, html, personaId }) => {
    const have = id ? byId(hooks.stageTake(id)) : null;
    const s = have || { id: 'st_' + uid().slice(0, 8) };
    Object.assign(s, { name, html, at: Date.now() });
    if (!have) state.settings.stages.push(s);
    const p = personaId && state.settings.personas.find((x) => x.id === personaId);
    if (p) p.stageId = s.id;
    saveSettings(state.settings);
    sync();
    return { id: s.id };
  },
};
function edit(s) {
  editing = s;
  $('#stage-e-name').value = s.name;
  $('#stage-e-html').value = s.html;
  $('#stage-e-wish').value = '';
  $('#stage-e-del').hidden = !byId(s.id);
  render();
  guardForm($('#stage-edit'));
}
$('#stage-new').onclick = () => edit({ id: 'st_' + uid().slice(0, 8), name: '', html: '' });
guardBack('#stage-e-back', '#stage-edit', () => {
  editing = null;
  render();
});
$('#stage-e-file').onchange = async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f || !editing) return;
  if (f.size > MAX_HTML) return toast('A stage is one page of at most 200 KB');
  $('#stage-e-html').value = await f.text();
  if (!$('#stage-e-name').value) $('#stage-e-name').value = f.name.replace(/\.\w+$/, '');
};
$('#stage-e-load').onclick = () => $('#stage-e-file').click();
$('#stage-e-save').onclick = () => {
  const name = $('#stage-e-name').value.trim();
  const html = $('#stage-e-html').value;
  if (!name) return toast('Give the stage a name');
  if (!html.trim()) return toast('Let AI write the page, or paste one');
  if (html.length > MAX_HTML) return toast('A stage is one page of at most 200 KB');
  const s = byId(editing.id) || editing;
  Object.assign(s, { name, html, at: Date.now() });
  if (!byId(s.id)) state.settings.stages.push(s);
  saveSettings(state.settings);
  use(s.id);
  editing = null;
  openSheet('#stage-sheet', false);
};
$('#stage-e-del').onclick = () => {
  if (!confirm(`Delete the stage “${editing.name}”? Chats that use it go on without one.`)) return;
  state.settings.stages = state.settings.stages.filter((x) => x.id !== editing.id);
  for (const p of usersOf(editing.id)) delete p.stageId;
  saveSettings(state.settings);
  editing = null;
  render();
  sync();
};
$('#stage-e-write').onclick = async () => {
  const wish = $('#stage-e-wish').value.trim();
  if (!wish) return toast('Say what the stage should show or do');
  const btn = $('#stage-e-write');
  const mine = editing;
  const now = $('#stage-e-html').value.trim();
  btn.disabled = true;
  btn.textContent = 'Writing…';
  try {
    const model = hooks.chatModelForJobs?.(state.current) || state.current.model || state.settings.model;
    const text = await new Promise((resolve, reject) => {
      let out = '';
      streamJob(state.settings, state.models, { model, sessionId: uid() + '-stage', temperature: 0.4, messages: [{ role: 'system', content: STAGE_WRITER }, { role: 'user', content: now ? `The page now:\n\`\`\`html\n${now}\n\`\`\`\n\nChange it: ${wish}\n\nAnswer with the whole page.` : `Write this stage: ${wish}` }] }, { onContent: (t) => (out += t), onReasoning: () => {}, onDone: (why) => (cutOff(why) ? reject(new Error(cutWords(why))) : resolve(out)), onError: reject });
    });
    const html = stageFromAnswer(text);
    if (editing !== mine) return;
    if (!html) return toast('The model gave no page – try again, or with another model', 4000);
    $('#stage-e-html').value = html;
    if (!$('#stage-e-name').value.trim()) $('#stage-e-name').value = wish.split(/\s+/).slice(0, 4).join(' ').slice(0, 40);
    toast('Written – Save to use it here');
  } catch (e) {
    toast('Could not write it: ' + (e.message || e), 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Write it with AI';
  }
};
$('#cm-stage').onclick = () => {
  openSheet('#chat-menu', false);
  openStages();
};
