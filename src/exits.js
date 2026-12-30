// Why the app stopped (decision 406): "the app crashes" can be Android closing it for memory, a real crash, Android
// closing it for not answering, or only its screen (the WebView) ending – each wants another fix. Android keeps a
// record of each ended process; the screen's WebView ending is noted by MainActivity. At start the ones not seen yet go
// into the error log. Pure: engine.js asks the phone and logs.

// ApplicationExitInfo reasons. Left out: ones you or an update did (exit, stop, swipe away, install).
const QUIET = new Set([1, 10, 11, 15, 16]);
const LEVEL = (i) => (i <= 100 ? 'in front' : i <= 125 ? 'in the background, with its notification' : i <= 230 ? 'visible or playing' : i <= 300 ? 'working in the background' : 'in the background');
const mb = (kb) => (kb > 0 ? (kb >= 1048576 ? `${(kb / 1048576).toFixed(1)} GB` : `${Math.round(kb / 1024)} MB`) : '');

// Android 17's limit on the memory of one app: a reason of its own since 17 QPR2, before that OTHER with these words
const overLimit = (e) => e.reason === 17 || (e.reason === 13 && /MemoryLimiter/i.test(String(e.desc || '')));
/** What helps against it, only what fits: how it ran, and the on-device model there, when one was (its record, or null). */
function less(e, l) {
  let s = '';
  // an app on the screen (100, or 200 behind a dialog) has the higher limit
  if (e.importance > 100 && e.importance !== 200) s += ' Android allows an app less memory while it is not on the screen.';
  if (l) s += ' A smaller on-device model needs less.';
  if (l?.phase === 'in memory') s += ' Models › Keep a model loaded after its reply can let it go sooner.';
  return s;
}

function why(e) {
  if (overLimit(e)) return 'Android closed it because it used more memory than Android allows one app';
  switch (e.reason) {
    case 3:
      return 'Android closed it to free memory';
    case 2:
      return e.status === 9 ? 'it was killed (signal 9) – on many phones that is Android freeing memory' : `it was killed (signal ${e.status})`;
    case 4:
      return 'it crashed';
    case 5:
      return 'it crashed in native code';
    case 6:
      return 'it was not answering (ANR), and Android closed it';
    case 9:
      return 'Android closed it for using too much CPU or memory';
    case 12:
      return 'a process it depends on ended';
    case 14:
      return 'Android froze it and then closed it';
    default:
      return 'it stopped (Android gave no reason)';
  }
}

/**
 * A Java stack trace in a line (decision 411): what was thrown (the first cause, and the root one under it), and where –
 * the app's own frames first, the package name left off. → { what, where }
 */
export function traceLine(trace) {
  const lines = String(trace || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const first = lines[0] || 'an error';
  const causes = lines.filter((l) => l.startsWith('Caused by: '));
  const root = causes.length ? causes[causes.length - 1].slice(11) : '';
  const what = (root && root !== first ? `${first} – caused by ${root}` : first).slice(0, 400);
  const frames = lines.filter((l) => l.startsWith('at ')).map((l) => l.slice(3));
  const own = frames.filter((f) => f.startsWith('dev.chronicle.app.'));
  const pick = (own.length ? own.slice(0, 4) : frames.slice(0, 3)).map((f) => f.replace(/^dev\.chronicle\.app\./, ''));
  return { what, where: [...new Set(pick)].join(' ← ') };
}

/**
 * What the on-device model was doing when that process ended (decision 433), from LlamaPlugin's record:
 * { pid, model, where: "gpu (…)" | "npu (…)" | "cpu…" | "gpu" (while loading), phase, since, said, aborted }.
 * → { model, what, text } or null
 */
export function llamaDoing(l, e) {
  if (!l?.model) return null;
  const where = /^gpu/.test(l.where) ? 'GPU' : /^npu/.test(l.where) ? 'NPU' : 'CPU';
  const what = { loading: `loading onto the ${where}`, reading: `reading the chat on the ${where}`, writing: `writing its reply on the ${where}`, hearing: `turning speech into text on the ${where}`, 'in memory': `in memory on the ${where}, not working` }[l.phase];
  if (!what) return null;
  const secs = l.phase !== 'in memory' && l.since > 0 && e.at > l.since ? Math.round((e.at - l.since) / 1000) : 0;
  const long = secs ? ` (for ${secs < 120 ? `${secs} s` : `${Math.round(secs / 60)} min`})` : '';
  // llama.cpp's last words: its abort, or its last error when the engine itself crashed
  const said = String(l.said || '').trim();
  const words = said && (l.aborted || e.reason === 5) ? ` llama.cpp said: ${said.slice(0, 300)}` : '';
  const model = String(l.model).slice(0, 120);
  return { model, what: what + long, text: ` The on-device model ${model} was ${what}${long}.${words}` };
}

/** Android's record of a native crash (Tombstone.java's lines) in one line: what ended it, and the calls, the app's first. */
export function nativeWhere(s) {
  const lines = String(s || '').split('\n');
  if (!lines[0].trim()) return '';
  const frames = lines.filter((l) => /^ {2}#\d+ /.test(l)).map((l) => l.trim().replace(/^#\d+ /, ''));
  const told = frames.filter((f) => !/^libc\.so /.test(f)).slice(0, 5);
  return `${lines[0].trim()}${told.length ? ` – ${told.join(' ← ')}` : ''}`.slice(0, 900);
}

const gb = (m) => (m >= 1024 ? `${(m / 1024).toFixed(1)} GB` : `${Math.round(m)} MB`);
/**
 * What the image engine was doing when that process ended (decision 487), from DreamState's record: { pid, model, kind,
 * w, h, loras, phase: starting | drawing | loaded | ended, step, total, availMb, minAvailMb, totalMb }. → { what, text }
 * or null
 */
export function dreamDoing(d) {
  if (!d?.model || !['starting', 'drawing', 'loaded'].includes(d.phase)) return null;
  const model = String(d.model).slice(0, 80);
  const size = d.w > 0 && d.h > 0 ? ` at ${d.w} × ${d.h}` : '';
  const loras = d.loras > 0 ? `, with ${d.loras} LoRA${d.loras === 1 ? '' : 's'}` : '';
  const what =
    d.phase === 'starting'
      ? `loading the image model ${model}${size}`
      : d.phase === 'drawing'
        ? `drawing with ${model}${size}${d.total > 0 ? ` (step ${d.step || 0} of ${d.total})` : ''}${loras}`
        : `keeping ${model} loaded between pictures`;
  const mem =
    d.availMb > 0
      ? d.phase === 'loaded'
        ? ''
        : ` The phone had ${gb(d.availMb)} free${d.totalMb > 0 ? ` of ${gb(d.totalMb)}` : ''} when it began${d.minAvailMb >= 0 && d.minAvailMb < d.availMb ? `, and ${gb(d.minAvailMb)} at the least while it worked` : ''}.`
      : '';
  return { what, text: ` The image engine was ${what}.${mem}` };
}

/** The app's own newest end in Android's record, whatever it was: { at, why } or null (for the model log). */
export function lastEnd(r) {
  const own = (Array.isArray(r?.exits) ? r.exits : []).filter((e) => e?.at > 0 && !String(e.process || '').includes(':'));
  const e = own.sort((a, b) => b.at - a.at)[0];
  if (!e) return null;
  const quiet = { 1: 'it ended itself', 10: 'you closed it', 11: 'you or Android stopped it', 15: 'its package was changed', 16: 'it was updated' };
  return { at: e.at, why: quiet[e.reason] || why(e) };
}

const ALSO = 15000; // Android's record of the crash comes a moment after the app noted its trace

/**
 * r: the phone's answer { exits: [{ at, reason, status, importance, pssKb, rssKb, process, desc, pid }], screen: "ms kind\n…",
 * java: [{ at, thread, process, caught, trace }], llama: [llamaDoing's record] }. seen: the newest time already logged. → { notes: [text], seen, told: [short text to show at once] }
 */
export function exitNotes(r, seen = 0, fmt = (t) => new Date(t).toLocaleString()) {
  const items = [];
  const llama = Array.isArray(r?.llama) ? r.llama : [];
  const dream = Array.isArray(r?.dream) ? r.dream : [];
  const told = [];
  const java = (Array.isArray(r?.java) ? r.java : []).filter((j) => j && j.at > seen).sort((a, b) => a.at - b.at);
  const used = new Set();
  const cause = (j) => {
    const t = traceLine(j.trace);
    const on = [j.thread && `thread ${j.thread}`, j.process && String(j.process).includes(':') && `process ${j.process}`].filter(Boolean).join(', ');
    return `${t.what}${on ? ` (${on})` : ''}${t.where ? ` at ${t.where}` : ''}`;
  };
  for (const e of r?.exits || []) {
    if (!(e.at > seen) || QUIET.has(e.reason)) continue;
    // decision 562: speech on the GPU has a process of its own; Android closing it when idle is nothing to report, and
    // when it does fail the app stayed open
    const hear = /:hear$/.test(String(e.process || ''));
    if (hear && !(e.reason === 4 || e.reason === 5 || e.reason === 6 || (e.reason === 2 && e.status !== 9))) continue;
    const mem = mb(e.rssKb || e.pssKb);
    const desc = String(e.desc || '').trim();
    const proc = e.process && String(e.process).includes(':') ? ` (its ${e.process} process)` : '';
    // the trace the app noted just before this crash
    const j = e.reason === 4 ? java.find((x) => !x.caught && !used.has(x) && x.at <= e.at + 1000 && e.at - x.at <= ALSO) : null;
    if (j) used.add(j);
    // decision 433: what the on-device model was doing in that process
    const l = e.pid > 0 ? llama.find((x) => x?.pid === e.pid) : null;
    const doing = l ? llamaDoing(l, e) : null;
    // decision 487: what the image engine was doing in that process
    const d = e.pid > 0 ? dream.find((x) => x?.pid === e.pid) : null;
    const drawing = d ? dreamDoing(d) : null;
    const text = `${hear ? "Chronicle's speech helper on the GPU stopped (the app stayed open)" : 'Chronicle stopped'} at ${fmt(e.at)}${proc}: ${why(e)}${e.importance ? `. It was ${LEVEL(e.importance)}` : ''}${mem ? ` and held ${mem}` : ''}.${desc ? ` Android: ${desc.slice(0, 200)}` : ''}${j ? `${desc ? '.' : ''} Cause: ${cause(j)}` : ''}`;
    // decision 562: where a native crash was – its signal or abort, and the calls that were running
    const at = e.reason === 5 ? nativeWhere(e.native) : '';
    let full = doing ? text.replace(/\.?$/, '.') + doing.text : text;
    if (drawing) full = full.replace(/\.?$/, '.') + drawing.text;
    if (at) full = `${full.replace(/\.?$/, '.')} Where: ${at}.`;
    if (overLimit(e)) full = full.replace(/\.?$/, '.') + less(e, doing && l);
    items.push({ at: e.at, text: full });
    if (drawing && d.phase !== 'loaded') told.push(`Chronicle closed while the image engine was ${drawing.what}: ${why(e)}.${drawing.text.replace(/^ The image engine was [^.]*\./, '')} More in the error log.`);
    // said at once too: a reply that ended with the app is otherwise only in the error log
    if (doing && !hear && l.phase !== 'in memory') told.push(`Chronicle closed while ${doing.model} was ${doing.what}: ${why(e)}${mem ? ` (the app held ${mem})` : ''}. More in the error log.`);
  }
  for (const j of java) {
    if (used.has(j)) continue;
    items.push({
      at: j.at,
      text: j.caught
        ? `A call into Chronicle's Android side failed at ${fmt(j.at)}, and was stopped before it could close the app: ${cause(j)}. What waited for it may not have finished – try it again.`
        : `Chronicle crashed at ${fmt(j.at)}: ${cause(j)}`,
    });
  }
  for (const line of String(r?.screen || '').split('\n')) {
    // (decision 487: and what the image engine was doing then, when it was: "… dream <its record as JSON>")
    const m = /^(\d+) (crashed|memory)(?: dream (\{.*\}))?$/.exec(line.trim());
    if (!m || !(Number(m[1]) > seen)) continue;
    const at = Number(m[1]);
    let d = null;
    try {
      d = m[3] ? dreamDoing(JSON.parse(m[3])) : null;
    } catch {
      /* a damaged note: the line without it */
    }
    items.push({ at, text: `Chronicle's screen (its WebView) ${m[2] === 'memory' ? 'was ended by Android to free memory' : 'crashed'} at ${fmt(at)}, and was started again.${d ? d.text : ''}` });
  }
  items.sort((a, b) => a.at - b.at);
  return { notes: items.map((i) => i.text), seen: Math.max(seen, ...items.map((i) => i.at)), told };
}
