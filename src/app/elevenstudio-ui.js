// The Voice Studio with ElevenLabs (decision 665): its voices for the script, and the pages of its other tools – changing a
// voice, sound effects, music, cleaning, voices, dubbing, writing down, what was made before – and the mix, made on the phone.
import { $, el, hooks, pref, state, toast } from './core.js';
import { chooseOne, confirmSheet, askText } from './choose.js';
import { saveBytes } from './extras.js';
import { fileText } from './overview-ui.js';
import { requestText } from './council-ui.js';
import { addLine, byEleven, castNow, castOf, keep, keepLine, linesNow, open, paint, play, roomForMore, scriptNow, set, soundOf, status, toTool, work } from './voicestudio-ui.js';
import { councilModels } from '../council.js';
import { ELEVEN_MODELS, elevenAccount, elevenFile, elevenModelList, elevenReady, elevenUsage, elevenVoices, elevenVoicesChanged } from '../elevenlabs.js';
import * as studio from '../elevenstudio.js';
import { epubChapters } from '../epub.js';
import { Neu } from '../neutts.js';
import { withoutThoughts } from '../localllm.js';
import { readWav } from '../overview.js';
import { micPermission } from '../speech.js';
import { readUrl } from '../webread.js';
import { fromBase64, wavOf } from '../voiceclone.js';
import { joinParts, MARKS } from '../voicestudio.js';
import { mixed, unpack } from '../voicemix.js';
import { clock } from '../voicetag.js';

const EXPENSIVE = 5000; // credits: asked before
const LARGEST = 25 * 1024 * 1024; // a file goes to the phone's network code as text: a third more, and all at once
const LONG_RECORDING = 180;
const CLONE_RECORDING = 120;

// ---------- small parts of a page ----------
const button = (label, run, cls = 'ghost-btn small') => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = run;
  return b;
};
const row = (...x) => ((r) => (r.append(...x.filter(Boolean)), r))(el('div', 'row gap-sm wrap'));
let ids = 0;
/** A field with its label; it is found again by data-f. */
function field(name, label, node, hint = '') {
  node.id = `ves-f${++ids}`;
  node.dataset.f = name;
  node.classList.add('field');
  const l = el('label', 'label', label);
  l.htmlFor = node.id;
  return [l, node, ...(hint ? [el('p', 'hint', hint)] : [])];
}
const select = (options, value) => {
  const s = document.createElement('select');
  s.append(...options.map(([v, t]) => new Option(t, v)));
  if (value != null) s.value = value;
  return s;
};
const area = (placeholder, rows = 3, max = 2000) => Object.assign(document.createElement('textarea'), { placeholder, rows, maxLength: max });
const input = (placeholder, max = 200) => Object.assign(document.createElement('input'), { placeholder, maxLength: max, type: 'text' });
function slider(name, label, min, max, step, value, show = (v) => String(v)) {
  const i = Object.assign(document.createElement('input'), { type: 'range', min, max, step });
  i.value = value;
  i.dataset.f = name;
  const n = el('span', 'cl-num', show(Number(value)));
  i.oninput = () => (n.textContent = show(Number(i.value)));
  const l = el('label', 'cl-slide vst-strong');
  l.append(el('span', 'dim', label), i, n);
  return l;
}
function tick(name, label, hint = '', on = false) {
  const i = Object.assign(document.createElement('input'), { type: 'checkbox', checked: on });
  i.dataset.f = name;
  const s = el('span', null, label);
  if (hint) s.append(el('small', 't-hint', hint));
  const l = el('label', 'toggle');
  l.append(i, ' ', s);
  return l;
}
const fold = (title, ...x) => ((d) => (d.append(el('summary', null, title), ...x), d))(el('details', 'vst-fold'));
const val = (page, name) => page.querySelector(`[data-f="${name}"]`);
const percent = (v) => `${Math.round(v * 100)}%`;

// one sound at a time: a voice's sample, a try at a new one
const ear = new Audio();
let earBtn = null;
let earUrl = '';
const quiet = () => {
  ear.pause();
  if (earBtn) earBtn.textContent = '▶';
  earBtn = null;
};
ear.onended = quiet;
function hear(btn, src) {
  if (earBtn === btn) return quiet();
  quiet();
  URL.revokeObjectURL(earUrl);
  earUrl = '';
  if (typeof src !== 'string') src = earUrl = URL.createObjectURL(new Blob([src], { type: 'audio/mpeg' }));
  ear.src = src;
  earBtn = btn;
  btn.textContent = '⏹';
  ear.play().catch(() => (quiet(), toast('It could not be played')));
}
const listen = (src, of) => {
  const b = button('▶', () => hear(b, src()));
  b.setAttribute('aria-label', `Listen to ${of}`);
  return b;
};

/** One thing asked of ElevenLabs: Stop while it runs, and what came although it was stopped is kept, for it was paid. */
async function ask(page, busy, fn) {
  const say = (t) => (val(page, 'status').textContent = t);
  if (work.on(page.mine)) {
    hooks.stopVoiceStudio();
    return say('Stopped waiting. If ElevenLabs still finishes it, it lands in “Your lines” all the same.');
  }
  const mine = (page.mine = work.start());
  if (!mine) return;
  hooks.elevenPaint();
  page.pressed?.closest('.row')?.after(val(page, 'status')); // what it says stands by the button
  quiet();
  say(busy);
  try {
    const done = await fn(say, () => work.on(mine));
    if (work.on(mine)) say(done || '');
  } catch (e) {
    if (work.on(mine)) say(`It did not work: ${e?.message || e}`);
  } finally {
    work.end(mine);
    used();
  }
}
/** Make it a line, and let it be heard. then: called once it is saved, which on a full phone may be later. */
async function landed(line, bytes, on, then = null) {
  const { line: l, why } = await keepLine({ ...line, ext: studio.soundKind(bytes) || line.ext || 'mp3' }, bytes, then);
  if (on() && open()) play(l, bytes);
  else toast(why ? `${line.label} is there, but could not be saved: see “Your lines” in the Voice Studio` : `Ready in the Voice Studio: ${line.label}`, why ? 5000 : undefined);
  return why ? `It is there, but could not be saved: ${why}. Try to keep it again below, or export it.` : `${l.seconds ? `${clock(l.seconds)} long. ` : ''}It is in “Your lines” below.`;
}
/** …with its button, which stops it too. */
function goBtn(page, label, fn) {
  const b = button(label, fn, 'primary-btn');
  page.go = [...(page.go || []), { b, label }];
  return b;
}
const statusLine = () => ((p) => ((p.dataset.f = 'status'), p.setAttribute('aria-live', 'polite'), p))(el('p', 'hint'));
hooks.elevenPaint = () => {
  for (const p of pages.values())
    for (const { b, label } of p.go || []) {
      const mine = work.on(p.mine) && p.pressed === b;
      b.textContent = mine ? '⏹ Stop' : label;
      b.classList.toggle('danger', mine);
    }
};
const press = (page, b, busy, fn) => {
  if (!work.on(page.mine)) page.pressed = b;
  return ask(page, busy, fn);
};
/** …for what ends in a line: not while others wait to be saved. */
const pressLine = (page, b, busy, fn) => press(page, b, busy, (say, on) => (roomForMore(), fn(say, on)));

/** A sound from the phone: a file, the microphone, or one of the lines. */
const pickers = new Set();
let visit = 0; // counts up when a page is left
function soundPick({ video = false, seconds = LONG_RECORDING, many = false } = {}) {
  const box = el('div', 'ves-pick');
  const what = el('p', 'hint', 'Nothing picked yet.');
  const audio = Object.assign(document.createElement('audio'), { controls: true, hidden: true });
  const file = Object.assign(document.createElement('input'), { type: 'file', accept: video ? 'audio/*,video/*' : 'audio/*,video/mp4', hidden: true, multiple: many });
  const me = { box, files: [], mic: false };
  let url = '';
  const show = () => {
    const f = me.files[0];
    URL.revokeObjectURL(url);
    audio.hidden = !f;
    audio.removeAttribute('src');
    if (f) audio.src = url = URL.createObjectURL(new Blob([f.bytes], { type: f.type }));
    what.textContent = f ? me.files.map((x) => `${x.name} (${(x.bytes.length / 1048576).toFixed(1)} MB)`).join(', ') : 'Nothing picked yet.';
    me.onchange?.();
  };
  const take = (f) => {
    if (f.bytes.length > LARGEST) return toast(`${f.name} is larger than 25 MB, which is too much to send from here`, 5000);
    me.files = many ? [...me.files, f] : [f];
    show();
  };
  me.clear = () => ((me.files = []), show());
  file.onchange = async () => {
    for (const f of [...file.files]) take(f.size > LARGEST ? { name: f.name, bytes: { length: f.size } } : { name: f.name, type: f.type || 'audio/mpeg', bytes: new Uint8Array(await f.arrayBuffer()) });
    file.value = '';
  };
  const rec = button('🎤 Record', () => (me.mic ? me.stop() : start()));
  async function start() {
    const here = visit;
    if (!(await micPermission().catch(() => false))) return toast('Chronicle may not use the microphone: allow it in the phone’s settings.', 5000);
    for (const p of pickers) if (p.mic) await p.stop(true);
    quiet();
    try {
      await Neu.recordStart({ seconds });
    } catch (e) {
      return toast(e.message || String(e));
    }
    me.mic = true;
    if (here !== visit || document.hidden) return me.stop(true); // the page was left while it was being opened
    rec.textContent = '⏹ Stop';
    rec.classList.add('danger');
  }
  me.stop = async (drop = false) => {
    if (!me.mic) return;
    me.mic = false;
    rec.textContent = '🎤 Record';
    rec.classList.remove('danger');
    const r = await Neu.recordStop({ drop }).catch((e) => void toast(e.message || String(e)));
    if (drop) return void (what.textContent = me.files.length ? what.textContent : 'Nothing picked yet.');
    if (r?.data) take({ name: `Recording ${me.files.length + 1}.wav`, type: 'audio/wav', bytes: wavOf(fromBase64(r.data), r.rate) });
  };
  me.heard = (e) => me.mic && (what.textContent = `Recording… ${clock(e.seconds)} of ${clock(seconds)}`);
  const line = button('🔊 One of your lines', async () => {
    const l = await oneLine();
    if (l) take({ name: `${l.label}.${l.ext || 'wav'}`, type: l.ext === 'mp3' ? 'audio/mpeg' : `audio/${l.ext || 'wav'}`, bytes: await soundOf(l) });
  });
  box.append(row(button(video ? '📂 A sound or video file' : '📂 A sound file', () => file.click()), Neu?.recordStart ? rec : null, line, many ? button('🗑', me.clear) : null), file, what, audio);
  pickers.add(me);
  return me;
}
// Out of the app: Android gives it only silence there, so what was said until now is kept
document.addEventListener('visibilitychange', () => document.hidden && pickers.forEach((p) => p.stop()));
Neu?.addListener?.('neuMic', (e) => pickers.forEach((p) => p.heard(e)));
Neu?.addListener?.('neuMicFull', () => pickers.forEach((p) => p.stop()));
async function oneLine(title = 'Which one?') {
  const all = linesNow();
  if (!all.length) return void toast('There are no lines yet');
  const id = await chooseOne(title, all.map((l) => ({ value: l.id, label: (l.text || l.label).slice(0, 80), sub: `${l.label} · ${clock(l.seconds)}` })));
  return all.find((l) => l.id === id);
}

// ---------- the account ----------
let models = [];
let voices = [];
let account = null;
async function used() {
  if (!elevenReady()) return;
  account = await elevenAccount();
  $('#ves-used').textContent = account ? `${await elevenUsage(account)}${account.tier ? ` · ${account.tier} plan` : ''}` : '';
}
const model = () => models.find((m) => m.model_id === $('#ves-model').value) || { model_id: $('#ves-model').value };
const settings = () => ({ stability: Number($('#ves-stability').value), similarity: Number($('#ves-similarity').value), style: Number($('#ves-style').value), speed: Number($('#ves-speed').value), boost: $('#ves-boost').checked });
const NORMAL = { stability: 0.5, similarity: 0.75, style: 0, speed: 1, boost: true };
function showSettings(s) {
  for (const k of ['stability', 'similarity', 'style', 'speed']) $(`#ves-${k}`).value = String(s[k] ?? NORMAL[k]);
  $('#ves-boost').checked = s.boost !== false;
}
function langs() {
  const s = $('#ves-lang');
  const was = s.value || set().elevenLang || '';
  const list = [...(model().languages || [])].sort((a, b) => a.name.localeCompare(b.name));
  s.replaceChildren(new Option('Told by the text', ''), ...list.map((l) => new Option(l.name, l.language_id)));
  s.value = list.some((l) => l.language_id === was) ? was : '';
}
/** The page is opened with ElevenLabs, or it is picked there. */
hooks.elevenOpen = async () => {
  const s = set();
  if (!$('#ves-format').options.length) {
    $('#ves-format').append(...studio.elevenFormats().map(([v, t]) => new Option(t, v)));
    $('#ves-format').value = s.elevenFormat || 'mp3_44100_128';
    showSettings(s.eleven || {});
  }
  if (!elevenReady()) return;
  used();
  models = await elevenModelList().catch(() => []);
  const list = models.length ? models.map((m) => [m.model_id, m.name]) : ELEVEN_MODELS;
  $('#ves-model').replaceChildren(...list.map(([v, t]) => new Option(t, v)));
  $('#ves-model').value = [s.elevenModel, 'eleven_v4', 'eleven_v3', pref('elevenModel'), list[0]?.[0]].find((v) => v && list.some(([x]) => x === v)) || '';
  langs();
  paint();
};
/** Its voices in the studio's own list; pick: one to choose now. */
hooks.elevenVoiceList = async (pick = '') => {
  const s = $('#vst-voice');
  if (!elevenReady()) return;
  try {
    voices = await elevenVoices();
  } catch (e) {
    voices = [];
    status(e.message || String(e));
  }
  if (!byEleven()) return;
  const mine = voices.filter((v) => /cloned|generated|professional/.test(v.category));
  const group = (label, list) => ((g) => (g.append(...list.map((v) => new Option(v.label, v.name))), g))(Object.assign(document.createElement('optgroup'), { label }));
  s.replaceChildren(...(mine.length ? [group('Yours', mine)] : []), group('Others', voices.filter((v) => !mine.includes(v))));
  s.value = [pick, set().elevenVoice, pref('ttsVoice'), voices[0]?.name].find((v) => v && voices.some((x) => x.name === v)) || '';
  delete $('#vst-cast').dataset.for;
  castNow();
  for (const p of pages.values()) p.voices?.();
  hooks.tuneBack?.();
  paint();
};
const voiceOptions = () => [...$('#vst-voice').children].map((x) => x.cloneNode(true));
function voiceField(page, name, label) {
  const s = document.createElement('select');
  const fill = () => {
    const was = s.value;
    s.replaceChildren(...voiceOptions());
    s.value = voices.some((v) => v.name === was) ? was : $('#vst-voice').value;
  };
  page.voices = ((before) => () => (before?.(), fill()))(page.voices);
  fill();
  return field(name, label, s);
}

// ---------- saying the script ----------
const planNow = () => studio.elevenPlan(scriptNow(), { voice: $('#vst-voice').value, model: model().model_id, cast: castOf(), max: model().maximum_text_length_per_request || 5000 });
const cost = (plan) => Math.round(studio.lettersOf(plan) * studio.creditsPer(model()));
/** What the page tells about the script: what it costs, and which marks do nothing. */
hooks.elevenLook = (any) => {
  const m = model().model_id;
  $('#ves-model-note').textContent = studio.actsMarks(m) ? 'Acts on marks in brackets.' : m ? 'Does not act on marks: only the pauses count.' : '';
  for (const k of ['stability', 'similarity', 'style', 'speed']) $(`#ves-${k}`).nextElementSibling.textContent = k === 'speed' ? `×${$('#ves-speed').value}` : percent(Number($(`#ves-${k}`).value));
  if (!any) return {};
  const { plan, left } = planNow();
  return {
    cost: `about ${cost(plan).toLocaleString()} credits`,
    left: left.length ? `${[...left].slice(0, 6).join(', ')}: this model does not act on ${left.length > 1 ? 'them, so they are' : 'it, so it is'} left out. v3 and v4 do.` : '',
  };
};
const parts = studio.paidParts();
const LATE = 60000; // a part that takes longer than this may never come: the request itself gives up after 5 minutes
hooks.elevenSay = async ({ voice, on, status: say }) => {
  const { plan } = planNow();
  if (!plan.length) throw new Error('there are no words in it');
  const credits = cost(plan);
  const o = { model: model().model_id, format: $('#ves-format').value, settings: settings(), m: model(), language: $('#ves-lang').value };
  const keyOf = (p, i) => JSON.stringify([p, i, o.model, o.format, o.settings, o.language]);
  const mine = plan.map(keyOf);
  const late = () => mine.filter((k) => parts.since(k) && Date.now() - parts.since(k) > LATE);
  if (late().length && (await confirmSheet('Ask ElevenLabs again?', 'It was asked more than a minute ago, and no answer came yet. If you ask again, it may cost the credits twice.', 'Ask again', 'Keep waiting')) && on()) parts.done(late());
  const unmade = plan.filter((p, i) => !parts.has(mine[i]));
  if (cost(unmade) > EXPENSIVE && !(await confirmSheet('Say all of it?', `About ${cost(unmade).toLocaleString()} credits${account ? `, and ${Math.max(0, account.character_limit - account.character_count).toLocaleString()} are left` : ''}.`, 'Say it', 'Not now'))) return null;
  parts.begin(mine);
  const near = (x, p) => (x && x.voice === p.voice && x.text) || '';
  const sounds = [];
  for (const [i, p] of plan.entries()) {
    if (!on()) return null;
    const which = plan.length > 1 ? `part ${i + 1} of ${plan.length}` : 'it';
    say(parts.since(mine[i]) ? `Waiting for ${which}: it was asked for before you stopped…` : `Making ${which}…`);
    sounds.push(await parts.get(mine[i], () => studio.elevenPart(p, { ...o, before: near(plan[i - 1], p), after: near(plan[i + 1], p) })));
  }
  if (!on()) return null;
  const label = voices.find((v) => v.name === voice)?.called || 'ElevenLabs';
  const mp3 = o.format.startsWith('mp3');
  let bytes;
  if (sounds.length === 1) [bytes] = sounds;
  else if (mp3 && !plan.slice(0, -1).some((p) => p.pause)) bytes = new Uint8Array(await new Blob(sounds).arrayBuffer()); // MP3s play on as one
  else {
    say('Putting the parts together…');
    // WAVs are joined as they are; unpacked, all of them come at 44,100 a second, which makes 24 kHz nearly twice as large
    let list = sounds.map(readWav);
    if (!list.every((w) => w?.pcm.length && w.rate === list[0].rate)) {
      list = [];
      for (const s of sounds) {
        const b = await unpack(s);
        list.push({ rate: b.sampleRate, pcm: Int16Array.from(b.getChannelData(0), (v) => Math.max(-1, Math.min(1, v)) * 32767) });
      }
    }
    const [{ rate }] = list;
    bytes = wavOf(joinParts(list.map((w, i) => ({ pcm: w.pcm, gain: 1, pause: plan[i].pause })), rate), rate);
  }
  used();
  // done: once it is saved. The same words again are another try then; the parts of other scripts stay
  return { bytes, ext: studio.soundKind(bytes) || (mp3 ? 'mp3' : 'wav'), label, credits, done: () => parts.done(mine) };
};
$('#ves-model').onchange = () => (keep({ elevenModel: $('#ves-model').value }), langs(), paint());
$('#ves-lang').onchange = () => keep({ elevenLang: $('#ves-lang').value });
$('#ves-format').onchange = () => keep({ elevenFormat: $('#ves-format').value });
for (const k of ['stability', 'similarity', 'style', 'speed', 'boost']) $(`#ves-${k}`).oninput = () => (keep({ eleven: settings() }), paint());
$('#ves-reset').onclick = () => (showSettings(NORMAL), keep({ eleven: null }), paint());

// ---------- the text: from a file or a page, and with feelings ----------
async function putText(text, from) {
  const box = $('#vst-text');
  const t = text.replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return toast('There is no text in it that the app can read', 5000);
  if (box.value.trim() && !(await confirmSheet('Replace the words in the box?', '', 'Replace'))) return;
  box.value = t.slice(0, box.maxLength);
  $('#vst-unfeel').hidden = true;
  keep({ text: box.value });
  paint();
  if (t.length > box.maxLength) toast(`Only the first ${box.maxLength.toLocaleString()} letters of ${from} fit`, 5000);
}
const textFile = Object.assign(document.createElement('input'), { type: 'file', accept: '.txt,.md,.pdf,.docx,.odt,.pptx,.odp,.html,.htm,.epub,.srt,.csv,text/*', hidden: true });
$('#vst-file').after(textFile);
textFile.onchange = async () => {
  const f = textFile.files[0];
  textFile.value = '';
  if (!f) return;
  try {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!/\.epub$/i.test(f.name)) return await putText(await fileText(f.name, bytes), f.name);
    const all = epubChapters(bytes);
    if (!all.length) return toast('There are no chapters in this book that the app can read', 5000);
    const i = await chooseOne('Which chapter?', all.map((c, n) => ({ value: n, label: c.title, sub: `${c.text.length.toLocaleString()} letters` })));
    if (i != null) await putText(all[i].text, all[i].title);
  } catch (e) {
    toast(`Could not read it: ${String(e?.message || e).slice(0, 160)}`, 5000);
  }
};
$('#vst-file').onclick = async () => {
  const how = await chooseOne('Text from…', [
    { value: 'file', label: '📂 A file', sub: 'Text, PDF, Word, a web page, or a book (EPUB) by its chapters' },
    { value: 'web', label: '🌐 A web address', sub: 'The words of the page' },
  ]);
  if (how === 'file') return textFile.click();
  if (how !== 'web') return;
  const url = await askText('Web address', '', { placeholder: 'https://…', ok: 'Read it' });
  if (!url) return;
  status('Reading the page…');
  const r = await readUrl(/^https?:\/\//i.test(url) ? url.trim() : `https://${url.trim()}`, { maxChars: 40000 }).catch((e) => ({ note: e.message }));
  status('');
  if (r.ok === false || !r.text) return toast(`Could not read it: ${r.note || 'there is no text on it'}`, 5000);
  await putText(r.text, 'the page');
};
/** Letters and digits alone: feelings may be added, words not changed. */
const bare = (t) => t.replace(/\[[^\]]*\]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
let before = '';
let feeling = null;
$('#vst-feel').onclick = async () => {
  const b = $('#vst-feel');
  if (feeling) return feeling.forEach((f) => f());
  const text = $('#vst-text').value.trim();
  if (!text) return toast('Type the words first');
  const list = councilModels(state.settings, state.models);
  const id = [pref('overviewModel'), state.settings.model, list[0]?.id].find((x) => x && list.some((m) => m.id === x));
  if (!id) return toast('This needs a chat model – add one in Settings › Account & models', 5000);
  const free = byEleven() && studio.actsMarks(model().model_id);
  const system = `You prepare a script for a voice actor. Put short stage directions in square brackets into the text, each directly before the words it is for, where they fit the meaning: ${free ? 'feelings such as [excited], [sad], [whispers], [sarcastic], and sounds of the voice such as [laughs], [sighs], [clears throat], [short pause]' : `only these: ${MARKS.map((m) => `[${m}]`).join(', ')}`}. Use few: about one for every two sentences, none where the words already say enough. Never change, add, remove or translate a word of the text; keep its lines and the names lines begin with. Never describe pictures, movement or music. Answer with the text alone.`;
  feeling = new Set();
  b.textContent = '⏹ Stop';
  status(`${list.find((m) => m.id === id)?.name || id} is reading it…`);
  const r = await requestText({ id: 'voice-studio' }, { model: id, tag: 'feelings', messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }, feeling, () => {});
  feeling = null;
  b.textContent = '✨ Add feelings';
  status('');
  if (r.stopped) return;
  if (r.error) return status(`The feelings could not be added: ${r.error}`);
  const got = withoutThoughts(r.text).trim().replace(/^```\w*\n?|\n?```$/g, '').trim();
  if ($('#vst-text').value.trim() !== text) return status('You changed the words meanwhile: yours stay.');
  if (bare(got) !== bare(text)) return status('The model changed your words, so its answer was left out. Try again, or pick another chat model.');
  before = text;
  $('#vst-text').value = got;
  $('#vst-unfeel').hidden = false;
  keep({ text: got });
  paint();
};
$('#vst-unfeel').onclick = () => {
  $('#vst-text').value = before;
  $('#vst-unfeel').hidden = true;
  keep({ text: before });
  paint();
};
$('#vst-text').addEventListener('input', () => ($('#vst-unfeel').hidden = true));

// ---------- the pages of the other tools ----------
const pages = new Map();
const PAGES = {
  change(p) {
    const pick = soundPick();
    const mode = select([['speech', 'Talking'], ['singing', 'Singing']]);
    const speech = el('div');
    speech.append(slider('melody', 'Melody', 0, 1, 0.05, 0, (v) => (v ? percent(v) : 'yours')), slider('cadence', 'Rhythm', 0, 1, 0.05, 0, (v) => (v ? percent(v) : 'yours')), slider('accent', 'Accent', 0, 1, 0.05, 0, (v) => (v ? percent(v) : 'yours')), ...field('target', 'Which accent', select([['', 'The voice’s own'], ...studio.ACCENTS.map((a) => [a, a.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())])])));
    const sing = el('div');
    sing.hidden = true;
    sing.append(slider('pitch', 'Higher, lower', -24, 24, 1, 0, (v) => (v ? `${v > 0 ? '+' : ''}${v}` : '0')), el('p', 'hint', 'In half steps: 12 is an octave.'));
    mode.onchange = () => ((speech.hidden = mode.value !== 'speech'), (sing.hidden = mode.value === 'speech'));
    const go = goBtn(p, '🎭 Change it', () =>
      pressLine(p, go, 'Sending it and waiting for the new voice…', async (say, on) => {
        const f = pick.files[0];
        if (!f) throw new Error('pick or record something first');
        const v = val(p, 'voice').value;
        const num = (n) => Number(val(p, n).value);
        const b = await studio.changeVoice(f, v, { mode: mode.value, pitch: num('pitch'), accent: num('accent'), target: val(p, 'target').value, melody: num('melody'), cadence: num('cadence'), clean: val(p, 'clean').checked, format: $('#ves-format').value.startsWith('mp3') ? $('#ves-format').value : 'mp3_44100_128' });
        return landed({ tool: 'change', label: voices.find((x) => x.name === v)?.called || 'New voice', text: `${f.name} in another voice` }, b, on);
      }));
    p.append(el('p', 'hint', 'Say something yourself, and another voice says it as you did. The sliders give it more of that voice’s own melody, rhythm and accent. The recording goes to ElevenLabs, which counts its minutes.'), pick.box, ...voiceField(p, 'voice', 'The voice it becomes'), ...field('mode', 'What it is', mode), speech, sing, tick('clean', 'Take out background noise first'), row(go), statusLine());
  },
  effect(p) {
    const len = slider('seconds', 'Length', 0, 30, 0.5, 0, (v) => (v ? `${v} s` : 'any'));
    const est = el('span', 'dim');
    len.querySelector('input').addEventListener('input', () => (est.textContent = Number(val(p, 'seconds').value) ? `about ${Math.round(Number(val(p, 'seconds').value) * 40)} credits` : ''));
    const go = goBtn(p, '⚡ Make it', () =>
      pressLine(p, go, 'Making the sound…', async (say, on) => {
        const text = val(p, 'text').value.trim();
        if (!text) throw new Error('describe the sound first');
        const s = Number(val(p, 'seconds').value);
        const b = await studio.soundEffect(text, { seconds: s ? Math.max(0.5, s) : null, influence: Number(val(p, 'influence').value), loop: val(p, 'loop').checked });
        return landed({ tool: 'effect', label: 'Sound effect', text }, b, on);
      }));
    p.append(...field('text', 'The sound', area('An old wooden door creaks open, then heavy rain on a tin roof', 3, 450), 'English works best.'), len, slider('influence', 'To the letter', 0, 1, 0.05, 0.3, percent), tick('loop', 'Can go round and round', 'Its end fits its beginning: for rain, a street, a hum'), row(go, est), statusLine());
  },
  music(p) {
    const go = goBtn(p, '🎵 Make it', () =>
      pressLine(p, go, 'Making the music. This can take a minute or more…', async (say, on) => {
        const text = val(p, 'text').value.trim();
        if (!text) throw new Error('describe the music first');
        const s = Number(val(p, 'seconds').value);
        const b = await studio.music(text, { seconds: s ? Math.max(3, s) : null, instrumental: val(p, 'instrumental').checked });
        return landed({ tool: 'music', label: 'Music', text }, b, on);
      }));
    p.append(...field('text', 'The music', area('Slow lo-fi piano with soft drums, a rainy evening, warm and a little sad', 4, 4000), 'Kind, instruments, mood and speed. For a song, write the words to sing too.'), slider('seconds', 'Length', 0, 600, 5, 30, (v) => (v ? clock(v) : 'any')), tick('instrumental', 'Without singing', '', true), row(go), statusLine(), el('p', 'hint', 'Music needs a paid plan at ElevenLabs.'));
  },
  clean(p) {
    const pick = soundPick();
    const est = el('span', 'dim');
    pick.onchange = async () => {
      const f = pick.files[0];
      est.textContent = '';
      const s = f && (await unpack(f.bytes).catch(() => null))?.duration;
      if (s && f === pick.files[0]) est.textContent = `about ${Math.round((s / 60) * 1000).toLocaleString()} credits`;
    };
    const go = goBtn(p, '🧹 Clean it', () =>
      pressLine(p, go, 'Sending it and waiting for the clean voice…', async (say, on) => {
        const f = pick.files[0];
        if (!f) throw new Error('pick or record something first');
        return landed({ tool: 'clean', label: 'Cleaned', text: f.name }, await studio.cleaned(f), on);
      }));
    p.append(el('p', 'hint', 'Takes music, noise and echo away and leaves the voice. The recording goes to ElevenLabs.'), pick.box, row(go, est), statusLine());
  },
  voices(p) {
    const list = el('div');
    p.voices = () => {
      const mine = voices.filter((v) => /cloned|generated|professional/.test(v.category));
      list.replaceChildren(
        el('p', 'hint', `${mine.length ? '' : 'None of your own yet. '}${account?.voice_limit ? `${account.voice_slots_used ?? 0} of ${account.voice_limit} places used.` : ''}`),
        ...mine.map((v) =>
          item(v.called, v.category, [
            v.preview ? listen(() => v.preview, v.called) : null,
            button('🗣 Use', () => (($('#vst-voice').value = v.name), keep({ elevenVoice: v.name }), toTool('say'))),
            button('🗑', async () => {
              if (!(await confirmSheet(`Delete ${v.called}?`, 'It is deleted from your ElevenLabs account, for every app that uses it. It cannot be brought back.', 'Delete'))) return;
              await studio.deleteVoice(v.name).then(changed, (e) => toast(e.message));
            }),
          ]),
        ),
      );
    };
    const changed = async (id) => {
      elevenVoicesChanged();
      await used();
      await hooks.elevenVoiceList(typeof id === 'string' ? id : '');
    };
    // a copy of a voice
    const pick = soundPick({ many: true, seconds: CLONE_RECORDING });
    const cloneBtn = goBtn(p, '🎙 Clone it', () =>
      press(p, cloneBtn, 'Sending the recordings…', async () => {
        const name = val(p, 'cloneName').value.trim();
        if (!pick.files.length) throw new Error('pick or record something first');
        if (!name) throw new Error('give the voice a name');
        if (!val(p, 'ok').checked) throw new Error('tick that you may clone this voice');
        const r = await studio.cloneVoice(name, pick.files, { clean: val(p, 'cloneClean').checked });
        val(p, 'ok').checked = false; // asked for each voice
        pick.clear();
        await changed(r.voice_id);
        return r.requires_verification ? `${name} is there, but ElevenLabs wants you to confirm it on its website first.` : `${name} is ready, and picked under 🗣 Say.`;
      }));
    const clone = fold('🎙 Clone a voice', el('p', 'hint', 'One to two minutes of one person talking, without music or noise. It goes to ElevenLabs and stays in your account there. Needs the Starter plan or more. To clone on this phone only, pick NeuTTS above.'), pick.box, ...field('cloneName', 'Name', input('Alex', 100)), tick('cloneClean', 'Take out background noise first'), tick('ok', 'It is my own voice, or the speaker allowed me to clone it'), row(cloneBtn));
    // a new one from words, or one changed by words
    const tries = el('div');
    const about = area('A warm, low voice of an old sea captain with a slight Scottish accent, unhurried', 3, 1000);
    const of = document.createElement('select');
    p.voices = ((b) => () => {
      b();
      const was = of.value;
      of.replaceChildren(new Option('A new voice', ''), ...voices.filter((v) => /cloned|generated|professional/.test(v.category)).map((v) => new Option(`${v.called}, changed`, v.name)));
      of.value = [...of.options].some((o) => o.value === was) ? was : '';
    })(p.voices);
    const designBtn = goBtn(p, '✨ Make three tries', () =>
      press(p, designBtn, 'Making three tries…', async () => {
        const words = about.value.trim();
        if (words.length < 20) throw new Error('describe the voice in a sentence or two');
        const got = await studio.designVoice(words, { of: of.value, text: val(p, 'sample').value.trim() });
        tries.replaceChildren(
          ...got.map((t, i) =>
            item(`Try ${i + 1}`, '', [
              listen(() => fromBase64(t.sound), `try ${i + 1}`),
              button('Keep this one', async () => {
                const name = await askText('Name of the voice', '', { ok: 'Keep it', max: 100 });
                if (!name) return;
                try {
                  const v = await studio.keepVoice(name, words, t.id);
                  tries.replaceChildren();
                  await changed(v.voice_id);
                  val(p, 'status').textContent = `${name} is ready, and picked under 🗣 Say.`;
                } catch (e) {
                  toast(e.message, 5000);
                }
              }),
            ]),
          ),
        );
        return 'Listen to them, and keep the one you like.';
      }));
    const design = fold('✨ Describe a voice', el('p', 'hint', 'Age, tone, accent, pace, who they are. ElevenLabs makes three tries; you pay for the words they say.'), ...field('of', 'What to make', of), ...field('about', 'How it sounds', about), ...field('sample', 'What the tries say (100 letters or more, or empty)', area('', 2, 1000)), row(designBtn), tries);
    // voices other people share
    const found = el('div');
    let at = 0;
    const look = async (more = false) => {
      at = more ? at + 1 : 0;
      try {
        const r = await studio.voiceLibrary({ search: val(p, 'search').value.trim(), gender: val(p, 'gender').value, language: val(p, 'language').value, page: at });
        found.querySelector('[data-more]')?.remove();
        const free = account?.tier === 'free';
        const rows = r.voices.map((v) =>
          item(v.name, [v.about, v.rate > 1 ? `costs ×${v.rate}` : '', free && !v.free ? 'not on the free plan' : ''].filter(Boolean).join(' · '), [
            v.preview ? listen(() => v.preview, v.name) : null,
            button('➕ Add', async (e) => {
              const b = e.currentTarget;
              b.disabled = true;
              try {
                const got = await studio.addVoice(v);
                await changed(got.voice_id);
                b.textContent = '✓ Added';
              } catch (err) {
                b.disabled = false;
                toast(err.message, 5000);
              }
            }),
          ]),
        );
        found[more ? 'append' : 'replaceChildren'](...(rows.length || more ? rows : [el('p', 'hint', 'Nothing found.')]));
        if (r.more) found.append(((b) => ((b.dataset.more = '1'), b))(button('Show more', () => look(true))));
      } catch (e) {
        toast(e.message, 5000);
      }
    };
    const library = fold('🌐 Voice library', el('p', 'hint', 'Voices other people share. On the free plan they cannot be used from an app, only on ElevenLabs’ website.'), ...field('search', 'Search', input('narrator, villain, calm…')), ...field('gender', 'Who', select([['', 'Anyone'], ['female', 'Female'], ['male', 'Male'], ['neutral', 'Neutral']])), ...field('language', 'Language', select([['', 'Any'], ...studio.DUB_TO])), row(button('🔎 Search', () => look())), found);
    p.append(list, clone, design, library, statusLine());
    p.voices();
    p.show = () => used().then(p.voices);
  },
  dub(p) {
    const pick = soundPick({ video: true });
    const WAIT = () => globalThis.__ocmDubMs || 10000;
    const again = el('div');
    const wait = async (job, say, on) => {
      for (;;) {
        const s = await studio.dubState(job.id);
        if (s.failed) {
          keep({ dub: null });
          throw new Error(s.failed);
        }
        if (s.done) {
          say('Fetching it…');
          const [b, words] = await Promise.all([elevenFile(s.sound), s.words ? elevenFile(s.words, { bytes: false }).catch(() => '') : '']);
          const said = words.split('\n').filter((l) => l.trim() && !/-->|^WEBVTT|^\d+$/.test(l.trim())).join(' ');
          const r = await landed({ tool: 'dub', label: `${job.to}: ${job.name}`, text: said || job.name, ...(words ? { words } : {}) }, b, on, () => {
            if (set().dub?.id === job.id) keep({ dub: null });
            p.show();
          });
          return r;
        }
        if (!on()) return '';
        say(`ElevenLabs is ${s.step}… This takes a few minutes. You may close this page: it goes on there.`);
        await new Promise((ok) => setTimeout(ok, WAIT()));
        if (!on()) return '';
      }
    };
    p.show = () => {
      const job = set().dub;
      again.replaceChildren(...(job && !work.on(p.mine) ? [((b) => row(b, el('span', 'dim', `${job.name} in ${job.to}`)))(goOn)] : []));
    };
    const goOn = goBtn(p, '↻ Look for the last one', () => pressLine(p, goOn, 'Looking…', (say, on) => wait(set().dub, say, on)).finally(p.show));
    const go = goBtn(p, '🌍 Dub it', async () => {
      if (!work.on(p.mine) && set().dub && !(await confirmSheet('Start another one?', `${set().dub.name} in ${set().dub.to} has not been fetched yet. ElevenLabs keeps it on its website.`, 'Start it'))) return;
      await pressLine(p, go, 'Sending it…', async (say, on) => {
        const url = val(p, 'url').value.trim();
        const f = pick.files[0];
        if (!url && !f) throw new Error('pick a file or paste an address first');
        if (url && !/^https:\/\//.test(url)) throw new Error('the address has to begin with https://');
        const to = val(p, 'to').value;
        const r = await studio.startDub(url ? { url } : f, to);
        const job = { id: r.project_id, to: studio.DUB_TO.find(([c]) => c === to)[1], name: url ? url.replace(/^https:\/\/(www\.)?/, '').slice(0, 60) : f.name };
        if (!job.id) throw new Error('ElevenLabs did not start it');
        keep({ dub: job });
        return wait(job, say, on);
      });
      p.show();
    });
    p.append(el('p', 'hint', 'The same voices, in another language. You get the sound and its subtitles, not a new video. ElevenLabs counts the minutes; on the free plan it adds a mark that can be heard.'), pick.box, ...field('url', 'Or an address (for long videos)', input('https://…', 2000)), ...field('to', 'Into', select(studio.DUB_TO, 'en')), row(go), again, statusLine());
  },
  write(p) {
    const pick = soundPick({ video: true });
    const out = area('', 8, 400000);
    const after = el('div');
    after.hidden = true;
    const go = goBtn(p, '📝 Write it down', () =>
      press(p, go, 'Sending it and waiting for the words…', async () => {
        const f = pick.files[0];
        if (!f) throw new Error('pick or record something first');
        const r = await studio.writtenDown(f, { speakers: val(p, 'speakers').checked, events: val(p, 'events').checked });
        if (!r.text) throw new Error('there are no words in it');
        out.value = r.script || r.text;
        after.hidden = false;
        return r.script ? 'Written down, by who says it.' : 'Written down.';
      }));
    after.append(
      ...field('words', 'What is said', out),
      row(
        button('🗣 Say it in other voices', async () => {
          const words = out.value;
          toTool('say');
          await putText(words, 'it');
          if (/^Speaker \d+:/m.test(words)) $('#vst-people').checked = true;
          keep({ people: $('#vst-people').checked });
          paint();
        }),
        button('💾 Save as text', () => saveBytes('Transcript.txt', new TextEncoder().encode(out.value), 'download').catch((e) => toast(e.message))),
      ),
    );
    p.append(el('p', 'hint', 'The recording goes to ElevenLabs. To write it down on this phone instead: Settings › On-device studio › Transcribe.'), pick.box, tick('speakers', 'Tell the speakers apart', '', true), tick('events', 'Laughter and other sounds too', '', true), row(go), statusLine(), after);
  },
  history(p) {
    const list = el('div');
    const load = async (after = '') => {
      try {
        const r = await studio.elevenHistory(after);
        const rows = r.items.map((h) =>
          item(h.text.slice(0, 200) || 'Without words', `${h.voice} · ${new Date(h.at).toLocaleString()}`, [
            button('⬇ Put in “Your lines”', async (e) => {
              const b = e.currentTarget;
              b.disabled = true;
              try {
                const sound = await studio.historySound(h.id);
                await addLine({ tool: 'history', label: h.voice || 'ElevenLabs', text: h.text || 'Without words', ext: studio.soundKind(sound) || 'mp3' }, sound);
                b.textContent = '✓ There';
              } catch (err) {
                b.disabled = false;
                toast(err.message, 5000);
              }
            }),
          ]),
        );
        list.querySelector('[data-more]')?.remove();
        list[after ? 'append' : 'replaceChildren'](...(rows.length || after ? rows : [el('p', 'hint', 'Nothing yet.')]));
        if (r.more) list.append(((b) => ((b.dataset.more = '1'), b))(button('Show more', () => load(r.more))));
      } catch (e) {
        val(p, 'status').textContent = e.message || String(e);
      }
    };
    p.append(el('p', 'hint', 'What your account said before, also on the website. Fetching it again costs nothing. Sound effects and music are not in this list.'), statusLine(), list);
    p.show = () => ((val(p, 'status').textContent = ''), load());
  },
  mix(p) {
    let tracks = [];
    const list = el('div');
    const PLACES = [['after', 'After the one before'], ['with', 'Together with the one before'], ['under', 'Under everything, quietly']];
    const draw = () => {
      list.replaceChildren(
        ...tracks.map((t, i) => {
          const box = el('div', 'ves-track');
          const place = select(PLACES, t.place);
          place.className = 'field';
          place.setAttribute('aria-label', `Where ${t.name} is`);
          place.onchange = () => {
            t.place = place.value;
            if (t.place === 'under' && t.volume === 1) t.volume = 0.2;
            draw();
          };
          const gap = slider('gap', 'Shifted', -5, 10, 0.1, t.gap, (v) => `${v > 0 ? '+' : ''}${v} s`);
          gap.querySelector('input').addEventListener('input', (e) => (t.gap = Number(e.target.value)));
          gap.hidden = t.place === 'under';
          const loud = slider('volume', 'Loudness', 0, 1.5, 0.05, t.volume, percent);
          loud.querySelector('input').addEventListener('input', (e) => (t.volume = Number(e.target.value)));
          const move = (d) => () => ((tracks[i] = tracks[i + d]), (tracks[i + d] = t), draw());
          const label = (b, text) => (b.setAttribute('aria-label', text), b);
          const up = label(button('⬆', move(-1)), `Move ${t.name} up`);
          up.disabled = !i;
          box.append(el('b', null, `${i + 1}. ${t.name}`), place, gap, loud, row(up, label(button('🗑', () => ((tracks = tracks.filter((x) => x !== t)), draw())), `Take ${t.name} out`)));
          return box;
        }),
      );
      go.disabled = !tracks.length;
    };
    const add = async (name, bytes, under = false) => {
      try {
        const sound = await unpack(bytes);
        tracks.push({ name: name.slice(0, 60), sound, seconds: sound.duration, place: under ? 'under' : 'after', gap: 0, volume: under ? 0.2 : 1 });
        draw();
      } catch {
        toast(`${name} cannot be used: the phone does not know this format`, 5000);
      }
    };
    const file = Object.assign(document.createElement('input'), { type: 'file', accept: 'audio/*', hidden: true, multiple: true });
    file.onchange = async () => {
      const all = [...file.files];
      file.value = '';
      for (const f of all) await add(f.name, new Uint8Array(await f.arrayBuffer()));
    };
    const go = goBtn(p, '🎚 Make one sound', () =>
      pressLine(p, go, 'Putting it together…', async (say, on) => {
        const r = await mixed(tracks);
        if (!on()) return '';
        return landed({ tool: 'mix', label: 'Mix', text: tracks.map((t) => t.name).join(' + ') }, r.wav, on);
      }));
    p.append(
      el('p', 'hint', 'Several sounds as one: people after each other, an effect at the right moment, music under all of it. Made on this phone.'),
      list,
      row(
        button('➕ One of your lines', async () => {
          const l = await oneLine();
          if (l) await add(l.text || l.label, await soundOf(l), l.tool === 'music');
        }),
        button('📂 A sound file', () => file.click()),
      ),
      file,
      row(go),
      statusLine(),
    );
    draw();
  },
};
function item(name, about, buttons) {
  const box = el('div', 'ves-item');
  const t = el('div');
  t.append(el('b', null, name));
  if (about) t.append(el('small', null, about));
  box.append(t, row(...buttons));
  return box;
}
let shown = '';
/** A page is left, whichever way: nothing records or plays unseen. */
function leave() {
  visit++;
  quiet();
  for (const x of pickers) x.stop(true);
}
hooks.studioPage = (id) => {
  if (!pages.has(id)) {
    const p = el('div');
    pages.set(id, p);
    PAGES[id](p);
  }
  const p = pages.get(id);
  if (shown === id && p.isConnected) return;
  leave();
  $('#ves-page').replaceChildren(p);
  shown = id;
  p.show?.();
  hooks.elevenPaint();
};
hooks.studioClosed = () => {
  leave();
  shown = '';
};
