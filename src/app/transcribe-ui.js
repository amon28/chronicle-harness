// 🎙 Transcribe audio (decision 421): pick a recording (or share one to Chronicle), turn it into text on the phone with
// Qwen3-ASR, then copy it, save it as text or subtitles, ask about it in a chat, or translate it with any model.
import { cutOff, lengthCut } from '../transient.js';
import { streamJob } from '../wholejobs.js';
import { ASR_KINDS, BACKEND_LABEL, asrBroken, backendsFor, ASR_LANGUAGES, ASR_MODELS, TRANSLATE_TO, cleanAsrBackend, cleanAsrKind, cleanAsrWords, isLitertAsr, runtimeOf, audioInfo, canTranscribe, cancelTranscribe, etaSeconds, fmtTime, mainLanguage, outName, parseTimed, pickAudio, transcribe, transcriptSrt, transcriptText, translateMessages, translateParts } from '../asr.js';
import { canCallModel } from '../models.js';
import { localBusy, unloadLocal } from '../localllm.js';
import { transcripts } from '../store.js';
import { logError } from '../errorlog.js';
import { nativeWhere } from '../exits.js';
import { newChat, openSheet } from './chatlist.js';
import { $, copyText, el, hooks, pref, state, toast, uid } from './core.js';
import { attachFiles } from './composer.js';
import { saveBytes, setPref } from './extras.js';

let source = null; // { uri, name, seconds, size, mime }
let rec = null; // the transcript shown: { id, name, source, seconds, model, language, pieces, at, done, translation? }
let job = null; // { id, started } while transcribing
let trHandle = null; // the translation request being written
let translating = null; // the transcript being translated (decision 471)
let trStop = false;
let trSettle = null; // ends the part being written when Stop is tapped (a cancelled request may not call back)

// a build known to write wrong text is not picked (decision 461): its row in the list says so, and it can be deleted there
const installedModels = () => ASR_MODELS.filter((m) => !asrBroken(m) && hooks.localInstalled?.(m));
const asrModel = () => {
  const have = installedModels();
  return have.find((m) => m.id === $('#asr-model').value) || have.find((m) => m.id === pref('asrModel')) || have[0] || null;
};
const showTimes = () => $('#asr-times').checked;
// where it runs, kept for each engine: LiteRT-LM's CPU/GPU (decision 424), llama.cpp's CPU/NPU (decision 425), the
// NPU build's NPU (decision 426, its only choice)
const backendPref = (m) => ({ litert: 'asrBackend', 'litert-npu': 'asrBackendNpu' })[runtimeOf(m)] || 'asrBackendLlama';
/** The Run on choices for the model picked, the one kept for its engine chosen. */
function fillBackends() {
  const m = asrModel();
  const be = $('#asr-backend');
  const list = backendsFor(m);
  const want = cleanAsrBackend(pref(backendPref(m)), m);
  if ([...be.options].map((o) => o.value).join() !== list.map((b) => b.id).join()) {
    be.innerHTML = '';
    for (const b of list) be.append(new Option(b.name, b.id));
  }
  be.value = want;
  be.title = {
    litert: "Where LiteRT-LM runs the model's text part (it hears the audio on the CPU either way); the GPU falls back to the CPU when it cannot start",
    'litert-npu': "This model is built for the Snapdragon 8 Elite's NPU and runs there only",
  }[runtimeOf(m)] || "CPU + GPU for hearing: the audio – most of the time – is heard on the GPU while the CPU writes the text. NPU: a Snapdragon's, through llama.cpp's Hexagon backend – experimental. When a device will not take it, the CPU runs it and the Done line says why";
}

/** The speech model and where it runs, as picked on this page, for another page's own recording. → { model, backend } or null */
export function pickedAsr() {
  const m = asrModel();
  return m && { model: m, backend: cleanAsrBackend(pref(backendPref(m)), m) };
}
hooks.asrBusyWith = (m) => !!job && job.model === m.id;
hooks.stopTranscribe = () => {
  if (job) cancelTranscribe(job.id);
  trStop = true;
  trHandle?.cancel?.();
  trSettle?.();
};

function fillSelects() {
  const lang = $('#asr-lang');
  if (!lang.options.length) {
    lang.append(new Option('Detect it', ''));
    for (const l of ASR_LANGUAGES) lang.append(new Option(l, l));
    lang.value = pref('asrLang') || '';
    const dl = $('#asr-to-list');
    for (const l of TRANSLATE_TO) dl.append(new Option(l, l));
    $('#asr-to').value = pref('asrTo') || 'English';
    $('#asr-times').checked = !!pref('asrTimes');
    const kind = $('#asr-kind');
    for (const k of ASR_KINDS) kind.append(new Option(k.name, k.id));
    kind.value = cleanAsrKind(pref('asrKind'));
    $('#asr-words').value = pref('asrWords') || '';
  }
  const have = installedModels();
  const sel = $('#asr-model');
  const was = sel.value || pref('asrModel');
  sel.innerHTML = '';
  for (const m of have) sel.append(new Option(m.name, m.id));
  if (have.some((m) => m.id === was)) sel.value = was;
  $('#asr-model-row').hidden = have.length < 2;
  fillTranslateModels($('#asr-tr-model'));
}
/** Translate with: the chat's model first, then the rest; Claude Code's when it is set up. The talk translator has the same list (and setting). */
export function fillTranslateModels(tr, { want = '', agents = true } = {}) {
  const keep = tr.value || want || pref('asrTrModel') || state.settings.model;
  tr.innerHTML = '';
  const cur = state.models.find((m) => m.id === state.settings.model);
  if (cur) tr.append(new Option(`${cur.name} (the chat's model)`, cur.id));
  for (const m of state.models) if (m.id !== cur?.id && (!m.type || m.type === 'chat')) tr.append(new Option(m.name, m.id));
  if (!agents) return void ([...tr.options].some((o) => o.value === keep) && (tr.value = keep)); // live captions: starting an agent takes seconds
  const cc = hooks.ccJobModels?.() || [];
  if (cc.length) {
    const g = document.createElement('optgroup');
    g.label = 'Claude Code (your subscription)';
    for (const [id, name] of cc) g.append(new Option(name, id));
    tr.append(g);
  }
  for (const a of hooks.eachPhoneAgent?.() || []) {
    const rows = a.jobModels(); // decisions 594, 601
    if (!rows.length) continue;
    const g = document.createElement('optgroup');
    g.label = `${a.name} (${a.account})`;
    for (const [id, name] of rows) g.append(new Option(name, id));
    tr.append(g);
  }
  if ([...tr.options].some((o) => o.value === keep)) tr.value = keep;
}

/** What is on the page: the model to get, the file, the job, the transcript. */
function paint() {
  const have = installedModels();
  const native = canTranscribe();
  $('#asr-get').hidden = !native || have.length > 0;
  $('#asr-main').hidden = !native || !have.length;
  $('#asr-web').hidden = native;
  $('#asr-file-name').textContent = source ? source.name : 'Choose an audio file';
  $('#asr-file-sub').textContent = source
    ? [source.seconds > 0 ? fmtTime(source.seconds) : '', source.size > 0 ? `${(source.size / 1048576).toFixed(1)} MB` : '', source.seconds > 0 && asrModel() ? `about ${Math.max(1, Math.round(etaSeconds(source.seconds, asrModel().id) / 60))} min to transcribe` : ''].filter(Boolean).join(' · ')
    : 'mp3, m4a, ogg, opus, wav, flac, amr – or a video';
  $('#asr-pick').disabled = !!job;
  $('#asr-start').disabled = !source || !!job || !asrModel();
  $('#asr-start').hidden = !!job;
  $('#asr-stop').hidden = !job;
  $('#asr-lang').disabled = !!job;
  $('#asr-model').disabled = !!job;
  $('#asr-kind').disabled = !!job;
  // LiteRT-LM (decision 424): CPU or GPU; its template has no system turn, so words to expect cannot reach it
  const litert = isLitertAsr(asrModel());
  fillBackends();
  $('#asr-backend-row').hidden = !asrModel();
  $('#asr-backend').disabled = !!job || backendsFor(asrModel()).length < 2;
  $('#asr-words').disabled = !!job || litert;
  $('#asr-words').placeholder = litert ? 'Words to expect – not used by the LiteRT model' : 'Names or words to expect (optional) – Alex, Kubernetes…';
  $('#asr-kind-hint').textContent = ASR_KINDS.find((k) => k.id === cleanAsrKind($('#asr-kind').value))?.hint || '';
  $('#asr-bar').hidden = !job;
  paintResult();
}

function paintResult() {
  $('#asr-result').hidden = !rec;
  if (!rec) return;
  const out = $('#asr-out');
  const text = transcriptText(rec.pieces, { times: showTimes() });
  out.textContent = text || (job ? 'Listening…' : rec.done ? 'No speech was heard in it.' : '');
  if (job) out.scrollTop = out.scrollHeight;
  const has = !!text;
  for (const id of ['#asr-copy', '#asr-save', '#asr-srt', '#asr-chat', '#asr-tr-go']) $(id).disabled = !has || (!!job && id === '#asr-tr-go');
  const t = rec.translation;
  $('#asr-tr-out').hidden = !t?.text;
  $('#asr-tr-acts').hidden = !t?.text || !!trHandle;
  if (t?.text) {
    const pieces = t.pieces || null;
    $('#asr-tr-out').textContent = pieces ? transcriptText(pieces, { times: showTimes() }) : t.text;
    $('#asr-tr-srt').hidden = !pieces;
  }
  $('#asr-tr-go').hidden = !!trHandle;
  $('#asr-tr-stop').hidden = !trHandle;
}

/** Another recording: what was said of the last one goes. */
function noStatus() {
  $('#asr-status').textContent = '';
  $('#asr-tr-status').textContent = '';
}

let histAll = false; // the newest 30, or all of them (until the page is opened again)
async function paintHistory() {
  const now = hooks.captionsSaving?.(); // still being written: it shows when the captions end
  const list = (await transcripts.list().catch(() => [])).filter((t) => t.id !== now);
  $('#asr-hist-sec').hidden = !list.length;
  const box = $('#asr-hist');
  box.innerHTML = '';
  for (const t of list.slice(0, histAll ? Infinity : 30)) {
    const item = el('div', 'asr-hist-item');
    const b = el('button', 'menu-item');
    const words = transcriptText(t.pieces).slice(0, 90);
    b.append(el('b', null, t.name || 'Recording'), el('span', 'dim choose-sub', [fmtTime(t.seconds), new Date(t.at).toLocaleDateString(), t.kind && t.kind !== 'talk' ? ASR_KINDS.find((k) => k.id === t.kind)?.name.split(',')[0] : '', t.translation?.to ? `→ ${t.translation.to}` : '', t.done ? '' : job?.id === t.id ? 'transcribing…' : 'stopped part-way'].filter(Boolean).join(' · ')), el('span', 'dim choose-sub', words));
    b.onclick = () => {
      if (job) return toast('Wait for the transcription to finish, or stop it.');
      rec = t;
      noStatus();
      paint();
      $('#asr-result').scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    const x = el('button', 'icon-btn small', '✕');
    x.title = 'Delete this transcript';
    x.onclick = async () => {
      // decision 471: not the one being written or translated – its pieces had nowhere to go, and the job failed
      if (job?.id === t.id || translating?.id === t.id) return toast('Stop it first, then delete it.');
      if (!confirm(`Delete the transcript of ${t.name}?`)) return;
      await transcripts.remove(t.id);
      if (rec?.id === t.id) rec = null;
      paint();
      paintHistory();
    };
    item.append(b, x);
    box.append(item);
  }
  if (!histAll && list.length > 30) {
    const more = el('button', 'ghost-btn small', `Show all ${list.length}`);
    more.onclick = () => ((histAll = true), paintHistory());
    box.append(more);
  }
}

/** Opens the page – with a file shared to Chronicle, when there is one. */

/** How many times faster than playing it the file is being read, once there is enough to say (decision 457). */
function readPace(done, started) {
  const s = (Date.now() - started) / 1000;
  if (!(done > 0) || s < 1) return '';
  const x = done / s;
  return ` · ${x >= 10 ? Math.round(x) : x.toFixed(1)}× its speed`;
}

export async function openTranscribe(shared = null) {
  histAll = false;
  fillSelects();
  openSheet('#asr-sheet', true);
  hooks.reconcileLocal?.();
  hooks.renderLocalModels?.();
  if (shared?.uri && job) toast(`Not opened: ${shared.name || 'the shared recording'} – another one is being transcribed. Wait for it or stop it, then share it again.`, 6000);
  if (shared?.uri && !job) {
    noStatus();
    source = { uri: shared.uri, name: shared.name || 'Shared recording', seconds: -1, size: -1, mime: shared.mime || '' };
    rec = null;
    audioInfo(shared.uri)
      .then((i) => {
        if (source?.uri === shared.uri) source = { ...source, ...i, name: shared.name || i.name };
        paint();
      })
      .catch(() => {});
  }
  paint();
  paintHistory();
}
hooks.openTranscribe = openTranscribe;
hooks.asrModelsChanged = () => {
  if (!$('#asr-sheet').classList.contains('open')) return;
  fillSelects();
  paint();
};

hooks.transcriptsChanged = () => $('#asr-sheet').classList.contains('open') && paintHistory();

$('#open-transcribe').onclick = () => openTranscribe();
$('#cmp-transcribe').onclick = () => {
  openSheet('#compose-menu', false);
  openTranscribe();
};
$('#asr-pick').onclick = async () => {
  try {
    const f = await pickAudio();
    if (!f?.uri) return;
    source = f;
    rec = null;
    noStatus();
    paint();
  } catch (e) {
    toast(e.message || String(e), 5000);
  }
};
$('#asr-lang').onchange = () => setPref('asrLang', $('#asr-lang').value);
$('#asr-model').onchange = () => {
  setPref('asrModel', $('#asr-model').value);
  paint();
};
$('#asr-kind').onchange = () => {
  setPref('asrKind', cleanAsrKind($('#asr-kind').value));
  paint();
};
$('#asr-words').onchange = () => setPref('asrWords', cleanAsrWords($('#asr-words').value));
$('#asr-backend').onchange = () => {
  const m = asrModel();
  setPref(backendPref(m), cleanAsrBackend($('#asr-backend').value, m));
};
// the models tuned for one language are in On-device models › Speech: one sheet at a time
$('#asr-more-models').onclick = () => {
  openSheet('#asr-sheet', false);
  hooks.openModelsSheet?.('speech');
};
// the speech models from the sheet's head, as the Image Studio has its models (decision 449)
$('#asr-models').onclick = () => $('#asr-more-models').onclick();
$('#asr-times').onchange = () => {
  setPref('asrTimes', showTimes());
  paintResult();
};
$('#asr-to').onchange = () => setPref('asrTo', $('#asr-to').value.trim());
$('#asr-tr-model').onchange = () => setPref('asrTrModel', $('#asr-tr-model').value);

let saveTimer = null;
/**
 * Where the time went (decision 472): hearing the audio (its encoder and the prompt) and writing the text, and how many
 * pieces were written at a time – what says whether the engine's next speed-up belongs to one or the other.
 */
export const speedSplit = (r) => {
  if (!(r?.audioMs > 0 && r?.textMs > 0)) return '';
  return ` Hearing the audio took ${fmtTime(r.audioMs / 1000)}, writing the text ${fmtTime(r.textMs / 1000)}${r.lanes > 1 ? ` (${r.lanes} pieces at a time)` : ''}.`;
};

let savedAt = 0;
/** The first piece at once, then when no more come for a moment, at the latest 5 s after the last time: pieces that kept coming put it off for ever. */
const saveSoon = () => {
  clearTimeout(saveTimer);
  const r = rec;
  const wait = r?.pieces.length === 1 ? 0 : Math.max(0, Math.min(1500, 5000 - (Date.now() - savedAt)));
  saveTimer = setTimeout(() => {
    savedAt = Date.now();
    if (r) transcripts.put(r).catch(() => {});
  }, wait);
};

$('#asr-start').onclick = async () => {
  const m = asrModel();
  if (!source || !m || job) return;
  const id = 'asr' + uid().replace(/-/g, '').slice(0, 12);
  const language = $('#asr-lang').value;
  const kind = cleanAsrKind($('#asr-kind').value);
  const litert = isLitertAsr(m);
  const backend = cleanAsrBackend($('#asr-backend').value, m);
  const typed = cleanAsrWords($('#asr-words').value);
  setPref('asrWords', typed);
  const words = litert ? '' : typed;
  rec = { id, name: source.name, source: source.uri, seconds: source.seconds > 0 ? source.seconds : 0, model: m.id, language, kind, words, pieces: [], at: Date.now(), done: false };
  job = { id, model: m.id, started: Date.now(), firstAt: 0 };
  hooks.localWork?.('transcribe', 1);
  paint();
  const status = $('#asr-status');
  const bar = $('#asr-bar i');
  status.textContent = 'Reading the file…';
  try {
    // decision 509: the speech model and the recording's sound get the memory – a chat model left loaded and the image
    // engine stayed beside them, and a long file could have Android close the app
    await hooks.freeForSpeech?.();
    if (!localBusy()) await unloadLocal('turning speech into text needed the memory');
    const r = await transcribe(id, source.uri, {
      model: m,
      language,
      kind,
      words,
      backend,
      onProgress: (e) => {
        if (e.total > 0) rec.seconds = e.total;
        if (e.stage === 'decoding') status.textContent = `Reading the file… ${fmtTime(e.done)}${e.total > 0 ? ` of ${fmtTime(e.total)}` : ''}${readPace(e.done, job.started)}`;
        else if (e.stage === 'loading') {
          rec.seconds = e.total || rec.seconds;
          job.firstAt = Date.now();
          status.textContent = `Loading ${m.name}…`;
        }
        if (e.total > 0 && e.stage === 'decoding') bar.style.width = `${Math.floor((e.done / e.total) * 10)}%`;
      },
      onPiece: (p) => {
        rec.pieces.push({ start: p.start, end: p.end, language: p.language, text: p.text });
        const total = rec.seconds || p.end;
        const frac = total ? Math.min(1, p.end / total) : 0;
        bar.style.width = `${10 + Math.floor(frac * 90)}%`;
        if (rec.seconds) hooks.workProgress?.('transcribe', { done: p.end, total: rec.seconds }); // decision 610
        const spent = (Date.now() - (job.firstAt || job.started)) / 1000;
        const left = frac > 0.02 ? (spent / frac) * (1 - frac) : etaSeconds(total - p.end, m.id);
        status.textContent = `Transcribing… ${fmtTime(p.end)} of ${fmtTime(total)}${frac < 1 ? ` · about ${left < 90 ? `${Math.max(5, Math.round(left / 5) * 5)} s` : `${Math.round(left / 60)} min`} left` : ''}`;
        paintResult();
        saveSoon();
      },
    });
    rec.done = !r?.cancelled;
    if (r?.seconds) rec.seconds = r.seconds;
    if (r?.engine) rec.engine = `${r.engine}${r.backend ? ` · ${BACKEND_LABEL[r.backend] || String(r.backend).toUpperCase()}` : ''}`;
    // decision 563: where the GPU's process crashed, from Android's record under the reason
    const at = nativeWhere(String(r?.gpuFailed || '').split('\n').slice(1).join('\n'));
    // asked for the GPU or the NPU and the CPU ran it: said, with why, so the time is not read as theirs
    const fellBack = backend !== 'cpu' && r?.backend === 'cpu' ? (r.fallback ? r.fallback + (at ? ` (${at})` : '') : '') || `the ${(BACKEND_LABEL[backend] || backend).replace(/^CPU, heard on the /, '')} could not run it` : '';
    // decision 562: the GPU's process ended and the CPU went on – kept in the error log too, with llama.cpp's words
    if (r?.gpuFailed) logError('android', new Error(`Speech on the GPU: ${r.gpuFailed}`), { where: 'Transcribe audio' });
    const lang = mainLanguage(rec.pieces);
    status.textContent = r?.cancelled
      ? `Stopped at ${fmtTime(rec.pieces.at(-1)?.end || 0)} – what was transcribed is kept.`
      : `Done: ${fmtTime(rec.seconds)} of audio in ${fmtTime((r?.ms || Date.now() - job.started) / 1000)}${lang ? ` · ${lang}` : ''}${rec.engine ? ` · ${rec.engine}` : ''}.${fellBack ? ` The CPU ran it: ${fellBack}.` : ''}${r?.readMs >= 2000 ? ` Reading the file took ${fmtTime(r.readMs / 1000)}.` : ''}${speedSplit(r)}${r?.freedNpu ? ' The image engine waiting on the NPU was stopped first.' : ''}`;
    bar.style.width = '100%';
  } catch (e) {
    // the NPU engine's error carries what LiteRT and Qualcomm's runtime said (decision 455): shown whole, and logged
    status.textContent = `Could not transcribe it: ${e.message || e}`;
    logError('android', e, { where: 'Transcribe audio' });
  } finally {
    job = null;
    hooks.localWork?.('transcribe', 0);
    clearTimeout(saveTimer);
    if (rec?.pieces.length) await transcripts.put(rec).catch(() => {});
    paint();
    paintHistory();
  }
};
$('#asr-stop').onclick = () => {
  if (!job) return;
  cancelTranscribe(job.id);
  $('#asr-status').textContent = 'Stopping…';
};

const fullText = () => transcriptText(rec?.pieces, { times: showTimes() });
$('#asr-copy').onclick = () => copyText(fullText()).then(() => toast('Copied'));
$('#asr-save').onclick = () => saveBytes(outName(rec.name, 'txt'), new TextEncoder().encode(fullText())).catch((e) => toast(e.message));
$('#asr-srt').onclick = () => saveBytes(outName(rec.name, 'srt'), new TextEncoder().encode(transcriptSrt(rec.pieces))).catch((e) => toast(e.message));
$('#asr-chat').onclick = async () => {
  const text = transcriptText(rec.pieces, { times: true });
  openSheet('#asr-sheet', false);
  newChat();
  await attachFiles([new File([text], outName(rec.name, 'txt'), { type: 'text/plain' })]);
  const input = $('#input');
  // for this chat only (decision 471): it stayed in every chat after; set back when another chat is opened or on send
  input.placeholder = 'Ask about the recording – summarise it, list the action items…';
  input.dataset.placeholderFor = state.current?.id || '';
  input.focus();
};

// ---------- translate ----------
$('#asr-tr-go').onclick = async () => {
  if (!rec?.pieces?.length || trHandle || translating) return;
  const to = $('#asr-to').value.trim() || 'English';
  const model = $('#asr-tr-model').value;
  if (!model || !canCallModel(state.settings, state.models, model)) return toast('Pick a model you can use (an OpenCode Go key, your own endpoint, an on-device model, or an agent such as Claude Code or Codex).', 5000);
  setPref('asrTo', to);
  setPref('asrTrModel', model);
  // decision 471: the transcript it was started for, whatever is opened meanwhile (it wrote into the one on screen)
  const r = rec;
  translating = r;
  // decision 509: an on-device model gets smaller parts and room to write each one out – a part longer than its reply
  // length was cut, and the rest of it never translated (Japanese or Thai take many more tokens than the English)
  const local = state.models.find((x) => x.id === model)?.source === 'local';
  const parts = translateParts(r.pieces, local ? 1200 : 3500);
  const from = mainLanguage(r.pieces);
  const done = [];
  const cut = [];
  const lost = []; // …and the ones whose connection ended
  trStop = false;
  const status = $('#asr-tr-status');
  r.translation = { to, model, text: '', pieces: null, at: Date.now() };
  const show = (now = '') => {
    r.translation.text = [...done, now].filter(Boolean).join('\n\n');
    if (rec !== r) return; // another transcript is on screen: its own translation stays there
    $('#asr-tr-out').hidden = false;
    $('#asr-tr-out').textContent = r.translation.text;
    $('#asr-tr-out').scrollTop = $('#asr-tr-out').scrollHeight;
  };
  try {
    for (const [i, part] of parts.entries()) {
      if (trStop) break;
      if (rec === r) status.textContent = parts.length > 1 ? `Translating part ${i + 1} of ${parts.length}…` : 'Translating…';
      let text = '';
      await new Promise((resolve, reject) => {
        trSettle = resolve;
        trHandle = streamJob(state.settings, state.models, { model, messages: translateMessages(part, to, { times: true, from }), sessionId: `${r.id}-translate-${i}`, temperature: 0.2, kind: 'helper', ...(local ? { samplers: { max_tokens: 2048 } } : {}) }, {
          onContent: (t) => {
            text += t;
            show(text);
          },
          onReasoning: () => {},
          onDone: (reason) => {
            if (cutOff(reason)) (lengthCut(reason) ? cut : lost).push(i + 1); // said, not passed off as the whole part
            resolve();
          },
          onError: (e) => reject(e),
        });
        paintResult();
      });
      trHandle = null;
      trSettle = null;
      if (text.trim()) done.push(text.trim());
      show();
    }
    r.translation.pieces = parseTimed(r.translation.text, r.pieces);
    const cutNote = (cut.length ? ` Part${cut.length > 1 ? 's' : ''} ${cut.join(', ')} hit the model's reply length and ${cut.length > 1 ? 'are' : 'is'} cut short at the end – a model with a longer reply length translates ${cut.length > 1 ? 'them' : 'it'} whole.` : '') + (lost.length ? ` Part${lost.length > 1 ? 's' : ''} ${lost.join(', ')}: the connection ended and the translation is cut short – translate it again.` : '');
    if (rec === r) status.textContent = (trStop ? 'Stopped – what was translated is kept.' : `Translated into ${to}.`) + cutNote;
  } catch (e) {
    show();
    if (rec === r) status.textContent = `The translation stopped: ${e.message || e}`;
  } finally {
    trHandle = null;
    translating = null;
    await transcripts.put(r).catch(() => {});
    paintResult();
    paintHistory();
  }
};
$('#asr-tr-stop').onclick = () => {
  trStop = true;
  trHandle?.cancel?.();
  trSettle?.();
};
const trText = () => {
  const t = rec?.translation;
  return t?.pieces ? transcriptText(t.pieces, { times: showTimes() }) : t?.text || '';
};
$('#asr-tr-copy').onclick = () => copyText(trText()).then(() => toast('Copied'));
$('#asr-tr-save').onclick = () => saveBytes(outName(rec.name, 'txt', rec.translation.to), new TextEncoder().encode(trText())).catch((e) => toast(e.message));
$('#asr-tr-srt').onclick = () => saveBytes(outName(rec.name, 'srt', rec.translation.to), new TextEncoder().encode(transcriptSrt(rec.translation.pieces))).catch((e) => toast(e.message));
