// 💬 Live captions (decision 651): the page that starts them and shows what was heard. The box over the other apps is
// Android's own window (CaptionService.java); closing this page does not end them. The translation (decision 652) is made
// here, by any model the app can call, line by line as the service writes them; the background protection keeps the page
// awake for it while another app is in front.
import { streamChat } from '../api.js';
import { ASR_LANGUAGES, ASR_MODELS, TRANSLATE_TO } from '../asr.js';
import {
  addCaptionTile, allowOverlay, canCaption, captionFigures, captionLines, captionMessages, captionModel, captionModels, captionRecord, captionsAsked, captionsBack, captionsKept, captionState, captionStatus, captionText, cleanCaption, nextCaption, onCaptions,
  putTranslation, quickEffort, rememberCaptions, sameTongue, setTranslation, startCaptions, stopCaptions, translationFigures,
} from '../captions.js';
import { isLocalModel } from '../localllm.js';
import { modelAsked, modelFreed, modelReady } from '../modellog.js';
import { canCallModel } from '../models.js';
import { transcripts } from '../store.js';
import { chooseOne, confirmSheet } from './choose.js';
import { openSheet } from './chatlist.js';
import { $, copyText, effortOptions, el, hooks, pref, state, toast, uid } from './core.js';
import { setPref } from './extras.js';
import { fillTranslateModels } from './transcribe-ui.js';

let now = null; // the service's status
let lines = [];
let listening = false;
let busy = false; // Android's questions are open

const installed = () => captionModels(ASR_MODELS).filter((m) => hooks.localInstalled?.(m));
const model = () => captionModel(installed(), $('#cap-model').value || pref('capModel'), pref('capLang'));
const running = () => !!now && now.phase !== 'off' && now.phase !== undefined;
const seen = () => $('#cap-sheet').classList.contains('open');

/** How they start, from the page and from the tile. */
const choices = () => ({ folder: model()?.file || '', language: pref('capLang') || '', drafts: pref('capDrafts') !== false, mode: boxMode(), keep: !!pref('capSave') });
const remember = () => canCaption() && rememberCaptions(choices()).catch(() => {});

// ---------- the text, when you want it kept (decision 654) ----------
const SAVE_MS = 20000; // while they run: what is lost when Android closes the app
let kept = new Map(); // line number → line: all of this run, also those too old for the page
let saver = null;
const saving = () => canCaption() && !!pref('capSave') && !!now?.began && !now.kept;
hooks.captionsSaving = () => (running() && now?.began ? `cap-${now.began}` : '');
async function save() {
  clearTimeout(saver);
  saver = null;
  if (!saving()) return;
  const done = !running();
  const r = captionRecord({ began: now.began, heard: now.heard, lines: kept.values(), tr, older, to: target(), trModel: trModel(), model: model()?.id, done });
  try {
    if (r) await transcripts.put(r);
    if (!done) return;
    now.kept = true;
    await captionsKept(now.began);
    hooks.transcriptsChanged?.();
  } catch (e) {
    toast(`The captions’ text could not be saved: ${e?.message || e}`, 5000);
  }
}
/** After each reading of the lines: at once when they have ended. */
function saveSoon() {
  if (!saving()) return;
  if (!running()) save();
  else saver ??= setTimeout(save, SAVE_MS);
}
/** Another run: what was heard and translated before is not its. */
function fresh() {
  lines = [];
  kept = new Map();
  clearTimeout(saver);
  saver = null;
  forget();
  older = new Map();
  problem = '';
}
/** The service's status. Another run began, perhaps from the tile: this page starts anew. */
// for the model log: the speech model of the live captions, loaded and let go by their service
let capLoad = null;
function noteModel(s) {
  if (!s.phase || s.phase === 'off') {
    if (capLoad) modelFreed('speech', s.ended ? `the live captions ended: ${s.ended}` : 'the live captions were stopped');
    capLoad = null;
  } else {
    capLoad ||= modelAsked({ kind: 'speech', model: model()?.name, why: 'live captions' });
    if (s.phase === 'on') modelReady(capLoad);
  }
}
function take(s) {
  if (!s) return;
  noteModel(s);
  if (now && s.began !== now.began) {
    fresh();
    hooks.readStop?.(); // a chat being read aloud would be written too
  }
  now = s;
}

// ---------- the translation ----------
const target = () => pref('capTo') || '';
const trModel = () => pref('capTrModel') || pref('asrTrModel') || state.settings.model;
const boxMode = () => (!target() ? 0 : pref('capBoth') ? 2 : 1);
const translating = () => running() && !!target();
const SLOW_MS = 20000; // a line nobody waits for any more
let tr = new Map(); // line number → { of, out, to: the language, model }
let older = new Map(); // the same, from before the language was switched off or changed: for the kept text alone
let asked = new Map(); // line number → { handle, done } being translated
let took = []; // ms of the last ones
let fails = 0;
let waitUntil = 0;
let plain = new Set(); // models that refused the thinking level: asked without one
let problem = '';

function say(p) {
  if (p === problem) return;
  problem = p;
  setTranslation({ mode: boxMode(), problem, keep: !!pref('capSave') }).catch(() => {});
}
/** Nothing that was asked counts any more: a new run, another language or model, the end. */
function dropAsked() {
  for (const a of asked.values()) a.drop();
  asked = new Map();
  fails = waitUntil = 0;
}
function forget() {
  dropAsked();
  for (const [n, t] of tr) {
    if (!t.to || !t.out) continue;
    older.delete(n); // the newest last
    older.set(n, t);
  }
  tr = new Map();
  took = [];
}
let held = false;
/** Android keeps the page awake behind the video while it translates. */
function hold() {
  if (held === translating()) return;
  held = !held;
  hooks.localWork?.('captions', held ? 1 : 0);
}

function ask(model, line, to) {
  const at = lines.findIndex((l) => l.n === line.n);
  const before = lines.slice(Math.max(0, at - 4), at).filter((l) => tr.get(l.n)?.out).map((l) => ({ text: l.text, out: tr.get(l.n).out }));
  const local = isLocalModel(model);
  const effort = plain.has(model) ? undefined : quickEffort(effortOptions(state.models.find((m) => m.id === model)));
  let handle = null;
  let drop;
  const answer = new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => drop(new Error('the model takes too long')), SLOW_MS);
    drop = (e) => {
      clearTimeout(timer);
      handle?.cancel?.();
      reject(e || null);
    };
    handle = streamChat(state.settings, { model, sessionId: `captions-${uid()}`, temperature: 0.2, kind: 'helper', messages: captionMessages(line.text, line.language || pref('capLang'), to, before), ...(effort ? { reasoningEffort: effort } : {}), ...(local ? { samplers: { max_tokens: 400 } } : {}) }, {
      onContent: (x) => (out += x),
      onReasoning: () => {},
      onDone: () => (clearTimeout(timer), resolve(out)),
      onError: (e) => (clearTimeout(timer), reject(e || new Error('no answer'))),
    });
  });
  answer.catch((e) => effort && /HTTP 400/.test(e?.message) && plain.add(model)); // perhaps it does not take it
  return { answer, drop };
}
async function translate(line, model, to) {
  const t0 = Date.now();
  let mine = null;
  try {
    let out = line.text; // said in that language already
    if (!sameTongue(line.language || pref('capLang'), to)) {
      mine = ask(model, line, to);
      asked.set(line.n, mine);
      out = cleanCaption(await mine.answer, line.text);
      if (asked.get(line.n) !== mine) return;
      if (!out) throw new Error('the model sent nothing');
      took = [...took, Date.now() - t0].slice(-10);
    }
    tr.set(line.n, { of: line.text, out, to, model });
    fails = 0;
    say('');
    putTranslation({ n: line.n, of: line.text, out }).catch(() => {});
  } catch (e) {
    if (!e || asked.get(line.n) !== mine) return; // dropped by us
    fails++;
    waitUntil = Date.now() + Math.min(30000, 1000 * 2 ** fails);
    say(`No translation: ${String(e.message || e).slice(0, 100)}`);
    setTimeout(pump, waitUntil - Date.now() + 20);
  } finally {
    if (mine && asked.get(line.n) === mine) asked.delete(line.n);
  }
  if (seen()) paint();
  pump();
}
/** Asks for what is missing: two lines at once from a provider, one from a model on the phone. */
function pump() {
  if (!translating() || Date.now() < waitUntil) return;
  const model = trModel();
  if (!canCallModel(state.settings, state.models, model)) return say('No translation: pick a model you can use in Chronicle');
  while (asked.size < (isLocalModel(model) ? 1 : 2)) {
    const line = nextCaption(lines, tr, asked);
    if (!line) return;
    const n = asked.size;
    translate({ ...line }, model, target());
    if (asked.size === n) return; // it needed no model, and asks again itself
  }
}
/** The language, the model or the box's rows were changed, perhaps while they run. */
function changed(fresh) {
  if (fresh) forget();
  if (running()) {
    problem = '';
    setTranslation({ mode: boxMode(), problem: '', keep: !!pref('capSave') }).catch(() => {});
  }
  remember();
  hold();
  paint();
  pump();
}

function fill() {
  const lang = $('#cap-lang');
  if (!lang.options.length) {
    lang.append(new Option('Detect it', ''));
    for (const l of ASR_LANGUAGES) lang.append(new Option(l, l));
  }
  lang.value = pref('capLang') || '';
  const sel = $('#cap-model');
  const have = installed();
  const want = captionModel(have, pref('capModel'), pref('capLang'));
  sel.innerHTML = '';
  for (const m of have) sel.append(new Option(m.name, m.id));
  if (want) sel.value = want.id;
  $('#cap-drafts').checked = pref('capDrafts') !== false;
  const to = $('#cap-to');
  if (!to.options.length) {
    to.append(new Option('Don’t translate', ''));
    for (const l of TRANSLATE_TO) to.append(new Option(l, l));
  }
  to.value = target();
  $('#cap-tr-model').innerHTML = '';
  fillTranslateModels($('#cap-tr-model'), { want: pref('capTrModel'), agents: false });
  $('#cap-both').checked = !!pref('capBoth');
  $('#cap-save').checked = !!pref('capSave');
}

function paint() {
  const can = canCaption() && now?.supported !== false;
  const have = installed();
  const on = running();
  $('#cap-web').hidden = canCaption();
  $('#cap-get').hidden = !can || have.length > 0;
  $('#cap-main').hidden = !can || !have.length;
  $('#cap-start').hidden = on;
  $('#cap-start').disabled = busy;
  $('#cap-stop').hidden = !on;
  for (const id of ['#cap-model', '#cap-lang', '#cap-drafts']) $(id).disabled = on;
  $('#cap-tr-row').hidden = $('#cap-tr-more').hidden = !target();
  const m = state.models.find((x) => x.id === $('#cap-tr-model').value);
  $('#cap-tr-note').textContent = !m ? '' : isLocalModel(m.id)
    ? `${m.name} runs on this phone, beside the speech model: nothing leaves it, but a line may come late. A small model is best.`
    : `The written words (not the sound) go to ${m.name}, a line at a time: several hundred small requests for an hour of talk. A small, fast model is best.`;
  $('#cap-state').textContent = [now ? captionState(now) : '', on && problem].filter(Boolean).join(' ');
  $('#cap-figures').textContent = [captionFigures(now), target() && translationFigures(took, lines, tr)].filter(Boolean).join(' · ');
  $('#cap-tile').hidden = !!now?.tile;
  $('#cap-result').hidden = !lines.length;
  const box = $('#cap-out');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 60; // not pulled down while you read further up
  box.replaceChildren(...lines.map((l) => {
    const p = el('p', null, l.text);
    p.dir = 'auto';
    const t = tr.get(l.n);
    if (t && t.out !== t.of) {
      p.classList.add('cap-of');
      const b = el('b', null, t.out);
      b.dir = 'auto';
      p.append(b);
    }
    return p;
  }));
  if (near) box.scrollTop = box.scrollHeight;
}

let reading = false;
let again = false;
let met = false; // the service's lines were read once
/** The service said something changed: its lines from the last one on (that one may have grown). */
async function read() {
  if (!canCaption()) return;
  if (reading) return void (again = true);
  reading = true;
  try {
    const from = lines.at(-1)?.n ?? 0;
    const run = now?.began;
    const r = await captionLines(from);
    if (now?.began !== run) again = true; // of the run before: not these
    else {
      if (r.count <= from) fresh(); // a new run began
      // made before the app was opened anew; switched off since: for the kept text alone, as when it stays open
      if (!met) for (const l of r.lines || []) if (l.out) (target() ? tr : older).set(l.n, { of: l.of, out: l.out, to: target() || pref('capToWas') || '', model: trModel() });
      met = true;
      lines = lines.filter((l) => l.n < from && l.n >= (r.first || 0)).concat(r.lines || []);
      for (const l of r.lines || []) kept.set(l.n, l);
    }
  } catch {
    /* the next change reads again */
  } finally {
    reading = false;
  }
  if (seen()) paint();
  pump();
  if (again) {
    again = false;
    read();
  } else saveSoon();
}

async function follow() {
  if (!listening) {
    listening = true;
    await onCaptions((s) => {
      const was = running();
      take(s);
      if (was !== running()) {
        hold();
        if (was) dropAsked();
      }
      if (seen() || translating() || saving()) read();
    });
  }
  take(await captionStatus().catch(() => null));
}
/** fromTile: the quick-settings tile had nothing to start them with, or needs this page for it (decision 654). */
async function open(fromTile = false) {
  if (canCaption()) await follow();
  fill();
  openSheet('#cap-sheet', true);
  paint();
  read();
  if (fromTile === true && canCaption() && (await captionsAsked().catch(() => false)) && !running() && model()) await start(true);
}
hooks.openCaptions = open;
for (const id of ['#open-captions', '#vs-captions', '#interp-captions']) $(id).onclick = () => open();

$('#cap-model').onchange = (e) => (setPref('capModel', e.target.value), remember());
$('#cap-lang').onchange = (e) => (setPref('capLang', e.target.value), fill(), paint(), remember());
$('#cap-drafts').onchange = (e) => (setPref('capDrafts', e.target.checked), remember());
$('#cap-save').onchange = (e) => {
  setPref('capSave', e.target.checked);
  changed();
  if (e.target.checked) saveSoon(); // also what is on the page now
  else if (running() && now?.began) transcripts.remove(`cap-${now.began}`).catch(() => {}); // what was put away of it so far
};
$('#cap-tile-add').onclick = async () => {
  const r = await addCaptionTile().catch(() => null);
  if (r?.added) {
    now = { ...now, tile: true };
    paint();
    toast('Added: swipe down from the top and tap “Live captions”.', 5000);
  } else if (r?.byHand) await chooseOne('Add the tile yourself', [{ label: 'Got it', value: true }], 'Swipe down from the top twice, so that all quick settings show. Tap the pencil (edit), find “Live captions” among the tiles below, and drag it up.');
};
$('#cap-models').onclick = $('#cap-get-model').onclick = () => $('#asr-models').click();
$('#cap-copy').onclick = () => copyText(captionText(lines, tr));
$('#cap-to').onchange = (e) => {
  if (target()) setPref('capToWas', target()); // the service still has lines in it
  setPref('capTo', e.target.value);
  setPref('capTrModel', $('#cap-tr-model').value);
  changed(true);
};
$('#cap-tr-model').onchange = (e) => (setPref('capTrModel', e.target.value), dropAsked(), changed());
$('#cap-both').onchange = (e) => (setPref('capBoth', e.target.checked), changed());

async function start(fromTile = false) {
  const m = model();
  if (!m || busy) return;
  if (target() && !canCallModel(state.settings, state.models, $('#cap-tr-model').value)) return void toast('Pick a model you can use for the translation, or “Don’t translate”.', 4500);
  if (target()) setPref('capTrModel', $('#cap-tr-model').value); // the one the page says
  busy = true;
  paint();
  try {
    if (!now?.overlay) {
      if (!(await confirmSheet('Captions over other apps', 'The caption box floats over the app that plays the video. Android asks you to allow that once: find Chronicle in the list that opens and switch it on, then come back.', 'Open the setting', 'Not now'))) return;
      const r = await allowOverlay();
      take(await captionStatus());
      if (!r.overlay && !now.overlay) return void toast('Without “Display over other apps” there is no caption box.', 4500);
    }
    hooks.readStop?.(); // a chat being read aloud would be written too
    remember();
    const r = await startCaptions(choices());
    if (!r.started && !r.reason && fromTile) return void (await captionsBack()); // no is no: back to the video
    if (!r.started) return void toast(r.reason || 'Not started: Android needs your yes each time.', 4500);
    if (fromTile) await captionsBack();
    else toast('Open a video – the captions float over it. ✕ in the box ends them.', 5000);
  } catch (e) {
    toast(e?.message || 'The captions could not start', 4500);
  } finally {
    busy = false;
    take(await captionStatus().catch(() => null));
    hold();
    paint();
  }
}
$('#cap-start').onclick = () => start();
const end = async () => {
  await stopCaptions();
  take(await captionStatus().catch(() => null));
  dropAsked();
  hold();
  paint();
  read(); // its last words, and the text put away
};
$('#cap-stop').onclick = end;
hooks.stopCaptions = () => running() && end().catch(() => {});
// the page listens from the start: the tile starts them without it, and the app may have been closed and opened again
// under them – it goes on translating, and puts away the text of those that ended meanwhile
hooks.captionsReady = async () => {
  if (!canCaption()) return;
  await follow();
  remember();
  if (translating()) changed();
  if (translating() || saving()) read();
};
const speechModels = hooks.asrModelsChanged;
hooks.asrModelsChanged = () => (speechModels?.(), remember()); // downloaded or deleted: the tile starts with another

// a model that writes captions is not deleted under them
const before = hooks.asrBusyWith;
hooks.asrBusyWith = (m) => !!before?.(m) || (running() && model()?.id === m.id);
