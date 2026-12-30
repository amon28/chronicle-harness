// /council <question> (decision 616): the same question to 2–4 models you tick; their answers in tabs in the chat, then one
// answer a model of your choice makes of them, with where they disagree. Only that one answer is what later replies see.
import { streamChat } from '../api.js';
import { answered, beforeIt, COUNCIL_MAX, COUNCIL_MIN, councilCost, councilModels, councilPicks, costWords, judgeMessages } from '../council.js';
import { isLocalModel, withoutThoughts } from '../localllm.js';
import { hydrateRich } from '../markdown.js';
import { onlyLooking } from '../rp.js';
import { btwMessages } from '../sidequestion.js';
import { autoTitle, openSheet, persist } from './chatlist.js';
import { chooseOne } from './choose.js';
import { $, chatPersona, convIsRp, copyText, el, fmtTokens, hooks, picturesUnsure, pref, renderMarkdown, state, toast } from './core.js';
import { apiMessages, autoGrow } from './engine.js';
import { setPref } from './extras.js';
import { modelName, renderMessages, rerenderLast } from './render.js';

const estimate = (messages) => Math.ceil(messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : (m.content || []).reduce((k, p) => k + (p.text?.length || 4000), 0)), 0) / 3.6);

// ---------- the sheet: the question, who is asked, who merges ----------
let picks = [];
let asked = null; // { conv, history }: the chat the sheet was opened for

/** The chat as the next reply would see it, without tools; or nothing of it. */
const historyOf = (conv) => (conv.messages.length ? onlyLooking(conv, state.settings, () => apiMessages(conv, { agent: false, modelId: hooks.modelHere(conv)?.model })) : []);
/** What each is sent: the chat and the question (btwMessages writes tool steps out as text), or the question alone. */
function requestFor(question) {
  if (!$('#council-ctx').checked || !asked.history.length) return [{ role: 'user', content: question }];
  return [...btwMessages(asked.history, '').slice(0, -1), { role: 'user', content: question }];
}

hooks.openCouncil = (question = '') => {
  const conv = state.current;
  if (state.stream) return toast('Wait for the reply to finish');
  // an agent's session would not know what was said here, and would have to start over to learn it
  if (conv.acp || hooks.ccShown?.()) return toast('/council asks chat models, and this chat belongs to an agent – open a new chat with a normal model for it', 5000);
  if (convIsRp(conv)) return toast('/council is for questions. In a roleplay, ⋯ › “three more versions” under a reply compares takes', 5000);
  const list = councilModels(state.settings, state.models);
  if (list.length < COUNCIL_MIN) return toast('/council needs two models that can be asked – add one in Settings › Account & models', 5000);
  asked = { conv, history: historyOf(conv) };
  picks = councilPicks(list, { last: pref('councilModels') || [], here: hooks.modelHere(conv)?.model, favs: state.settings.favModels || [] });
  $('#council-q').value = question;
  $('#council-search').value = '';
  $('#council-search').hidden = list.length < 12;
  $('#council-ctx').checked = !!asked.history.length;
  $('#council-ctx').closest('label').hidden = !conv.messages.length;
  drawPicks();
  openSheet('#council-sheet', true);
  return true;
};

function drawPicks() {
  const list = councilModels(state.settings, state.models);
  const q = $('#council-search').value.trim().toLowerCase();
  const name = (m) => m.name || m.id;
  const fav = new Set(state.settings.favModels || []);
  const rank = (m) => (fav.has(m.id) ? 0 : 1);
  const shown = list.filter((m) => !q || name(m).toLowerCase().includes(q) || m.id.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b) || name(a).localeCompare(name(b), undefined, { sensitivity: 'base', numeric: true }));
  $('#council-models').replaceChildren(
    ...shown.slice(0, 80).map((m) => {
      const l = el('label', 'toggle small');
      const c = el('input');
      c.type = 'checkbox';
      c.value = m.id;
      c.checked = picks.includes(m.id);
      c.disabled = !c.checked && picks.length >= COUNCIL_MAX;
      c.onchange = () => {
        picks = c.checked ? [...picks, m.id] : picks.filter((x) => x !== m.id);
        for (const x of $('#council-models').querySelectorAll('input')) x.disabled = !x.checked && picks.length >= COUNCIL_MAX;
        drawJudge();
      };
      const price = m.cost?.text?.input?.price;
      l.append(c, el('span', null, `${fav.has(m.id) ? '★ ' : ''}${name(m)}`), el('small', 'dim', isLocalModel(m.id) ? 'on this phone' : price == null ? '' : price ? `$${price} / $${m.cost.text.output?.price ?? '?'} per M` : 'free'));
      return l;
    }),
    ...(shown.length > 80 ? [el('p', 'hint', `${shown.length - 80} more – search for one`)] : shown.length ? [] : [el('p', 'hint', 'No matches.')]),
  );
  drawJudge();
}
function drawJudge() {
  const sel = $('#council-judge');
  const list = councilModels(state.settings, state.models);
  const was = sel.value || pref('councilJudge');
  const opt = (m) => {
    const o = el('option', null, m.name || m.id);
    o.value = m.id;
    return o;
  };
  const group = (label, ms) => {
    const g = el('optgroup');
    g.label = label;
    g.append(...ms.map(opt));
    return g;
  };
  sel.replaceChildren(...(picks.length ? [group('One of them', list.filter((m) => picks.includes(m.id)))] : []), group('Another model', list.filter((m) => !picks.includes(m.id))));
  const here = hooks.modelHere(asked.conv)?.model;
  sel.value = [was, here, picks[0], list[0].id].find((id) => id && list.some((m) => m.id === id));
  drawCost();
}
function drawCost() {
  const n = picks.length;
  const go = $('#council-go');
  go.textContent = n < COUNCIL_MIN ? `Tick ${COUNCIL_MIN - n} more` : `Ask ${n} models`;
  go.disabled = n < COUNCIL_MIN;
  $('#council-cost').textContent = n < COUNCIL_MIN ? '' : costWords(councilCost(state.models, picks, $('#council-judge').value, estimate(requestFor($('#council-q').value))), fmtTokens);
}

function ask() {
  const { conv } = asked;
  const question = $('#council-q').value.trim();
  if (!question) return toast('Write the question');
  if (state.current !== conv || state.runs.has(conv.id)) return toast('This chat is busy or no longer open – try again');
  const judge = $('#council-judge').value;
  const messages = requestFor(question);
  setPref('councilModels', [...picks]);
  setPref('councilJudge', judge);
  openSheet('#council-sheet', false);
  const before = $('#council-ctx').checked ? beforeIt(conv.messages) : '';
  conv.messages.push({ role: 'user', content: question, at: Date.now() });
  const msg = { role: 'assistant', content: '', model: judge, personaId: chatPersona(conv).id, streaming: true, at: Date.now(), council: { judge, before, question, answers: picks.map((model) => ({ model, text: '' })) } };
  conv.messages.push(msg);
  renderMessages();
  persist(conv);
  runCouncil(conv, msg, messages);
}

// ---------- asking and merging ----------
/** One request; text arrives in onText. → { error } – never throws. Its cancel goes into `stops`. */
export function requestText(conv, { model, messages, tag }, stops, onText) {
  return new Promise((resolve) => {
    let text = '';
    const h = streamChat(state.settings, { model, messages, sessionId: `${conv.id}-${tag}`, kind: 'helper', notePictures: picturesUnsure }, {
      onContent: (t) => onText((text += t)),
      onReasoning: () => {},
      onDone: () => resolve({ text }),
      onError: (e) => resolve({ text, error: String(e?.message || e).slice(0, 300) }),
    });
    stops.add(() => {
      h?.cancel?.();
      resolve({ text, stopped: true }); // a cancelled request need not say that it ended
    });
  });
}
async function runCouncil(conv, msg, messages) {
  const council = msg.council;
  const stops = new Set();
  const run = { stopped: false, cancel: () => ((run.stopped = true), stops.forEach((f) => f())) };
  hooks.beginRun(conv, run); // Stop, the notification and saving while it is written are the same as for any reply
  const one = async (a) => {
    if (run.stopped) return;
    a.busy = true;
    const r = await requestText(conv, { model: a.model, messages, tag: 'council' }, stops, (t) => {
      if (run.stopped) return;
      a.text = withoutThoughts(t);
      paint(council);
    });
    a.text = withoutThoughts(r.text).trim();
    delete a.busy;
    if (r.stopped) a.cut = true;
    else if (r.error) a.error = r.error;
    else if (!a.text) a.error = 'it sent no answer';
    paint(council);
  };
  try {
    // two models do not fit into a phone's memory: those take turns, the others all write at once
    const phone = council.answers.filter((a) => isLocalModel(a.model));
    await Promise.all([...council.answers.filter((a) => !phone.includes(a)).map(one), phone.reduce((p, a) => p.then(() => one(a)), Promise.resolve())]);
    if (!run.stopped) await merge(conv, msg, stops, run);
  } finally {
    finish(conv, msg, run);
  }
}
async function merge(conv, msg, stops, run) {
  const council = msg.council;
  const good = answered(council);
  delete council.error;
  if (!good.length) return void (msg.error = `None of them answered. ${council.answers.map((a) => `${modelName(a.model)}: ${a.error || 'stopped'}`).join(' · ')}`.slice(0, 600));
  if (good.length === 1) {
    msg.content = good[0].text;
    msg.model = good[0].model;
    council.only = true; // nothing to merge: the one answer there is
    return;
  }
  council.merging = true;
  paint(council);
  msg.model = council.judge;
  const r = await requestText(conv, { model: council.judge, messages: judgeMessages(council.question, good.map((a) => ({ name: modelName(a.model), text: a.text })), council.before), tag: 'council' }, stops, (t) => {
    if (run.stopped) return;
    msg.content = withoutThoughts(t);
    if (state.current === conv) rerenderLast();
  });
  msg.content = withoutThoughts(r.text).trim();
  if (r.error || (!msg.content && !r.stopped)) council.error = r.error || 'it sent no answer';
  if (r.stopped && msg.content) council.cut = true;
}
function finish(conv, msg, run) {
  delete msg.council.merging;
  msg.council.done = true;
  hooks.holdPics?.(conv, msg);
  msg.streaming = false;
  hooks.endRun(conv, run, { finished: true });
  if (state.current === conv) rerenderLast();
  hooks.updateContextChip?.();
  persist(conv).then(() => {
    if (msg.content && !msg.error && pref('autoTitle') && !conv.titleSource) hooks.afterReply?.(autoTitle(conv), false);
  });
}
/** Merge again: the merging failed, was stopped, or the app was closed meanwhile. The answers are not asked for again. */
async function mergeAgain(conv, msg) {
  if (state.runs.has(conv.id)) return toast('Wait for the reply to finish');
  if (conv.messages.at(-1) !== msg) return toast('The chat has gone on – ask the council again', 4000);
  const list = councilModels(state.settings, state.models);
  const ids = [...new Set([msg.council.judge, ...msg.council.answers.map((a) => a.model)])].filter((id) => list.some((m) => m.id === id));
  const judge = await chooseOne('Who merges the answers?', ids.map((id) => ({ label: modelName(id), value: id })));
  if (!judge || state.runs.has(conv.id) || conv.messages.at(-1) !== msg) return;
  const stops = new Set();
  const run = { stopped: false, cancel: () => ((run.stopped = true), stops.forEach((f) => f())) };
  msg.council.judge = judge;
  for (const k of ['cut', 'error']) delete msg.council[k];
  for (const k of ['cut', 'error']) delete msg[k];
  msg.content = '';
  msg.streaming = true;
  hooks.beginRun(conv, run);
  if (state.current === conv) rerenderLast();
  try {
    await merge(conv, msg, stops, run);
  } finally {
    finish(conv, msg, run);
  }
}

// ---------- in the chat: the answers in tabs above the merged one ----------
const tabOf = new WeakMap(); // council → the open tab (its number; -1: none)
const nodes = new WeakMap(); // council → the box on screen
let seq = 0;
const idOf = new WeakMap();

/**
 * The box for a message. While the reply is written the message is built anew many times a second: the box on screen
 * then stays (its _src says it is the same one, see swapParts in render.js) and is only drawn once it is really shown.
 */
hooks.councilNode = (msg) => {
  const c = msg.council;
  if (!idOf.has(c)) idOf.set(c, ++seq);
  const node = el('div', 'council');
  if (msg.streaming) {
    node._src = `council:${idOf.get(c)}`;
    queueMicrotask(() => node.isConnected && (nodes.set(c, node), draw(node, msg)));
  } else {
    nodes.set(c, node);
    draw(node, msg);
  }
  node._msg = msg;
  return node;
};
const due = new Set();
/** An answer grew: the box is drawn again, at most five times a second. */
function paint(c) {
  if (due.has(c)) return;
  due.add(c);
  setTimeout(() => {
    due.delete(c);
    const node = nodes.get(c);
    if (node?.isConnected) draw(node, node._msg);
  }, 200);
}
function draw(node, msg) {
  const c = msg.council;
  const live = !!msg.streaming;
  const open = tabOf.has(c) ? tabOf.get(c) : live && !c.merging ? 0 : -1;
  const tabs = el('div', 'council-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'The answers of each model');
  c.answers.forEach((a, i) => {
    const mark = a.error ? '⚠' : a.cut || (!live && (a.busy || !a.text)) ? '⏹' : live && a.busy ? '…' : a.text ? '✓' : '…';
    const b = el('button', 'chip' + (i === open ? ' active' : ''), `${modelName(a.model)} ${mark}`);
    b.type = 'button';
    b.setAttribute('aria-expanded', String(i === open));
    b.onclick = () => {
      tabOf.set(c, i === open ? -1 : i);
      draw(node, msg);
    };
    tabs.append(b);
  });
  const parts = [tabs];
  const a = c.answers[open];
  if (a) {
    const box = el('div', 'council-answer');
    const md = el('div', 'md');
    if (a.text) md.innerHTML = renderMarkdown(a.text);
    else if (live && !a.error && !a.cut) md.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';
    if (a.text && !(live && a.busy)) hydrateRich(md).catch(() => {});
    box.append(md);
    if (a.error) box.append(el('div', 'msg-error', a.error));
    else if (a.cut || (!live && (a.busy || !a.text))) box.append(el('div', 'hint', 'Stopped before it was finished.'));
    if (a.text && !(live && a.busy)) {
      const copy = el('button', 'act', 'Copy this answer');
      copy.type = 'button';
      copy.onclick = () => copyText(a.text);
      box.append(copy);
    }
    parts.push(box);
  }
  const n = answered(c).length;
  if (c.merging) parts.push(el('div', 'hint council-note', `${modelName(c.judge)} makes one answer of them:`));
  else if (c.only) parts.push(el('div', 'hint council-note', `Only ${modelName(msg.model)} answered, so there was nothing to merge:`));
  else if (!live && msg.content && !c.error && !c.cut) parts.push(el('div', 'hint council-note', `One answer from ${n}, by ${modelName(c.judge)}. Later replies see only this one. Tap a name to read its own.`));
  if (!live && !c.only && n > 1 && (!msg.content || c.error || c.cut || msg.cut)) {
    const row = el('div', 'council-note');
    row.append(el('div', 'hint', c.error ? `Merging failed: ${c.error}` : 'Stopped before the answers were merged.'));
    const again = el('button', 'act', '↻ Merge them');
    again.type = 'button';
    again.onclick = () => mergeAgain(state.current, msg);
    row.append(again);
    parts.push(row);
  }
  node.replaceChildren(...parts);
}

$('#council-go').onclick = ask;
$('#council-q').addEventListener('input', () => asked && drawCost());
$('#council-ctx').onchange = drawCost;
$('#council-judge').onchange = drawCost;
$('#council-search').addEventListener('input', drawPicks);
hooks.councilTyped = (rest) => {
  if (hooks.openCouncil(rest) !== true) return; // it cannot run here: your question stays in the box (decision 650)
  $('#input').value = '';
  autoGrow();
  hooks.updateSend?.();
};
