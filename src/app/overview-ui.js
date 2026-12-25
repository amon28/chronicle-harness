// 🎙 Audio overview (decision 619): two voices talk about this chat, a message or a document. A model you pick writes the
// script – what that costs is said first –, it stands in the chat to be read, and ▶ has the reader bar (decision 616) say
// it in two voices. Nothing is played or made into a file before you tap. The script stays in the chat it is about: a
// locked or temporary chat's words do not turn up in another one.
import { costWords, councilModels } from '../council.js';
import { ELEVEN, isElevenVoice, speechPieces } from '../elevenlabs.js';
import { officeToText, pdfBytesToText } from '../files.js';
import { isLocalModel, withoutThoughts } from '../localllm.js';
import { castVoices, chatText, HOSTS, isDocument, joinWav, LENGTHS, overviewSize, PART_SYSTEM, readScript, readWav, scriptSystem, sourceMessage, sourceParts, turnsOf } from '../overview.js';
import { timeLeft } from '../readaloud.js';
import { roomFor } from '../recap.js';
import { canMakeClip, canSpeak, listVoices, makeClip, speechText } from '../speech.js';
import { bytesToText } from '../sandbox.js';
import { modelPrice } from '../usage.js';
import { loadMessages, openSheet, persist, selectConv } from './chatlist.js';
import { confirmSheet } from './choose.js';
import { $, chatPersona, convIsRp, el, fmtTokens, hooks, personaById, pref, state, toast, userName } from './core.js';
import { requestText } from './council-ui.js';
import { loadWs, saveBytes, setPref, viewing } from './extras.js';
import { replyVoice, voicePick } from './readvoices.js';
import { rerenderLast, renderMessages } from './render.js';

let from = null; // what the sheet is about: { conv, index } a chat, { conv, name, path, text } a file
let picks = [];
let gone = 0;

const nameOf = (conv) => (m) => (m.role === 'user' ? (convIsRp(conv) ? userName(conv) : 'User') : (personaById(m.personaId) || chatPersona(conv))?.name || 'Assistant');
const modelOf = (id) => state.models.find((m) => m.id === id);
const roomOf = (id) => roomFor(modelOf(id)?.limit?.context);
const minutes = () => Number($('#ov-length').value) || LENGTHS[1].minutes;
function textNow() {
  if (!from) return '';
  if (from.text != null) return from.text;
  const all = from.conv.messages;
  const kind = $('#ov-about').value;
  return chatText(kind === 'one' ? all.slice(from.index, from.index + 1) : kind === 'from' ? all.slice(from.index) : all, nameOf(from.conv));
}

function open(src) {
  const list = councilModels(state.settings, state.models);
  if (!list.length) return toast('An audio overview needs a chat model – add one in Settings › Account & models', 5000);
  from = src;
  const about = $('#ov-about');
  about.replaceChildren(
    ...(src.text != null
      ? [new Option(src.name, 'file')]
      : [new Option('This whole chat', 'all'), ...(src.index > 0 ? [new Option('From this message on', 'from')] : []), ...(src.conv.messages[src.index] ? [new Option('Only this message', 'one')] : [])]),
  );
  about.disabled = about.options.length < 2;
  const len = $('#ov-length');
  len.replaceChildren(...LENGTHS.map((l) => new Option(l.label, String(l.minutes))));
  len.value = String(LENGTHS.some((l) => l.minutes === pref('overviewMinutes')) ? pref('overviewMinutes') : LENGTHS[1].minutes);
  const m = $('#ov-model');
  m.replaceChildren(...[...list].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, undefined, { sensitivity: 'base', numeric: true })).map((x) => new Option(x.name || x.id, x.id)));
  m.value = [pref('overviewModel'), hooks.modelHere?.(src.conv)?.model, state.settings.model, list[0].id].find((id) => id && list.some((x) => x.id === id));
  picks = ['overviewVoiceA', 'overviewVoiceB'].map((k, i) => voicePick({ title: HOSTS[i], value: pref(k), none: 'picked for the language', sample: `Hello, I am ${HOSTS[i]}. This is how I sound.`, onChange: (v) => setPref(k, v || null) }));
  $('#ov-voices').replaceChildren(...picks.map((p) => p.box));
  openSheet('#overview-sheet', true);
  draw();
}
function draw() {
  const text = textNow();
  $('#ov-go').disabled = !text;
  if (!text) return void ($('#ov-cost').textContent = 'There is nothing to talk about in it.');
  const model = $('#ov-model').value;
  const size = overviewSize(sourceParts(text, roomOf(model)), minutes());
  const { p, known } = modelPrice(state.models, model);
  const local = isLocalModel(model);
  const cost = costWords({ ...size, usd: known ? (size.tokens * (p.input?.price || 0) + size.writes * (p.output?.price || 0)) / 1e6 : null, local }, fmtTokens, 'The price of this model is not known');
  $('#ov-cost').textContent = `${cost}. ${local ? 'The text does not leave this phone.' : `The text goes to ${modelOf(model)?.name || model}.`}`;
}
for (const id of ['#ov-about', '#ov-length', '#ov-model']) $(id).onchange = draw;

$('#mm-overview').onclick = () => {
  openSheet('#msg-menu', false);
  open({ conv: state.current, index: hooks.menuIndex?.() ?? 0 });
};
/** Is the file in the viewer one to talk about? */
hooks.canOverview = (v) => canSpeak() && !!v && !!state.current && isDocument(v.name);
$('#preview-overview').onclick = async () => {
  const v = viewing;
  if (!v) return;
  const btn = $('#preview-overview');
  btn.disabled = true;
  try {
    const text = (await fileText(v.name, v.bytes)).trim();
    if (viewing !== v) return;
    if (!text) return toast('There is no text in it that the app can read (it may be a scan)', 5000);
    const conv = (v.convId && state.convs.find((c) => c.id === v.convId)) || state.current;
    open({ conv, name: v.name.split('/').pop(), path: v.path, text });
  } catch (e) {
    toast(`Could not read it: ${String(e?.message || e).slice(0, 160)}`, 5000);
  } finally {
    btn.disabled = false;
  }
};
async function fileText(name, bytes) {
  const ext = name.split('.').pop().toLowerCase();
  if (ext === 'pdf') return (await pdfBytesToText(bytes.slice(), 2e6)).text.replace(/^--- Page \d+ ---$/gm, ''); // a copy: pdf.js takes the bytes away
  if (/^(docx|pptx|odt|odp)$/.test(ext)) return officeToText(bytes, ext).text;
  const t = bytesToText(bytes);
  if (!/^html?$/.test(ext)) return t;
  const doc = new DOMParser().parseFromString(t, 'text/html');
  doc.querySelectorAll('script, style').forEach((n) => n.remove());
  return doc.body?.textContent.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n') || '';
}

$('#ov-go').onclick = async () => {
  const src = from;
  const text = textNow();
  const model = $('#ov-model').value;
  if (!src || !text || !model) return;
  const { conv } = src;
  if (state.runs.has(conv.id)) return toast('Wait for the reply to finish');
  const min = minutes();
  const kind = $('#ov-about').value;
  setPref('overviewModel', model);
  setPref('overviewMinutes', min);
  const voices = picks.map((p) => p.read() || null);
  openSheet('#overview-sheet', false);
  if (src.text != null) openSheet('#preview-sheet', false);
  if (state.current !== conv) {
    openSheet('#files-sheet', false);
    await selectConv(conv.id);
  }
  await loadMessages(conv);
  if (state.runs.has(conv.id)) return toast('Wait for the reply to finish');
  // one that failed is written again in its place; a finished one stays
  if (src.again?.error && conv.messages.at(-1) === src.again) conv.messages.pop();
  // not for the AI: the chat goes on as if it were not there, unless you show it (⋯ › Show to the AI again)
  const msg = { role: 'assistant', content: '', model, personaId: chatPersona(conv)?.id, hidden: true, streaming: true, at: Date.now() };
  msg.overview = { about: kind, title: src.text != null ? src.name : kind === 'one' ? 'this message' : 'this chat', minutes: min, voices, ...(src.path ? { path: src.path } : {}), ...(kind === 'from' || kind === 'one' ? { at: conv.messages[src.index]?.at } : {}) };
  conv.messages.push(msg);
  if (state.current === conv) renderMessages();
  write(conv, msg, text, src.text != null ? src.name : conv.title || 'Chat');
};

async function write(conv, msg, text, title) {
  const stops = new Set();
  const r = { stopped: false, cancel: () => ((r.stopped = true), stops.forEach((f) => f())) };
  hooks.beginRun(conv, r); // Stop, the notification, going on in the background: as for any reply
  const redraw = () => state.current === conv && rerenderLast();
  const { model } = msg;
  const parts = sourceParts(text, roomOf(model));
  const ask = async (system, user, show) => {
    if (r.stopped) throw new Error('stopped');
    redraw();
    const x = await requestText(conv, { model, tag: 'overview', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, stops, (t) => {
      if (!show || r.stopped) return;
      msg.content = readScript(withoutThoughts(t)).page;
      redraw();
    });
    if (x.error) throw new Error(x.error);
    if (x.stopped) throw new Error('stopped');
    const said = withoutThoughts(x.text).trim();
    if (!said) throw new Error('the model sent no answer');
    return said;
  };
  try {
    let body = parts[0];
    if (parts.length > 1) {
      const notes = [];
      for (const p of parts) {
        msg.note = `Reading it: part ${notes.length + 1} of ${parts.length}…`;
        notes.push(await ask(PART_SYSTEM, sourceMessage(title, p)));
      }
      // very many notes: each shortened evenly, never a request too long
      const each = Math.floor(roomOf(model) / notes.length);
      const long = notes.join('\n\n').length > roomOf(model);
      body = notes.map((x) => (long ? x.slice(0, each - 2) : x)).join('\n\n');
    }
    msg.note = 'Writing the script…';
    const got = readScript(await ask(scriptSystem(msg.overview.minutes, parts.length > 1), sourceMessage(title, body), true));
    if (!got.page) throw new Error('the model did not write a conversation – try again, or with another model');
    msg.content = got.page;
    msg.overview.lang = got.lang;
    msg.overview.cast = await cast(msg.overview.voices, got.lang);
  } catch (e) {
    msg.error = r.stopped ? 'Stopped – the script is not complete.' : `The script is not complete: ${String(e?.message || e).slice(0, 300)}`;
  } finally {
    delete msg.note;
    msg.streaming = false;
    hooks.endRun(conv, r, { finished: true });
    redraw();
    persist(conv);
  }
}
async function cast(voices, lang) {
  const engine = pref('ttsEngine') || '';
  const list = voices.every(Boolean) ? [] : await listVoices(engine || null).then((r) => (r.voices || []).filter((v) => !v.own), () => []); // a cloned voice (decision 656) only where you picked it
  return castVoices(voices, list, { lang, main: pref('ttsVoice') || '', engine, phone: navigator.language || '', all: engine === ELEVEN });
}

/** A script again: the sheet opens for the same chat, message or file. */
hooks.overviewAgain = async (msg) => {
  const conv = state.current;
  const o = msg.overview;
  if (o.about === 'file') {
    const f = o.path && (await loadWs(conv.id)).files[o.path];
    if (!f) return toast('Open the file again and tap 🎙 Audio overview there', 5000);
    const text = (await fileText(o.path, f.data).catch(() => '')).trim();
    return text ? open({ conv, name: o.title, path: o.path, text, again: msg }) : toast('There is no text in it that the app can read');
  }
  const at = o.at ? conv.messages.findIndex((m) => m.at === o.at) : -1;
  open({ conv, index: Math.max(0, at), again: msg });
  if (at >= 0 && [...$('#ov-about').options].some((x) => x.value === o.about)) $('#ov-about').value = o.about;
  draw();
};

// ---------- under the script: ▶ and the sound file ----------
/** What is said, and in which voice: the script as it stands now, so what you changed in it is said too. */
hooks.overviewParts = (msg, content = '') => {
  const main = replyVoice(null);
  return turnsOf(content || msg.content, true)
    .map((t) => {
      const v = msg.overview.cast?.[t.who] || msg.overview.voices?.[t.who];
      return { text: speechText(t.text, {}), who: HOSTS[t.who], ...(v ? { voice: v.name || null, engine: v.engine || null } : main) };
    })
    .filter((p) => p.text);
};
const isOnline = (p) => p.engine === ELEVEN && (!p.voice || isElevenVoice(p.voice));
const eleven = (parts) => parts.filter(isOnline).reduce((n, p) => n + p.text.length, 0);
let making = null; // { msg, done, of, stop }

hooks.overviewNode = (msg) => {
  const parts = hooks.overviewParts(msg);
  if (!parts.length || !canSpeak()) return null;
  const box = el('div', 'ov-box');
  const row = el('div', 'row gap-sm wrap');
  const play = el('button', 'primary-btn small', `▶ Listen · ${timeLeft(parts, 0, Number(pref('ttsRate')) || 1)}`);
  play.type = 'button';
  play.onclick = async () => {
    if (await payOk(parts, 'Read it')) hooks.readParts(state.current, msg, hooks.overviewParts(msg));
  };
  row.append(play);
  if (parts.every((p) => canMakeClip(p.engine, p.voice))) {
    const mine = making?.msg === msg && making;
    const save = el('button', 'ghost-btn small', mine ? `⏹ Making the file: ${mine.done} of ${mine.of}` : '⬇ Save as a sound file');
    save.type = 'button';
    save.onclick = () => (making?.msg === msg ? stopMaking() : make(msg));
    row.append(save);
    nodes.set(msg, save);
  }
  box.append(row);
  const n = eleven(parts);
  const one = new Set(parts.map((p) => `${p.engine}|${p.voice}`)).size === 1 && new Set(parts.map((p) => p.who)).size > 1;
  const say = [n ? `${n.toLocaleString()} characters are said by ElevenLabs and count against your credits there.` : '', one ? 'Both are read by the same voice: there is no second one for this language yet (Settings › Voice › Get voices).' : ''].filter(Boolean).join(' ');
  if (say) box.append(el('p', 'hint', say));
  return box;
};
const nodes = new WeakMap(); // message → its button on screen
const payOk = async (parts, ok) => {
  const n = eleven(parts);
  return n <= 5000 || (await confirmSheet('Use ElevenLabs for all of it?', `About ${n.toLocaleString()} characters. ElevenLabs counts them against your credits.`, ok, 'Not now'));
};
function stopMaking() {
  gone++;
  making = null;
  hooks.localWork?.('sound', 0);
  if (state.current) renderMessages();
}
hooks.stopSoundFile = () => making && stopMaking();
async function make(msg) {
  if (making) return toast('Another sound file is being made');
  const conv = state.current;
  const parts = hooks.overviewParts(msg);
  if (!(await payOk(parts, 'Make the file')) || making) return;
  // a voice takes only so much at once: a long turn goes in pieces, which are not paused between
  const bits = parts.flatMap((p) => speechPieces(p.text, 900).map((text) => ({ ...p, text })));
  const mine = ++gone;
  making = { msg, done: 0, of: bits.length };
  hooks.localWork?.('sound', 1);
  const show = () => {
    const b = nodes.get(msg);
    if (b?.isConnected && making) b.textContent = `⏹ Making the file: ${making.done} of ${making.of}`;
  };
  show();
  try {
    const sounds = [];
    for (const b of bits) {
      sounds.push(await makeClip(b.text, { rate: Number(pref('ttsRate')) || 1, voice: b.voice, engine: b.engine }));
      if (gone !== mine) return;
      making.done++;
      show();
    }
    const base = `Audio overview ${conv.locked ? '' : String(msg.overview.about === 'file' ? msg.overview.title.replace(/\.\w+$/, '') : conv.title || '')}`.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80);
    if (bits.every(isOnline)) await saveBytes(`${base}.mp3`, new Uint8Array(await new Blob(sounds).arrayBuffer())); // MP3 pieces play on as one
    else await saveBytes(`${base}.wav`, joinWav(await Promise.all(sounds.map(asPcm))));
  } catch (e) {
    if (gone === mine) toast(`Could not make the sound file: ${String(e?.message || e).slice(0, 160)}`, 5000);
  } finally {
    if (gone === mine) stopMaking();
  }
}
/** One voice online, the other on the phone: both as plain sound. */
async function asPcm(bytes) {
  const w = readWav(bytes);
  if (w) return w;
  const Ctx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const f = (await new Ctx(1, 1, 24000).decodeAudioData(bytes.slice().buffer)).getChannelData(0);
  return { rate: 24000, pcm: Int16Array.from(f, (x) => Math.max(-1, Math.min(1, x)) * 32767) };
}
