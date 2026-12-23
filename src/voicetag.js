// Voice messages in replies (decision 568): a reply writes [voice: the words] on a line of its own, and the chat shows
// a voice message there – play, waveform, length – read by the character's voice. Pure: finding the tags, the shape of
// a waveform.
const TAG = /^[ \t]*\[(?:voice(?: message| note| clip)?|🎤)\s*:\s*([^\]]{1,2000})\]?[ \t]*$/gimu;

/** fn on the parts of a text outside its code blocks. */
const outsideCode = (text, fn) =>
  String(text || '')
    .split(/(^[ \t]*(?:```|~~~)[\s\S]*?^[ \t]*(?:```|~~~)[ \t]*$)/m)
    .map((p, i) => (i % 2 ? p : fn(p)))
    .join('');
const unquote = (s) => s.trim().replace(/^["“'‘](.*)["”'’]$/s, '$1').trim();

/** The reply with a slot where each voice message was. → { text, clips: [words] } */
export function withVoiceSlots(text, nonce = 'x') {
  const clips = [];
  const out = outsideCode(text, (p) =>
    p.replace(TAG, (all, words) => {
      const w = unquote(words);
      if (!w) return all;
      clips.push(w);
      return `\n\n<div class="voice-slot" data-clip="${nonce}-${clips.length - 1}"></div>\n\n`;
    }),
  );
  return { text: out, clips };
}
/** While a reply is written, in an export, in a copy: the words, marked as a voice message. */
export const voiceAsText = (text) => outsideCode(text, (p) => p.replace(TAG, (all, words) => (unquote(words) ? `🎤 *${unquote(words).replace(/\s*\n\s*/g, ' ').replace(/\*/g, '')}*` : all)));
/** For reading a reply aloud: the words as something said. */
export const voiceAsSpeech = (text) => outsideCode(text, (p) => p.replace(TAG, (all, words) => `“${unquote(words).replace(/[“”"]/g, '')}”`));

/** Loudness along a sound as `n` bars, 0.08–1 (the loudest is 1). samples: Float32Array. */
export function peaksOf(samples, n = 40) {
  const out = [];
  const step = samples.length / n;
  for (let i = 0; i < n; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    const jump = Math.max(1, Math.floor((to - from) / 400)); // enough to see the shape, whatever the length
    let sum = 0;
    let k = 0;
    for (let j = from; j < to && j < samples.length; j += jump) {
      sum += samples[j] * samples[j];
      k++;
    }
    out.push(k ? Math.sqrt(sum / k) : 0);
  }
  const max = Math.max(...out, 1e-6);
  return out.map((v) => Math.max(0.08, Math.min(1, v / max)));
}
/** Bars to show before the sound is made: from the words, the same each time. */
export function guessPeaks(text, n = 40) {
  let h = 2166136261;
  return Array.from({ length: n }, (_, i) => {
    h = Math.imul(h ^ (text.charCodeAt(i % Math.max(1, text.length)) || 7) ^ i, 16777619) >>> 0;
    return 0.2 + 0.6 * ((h >>> 8) % 100) / 100;
  });
}
/** About how long the words take to say, in seconds. */
export const guessSeconds = (text, rate = 1) => Math.max(1, Math.round(String(text || '').length / 14 / (rate || 1)));
export const clock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

export const AUDIO_EXT = /\.(wav|mp3|m4a|aac|ogg|opus|oga|flac|weba|webm)$/i;
const MIME = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', weba: 'audio/webm', webm: 'audio/webm' };
export const audioMime = (name) => MIME[String(name).split('.').pop().toLowerCase()] || 'audio/wav';

/** What a voice of someone may be: a voice of a text-to-speech app on the phone, or an ElevenLabs one. → voice or undefined (decision 613) */
export function cleanVoice(v) {
  if (!v || typeof v !== 'object') return undefined;
  const s = (x, n) => String(x ?? '').trim().slice(0, n);
  const out = { name: s(v.name, 200), engine: s(v.engine, 200), label: s(v.label, 80) };
  if (!out.name && !out.engine) return undefined;
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x));
}
