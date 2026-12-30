// Settings › Voice › NeuTTS › Clone a voice (decision 656): read a few words aloud, or pick a recording; the voice is made
// and kept on this phone, and stands in every list of voices.
import { $, el, hooks, pref, toast } from './core.js';
import { openSheet } from './chatlist.js';
import { confirmSheet } from './choose.js';
import { setPref } from './extras.js';
import { pickedAsr } from './transcribe-ui.js';
import { canTranscribe, cancelTranscribe, transcribe } from '../asr.js';
import { neuClones, neuDrop, neuMake, Neu, NEUTTS, NEUTTS_ENCODER, NEUTTS_PAGE, neuStatus } from '../neutts.js';
import { micPermission, speak, stopSpeaking } from '../speech.js';
import { MANNERS } from '../neuact.js';
import { BEST, CLONE_LANGS, firstSound, fromBase64, LEAST, liveliest, LONGEST, partOf, RATE, toBase64, warningsOf, wavOf } from '../voiceclone.js';
import { pickNeuFiles, sampleFor } from './voice-settings.js';

const langNow = () => CLONE_LANGS.find((l) => l.code === $('#cl-lang').value) || CLONE_LANGS[0];
const status = (t) => ($('#cl-status').textContent = t);
let sound = null; // Float32Array at RATE: all of what was recorded or picked
let mic = false; // the microphone is on
let busy = false; // a voice is being made
let run = 0; // an answer for a sheet that was closed, or another recording, is dropped
let asrId = '';
let own = false; // read aloud here, not a file
let sampled = false; // a cloned voice was tried
let wrote = ''; // the words the app put in: replaced by the next ones, yours are not

/** The voice this is another manner of (decision 658), or null: a new one. */
const mainNow = () => neuClones().find((v) => v.name === $('#cl-for').value) || null;
const mannerName = (m) => (MANNERS.find(([id]) => id === m)?.[1] || 'Its first').split(',')[0];
const readNow = () => langNow().read[$('#cl-mood').value] || langNow().read.lively;
/** The part to clone, cut in the pauses. */
const part = () => partOf(sound, Number($('#cl-from').value) || 0, Number($('#cl-long').value) || BEST);

function paint() {
  $('#cl-read').textContent = readNow();
  $('#cl-rec').textContent = mic ? '⏹ Stop' : sound ? '🎤 Record again' : '🎤 Record';
  $('#cl-rec').classList.toggle('danger', mic);
  $('#cl-file').disabled = mic || busy;
  $('#cl-rec').disabled = busy;
  $('#cl-part').hidden = !sound || mic;
  $('#cl-write').hidden = !canTranscribe() || !pickedAsr();
  const main = mainNow();
  $('#cl-named').hidden = !!main;
  $('#cl-mood-label').textContent = main ? `${main.label}, but how?` : 'How it is said';
  $('#cl-make').textContent = main ? 'Add it to the voice' : 'Make the voice';
  $('#cl-make').disabled = !sound || mic || busy || !$('#cl-said').value.trim() || !(main || $('#cl-name').value.trim()) || !$('#cl-ok').checked;
  const from = Number($('#cl-from').value) || 0;
  const long = sound ? sound.length / RATE : 0;
  const to = Math.min(long, from + Number($('#cl-long').value));
  // decision 659: that a long recording is not used as a whole was nowhere to be seen
  $('#cl-span').textContent = sound ? `${from.toFixed(1)} s to ${to.toFixed(1)} s${to - from < long - 1 ? ` of ${long.toFixed(1)} s – the voice is made from this part only` : ''}` : '';
  $('#cl-best').hidden = long < BEST + 1.5;
}
function paintList() {
  const list = neuClones();
  const was = $('#cl-for').value;
  $('#cl-for').replaceChildren(new Option('A new voice', ''), ...list.map((v) => new Option(`Another manner of ${v.label}`, v.name)));
  $('#cl-for').value = list.some((v) => v.name === was) ? was : '';
  $('#cl-for-row').hidden = !list.length;
  $('#cl-list').replaceChildren(
    ...(list.length ? [el('label', 'label', 'Your cloned voices (on this phone only: a backup does not have them)')] : []),
    ...list.flatMap((v) => [v, ...v.manners.map((m) => ({ ...m, main: v }))]).map((v) => {
      const row = el('div', `cl-item${v.main ? ' cl-of' : ''}`);
      const name = v.main ? `${v.main.label}, ${mannerName(v.manner).toLowerCase()}` : v.label;
      const play = el('button', 'ghost-btn small', '▶');
      play.type = 'button';
      play.setAttribute('aria-label', `Listen to ${name}`);
      play.onclick = () => say(v);
      const del = el('button', 'ghost-btn small danger', '🗑');
      del.type = 'button';
      del.setAttribute('aria-label', `Delete ${name}`);
      del.onclick = async () => {
        if (!(await confirmSheet(`Delete the voice “${name}”?`, v.main ? 'It cannot be brought back. The voice itself stays.' : `It cannot be brought back${v.manners.length ? ', and neither can its other manners' : ''}. A character that speaks with it is read by the phone’s voice until you pick another.`, 'Delete'))) return;
        try {
          await neuDrop(v.name);
        } catch (e) {
          return toast(e.message || String(e)); // still there, and so is how it is tuned
        }
        if (pref('ttsVoice') === v.name) setPref('ttsVoice', ''); // Settings shows the default one then: it is what reads
        for (const k of ['neuTune', 'neuLift']) {
          const { [v.name]: gone, ...rest } = pref(k) || {};
          if (gone) setPref(k, rest);
        }
        paintList();
        paint(); // it may have been the one this was to be another manner of
        hooks.neuVoicesChanged?.();
      };
      row.append(el('span', 'cl-name', v.main ? mannerName(v.manner) : `${v.label} · ${v.lang}${v.manner ? ` · ${mannerName(v.manner).toLowerCase()}` : ''}`), play, del);
      return row;
    }),
  );
}
const say = (v) => ((sampled = true), speak(v.manner ? CLONE_LANGS.find((l) => l.code === v.lang)?.read[v.manner] || sampleFor(v.name) : sampleFor(v.name), { voice: v.name, engine: NEUTTS, rate: Number(pref('ttsRate')) || 1 }).catch((e) => toast(e.message)));

/** A new recording: where to start and how much of it. */
function take(x, { read = false } = {}) {
  sound = x;
  own = read;
  const long = x.length / RATE;
  const from = $('#cl-from');
  const len = $('#cl-long');
  from.max = String(Math.max(0, Math.floor((long - LEAST) * 10) / 10));
  // read aloud: all of it, its words are known. A file: the first good part
  from.value = read ? '0' : String(Math.min(Number(from.max), Math.round(firstSound(x) * 10) / 10));
  len.max = String(Math.min(LONGEST, Math.max(LEAST, Math.ceil(long * 10) / 10)));
  len.value = read ? len.max : String(Math.min(Number(len.max), BEST));
  // another sound has other words, also where you wrote the last ones: a voice made with the wrong ones speaks badly
  $('#cl-said').value = wrote = read ? readNow() : '';
  paint();
}

// ---------- the recording ----------
const seconds = () => $('#cl-time');
async function record() {
  if (mic) return stopMic();
  if (!(await micPermission().catch(() => false))) return status('Chronicle may not use the microphone: allow it in the phone’s settings.');
  stopSpeaking();
  player.pause();
  try {
    await Neu.recordStart();
  } catch (e) {
    return status(e.message || String(e));
  }
  mic = true;
  status('Read the words above as if you were saying them to a friend, somewhere quiet.');
  paint();
}
async function stopMic(drop = false) {
  if (!mic) return;
  mic = false;
  const mine = ++run;
  seconds().textContent = '';
  try {
    const r = await Neu.recordStop({ drop });
    if (drop || mine !== run) return;
    const all = await decode(wavOf(fromBase64(r.data), r.rate));
    const x = all.subarray(0, Math.max(0, all.length - 0.15 * RATE)); // without the tap on Stop
    if (mine !== run) return;
    if (x.length < LEAST * RATE) status('That was too short: read all of it.');
    else {
      take(x, { read: true });
      status('Listen to it. If you said something else than the text, change the words below.');
    }
  } catch (e) {
    status(`It could not be recorded: ${e.message || e}`);
  }
  paint();
}
Neu?.addListener?.('neuMic', (e) => {
  if (!mic) return;
  seconds().textContent = `${e.seconds.toFixed(1)} s`;
  $('#cl-meter').style.width = `${Math.round(Math.min(1, Math.sqrt(e.level)) * 100)}%`;
  if (e.level > 0.98) status('Too loud: hold the phone a little further away.');
});
Neu?.addListener?.('neuMicFull', () => stopMic());

/** Any sound file the phone can open → one channel at the engine's rate. */
async function decode(bytes) {
  const Ctx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const buf = await new Ctx(1, 1, RATE).decodeAudioData(bytes.buffer);
  const x = new Float32Array(buf.getChannelData(0));
  for (let c = 1; c < buf.numberOfChannels; c++) {
    const y = buf.getChannelData(c);
    for (let i = 0; i < x.length; i++) x[i] += y[i];
  }
  if (buf.numberOfChannels > 1) for (let i = 0; i < x.length; i++) x[i] /= buf.numberOfChannels;
  return x;
}
const lengthOf = (url) =>
  new Promise((done) => {
    const a = new Audio();
    const t = setTimeout(() => done(0), 8000);
    const end = (s) => (clearTimeout(t), done(Number.isFinite(s) ? s : 0));
    a.onloadedmetadata = () => end(a.duration);
    a.onerror = () => end(0);
    a.preload = 'metadata';
    a.src = url;
  });
async function pickFile(file) {
  const mine = ++run;
  status(`Reading ${file.name}…`);
  const url = URL.createObjectURL(file);
  try {
    // unpacked, an hour of sound takes hundreds of megabytes
    if (file.size > 60e6 || (await lengthOf(url)) > 600) throw new Error('longer than 10 minutes: cut the part with the voice out of it first');
    const x = await decode(new Uint8Array(await file.arrayBuffer()));
    if (mine !== run) return;
    if (x.length < LEAST * RATE) throw new Error('there are less than 2 seconds of sound in it');
    take(x);
    status('Pick a part where only one person talks, without music, in the manner you want: the voice copies that too. 5 to 8 seconds sound most like them.');
    if (!$('#cl-write').hidden) await write();
  } catch (e) {
    if (mine === run) status(`This file cannot be used: ${e?.name === 'EncodingError' ? 'the phone does not know this format' : e.message || e}`);
  } finally {
    URL.revokeObjectURL(url);
    paint();
  }
}

/** The words, written by the speech model on the phone. */
async function write() {
  const m = pickedAsr();
  if (!m || !sound) return;
  const mine = ++run;
  const before = $('#cl-said').value;
  cancelTranscribe(asrId);
  status('Writing down what is said…');
  $('#cl-write').disabled = true;
  try {
    const { path } = await Neu.cloneFile({ data: toBase64(part()), rate: RATE });
    if (mine !== run) return;
    asrId = `clone-${Date.now()}`;
    const r = await transcribe(asrId, path, { model: m.model, language: langNow().asr, backend: m.backend });
    if (mine !== run) return;
    const t = (r.pieces || []).map((p) => p.text.trim()).join(' ').trim();
    if (!t) return void status('No words were heard in this part.');
    if ($('#cl-said').value !== before) return void status('You wrote the words yourself meanwhile: they stay. “Write down what is said” puts the heard ones there.');
    $('#cl-said').value = wrote = t;
    status('Check the words: every one that is said, and no other.');
  } catch (e) {
    if (mine === run) status(`It could not be written down: ${e.message || e}`);
  } finally {
    if (mine === run) Neu.cloneFile({}).catch(() => {});
    $('#cl-write').disabled = false;
    paint();
  }
}

const player = new Audio();
let playing = '';
function listen() {
  if (!player.paused) return player.pause();
  stopSpeaking();
  URL.revokeObjectURL(playing);
  playing = URL.createObjectURL(new Blob([wavOf(fromBase64(toBase64(part())), RATE)], { type: 'audio/wav' }));
  player.src = playing;
  player.play().catch((e) => toast(e.message));
}
player.onplay = player.onpause = player.onended = () => ($('#cl-listen').textContent = player.paused ? '▶ Listen to this part' : '⏹ Stop');

async function make() {
  if (busy || !sound || $('#cl-make').disabled) return;
  busy = true;
  player.pause();
  paint();
  status('Making the voice…');
  const main = mainNow();
  const manner = $('#cl-mood').value;
  const label = main ? `${main.label}, ${mannerName(manner).toLowerCase()}` : $('#cl-name').value.trim();
  try {
    // one recording for each manner: the new one takes the old one's place, once it is made
    const old = main?.manners.find((m) => m.manner === manner);
    const { name, warnings } = await neuMake({ label, manner, ...(main ? { of: main.name } : {}), lang: langNow().code, said: $('#cl-said').value.trim(), data: toBase64(part()), rate: RATE });
    if (old) await neuDrop(old.name);
    const said = warningsOf(warnings);
    status(`“${label}” is ready: ${main ? 'used where the words ask for it' : 'it is in every list of voices, under NeuTTS'}.${said.length ? ` ${said.join('. ')}.` : ''}`);
    $('#cl-name').value = '';
    $('#cl-ok').checked = false; // asked for each voice
    paintList();
    hooks.neuVoicesChanged?.(main?.name || name);
    if ($('#clone-sheet').classList.contains('open')) say(neuClones().flatMap((v) => [v, ...v.manners]).find((v) => v.name === name));
    else toast(`The voice “${label}” is ready`);
  } catch (e) {
    status(`The voice could not be made: ${e.message || e}`);
  } finally {
    busy = false;
    paint();
  }
}

async function paintGet(note = '') {
  const s = await neuStatus(true);
  $('#cl-get').hidden = !!s.encoder;
  $('#cl-main').hidden = !s.encoder;
  $('#cl-get-note').textContent = note;
  paintList();
}
export async function openClone() {
  if (!$('#cl-lang').options.length) {
    for (const [id, name] of MANNERS) $('#cl-mood').append(new Option(name, id));
    for (const l of CLONE_LANGS) $('#cl-lang').append(new Option(l.name, l.code));
    const mine = (navigator.language || 'en').slice(0, 2);
    if (CLONE_LANGS.some((l) => l.code === mine)) $('#cl-lang').value = mine;
  }
  openSheet('#clone-sheet', true);
  status('');
  paint();
  await paintGet();
}
hooks.openClone = openClone;
$('#cl-file-name').textContent = NEUTTS_ENCODER;
$('#cl-page').onclick = () => window.open(NEUTTS_PAGE, '_blank', 'noopener');
$('#cl-pick').onclick = async () => paintGet(await pickNeuFiles($('#cl-get-note')));
$('#cl-lang').onchange = $('#cl-mood').onchange = paint; // the words stay: they are those of the recording
$('#cl-for').onchange = () => {
  const main = mainNow();
  if (main) {
    $('#cl-lang').value = main.lang;
    // the first one it does not have yet
    const free = MANNERS.find(([id]) => id !== main.manner && !main.manners.some((m) => m.manner === id));
    if (free) $('#cl-mood').value = free[0];
  }
  $('#cl-lang').onchange();
};
$('#cl-rec').onclick = record;
$('#cl-file').onclick = () => $('#cl-input').click();
$('#cl-input').onchange = () => {
  const f = $('#cl-input').files[0];
  $('#cl-input').value = '';
  if (f) pickFile(f);
};
for (const id of ['#cl-from', '#cl-long']) {
  $(id).oninput = () => {
    player.pause();
    paint();
  };
  // another part has other words
  $(id).onchange = () => {
    if (!own && $('#cl-said').value === wrote && !$('#cl-write').hidden) write();
    else if ($('#cl-said').value.trim()) {
      run++; // what is being written down is of the part before
      cancelTranscribe(asrId);
      status('Another part: change the words below to what is said in it.');
    }
  };
}
$('#cl-said').oninput = $('#cl-name').oninput = $('#cl-ok').onchange = paint;
$('#cl-write').onclick = write;
$('#cl-listen').onclick = listen;
$('#cl-best').onclick = async () => {
  const mine = run;
  status('Looking for the liveliest part…');
  await new Promise((r) => setTimeout(r, 30)); // shown before the page is busy with it
  if (mine !== run || !sound) return;
  const len = $('#cl-long');
  const at = liveliest(sound, Math.min(BEST, Number(len.max)));
  if (at < 0) return status('No part has enough talking in it without long pauses.');
  player.pause();
  $('#cl-from').value = String(Math.round(at * 10) / 10);
  len.value = String(Math.min(BEST, Number(len.max)));
  paint();
  status('This is where the voice moves the most. Listen to it: is it only them, speaking the way you want?');
  $('#cl-from').onchange();
};
$('#cl-make').onclick = make;
// closed: the microphone is off, and the recording is let go
$('#clone-sheet').addEventListener('sheet-close', () => {
  run++;
  player.pause();
  stopMic(true);
  cancelTranscribe(asrId);
  if (sampled) stopSpeaking();
  sampled = false;
  sound = null;
  $('#cl-said').value = wrote = '';
  if (!busy) Neu?.cloneFile?.({}).catch(() => {});
});
