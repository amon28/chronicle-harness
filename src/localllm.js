// Models that run on the phone (decision 292, 296): every text model downloaded in the Models sheet, on LiteRT-LM or –
// a GGUF file – on llama.cpp. They show up in the model picker under "Local".
import { Capacitor, registerPlugin } from '@capacitor/core';
import { tooLongFor } from './localapi.js';
import { hasToolTurns, parseToolCalls, toolCallFilter, withTools } from './localtools.js';
import { RP_SAMPLERS, rpSamplersFor } from './rpsamplers.js';
import { speedSwitch } from './speedswitch.js';
import { keepInBackground, tellKeepFor } from './keeploaded.js';
import { modelAnswered, modelAsked, modelFreed, phoneFreed, phoneKept, requestWhy } from './modellog.js';
import { HELPERS, VISIONS, LOCAL_MAX_PICTURES, customHelpers, customVisions, allTextModels, draftFor, fileName, setHelpersOnPhone, setModelInfo, llamaMessages, modelIdOf, nativeTurns, setCustomModels, setDraftChoices, setModelSettings, textModelById, tuned } from './ondevice.js';

export const LOCAL_PREFIX = 'local:';
export const isLocalModel = (id) => String(id || '').startsWith(LOCAL_PREFIX);
// minutes a phone model stays in memory after its last reply (0: until the phone needs the memory, or another loads)
let keepFor = 0;
// how the NPU does its sums (decision 429): chosen in the Models sheet, read by the engine when the NPU first loads
let npuMath = 'fast';
let npuMathUsed = '';
/** The NPU's sums as the engine took them ("" before the NPU ran): a change counts from the next app start. */
export const npuMathInUse = () => npuMathUsed;

/** GGUFs added from Hugging Face, the measured MTP choices and each model's settings live in settings: known before a list or a reply. */
export const syncOnDevice = (od) => {
  if (!od) return;
  setCustomModels(od.custom);
  setDraftChoices(od.draft);
  setModelSettings(od.settings);
  // decision 347: what the engine read from each GGUF, and the helper models on the phone
  setModelInfo(od.info);
  setHelpersOnPhone([...HELPERS, ...VISIONS, ...customHelpers(), ...customVisions()].filter((h) => od.installed?.[h.id]).map((h) => h.file)); // 459: and those added from Hugging Face; 544: vision files
  npuMath = od.npuMath === 'exact' ? 'exact' : 'fast'; // decision 433: a saved 'careful' is the default again
  const k = Number(od.keepLoaded) || 0;
  tellKeepFor(k);
  if (k !== keepFor) {
    keepFor = k;
    armIdle(); // a new choice counts from now, and "until the phone needs it" stops a timer already running
  }
};
/** The on-device models in the model picker: every text model downloaded in the Models sheet. */
export const localModels = (installed = {}, od = null) => (syncOnDevice(od), nativeModels(installed));
function nativeModels(installed) {
  return allTextModels()
    .filter((m) => installed?.[m.id])
    .map(tuned)
    .map((m) => ({
      id: modelIdOf(m),
      name: `${m.name} (on this phone)`,
      source: 'local',
      engine: m.engine,
      size: m.size,
      description: `${m.desc}. Runs on this phone with ${m.engine === 'llama' ? 'llama.cpp' : 'LiteRT-LM'} – works offline; a few simple tools${m.vision ? '; reads pictures (its vision file is on the phone)' : ''}.`,
      limit: { context: m.ctx, output: m.maxOut || 2048 },
      // a small tool set, in the prompt (decision 299)
      // thinking: off unless the chat's 🧠 chip says on (decision 300)
      capabilities: { tools: { supported: true }, reasoning: { supported: true, effort: ['on'] } },
      // decision 544: a GGUF with its vision file on the phone reads the chat's pictures
      modalities: { input: m.vision ? ['text', 'image/jpeg', 'image/png'] : ['text'] },
      type: 'chat',
    }));
}

/**
 * The samplers for a phone model: what the chat or its preset set wins; then the model's own settings (the Models
 * sheet's ⚙); then the defaults. roleplay: also DRY, XTC and Adaptive-P, when set (a GGUF, decision 612) – with
 * Adaptive-P on, an empty temperature, Top-K and Top-P do nothing: it chooses among nearly all words, and llama.cpp
 * advises only Min-P before it.
 */
export function localSamplers(m, temperature, samplers, roleplay = false) {
  const num = (...xs) => xs.find((x) => typeof x === 'number' && Number.isFinite(x));
  const s = m.samplers || {};
  const ask = num(samplers?.max_tokens, m.maxOut || undefined);
  const rp = m.engine === 'llama' ? rpSamplersFor(samplers, s, roleplay) : {};
  const free = rp.adaptiveTarget != null;
  return {
    ...rp,
    temperature: num(temperature, s.temperature, free ? 1 : 0.8),
    topK: Math.round(num(samplers?.top_k, s.topK, free ? 0 : 40)), // whole: Java's getInt takes 40.5 as missing (decision 476)
    topP: num(samplers?.top_p, s.topP, free ? 1 : 0.95),
    minP: num(samplers?.min_p, s.minP, 0.05),
    repeatPenalty: num(samplers?.repetition_penalty, s.repeatPenalty, 1.0),
    maxOutput: ask,
  };
}

/** A phone model's samplers in the names a chat's sampler box uses – shown greyed there as what an empty field gives. */
export function localSamplerHints(id, roleplay = false) {
  const found = textModelById(id);
  const m = found && tuned(found); // with its ⚙ settings, as a reply runs it
  if (!m) return {};
  const l = localSamplers(m, undefined, undefined, roleplay);
  const out = { temperature: l.temperature, top_k: l.topK, top_p: l.topP };
  if (m.engine === 'llama') Object.assign(out, { min_p: l.minP, repetition_penalty: l.repeatPenalty });
  for (const [k, name] of RP_SAMPLERS) if (l[name] != null) out[k] = l[name];
  if (l.maxOutput) out.max_tokens = l.maxOutput;
  return out;
}

const LocalLlm = globalThis.__ocmLocalLlm || (Capacitor.isNativePlatform() ? registerPlugin('LocalLlm') : null);
let llmSeq = 0;
const llmRuns = new Map();
let llmListening = null;
function listenLlm() {
  llmListening ||= Promise.all([
    LocalLlm.addListener('token', (e) => llmRuns.get(e.id)?.onContent?.(e.text)),
    LocalLlm.addListener('thinking', (e) => llmRuns.get(e.id)?.onThought?.(e.text)), // decision 300
    LocalLlm.addListener('done', (e) => {
      const h = llmRuns.get(e.id);
      modelAnswered(h?.asked, e, e.error ? e.stopped : '');
      llmRuns.delete(e.id);
      // a real error mid-reply (decision 509): said as one, not as a reply cut at its length (Continue failed the same way)
      if (e.stopped && e.error && !h?.cancelled) return h?.onError?.(new Error(`On-device model: ${e.stopped}`));
      // stopped before its end: by you (Stop), or by the model's limit – said as a cut reply, not as a finished one
      h?.onDone?.(e.stopped ? (h.cancelled ? 'cancelled' : 'length') : 'stop', { backend: e.backend, tokens: e.tokens, prompt: e.prefillTokens, decodeTps: e.decodeTps, prefillTps: e.prefillTps, ttft: e.ttft });
    }),
    LocalLlm.addListener('error', (e) => {
      const h = llmRuns.get(e.id);
      modelAnswered(h?.asked, e, e.message);
      llmRuns.delete(e.id);
      const err = new Error(`On-device model: ${e.message}`);
      if (e.load) err.load = true; // the model did not load (decision 307)
      h?.onError?.(err);
    }),
  ]);
  return llmListening;
}
/**
 * A model downloaded in the Models sheet, run by LiteRT-LM on the phone (decision 292). The chat's key lets the
 * native side keep the conversation loaded between turns and send only the new message.
 */
function streamNative(m, { messages, temperature, sessionId, samplers, thinking, outside, instead }, handlers) {
  if (!LocalLlm) {
    queueMicrotask(() => handlers.onError?.(new Error('On-device models run in the Android app')));
    return { cancel() {} };
  }
  const id = `r${++llmSeq}`;
  let done = false;
  let sent = false; // the phone has it
  let begun = false; // something of the reply came
  let release = () => {};
  const wrap = {
    cancelled: false,
    onContent: (t) => !done && ((begun = true), handlers.onContent?.(t)),
    onThought: (t) => !done && ((begun = true), handlers.onReasoning?.(t)),
    onDone: (r, x) => (done || ((done = true), release(), handlers.onDone?.(r, x))),
    onError: (e) => (done || ((done = true), release(), handlers.onError?.(e))),
  };
  llmRuns.set(id, wrap);
  const { system, context, history, prompt } = nativeTurns(messages, m.ctx);
  const sp = localSamplers(m, temperature, samplers);
  // a one-off request (a title, a memory note, a side question) runs beside the chat's loaded conversation (decision 295)
  // – as does a request from a program in Linux (decision 620)
  const oneShot = isSideRequest(sessionId) || (!!outside && !thinking);
  const own = textModelById(m.id)?.ctx || m.ctx;
  listenLlm()
    .then(() => (outside || letAppFirst(), beforeNative?.()))
    .then(() => useEngine('litert', m, chatOf(sessionId, outside), () => done))
    .then((r) => {
      release = r;
      if (done) return llmRuns.delete(id), release(); // stopped while it waited: not started
      sent = true;
      wrap.asked = modelAsked({ kind: 'text', model: m.name, why: whyAsked(sessionId, outside, instead) });
      return LocalLlm.chat({
        id,
        key: String(sessionId || ''),
        oneShot,
        context,
        name: fileName(m),
        maxTokens: m.ctx,
        ...(m.ctx > own ? { ownTokens: own } : {}), // longer than its own: the GPU refusing is an error (decision 307)
        draft: !!m.draft && m.mtpMode !== 'off',
        backend: m.backend || 'auto',
        thinking: !!thinking,
        system,
        history,
        prompt,
        temperature: sp.temperature,
        topK: sp.topK,
        topP: sp.topP,
        ...(sp.maxOutput ? { maxOutput: sp.maxOutput } : {}),
      });
    })
    .catch((e) => {
      llmRuns.delete(id);
      modelAnswered(wrap.asked, {}, e?.message);
      wrap.onError(e);
    });
  return {
    cancel() {
      wrap.cancelled = true;
      if (sent) LocalLlm.cancel({ id }).catch(() => {});
      if (!begun) queueMicrotask(() => wrap.onDone('cancelled', {})); // as in streamLlama
    },
  };
}
// a one-off request (a title, a memory note, a side question) beside the chat (decision 295)
let giveWay = null;
/** Called when the app itself wants a phone model: what a program in Linux has running there stops (decision 620). */
export const setGiveWay = (fn) => (giveWay = fn);
export const letAppFirst = () => giveWay?.();
// A one-off request by its session: not the chat's own id, but "<chat>-title" or "persona-<number>". Every name the app
// makes is here (tests/unit/siderequests.test.js reads them from the code), except four. What a side request read is let
// go after it, so these would read all of theirs again each time: the interpreter's "talk-…" and the live captions'
// "captions-…" (a line follows a line) and "…-council" (it sends the whole chat, and the next one begins the same). The
// roleplay test's "rptest-…" is to write as a chat does, with the chat's samplers and thinking
const SIDE_END = /-(title|memory|compact|group|tracker|story|episodes?|lore|livinglore|btw|helper|advisor|polish|learn|recall|summary|check|picture|correct|goal|goalcheck|vision|recap|overview|suggest|pull|feelings|stage|translate-\d+|mod-.+)$/;
const SIDE_START = /^(card-edit$|(appearance|persona|shorten|tidy|test)-)/;
/** For the model log: what a request is for. */
const whyAsked = (sessionId, outside, instead = '') => {
  const s = SIDE_START.exec(String(sessionId || ''));
  return requestWhy(sessionId, { outside: !!outside, side: SIDE_END.exec(String(sessionId || ''))?.[1] || s?.[2] || s?.[1] || '' }) + (instead && `, instead of ${instead}`);
};
const isSideRequest = (sessionId) => SIDE_END.test(String(sessionId || '')) || SIDE_START.test(String(sessionId || ''));
/** The chat, when this is its own reply; else ''. */
const chatOf = (sessionId, outside) => (outside || isSideRequest(sessionId) ? '' : String(sessionId || ''));

const Llama = globalThis.__ocmLlama || (Capacitor.isNativePlatform() ? registerPlugin('Llama') : null);
/*
 * One engine holds a model at a time (decision 296). A request takes its engine for as long as it runs: the requests
 * wait in line, and the one for the other engine lets go of the first only once that engine's requests are all done –
 * so a title on LiteRT-LM never unloads a GGUF in the middle of its reply, nor do both models sit in memory at once.
 * Another model of the same engine waits the same way (decision 722): `loaded` is then what is in memory.
 * gone(): was it stopped while it waited? Then nothing is let go of or loaded for it.
 * → a function that hands the engine back (safe to call twice).
 */
let loadedEngine = '';
let engineLine = Promise.resolve();
const inUse = { llama: 0, litert: 0 };
let idle = [];
let inLine = 0; // requests that wait for their turn
let loaded = null; // { id, name } of the phone model in memory, as far as this app knows
let loadedFiles = new Set(); // the files it was asked with: its own, its helper's, its vision file's
let idleTimer = null;
/** The phone model in memory now (the Models sheet shows it, with a button to let it go), or null. */
export const loadedLocal = () => loaded;
/** Is a phone model working now (a reply, a title, a speed test)? */
export const localBusy = () => inUse.llama + inUse.litert > 0;
const watchers = new Set();
/** fn() whenever the model in memory changes (the Models sheet's memory line). → unsubscribe */
export const onLocalChange = (fn) => (watchers.add(fn), () => watchers.delete(fn));
const changed = () => watchers.forEach((fn) => fn());
/** After the chosen while with nothing running, the model lets go of its memory. */
function armIdle() {
  clearTimeout(idleTimer);
  idleTimer = null;
  if (keepFor > 0 && loaded && !localBusy()) idleTimer = setTimeout(() => !localBusy() && unloadLocal(`not used for ${keepFor} min (Keep a model loaded after its reply)`), keepFor * 60000);
}
/**
 * What the phone itself says is in memory (decision 298 review): a failed load, or Android taking the memory back,
 * leaves this app's idea of it wrong. → the model, or null
 */
export async function checkLoaded() {
  if (!loaded) return null;
  const plugin = loaded.engine === 'llama' ? Llama : LocalLlm;
  const s = await plugin?.status?.().catch(() => null);
  if (s) {
    phoneKept('text', s.kept);
    phoneFreed('text', s.gone);
  }
  if (s && !s.loaded && !s.busy && !localBusy()) { // (busy: it loads for a reply that was stopped)
    modelFreed('text', 'the phone says it is no longer in memory, not why (unknown)');
    loaded = null;
    changed();
  }
  return loaded;
}
// back in the app: did the model stay (src/keeploaded.js)?
globalThis.document?.addEventListener?.('visibilitychange', () => !document.hidden && keepInBackground() && checkLoaded());
function useEngine(engine, m = null, chat = '', gone = null) {
  const other = engine === 'llama' ? 'litert' : 'llama';
  clearTimeout(idleTimer);
  let on = null;
  inLine++;
  const turn = engineLine.then(async () => {
    while (inUse[other] > 0 || (inUse[engine] > 0 && m && loaded && loaded.id !== m.id)) await new Promise((r) => idle.push(r));
    if (gone?.()) return armIdle(), true;
    if (loadedEngine !== engine) {
      loadedEngine = '';
      modelFreed('text', `${m?.name || 'a model'} on the other text engine was needed`);
      await (other === 'llama' ? Llama : LocalLlm)?.unload().catch(() => {});
      loadedEngine = engine;
      if (gone?.()) return (loaded = null), changed(), true;
    }
    inUse[engine]++;
    if (m && loaded?.id !== m.id) {
      loaded = { id: m.id, name: m.name, engine, chats: new Map() }; // chats: which it wrote for → { now: replies being written, at: the last one's end }
      loadedFiles = new Set();
      changed();
    }
    for (const f of m ? [fileName(m), m.helper, m.vision] : []) if (f) loadedFiles.add(f);
    if (chat && loaded) {
      on = loaded.chats.get(chat) || { now: 0, at: 0 };
      loaded.chats.set(chat, on);
      on.now++;
    }
  });
  engineLine = turn.catch(() => {}).then(() => void inLine--);
  return turn.then((none) => {
    let given = !!none;
    return () => {
      if (given) return;
      given = true;
      if (on) on.now--, (on.at = Date.now());
      if (--inUse[engine] === 0) idle.splice(0).forEach((r) => r());
      armIdle();
      changed();
    };
  });
}
let llamaListening = null;
const llamaRuns = new Map();
function listenLlama() {
  llamaListening ||= Promise.all([
    Llama.addListener('token', (e) => llamaRuns.get(e.id)?.onContent?.(e.text)),
    Llama.addListener('done', (e) => {
      const h = llamaRuns.get(e.id);
      llamaRuns.delete(e.id);
      modelAnswered(h?.asked, e);
      h?.finish(e);
    }),
    Llama.addListener('error', (e) => {
      const h = llamaRuns.get(e.id);
      llamaRuns.delete(e.id);
      modelAnswered(h?.asked, e, e.message);
      h?.fail(e);
    }),
  ]);
  return llamaListening;
}

// ---------- pictures for an on-device model (decision 544) ----------
// the engine opens JPEG, PNG, BMP and GIF; anything else (WebP, SVG, a link) is drawn into a JPEG first, as is a very
// big file (at most 1536 pixels on its long side – the vision files read pictures smaller than that)
const OPENS = /^data:image\/(jpeg|jpg|png|bmp|gif);base64,/i;
const BIG = 4 * 1024 * 1024; // base64 characters
export async function pictureBase64(url) {
  const u = String(url || '');
  const m = OPENS.exec(u);
  if (m && u.length - m[0].length <= BIG) return u.slice(m[0].length);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = u;
    await img.decode();
    const k = Math.min(1, 1536 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; // a see-through picture on white, not black
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.9).replace(/^data:image\/jpeg;base64,/, '');
  } catch {
    return ''; // it could not be drawn: left out
  }
}

/** The most tokens a GGUF may answer with, without a thought. */
const answerRoom = (m, sp) => (sp.maxOutput ? Math.max(16, Math.min(sp.maxOutput, m.ctx / 2)) : Math.min(1024, m.ctx / 4));

/**
 * A GGUF model on llama.cpp (decision 296): the chat's messages as they are (the model's template makes the prompt,
 * the engine reads only what changed). A chat too long for the model is sent again with less of its history.
 */
function streamLlama(m, { messages, temperature, sessionId, samplers, thinking, roleplay, outside, whole, instead }, handlers) {
  if (!Llama) {
    queueMicrotask(() => handlers.onError?.(new Error('On-device models run in the Android app')));
    return { cancel() {} };
  }
  let done = false;
  let cancelled = false;
  let begun = false; // something of the reply came
  let id = '';
  let release = () => {};
  const end = (fn) => {
    if (done) return;
    done = true;
    if (id) llamaRuns.delete(id);
    release();
    fn();
  };
  const fail = (e) => end(() => handlers.onError?.(e));
  const sp = localSamplers(m, temperature, samplers, roleplay);
  // thinking needs room for the thought as well as the answer (with a budget, the thought's and 1.5K more)
  // (whole numbers: an odd context made x.5, which Java's getInt took as missing – decision 476)
  const maxOut = Math.floor(thinking && !sp.maxOutput ? Math.min(Math.max(3072, (m.thinkBudget || 0) + 1536), m.ctx / 2) : answerRoom(m, sp));
  const send = async (squeeze) => {
    // the chat's pictures (decision 544), as whole JPEG or PNG files – only for a model with its vision file
    const msgs = llamaMessages(messages, m.ctx, maxOut, squeeze, m.vision ? LOCAL_MAX_PICTURES : 0);
    for (const x of msgs) if (x.images) x.images = (await Promise.all(x.images.map(pictureBase64))).filter(Boolean);
    if (done) return;
    id = `l${++llmSeq}`;
    const asked = modelAsked({ kind: 'text', model: m.name, why: whyAsked(sessionId, outside, instead) });
    llamaRuns.set(id, {
      asked,
      onContent: (t) => ((begun = true), !done && !cancelled && handlers.onContent?.(t)),
      finish: (e) =>
        end(() => {
          // where it ran (decision 309): said on the Models sheet; a GPU asked for that could not take it is said once
          noteBackend(m, e);
          // the engine says why it stopped early: Stop, the answer's length, or something that went wrong
          const why = !e.stopped ? 'stop' : cancelled || e.stopped === 'cancelled' ? 'cancelled' : e.stopped === 'length' ? 'length' : '';
          if (!why) return handlers.onError?.(new Error(`On-device model stopped: ${e.stopped}`));
          handlers.onDone?.(why, { backend: e.backend, tokens: e.generated, decodeTps: e.decodeTps, prefillTps: e.prefillTps, ttft: e.ttft, reused: e.reused, prompt: e.prompt, drafted: e.drafted, accepted: e.accepted, ...(e.thoughtCut ? { thoughtCut: true } : {}), ...(e.broughtBack ? { broughtBack: true } : {}) });
        }),
      fail: (e) => {
        if (done) return;
        llamaRuns.delete(e.id);
        if (cancelled) return end(() => handlers.onDone?.('cancelled', {}));
        // too long even after the trim: once more with less of the chat
        // (never for a program in Linux: it is told, nothing of what it sent is left out without a word – decision 620)
        if (e.tooLong && squeeze > 0.4 && !outside && !whole) return void send(squeeze * 0.6).catch(fail);
        fail(Object.assign(new Error(`On-device model: ${e.message}`), e.tooLong ? { tooLong: true } : {}));
      },
    });
    Llama.chat({
      id,
      name: fileName(m),
      ctx: m.ctx,
      messages: msgs,
      vision: m.vision || '', // decision 544
      temperature: sp.temperature,
      topK: sp.topK,
      topP: sp.topP,
      minP: sp.minP,
      repeatPenalty: sp.repeatPenalty,
      // decision 612: DRY, XTC and Adaptive-P – only there when a roleplay has them on
      ...Object.fromEntries(RP_SAMPLERS.filter(([, name]) => sp[name] != null).map(([, name]) => [name, sp[name]])),
      maxOutput: maxOut,
      threads: m.threads || 0,
      gpuThreads: m.gpuThreads || 0,
      // decision 347: a helper model that guesses ahead – only when it guesses (347 review)
      helper: draftFor(m) > 0 ? m.helper || '' : '',
      backend: accelOf(m), // decision 309: the Adreno GPU when set; 427: the NPU; else the CPU
      npuMath, // decision 429
      draft: aheadFor(m),
      draftExact: guessExact(),
      ngram: m.ngram || 0, // decision 349: guesses from the chat itself
      thinking: !!thinking,
      // the longest thought (decision 348): then the model is told to answer; -1, no limit. Never all of the reply's
      // room – 512 tokens are kept for the closing line and the answer (348 review: 2K in a 4K chat left none)
      thinkBudget: thinking && m.thinkBudget > 0 ? Math.floor(Math.max(64, Math.min(m.thinkBudget, maxOut - 512))) : -1,
      side: isSideRequest(sessionId) || (!!outside && !thinking),
    }).catch((e) => {
      modelAnswered(asked, {}, e?.message);
      fail(e);
    });
  };
  listenLlama()
    .then(() => (outside || letAppFirst(), beforeNative?.()))
    .then(() => useEngine('llama', m, chatOf(sessionId, outside), () => done))
    .then((r) => {
      release = r;
      if (done) return release();
      send(1).catch(fail);
    })
    .catch(fail);
  return {
    cancel() {
      cancelled = true;
      if (id) Llama.cancel({ id }).catch(() => {});
      if (begun || done) return;
      // it waits – for another chat's reply, a picture – or its model loads: over now, not when its turn comes. The engine
      // is told, and says the end of it later (its run stays in llamaRuns, for the log)
      done = true;
      release();
      queueMicrotask(() => handlers.onDone?.('cancelled', {}));
    },
  };
}

/** Measures replies with and without the MTP head on this phone (decision 296): → { plain, mtp, draft } in tokens/s. */
export async function llamaSpeedTest(m) {
  if (!Llama) throw new Error('On-device models run in the Android app');
  await listenLlama();
  letAppFirst();
  await beforeNative?.();
  const release = await useEngine('llama', m);
  try {
    return await measure(m);
  } finally {
    release();
  }
}
/** Where the engine says the model ran (decision 309): kept on the loaded model, without " (llama.cpp)". */
let onModelInfo = () => {};
/** Told what the engine read from a GGUF when it loaded it – its kind and width (a helper is paired by them, decision 347). */
export const setOnModelInfo = (fn) => (onModelInfo = typeof fn === 'function' ? fn : () => {});
function noteBackend(m, e) {
  // decision 544: why its vision file could not read the chat's pictures, kept with what the engine read (its ⚙ says it)
  if (e?.arch) onModelInfo(m, { arch: String(e.arch).slice(0, 40), nEmbd: Number(e.nEmbd) || 0, ...(typeof e.ownHead === 'boolean' ? { ownHead: e.ownHead } : {}), ...(e.visionWhy ? { visionWhy: String(e.visionWhy).slice(0, 200) } : e.pictures ? { visionWhy: '' } : {}) });
  const b = e?.backend ? String(e.backend).replace(/ \(llama\.cpp\)$/, '') : '';
  if (e?.npuMath && /^npu/.test(b)) npuMathUsed = String(e.npuMath);
  if (loaded?.id === m.id && b && loaded.backend !== b) {
    loaded.backend = b;
    changed();
  }
}
/** The user chose the GPU for a model again: one the GPU closed the app with is tried there again (decision 309 review). */
export const retryGpu = (m, where = 'gpu') => Llama?.retryGpu?.({ name: fileName(m), backend: where }).catch(() => {});
/** Where a GGUF asks to run: "gpu", "npu" (decision 427), else "cpu". */
const accelOf = (m) => (m.backend === 'gpu' || m.backend === 'npu' ? m.backend : 'cpu');
/** Where the engine says it ran: "gpu (…)", "npu (…)" or the CPU. */
const ranOn = (b) => (/^gpu/.test(String(b || '')) ? 'gpu' : /^npu/.test(String(b || '')) ? 'npu' : 'cpu');
// a chat of about 700 tokens, read once to measure how fast the model reads (decision 344): the short prompt is read
// again from memory on the later runs, so it says nothing about reading
const LONG_READ = Array.from({ length: 12 }, (_, i) => `Note ${i + 1}: a refrigerator moves heat out of its box with a refrigerant that evaporates in the coils inside, taking heat with it, and condenses in the coils outside, giving the heat to the room; a compressor keeps it circulating and a thermostat switches it on and off.`).join('\n');
/** The CPU thread counts the speed test tries. */
export const CPU_COUNTS = [4, 6, 8];
async function measure(m) {
  const prompt = [{ role: 'user', content: 'Explain in a few paragraphs how a refrigerator keeps food cold.' }];
  const reading = [{ role: 'user', content: `${LONG_READ}\n\nSum these notes up in one line.` }];
  const run = (draft, more = {}) =>
    new Promise((resolve, reject) => {
      const id = `t${++llmSeq}`;
      llamaRuns.set(id, { asked: modelAsked({ kind: 'text', model: m.name, why: 'the speed test' }), onContent() {}, finish: (e) => (llamaRuns.delete(id), noteBackend(m, e), resolve(e)), fail: (e) => (llamaRuns.delete(id), reject(new Error(e.message))) });
      Llama.chat({ id, name: fileName(m), ctx: m.ctx, threads: m.threads || 0, gpuThreads: m.gpuThreads || 0, helper: m.helper || '', backend: accelOf(m), npuMath, messages: prompt, temperature: 0, topK: 1, maxOutput: 96, draft, draftExact: guessExact(), side: true, ...more }).catch((e) => (llamaRuns.delete(id), reject(e)));
    });
  // the long chat only where it fits (a custom GGUF may have a short context)
  const longRead = m.ctx >= 2048;
  const readAt = async (more = {}) => (longRead ? (await run(0, { ...more, messages: reading, maxOutput: 4 })).prefillTps || 0 : 0);
  // a model set to the GPU is measured on the CPU first (decision 344): the GPU is not always the faster one for
  // writing. First, so the test ends with the model where it runs; a CPU that cannot take it only leaves that out.
  let cpu = null;
  if (accelOf(m) !== 'cpu') {
    try {
      const cpuOpts = { backend: 'cpu', threads: 0, gpuThreads: 0 };
      await run(0, cpuOpts);
      const cRead = await readAt(cpuOpts);
      const c = await run(0, cpuOpts);
      cpu = { tps: c.decodeTps || 0, read: cRead, threads: Number(c.threads) || 0 };
    } catch {
      cpu = null;
    }
  }
  // each way is run twice and the second counted: the first loads the model (with or without its MTP head – the
  // phone holds it only when it drafts) and reads the prompt, so the counted runs only decode
  const first = await run(0);
  // on the GPU or the NPU (decision 427): the NPU leaves to the CPU what it cannot do, so its counts are the CPU's
  const firstOn = ranOn(first.backend);
  // the GPU's thread counts on the NPU too (decision 428): the CPU mostly waits for it
  const onGpu = firstOn !== 'cpu';
  const read = await readAt();
  // how many threads write fastest here (decision 344): on the CPU 4, 6 and 8 where the phone has that many fast cores;
  // on the GPU (and the NPU, 428) 1, 2 and 4 – the CPU only does small parts there, and idle threads spin and heat the
  // phone (decision 346).
  // Each is tried on the loaded model; a count is kept only when it is clearly faster than the one it runs with
  const fair = fairTest(); // off: the old way, each count run once, whatever it wrote
  // the speed a run counts for: none for an empty reply, nor for one that only repeats itself. The first reply already
  // did: then the model writes like that, not the count
  const loops = onlyRepeats(first.text);
  const written = (r, strict = !loops) => (fair && (isBlank(r.text) || (strict && onlyRepeats(r.text))) ? 0 : r.decodeTps || 0);
  const now = Number(first.threads) || (onGpu ? 2 : 4);
  const fast = Math.max(now, Number(first.fastCores) || 4);
  const counts = [...new Set([...(onGpu ? [1, 2, 4] : CPU_COUNTS), now])].filter((x) => x <= fast).sort((a, b) => a - b);
  const swept = await tryAll(counts, now, fair, async (n) => {
    const r = await run(0, { tryThreads: n });
    return { ...r, tps: written(r) };
  });
  const sweep = swept.map((x) => ({ threads: x.n, tps: x.tps }));
  const threads = fastest(swept, now, fair).n;
  // without and with guesses, with the model's own samplers (decision 440): at temperature 0 the head's guesses are
  // taken more often than in a chat, so a count chosen there can be slower in use. The threads above stay greedy –
  // the same words each time, so only the count differs
  const sp = localSamplers(m);
  const at = { tryThreads: threads, temperature: sp.temperature, topK: sp.topK, topP: sp.topP, minP: sp.minP, repeatPenalty: sp.repeatPenalty };
  let where = ''; // the run without guesses says it
  let head = false; // is the model loaded with its head? It loads again when that changes
  // the MTP head, for a file that has one: 1 to 4 tokens guessed ahead (decision 346 – which is best depends on
  // the model and the phone); the fastest is kept when it is clearly faster than none
  const tried = await tryAll([0, ...(m.mtp ? draftCounts() : [])], 0, fair, async (n) => {
    // a run that only loads the model and reads the prompt, so that the counted one only writes: a few words are enough
    if (head !== n > 0) await run(n && 2, fair ? { ...at, maxOutput: 4 } : at);
    head = n > 0;
    const r = await run(n, at);
    // measured where it ran: a choice made on the CPU is not used on the GPU, nor the other way (decision 309 review) –
    // the model loads again with its head, perhaps elsewhere
    const on = ranOn(r.backend);
    where ||= on;
    // a helper the engine did not take (or a file not there) guessed nothing: a faster run then is noise (347 review)
    const out = on !== where || (n > 0 && !!m.helper && r.helper !== true);
    // guesses are nearly always right in a reply that repeats itself: its speed says nothing about a chat
    return { ...r, tps: written(r, n > 0), out };
  });
  const plain = tried[0];
  const guesses = tried.slice(1);
  const drafts = guesses.map((x) => ({ draft: x.n, tps: x.tps, accepted: x.accepted || 0, drafted: x.drafted || 0 }));
  const mtp = guesses.length ? topOf(guesses, fair) : plain;
  const best = fastest(tried, 0, fair).n;
  // the count is kept when the test chose it or the model already ran with a measured one; the phone's default (no
  // winner over it) is not written down, so the model does not load again for the same count
  const ran = firstOn !== 'cpu' ? m.gpuThreads : m.threads;
  const keep = where === firstOn && (threads !== Number(first.threads) || ran > 0);
  // what the engine found (decision 347): flash attention, the splits, the helper and why it was not used
  const found = {};
  for (const k of ['kv', 'fa', 'splits', 'helperWhy', 'cpuParts']) if (typeof mtp[k] === 'string' && mtp[k]) found[k] = mtp[k].slice(0, 160);
  // the NPU's sums it was measured with (decision 429)
  if (where === 'npu' && ['fast', 'exact'].includes(plain.npuMath)) found.npuMath = plain.npuMath;
  if (m.helper) found.helper = mtp.helper === true;
  // set to the GPU or the NPU, it ran on the CPU (decision 460): the engine's reason – too big for the memory free now,
  // or the device closed the app before – said with the numbers, not left to the badge
  const asked = accelOf(m);
  if (asked !== 'cpu' && where === 'cpu') found.fellBack = { from: asked, why: String(plain.backend || '').replace(/^cpu\s*\(([\s\S]*)\)$/, '$1').replace(/^cpu$/, '').slice(0, 300) };
  return { ...found, plain: plain.tps, mtp: m.mtp ? mtp.tps : 0, read, accepted: mtp.accepted || 0, drafted: mtp.drafted || 0, draft: best, backend: where, ...(sweep.length ? { sweep } : {}), ...(keep ? { threads } : {}), ...(drafts.length ? { drafts } : {}), ...(where !== 'cpu' && cpu ? { cpu } : {}) };
}
// off: the head runs 4 times a step whatever is asked for, and the rest is thrown away (GenOpts.draft_exact)
const guessExact = speedSwitch({ id: 'guess-count', group: 'models', name: 'Local models: guess only as many tokens ahead as asked for' });
// a speed test chose 1 with the switch on; off, the head runs 4 times for it: 2, the fewest it chose before
const aheadFor = (m) => (draftFor(m) === 1 && !guessExact() ? 2 : draftFor(m));
// (research/bench/fair-speed-test)
const fairTest = speedSwitch({ id: 'fair-speed-test', group: 'models', name: 'Speed test: run the settings twice, there and back, before choosing' });
// how many tokens ahead the speed test lets the MTP head guess (decision 346); the engine takes up to 4. 1 only where
// the head then runs once: before, it cost as much as 4
export const draftCounts = () => (guessExact() && fairTest() ? [1, 2, 3, 4] : [2, 3, 4]);
// a setting this much slower than the best on the way there is not run on the way back
const FAR = 0.85;
/**
 * Runs each setting there and back (4, 6, 8, 8, 6, 4 threads) and takes the mean of its two runs: a phone that gets warm
 * then slows all of them about alike, and one run counts for half. Once each when it is not `fair` – that is the old way.
 * `present` is the setting to beat. A run that did not count (0) spoils its setting, but not the present one.
 * → [{ n, tps, twice, …what the first run said }]
 */
async function tryAll(settings, present, fair, go) {
  const list = [];
  for (const n of settings) list.push({ n, ...(await go(n)) });
  if (!fair) return list;
  const top = Math.max(...list.map((x) => (x.out ? 0 : x.tps)));
  const again = list.filter((x) => x.n === present || (!x.out && x.tps > top * FAR)).reverse();
  if (again.length < 2) return list; // nothing comes near the present one
  for (const x of again) {
    const y = await go(x.n);
    const second = y.out ? 0 : y.tps;
    x.tps = x.tps && second ? (x.tps + second) / 2 : x.n === present ? x.tps || second : 0;
    for (const k of ['accepted', 'drafted']) x[k] = (x[k] || 0) + (y[k] || 0);
    x.twice = true;
  }
  return list;
}
/** The fastest of these; one that ran only once was too slow to run again, whatever the others did later. */
const topOf = (list, fair) => {
  const ran = fair && list.some((x) => x.twice) ? list.filter((x) => x.twice) : list;
  return ran.reduce((a, b) => (b.tps > a.tps ? b : a), ran[0]);
};
/** The setting to keep: the present one, unless another is clearly faster. */
function fastest(list, present, fair) {
  const own = list.find((x) => x.n === present);
  const others = list.filter((x) => x !== own);
  if (!others.length || (fair && !own.tps)) return own;
  const top = topOf(others, fair);
  return !top.out && top.tps > own.tps * 1.05 ? top : own;
}
const isBlank = (text) => typeof text === 'string' && !text.trim();
/** Does the end of a reply say the same piece 3 times or more, over at least half of the reply? */
export function onlyRepeats(text) {
  const t = String(text ?? '').trim().replace(/\s+/g, ' ');
  if (t.length < 24) return false;
  for (let p = 1; p <= (t.length + 1) / 3; p++) {
    let n = p;
    while (n < t.length && t[t.length - 1 - n] === t[t.length - 1 - n + p]) n++;
    if (n >= p * 3 - 1 && n >= t.length / 2) return true; // - 1: the last piece has no space after it
  }
  return false;
}

/** why: for the model log only (modellog.js). */
export const unloadLocal = async (why = 'unknown') => {
  letAppFirst(); // a picture, a file to delete, "Let it go": the app needs the memory now (decision 620)
  const letGo = () => {
    modelFreed('text', why);
    loadedEngine = '';
    loaded = null;
    clearTimeout(idleTimer);
    changed();
  };
  letGo();
  if (inLine || localBusy()) {
    // what writes and what waits was asked for before this: it goes first, else it would load beside the picture
    for (let l = null; l !== engineLine || localBusy(); ) {
      await (l = engineLine);
      if (localBusy()) await new Promise((r) => idle.push(r));
    }
    letGo();
  }
  await Promise.all([LocalLlm?.unload().catch(() => {}), Llama?.unload().catch(() => {})]);
};
/** A file in the models folder is being deleted: the model in memory goes only when it is one of its files (decision 685). */
export const unloadFile = async (file, why) => {
  if (!(await isOthers(file))) await unloadLocal(why);
};
/** What the engine of the model in memory says now, or null. */
const statusOf = (x) => Promise.resolve((x.engine === 'llama' ? Llama : LocalLlm)?.status?.()).catch(() => null);
/** Surely not of the model in memory? The engine must say that it holds the one this app thinks; else no. */
async function isOthers(file) {
  const was = loaded;
  if (!was || localBusy()) return false;
  const s = await statusOf(was);
  if (loaded !== was || localBusy() || !s?.loaded || s.busy || !loadedFiles.has(s.loaded)) return false;
  return ![...loadedFiles].some((f) => file.startsWith(f)); // (also what belongs to one: a part, a cache beside it)
}
/** A chat was deleted (decision 562): the memory the engine kept of chats goes with it. */
export const forgetKeptChats = () => Llama?.forgetKept?.()?.catch?.(() => {});
let beforeNative = null;
/** Called before a phone model runs (decision 293): the image engine lets go of its memory first. */
export const setBeforeNative = (fn) => (beforeNative = fn);

/**
 * A reply's thought goes to the reasoning panel, the rest is the answer (decision 300): <think>…</think>, and Gemma 4's
 * <|channel>thought…<channel|> (decision 341: it showed as text, markers and all). A tag split over two pieces is held
 * until it is whole; the engine starts the reply with <think> when the template opened it.
 */
const THOUGHT_TAGS = [
  ['<think>', '</think>'],
  ['<|channel>thought', '<channel|>'],
];
const STRAY = '<channel|>';
/** A reply's thoughts taken out, for text read whole (a chat's title, a picture's prompt). */
export const withoutThoughts = (t) => String(t).replace(/<think>[\s\S]*?(<\/think>|$)|<\|channel>thought[\s\S]*?(<channel\|>|$)/gi, '').replace(/<channel\|>/g, '');
export function thinkSplitter(onAnswer, onThought) {
  let buf = '';
  let close = ''; // the tag that ends the thought we are in ('' : not in one)
  let after = false; // just closed: the blank lines after the thought are not the answer
  let fresh = false; // just opened: the line break after the opening tag is not the thought
  const out = (t) => {
    if (!t) return;
    if (close) {
      if (fresh) {
        if (/^[ \t]*$/.test(t)) return; // the line break may come in a piece of its own, after spaces
        t = t.replace(/^[ \t]*\r?\n/, '');
        fresh = false;
        if (!t) return;
      }
      return onThought(t);
    }
    if (after) {
      t = t.replace(/^\s+/, '');
      if (!t) return;
      after = false;
    }
    onAnswer(t);
  };
  return {
    push(piece) {
      buf += piece;
      for (;;) {
        // in a thought: its own closing tag; outside: whichever opening tag comes first – or a closing "<channel|>" with
        // no opening, which llama.cpp's own Gemma 4 reader expects too: dropped (341 review)
        const tags = close ? [close] : [...THOUGHT_TAGS.map(([o]) => o), STRAY];
        let at = -1;
        let tag = '';
        for (const t of tags) {
          const i = buf.indexOf(t);
          if (i >= 0 && (at < 0 || i < at)) [at, tag] = [i, t];
        }
        if (at >= 0) {
          out(buf.slice(0, at));
          buf = buf.slice(at + tag.length);
          if (close || tag === STRAY) {
            close = '';
            after = true;
            fresh = false;
          } else {
            close = THOUGHT_TAGS.find(([o]) => o === tag)[1];
            fresh = true;
          }
          continue;
        }
        // keep a tail that could be the start of a tag
        let keep = 0;
        for (const t of tags)
          for (let k = Math.min(t.length - 1, buf.length); k > keep; k--)
            if (t.startsWith(buf.slice(-k))) {
              keep = k;
              break;
            }
        out(buf.slice(0, buf.length - keep));
        buf = buf.slice(buf.length - keep);
        return;
      }
    },
    flush() {
      out(buf);
      buf = '';
    },
  };
}
function thinkHandlers(h) {
  const s = thinkSplitter(
    (t) => h.onContent?.(t),
    (t) => h.onReasoning?.(t),
  );
  return {
    ...h,
    onContent: (t) => s.push(t),
    onReasoning: (t) => h.onReasoning?.(t), // LiteRT-LM gives its thought apart
    onDone: (r, x) => (s.flush(), h.onDone?.(r, x)),
  };
}

/** The reply's text streams without its tool call; at the end the call goes to onToolCalls, as from a server. */
function toolHandlers(h, names) {
  const f = toolCallFilter();
  return {
    ...h,
    onContent: (t) => {
      const show = f.push(t);
      if (show) h.onContent?.(show);
    },
    onDone: (reason, extra) => {
      // cut by its length inside a call: the call goes as it is, and the tool says its arguments were cut off
      const { text, calls } = parseToolCalls(f.text, names, { cut: reason === 'length' });
      if (calls.length && reason !== 'cancelled') {
        h.onToolCalls?.(calls);
        return h.onDone?.('tool_calls', extra);
      }
      const rest = f.rest(text);
      if (rest) h.onContent?.(rest);
      h.onDone?.(reason, extra);
    },
    onError: (e) => {
      // what was held back (a reply that started like a call) is not lost with the error
      const rest = f.rest(parseToolCalls(f.text, names).text);
      if (rest) h.onContent?.(rest);
      h.onError?.(e);
    },
  };
}

/** Told when a LiteRT-LM file would not load at the chat length set in its ⚙ (decision 307): the app goes back to its own. */
let onLengthRefused = () => {};
export const setOnLengthRefused = (fn) => (onLengthRefused = typeof fn === 'function' ? fn : () => {});

const sideOnLoaded = speedSwitch({ id: 'side-on-loaded', group: 'models', name: 'Titles and notes use the phone model that is already loaded', hint: 'Also memories, story notes, the tracker and the lorebook: the phone model that writes the chat writes them too, not the one you chose for them. Another model would take it out of memory, and the next reply would load it again. Off: always the model you chose.' });
// what the app asks for by itself around a chat. Not what you or an assistant asked of a model: a helper, the advisor, a
// translation, a rewrite – there the model matters
const BY_ITSELF = /-(title|memory|group|tracker|story|livinglore|goalcheck)$/;
const CHAT_KEEPS = 10 * 60000; // this long after its last reply a chat's model still counts as in use
/**
 * Who writes a title or a note in the place of `own` (decision 685): the model in memory that writes this same chat, with
 * the room for the answer that `own` would have. → { m, room } or null: `own`
 */
function standIn(args, own) {
  const id = String(args.sessionId || '');
  if (!own || args.outside || !loaded || loaded.id === own.id || !BY_ITSELF.test(id) || !sideOnLoaded()) return null;
  const chat = loaded.chats.get(id.replace(BY_ITSELF, ''));
  if (!chat || (!chat.now && Date.now() - chat.at >= CHAT_KEEPS)) return null;
  const messages = args.messages || [];
  if (messages.some((x) => Array.isArray(x?.content) && x.content.some((p) => p?.type !== 'text'))) return null; // a picture
  const m = textModelById(loaded.id) && tuned(textModelById(loaded.id));
  if (!m) return null;
  const chosen = tuned(own);
  const room = Math.floor(answerRoom(chosen, localSamplers(chosen, undefined, args.samplers)));
  // what it reads and the answer together (3 characters to a token, as the app counts everywhere)
  const chars = messages.reduce((n, x) => n + (Array.isArray(x?.content) ? x.content.reduce((k, p) => k + (p.text || '').length, 0) : String(x?.content || '').length), 0);
  if (room > m.ctx / 2 || chars / 3 + room > m.ctx) return null;
  return tooLongFor(m, { ...args, samplers: { ...args.samplers, max_tokens: room } }) ? null : { m, room };
}

/** Same shape as streamChat's handlers: onContent, onDone, onError. Returns { cancel }. */
export function streamLocal(args, handlers, tried) {
  const own = textModelById(args.model);
  const was = standIn(args, own) && loaded;
  if (!was) return streamOn(args, handlers, tried);
  let cancelled = false;
  let run = null;
  const chosen = () => (run = streamOn(args, handlers, tried));
  // the engine says whether it is still there: Android may have taken it, or it never loaded
  statusOf(was).then((s) => {
    if (cancelled) return handlers.onDone?.('cancelled', {});
    const by = loaded === was ? standIn(args, own) : null;
    if (!by || s?.loaded !== fileName(by.m)) return chosen();
    // its text is handed over at its end: nobody watches these being written, and one it could not finish (cut at its
    // length, an error) is not used – the model chosen for it is asked, once
    let text = '';
    run = streamOn(
      { ...args, model: modelIdOf(by.m), samplers: { ...args.samplers, max_tokens: by.room }, whole: true, instead: own.name },
      {
        ...handlers,
        onContent: (t) => (text += t),
        onDone: (why, x) => {
          if (why === 'length' && !cancelled) return void chosen();
          if (text) handlers.onContent?.(text);
          handlers.onDone?.(why, x);
        },
        onError: (e) => (cancelled ? handlers.onError?.(e) : chosen()),
      },
      tried,
    );
  });
  return {
    cancel() {
      cancelled = true;
      run?.cancel();
    },
  };
}
function streamOn(args, handlers, tried) {
  // outside: from a program in the app's Linux (decision 620, localapi.js) – it stops when the app needs the model
  const { model, temperature, sessionId, samplers, tools, reasoningEffort, roleplay, outside, whole, instead } = args; // whole: a text too long is an error, not cut
  let { messages } = args;
  const found = textModelById(model);
  const native = found && tuned(found);
  // a longer chat than the LiteRT-LM file's own: tried, and if the model does not load at it, asked again at its own
  // length – the setting goes back, and that length is not offered again (decision 307)
  if (tried !== true && native && native.engine !== 'llama' && native.ctx > found.ctx) {
    let said = false;
    let cancelled = false;
    let run = null;
    const first = (fn) => (...a) => ((said = true), fn?.(...a));
    const h = {
      ...handlers,
      onContent: first(handlers.onContent),
      onReasoning: first(handlers.onReasoning),
      onError: (e) => {
        // only "it did not load" (the native side says so) – a missing file, the image engine busy or a failed turn
        // are not about the length
        if (said || cancelled || !e?.load) return handlers.onError?.(e);
        onLengthRefused(found, native.ctx, e);
        run = streamOn(args, handlers, true);
      },
    };
    run = streamOn(args, h, true);
    return {
      cancel() {
        cancelled = true;
        run?.cancel();
      },
    };
  }
  // thinking (decision 300): only when the chat asks, never for a title or a note
  const thinking = reasoningEffort === 'on' && !isSideRequest(sessionId);
  // tools (decision 299): listed in the instructions, the calls read out of the reply
  const offered = native && tools?.length && !isSideRequest(sessionId);
  if (offered) handlers = toolHandlers(handlers, new Set(tools.map((d) => d.function.name)));
  // the chat's tool steps go as text even when this request has no tools (a continuation, a title)
  if (native && (offered || hasToolTurns(messages))) messages = withTools(messages, offered ? tools : null, native.ctx);
  // a phone model's thought markers are never shown as text, also with thinking off (341 review)
  if (thinking || native) handlers = thinkHandlers(handlers);
  if (native?.engine === 'llama') return streamLlama(native, { messages, temperature, sessionId, samplers, thinking, outside, whole, instead, roleplay: !!roleplay && !offered && !isSideRequest(sessionId) }, handlers); // a tool call must be written exactly: DRY and XTC stay off beside tools (decision 612)
  if (native) return streamNative(native, { messages, temperature, sessionId, samplers, thinking, outside, instead }, handlers);
  // a phone model this app no longer knows (removed, the old in-browser one, or its entry not read yet)
  queueMicrotask(() => handlers.onError?.(new Error('This on-device model is not on this phone any more – pick another in the model list')));
  return { cancel() {} };
}
