// 🎵 The background sound of a roleplay (decision 613): off unless picked for the chat. It plays only while that chat is
// on screen: not in the background, not while the phone listens to you.
import { $, convIsRp, hooks, state } from './core.js';
import { persist } from './chatlist.js';
import { AMBIENT, ambientLoop, sceneSound } from '../ambient.js';
import { stripChoices } from '../choices.js';
import { logError } from '../errorlog.js';
import { wordsOf } from '../notices.js';

const LOUD = 0.35; // quiet: under a voice reading, at any volume
let ctx = null;
let playing = null; // { kind, source, gain }
const loops = new Map(); // kind → its samples in a buffer, made once

/** What the open chat should sound like now, or null. */
function wanted() {
  const conv = state.current;
  if (!conv?.ambient || document.hidden || hooks.voiceActive?.() || hooks.interpActive?.() || !convIsRp(conv)) return null;
  if (conv.ambient !== 'scene') return AMBIENT.some(([k]) => k === conv.ambient) ? conv.ambient : null;
  const byScene = hooks.trackerOn?.(conv) ? sceneSound(conv.tracker?.text) : null;
  if (byScene) return byScene;
  // the newest replies: a scene goes on for a while without naming its rain again
  for (const m of (conv.messages || []).filter((x) => x.role === 'assistant' && !x.streaming && x.content).slice(-3).reverse()) {
    const k = sceneSound(stripChoices(wordsOf(m)));
    if (k) return k;
  }
  return null;
}
function stop() {
  const p = playing;
  playing = null;
  if (!p) return;
  const t = ctx.currentTime;
  p.gain.gain.cancelScheduledValues(t);
  p.gain.gain.setTargetAtTime(0, t, 0.4);
  p.source.stop(t + 2);
  setTimeout(() => !playing && ctx.suspend().catch(() => {}), 2500); // no battery for silence
}
function play(kind) {
  ctx ||= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  if (playing?.kind === kind) return;
  stop();
  if (!loops.has(kind)) {
    const data = ambientLoop(kind);
    const b = ctx.createBuffer(1, data.length, 22050);
    b.copyToChannel(data, 0);
    loops.set(kind, b);
  }
  const source = ctx.createBufferSource();
  source.buffer = loops.get(kind);
  source.loop = true;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.gain.setTargetAtTime(LOUD, ctx.currentTime, 1.2);
  source.connect(gain).connect(ctx.destination);
  source.start();
  playing = { kind, source, gain };
}
/** Called when a chat is drawn, a reply is done, the scene sheet changes, the app comes and goes. Cheap when nothing changed. */
function sync() {
  document.body.dataset.ambient = '';
  let kind = null;
  try {
    kind = wanted();
    if (kind) play(kind);
    else stop();
  } catch (e) {
    playing = null;
    return logError('app', `The background sound could not be played: ${e?.message || e}`);
  }
  document.body.dataset.ambient = kind || '';
  if (document.hidden) ctx?.suspend().catch(() => {}); // gone from the screen: silent at once
}
hooks.ambientSync = sync;
document.addEventListener('visibilitychange', sync);
// Android lets a page make sound only after a touch: one that was not allowed to start starts with the next
document.addEventListener('pointerdown', () => playing && ctx?.state === 'suspended' && ctx.resume().catch(() => {}), { passive: true });

const sel = $('#chat-ambient');
sel.append(new Option('Off', ''), new Option('By the scene', 'scene'), ...AMBIENT.map(([k, l]) => new Option(l, k)));
hooks.renderAmbientRow = () => {
  $('#chat-ambient-row').hidden = !convIsRp(state.current);
  sel.value = state.current.ambient || '';
};
sel.addEventListener('change', () => {
  if (sel.value) state.current.ambient = sel.value;
  else delete state.current.ambient;
  persist();
  sync();
});
