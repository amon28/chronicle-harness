// /recap (decision 616): what happened in the chats of the last days, written by a model of your choice into a page of its
// own – a chat called "Recap …", so it is kept, searched, shared and asked about like any other. Only when you ask for it,
// and what it costs is said first. Temporary and locked chats are not read (src/privatechat.js decides which those are).
import { costWords, councilModels } from '../council.js';
import { isLocalModel, withoutThoughts } from '../localllm.js';
import { chatPart, daysOf, inRecap, NOTES_SYSTEM, PAGE_SYSTEM, periodTitle, PERIODS, planRecap, recapPage, recapSize, roomFor, since, STORY_SYSTEM, storyNext } from '../recap.js';
import { modelPrice } from '../usage.js';
import { loadMessages, openSheet, persist, selectConv } from './chatlist.js';
import { $, convIsRp, defaultChatPersona, el, fmtTokens, hooks, personaById, pref, state, toast, uid, userName } from './core.js';
import { requestText } from './council-ui.js';
import { setPref } from './extras.js';
import { chatTitle } from './lock-ui.js';
import { rerenderLast } from './render.js';

let found = null; // { from, parts }: the period chosen in the sheet, read
let reading = 0;

const kinds = () => ({ talk: $('#recap-talk').checked, rp: $('#recap-rp').checked });
const chosen = () => (found ? found.parts.filter((p) => (p.rp ? kinds().rp : kinds().talk)) : []);
const modelOf = (id) => state.models.find((m) => m.id === id);
const roomOf = (id) => roomFor(modelOf(id)?.limit?.context);

hooks.openRecap = (text = '') => {
  const list = councilModels(state.settings, state.models);
  if (!list.length) return toast('/recap needs a chat model – add one in Settings › Account & models', 5000);
  const days = typeof text === 'number' ? text : daysOf(text);
  const sel = $('#recap-days');
  const periods = PERIODS.some((p) => p.days === days) ? PERIODS : [...PERIODS, { days, label: `The last ${days} days` }];
  sel.replaceChildren(...periods.map((p) => new Option(p.label, String(p.days))));
  sel.value = String(days);
  const m = $('#recap-model');
  m.replaceChildren(...[...list].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, undefined, { sensitivity: 'base', numeric: true })).map((x) => new Option(x.name || x.id, x.id)));
  m.value = [pref('recapModel'), hooks.modelHere?.(state.current)?.model, state.settings.model, list[0].id].find((id) => id && list.some((x) => x.id === id));
  openSheet('#recap-sheet', true);
  look();
};

/** The chats of the period are read from storage (nothing is sent), so that what it costs can be said. */
async function look() {
  const mine = ++reading;
  found = null;
  draw();
  const from = since(Number($('#recap-days').value));
  const parts = [];
  for (const c of state.convs.filter((x) => inRecap(x, from))) {
    await loadMessages(c);
    if (mine !== reading) return;
    const p = chatPart(c, from, { rp: convIsRp(c), name: (m) => (m.role === 'user' ? (convIsRp(c) ? userName(c) : 'User') : personaById(m.personaId || c.personaId)?.name || 'Assistant') });
    if (p) parts.push(p);
  }
  if (mine !== reading) return;
  found = { from, parts };
  $('#recap-talk').checked = parts.some((p) => !p.rp);
  $('#recap-rp').checked = parts.some((p) => p.rp);
  draw();
}
function draw() {
  const n = (rp) => found?.parts.filter((p) => p.rp === rp).length || 0;
  const label = (id, rp, one, many) => {
    $(id).disabled = !n(rp);
    $(id).nextElementSibling.textContent = `${n(rp)} ${n(rp) === 1 ? one : many}`;
  };
  label('#recap-talk', false, 'chat', 'chats');
  label('#recap-rp', true, 'roleplay story (“previously on…”)', 'roleplay stories (“previously on…”)');
  $('#recap-kinds').hidden = !found;
  const parts = chosen();
  $('#recap-go').disabled = !parts.length;
  if (!found) return void ($('#recap-cost').textContent = 'Looking through your chats…');
  if (!parts.length) return void ($('#recap-cost').textContent = found.parts.length ? 'Tick what it should cover.' : 'Nothing was said in this time (temporary and locked chats are not read).');
  const model = $('#recap-model').value;
  const size = recapSize(planRecap(parts, roomOf(model)));
  const { p, known } = modelPrice(state.models, model);
  $('#recap-cost').textContent = costWords({ ...size, usd: known ? (size.tokens * (p.input?.price || 0) + size.writes * (p.output?.price || 0)) / 1e6 : null, local: isLocalModel(model) }, fmtTokens, 'The price of this model is not known');
}

async function make() {
  const parts = chosen();
  const model = $('#recap-model').value;
  if (!parts.length || !model) return;
  const { from } = found;
  const days = Number($('#recap-days').value);
  setPref('recapModel', model);
  openSheet('#recap-sheet', false);
  const now = Date.now();
  const when = periodTitle(from, now);
  const conv = { id: uid(), title: `Recap ${when}`, titleSource: 'user', createdAt: now, updatedAt: now, personaId: defaultChatPersona().id, model, recap: true, messages: [] };
  conv.messages.push({ role: 'user', content: `Recap of my chats, ${when}`, at: now });
  const msg = { role: 'assistant', content: '', model, personaId: conv.personaId, streaming: true, at: now, recap: { days, chats: parts.map((x) => ({ id: x.id, title: x.title })) } };
  conv.messages.push(msg);
  await persist(conv);
  // a temporary chat ends when it is left: it stays open, and the recap is written in its own chat meanwhile
  if (state.current?.temp && state.current.messages.some((m) => !m.greeting)) toast(`Written in its own chat, “${conv.title}” – in the chat list`, 4000);
  else await selectConv(conv.id);
  run(conv, msg, planRecap(parts, roomOf(model)), model);
}

async function run(conv, msg, plan, model) {
  const stops = new Set();
  const r = { stopped: false, cancel: () => ((r.stopped = true), stops.forEach((f) => f())) };
  hooks.beginRun(conv, r); // Stop, the notification, going on in the background: as for any reply
  const redraw = () => state.current === conv && rerenderLast();
  const all = recapSize(plan).requests;
  let n = 0;
  let talk = '';
  const stories = [];
  /** One request, → its text. What it writes shows at once when it belongs on the page. */
  const ask = async (system, user, show = null) => {
    if (r.stopped) throw new Error('stopped');
    n++;
    msg.note = all > 1 ? `Reading your chats: ${n} of ${all}…` : 'Reading your chats…';
    redraw();
    const x = await requestText(conv, { model, tag: 'recap', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, stops, (t) => {
      if (!show || r.stopped) return;
      msg.content = show(withoutThoughts(t));
      redraw();
    });
    const text = withoutThoughts(x.text).trim();
    if (x.error) throw new Error(x.error);
    if (x.stopped) throw new Error('stopped');
    if (!text) throw new Error('the model sent no answer');
    return text;
  };
  try {
    if (plan.talk.length) {
      let texts = plan.talk;
      if (texts.length > 1) {
        const notes = [];
        for (const t of texts) notes.push(await ask(NOTES_SYSTEM, t));
        // very many notes: the page is written from as much as fits, the rest shortened evenly – never a request too long
        const room = roomOf(model);
        const each = Math.floor(room / notes.length);
        const long = notes.join('\n\n').length > room;
        texts = [notes.map((x) => (long ? x.slice(0, each - 2) : x)).join('\n\n')];
      }
      talk = await ask(PAGE_SYSTEM, texts[0], (t) => recapPage(t, stories));
    }
    for (const t of plan.short) {
      const text = await ask(STORY_SYSTEM, t, (x) => recapPage(talk, [...stories, x]));
      stories.push(text);
    }
    for (const l of plan.long) {
      let soFar = '';
      for (const part of l.parts) soFar = await ask(STORY_SYSTEM, storyNext(soFar, part), (x) => recapPage(talk, [...stories, x]));
      stories.push(soFar);
    }
    msg.content = recapPage(talk, stories);
  } catch (e) {
    msg.content = recapPage(talk, stories) || (r.stopped ? msg.content : '');
    msg.error = r.stopped ? 'Stopped – the recap is not complete.' : `The recap is not complete: ${String(e?.message || e).slice(0, 300)}`;
  } finally {
    delete msg.note;
    msg.streaming = false;
    hooks.endRun(conv, r, { finished: true });
    redraw();
    persist(conv);
  }
}

/** Under the page: the chats it is about, to open. */
hooks.recapChats = (msg) => {
  const box = el('details', 'recap-chats');
  const { chats } = msg.recap;
  box.append(el('summary', null, `The ${chats.length === 1 ? 'chat' : `${chats.length} chats`} in it`));
  const row = el('div', 'recap-links');
  for (const c of chats) {
    const there = state.convs.find((x) => x.id === c.id);
    const b = el('button', 'chip', there ? chatTitle(there) : c.title);
    b.type = 'button';
    b.disabled = !there;
    b.onclick = () => selectConv(c.id);
    row.append(b);
  }
  box.append(row);
  return box;
};
$('#recap-days').onchange = look;
for (const id of ['#recap-talk', '#recap-rp', '#recap-model']) $(id).onchange = draw;
$('#recap-go').onclick = make;
