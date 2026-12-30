// 🌐 Translation both ways, per chat (decision 613): the box in the chat's settings, what is sent and what is shown.
// The other files reach it through hooks, so a chat without it runs as before.
import { $, chatPersona, el, groupMembers, hooks, pref, state, toast, userName } from './core.js';
import { persist } from './chatlist.js';
import { messageNode, msgNode } from './render.js';
import { TRANSLATE_TO } from '../asr.js';
import { streamJob } from '../wholejobs.js';
import { stripChoices } from '../choices.js';
import { learnCandidates } from '../memory.js';
import { canCallModel } from '../models.js';
import { cutOff } from '../transient.js';
import { isPlainText, keepTr, langName, translateText, trOf, trOn } from '../translate.js';
import { wordsOf } from '../notices.js';

const showOriginal = new WeakSet(); // messages whose original you asked for
const running = new Map(); // message → its translation being made
const failed = new WeakMap(); // message → why it could not be translated

hooks.trOn = trOn;
/** What a message shows: your side of it when there is one, else what is in the chat. */
hooks.shownText = (m) => (!showOriginal.has(m) && trOf(m)?.text) || wordsOf(m);
/** The words you wrote, for editing the message. */
hooks.myWords = (m) => (m?.role === 'user' && trOf(m)?.text) || m?.content || '';

/** The models to try: the one picked in the box, else the helper model of background jobs, as other small jobs do. */
function modelsFor(conv) {
  const own = conv.translate?.model;
  if (own && state.models.some((x) => x.id === own)) return [own];
  const cc = hooks.ccJobModel?.(conv);
  const list = [...(cc ? [cc] : []), ...learnCandidates(state.models, pref('helperModel'), conv.model || state.settings.model)].filter((id, i, a) => id && a.indexOf(id) === i && canCallModel(state.settings, state.models, id));
  if (!list.length) throw new Error('no model to translate with – pick one in ⋮ › Chat settings › Translation');
  return list;
}
async function translate(conv, text, to, from, before) {
  const people = [...new Set([userName(conv), ...[chatPersona(conv), ...groupMembers(conv)].filter(Boolean).map((p) => p.card?.nickname || p.name)].filter(Boolean))].slice(0, 12);
  let last;
  for (const model of modelsFor(conv)) {
    const local = state.models.find((x) => x.id === model)?.source === 'local';
    const ask = (messages, i) =>
      new Promise((resolve, reject) => {
        let out = '';
        streamJob(state.settings, state.models, { model, sessionId: `${conv.id}-translate-${i}`, temperature: 0.2, kind: 'helper', messages, ...(local ? { samplers: { max_tokens: 2048 } } : {}) }, {
          onContent: (t) => (out += t),
          onReasoning: () => {},
          onDone: (reason) => (cutOff(reason) ? reject(new Error('the translation was cut short')) : resolve(out)),
          onError: reject,
        });
      });
    try {
      return await translateText(text, to, ask, { from, before, names: people, max: local ? 1200 : 3500 });
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** What you wrote, as the character gets it. → { content, tr } for the message; throws when it could not be translated. */
hooks.translateMine = async (conv, text, was) => {
  if (!trOn(conv) || !isPlainText(text)) return null;
  // a choice you tapped is the character's own words already; an edit that changed nothing is not translated again
  const chip = picked?.conv === conv && picked.text === text ? picked.content : '';
  picked = null;
  const { mine, theirs } = conv.translate;
  const content = chip || (trOf(was)?.text === text && trOf(was).lang === mine ? was.content : '');
  if (content) return { content, mine };
  const last = [...conv.messages].reverse().find((m) => m.role === 'assistant' && wordsOf(m).trim());
  return { content: await translate(conv, text, theirs, mine, stripChoices(wordsOf(last)).slice(-600)), mine };
};
let picked = null;
hooks.choicePicked = (conv, content, text) => (picked = { conv, content, text });

const redraw = (conv, m) => {
  if (state.current !== conv) return;
  const i = conv.messages.indexOf(m);
  const node = i >= 0 && !m.streaming && msgNode(i);
  if (node && !node.querySelector('.edit-box')) node.replaceWith(messageNode(m, i)); // not over a reply you are editing
};
/** A finished reply in your language, kept with it. Asked twice, it is made once. → true when there is one */
function translateReply(conv, m, { again = false } = {}) {
  if (!trOn(conv) || !m || m.streaming || m.error || m.shellOut || !isPlainText(stripChoices(wordsOf(m)))) return Promise.resolve(false);
  if (trOf(m) && !again) return Promise.resolve(true);
  if (running.has(m)) return running.get(m);
  failed.delete(m);
  const { mine, theirs } = conv.translate;
  const content = wordsOf(m);
  const job = (async () => {
    try {
      const before = [...conv.messages.slice(0, conv.messages.indexOf(m))].reverse().find((x) => x.role === 'user')?.content;
      const text = await translate(conv, content, mine, theirs, typeof before === 'string' ? before.slice(-600) : '');
      if (wordsOf(m) !== content) return false; // continued, edited or swiped meanwhile
      keepTr(m, text, mine);
      showOriginal.delete(m);
      if (m.alts?.[m.altIndex ?? 0]) m.alts[m.altIndex ?? 0].tr = m.tr;
      if (conv.messages.some((x) => !x.greeting)) persist(conv); // (a chat with only a greeting is not kept yet)
      return true;
    } catch (e) {
      failed.set(m, String(e?.message || e).slice(0, 160));
      return false;
    } finally {
      running.delete(m);
      redraw(conv, m);
    }
  })();
  running.set(m, job);
  redraw(conv, m);
  return job;
}
hooks.translateReply = translateReply;

/** The line under a message: its other side one tap away, or Translate where there is none yet. → a node or null */
hooks.trRow = (m) => {
  const conv = state.current;
  const tr = trOf(m);
  const on = trOn(conv);
  if (m.streaming || (!tr && (!on || m.role === 'user' || !isPlainText(stripChoices(wordsOf(m)))))) return null;
  const row = el('div', 'tr-row');
  const link = (label, fn) => {
    const b = el('button', 'act tr-act', label);
    b.type = 'button';
    b.onclick = fn;
    row.append(b);
  };
  if (running.has(m)) row.append(el('span', 'dim', '🌐 Translating…'));
  else if (tr)
    link(showOriginal.has(m) ? `🌐 ${m.role === 'user' ? 'What you wrote' : `In ${tr.lang}`}` : `🌐 ${m.role === 'user' ? 'What was sent' : 'Original'}`, () => {
      if (!showOriginal.delete(m)) showOriginal.add(m);
      redraw(conv, m);
    });
  else {
    const why = failed.get(m);
    if (why) row.append(el('span', 'dim', `Not translated: ${why} `));
    link(why ? '↻ Try again' : `🌐 Translate into ${conv.translate.mine}`, () => translateReply(conv, m));
  }
  return row;
};

// ---------- the box in the chat's settings ----------
const conf = () => state.current.translate || {};
function render() {
  const c = conf();
  const offer = (sel, value) => {
    sel.replaceChildren(new Option('Choose…', ''), ...[...new Set([...TRANSLATE_TO, ...(value ? [value] : [])])].map((l) => new Option(l, l)));
    sel.value = value || '';
  };
  offer($('#tr-mine'), c.mine || langName(navigator.language, TRANSLATE_TO));
  offer($('#tr-theirs'), c.theirs);
  const sel = $('#tr-model');
  const local = state.models.filter((m) => m.source === 'local');
  sel.replaceChildren(new Option('The helper model for background jobs (Settings)', ''), ...local.map((m) => new Option(`${m.name || m.id} – on this phone`, m.id)));
  if (c.model && !local.some((m) => m.id === c.model)) sel.append(new Option(`${c.model} (not available now)`, c.model));
  sel.value = c.model || '';
  $('#tr-on').checked = !!c.on;
  $('#tr-sum').textContent = trOn(state.current) ? `– ${c.mine} ⇄ ${c.theirs}` : '';
}
hooks.renderTranslateBox = render;
function change() {
  const conv = state.current;
  const on = $('#tr-on').checked;
  const mine = $('#tr-mine').value;
  const theirs = $('#tr-theirs').value;
  const ready = mine && theirs && mine !== theirs;
  conv.translate = { on: on && !!ready, mine, theirs, ...($('#tr-model').value ? { model: $('#tr-model').value } : {}) };
  if (on && !ready) toast(mine && mine === theirs ? 'Pick two different languages' : 'Pick both languages first');
  persist();
  render();
  hooks.redrawChat();
  // the last thing said, so you can answer it; older ones have a Translate button
  const last = conv.messages.at(-1);
  if (trOn(conv) && last?.role === 'assistant' && !state.runs.has(conv.id)) translateReply(conv, last);
}
for (const id of ['#tr-on', '#tr-mine', '#tr-theirs', '#tr-model']) $(id).addEventListener('change', change);
