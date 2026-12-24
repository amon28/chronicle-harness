// Settings › 🔊 Voice › Better voices: the default engine and voice (used by every persona without its own).
import { $, hooks, pref, state, toast } from './core.js';
import { canSpeak, installVoices, listVoices, setVoiceFallback, speak } from '../speech.js';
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
async function fill(engine, selected) {
  const mine = ++filling;
  const sel = $('#vs-voice');
  const status = $('#vs-status');
  sel.innerHTML = '';
  $('#vs-eleven').hidden = engine !== ELEVEN;
  $('#vs-install').hidden = engine === ELEVEN;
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
    const vs = [...r.voices].sort((a, b) => a.network - b.network || String(a.lang).localeCompare(b.lang) || a.name.localeCompare(b.name));
    for (const v of vs) sel.append(new Option(label(v), v.name));
    sel.value = vs.some((v) => v.name === selected) ? selected : '';
    if (engine === ELEVEN) {
      status.textContent = r.error || `${vs.length} voices`;
      if (!r.error) elevenUsage().then((u) => u && pref('ttsEngine') === ELEVEN && (status.textContent = `${vs.length} voices · ${u}`));
      return;
    }
    const others = r.engines.filter((e) => e.name !== 'browser' && e.name !== ELEVEN).length;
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
$('#vs-voice').addEventListener('change', () => setPref('ttsVoice', $('#vs-voice').value));
$('#vs-test').onclick = () => speak('Hello! This is how replies will sound when I read them aloud.', { voice: $('#vs-voice').value || null, engine: $('#vs-engine').value || null, rate: Number(pref('ttsRate')) || 1 }).catch((e) => toast(e.message));
$('#vs-install').onclick = () => {
  // Android's own "install voice data" screen when there is one, else the store's text-to-speech apps
  if (installVoices) return installVoices().catch((e) => toast(e.message));
  window.open('https://play.google.com/store/search?q=text%20to%20speech%20engine&c=apps', '_blank', 'noopener');
};
