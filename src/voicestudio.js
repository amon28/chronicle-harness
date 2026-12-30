// The Voice Studio's text (decision 664): words with marks in brackets for how they are said – [sad], [soft], [pause 2],
// as people know them from ElevenLabs. NeuTTS has no switch for a feeling: a mark picks the recording of that manner when a
// cloned voice has one, and changes melody, pace and pauses. What it cannot do ([laughs]) is left out and said. Pure.

import { inlineLifts } from './neulift.js';

/** The marks offered as buttons. */
export const MARKS = ['happy', 'excited', 'surprised', 'calm', 'sad', 'angry', 'scared', 'soft', 'slow', 'fast', 'pause', 'normal'];
const WAY = {
  happy: 'happy cheerful joyful cheerfully happily smiling playful playfully',
  excited: 'excited excitedly lively enthusiastic energetic',
  surprised: 'surprised amazed shocked',
  calm: 'calm calmly neutral relaxed serious',
  sad: 'sad sadly sorrowful crying melancholic disappointed tearful',
  angry: 'angry angrily furious annoyed shouts shouting yells yelling',
  scared: 'scared afraid nervous nervously anxious fearful worried',
  soft: 'soft softly gently tender whisper whispers whispering quietly quiet',
};
const wayOfWord = new Map(Object.entries(WAY).flatMap(([way, words]) => words.split(' ').map((w) => [w, way])));
const PACE = { slow: 0.82, slowly: 0.82, fast: 1.2, quickly: 1.2, rushed: 1.2 };
const END = /^(normal|normally|auto|end|reset)$/;
/** Sounds without words: other engines make them, this one cannot. */
const CANNOT = /^(laughs?|laughing|laughter|giggles?|giggling|chuckles?|chuckling|sighs?|sighing|gasps?|gasping|coughs?|coughing|clears throat|sobs?|sobbing|cries|sniffs?|exhales?|inhales?|breathes?|yawns?|yawning|gulps?|swallows|snorts|sings?|singing|hums?|humming|groans?|moans?|applause|clapping|breath|deep breath)$/;
const PAUSE = { pause: 700, 'short pause': 350, 'long pause': 1500, break: 700 };
const LONGEST_PAUSE = 10000;
const PARAGRAPH = 450;

export const asMarks = (text) => String(text || '').replace(/<break\s+time\s*=\s*["']([\d.]+)(m?s)["']\s*\/?>/gi, (_, n, unit) => `[pause ${unit === 'ms' ? n / 1000 : n}]`);
/** What stands in brackets, in order: [{ index, all, name, kind: 'pause' (ms) | 'end' | 'way' (way) | 'pace' (pace) | 'sound' | 'words' }] */
export function marksIn(s) {
  return [...String(s).matchAll(/\[\s*(\/?)\s*(\p{L}[\p{L} ]*?)\s*(?:(\d+(?:[.,]\d+)?)\s*(?:s|sec|seconds?)?)?\s*\]/giu)].map((m) => {
    const [all, close, raw, n] = m;
    const name = raw.toLowerCase().replace(/\s+/g, ' ');
    const at = { index: m.index, all, name };
    const way = wayOfWord.get(name);
    if (PAUSE[name] && !close) return { ...at, kind: 'pause', ms: n ? Number(n.replace(',', '.')) * 1000 : PAUSE[name] };
    if (n) return { ...at, kind: 'words' }; // "[Table 3]"
    if (END.test(name) || (close && (way || PACE[name]))) return { ...at, kind: 'end' };
    if (way) return { ...at, kind: 'way', way };
    if (PACE[name]) return { ...at, kind: 'pace', pace: PACE[name] };
    return { ...at, kind: CANNOT.test(name) ? 'sound' : 'words' };
  });
}

/**
 * → { parts: [{ text, way: a mood or '' (told by the words), pace, pause: ms of silence after it }], cannot: [marks it left out] }
 * A mark holds until the next one, or [normal]. Brackets around anything else are words like any other.
 */
export function readScript(text) {
  const parts = [];
  const cannot = new Set();
  let way = '';
  let pace = 1;
  const rest = (ms) => {
    if (parts.length) parts.at(-1).pause = Math.min(LONGEST_PAUSE, parts.at(-1).pause + ms);
  };
  const say = (s) => {
    s.split(/\n\s*\n/).forEach((p, i) => {
      if (i) rest(PARAGRAPH);
      const words = p.trim();
      if (!/[\p{L}\p{N}]/u.test(words)) return;
      parts.push({ text: words, way, pace, pause: 0 });
    });
  };
  const s = asMarks(text);
  let at = 0;
  for (const m of marksIn(s)) {
    if (m.kind === 'words') continue;
    say(s.slice(at, m.index));
    if (m.kind === 'pause') rest(m.ms);
    else if (m.kind === 'end') [way, pace] = ['', 1];
    else if (m.kind === 'way') way = m.way;
    else if (m.kind === 'pace') pace = m.pace;
    else cannot.add(m.all.replace(/\s+/g, ' '));
    at = m.index + m.all.length;
  }
  say(s.slice(at));
  return { parts, cannot: [...cannot] };
}
/** The words alone, for a name, a list or a guess of their length. */
export const plainScript = (text) => readScript(text).parts.map((p) => inlineLifts(p.text).text).join(' ').replace(/\s+/g, ' ').trim();

/** Sounds after each other: [{ pcm: Int16Array, gain, pause: ms after it }] at one rate → their samples as bytes. */
export function joinParts(list, rate) {
  const quiet = (p, i) => (i < list.length - 1 ? Math.round((rate * p.pause) / 1000) : 0); // none after the last word
  const out = new Int16Array(list.reduce((n, p, i) => n + p.pcm.length + quiet(p, i), 0));
  let at = 0;
  list.forEach((p, i) => {
    if (p.gain === 1) out.set(p.pcm, at);
    else for (let k = 0; k < p.pcm.length; k++) out[at + k] = p.pcm[k] * p.gain;
    at += p.pcm.length + quiet(p, i);
  });
  return new Uint8Array(out.buffer);
}

/** "Alex - Good evening, everyone.wav" */
export const lineName = (label, text, ext = 'wav') => `${`${label} - ${plainScript(text)}`.replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '')}.${ext}`;

// ---------- several speakers, and words said another way (decision 665) ----------
const NAME = /^[ \t]*(\p{L}[\p{L}\p{N}'’-]*\.?(?: [\p{L}\p{N}][\p{L}\p{N}'’-]*\.?){0,2})[ \t]*[:：](?!\/\/)[ \t]*(?=\S)/gmu;
/** Who speaks in it: the names lines begin with, "Alex: Good evening." */
export const speakersIn = (text) => [...new Set([...String(text || '').matchAll(NAME)].map((m) => m[1].trim()))].slice(0, 30);
/** → [{ who: '' before the first name, text }]; what stands under a name is theirs until the next one */
export function readTurns(text) {
  const s = String(text || '');
  const heads = [...s.matchAll(NAME)];
  const out = [{ who: '', text: s.slice(0, heads[0]?.index ?? s.length) }];
  heads.forEach((m, i) => out.push({ who: m[1].trim(), text: s.slice(m.index + m[0].length, heads[i + 1]?.index ?? s.length) }));
  return out.map((t) => ({ who: t.who, text: t.text.trim() })).filter((t) => /[\p{L}\p{N}]/u.test(plainScript(t.text)));
}
const same = (w) => w.toLowerCase();
/** list: lines "SQL = sequel". Whole words, however they are written; never inside a mark. */
export function saidAs(text, list) {
  const to = new Map(String(list || '').split('\n').map((l) => l.split('=').map((x) => x.trim())).filter((x) => x[0] && x[1]).map(([a, b]) => [same(a), b]));
  if (!to.size) return String(text || '');
  const rx = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...to.keys()].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  return String(text || '').split(/(\[[^\]\n]*\])/).map((p, i) => (i % 2 ? p : p.replace(rx, (w) => to.get(same(w)) ?? w))).join('');
}
