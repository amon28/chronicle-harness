// NeuTTS Mini 1 as a voice engine (decision 655): a voice made on this phone (NeuVoicePlugin.java), without the network.
// Its engine comes with the app; its two model files (79 MB) the user downloads from Hugging Face, where Neuphonic asks
// for its terms to be accepted, and picks here once.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { speechPieces } from './elevenlabs.js';
import { delivery, sentences, stronger, wayOf } from './neuact.js';
import { cleanLift, inlineLifts, liftsIn } from './neulift.js';
import { modelAnswered, modelAsked, modelFreed, modelIn } from './modellog.js';

export const NEUTTS = 'neutts';
export const NEUTTS_LABEL = 'NeuTTS Mini 1 (on this phone, offline)';
export const NEUTTS_PAGE = 'https://huggingface.co/neuphonic/neutts-mini-1/tree/main';
/** The folder in the models folder, for Settings › Storage. */
export const NEUTTS_FOLDER = 'neutts-mini-1';
export const NEUTTS_FILES = ['neutts-backbone-q8_0.gguf', 'neutts-decoder-q8_0.gguf'];
/** Only making a voice from a recording needs this one (decision 656). */
export const NEUTTS_ENCODER = 'neutts-voice-encoder-q8_0.gguf';

const V = (name, lang, gender) => ({ name, lang, gender, label: `${name[0].toUpperCase()}${name.slice(1)} (${gender})`, network: false });
// the stock voices (voices.json in the app's assets). The Japanese ones are not here: they need a dictionary of 107 MB
export const NEU_VOICES = [
  V('amelia', 'en', 'female'), V('oscar', 'en', 'male'),
  V('lena', 'de', 'female'), V('jonas', 'de', 'male'), V('felix', 'de', 'male'),
  V('lucia', 'es', 'female'), V('carmen', 'es', 'female'), V('diego', 'es', 'male'),
  V('camille', 'fr', 'female'), V('chloe', 'fr', 'female'), V('louis', 'fr', 'male'),
  V('giulia', 'it', 'female'), V('marco', 'it', 'male'),
  V('minji', 'ko', 'female'), V('junho', 'ko', 'male'),
  V('beatriz', 'pt', 'female'), V('rafael', 'pt', 'male'),
  V('mei', 'zh', 'female'), V('hao', 'zh', 'male'), V('wei', 'zh', 'male'),
];
const byName = new Map(NEU_VOICES.map((v) => [v.name, v]));
// a cloned voice is known by its name, also before the phone was asked which there are, and after it was deleted
const isClone = (v) => /^my-[a-z0-9]{6,20}$/.test(v || '');
export const isNeuVoice = (v) => byName.has(v) || isClone(v);
let clones = [];
/** The voices made from a recording (decision 656), the newest first, as the last neuStatus() told. */
export const neuClones = () => clones;
/** All of them, for a list to pick from. */
export const neuVoices = () => [...clones.map((c) => ({ ...c, label: `${c.label} (cloned)` })), ...NEU_VOICES];

/** The plugin, or null where there is none (a browser). Tests put a stand-in in. */
export const Neu = globalThis.__ocmNeu || (Capacitor.isNativePlatform() ? registerPlugin('NeuVoice') : null);

let state = null;
/** → { engine, ready, backbone, decoder, bytes, version }: asked once, and again after the files changed. */
export async function neuStatus(again = false) {
  if (!Neu) return { engine: false, ready: false };
  if (!state || again)
    state = Neu.status().then(
      (s) => {
        const all = (s.mine || []).map((c) => ({ name: c.id, lang: c.language || 'en', label: c.label || 'My voice', network: false, own: true, manner: c.manner || '', of: c.of || '' }));
        // the same person in another manner (decision 658) is no voice of its own: it is used where the words ask for it
        clones = all.filter((c) => !c.of).map(({ of: _, ...c }) => ({ ...c, manners: all.filter((m) => m.of === c.name) }));
        return s;
      },
      () => ({ engine: false, ready: false }),
    );
  return state;
}
const NEED = 'NeuTTS’s model files are not on this phone yet (Settings › Voice)';

/** The language of words by their script – all that can be told for sure –, else the voice's own. '' : one it cannot speak. */
export function neuLang(text, own = 'en') {
  const n = (rx) => (String(text).match(rx) || []).length;
  const all = n(/\p{L}/gu) || 1;
  const kana = n(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const han = n(/\p{Script=Han}/gu);
  if (kana && (kana + han) / all > 0.3) return '';
  if (han / all > 0.3) return 'zh';
  if (n(/\p{Script=Hangul}/gu) / all > 0.3) return 'ko';
  const latin = n(/\p{Script=Latin}/gu) / all;
  if (latin > 0.5 && (own === 'zh' || own === 'ko')) return 'en';
  return latin < 0.5 && all > 1 ? '' : own;
}
/** Who says these words: the voice picked, or for Chinese and Korean words one that speaks it, of the same gender. → { voice, lang } */
export function neuVoiceFor(text, picked) {
  if (isClone(picked)) {
    // it stays who it is, whatever the language: that is why it was made
    const c = clones.flatMap((x) => [x, ...x.manners]).find((x) => x.name === picked);
    if (!c) throw new Error('That cloned voice is no longer on this phone');
    const lang = neuLang(text, c.lang);
    if (!lang) throw new Error('NeuTTS does not speak this language');
    return { voice: picked, lang };
  }
  const v = byName.get(picked) || NEU_VOICES[0];
  const lang = neuLang(text, v.lang);
  if (!lang) throw new Error('NeuTTS does not speak this language');
  const who = lang === v.lang ? v : NEU_VOICES.find((x) => x.lang === lang && x.gender === v.gender) || v;
  return { voice: who.name, lang };
}

/** One call to the engine speaks at most 30 seconds: about 350 letters of English, a third of that in Chinese and Korean. */
export const neuPieces = (text, lang, pace = 1) => speechPieces(text, Math.round((lang === 'zh' || lang === 'ko' ? 90 : 300) * Math.min(1, pace)));

// how a voice is spoken (decision 657): factors of the model's own settings, 1 is as it was made. The app gives them per voice
export const NEU_TUNE = [
  { id: 'live', name: 'Liveliness', min: 0.5, max: 2.5, hint: 'How much the melody goes up and down. Too much, and it stumbles.' },
  { id: 'rhythm', name: 'Rhythm', min: 0.6, max: 1.6, hint: 'How much the length of words and pauses varies.' },
  { id: 'like', name: 'Likeness', min: 0.4, max: 4, hint: 'How closely it follows the recording: the sound and the manner.' },
  // decision 658: the engine speaks faster or slower itself, the sound is not stretched
  { id: 'pace', name: 'Pace', min: 0.7, max: 1.45, hint: 'How fast it speaks. The words are said faster, the sound is not squeezed.' },
  { id: 'pauses', name: 'Pauses', min: 0.5, max: 2, hint: 'How long the pauses between words and sentences are.' },
];
const FINE = 2; // twice the steps for each bit of sound
// decision 659: the words said several times unheard, the melody closest to the recording's kept
const TAKES = 4;
// decision 660: in pieces of whole sentences – a melody cannot be right over half a one –, the first one short, so that
// there is time for more takes before it is heard
const TAKE_LONG = 130;
const TAKE_FIRST = 70;
/** ms the first words of something read aloud may be waited for. */
export const PATIENCE = 4000;
export function takePieces(text, lang, pace = 1) {
  const size = Math.min(1, pace) * (lang === 'zh' || lang === 'ko' ? 0.3 : 1);
  const out = [];
  let now = '';
  for (const s of sentences(text)) {
    if (now.trim() && (now + s).trim().length > (out.length ? TAKE_LONG : TAKE_FIRST) * size) {
      out.push(now);
      now = '';
    }
    now += s;
  }
  return [...out, now].flatMap((p) => neuPieces(p.trim(), lang, pace)); // one sentence can be too long by itself
}
export function cleanTune(t) {
  const out = {};
  for (const { id, min, max } of NEU_TUNE) {
    const v = Number(t?.[id]);
    if (t?.[id] != null && Number.isFinite(v) && v !== 1) out[id] = Math.max(min, Math.min(max, v));
  }
  for (const k of ['fine', 'best']) if (t?.[k] === true) out[k] = true;
  return out;
}
let tunes = () => null;
export const setNeuTunes = (fn) => (tunes = fn);
/** What was set for the voice picked – not for the one that stands in for another language. */
const tuneOf = (voice) => cleanTune(tunes()?.[voice || NEU_VOICES[0].name]);
let lifts = () => null;
/** The words that go up (decision 661), kept per voice like the rest. */
export const setNeuLifts = (fn) => (lifts = fn);
let act = () => true;
/** What shapes the sound of this voice's words now: a sound that was kept is no longer right when it changes. */
export const neuHow = (voice) => JSON.stringify([tuneOf(voice), cleanLift(lifts()?.[voice || NEU_VOICES[0].name]), act()]);
/** Are the words acted out (decision 658)? */
export const setNeuAct = (fn) => (act = fn);

/** The voice, or its recording in this manner, and what is set for it times what the words ask for. */
function pieceHow(voice, manner, how, t) {
  const other = manner && clones.find((c) => c.name === voice)?.manners.find((m) => m.manner === manner); // also one made anew in the voice's own manner
  const o = { voice: other ? other.name : voice, detail: t.fine ? FINE : 1, takes: t.best ? TAKES : 1 };
  for (const { id, min, max } of NEU_TUNE) o[id] = Math.round(Math.max(Math.min(min, 1), Math.min(max, (t[id] || 1) * (how[id] || 1))) * 1000) / 1000;
  return o;
}
/**
 * What the engine is asked to say, in order: [{ text, voice, live, rhythm, like, pace, pauses, detail, takes, lifts? }].
 * mood: what the reply they are from shows. A cloned voice says each stretch in the recording whose manner fits it.
 */
export function neuPlan(text, picked, who, { mood = '', expressions = [] } = {}) {
  const t = tuneOf(picked);
  const up = lifts()?.[picked || NEU_VOICES[0].name];
  // a word can only be raised once the piece it is in is made: short pieces, so that nobody waits long for the first
  const whole = t.best || Object.keys(cleanLift(up)).some((k) => k !== 'up');
  const parts = act() ? delivery(text, { mood, expressions }) : [{ text, how: {} }];
  return parts.flatMap(({ text: words, manner, how }) => {
    const o = pieceHow(who.voice, manner, how, t);
    return (whole ? takePieces : neuPieces)(words, who.lang, o.pace).map((p) => {
      const l = liftsIn(p, up, who.lang);
      return { text: p, ...o, ...(l.length ? { lifts: l } : {}) };
    });
  });
}

/**
 * A script of the Voice Studio (decision 664): what readScript() made of it → [{ piece, lang, gain, pause }], each made by
 * itself. A manner that was asked for holds for its whole part; without one the words tell, as in reading aloud.
 */
export function neuParts(parts, voice, { strong = 1, best = false } = {}) {
  if (!parts.length) return [];
  const who = neuVoiceFor(parts.map((p) => p.text).join(' '), voice);
  const t = tuneOf(voice);
  const up = lifts()?.[voice];
  return parts.flatMap(({ text, way, pace, pause }) => {
    const stretches = way ? [{ text, ...wayOf(way) }] : act() ? delivery(text) : [{ text, how: {} }];
    const out = stretches.flatMap(({ text: words, manner, how }) => {
      const h = stronger(how, strong);
      const o = pieceHow(who.voice, manner, { ...h, pace: (h.pace || 1) * (pace || 1) }, best ? { ...t, fine: true, best: true } : t);
      return (o.takes > 1 ? takePieces : neuPieces)(words, who.lang, o.pace)
        .map((p) => inlineLifts(p, who.lang))
        .filter((p) => /[\p{L}\p{N}]/u.test(p.text))
        .map((p) => {
          const l = liftsIn(p.text, up, who.lang, p.own);
          return { piece: { text: p.text, ...o, ...(l.length ? { lifts: l } : {}) }, lang: who.lang, gain: way === 'soft' ? Math.round(0.75 ** strong * 100) / 100 : 1, pause: 0 };
        });
    });
    if (out.length) out.at(-1).pause = pause;
    return out;
  });
}

// For the model log: the engine loads when it is used and goes after 5 minutes unused, both on the phone's side
// (NeuVoicePlugin IDLE_MS). Seen from here with the next use. ms: how long the load took, 0: none was needed, null: not told
const NEU_IDLE = 5 * 60000;
let usedAt = 0;
export function neuUsed(why, ms = null, at = Date.now()) {
  if (modelIn('voice') && at - usedAt >= NEU_IDLE) modelFreed('voice', 'not used for 5 minutes', usedAt + NEU_IDLE);
  const asked = modelAsked({ kind: 'voice', model: 'NeuTTS Mini 1', why });
  modelAnswered(asked, ms == null ? {} : { loadLog: ms > 0 ? { at, ms } : {} });
  usedAt = Date.now();
}

let on = null; // what is said now: { id, onEnd, onFail, onHeld }
let seq = 0;
let last = null;
/** The figures of the last words said, for the speed readout: { loadMs, firstMs, makeMs, soundMs }. */
export const neuLast = () => last;
Neu?.addListener?.('neuHeld', (e) => {
  if (on?.id !== e.id) return;
  on.held = true;
  on.onHeld?.();
});
Neu?.addListener?.('neuDone', (e) => {
  if (e.loadMs >= 0) neuUsed('words said aloud', e.loadMs, on?.id === e.id ? on.at : undefined);
  if (e.firstMs >= 0) last = { loadMs: e.loadMs || 0, firstMs: e.firstMs, makeMs: e.makeMs, soundMs: e.soundMs, takes: e.takes || 1, best: !!on?.best, lifts: e.lifts || 0, lifted: e.lifted || 0 };
  if (on?.id !== e.id) return;
  const me = on;
  on = null;
  // nothing was heard of it: the phone's own voice says it instead
  if (e.how === 'error' && !(e.firstMs >= 0)) return me.onFail(new Error(e.message ? `NeuTTS: ${e.message}` : 'NeuTTS could not say it'));
  me.onEnd(e.how);
});

/** Say it. onEnd('done' | 'stopped' | 'error'); onFail(error) when no word of it could be said. → stop() */
/**
 * patience: ms the first words may be waited for, where more takes are made; 0 when something was said just before.
 * next: { text, voice, mood, expressions } said after this, got ready while this is heard.
 */
export function neuSpeak(text, { voice, rate = 1, mood = '', expressions, patience = PATIENCE, next, onEnd, onFail, onHeld }) {
  const me = { id: `n${++seq}`, at: Date.now(), onEnd, onFail, onHeld };
  on = me;
  const fail = (e) => {
    if (on !== me) return;
    on = null;
    onFail(e);
  };
  neuStatus()
    .then((s) => {
      if (on !== me) return undefined;
      if (!s.ready) throw new Error(s.engine ? NEED : 'This build of the app has no NeuTTS engine');
      const who = neuVoiceFor(text, voice);
      const pieces = neuPlan(text, voice, who, { mood, expressions });
      me.best = pieces.some((p) => p.takes > 1);
      let after;
      try {
        const then = next && neuVoiceFor(next.text, next.voice);
        if (then) after = { lang: then.lang, pieces: neuPlan(next.text, next.voice, then, next) };
      } catch {
        /* a language it does not speak: met when its turn comes */
      }
      return Neu.say({ id: me.id, ...who, rate, patience, pieces, ...(after ? { next: after } : {}) });
    })
    .catch((e) => fail(e instanceof Error ? e : new Error(String(e?.message || e))));
  return () => {
    if (on !== me) return;
    on = null;
    Neu.stop({ id: me.id }).catch(() => {});
    onEnd('stopped');
  };
}

/** The model is loaded before its first word is needed: a conversation begins. */
export const neuWarm = (voice) =>
  neuStatus().then((s) => s.ready && Neu.warm({ voice: isNeuVoice(voice) ? voice : NEU_VOICES[0].name }).then(() => neuUsed('a conversation began, ahead of the first words'))).catch(() => {});

/** A voice from a recording: { label, lang, said, data (base64 of 16-bit samples), rate, manner, of?: the voice it is another manner of } → { name, warnings } */
export async function neuMake(o) {
  const id = `my-${[...crypto.getRandomValues(new Uint8Array(10))].map((b) => (b % 36).toString(36)).join('')}`;
  const { warnings = 0 } = await Neu.makeVoice({ id, ...o });
  neuUsed('a voice made from a recording');
  await neuStatus(true);
  return { name: id, warnings };
}
export async function neuDrop(name) {
  for (const m of clones.find((c) => c.name === name)?.manners || []) await Neu.dropVoice({ id: m.name });
  await Neu.dropVoice({ id: name });
  await neuStatus(true);
}

/** The words as a sound file → base64 WAV. */
export async function neuClip(text, voice, { mood = '', expressions } = {}) {
  if (!(await neuStatus()).ready) throw new Error(NEED);
  const who = neuVoiceFor(text, voice);
  const { data } = await Neu.clip({ ...who, pieces: neuPlan(text, voice, who, { mood, expressions }) });
  neuUsed('words made into a sound file');
  return data;
}

/** "First sound after 0.08 s · 4.2 s of speech made in 0.5 s (8.4× faster than it is said) · the model loaded in 0.3 s before" */
export function neuFigures(f) {
  if (!f || !(f.firstMs >= 0)) return '';
  const s = (ms) => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`;
  const times = f.makeMs > 0 ? f.soundMs / f.makeMs : 0;
  return [
    `First sound after ${s(f.firstMs)}`,
    `${s(f.soundMs)} of speech made in ${s(f.makeMs)}${times ? ` (${times >= 1 ? `${times.toFixed(1)}× faster than it is said` : 'slower than it is said: there will be gaps'})` : ''}`,
    f.takes > 1 ? `the best of ${f.takes} tries` : f.best ? 'only one try: there was no time for more' : '',
    f.lifts ? (f.lifted < f.lifts ? `${f.lifted} of ${f.lifts} words went up: no clear voice was found in the rest` : `${f.lifts} word${f.lifts > 1 ? 's' : ''} went up`) : '',
    f.loadMs ? `the model took ${s(f.loadMs)} to load before that` : '',
  ].filter(Boolean).join(' · ');
}
