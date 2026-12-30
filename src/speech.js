// Read replies aloud and dictate messages. On Android this uses the native Speech plugin (Android's
// text-to-speech + the system speech recognizer); in a browser, the Web Speech API where it exists.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { voiceAsSpeech } from './voicetag.js';
import { ELEVEN, ELEVEN_LABEL, elevenAudio, elevenSpeak, elevenVoiceOr, elevenVoices, isElevenVoice, speechPieces } from './elevenlabs.js';
import { isNeuVoice, Neu, neuClip, neuHow, NEUTTS, NEUTTS_LABEL, neuSpeak, neuStatus, neuVoices, neuWarm } from './neutts.js';
import { turnEnd } from './turnend.js';

const native = globalThis.__ocmSpeech || (Capacitor.isNativePlatform() ? registerPlugin('Speech') : null); // tests put a stand-in in
const WebRecognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export const canSpeak = () => !!native || (typeof window !== 'undefined' && 'speechSynthesis' in window);
export const canListen = () => !!native || !!WebRecognition;

let current = null; // { id, onEnd }
let seq = 0;
const ended = (id, how = 'done') => {
  if (!current || current.id !== id) return;
  const cb = current.onEnd;
  current = null;
  cb?.(how);
};
native?.addListener('speechDone', (e) => ended(e.id, e.how));

export const isSpeaking = () => !!current;

// a character with a phone voice of its own keeps it when ElevenLabs is the engine for everyone else
const online = (engine, voice) => engine === ELEVEN && (!voice || isElevenVoice(voice));
// the same for the voice made on the phone (decision 655)
const here = (engine, voice) => engine === NEUTTS && (!voice || isNeuVoice(voice));
/** Is it paid by the character: ElevenLabs? */
export const isPaid = online;
/** Changes when words said before would sound another way now (NeuTTS's settings of a voice). */
export const howKey = (engine, voice) => (here(engine, voice) ? neuHow(voice) : '');
/** Is it said by the app itself – ElevenLabs or NeuTTS – and not by a text-to-speech app of the phone? */
export const byApp = (engine, voice = null) => online(engine, voice) || here(engine, voice);
/** The voice without what only the app's own engines know: what a text-to-speech app of the phone can be asked for. */
export const phoneVoice = ({ voice = null, engine = null } = {}) => ({
  voice: voice && !isElevenVoice(voice) && !isNeuVoice(voice) ? voice : null,
  engine: engine && engine !== ELEVEN && engine !== NEUTTS ? engine : null,
});
let onFallback = null;
/** fn(message): one of the app's own voices failed and the phone's voice reads instead. */
export const setVoiceFallback = (fn) => (onFallback = fn);

/** Speak `text` (stops anything already being read). onEnd(how) fires when it finishes or is stopped. */
/**
 * mood, expressions: what the reply shows, for a voice that can act it out (decision 658). patience, next: src/neutts.js;
 * next is a part like the ones of speakParts.
 */
export async function speak(text, { rate = 1, pitch = 1, onEnd, onPhone, onHeld, onBack, onLast, voice = null, engine = null, mood = '', expressions, patience, next = null } = {}) {
  stopSpeaking();
  const id = 's' + ++seq;
  current = { id, onEnd };
  if (byApp(engine, voice)) {
    current.stop = (online(engine, voice) ? elevenSpeak : neuSpeak)(text, {
      voice,
      rate,
      mood,
      expressions,
      patience,
      next: next && here(next.engine, next.voice) ? next : undefined,
      onEnd: (how) => ended(id, how),
      onHeld: () => current?.id === id && onHeld?.(),
      onBack: () => current?.id === id && onBack?.(),
      onLast,
      onFail: (e) => {
        if (current?.id !== id) return;
        onFallback?.(e.message);
        onPhone?.();
        current = null;
        speak(text, { rate, pitch, onEnd }).catch(() => onEnd?.('error'));
      },
    });
    return;
  }
  ({ voice, engine } = phoneVoice({ voice, engine }));
  if (native) {
    try {
      await native.speak({ text, rate, pitch, id, voice: voice || undefined, engine: engine || undefined });
    } catch (e) {
      ended(id, 'error');
      throw e;
    }
    return;
  }
  const u = new SpeechSynthesisUtterance(text);
  u.rate = rate;
  u.pitch = pitch;
  const v = voice && window.speechSynthesis.getVoices?.().find((x) => x.name === voice);
  if (v) u.voice = v;
  u.onend = () => ended(id, 'done');
  u.onerror = () => ended(id, 'error');
  window.speechSynthesis.speak(u);
}

/**
 * One reply in more than one voice (decision 613): parts [{ text, voice, engine }], one after the other. onEnd(how) once,
 * for all of it. The next part of an online voice is made while this one is read – it is asked for once either way.
 * onHeld(), onBack(): Android took the sound of one of the app's own voices, and gave it back.
 * onLast(): the last sound of the last part begins to play, and an online voice says it – nothing more is asked for.
 */
export function speakParts(parts, { rate = 1, onEnd, patience, onHeld, onBack, onLast } = {}) {
  let phone = false; // the app's own voice failed: the phone's voices read the rest, without trying (and saying so) again
  const go = (i) => {
    const p = parts[i];
    const own = phone && byApp(p.engine, p.voice) ? {} : { voice: p.voice, engine: p.engine };
    const next = parts[i + 1];
    if (next && !phone && online(next.engine, next.voice)) elevenVoiceOr(next.voice).then((v) => elevenAudio(speechPieces(next.text)[0], v)).catch(() => {}); // a failure is met when its turn comes
    return speak(p.text, { rate, mood: p.mood, expressions: p.expressions, ...own, next, patience: i ? 0 : patience, onPhone: () => (phone = true), onHeld, onBack, onLast: next ? undefined : onLast, onEnd: (how) => (how === 'done' && next ? go(i + 1).catch(() => {}) : onEnd?.(how)) });
  };
  if (!parts.length) return Promise.resolve(onEnd?.('done'));
  return go(0);
}

/** What an online voice says next, made ahead so there is no gap (decision 616). A failure is met when its turn comes. */
export function prepareSpeech(text, { voice = null, engine = null } = {}) {
  if (online(engine, voice)) elevenVoiceOr(voice).then((v) => elevenAudio(text, v)).catch(() => {});
}

/** A conversation begins: a voice made on the phone is loaded before its first word. */
export function warmVoice({ voice = null, engine = null } = {}) {
  if (here(engine, voice)) neuWarm(voice);
}

export function stopSpeaking() {
  if (!current) return;
  const id = current.id;
  if (current.stop) return current.stop();
  if (native) native.stop().catch(() => {});
  else window.speechSynthesis?.cancel();
  ended(id, 'stopped');
}

/** Can the voice write what it says to a file (decision 568)? On the phone; a browser's voice cannot. */
export const canMakeClip = (engine = null, voice = null) => online(engine, voice) || (here(engine, voice) && !!Neu) || typeof native?.clip === 'function';
/** The words as a sound file (WAV bytes, or MP3 from ElevenLabs), at `rate` only from a phone's voice: the app's own (byApp) are played faster. Kept on the phone so the same words are not made twice. */
export async function makeClip(text, { rate = 1, voice = null, engine = null } = {}) {
  if (online(engine, voice)) {
    const v = await elevenVoiceOr(voice);
    const parts = [];
    for (const piece of speechPieces(text)) parts.push(await elevenAudio(piece, v));
    return new Uint8Array(await new Blob(parts).arrayBuffer()); // MP3 pieces play on as one
  }
  let data;
  if (here(engine, voice)) {
    try {
      data = await neuClip(text, voice);
    } catch (e) {
      if (typeof native?.clip !== 'function') throw e;
      onFallback?.(e.message || String(e));
    }
  }
  const v = phoneVoice({ voice, engine });
  data ||= (await native.clip({ text, rate: byApp(engine, voice) ? 1 : rate, voice: v.voice || undefined, engine: v.engine || undefined })).data;
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Dictate: resolves the recognised text ('' when cancelled). */
export function listen({ lang } = {}) {
  if (native) return native.listen({ lang: lang || undefined, prompt: 'Speak your message' }).then((r) => r.text || '');
  if (!WebRecognition) return Promise.reject(new Error('Voice input is not available here'));
  return new Promise((resolve, reject) => {
    const r = new WebRecognition();
    r.lang = lang || navigator.language || 'en-US';
    r.interimResults = false;
    r.maxAlternatives = 1;
    let text = '';
    r.onresult = (e) => (text = Array.from(e.results).map((x) => x[0].transcript).join(' '));
    r.onerror = (e) => (e.error === 'no-speech' || e.error === 'aborted' ? resolve('') : reject(new Error(e.error || 'Voice input failed')));
    r.onend = () => resolve(text);
    r.start();
  });
}

// ---------- voice mode: listening in the app with live text ----------
export const canListenLive = () => !!native?.startLive || !!WebRecognition;
/** Can listenLive be asked to stay off the network? A browser's recogniser and Android's own listening screen cannot. */
export const canStayOffline = () => !!native?.startLive;
/** Native: ask for the microphone (voice mode only). → true when allowed. */
export async function micPermission() {
  if (!native) return !!WebRecognition;
  if (!native.micPermission) return false;
  return !!(await native.micPermission())?.granted;
}
/** The screen stays on while the phone lies between two people (decision 619). */
export const keepScreen = (on) => native?.keepScreen?.({ on })?.catch?.(() => {});
let liveSubs = [];
const unsub = () => {
  liveSubs.forEach((h) => Promise.resolve(h).then((x) => x?.remove?.()).catch(() => {}));
  liveSubs = [];
};
/**
 * Listen once, without a dialog. onPartial(text) while you talk, onLevel(0..1) for the meter.
 * The phone's recogniser waits for silence, which never comes beside a TV or a fan: what is said ends when the WORDS pause
 * for `pause` ms, noise or not (turnend.js, decision 587).
 * offline: the recogniser is asked to stay off the network (decision 619; it fails where it has no pack for the language).
 * → { promise: text ('' after silence), stop(), finish(), loudness() } – finish: ended, with the recogniser's last words.
 */
export function listenLive({ lang, onPartial, onLevel, pause = 1800, offline = false } = {}) {
  let stop = () => {};
  let finish = () => stop(); // end it, but let the recogniser hand over its last words
  const turn = turnEnd({ pause });
  const heard = (t) => (turn.words(t), onPartial?.(t));
  const watch = setInterval(() => turn.over() && (clearInterval(watch), finish()), 150);
  const promise = new Promise((resolve, reject) => {
    if (native?.startLive) {
      unsub();
      let last = '';
      let late = 0;
      let over = false;
      // settled once: a late Stop must not close the next turn's listening, which shares the recogniser (decision 596)
      const done = (fn) => {
        if (over) return;
        over = true;
        clearTimeout(late);
        unsub();
        fn();
      };
      liveSubs.push(
        native.addListener('livePartial', (e) => ((last = e.text || last), heard(last))),
        native.addListener('liveLevel', (e) => {
          const x = Math.max(0, Math.min(1, (Number(e.rms) + 2) / 12));
          turn.level(x);
          onLevel?.(x);
        }),
        native.addListener('liveResult', (e) => done(() => resolve(String(e.text || last || '')))),
        native.addListener('liveEnd', (e) => done(() => (e.error === 'silence' ? resolve(last) : reject(new Error(`Voice input failed (${e.error})`))))),
      );
      stop = () => over || (native.stopLive().catch(() => {}), done(() => resolve(last)));
      if (native.finishLive)
        finish = () => {
          native.finishLive().catch(() => {});
          late = setTimeout(() => stop(), 1500); // it had nothing more to say (a promise settles once)
        };
      native.startLive({ lang: lang || undefined, pause, ...(offline ? { offline } : {}) }).catch((e) => done(() => reject(e)));
      return;
    }
    if (!WebRecognition) return reject(new Error('Voice input is not available here'));
    const r = new WebRecognition();
    r.lang = lang || navigator.language || 'en-US';
    r.interimResults = true;
    r.maxAlternatives = 1;
    let text = '';
    r.onresult = (e) => {
      text = Array.from(e.results).map((x) => x[0].transcript).join(' ');
      heard(text);
    };
    r.onerror = (e) => (e.error === 'no-speech' || e.error === 'aborted' ? resolve(text) : reject(new Error(e.error || 'Voice input failed')));
    r.onend = () => resolve(text);
    stop = () => r.stop();
    r.start();
  });
  promise.catch(() => {}).then(() => clearInterval(watch));
  return { promise, stop: () => stop(), finish: () => finish(), loudness: turn.loudness };
}

/**
 * The finished sentences of a reply that is still being written, from `from` on: → { text, upto }.
 * Code blocks are skipped (an open one stops it); a sentence ends at . ! ? … followed by space, or a blank line.
 */
/**
 * What stands in quotation marks, in one walk (decision 722): → { spans: [[from, to]] of the words, open: where a quote is
 * still open, or -1 }. „…“ and „…", «…» and – where a text begins with » – »…«, 「…」, 『…』: the closing mark of one
 * language opens in another, and the narration between two quotes was read as the speech.
 */
function quoted(s) {
  const turned = /[«»]/.exec(s)?.[0] === '»';
  const closes = { '"': '”"»', '“': '”"»', '„': '“”"', [turned ? '»' : '«']: turned ? '«»' : '”"»', '「': '」', '『': '』' };
  const spans = [];
  let open = -1;
  let inch = -1; // the " of 27" in a quote that has marks of its own: its end only when the next quote begins first
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (open < 0) {
      if (closes[c]) (open = i), (inch = -1);
    } else if (closes[s[open]].includes(c)) {
      if (c === '"' && s[open] !== '"' && /^\d"[ \p{L}-]/u.test(s.slice(i - 1, i + 3))) {
        if (inch < 0) inch = i;
        continue;
      }
      spans.push([open + 1, i]);
      open = -1;
    } else if (inch >= 0 && c === s[open]) {
      spans.push([open + 1, inch]);
      open = i;
      inch = -1;
    }
  }
  if (open >= 0 && inch >= 0) spans.push([open + 1, inch]); // no quote came after it: the " was its end
  return { spans, open };
}

/**
 * How far into a reply being written its dialogue and *actions* can be read (decision 509): the last sentence end where
 * no quote and no *action* is left open. The whole reply up to there is then filtered as one – a sentence at a time,
 * narration with no quotes in it was read aloud, and an *action* over two sentences kept its words.
 */
export function closedUpto(md) {
  const s = String(md || '');
  const { spans, open } = quoted(s);
  let k = 0;
  let action = false;
  let best = 0;
  const ends = new Set();
  for (const m of s.matchAll(/[.!?…]["”’*)\]]*\s|\n\s*\n/g)) ends.add(m.index + m[0].length);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '*') {
      if (s[i + 1] === '*') i++; // **bold** is not an action
      else action = !action;
    }
    while (k < spans.length && spans[k][1] <= i) k++;
    const quote = (open >= 0 && i >= open) || (k < spans.length && i >= spans[k][0] - 1);
    if (ends.has(i + 1) && !quote && !action) best = i + 1;
  }
  return best;
}

export function nextSpeakable(md, from = 0) {
  const s = String(md || '');
  const fences = [...s.matchAll(/^[ \t]*(```|~~~)/gm)].map((m) => m.index);
  let end = -1;
  const rx = /[.!?…]["”’*)\]]*\s|\n\s*\n/g;
  rx.lastIndex = from;
  for (let m; (m = rx.exec(s)); ) {
    const at = m.index + m[0].length;
    if (fences.filter((f) => f < at).length % 2) break; // inside an open code block
    end = at;
  }
  if (end <= from) return { text: '', upto: from };
  return { text: s.slice(from, end), upto: end };
}

// Only real HTML tags are left out: "while i < n and j > 0" and vector<int> are read as written (decision 275).
const HTML_TAG =
  /<\/?(a|abbr|b|big|blockquote|br|center|cite|code|dd|del|details|div|dl|dt|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|q|s|small|span|strike|strong|style|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|tt|u|ul|var|section|article|header|footer|figure|figcaption|svg|path)\b[^<>]*>/gi;

const GREEK = 'alpha beta gamma delta epsilon theta lambda mu sigma omega phi pi rho tau eta zeta xi chi psi nu kappa Delta Gamma Sigma Omega Theta Lambda Phi Pi';
const MATH_WORDS = {
  cdot: 'times', times: 'times', div: 'divided by', pm: 'plus or minus', le: 'less than or equal to', leq: 'less than or equal to', ge: 'greater than or equal to',
  geq: 'greater than or equal to', neq: 'not equal to', ne: 'not equal to', approx: 'approximately', infty: 'infinity', to: 'to', rightarrow: 'to', in: 'in',
  sum: 'the sum of', prod: 'the product of', int: 'the integral of', lim: 'the limit', partial: 'partial', nabla: 'nabla', ldots: '…', cdots: '…', dots: '…',
  ...Object.fromEntries(GREEK.split(' ').map((g) => [g, g.toLowerCase()])),
};
/**
 * A formula read simply (decision 275): \log → log, \frac{a}{b} → a over b, x^2 → x squared, a_i → a sub i;
 * one that is still mostly commands after that (matrices, environments, long ones) is read as "(formula)".
 */
export function spokenMath(tex) {
  let t = String(tex || '').trim();
  if (!t) return '';
  if (/\\begin\{|\\\\/.test(t) || t.length > 120) return '(formula)';
  const arg = '\\{([^{}]*)\\}';
  for (let i = 0; i < 4; i++) {
    t = t
      .replace(new RegExp('\\\\[dt]?frac\\s*' + arg + '\\s*' + arg, 'g'), ' ($1 over $2) ')
      .replace(new RegExp('\\\\sqrt\\s*' + arg, 'g'), ' the square root of ($1) ')
      .replace(new RegExp('\\\\(?:text|mathrm|mathbf|mathit|operatorname|mathbb|mathcal)\\s*' + arg, 'g'), ' $1 ');
  }
  t = t
    .replace(/\\(left|right|big|Big|bigg|Bigg|displaystyle|,|;|!|quad|qquad)/g, ' ')
    .replace(/\^\{?2\}?(?![\d])/g, ' squared ')
    .replace(/\^\{?3\}?(?![\d])/g, ' cubed ')
    .replace(/\^\{([^{}]*)\}|\^(\\?\w)/g, (_, a, b) => ` to the power ${a ?? b} `)
    .replace(/_\{([^{}]*)\}|_(\\?\w)/g, (_, a, b) => ` sub ${a ?? b} `)
    .replace(/\\([A-Za-z]+)/g, (m, w) => (MATH_WORDS[w] ? ` ${MATH_WORDS[w]} ` : /^(log|ln|sin|cos|tan|exp|max|min|det|gcd|mod)$/.test(w) ? ` ${w} ` : m))
    .replace(/<=/g, ' less than or equal to ')
    .replace(/>=/g, ' greater than or equal to ')
    .replace(/</g, ' less than ')
    .replace(/>/g, ' greater than ')
    .replace(/=/g, ' equals ')
    .replace(/\+/g, ' plus ')
    .replace(/(?<=[\w)\s])-(?=[\w(\s])/g, ' minus ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/\\[A-Za-z]/.test(t)) return '(formula)';
  return t;
}

/**
 * Markdown reply → what to read aloud: no code blocks, links, markup or emoji.
 * dialogueOnly: in roleplay, read just the quoted speech (falls back to everything if there is none).
 */
export function speechText(md, { dialogueOnly = false, skipActions = false, strict = false } = {}) {
  let t = voiceAsSpeech(md); // a voice message's words are something said (decision 568)
  // *actions* (roleplay narration between single asterisks) left out; **bold** is kept
  if (skipActions) t = t.replace(/\*\*([^*\n]+)\*\*/g, '\u0001$1\u0001').replace(/(^|[^*])\*[^*\n]+\*(?!\*)/g, '$1 ').replace(/\u0001/g, '');
  t = t
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)/g, (_, a, b, c) => ' ' + spokenMath(a ?? b ?? c) + ' ')
    .replace(/(?<![\p{L}\p{N}\\])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/gu, (m, f) => (/[\\^_=+{}<>]|^\w$/.test(f) ? spokenMath(f) : m))
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(HTML_TAG, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/\s<=\s/g, ' less than or equal to ')
    .replace(/\s>=\s/g, ' greater than or equal to ')
    .replace(/\s<\s/g, ' less than ')
    .replace(/\s>\s/g, ' greater than ')
    .replace(/(^|[^\p{L}\p{N}_])(__?)(?=\S)([^_\n]+?)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}])/gu, ' ')
    .replace(/[*~#|]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '');
  if (dialogueOnly) {
    const said = quoted(t).spans.map(([a, b]) => t.slice(a, b).trim()).filter(Boolean);
    // strict (decision 509): a part of a reply with no dialogue in it says nothing – the whole reply's fallback (no
    // dialogue at all: all of it) is decided once the reply is complete
    if (said.length) t = said.join(' … ');
    else if (strict) t = '';
  }
  return t.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}

/**
 * Installed engines and the voices of one engine. → { engines: [{name, label}], engine, voices: [{name, lang, network}] }
 * On Android, "engines" are TTS apps (Google, Samsung, a voice-cloning app like CloneTTS…).
 */
export async function listVoices(engine = null) {
  const own = engine === ELEVEN || engine === NEUTTS;
  const r = await phoneVoices(own ? null : engine);
  const mine = await neuStatus();
  const engines = [...(r.engines || []), ...(mine.engine ? [{ name: NEUTTS, label: NEUTTS_LABEL }] : []), { name: ELEVEN, label: ELEVEN_LABEL }];
  if (engine === NEUTTS) return { ...r, engines, engine, voices: neuVoices(), ...(mine.ready ? {} : { error: mine.engine ? 'Its model files are not on this phone yet: Settings › Voice says how to get them' : 'This build of the app has no NeuTTS engine' }) };
  if (engine !== ELEVEN) return { ...r, engines };
  try {
    return { ...r, engines, engine, voices: await elevenVoices() };
  } catch (e) {
    return { ...r, engines, engine, voices: [], error: e.message };
  }
}
async function phoneVoices(engine) {
  if (native) return native.voices({ engine: engine || undefined });
  const get = () => window.speechSynthesis?.getVoices?.() || [];
  let vs = get();
  if (!vs.length && window.speechSynthesis) {
    await new Promise((r) => {
      window.speechSynthesis.onvoiceschanged = r;
      setTimeout(r, 800);
    });
    vs = get();
  }
  return { engines: [{ name: 'browser', label: 'This browser' }], engine: 'browser', voices: vs.map((v) => ({ name: v.name, lang: v.lang, network: !v.localService })) };
}

/** Android: the screen where more voices are installed (null elsewhere). */
export const installVoices = native?.installVoices ? () => native.installVoices() : null;
