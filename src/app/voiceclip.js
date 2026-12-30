// A voice message in the chat (decision 568): play / pause, a waveform to tap or drag along, its length, and the words
// under "Aa". Its sound is a file the agent made, or the words read by the character's voice (Android's text-to-speech
// writes them to a file); where there is no way to make a file (a browser) the voice reads it live.
import { chatPersona, el, personaById, pref, state, toast } from './core.js';
import { loadWs } from './extras.js';
import { byApp, canMakeClip, howKey, isPaid, makeClip, speak, speechText, stopSpeaking } from '../speech.js';
import { audioMime, clock, guessPeaks, guessSeconds, peaksOf } from '../voicetag.js';

const BARS = 40;
const KEEP = 12;
const sounds = new Map(); // key → Promise<{ url, peaks, seconds }>, the last ones used
let playing = null; // { stop } – one at a time

const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5h3v13H8zM13.5 5.5h3v13h-3z" fill="currentColor" stroke="none"/></svg>';

/** The sound of bytes: an address to play, its bars and length. */
async function soundOf(bytes, mime) {
  const Ctx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  let peaks = null;
  let seconds = 0;
  try {
    if (bytes.length > 12e6) throw new Error('long'); // unpacked it would take ten times that: it plays, with drawn bars
    const buf = await new Ctx(1, 1, 22050).decodeAudioData(bytes.slice().buffer);
    peaks = peaksOf(buf.getChannelData(0), BARS);
    seconds = buf.duration;
  } catch {
    /* a format only the player opens: it plays, with the drawn bars */
  }
  return { url: URL.createObjectURL(new Blob([bytes], { type: mime })), peaks, seconds };
}

function voiceOf(personaId) {
  const who = personaById(personaId) || chatPersona();
  return { rate: Number(pref('ttsRate')) || 1, voice: who?.voice?.name || (who?.voice?.engine ? null : pref('ttsVoice')) || null, engine: who?.voice?.engine || pref('ttsEngine') || null };
}

function load(key, make) {
  let p = sounds.get(key);
  if (p) sounds.delete(key);
  else {
    p = make();
    p.catch(() => sounds.delete(key)); // tried again at the next tap
  }
  sounds.set(key, p);
  if (sounds.size > KEEP) {
    const [old, was] = sounds.entries().next().value;
    sounds.delete(old);
    was.then((s) => setTimeout(() => URL.revokeObjectURL(s.url), 60000)).catch(() => {});
  }
  return p;
}

/** clip: { text } (words to say) or { path, name } (a sound in the chat's files). → the element */
export function voiceClip(clip, { personaId = null, convId = state.current?.id } = {}) {
  const words = clip.text ? speechText(clip.text, {}) : '';
  const v = voiceOf(personaId);
  const box = el('div', 'voice-clip');
  const btn = el('button', 'vc-play');
  btn.type = 'button';
  btn.innerHTML = PLAY;
  btn.setAttribute('aria-label', 'Play the voice message');
  const wave = el('div', 'vc-wave');
  wave.setAttribute('role', 'slider');
  wave.setAttribute('aria-label', 'Position');
  const bars = (list) => wave.replaceChildren(...list.map((h) => ((b) => ((b.style.height = `${Math.round(h * 100)}%`), b))(el('i'))));
  bars(guessPeaks(clip.text || clip.name || '', BARS));
  let seconds = clip.text ? guessSeconds(words, v.rate) : 0;
  const time = el('span', 'vc-time', seconds ? `~${clock(seconds)}` : '');
  box.append(btn, wave, time);
  if (clip.text) {
    const aa = el('button', 'vc-aa', 'Aa');
    aa.type = 'button';
    aa.setAttribute('aria-label', 'Show the words');
    aa.setAttribute('aria-expanded', 'false');
    const said = el('div', 'vc-text', words);
    said.hidden = true;
    aa.onclick = () => aa.setAttribute('aria-expanded', String(!(said.hidden = !said.hidden)));
    box.append(aa, said);
  } else if (clip.name) box.append(el('div', 'vc-text dim', clip.name));

  const at = (x) => {
    const n = Math.round(x * BARS);
    [...wave.children].forEach((b, i) => b.classList.toggle('past', i < n));
    wave.setAttribute('aria-valuenow', String(Math.round(x * 100)));
  };
  const idle = () => {
    btn.innerHTML = PLAY;
    btn.setAttribute('aria-label', 'Play the voice message');
    box.classList.remove('playing', 'loading');
  };
  const fromFile = !clip.text;
  const keyNow = () => (fromFile ? `f|${convId}|${clip.path}` : `t|${v.engine}|${v.voice}|${v.rate}|${howKey(v.engine, v.voice)}|${words}`);
  const sound = () =>
    load(keyNow(), async () => {
      if (!fromFile) {
        const bytes = await makeClip(words, v);
        return soundOf(bytes, bytes[0] === 0x52 && bytes[1] === 0x49 ? 'audio/wav' : 'audio/mpeg'); // "RI"FF
      }
      const f = (await loadWs(convId))?.files?.[clip.path];
      if (!f) throw new Error('That sound file no longer exists');
      return soundOf(f.data, audioMime(clip.path));
    }).then((s) => {
      if (s.peaks) bars(s.peaks);
      if (s.seconds) time.textContent = clock((seconds = s.seconds));
      return s;
    });
  let audio = null;
  let made = ''; // what the sound was made from: tuned since then, the voice says it anew (decision 662)
  let raf = 0;
  const tick = () => {
    cancelAnimationFrame(raf);
    if (!audio || !box.isConnected) return audio?.pause(); // the message was redrawn or the chat left
    const d = audio.duration || seconds || 1;
    at(audio.currentTime / d);
    time.textContent = clock(audio.paused && !audio.currentTime ? d : audio.currentTime);
    if (!audio.paused) raf = requestAnimationFrame(tick);
  };
  const me = { stop: () => (audio ? audio.pause() : stopSpeaking()) };
  const begin = () => {
    if (playing && playing !== me) playing.stop();
    playing = me;
    box.classList.add('playing');
    btn.innerHTML = PAUSE;
    btn.setAttribute('aria-label', 'Pause');
  };
  async function play(from = null) {
    if (box.classList.contains('loading')) return;
    // no way to make a file here: the voice reads it live, the bars run along by the guessed length
    if (!fromFile && !canMakeClip(v.engine, v.voice)) {
      stopSpeaking();
      begin();
      const t0 = performance.now();
      let on = true;
      const run = () => {
        if (!on || !box.isConnected) return;
        at(Math.min(1, (performance.now() - t0) / 1000 / seconds));
        requestAnimationFrame(run);
      };
      run();
      return speak(words, { ...v, onEnd: () => ((on = false), at(0), idle()) }).catch((e) => toast(e.message || 'Could not play it'));
    }
    try {
      if (!audio || made !== keyNow()) {
        box.classList.add('loading');
        stopSpeaking(); // the phone's own voice makes it only once nothing is read aloud
        const key = keyNow();
        const s = await sound();
        box.classList.remove('loading');
        if (!box.isConnected) return;
        audio = new Audio(s.url);
        made = key;
        if (!fromFile && byApp(v.engine, v.voice)) audio.defaultPlaybackRate = audio.playbackRate = v.rate || 1;
        audio.onloadedmetadata = () => Number.isFinite(audio.duration) && (seconds = audio.duration);
        audio.onpause = () => (idle(), tick());
        audio.onended = () => ((audio.currentTime = 0), at(0), idle());
      }
      stopSpeaking();
      if (from != null && Number.isFinite(audio.duration || seconds)) audio.currentTime = from * (audio.duration || seconds);
      begin();
      await audio.play();
      tick();
    } catch (e) {
      idle();
      if (e?.name !== 'AbortError') toast(e?.message || 'Could not play it', 4000);
    }
  }
  btn.onclick = () => (box.classList.contains('playing') ? me.stop() : play());
  wave.onclick = (e) => {
    const r = wave.getBoundingClientRect();
    play(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
  };
  // the real waveform before it is played: made when the message comes on screen, one after another. Not in a voice paid by
  // the character: nobody may ever play it, so its bars stay guessed until a tap – or are drawn from the sound made before
  if (fromFile || canMakeClip()) whenSeen(box, () => (fromFile || !isPaid(v.engine, v.voice) || sounds.has(keyNow())) && sound());
  return box;
}

let line = Promise.resolve();
const seen = globalThis.IntersectionObserver
  ? new IntersectionObserver((list) => {
      for (const x of list) {
        if (!x.isIntersecting) continue;
        seen.unobserve(x.target);
        const make = x.target.__make;
        line = line.then(() => x.target.isConnected && make()).catch(() => {});
      }
    })
  : null;
function whenSeen(node, make) {
  node.__make = make;
  seen?.observe(node);
}

/** The voice messages in a rendered reply: each slot filled. */
export function fillVoice(body, clips, nonce, opts) {
  for (const slot of body.querySelectorAll('.voice-slot[data-clip]')) {
    const [n, i] = String(slot.dataset.clip).split('-');
    if (n === nonce && clips[Number(i)]) slot.replaceWith(voiceClip({ text: clips[Number(i)] }, opts));
    else slot.remove();
  }
}
