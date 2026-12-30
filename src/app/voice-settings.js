// Settings › 🔊 Voice › Better voices: the default engine and voice (used by every persona without its own).
import { $, el, hooks, pref, state, toast } from './core.js';
import { canSpeak, installVoices, listVoices, setVoiceFallback, speak } from '../speech.js';
import { CLONE_LANGS } from '../voiceclone.js';
import { Neu, cleanTune, NEU_TUNE, NEU_VOICES, neuFigures, neuLast, NEUTTS, NEUTTS_FILES, NEUTTS_PAGE, neuStatus, neuVoices, setNeuAct, setNeuLifts, setNeuTunes } from '../neutts.js';
import { modelFreed } from '../modellog.js';
import { cleanLift, LIFT_UP, liftCount, liftSample } from '../neulift.js';
import { confirmSheet } from './choose.js';
import { fmtBytes } from '../files.js';
import { ELEVEN, ELEVEN_MODEL, ELEVEN_MODELS, elevenModels, elevenReady, elevenUsage, setElevenConfig } from '../elevenlabs.js';
import { saveSettings } from '../store.js';
import { setPref } from './extras.js';
import { voicePick } from './readvoices.js';

setElevenConfig(() => ({ key: String(state.settings.elevenKey || '').trim(), model: pref('elevenModel') || ELEVEN_MODEL }));
let toldAt = 0;
setVoiceFallback((why) => {
  if (Date.now() - toldAt < 60000) return; // once a minute: a conversation speaks many times
  toldAt = Date.now();
  toast(`${why} – the phone's voice reads for now`, 4500);
});

const label = (v) => `${v.label || v.name}${v.lang ? ` · ${v.lang}` : ''}${v.network ? ' · online' : ''}`;
let filling = 0; // the newest list asked for: a slow answer for another engine is dropped (decision 650)
async function fill(engine, selected, note = '') {
  const mine = ++filling;
  const sel = $('#vs-voice');
  const status = $('#vs-status');
  sel.innerHTML = '';
  $('#vs-eleven').hidden = engine !== ELEVEN;
  $('#vs-install').hidden = engine === ELEVEN || engine === NEUTTS;
  $('#vs-neu').hidden = engine !== NEUTTS;
  $('#vs-tune').hidden = $('#vs-lift').hidden = $('#vs-act-row').hidden = true;
  if (engine === NEUTTS) fillNeu(note);
  if (engine === ELEVEN) fillEleven();
  sel.append(new Option('The engine’s default voice', ''));
  status.textContent = 'Loading voices…';
  try {
    const r = await listVoices(engine || null);
    if (mine !== filling) return;
    const eng = $('#vs-engine');
    if (!eng.options.length) {
      eng.append(new Option(`Phone default${r.defaultEngine ? ` (${(r.engines.find((e) => e.name === r.defaultEngine) || {}).label || r.defaultEngine})` : ''}`, ''));
      for (const e of r.engines) if (e.name !== 'browser') eng.append(new Option(e.label || e.name, e.name));
      eng.value = engine || '';
    }
    const vs = [...r.voices].sort((a, b) => !!b.own - !!a.own || a.network - b.network || String(a.lang).localeCompare(b.lang) || a.name.localeCompare(b.name));
    for (const v of vs) sel.append(new Option(label(v), v.name));
    sel.value = vs.some((v) => v.name === selected) ? selected : '';
    if (engine === ELEVEN) {
      status.textContent = r.error || `${vs.length} voices`;
      if (!r.error) elevenUsage().then((u) => u && pref('ttsEngine') === ELEVEN && (status.textContent = `${vs.length} voices · ${u}`));
      return;
    }
    if (engine === NEUTTS) {
      $('#vs-tune').hidden = $('#vs-lift').hidden = $('#vs-act-row').hidden = !!r.error;
      $('#vs-act').checked = pref('neuAct') !== false;
      fillTune();
      fillLift();
      status.textContent = r.error ? '' : `${vs.length} voices in ${new Set(vs.map((v) => v.lang)).size} languages`; // what is missing is said above
      return;
    }
    const others = r.engines.filter((e) => e.name !== 'browser' && e.name !== ELEVEN && e.name !== NEUTTS).length;
    status.textContent = `${vs.length ? `${vs.length} voices` : 'This engine reports no separate voices – it uses its own'}${others <= 1 ? ' · only one engine is installed – “Get voices / engines” opens the store' : ` · ${others} engines installed`}`;
  } catch (e) {
    if (mine !== filling) return;
    status.textContent = e.message || 'Could not load voices';
  }
}
function modelOptions(list) {
  const sel = $('#vs-eleven-model');
  const now = pref('elevenModel') || ELEVEN_MODEL;
  sel.innerHTML = '';
  const said = new Map(ELEVEN_MODELS);
  for (const [id, name] of list) sel.append(new Option(said.get(id) || name || id, id));
  if (![...sel.options].some((o) => o.value === now)) sel.append(new Option(now, now));
  sel.value = now;
}
function fillEleven() {
  $('#vs-eleven-key').value = state.settings.elevenKey || '';
  modelOptions(ELEVEN_MODELS);
  if (elevenReady()) elevenModels().then((l) => l.length && modelOptions(l)).catch(() => {});
}
$('#vs-eleven-key').addEventListener('change', () => {
  state.settings.elevenKey = $('#vs-eleven-key').value.trim();
  saveSettings(state.settings);
  fill(ELEVEN, pref('ttsVoice'));
});
$('#vs-eleven-model').addEventListener('change', () => setPref('elevenModel', $('#vs-eleven-model').value));
// ---------- NeuTTS, the voice made on this phone (decision 655) ----------
async function fillNeu(note = '') {
  const s = await neuStatus(true);
  $('#vs-neu-get').hidden = s.ready || !s.engine;
  $('#vs-neu-clone').hidden = $('#vs-neu-studio').hidden = !s.ready;
  $('#vs-neu-forget').hidden = !(s.backbone || s.decoder);
  const has = s.backbone ? NEUTTS_FILES[0] : s.decoder ? NEUTTS_FILES[1] : '';
  $('#vs-neu-note').textContent = note || (s.ready ? `Ready (${fmtBytes(s.bytes)}). ▶ Test this voice also measures how fast this phone makes it.` : !s.engine ? 'This build of the app has no NeuTTS engine.' : has ? `${has} is here; the other one is still missing.` : '');
}
$('#vs-neu-page').onclick = () => window.open(NEUTTS_PAGE, '_blank', 'noopener');
let picking = false;
/** The file picker for the model's files; `note` tells how far it is. → what went wrong, or '' */
export async function pickNeuFiles(note) {
  if (picking) return '';
  picking = true;
  const sub = await Neu.addListener('neuImport', (e) => (note.textContent = `Copying ${e.name}: ${fmtBytes(e.done)}${e.total > 0 ? ` of ${fmtBytes(e.total)}` : ''}…`));
  let say = '';
  try {
    const r = await Neu.pickFiles();
    if (r.other?.length && !r.added?.length) say = `Not a file it needs: ${r.other.join(', ')}`;
  } catch (e) {
    say = `Could not use it: ${e?.message || e}`;
  } finally {
    sub?.remove?.();
    picking = false;
  }
  return say;
}
$('#vs-neu-pick').onclick = async () => {
  if (picking) return;
  fill(NEUTTS, pref('ttsVoice'), await pickNeuFiles($('#vs-neu-note')));
};
$('#vs-neu-clone').onclick = () => hooks.openClone();
hooks.neuVoicesChanged = () => $('#vs-engine').value === NEUTTS && fill(NEUTTS, pref('ttsVoice')); // decision 656
$('#vs-neu-forget').onclick = async () => {
  if (!(await confirmSheet('Delete NeuTTS’s model files?', 'The phone’s own voice reads until you pick them again. Voices you cloned stay.', 'Delete'))) return;
  await Neu.forget().catch((e) => toast(e.message));
  modelFreed('voice', 'its files were deleted');
  fill(NEUTTS, pref('ttsVoice'));
};
setNeuTunes(() => pref('neuTune'));
setNeuAct(() => pref('neuAct') !== false);
$('#vs-act').onchange = () => {
  setPref('neuAct', $('#vs-act').checked);
  // something lively, then something sad: what the switch is about
  const { lively, sad } = langOf($('#vs-voice').value).read;
  testNeu(`${lively} ${sad}`);
};
// how the voice picked is spoken, kept with the voice wherever it is used (decision 657)
// – or the one of the Voice Studio, while its page shows the same two folds (decision 664)
let studio = '';
const nowVoice = () => studio || $('#vs-voice').value;
const tuned = () => nowVoice() || NEU_VOICES[0].name;
hooks.tuneIn = (host, name) => {
  studio = name;
  host.append($('#vs-tune'), $('#vs-lift'));
  $('#vs-tune').hidden = $('#vs-lift').hidden = false;
  fillTune();
  fillLift();
};
hooks.tuneBack = () => {
  if (!studio) return;
  studio = '';
  $('#vs-act-row').before($('#vs-tune'), $('#vs-lift'));
  $('#vs-tune').hidden = $('#vs-lift').hidden = $('#vs-act-row').hidden;
  fillTune();
  fillLift();
};
function setTune(t) {
  const all = { ...pref('neuTune') };
  delete all[tuned()];
  const c = cleanTune(t);
  if (Object.keys(c).length) all[tuned()] = c;
  setPref('neuTune', all);
}
function fillTune() {
  const now = cleanTune(pref('neuTune')?.[tuned()]);
  const say = () => ($('#vs-tune-now').textContent = Object.keys(cleanTune(pref('neuTune')?.[tuned()])).length ? '– changed' : '– as it was made');
  $('#vs-tune-rows').replaceChildren(
    ...NEU_TUNE.map((k) => {
      const row = el('label', 'cl-slide');
      const range = Object.assign(document.createElement('input'), { type: 'range', min: '-100', max: '100', step: '5' });
      range.dataset.tune = k.id;
      range.title = k.hint;
      // the middle is the voice as it was made; both sides are even steps of a factor
      const v = now[k.id] || 1;
      range.value = String(Math.round((Math.log(v) / Math.log(v < 1 ? 1 / k.min : k.max)) * 100));
      const num = el('span', 'cl-num');
      const show = () => (num.textContent = Number(range.value) > 0 ? `+${range.value}` : range.value);
      show();
      range.oninput = show;
      range.onchange = () => {
        const p = Number(range.value) / 100;
        setTune({ ...cleanTune(pref('neuTune')?.[tuned()]), [k.id]: Math.round((p < 0 ? k.min ** -p : k.max ** p) * 1000) / 1000 });
        say();
        testNeu(); // heard at once
      };
      row.append(el('span', 'dim', k.name), range, num);
      return row;
    }),
  );
  for (const k of ['fine', 'best']) {
    const box = $(`#vs-tune-${k}`);
    box.checked = !!now[k];
    box.onchange = () => {
      setTune({ ...cleanTune(pref('neuTune')?.[tuned()]), [k]: box.checked });
      say();
      testNeu();
    };
  }
  say();
}
$('#vs-tune-reset').onclick = () => {
  setTune({});
  fillTune();
  testNeu();
};
// ---------- words that go up (decision 661) ----------
setNeuLifts(() => pref('neuLift'));
function fillLift() {
  const now = cleanLift(pref('neuLift')?.[tuned()]);
  $('#vs-lift-words').value = now.marks || '';
  $('#vs-lift-last').checked = !!now.last;
  $('#vs-lift-up').value = String(now.up || LIFT_UP.start);
  sayLift(now);
}
function sayLift({ marks = '', last }) {
  const n = liftCount(marks, langOf(tuned()).code);
  $('#vs-lift-now').textContent = [n ? `${n} written down` : '', last ? 'the last word' : ''].filter(Boolean).join(', ') || 'none';
  $('#vs-lift-num').textContent = `+${$('#vs-lift-up').value}`;
}
function keepLift() {
  const { [tuned()]: _, ...rest } = pref('neuLift') || {};
  const c = cleanLift({ marks: $('#vs-lift-words').value, up: Number($('#vs-lift-up').value), last: $('#vs-lift-last').checked });
  setPref('neuLift', Object.keys(c).length ? { ...rest, [tuned()]: c } : rest);
  sayLift(c);
}
const hearLift = () => testNeu(liftSample($('#vs-lift-words').value, langOf(tuned()).code) || undefined);
$('#vs-lift-words').addEventListener('input', keepLift);
$('#vs-lift-up').oninput = () => ($('#vs-lift-num').textContent = `+${$('#vs-lift-up').value}`);
$('#vs-lift-up').onchange = $('#vs-lift-last').onchange = () => {
  keepLift();
  hearLift();
};
$('#vs-lift-hear').onclick = hearLift;
// the ^ is two taps away on a phone's keyboard; the words keep the cursor
$('#vs-lift-mark').onpointerdown = (e) => e.preventDefault();
$('#vs-lift-mark').onclick = () => {
  const box = $('#vs-lift-words');
  box.focus();
  box.setRangeText('^', box.selectionStart, box.selectionEnd, 'end');
  keepLift();
};
// said in the voice's own language: a question, a surprise and a calm line, so that its manner can be heard
const SAMPLES = {
  en: 'Oh, there you are! I was starting to wonder. So, how did it go? No, wait. Sit down first, and then tell me everything.',
  de: 'Ach, da bist du ja! Ich habe mich schon gewundert. Und, wie ist es gelaufen? Nein, warte. Setz dich erst mal, und dann erzähl mir alles.',
  es: '¡Ah, ya estás aquí! Empezaba a preocuparme. Bueno, ¿cómo ha ido? No, espera. Siéntate primero, y luego me lo cuentas todo.',
  fr: 'Ah, te voilà enfin ! Je commençais à me poser des questions. Alors, comment ça s’est passé ? Non, attends. Assieds-toi d’abord, et raconte-moi tout.',
  it: 'Ah, eccoti! Cominciavo a chiedermi dove fossi. Allora, com’è andata? No, aspetta. Prima siediti, e poi raccontami tutto.',
  ko: '아, 드디어 왔구나! 슬슬 걱정하고 있었어. 그래서, 어떻게 됐어? 아니, 잠깐만. 일단 앉아서 천천히 다 얘기해 줘.',
  pt: 'Ah, aí estás! Já estava à tua espera. Então, como correu? Não, espera. Senta-te primeiro, e depois conta-me tudo.',
  zh: '啊，你终于来了！我都开始担心了。怎么样，顺利吗？不，等一下。先坐下来，然后慢慢告诉我。',
};
const langOf = (voice) => CLONE_LANGS.find((l) => l.code === (neuVoices().find((v) => v.name === voice)?.lang || 'en')) || CLONE_LANGS[0];
export const sampleFor = (voice) => SAMPLES[neuVoices().find((v) => v.name === voice)?.lang] || SAMPLES.en;
function testNeu(words = sampleFor(nowVoice())) {
  const before = neuLast();
  speak(words, {
    voice: nowVoice() || null,
    engine: NEUTTS,
    rate: Number(pref('ttsRate')) || 1,
    onEnd: () => {
      const f = neuLast();
      if (f && f !== before) $('#vs-neu-note').textContent = `${neuFigures(f)}.`;
    },
  }).catch((e) => toast(e.message));
}
$('#pref-voice-pause').addEventListener('change', () => setPref('voicePause', $('#pref-voice-pause').value));
$('#pref-voice-work').addEventListener('change', () => setPref('voiceWork', $('#pref-voice-work').checked));
$('#pref-voice-progress').addEventListener('change', () => setPref('voiceProgress', $('#pref-voice-progress').checked)); // decision 618
/** Called when the Voice page opens. */
hooks.openVoiceSettings = () => {
  $('#pref-voice-pause').value = String(pref('voicePause'));
  $('#pref-voice-work').checked = !!pref('voiceWork');
  $('#pref-voice-progress').checked = !!pref('voiceProgress');
  if (!canSpeak()) return ($('#vs-status').textContent = 'Reading aloud is not available on this device.');
  // decision 613: who reads the narration of every roleplay whose character has no narrator of its own
  $('#vs-narrator').replaceChildren(voicePick({ title: 'Narrator in roleplays', value: pref('ttsNarrator'), none: 'the character’s own voice', sample: 'The door creaked open, and a cold wind blew through the hall.', onChange: (v) => setPref('ttsNarrator', v || null) }).box);
  $('#vs-engine').innerHTML = '';
  fill(pref('ttsEngine'), pref('ttsVoice'));
};
$('#vs-engine').addEventListener('change', () => {
  setPref('ttsEngine', $('#vs-engine').value);
  setPref('ttsVoice', '');
  fill($('#vs-engine').value, '');
});
$('#vs-voice').addEventListener('change', () => {
  setPref('ttsVoice', $('#vs-voice').value);
  if ($('#vs-engine').value === NEUTTS) {
    fillTune();
    fillLift();
  }
});
$('#vs-test').onclick = () => $('#vs-engine').value === NEUTTS ? testNeu() : speak('Hello! This is how replies will sound when I read them aloud.', { voice: $('#vs-voice').value || null, engine: $('#vs-engine').value || null, rate: Number(pref('ttsRate')) || 1 }).catch((e) => toast(e.message));
$('#vs-install').onclick = () => {
  // Android's own "install voice data" screen when there is one, else the store's text-to-speech apps
  if (installVoices) return installVoices().catch((e) => toast(e.message));
  window.open('https://play.google.com/store/search?q=text%20to%20speech%20engine&c=apps', '_blank', 'noopener');
};
