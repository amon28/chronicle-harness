// Voice mode: a hands-free conversation. Listen (live text on screen) → send → read the reply aloud sentence
// by sentence while it is still being written → listen again. Tap the circle to interrupt the reply and talk,
// or to send what you said; a few silences in a row pause it.
import { $, chatPersona, hooks, personaById, pref, state, toast } from './core.js';
import { canListen, canListenLive, closedUpto, listen, listenLive, micPermission, nextSpeakable, speak, speechText, stopSpeaking } from '../speech.js';
import { stripChoices } from '../choices.js';
import { autoGrow, input, isRpConv, send, stopStream } from './engine.js';

const MAX_SILENCES = 5; // decision 568: two (about ten seconds of thinking) paused it, and it had to be tapped
const V = { active: false, phase: 'idle', live: null, silences: 0, busy: 0, inline: true };
hooks.voiceActive = () => V.active;

const ui = () => $('#voice-mode');
function show(phase, text = '') {
  V.phase = phase;
  const box = ui();
  box.dataset.phase = phase;
  $('#vm-status').textContent = { listening: 'Listening… – it sends when you pause', thinking: 'Thinking…', speaking: 'Speaking – tap to interrupt', paused: 'Paused – tap to talk', idle: '' }[phase] || '';
  if (text !== null) $('#vm-text').textContent = text;
}
const level = (x) => ui().style.setProperty('--vm-level', String(x));

async function turn() {
  if (!V.active) return;
  show('listening', '');
  let text = '';
  try {
    if (V.inline) {
      V.live = listenLive({ pause: Number(pref('voicePause')) || 1800, onPartial: (t) => ($('#vm-text').textContent = t), onLevel: level });
      text = (await V.live.promise).trim();
    } else text = (await listen()).trim(); // no microphone permission: the system's own listening screen
  } catch (e) {
    if (!V.active) return;
    // the phone's recogniser was busy or lost its connection for a moment (5, 8, 10, 11): it is asked again by itself
    if (/error (5|8|10|11)\b/.test(e?.message || '') && ++V.busy <= 3) {
      V.live = null;
      await new Promise((r) => setTimeout(r, globalThis.__ocmVoiceRetry ?? 500));
      return turn();
    }
    toast(e.message || 'Voice input failed', 3500);
    return show('paused', '');
  } finally {
    V.live = null;
    level(0);
  }
  if (!V.active) return;
  V.busy = 0;
  if (!text) {
    V.silences++;
    if (V.silences >= MAX_SILENCES) return show('paused', '');
    return turn();
  }
  V.silences = 0;
  if (/^(stop|end|exit|goodbye)( voice( mode)?)?[.!]?$/i.test(text)) return end();
  await converse(text);
}

/** Send what was said and read the new replies aloud as they arrive, then listen again. */
async function converse(text) {
  const mine = (V.gen = (V.gen || 0) + 1); // interrupted or ended: this loop is over, though nothing was being said (decision 596)
  const conv = state.current;
  const from = conv.messages.length;
  input.value = text;
  autoGrow();
  show('thinking', text);
  send();
  const spoken = new Map(); // message → how much of its text has been read
  const saidOf = new Map(); // message → how much of its filtered text (dialogue only / no actions) has been said
  let idle = 0;
  for (;;) {
    if (!V.active || V.gen !== mine) return;
    // decision 509: another chat opened – voice mode ends (it stayed on "Thinking" or "Speaking" with nothing to stop)
    if (state.current !== conv) {
      end();
      toast('Voice mode ended – another chat was opened', 3000);
      return;
    }
    const running = state.runs.has(conv.id);
    const msgs = conv.messages.slice(from).filter((m) => m.role === 'assistant');
    let said = false;
    for (const m of msgs) {
      const body = stripChoices(m.content || '');
      const at = spoken.get(m) || 0;
      const dialogueOnly = pref('ttsDialogue') && isRpConv(conv, personaById(m.personaId) || chatPersona(conv));
      const skipActions = !!pref('ttsSkipActions');
      let words;
      if (dialogueOnly || skipActions) {
        // decision 509: the reply so far is filtered as one, up to where no quote or *action* is open, and what is new
        // in it is said (filtered a sentence at a time, narration was read and split *actions* kept their words)
        const upto = m.streaming ? closedUpto(body) : body.length;
        if (upto <= at) continue;
        spoken.set(m, upto);
        const all = speechText(body.slice(0, upto), { dialogueOnly, skipActions, strict: true });
        // a reply with no dialogue at all is read whole, as tapping 🔊 on it does
        const whole = !m.streaming && dialogueOnly && !all && !saidOf.get(m) ? speechText(body, { skipActions }) : '';
        const before = saidOf.get(m) || 0;
        words = (whole || all.slice(before)).replace(/^\s*…\s*/, '').trim();
        saidOf.set(m, whole ? whole.length : all.length);
      } else {
        const chunk = m.streaming ? nextSpeakable(body, at) : { text: body.slice(at), upto: body.length };
        if (!chunk.text.trim()) {
          if (!m.streaming) spoken.set(m, chunk.upto); // only blank lines were left: it is all said (it waited for them for ever)
          continue;
        }
        spoken.set(m, chunk.upto);
        words = speechText(chunk.text, {});
      }
      if (!words) continue;
      said = true;
      show('speaking', null);
      const how = await say(words, personaById(m.personaId) || chatPersona(conv));
      if (how === 'stopped' || !V.active || V.gen !== mine) return; // interrupted: the tap handler takes over
      break; // look again: more may have arrived meanwhile
    }
    if (said) continue;
    const allDone = !running && msgs.every((m) => !m.streaming && (spoken.get(m) || 0) >= stripChoices(m.content || '').length);
    if (allDone && (msgs.length || ++idle > 20)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const last = conv.messages[conv.messages.length - 1];
  if (last?.error) {
    toast('The reply failed – voice mode paused', 3500);
    return show('paused', '');
  }
  turn();
}

function say(text, who) {
  return new Promise((resolve) => {
    speak(text, { rate: Number(pref('ttsRate')) || 1, voice: who?.voice?.name || (who?.voice?.engine ? null : pref('ttsVoice')) || null, engine: who?.voice?.engine || pref('ttsEngine') || null, onEnd: resolve }).catch(() => resolve('error'));
  });
}

async function start() {
  if (V.active) return;
  if (!canListen()) return toast('Voice input is not available on this device');
  V.inline = canListenLive() && (await micPermission().catch(() => false));
  if (!V.inline) toast('Without the microphone permission, each turn uses Android’s listening screen', 3500);
  V.active = true;
  V.silences = 0;
  V.busy = 0;
  ui().hidden = false;
  document.body.classList.add('voice-on');
  $('#vm-who').textContent = chatPersona()?.name || 'Assistant';
  turn();
}
function end() {
  V.gen = (V.gen || 0) + 1;
  V.active = false;
  V.live?.stop();
  stopSpeaking();
  ui().hidden = true;
  document.body.classList.remove('voice-on');
  show('idle', '');
}
hooks.startVoice = start;

$('#vm-orb').onclick = () => {
  if (V.phase === 'speaking') {
    V.gen++;
    stopSpeaking();
    if (state.runs.has(state.current?.id)) stopStream();
    V.silences = 0;
    return turn();
  }
  if (V.phase === 'listening') return V.live?.stop(); // send what was heard so far
  if (V.phase === 'paused') {
    V.silences = 0;
    return turn();
  }
};
$('#vm-end').onclick = end;
document.addEventListener('visibilitychange', () => document.hidden && V.active && V.phase === 'listening' && V.live?.stop());

export { start as startVoiceMode, end as endVoiceMode };
