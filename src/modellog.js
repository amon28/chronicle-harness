// When a model on this phone was loaded or let go, and why – to find loads that were not needed. Only a record: nothing
// here decides when a model loads, and nothing here can throw into the code that does. The models' names, the reasons
// and the times, never a prompt, a chat's title or its text. Shown in Settings › Data › Error log › "Local models".
// Kept as the error log is (localStorage, written a moment after a change), the newest 200.
const KEY = 'ocm.modellog';
export const MODEL_MAX = 200;
/** What holds a model: one of each at a time. */
export const MODEL_KINDS = { text: 'Text', picture: 'Pictures', speech: 'Speech', voice: 'Voice', memory: 'Smart memory' };

// an entry: { at, kind, what: 'load' | 'free' | 'fail' | 'keep', model, why, where?, because?, parts?, ms?, free?, open?, swap?, closed?, n? }
// keep: it stayed when Android put the app in the background (KeepLoaded.java); between its load and its let-go
// open: asked for, and nothing has said yet how it went
let mem = null;
let timer = null;
let now = {}; // kind → the 'load' entry of the model in memory, as far as the app knows
let seenGone = {}; // kind → the time of the last let-go the phone told of
let seenKept = {}; // the same for the last time it stayed
const listeners = new Set();
const started = () => Math.round(globalThis.performance?.timeOrigin || 0) || Date.now();

function list() {
  if (mem) return mem;
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) || '[]');
    mem = Array.isArray(v) ? v.filter((e) => e && MODEL_KINDS[e.kind] && e.at > 0) : [];
  } catch {
    mem = [];
  }
  // what was in memory when the app was last open went with it
  for (const kind of Object.keys(MODEL_KINDS)) {
    const e = mem.findLast((x) => x.kind === kind && x.what !== 'keep');
    if (e?.what !== 'load') continue;
    mem.push({ at: Math.max(started(), e.at), kind, what: 'free', model: e.model, why: `the app was closed or ended${e.open ? ' before its first answer was there' : ''}`, closed: true });
    delete e.open;
  }
  return mem;
}
function changed() {
  const l = list();
  if (l.some((e, i) => i && e.at < l[i - 1].at)) l.sort((a, b) => a.at - b.at);
  if (l.length > MODEL_MAX) l.splice(0, l.length - MODEL_MAX);
  clearTimeout(timer);
  timer = setTimeout(flushModelLog, 400);
  for (const fn of listeners) fn();
}
/** Written now (also on the way to the background). */
export function flushModelLog() {
  clearTimeout(timer);
  if (!mem) return;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(mem));
  } catch {
    /* storage full: the log stays in memory only */
  }
}
/** The load goes on whatever happens in here. */
const safe =
  (fn) =>
  (...a) => {
    try {
      return fn(...a);
    } catch {
      return null;
    }
  };

/** An engine's words, short and on one line, a file without its folders. */
const words = (s, n = 200) => String(s ?? '').replace(/(?:\/[^/\s:'"]+)+\/(?=[^/\s])/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const placeOf = (b) => words(b, 120).replace(/ \(llama\.cpp\)$/, '');
const put = (e) => {
  for (const k of Object.keys(e)) if (e[k] === '' || e[k] == null) delete e[k]; // shorter in storage
  list().push(e);
  return e;
};

/** The model of this kind was let go; nothing when none was in memory. */
export const modelFreed = safe((kind, why, at = Date.now()) => {
  const e = now[kind];
  if (!e) return;
  now[kind] = null;
  delete e.open;
  put({ at, kind, what: 'free', model: e.model, why: words(why) || 'unknown' });
  changed();
});

/**
 * A request is about to use a model. When it is not the one in memory, its load is written down at once: an app that ends
 * meanwhile leaves that. → what modelAnswered() needs
 * o: { kind, model, why, free?: bytes of memory free, when known }
 */
export const modelAsked = safe(({ kind, model, why, free }) => {
  const t = { kind, model: words(model, 100) || 'unknown', why: words(why) || 'unknown', free };
  list();
  const was = now[kind];
  if (was?.model === t.model) return t;
  const at = Date.now();
  t.was = was;
  if (was) delete was.open;
  if (was) t.swap = put({ at, kind, what: 'free', model: was.model, why: `${t.model} was needed (${t.why})`, swap: true });
  t.entry = now[kind] = put({ at, kind, what: 'load', model: t.model, why: t.why, free, open: true });
  changed();
  return t;
});

/**
 * What the engine said of the request (its "done" or "error" event), or { error } alone.
 * e.loadLog: { at, because, ms } the load it needed (no ms: it failed), {} when the model was there already.
 * e.gone: { at, name, why } the last time the phone's side let its model go by itself. e.kept: phoneKept.
 */
export const modelAnswered = safe((t, e = {}, error = '') => {
  if (!t) return;
  const { kind } = t;
  const l = e.loadLog;
  const at = Number(l?.at) || 0;
  phoneKept(kind, e.kept);
  phoneFreed(kind, e.gone, t);
  if (l && !at) {
    // no load was needed, or it was stopped before one
    if (t.entry) {
      mem = list().filter((x) => x !== t.entry && x !== t.swap);
      if (now[kind] === t.entry) now[kind] = e.stopped === 'cancelled' || error ? t.was || null : { ...t.entry, open: undefined };
      delete t.entry;
      changed();
    }
    return;
  }
  // the same model loaded again: only the phone knew
  if (!t.entry && at) {
    const here = now[kind]?.model === t.model;
    t.entry = put({ at, kind, what: 'load', model: t.model, why: t.why, free: t.free, because: words(l.because) || (here ? 'it was no longer in memory, nobody said why (unknown)' : '') });
    // (not when it was let go again meanwhile)
    if (!list().some((x) => x.kind === kind && x.what === 'free' && x.at > at)) now[kind] = t.entry;
  }
  const n = t.entry;
  if (!n) return;
  delete n.open;
  if (at) {
    n.at = at;
    if (t.swap?.swap) t.swap.at = at; // the engine lets the one before go only now: it may have waited its turn
  }
  if (l?.ms >= 0) n.ms = Math.round(l.ms);
  const place = placeOf(e.backend);
  if (place) n.where = place;
  const parts = [e.helper === true && 'its helper model', e.pictures > 0 && 'its vision file'].filter(Boolean).join(' and ');
  if (parts) n.parts = parts;
  if (l ? !(l.ms >= 0) : error) {
    n.what = 'fail';
    n.said = words(error) || 'unknown';
    if (now[kind] === n) now[kind] = null;
    // tried again and again (Smart memory while offline: every 30 s): the last one stays, with how often
    const old = list().findLast((x) => x !== n && x.kind === kind);
    if (old?.what === 'fail' && old.model === n.model && old.said === n.said) {
      n.n = (old.n || 1) + 1;
      mem = list().filter((x) => x !== old);
    }
  }
  delete t.entry; // a second answer changes nothing
  changed();
});

/** The model asked for is there, where the page itself has to take the time. e: { backend } */
export const modelReady = safe((t, e = {}) => t?.entry && modelAnswered(t, { ...e, loadLog: { at: t.entry.at, ms: Date.now() - t.entry.at } }));
/** The name of the model of this kind that is in memory, as far as this log knows, or ''. */
export const modelIn = (kind) => now[kind]?.model || '';

/** The model stayed in memory when Android put the app in the background: { at, free: bytes of memory free }. */
export const phoneKept = safe((kind, kept) => {
  const at = Number(kept?.at) || 0;
  if (!at || at <= (seenKept[kind] || started())) return;
  seenKept[kind] = at;
  const l = list();
  const load = l.findLast((x) => x.kind === kind && x.what === 'load' && x.at <= at);
  if (!load) return;
  // each time you leave the app: the last one stays, with how often
  const old = l.findLast((x) => x.kind === kind && x.at <= at);
  if (old.what === 'keep') mem = l.filter((x) => x !== old);
  put({ at, kind, what: 'keep', model: load.model, free: kept.free, n: old.what === 'keep' ? (old.n || 1) + 1 : null });
  changed();
});

/** The phone's side let a model go by itself (Android wanted the memory): told with the next thing it says. t: the request it came with. */
export const phoneFreed = safe((kind, gone, t = null) => {
  const at = Number(gone?.at) || 0;
  if (!at || at <= (seenGone[kind] || started())) return;
  seenGone[kind] = at;
  list();
  const why = words(gone.why) || 'unknown';
  // a model asked for since: the one before it had gone already, not because of it
  if (t?.swap && at <= t.swap.at) {
    t.swap.at = at;
    t.swap.why = why;
    delete t.swap.swap;
  } else if (now[kind] && now[kind].at <= at) modelFreed(kind, why, at);
  else {
    // the app let it go too, a little later, not knowing that it was gone (its idle timer, another engine's turn)
    const l = list();
    const i = l.findLastIndex((x) => x.kind === kind && x.what === 'load' && x.at <= at);
    const e = i < 0 ? null : l.slice(i + 1).find((x) => x.kind === kind && x.what === 'free');
    if (!e || e.at <= at || e.closed || e.model !== l[i].model) return;
    e.at = at;
    e.why = why;
    delete e.swap;
  }
  changed();
});

/** Why the app itself ended, from Android's record { at, why }: what was in memory then was let go by that. */
export const appEnded = safe((end) => {
  if (!end?.at) return;
  const l = list();
  let hit = false;
  for (const e of l) {
    if (!e.closed || end.at > e.at) continue;
    const load = l.findLast((x) => x !== e && x.kind === e.kind && x.at <= e.at && x.what === 'load');
    if (load && end.at < load.at) continue;
    e.at = end.at;
    e.why += `: ${words(end.why)}`;
    delete e.closed;
    hit = true;
  }
  if (hit) changed();
});

// ---------- why a text model is asked ----------
const SIDE_WORDS = { title: 'a chat’s title', memory: 'a memory note', compact: 'shortening a long chat', btw: 'a side question', group: 'who speaks next', tracker: 'the roleplay tracker', suggest: 'suggested replies', recap: 'a recap', translate: 'a translation', mod: 'a mod' };
/** The request by its session's name (localllm.js isSideRequest) – the name's kind, never the chat's own id. side: the kind it matched, '' for none */
export function requestWhy(sessionId, { side = '', outside = false } = {}) {
  const id = String(sessionId || '');
  if (outside) return 'a program in Linux asked';
  if (side) {
    const k = side.replace(/^mod-.*/, 'mod').replace(/-\d+$/, '');
    return `side request: ${SIDE_WORDS[k] || k}`;
  }
  if (!id) return 'unknown (a request without a name)';
  if (id.startsWith('talk-')) return 'the interpreter';
  if (id.startsWith('captions-')) return 'live captions, a translation';
  if (id.startsWith('rptest-')) return 'the roleplay test';
  if (id.endsWith('-council')) return 'the council';
  return 'a chat reply';
}

// ---------- reading it ----------
export const onModelLog = (fn) => (listeners.add(fn), () => listeners.delete(fn));
export function clearModelLog() {
  mem = [];
  flushModelLog();
  for (const fn of listeners) fn();
}
const span = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60000 ? `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} h`);
/** Newest first: [{ at, kind, what, text }], with what only the order tells: how long a model was in memory, how soon it came back. */
export function readModelLog() {
  const last = {}; // kind → the entry before, for how long it stayed
  const freed = {}; // kind + model → when it was let go
  return list()
    .map((e) => {
      const key = `${e.kind} ${e.model}`;
      const bits = [];
      if (e.what === 'keep') bits.push('in the background', `${(e.free / 1024 ** 3).toFixed(1)} GB free`, ...(e.n > 1 ? [`${e.n} times, this was the last`] : []));
      else if (e.what === 'free') {
        const from = last[e.kind];
        if (from?.what === 'load' && from.model === e.model && !e.closed) bits.push(`was in memory for ${span(Math.max(0, e.at - from.at))}`);
        bits.push(`why: ${e.why}`);
        freed[key] = e.at;
      } else {
        if (e.where) bits.push(`on ${e.where}`);
        if (e.parts) bits.push(`with ${e.parts}`);
        if (e.ms >= 0) bits.push(`took ${span(e.ms)}`);
        else if (e.open) bits.push('not finished yet');
        if (e.free > 0) bits.push(`${(e.free / 1024 ** 3).toFixed(1)} GB free before`);
        bits.push(`for: ${e.why}`);
        if (e.because) bits.push(`loaded again because: ${e.because}`);
        if (freed[key]) bits.push(`${span(Math.max(0, e.at - freed[key]))} after it was let go`);
        if (e.what === 'fail') bits.push(`error: ${e.said}${e.n > 1 ? ` (${e.n} times in a row)` : ''}`);
        delete freed[key];
      }
      if (e.what !== 'keep') last[e.kind] = e;
      return { at: e.at, kind: e.kind, what: { load: 'loaded', free: 'let go', fail: 'did not load', keep: 'kept' }[e.what], text: `${e.model} · ${bits.join(' · ')}` };
    })
    .reverse();
}
/** As text, one line each, newest first. */
export function formatModelLog(entries = readModelLog()) {
  const d = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 19);
  return entries.map((e) => `${d(e.at)}  ${MODEL_KINDS[e.kind].padEnd(12)} ${e.what.padEnd(12)} ${e.text}`).join('\n');
}

/** For tests: as after a start of the app. */
export const _resetModelLogForTest = () => {
  clearTimeout(timer);
  mem = null;
  now = {};
  seenGone = {};
  seenKept = {};
};
