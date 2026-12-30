// 🌍 Talk translator (decision 619): two people, two languages, one phone lying between them. Each has a half of the
// screen (the upper one is turned round), taps and speaks; the other reads and hears it in their language. The phone's own
// recogniser hears, the phone's own voices speak, and the model picked for translating (the same setting as Transcribe
// audio › Translate) puts it into the other language. Nothing is kept unless you say so when you close it.
import { streamJob } from '../wholejobs.js';
import { cutOff } from '../transient.js';
import { cleanTalk, hearError, langOfPhone, speechCode, TALK_LANGS, talkLang, talkMessages, talkPage, voiceFor } from '../interpreter.js';
import { canListen, canListenLive, canSpeak, canStayOffline, installVoices, keepScreen, listen, listenLive, listVoices, micPermission, phoneVoice, speak, stopSpeaking } from '../speech.js';
import { isLocalModel } from '../localllm.js';
import { canCallModel } from '../models.js';
import { askText, chooseOne, confirmSheet } from './choose.js';
import { openSheet, persist, selectConv } from './chatlist.js';
import { $, defaultChatPersona, el, hooks, pref, state, toast, uid } from './core.js';
import { setPref } from './extras.js';
import { fillTranslateModels } from './transcribe-ui.js';

const SIDES = ['theirs', 'mine'];
const other = (side) => (side === 'mine' ? 'theirs' : 'mine');
const phoneLang = () => navigator.language || 'en-US';
const lang = (side) => talkLang(pref(side === 'mine' ? 'talkMine' : 'talkTheirs') || (side === 'mine' ? langOfPhone(phoneLang()) : ''));
const half = (side) => $(`#interp-${side}`);

/** S: { turns: [{ side, text, out, error?, busy? }], phase: 'idle' | 'hear' | 'work' | 'say', side, live, handle, gen, inline, quiet } – null while closed */
let S = null;
hooks.interpActive = () => !!S;
hooks.interpLocked = () => {
  if (!S) return;
  quit();
  paint();
};

// ---------- the page ----------
function open() {
  if (!canListen() && !canSpeak()) toast('This phone offers no speech recognition – you can still type (⌨)', 4000);
  hooks.readStop?.(); // a chat being read aloud would talk into it
  stopSpeaking();
  S = { turns: [], phase: 'idle', side: null, live: null, handle: null, gen: 0, inline: null, quiet: 0, busy: 0, voices: null };
  for (const [id, side] of [['#interp-lang-mine', 'mine'], ['#interp-lang-theirs', 'theirs']]) {
    const sel = $(id);
    if (!sel.options.length) for (const l of TALK_LANGS) sel.append(new Option(l.own === l.name ? l.name : `${l.name} – ${l.own}`, l.name));
    sel.value = lang(side).name;
  }
  if (lang('mine') === lang('theirs')) setLang('theirs', TALK_LANGS.find((l) => l !== lang('mine')).name);
  fillTranslateModels($('#interp-model'));
  $('#interp-auto').checked = !!pref('talkAuto');
  $('#interp-speak').checked = pref('talkSpeak') !== false;
  $('#interp-online').checked = !!pref('talkOnline');
  $('#interp-more').open = true; // the languages and where the words go are seen before the first word is said
  hooks.ambientSync?.(); // the microphone would hear it
  keepScreen(true);
  readVoices();
  openSheet('#interp-sheet', true);
  paint();
}
hooks.openInterpreter = open;
$('#open-interp').onclick = open;
$('#vs-interp').onclick = open;

/** Closed any way there is (✕, Back): everything stops, and what was said is gone unless you keep it. */
$('#interp-sheet').addEventListener('sheet-close', async () => {
  const s = S;
  if (!s) return;
  quit();
  S = null;
  keepScreen(false);
  hooks.ambientSync?.();
  const said = s.turns.filter((t) => t.out);
  if (!said.length) return;
  const names = [lang('mine').name, lang('theirs').name];
  if ((await chooseOne('Keep this talk?', [{ label: 'Throw it away', value: '' }, { label: '💬 Keep as a chat', sub: 'both languages, to read again or ask about', value: 'keep' }], `${said.length} thing${said.length === 1 ? '' : 's'} said. Nothing of it is kept unless you choose to.`)) === 'keep') keep(said, ...names);
});
async function keep(turns, mine, theirs) {
  const now = Date.now();
  const day = new Date(now).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const conv = { id: uid(), title: `Talk ${mine} ⇄ ${theirs}, ${day}`, titleSource: 'user', createdAt: now, updatedAt: now, personaId: defaultChatPersona().id, messages: [] };
  conv.messages.push({ role: 'user', content: `Talk translator: ${mine} ⇄ ${theirs}, ${day}`, at: now }, { role: 'assistant', content: talkPage(turns, mine, theirs), personaId: conv.personaId, at: now });
  await persist(conv);
  // a temporary chat ends when it is left: it stays open
  if (state.current?.temp && state.current.messages.some((m) => !m.greeting)) return toast(`Saved as “${conv.title}” – in the chat list`, 4000);
  openSheet('#asr-sheet', false);
  openSheet('#settings-sheet', false);
  await selectConv(conv.id);
}

function setLang(side, name) {
  setPref(side === 'mine' ? 'talkMine' : 'talkTheirs', name);
  $(`#interp-lang-${side}`).value = name;
}
for (const side of SIDES)
  $(`#interp-lang-${side}`).onchange = (e) => {
    const was = lang(side).name;
    // the other half's language picked here: the two change places
    if (e.target.value === lang(other(side)).name) setLang(other(side), was);
    setLang(side, e.target.value);
    quit();
    paint();
  };
$('#interp-swap').onclick = () => {
  const [a, b] = [lang('mine').name, lang('theirs').name];
  quit();
  setLang('mine', b);
  setLang('theirs', a);
  paint();
};
$('#interp-model').onchange = (e) => (setPref('asrTrModel', e.target.value), paint());
$('#interp-auto').onchange = (e) => setPref('talkAuto', e.target.checked);
$('#interp-speak').onchange = (e) => {
  setPref('talkSpeak', e.target.checked);
  if (!e.target.checked && S?.phase === 'say') stopSpeaking();
};
$('#interp-online').onchange = (e) => (setPref('talkOnline', e.target.checked), paint());
$('#interp-voices').onclick = () => installVoices?.()?.catch?.((e) => toast(e.message || 'Could not open it'));

// the phone's own voices, also when ElevenLabs or NeuTTS reads the chats: nothing said here goes to a voice service, and
// a text-to-speech app knows far more languages than NeuTTS
function readVoices() {
  const s = S;
  s.engine = phoneVoice({ engine: pref('ttsEngine') }).engine;
  listVoices(s.engine)
    .then((r) => (s.voices = r.voices || []))
    .catch(() => (s.voices = []))
    .then(() => S === s && paint());
}
const voiceOf = (l) => voiceFor(S?.voices, l, { prefer: pref('ttsVoice'), phone: phoneLang() });

function paint() {
  if (!S) return;
  const id = $('#interp-model').value;
  const name = $('#interp-model').selectedOptions[0]?.textContent.replace(/ \(the chat's model\)$/, '') || '';
  const mute = pref('talkSpeak') !== false && S.voices ? SIDES.filter((s) => !voiceOf(lang(s))).map((s) => lang(s).name) : [];
  $('#interp-note').textContent = [
    !id ? 'No model to translate with – add one in Settings › Account & models.' : isLocalModel(id) ? `${name} translates on this phone.` : `What is said goes as text to ${name} to be translated.`,
    pref('talkOnline') ? 'The phone’s speech recognition may send the sound to its maker (often Google).' : 'Speech is recognised on the phone, without the network, as far as its recogniser can.',
    pref('talkSpeak') !== false && SIDES.some((s) => voiceOf(lang(s))?.network) ? 'The voice that reads it aloud works over the network: its maker gets the translated words.' : '',
    mute.length ? `No voice for ${mute.join(' and ')} on this phone: it is shown, not spoken.` : '',
  ].filter(Boolean).join(' ');
  $('#interp-sum').textContent = `${id ? name : 'No model'}${id && isLocalModel(id) ? ' · on this phone' : ''} – options`;
  $('#interp-voices').hidden = !mute.length || !installVoices;
  for (const side of SIDES) {
    const l = lang(side);
    const box = half(side);
    box.lang = l.code;
    const mic = box.querySelector('.interp-mic');
    const mine = S.side === side;
    const hearing = S.phase === 'hear' && mine;
    mic.classList.toggle('on', hearing);
    mic.disabled = S.phase === 'work';
    mic.querySelector('.interp-say').textContent = hearing ? l.hear : l.say;
    mic.setAttribute('aria-pressed', String(hearing));
    drawLog(box.querySelector('.interp-log'), side);
  }
  document.querySelectorAll('.interp-live').forEach((n) => S.phase !== 'hear' && (n.textContent = ''));
}

/** What this half shows: what you said small, what the other said large, in your language. */
function drawLog(log, side) {
  log.textContent = '';
  for (const t of S.turns) {
    const mine = t.side === side;
    const row = el('div', `interp-turn${mine ? ' own' : ''}`);
    if (mine) {
      // heard wrong: a tap corrects it, and it is translated again
      const b = el('button', 'interp-said', t.text);
      b.type = 'button';
      b.dir = 'auto';
      b.title = 'Correct what was heard';
      b.onclick = () => correct(t);
      row.append(b);
    }
    if (t.error) {
      const b = el('button', 'interp-out bad', `↻ ${t.error}`);
      b.type = 'button';
      b.onclick = () => S.phase !== 'work' && work(t);
      row.append(b);
    } else {
      const b = el('button', `interp-out${mine ? ' small' : ''}`, t.busy ? t.out || '…' : `${t.out}`);
      b.type = 'button';
      b.dir = 'auto';
      b.title = 'Say it again';
      b.disabled = t.busy || !t.out;
      b.onclick = () => sayAgain(t);
      row.append(b);
    }
    log.append(row);
  }
  log.scrollTop = log.scrollHeight;
}

// ---------- hearing, translating, speaking ----------
/** Whatever is going on ends; what it still says is no longer heard. */
function quit() {
  if (!S) return;
  S.gen++;
  S.live?.stop();
  S.live = null;
  S.handle?.cancel?.();
  S.handle = null;
  if (S.phase === 'say') stopSpeaking();
  for (const t of S.turns) if (t.busy) Object.assign(t, { busy: false, error: 'Stopped – tap to translate it' });
  S.phase = 'idle';
  S.side = null;
}
async function press(side) {
  if (!S || S.phase === 'work') return;
  $('#interp-more').open = false;
  S.quiet = 0;
  // tapped while listening: that was all (it is translated now) – or, on the other half, the turn changes
  if (S.phase === 'hear' && (S.side === side || S.heard)) return S.live?.finish();
  quit();
  hear(side);
}
async function hear(side) {
  const s = S;
  if (!s) return;
  if (!canListen()) return type(side);
  const mine = ++s.gen;
  const on = () => S === s && s.gen === mine;
  if (s.inline == null) s.inline = canListenLive() && (await micPermission().catch(() => false));
  if (!on()) return;
  // no way to ask this recogniser to stay offline: it is not used before you say so
  if (!pref('talkOnline') && !(s.inline && canStayOffline())) return goOnline(side, 'Speech recognition may go online', 'Without the microphone permission (or in a browser) the app cannot keep the recogniser off the network: the sound may go to its maker, often Google. You can also type with ⌨.');
  Object.assign(s, { phase: 'hear', side, heard: '' });
  paint();
  const code = speechCode(lang(side), phoneLang());
  const box = half(side);
  const offline = !pref('talkOnline');
  let text = '';
  try {
    if (s.inline) {
      s.live = listenLive({
        lang: code,
        offline,
        pause: Number(pref('voicePause')) || 1800,
        onPartial: (t) => on() && ((s.heard = t), (box.querySelector('.interp-live').textContent = t)),
        onLevel: (x) => on() && box.style.setProperty('--level', String(x)),
      });
      text = await s.live.promise;
    } else text = await listen({ lang: code }); // no microphone permission: the system's own listening screen
  } catch (e) {
    if (!on()) return;
    s.live = null;
    const why = hearError(e?.message, offline && s.inline);
    if (why === 'again' && ++s.busy <= 3) {
      await new Promise((r) => setTimeout(r, globalThis.__ocmVoiceRetry ?? 500));
      return on() && hear(side);
    }
    quit();
    paint();
    if (why === 'pack') return goOnline(side, `No offline speech for ${lang(side).name}`, `The phone's recogniser could not hear ${lang(side).name} without the network. You can download the language in Android's settings (search for “speech”), or let it work online: the sound may then go to its maker, often Google.`);
    return toast(`${e.message || 'The speech recognition stopped'} – tap to try again, or type with ⌨`, 4500);
  }
  if (!on()) return;
  s.live = null;
  s.busy = 0;
  box.style.setProperty('--level', '0');
  if (text.trim()) {
    s.quiet = 0;
    return take(side, text.trim());
  }
  quit();
  paint();
  // taking turns by itself: nobody spoke here, perhaps the other one wants to. After a few silences it waits for a tap
  if (pref('talkAuto') && ++s.quiet < 4) hear(other(side));
}
/** Asked before anything said may leave the phone as sound; the answer is the switch under the languages. */
async function goOnline(side, title, why) {
  const s = S;
  if (!(await confirmSheet(title, why, 'Use it online', 'Not now'))) return;
  setPref('talkOnline', true);
  $('#interp-online').checked = true;
  if (S === s && s) (paint(), hear(side));
}
function take(side, text) {
  const t = { side, text, out: '', from: lang(side).name, to: lang(other(side)).name }; // as they were when it was said
  S.turns.push(t);
  return work(t);
}
/** Into the other language, and said there. */
async function work(t) {
  const s = S;
  if (!s) return;
  quit();
  const mine = s.gen;
  const on = () => S === s && s.gen === mine;
  const model = $('#interp-model').value;
  Object.assign(t, { busy: true, error: '', out: '' });
  Object.assign(s, { phase: 'work', side: t.side });
  paint();
  try {
    if (!model || !canCallModel(state.settings, state.models, model)) throw new Error('Pick a model you can use, above');
    const { from, to } = t;
    const before = s.turns.slice(0, s.turns.indexOf(t)).filter((x) => x.out).map((x) => ({ from: x.from, text: x.text, out: x.out }));
    let out = '';
    await new Promise((resolve, reject) => {
      s.handle = streamJob(state.settings, state.models, { model, sessionId: `talk-${uid()}`, temperature: 0.2, kind: 'helper', messages: talkMessages(t.text, from, to, before), ...(isLocalModel(model) ? { samplers: { max_tokens: 1024 } } : {}) }, {
        onContent: (x) => (out += x),
        onReasoning: () => {},
        onDone: (why) => (cutOff(why) ? reject(new Error('The translation was cut short')) : resolve()),
        onError: reject,
      });
    });
    if (!on()) return;
    s.handle = null;
    t.out = cleanTalk(out, t.text);
    if (!t.out) throw new Error('The model sent no translation');
    t.busy = false;
  } catch (e) {
    if (!on()) return;
    s.handle = null;
    Object.assign(t, { busy: false, error: `${String(e?.message || e).slice(0, 120)} – tap to try again`, out: '' });
    s.phase = 'idle';
    s.side = null;
    return paint();
  }
  await say(t);
  if (!on()) return;
  s.phase = 'idle';
  s.side = null;
  paint();
  if (!pref('talkAuto') || document.hidden) return;
  await new Promise((r) => setTimeout(r, 250)); // the microphone must not hear the end of the voice
  if (on()) hear(other(t.side));
}
async function say(t) {
  const v = pref('talkSpeak') !== false && canSpeak() && voiceOf(talkLang(t.to));
  S.phase = 'say';
  S.side = other(t.side);
  paint();
  // without a voice of that language the default one would read it as gibberish: it is only shown
  if (v) await new Promise((resolve) => speak(t.out, { rate: Number(pref('ttsRate')) || 1, voice: v.name, engine: S.engine, onEnd: resolve }).catch(() => resolve('error')));
}
async function sayAgain(t) {
  const s = S;
  if (!s || s.phase === 'work') return;
  if (!voiceOf(talkLang(t.to))) return toast(`No voice for ${t.to} on this phone`);
  quit();
  const mine = s.gen;
  await say(t);
  if (S !== s || s.gen !== mine) return;
  s.phase = 'idle';
  s.side = null;
  paint();
}
async function correct(t) {
  const s = S;
  if (!s || s.phase === 'work') return;
  quit();
  paint();
  const text = await askText('What was really said', t.text, { hint: `In ${t.from}. It is translated again.`, ok: 'Translate again', max: 2000 });
  if (S !== s || text == null || !text.trim() || (text.trim() === t.text && t.out)) return;
  t.text = text.trim();
  work(t);
}
async function type(side) {
  const s = S;
  if (!s || s.phase === 'work') return;
  $('#interp-more').open = false;
  quit();
  paint();
  const text = await askText(`Type in ${lang(side).name}`, '', { ok: 'Translate', max: 2000 });
  if (S === s && text?.trim()) take(side, text.trim());
}
for (const side of SIDES) {
  half(side).querySelector('.interp-mic').onclick = () => press(side);
  half(side).querySelector('.interp-type').onclick = () => type(side);
}
// in the background the microphone is closed: Android would not let it hear anyway
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !S || S.phase !== 'hear') return;
  quit();
  paint();
});
