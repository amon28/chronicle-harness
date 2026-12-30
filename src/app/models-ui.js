// 📴 On-device models (decision 292): a Models sheet like Off Grid AI's – Text and Image tabs, "For this phone"
// picks by RAM, resumable checked downloads with progress, delete, "use in this chat", and making images on the phone.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { $, el, hooks, iconOnly, state, toast } from './core.js';
import { chatDeleted, openSheet, persist } from './chatlist.js';
import { pictureLine } from '../picline.js';
import { sumProgress } from '../worknotice.js';
import { saveSettings } from '../store.js';
import { refreshModels, updateModelUI } from './composer.js';
import { rerenderLast } from './render.js';
import { openImageViewer } from './extras.js';
import { liveImageNode } from './imagelive.js';
import { roomAfter } from './room-ui.js';
import { copySettings, initImageHistory, paramsOf, remember, wireImageHistory } from './imagehistory.js';
import { initImageTemplates, wireImageTemplates } from './templates-ui.js';
import { applyLoras, initLoras, loraLibrary, lorasPicked, refreshLoraLibrary, showLoras, wireLoras } from './loras-ui.js';
import { pickImageModel, parseLoraArgs, pickLoras, takesLoras, withTriggers } from '../imagechoices.js';
import { loraLine, lorasInUse, loraWhyNot } from '../loras.js';
import { upkeepShown, wireUpkeep } from './upkeep-ui.js';
import { cancelOther, lanEngineNow, lanOffered, makeOnOther, paintEngineChoice, wireLanEngine } from './lanengine-ui.js';
import { cleanPath, getWorkspace, shotName, wsPut } from '../sandbox.js';
import { blendBack, cleanEdge, edgeFor, focusArea, growMask, maskBits, maskBox, softEdge } from '../maskwork.js';
import { ASR_MODELS, asrBroken } from '../asr.js';
import { NEUTTS_FOLDER } from '../neutts.js';
import { RP_SAMPLERS, RP_SAMPLER_HINT } from '../rpsamplers.js';
import { chatImageAsk, turboSizes, spaceNeeded, mirrorUrl, engineOf, chipFit, chroniclePick, turboMemNote, IMAGE_MODELS, samplersFor, samplerFor, cutFrom1024, ownId, ownKind, ownModel, speedLines, MAX_REFS, ULTRAFIX_PROMPT, ultrafixSettings, ultrafixStrength, ultrafixable, ultrafixWhyNot, isDitFamily, customDims, editsWithPictures, startsFromPictures, guidesWithPictures, turboStarts, startWhyNot, SHARED_ENCODER, TURBO_ENCODER, TURBO_GUIDE, guideWhyNot, clampGuide, strideFor, OUT_STEPS, THINK_STEPS, UPSCALERS, clampCfg, cleanCfgPart, cfgStepsFor, clampSteps, clampStrength, cleanSampler, cleanSeed, imageDims, npuVariant, shapeOf, upscalerBuild, upscalerFor, npuCanMake, SAMPLERS, familyOf, samplerName, sidesFor, TEXT_MODELS, allTextModels, ctxChoices, customFromHf, deviceLine, draftFor, fileName, fmtBytes, ggufFiles, isHelperGguf, llamaWhere, isVisionGguf, customVisions, VISIONS, visionsFor, visionOn, customHelpers, memoryWarning, modelIdOf, moeShare, streamsHere, npuBuild, picksFor, ramFor, ramGb, searchGguf, settingsOf, HELPERS, helperFor, helperOn, nearestSteps, stepMenu, stepsFor, SCHEDULES, schedulesFor, scheduleFor, scheduleName, samplerWithSchedule, stepsForHeat, suggestedFile, timingLine, tuned, urlOf, whyNot } from '../ondevice.js';
import { checkLoaded, CPU_COUNTS, draftCounts, letAppFirst, llamaSpeedTest, loadedLocal, localBusy, npuMathInUse, onLocalChange, retryGpu, setBeforeNative, setOnLengthRefused, setOnModelInfo, syncOnDevice, unloadFile, unloadLocal } from '../localllm.js';
import { keepInBackground } from '../keeploaded.js';
import { modelAnswered, modelAsked, modelFreed, modelIn } from '../modellog.js';

const native = Capacitor.isNativePlatform();
const Store = globalThis.__ocmModelStore || (native ? registerPlugin('ModelStore') : null);
const Dream = globalThis.__ocmLocalDream || (native ? registerPlugin('LocalDream') : null);

let device = null;
// the Image tab's start picture (decision 310): the picture, what was painted over it (same size), and its shape –
// for this picture only, the saved choice is not changed
let initPic = null; // { canvas, mask, painted, shape }
let onPhone = new Map(); // file or folder name → { bytes } on the phone, as last listed (for downloads left half-way)
let orphans = []; // NPU builds from before decision 312 that this phone can no longer run, and own models left half made
let ownBusy = ''; // the folder being copied, unpacked or converted: one at a time
let convertingNow = ''; // the folder the engine is converting: no picture meanwhile (it would wait minutes behind it)
let shownFor = ''; // the image model (and whether its NPU build is there) the Image tab's choices were last shown for
const progress = new Map(); // catalogue id → { done, total }
const waitsFor = new Map(); // download id → 'network' | 'unmetered': it waits, and goes on by itself
let listening = null;
const od = () => (state.settings.ondevice ||= { installed: {} });
const installed = (m) => !!od().installed?.[m.id];
/**
 * Decision 495: one picture encoder for all Anima Turbo models (the shared one, at the sizes each makes); a model's own
 * (in its zip, or added on its card before 495) first.
 */
function withEnc(m, kept) {
  if (familyOf(m) !== 'animaturbo') return m;
  const shared = od().encShared?.length ? od().encShared : od().installed?.[TURBO_ENCODER.id] ? TURBO_ENCODER.sizes : [];
  const sizes = kept?.length ? kept : shared.filter((x) => turboSizes(m).includes(x));
  if (sizes.length) m.encSizes = sizes;
  else delete m.encSizes;
  return m;
}
const ownModels = () => (od().own || []).map((e) => withEnc(ownModel(e), e.encSizes));
/** Image models: the catalogue's, and your own (decision 318: converted here, or unpacked from a zip). */
function imageModels() {
  const enc = od().encSizes || {};
  for (const m of IMAGE_MODELS) withEnc(m, enc[m.id]);
  return [...IMAGE_MODELS, ...ownModels()];
}

function listen() {
  if (!Store || listening) return listening;
  listening = Promise.all([
    Store.addListener('progress', (e) => {
      progress.set(e.id, { done: e.done, total: e.total });
      tellProgress();
      paintRow(e.id);
    }),
    Store.addListener('waiting', (e) => {
      if (e.for) waitsFor.set(e.id, e.for);
      else waitsFor.delete(e.id);
      paintRow(e.id);
      if (/:\d+$/.test(e.id)) paintRow(e.id.replace(/:\d+$/, '')); // a file of a model made of several
      // a LoRA from Civitai (loras-ui.js): its line shows only what came in
      if (e.for && e.id.startsWith('civ-')) toast(e.for === 'network' ? 'The LoRA download is waiting for the network – it goes on by itself' : 'The LoRA download is waiting for Wi-Fi. To use this network, tap Stop, then Download.', 8000);
    }),
    Store.addListener('finished', (e) => finished(e)),
  ]);
  return listening;
}
const all = () => [...allTextModels(), ...imageModels(), ...HELPERS, ...customHelpers(), ...VISIONS, ...customVisions(), ...ASR_MODELS]; // 544: vision files // decision 347: the helper models too; 421: speech to text
const isText = (m) => allTextModels().some((x) => x.id === m.id);
/** GGUFs added from Hugging Face, the measured MTP choices and each model's settings, from settings into the catalogue. */
const syncCustom = () => syncOnDevice(od());
const byId = (id) => all().find((m) => m.id === id);
const busyCount = () => progress.size;
/** Android 16's Live Update (decision 610). A model of several files is there as a whole and as the file coming in: once. */
const tellProgress = () => hooks.workProgress?.('download', sumProgress([...progress].filter(([id]) => !/:\d+$/.test(id) || !progress.has(id.replace(/:\d+$/, ''))).map(([, p]) => p)));
const waiters = new Map(); // download id → resolve({ ok, error, cancelled }) for downloads made one after another
/** How a download ended: a toast, and a notification when nobody is there to see one. */
function said(id, title, text, ms = 6000) {
  toast(text, ms);
  if (document.hidden) hooks.ciNotify?.({ id: `download:${id}`, kind: 'download', title, body: text, uri: 'chronicle://open' });
}
const waitText = (id) => ({ network: 'waiting for the network', unmetered: 'waiting for Wi-Fi – to use this network, tap Pause and start it again' })[waitsFor.get(id) || waitsFor.get(filesNow.get(id))] || '';

function finished(e) {
  const m = byId(e.id);
  progress.delete(e.id);
  waitsFor.delete(e.id);
  hooks.localWork?.('download', busyCount());
  if (progress.size) tellProgress();
  const w = waiters.get(e.id);
  if (w) {
    waiters.delete(e.id);
    w(e);
    return;
  }
  if (!m) return;
  if (e.ok) {
    od().installed[m.id] = { at: Date.now(), bytes: m.size };
    saveSettings(state.settings);
    said(m.id, '✅ Download ready', `${m.name} is ready – ${m.engine === 'asr' ? 'transcribe recordings in 🎙 Transcribe audio' : m.engine === 'vision' ? 'its models read the pictures in a chat now' : m.engine === 'helper' ? 'run the ⚡ Speed test on the model to see whether guessing ahead is faster on this phone' : isText(m) ? 'pick it in the model list' : 'make pictures in the 🎨 Image Studio'}`);
    if (m.engine === 'helper' || m.engine === 'vision') syncCustom();
    if (isText(m) || m.engine === 'vision') refreshModels(true); // 544: its models now take pictures
  } else if (!e.cancelled) said(m.id, '❌ Download stopped', `${m.name}: ${e.error}`);
  render();
  if (!e.ok) reconcile().catch(() => {}); // what came in can be resumed or deleted from its row
}

/** Would a download leave so little room that Android's browser part may delete the app's database (decision 759)? → what to say, or '' */
const roomLeft = (m, bytes, when) => roomAfter(bytes, [...progress].filter(([id]) => id !== m.id && !(/:\d+$/.test(id) && progress.has(id.replace(/:\d+$/, '')))).reduce((n, [, p]) => n + Math.max(0, (p.total || 0) - (p.done || 0)), 0), when);
const peak = (m) => (m.unzip ? 'While it is unpacked' : undefined); // (the zip and what is in it)
async function download(m) {
  if (!Store) return toast('On-device models run in the Android app');
  if (progress.has(m.id)) return; // already coming in (a second tap on Add)
  const have = onPhone.get(fileName(m))?.bytes || 0;
  const why = device ? whyNot(m, device, have) : ''; // not read yet: no warning made of zeros
  const after = / free – this phone has /.test(why) ? '' : await roomLeft(m, spaceNeeded(m) - have, peak(m));
  if (progress.has(m.id)) return;
  const says = why ? `${m.name} ${why}.` : `${m.name}: ${fmtBytes(m.size - have)} to download.`;
  if ((why || after) && !confirm(after ? `${says} ${after}\n\nDownload it anyway?` : `${says} Download it anyway?`)) return;
  await listen();
  progress.set(m.id, { done: 0, total: m.size });
  hooks.localWork?.('download', busyCount());
  render();
  try {
    if (m.files) return void (await downloadFiles(m));
    await Store.download({ id: m.id, url: mirrorUrl(urlOf(m), m.sha256, od().source), name: fileName(m), size: m.size, sha256: m.sha256, unzip: !!m.unzip, ...(m.unpacked ? { unpacked: m.unpacked } : {}) });
  } catch (err) {
    progress.delete(m.id);
    hooks.localWork?.('download', busyCount());
    toast(`${m.name}: ${err.message}`, 5000);
    render();
  }
}
const cancel = (m) => {
  if (m.files) pausing.add(m.id); // between two files no download is running to stop: the next one is not started
  return Store?.cancel({ id: m.files ? filesNow.get(m.id) || m.id : m.id });
};
const pausing = new Set(); // models made of several files that were paused

// a model made of several files (the DiT models, decision 312): each into the model's folder under the name the
// engine expects, one after another, the whole shown as one download
const filesNow = new Map(); // model id → the id of the file coming in now
async function downloadFiles(m) {
  let done = 0;
  let unmetered; // the network the first one began on goes for all: no next file begins over mobile data by itself
  pausing.delete(m.id);
  try {
    for (const [i, f] of m.files.entries()) {
      if (pausing.has(m.id)) throw new Error('paused');
      const fid = `${m.id}:${i}`;
      filesNow.set(m.id, fid);
      const sub = await Store.addListener('progress', (e) => {
        if (e.id !== fid) return;
        progress.set(m.id, { done: done + (e.done || 0), total: m.size });
        paintRow(m.id);
      });
      const r = await fetchOne(fid, { url: urlOf(f), name: f.local, folder: fileName(m), size: f.size, sha256: f.sha256, ...(unmetered == null ? {} : { unmetered }) }, f.size).finally(() => sub?.remove?.());
      unmetered ??= r.unmetered;
      if (!r.ok) throw new Error(r.cancelled ? 'paused' : r.error);
      done += f.size;
    }
    finished({ id: m.id, ok: true });
  } catch (err) {
    finished({ id: m.id, ok: false, cancelled: err.message === 'paused', error: err.message });
  } finally {
    filesNow.delete(m.id);
    pausing.delete(m.id);
    reconcile(); // what came in so far is on the phone: it can be deleted from its row
  }
}

/** One download, waited for: → { ok, error, cancelled } */
async function fetchOne(id, opts, total) {
  await listen();
  progress.set(id, { done: 0, total });
  hooks.localWork?.('download', busyCount());
  const done = new Promise((res) => waiters.set(id, res));
  try {
    await Store.download({ id, ...opts, url: mirrorUrl(opts.url, opts.sha256, od().source) }); // decision 321
  } catch (err) {
    waiters.delete(id);
    progress.delete(id);
    hooks.localWork?.('download', busyCount());
    return { ok: false, error: err.message };
  }
  return done;
}

// ---------- the NPU (decision 293) ----------
const npuOf = (m) => (m && device ? npuBuild(m, device) : null);
const npuInstalled = (m) => !!(npuOf(m) && od().installed?.[npuOf(m).id]);
let npuBusy = '';
/** What the row says while the build comes in, or why it does not. */
const npuText = (b) => {
  const p = progress.get(b.id);
  return [p?.done ? `NPU build ${Math.floor((p.done / (p.total || 1)) * 100)}%` : 'Downloading the NPU build…', waitText(b.id)].filter(Boolean).join(' · ');
};
/** Pause for a download that is not its row's own model: an NPU build, an upscaler. */
function pauseBtn(id) {
  const b = el('button', 'ghost-btn small', 'Pause');
  b.title = 'Stop for now – what was downloaded is kept, and it resumes from there';
  b.onclick = () => Store?.cancel({ id });
  return b;
}
/** What is still to come of one that came in part of the way, or 0 */
const toGo = (b) => {
  const part = onPhone.get(fileName(b));
  return part?.partial && part.bytes ? b.size - part.bytes : 0;
};
function npuStatus(m, text) {
  const s = document.querySelector(`#models-sheet .od-row[data-id="${m.id}"] .od-npu-status`);
  if (s) s.textContent = text;
}
/** The model's NPU build for this phone's chip (Qualcomm's runtime ships in the app since decision 312). */
async function downloadNpu(m) {
  const b = npuOf(m);
  if (!Store || !b || npuBusy) return;
  npuBusy = m.id;
  const have = onPhone.get(fileName(b))?.bytes || 0;
  const after = await roomLeft(b, spaceNeeded(b) - have, peak(b));
  if (after && !confirm(`The NPU build of ${m.name}: ${fmtBytes(b.size - have)} to download. ${after}\n\nDownload it anyway?`)) return (npuBusy = ''), render();
  render();
  try {
    npuStatus(m, `NPU build for ${b.variant}…`);
    const r = await fetchOne(b.id, { url: urlOf(b), name: fileName(b), size: b.size, sha256: b.sha256, unzip: true }, b.size);
    if (!r.ok) throw new Error(r.cancelled ? 'paused' : r.error);
    od().installed[b.id] = { at: Date.now(), bytes: b.size, variant: b.variant };
    saveSettings(state.settings);
    said(b.id, '✅ Download ready', `${m.name} now makes images on the NPU`, 5000);
  } catch (err) {
    if (err.message !== 'paused') said(b.id, '❌ Download stopped', `${m.name} (NPU): ${err.message}`);
  } finally {
    npuBusy = '';
    render();
    if (!npuInstalled(m)) reconcile().catch(() => {}); // its button: how much is still to come
  }
}

// ---------- 4× upscalers (decision 310) ----------
const upOf = (u) => (device ? upscalerBuild(u, device) : null);
const upInstalled = (u) => !!(upOf(u) && od().installed?.[u.id]);
let upBusy = '';
function upStatus(u, text) {
  const s = document.querySelector(`#od-up-list .od-row[data-id="${u.id}"] .od-size`);
  if (s) s.textContent = text;
}
const upText = (u) => {
  const p = progress.get(`up:${u.id}`);
  return [`${Math.floor(((p?.done || 0) / (p?.total || 1)) * 100)}%`, waitText(`up:${u.id}`)].filter(Boolean).join(' · ');
};
/** An upscaler for this phone's chip. → true when it is on the phone */
async function getUpscaler(u) {
  const b = upOf(u);
  if (!Store || !b || upBusy) return false;
  upBusy = u.id;
  render();
  try {
    upStatus(u, `${u.name}…`);
    const r = await fetchOne(`up:${u.id}`, { url: urlOf(b), name: fileName(b), size: b.size, sha256: b.sha256 }, b.size);
    if (!r.ok) throw new Error(r.cancelled ? 'paused' : r.error);
    od().installed[u.id] = { at: Date.now(), bytes: b.size, variant: b.variant, file: fileName(b) };
    saveSettings(state.settings);
    return true;
  } catch (err) {
    if (err.message !== 'paused') toast(`${u.name}: ${err.message}`, 6000);
    return false;
  } finally {
    upBusy = '';
    render();
    if (!upInstalled(u)) reconcile().catch(() => {});
  }
}
/** Decision 359: the guide reader, downloaded the first time a guide picture is used. */
async function getGuideReader() {
  const g = TURBO_GUIDE;
  const r = await fetchOne(`guide:${g.id}`, { url: urlOf(g), name: g.file, size: g.size, sha256: g.sha256 }, g.size);
  if (!r.ok) throw new Error(r.cancelled ? 'cancelled' : `the guide reader could not be downloaded: ${r.error}`);
  od().installed[g.id] = { at: Date.now(), bytes: g.size, file: g.file };
  saveSettings(state.settings);
}
/** Decision 496: the picture encoder, downloaded once for every Anima Turbo model (13.8 MB, checked by its SHA-256). */
async function getEncoder() {
  const g = TURBO_ENCODER;
  const r = await fetchOne(`enc:${g.id}`, { url: g.url, name: g.file, size: g.size, sha256: g.sha256 }, g.size);
  if (!r.ok) throw new Error(r.cancelled ? 'cancelled' : `the picture encoder could not be downloaded: ${r.error}`);
  od().installed[g.id] = { at: Date.now(), bytes: g.size, file: g.file };
  saveSettings(state.settings);
}
async function removeUpscaler(u) {
  const b = upOf(u);
  if (!confirm(`Delete ${u.name} from this phone (${fmtBytes(b?.size || 0)})?`)) return;
  await stopPictures(`the file of ${u.name} was deleted`);
  await Store?.remove({ name: od().installed?.[u.id]?.file || fileName(b) }).catch(() => {});
  delete od().installed[u.id];
  saveSettings(state.settings);
  render();
}
function upRow(u) {
  const b = upOf(u);
  const r = el('div', 'od-row');
  r.dataset.id = u.id;
  const head = el('div', 'od-row-head');
  head.append(el('b', null, u.name), engineBadge(u), el('span', 'od-badge', 'NPU'));
  if (upInstalled(u)) head.append(el('span', 'od-badge ok', 'on this phone'));
  r.append(head, el('div', 'od-desc', u.desc), el('div', 'dim od-size', progress.has(`up:${u.id}`) ? upText(u) : [fmtBytes(b.size), u.license].filter(Boolean).join(' · ')));
  const acts = el('div', 'row gap-sm wrap od-acts');
  if (upBusy === u.id) acts.append(el('span', 'dim', 'Downloading…'), pauseBtn(`up:${u.id}`));
  else if (upInstalled(u)) {
    const del = iconOnly('🗑', 'Delete');
    del.onclick = () => removeUpscaler(u);
    acts.append(del);
  } else {
    const dl = el('button', 'ghost-btn small', toGo(b) ? `⬇ Resume · ${fmtBytes(toGo(b))} to go` : `⬇ Download ${fmtBytes(b.size)}`);
    dl.disabled = !!upBusy || !!npuBusy;
    dl.onclick = () => getUpscaler(u);
    acts.append(dl);
  }
  r.append(acts);
  return r;
}

/** Why a model cannot be taken off the phone right now, or ''. */
const inUseNow = (m) => {
  if (m.engine === 'asr') return ''; // (removeModel asks the transcriber)
  if (isText(m) || m.engine === 'helper' || m.engine === 'vision') return localBusy() ? 'A model on this phone is writing – wait for it, or stop it first.' : '';
  return picBusy() ? 'A picture is being made – wait for it, or stop it first.' : '';
};
/** What else stops working without it: a helper serves every Gemma 4 model of its size (347 review). Settings › Storage says it too (decision 709). */
const losesWith = (m) => (m.engine === 'vision' ? 'The models it fits then no longer read pictures.' : m.engine === 'helper' ? (m.custom ? `The models from ${m.repo} then write without it.` : 'Every Gemma 4 model of its size then writes without it.') : '');
async function remove(m) {
  const busy = inUseNow(m); // said before the question, and nothing is broken off (decision 650)
  if (busy) return toast(busy, 4000);
  if (!confirm(`Delete ${m.name} from this phone (${fmtBytes(m.size)})?${losesWith(m) && ' ' + losesWith(m)}`)) return;
  await removeModel(m).catch((e) => toast(`${m.name}: ${e.message}`, 4000));
}
/** A model taken off the phone with everything that goes with it (asked first by the caller). → false when it could not go now, throws while it is still being downloaded */
async function removeModel(m) {
  const busy = inUseNow(m);
  if (busy) return toast(busy, 4000), false;
  const nb = IMAGE_MODELS.includes(m) && device ? npuBuild(m, device) : null;
  if (nb && progress.has(nb.id)) await Store?.cancel({ id: nb.id }).catch(() => {}); // its NPU build, half-way
  if (m.engine === 'asr') {
    if (hooks.asrBusyWith?.(m)) return toast('It is transcribing – stop that first.', 4000), false;
  } else if (isText(m) || m.engine === 'helper' || m.engine === 'vision') await unloadFile(fileName(m), `the file of ${m.name} was deleted`);
  else await stopPictures(`the file of ${m.name} was deleted`);
  // the phone's side knows what still comes in, also when the page has started anew since: it stays, and that is said
  const no = await Store?.remove({ name: fileName(m) }).then(() => '', (e) => String(e?.message || e));
  if (/still being downloaded/.test(no)) throw new Error(no);
  delete od().installed[m.id];
  if (od().encSizes) delete od().encSizes[m.id]; // decision 494: its enc.bin went with its folder
  // its NPU build goes with it (the shared NPU runtime stays for the others)
  for (const id of Object.keys(od().installed)) if (id === `${m.id}-npu`) {
    await Store?.remove({ name: id }).catch(() => {});
    delete od().installed[id];
  }
  // your own image model goes from the list with its folder (decision 318)
  if (m.own) {
    od().own = (od().own || []).filter((x) => x.id !== m.id);
    if (od().image?.model === m.id) delete od().image.model;
  }
  // a helper: the models it guessed for write without it at once, and what the speed test found with it goes (347 review)
  if (m.engine === 'vision') syncCustom(); // 544: its models no longer take pictures (the list is refreshed below)
  if (m.engine === 'helper') {
    // only the models this helper guessed for (decision 471: every model with any helper was switched off)
    for (const [id, d] of Object.entries(od().draft || {})) if (d?.helper === true && helperFor(byId(id))?.id === m.id) od().draft[id] = { ...d, draft: 0, helper: false, helperWhy: 'it was deleted' };
    syncCustom();
  }
  // one added from Hugging Face goes from the list with its file
  if (m.custom) {
    od().custom = (od().custom || []).filter((x) => x.id !== m.id);
    if (od().draft) delete od().draft[m.id];
    if (od().info) delete od().info[m.id];
    syncCustom();
  }
  saveSettings(state.settings);
  if (m.engine === 'vision') refreshModels(true);
  if ((isText(m) || m.custom) && m.engine !== 'vision' && m.engine !== 'helper') {
    // out of the list and out of use at once – the list may not come back (offline, no key) to move the choice
    const id = modelIdOf(m);
    state.models = state.models.filter((x) => x.id !== id);
    if (state.settings.model === id) delete state.settings.model;
    for (const c of state.convs || []) if (c.modelPin === id) delete c.modelPin;
    saveSettings(state.settings);
    updateModelUI?.();
    refreshModels(true);
  }
  render();
}

/**
 * Settings › Storage (decision 514): the models folder's entries named as the app knows them, and taken away the way
 * the model list's 🗑 does (with its NPU build, out of the picker) – or, for a file the app has no model for, deleted.
 */
const storageEntries = () => [...all(), TURBO_GUIDE, TURBO_ENCODER, ...(device ? [...IMAGE_MODELS.map((m) => npuBuild(m, device)), ...UPSCALERS.map((u) => upscalerBuild(u, device))].filter(Boolean) : [])];
hooks.storageModel = (name) => {
  const m = storageEntries().find((x) => fileName(x) === name);
  if (m) {
    // decision 759, what the list says of it. own: made or added from a file, it cannot be downloaded again; npu: the folder that goes with it
    const id = modelIdOf(m);
    const used = isText(m) && (state.settings.model === id || (state.convs || []).some((c) => c.modelPin === id));
    const npu = IMAGE_MODELS.includes(m) && od().installed?.[`${m.id}-npu`] ? `${m.id}-npu` : '';
    const note = [m.custom && m.repo ? `from Hugging Face (${m.repo})` : '', used ? 'your chats use it now' : ''].filter(Boolean).join(' · ');
    const loses = [losesWith(m), npu && 'Its NPU build goes too.', used && 'Your chats use it now: they go on with another model.'].filter(Boolean).join(' ');
    return { label: m.name, loses, note, npu, own: !!m.own, kind: isText(m) || m.engine === 'helper' || m.engine === 'vision' ? 'text' : m.engine === 'asr' ? 'speech' : 'image' };
  }
  if (name === NEUTTS_FOLDER) return { label: 'NeuTTS Mini 1 (voice)', kind: 'speech', note: 'its files are fetched from Hugging Face and picked by hand' };
  if (name === SHARED_ENCODER) return { label: 'Anima Turbo picture encoder (shared)', kind: 'image', own: true, note: 'added from your file' };
  const own = (od().own || []).find((x) => x.id === name);
  if (own) return { label: own.name || name, kind: 'image', own: true }; // (your own file: it cannot be downloaded again)
  if (/\.part$/.test(name)) return { label: `${name.replace(/\.part$/, '')} – a download left part of the way`, kind: 'partial' };
  return null;
};
hooks.storageRemoveModel = async (name) => {
  const m = storageEntries().find((x) => fileName(x) === name);
  if (m && (await removeModel(m)) === false) return false;
  if (!m) {
    await unloadFile(name, 'a file was deleted in Storage');
    await stopPictures('a file was deleted in Storage');
    await Store?.remove({ name: name.replace(/\.part$/, '') }); // refused while it is being downloaded: said, not "deleted"
  }
  await reconcile();
  return true;
};

/** As picking it in the model list: the model chats use (a roleplay whose preset picks the model keeps it for this chat). */
async function useInChat(m) {
  const id = modelIdOf(m);
  if (!state.models.some((x) => x.id === id)) await refreshModels(true);
  // as the picker (decision 303): a chat whose preset or character picks the model keeps this one for itself
  if (hooks.ccLeave?.() === false) return; // a chat that had picked Claude Code is a normal chat again (not while it writes)
  const here = hooks.modelHere?.();
  if (here?.decides && state.current) {
    if (id === here.base) delete state.current.modelPin;
    else state.current.modelPin = id;
    persist(state.current);
  } else {
    state.settings.model = id;
  }
  saveSettings(state.settings);
  updateModelUI?.();
  const warn = memoryWarning(m, device);
  toast(`Now using ${m.name} on this phone${here?.decides ? ' in this chat' : ''}.${warn ? ' ' + warn : ''}`, 5000);
  openSheet('#models-sheet', false);
}

function sizeLine(m) {
  const p = progress.get(m.id);
  if (p) return [`${fmtBytes(p.done)} of ${fmtBytes(p.total || m.size)}`, `${Math.floor(((p.done || 0) / (p.total || m.size)) * 100)}%`, waitText(m.id)].filter(Boolean).join(' · ');
  return [fmtBytes(m.size), m.params, m.license].filter(Boolean).join(' · ');
}

/** A GGUF's CPU, GPU or NPU, as set in its ⚙ (decision 337; the NPU, 427): it was always "CPU", even with the GPU chosen. */
function whereBadge(m, b = el('span', 'od-badge od-where')) {
  const where = tuned(m).backend;
  b.textContent = where === 'gpu' ? 'GPU' : where === 'npu' ? 'NPU' : 'CPU';
  b.title = { gpu: 'Set to the GPU (Snapdragon Adreno), else the CPU – ⚙ › Runs on', npu: "Set to the Snapdragon's NPU (experimental), else the CPU – ⚙ › Runs on" }[where] || "Runs on the phone's CPU with llama.cpp – a Snapdragon's GPU or NPU can be chosen in ⚙ › Runs on";
  return b;
}
/** The engine that runs it (decision 424): LiteRT-LM, llama.cpp, local-dream… */
function engineBadge(m) {
  const e = engineOf(m);
  if (!e) return null;
  const b = el('span', `od-badge od-engine od-engine-${e.id}`, e.name);
  b.title = e.title;
  return b;
}
function row(m) {
  const rec = IMAGE_MODELS.includes(m) && chroniclePick(m, device);
  const r = el('div', rec ? 'od-row od-rec' : 'od-row');
  r.dataset.id = m.id;
  const head = el('div', 'od-row-head');
  head.append(el('b', null, m.name));
  const eng = engineBadge(m);
  if (eng) head.append(eng);
  if (rec) head.append(Object.assign(el('span', 'od-badge od-rec-badge', "★ Chronicle's pick"), { title: "Built for Chronicle and this phone's chip: LoRAs at every size, up to 1024 × 1024" }));
  if (m.gpu) head.append(el('span', 'od-badge', 'GPU'));
  if (m.engine === 'llama') head.append(whereBadge(m));
  if (m.mtp && !helperFor(m)) head.append(Object.assign(el('span', 'od-badge', 'MTP'), { title: 'Carries a multi-token-prediction head that can guess tokens ahead – on only if a speed test shows it is faster on this phone' }));
  if (m.custom) head.append(Object.assign(el('span', 'od-badge', 'from Hugging Face'), { title: `${m.repo} · ${m.path}` }));
  if (m.moe) head.append(Object.assign(el('span', 'od-badge', 'experts'), { title: 'A mixture of experts: each word uses only part of its weights, so it can run from a file bigger than the RAM (on the CPU, slower)' }));
  if (m.draft) head.append(Object.assign(el('span', 'od-badge', 'draft head'), { title: 'Guesses a few tokens ahead and checks them in one pass – about 1.3–1.8× faster replies on the GPU' }));
  // which chip its NPU build was made for, against this phone's (decision 338)
  const fit = IMAGE_MODELS.includes(m) ? chipFit(m, device) : null;
  if (fit) head.append(Object.assign(el('span', `od-badge od-chip${fit.exact ? ' ok' : ''}`, fit.label), { title: fit.title }));
  if (installed(m)) head.append(el('span', 'od-badge ok', 'on this phone'));
  r.append(head, el('div', 'od-desc', m.desc), el('div', 'dim od-size', sizeLine(m)));
  // a helper or a vision file (decision 544): which models on the phone it is for – it is set up in their ⚙
  if (m.engine === 'helper' || m.engine === 'vision') r.append(el('div', 'hint od-extra-for', extraFor(m)));
  const npu = IMAGE_MODELS.includes(m) ? npuOf(m) : null;
  if (npu) {
    const line = el('div', 'od-npu');
    if (npuInstalled(m)) line.append(el('span', 'od-badge ok', '⚡ NPU'), el('span', 'dim', ' 3–5× faster on this phone’s Snapdragon NPU'));
    else if (npuBusy === m.id) line.append(el('span', 'dim od-npu-status', npuText(npu)), ' ', pauseBtn(npu.id));
    else {
      const b = el('button', 'ghost-btn small', toGo(npu) ? `⚡ Resume the NPU build · ${fmtBytes(toGo(npu))} to go` : `⚡ NPU build ${fmtBytes(npu.size)}`);
      b.title = 'Makes images 3–5× faster on the Snapdragon NPU, and up to 1024 × 1024';
      b.disabled = !!npuBusy;
      b.onclick = () => downloadNpu(m);
      line.append(b, el('span', 'dim', ' 3–5× faster on this phone'));
    }
    r.append(line);
  }
  if (asrBroken(m)) r.append(el('div', 'hint od-broken', `Not working: ${asrBroken(m)}.`)); // decision 461
  const why = !installed(m) && device && whyNot(m, device, onPhone.get(fileName(m))?.bytes);
  if (why) r.append(el('div', 'hint od-why', `Not for this phone: ${why}`));
  else if (streamsHere(m, device)) r.append(el('div', 'hint od-streams', STREAMS_NOTE));
  const bar = el('div', 'od-bar');
  const p = progress.get(m.id);
  bar.hidden = !p;
  if (p) bar.append(Object.assign(el('i'), { style: `width:${Math.floor(((p.done || 0) / (p.total || m.size)) * 100)}%` }));
  r.append(bar);
  const acts = el('div', 'row gap-sm wrap od-acts');
  if (p) {
    const b = el('button', 'ghost-btn small', 'Pause');
    b.title = 'Stop for now – what was downloaded is kept, and it resumes from there';
    b.onclick = () => cancel(m);
    acts.append(b);
  } else if (installed(m)) {
    if (isText(m)) {
      const use = el('button', 'primary-btn small', 'Use this model');
      use.onclick = () => useInChat(m);
      acts.append(use);
    }
    if (m.engine === 'llama') {
      const t = speedBusy === m.id ? el('button', 'ghost-btn small od-speed', 'Testing…') : iconOnly('⚡', 'Speed test', 'ghost-btn small od-speed');
      t.title = `Speed test: measures replies on this phone with ${countsSaid()} threads (1, 2 and 4 on the GPU)${m.mtp && !helperFor(m) ? `, and with the MTP head guessing ${draftsSaid()} tokens ahead and without it,` : helperOn(m) ? `, and with the helper model guessing ${draftsSaid()} tokens ahead and without it,` : ''} and keeps the fastest`;
      t.disabled = !!speedBusy;
      t.onclick = () => speedTest(m);
      acts.append(t);
    }
    if (isText(m)) {
      const g = iconOnly('⚙', 'Settings', 'ghost-btn small od-gear' + (openSet === m.id ? ' on' : ''));
      g.title = 'Settings: chat length, reply length, threads, samplers…';
      g.setAttribute('aria-expanded', String(openSet === m.id));
      g.onclick = () => {
        openSet = openSet === m.id ? '' : m.id;
        render();
      };
      acts.append(g);
    }
    if (m.family === 'anima') acts.append(animaOptions(m));
    if (familyOf(m) === 'animaturbo') acts.append(encoderButton(m));
    if (m.engine === 'asr' && !asrBroken(m)) {
      const t = el('button', 'primary-btn small', '🎙 Transcribe');
      t.onclick = () => hooks.openTranscribe?.();
      acts.append(t);
    }
    const del = iconOnly('🗑', 'Delete');
    del.disabled = speedBusy === m.id; // not while it is being measured
    del.onclick = () => remove(m);
    acts.append(del);
  } else {
    const part = onPhone.get(fileName(m));
    const dl = el('button', 'ghost-btn small', part?.bytes ? `⬇ Resume · ${fmtBytes(m.size - part.bytes)} to go` : `⬇ Download ${fmtBytes(m.size)}`);
    dl.onclick = () => download(m);
    acts.append(dl);
    // a download paused or failed half-way (decision 312 review: a DiT model can leave GBs): what came in can go
    if (part?.bytes) {
      const x = el('button', 'ghost-btn small', `🗑 Delete the ${fmtBytes(part.bytes)} downloaded`);
      x.onclick = async () => {
        if (!confirm(`Delete the part of ${m.name} downloaded so far (${fmtBytes(part.bytes)})?`)) return;
        await Store?.remove({ name: fileName(m) }).catch(() => {});
        onPhone.delete(fileName(m));
        render();
      };
      acts.append(x);
    }
    if (m.custom) {
      const x = el('button', 'ghost-btn small', '✕ Remove');
      x.title = 'Take it off this list';
      x.onclick = () => forget(m);
      acts.append(x);
    }
  }
  if (m.engine === 'llama' && installed(m) && (m.mtp || od().draft?.[m.id])) r.append(el('div', 'dim od-mtp', mtpLine(m)));
  if (installed(m) && isText(m)) {
    const t = tuned(m);
    r.append(el('div', 'dim od-tuned', summaryLine(m, t)));
  }
  r.append(acts);
  if (openSet === m.id && installed(m) && isText(m)) r.append(settingsPanel(m));
  return r;
}

// ---------- each text model's settings (decision 298) ----------
let openSet = '';
const fmtK = (n) => (n >= 1024 ? `${n / 1024}K` : String(n));
/** "8K chat · replies up to 1K · 4 threads · MTP auto" – what the model runs with, under its name. */
function summaryLine(m, t) {
  const parts = [`${fmtK(t.ctx)}-token chat`, t.maxOut ? `replies up to ${fmtK(t.maxOut)}` : 'replies as the chat asks'];
  const dev = t.backend === 'npu' ? 'NPU' : 'GPU';
  if (m.engine === 'llama') parts.push(t.backend === 'gpu' || t.backend === 'npu' ? (t.threads || t.gpuThreads ? `${dev}, ${t.threads || t.gpuThreads} CPU thread${(t.threads || t.gpuThreads) === 1 ? '' : 's'}` : dev) : t.threads ? `${t.threads} threads` : 'fast cores');
  else parts.push({ auto: 'GPU when it can', gpu: 'GPU', cpu: 'CPU' }[t.backend]);
  const sp = Object.entries(t.samplers).filter(([, v]) => v != null).length;
  if (t.thinkBudget) parts.push(`thinking up to ${fmtK(t.thinkBudget)} tokens`); // decision 348
  if (m.engine === 'llama' && !t.ngram) parts.push('no guesses from the chat'); // decision 349
  if (sp) parts.push(`${sp} sampler${sp === 1 ? '' : 's'} set`);
  return parts.join(' · ');
}
const saveModelSetting = (m, key, value) => saveModelSettings(m, { [key]: value });
/** Several of a model's settings at once; keepLoaded: the model in memory is not let go (a reply is about to use it). */
function saveModelSettings(m, patch, { keepLoaded = false } = {}) {
  const all = (od().settings ||= {});
  const s = { ...(all[m.id] || {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === '' || value == null || Number.isNaN(value)) delete s[key];
    else s[key] = value;
  }
  if (Object.keys(s).length) all[m.id] = s;
  else delete all[m.id];
  syncCustom();
  saveSettings(state.settings);
  // the GPU chosen again: a model the GPU once closed the app with is tried there again (decision 309 review)
  // the NPU chosen again (decision 427): its own record, the same way
  if (m.engine === 'llama' && patch.backend === 'npu') {
    retryGpu(m, 'npu');
    if (od().npuCrashed?.[m.id]) {
      delete od().npuCrashed[m.id];
      saveSettings(state.settings);
    }
  }
  if (m.engine === 'llama' && patch.backend === 'gpu') {
    retryGpu(m);
    // and its helper with it (decision 351), kept (351 review: it was deleted after the save)
    if (od().helperCrashed?.[m.id]) {
      delete od().helperCrashed[m.id];
      saveSettings(state.settings);
    }
  }
  // the model in memory runs with what it was loaded with: let it go, so the next reply loads it as now set (another
  // thread count needs no load: the engine takes it with the next reply – decision 685)
  if (!keepLoaded && loadedLocal()?.id === m.id && !localBusy() && Object.keys(patch).some((k) => ['ctx', 'backend', 'mtp', 'draft'].includes(k))) unloadLocal(`its settings were changed (${Object.keys(patch).join(', ')})`);
  refreshModels(true); // the model list says the new chat length
  const r = document.querySelector(`#models-sheet .od-row[data-id="${m.id}"] .od-tuned`);
  if (r) r.textContent = summaryLine(m, tuned(m));
  const where = document.querySelector(`#models-sheet .od-row[data-id="${m.id}"] .od-where`);
  if (where) whereBadge(m, where);
  // decision 471: and the guessing line, which says ⚙'s On or Off now
  const mtpEl = document.querySelector(`#models-sheet .od-row[data-id="${m.id}"] .od-mtp`);
  if (mtpEl && 'mtp' in patch) mtpEl.textContent = mtpLine(m);
  // its ⚙ open: shown as now set
  const panel = document.querySelector(`#models-sheet .od-row[data-id="${m.id}"] .od-set`);
  if (panel && 'ctxRefused' in patch) panel.replaceWith(settingsPanel(m));
}
// a LiteRT-LM file that would not load at a longer chat than its own (decision 307): back to its own, and that length
// is not offered again – the reply is asked once more at once
// what the engine read from a GGUF (its kind and width): kept, so its helper model is offered (decision 347)
setOnModelInfo((m, info) => {
  if (!m?.id) return;
  const was = od().info?.[m.id];
  if (was?.arch === info.arch && was?.nEmbd === info.nEmbd && was?.ownHead === info.ownHead && (info.visionWhy === undefined || was?.visionWhy === info.visionWhy)) return;
  if (info.visionWhy === undefined && was?.visionWhy) info = { ...info, visionWhy: was.visionWhy }; // 544: kept until the next reply with a picture
  od().info = { ...(od().info || {}), [m.id]: info };
  syncCustom();
  saveSettings(state.settings);
});
setOnLengthRefused((m, n) => {
  // the reply is asked again at once: the model is not let go under it
  saveModelSettings(m, { ctxRefused: n, ctx: '' }, { keepLoaded: true });
  toast(`${m.name} would not load with a ${fmtK(n)}-token chat on this phone – back to ${fmtK(m.ctx)}`, 7000);
});
/**
 * A Gemma 4 GGUF's helper model (decision 347): a small model that guesses the next tokens, which the big one checks
 * several at a time – faster where checking a few costs about as much as writing one (the GPU). Downloaded once for
 * every model of that size; used when the speed test finds it faster, or always / never as set here.
 */
function helperRow(m, pick) {
  const h = helperFor(m);
  const box = el('div', 'od-helper');
  if (!od().installed?.[h.id]) {
    const p = progress.get(h.id);
    const b = el('button', 'ghost-btn small', p ? 'Downloading the helper…' : `Download the ${h.name} (${fmtBytes(h.size)})`);
    b.disabled = !!p;
    b.onclick = () => download(h);
    box.append(el('span', null, 'Helper model'), b, el('small', 'dim', `A small model ${h.custom ? `from the same repo (${h.repo}, ${h.license})` : `from Google (${h.repo}, ${h.license})`} that guesses the next words for this one to check a few at a time – the reply stays the same, it can only come faster, mostly on the GPU. The ⚡ Speed test then finds whether it is faster here.`));
    return box;
  }
  box.append(pick('Helper model', 'mtp', [['', 'As the speed test found (default)'], ['on', 'On'], ['off', 'Off']], `${h.name} is on the phone (${fmtBytes(h.size)}): it guesses the next words for this model to check a few at a time. The ⚡ Speed test tries it.`));
  const del = el('button', 'ghost-btn small', 'Delete the helper');
  del.disabled = !!speedBusy; // not while a speed test runs with it (347 review)
  del.onclick = () => remove(h);
  box.append(del);
  return box;
}
/** Decision 544: the models on the phone a helper or vision file is for, said on its card. */
function extraFor(x) {
  const fits = allTextModels().filter((m) => m.engine === 'llama' && installed(m) && (x.engine === 'vision' ? visionsFor(m).some((v) => v.id === x.id) : helperFor(m)?.id === x.id));
  const what = x.engine === 'vision' ? 'Reads pictures for' : 'Guesses ahead for';
  if (fits.length) return `${what}: ${fits.map((m) => m.name).join(', ')} – set it up in the model's ⚙.`;
  return x.engine === 'vision' ? `No model it fits is on this phone${x.repo ? ` (it is for the models of ${x.repo})` : ''}.` : `No model from ${x.repo} is on this phone, so nothing uses it.`;
}

// ---------- a model's helper and vision files from its Hugging Face repo (decision 544) ----------
const repoLook = new Map(); // repo → the promise of its files, once a session
function repoFilesOf(repo) {
  if (!repoLook.has(repo)) {
    const p = ggufFiles(repo);
    repoLook.set(repo, p);
    p.catch(() => repoLook.delete(repo)); // asked again next time
  }
  return repoLook.get(repo);
}
/** The ⚙'s files: the repo's helper ("mtp-…") and vision ("mmproj-…") files, and ggml-org's Gemma 4 vision file that fits. */
function repoExtras(m) {
  const box = el('div', 'od-repo-extras');
  box.append(el('span', 'od-set-row-title', 'Vision and helper files'));
  const list = el('div', 'od-repo-list');
  box.append(list);
  const v = visionOn(m);
  const why = od().info?.[m.id]?.visionWhy;
  const state = el('small', 'dim od-vision-state', v ? (why ? `Pictures: its vision file (${v.name}) was not used – ${why}.` : `Reads pictures in the chat with ${v.name}${llamaWhere(settingsOf(m)) === 'npu' ? ' (the vision file runs on the CPU beside the NPU)' : ''}.`) : 'Without a vision file it does not see pictures: another model describes them for it, when one is set up.');
  box.append(state);
  const line = (x, what, hint, add) => {
    const r = el('div', 'od-hf-file od-repo-file');
    r.dataset.kind = what;
    const here = installed(x);
    const p = progress.get(x.id);
    r.append(el('span', null, `${what === 'vision' ? '👁 Vision' : '⚡ Helper'} · ${x.path ? x.path.split('/').pop() : x.name} · ${fmtBytes(x.size)}${here ? ' · on this phone' : ''}`));
    if (hint) r.append(el('small', 'dim', hint));
    // not a primary button: the card's one is "Use this model"
    const b = el('button', 'ghost-btn small', here ? 'Delete' : p ? 'Downloading…' : '⬇ Download');
    b.disabled = !!p || (here && !!speedBusy);
    b.onclick = () => (here ? remove(x) : add());
    r.append(b);
    list.append(r);
  };
  const builtIn = () => {
    for (const x of visionsFor(m).filter((x) => VISIONS.includes(x))) line(x, 'vision', `ggml-org's, in 8 bits – about half the size of a BF16 one; made for Gemma 4 ${x.nEmbd === 1536 ? 'E2B' : 'E4B'} and its fine-tunes.`, () => download(x));
  };
  if (!m.repo || !m.custom) {
    builtIn();
    if (!list.childElementCount) list.append(el('small', 'dim', 'No vision file is known for this model.'));
    return box;
  }
  list.append(el('small', 'dim od-repo-wait', `Looking in ${m.repo}…`));
  repoFilesOf(m.repo)
    .then((info) => {
      list.innerHTML = '';
      const extras = info.files.filter((f) => isHelperGguf(f) || isVisionGguf(f));
      for (const f of extras) {
        const x = byId(`hf-${f.sha256.slice(0, 12)}`) || { ...customFromHf(info, f), engine: isVisionGguf(f) ? 'vision' : 'helper' };
        const vis = isVisionGguf(f);
        line(x, vis ? 'vision' : 'helper', vis ? 'Lets this model read the pictures in a chat.' : `Guesses the next words for the models of this repo (on the CPU or the GPU – not the NPU).`, () => addHf(info, f));
      }
      builtIn();
      if (!list.childElementCount) list.append(el('small', 'dim', `${m.repo} has no helper or vision file.`));
    })
    .catch((err) => {
      list.innerHTML = '';
      builtIn();
      list.append(el('small', 'dim', `Could not look in ${m.repo}: ${err.message}`));
    });
  return box;
}

function settingsPanel(m) {
  const s = settingsOf(m);
  const box = el('div', 'od-set');
  const pick = (label, key, options, hint, cur) => {
    const f = el('label', 'od-set-row');
    f.append(el('span', null, label));
    const sel = el('select', 'field');
    for (const [v, t] of options) sel.append(Object.assign(el('option', null, t), { value: String(v) }));
    sel.value = String(cur ?? s[key] ?? options[0][0]);
    sel.onchange = () => saveModelSetting(m, key, sel.value === '' ? '' : /^\d+$/.test(sel.value) ? Number(sel.value) : sel.value);
    f.append(sel);
    if (hint) f.append(el('small', 'dim', hint));
    return f;
  };
  const num = (label, key, min, max, step, def, hint) => {
    const f = el('label', 'sampler-f'); // the same fields as a chat's and a character's samplers
    f.append(el('span', null, label));
    const i = el('input', 'field');
    Object.assign(i, { type: 'number', min, max, step, placeholder: `${def} (default)`, inputMode: 'decimal' });
    if (s[key] != null) i.value = String(s[key]);
    i.onchange = () => {
      const v = i.value.trim() === '' ? '' : Math.max(min, Math.min(max, Number(i.value)));
      if (v !== '') i.value = String(v);
      saveModelSetting(m, key, v);
    };
    f.append(i);
    if (hint) f.append(el('small', 'dim', hint));
    return f;
  };
  const ctxs = ctxChoices(m);
  box.append(pick('Chat length', 'ctx', ctxs.map((n) => [n, `${fmtK(n)} tokens${n === m.ctx ? ' (default)' : ''}`]), m.engine === 'llama' ? 'Longer keeps more of the chat, takes more memory and reads a new chat more slowly.' : `Longer keeps more of the chat, takes more memory and reads a new chat more slowly. Past ${fmtK(m.ctx)} the file may not load on this phone – then the app goes back to ${fmtK(m.ctx)} by itself.`, ctxs.includes(Number(s.ctx)) ? s.ctx : m.ctx));
  if (s.ctxRefused) {
    const again = el('button', 'link-btn od-ctx-again', `Offer ${fmtK(s.ctxRefused)} and longer again`);
    again.onclick = () => saveModelSetting(m, 'ctxRefused', '');
    const note = el('p', 'hint od-ctx-refused', `${fmtK(s.ctxRefused)} would not load on this phone, so longer is not offered. `);
    note.append(again);
    box.append(note);
  }
  box.append(pick('Longest reply', 'maxOut', [['', 'As the chat asks (default)'], ...OUT_STEPS.map((n) => [n, `${fmtK(n)} tokens`])], ''));
  if (m.engine === 'llama') {
    box.append(pick('Runs on', 'backend', [['', 'CPU (default)'], ['gpu', 'GPU (Snapdragon Adreno), else the CPU'], ['npu', 'NPU (Snapdragon, experimental), else the CPU']], "The GPU reads a long chat faster and keeps the CPU cooler. Made for Adreno 7xx/8xx (Snapdragon 8 Gen 3, 8 Elite…); a phone it cannot use stays on the CPU. Q4_0 files run fastest there. The NPU (Snapdragon 8 Gen 2 and newer, llama.cpp's Hexagon backend – experimental) mostly reads a long chat faster and runs cooler; writing may be no faster than the CPU. Q4_0 files run fastest there too; Q8_0 and K-quant (Q4_K_M…) files run as well. A big model is split across the NPU's sessions. No helper model on it. ⚡ Speed test compares it with the CPU."));
    // set to the NPU, kept on the CPU because the NPU once closed the app with it (decision 427)
    if (s.backend === 'npu' && od().npuCrashed?.[m.id]) {
      const said = od().npuCrashed[m.id];
      const note = el('p', 'hint od-gpu-crashed', `It runs on the CPU: the NPU closed the app the last time this model ran on it.${typeof said === 'string' ? ` Android said: ${said}.` : ''} `);
      const again = el('button', 'link-btn od-gpu-again', 'Try the NPU again');
      again.onclick = async () => {
        if (localBusy()) return toast('Wait for the reply to finish, then try again.', 4000);
        await retryGpu(m, 'npu');
        if (loadedLocal()?.id === m.id) await unloadLocal('you tapped “Try the NPU again”');
        delete od().npuCrashed[m.id];
        saveSettings(state.settings);
        toast(`${m.name} tries the NPU with the next reply. If the app closes, it goes back to the CPU.`, 6000);
        render();
      };
      note.append(again);
      box.append(note);
    }
    // set to the GPU, kept on the CPU because the GPU once closed the app with it (decision 341): choosing the GPU
    // again could not be done – it was chosen already
    // remembered per model, so it shows also when the model is not in memory (341 review)
    if (s.backend === 'gpu' && od().gpuCrashed?.[m.id]) {
      const said = od().gpuCrashed[m.id];
      const note = el('p', 'hint od-gpu-crashed', `It runs on the CPU: the GPU closed the app the last time this model ran on it.${typeof said === 'string' ? ` Android said: ${said}.` : ''} `);
      const again = el('button', 'link-btn od-gpu-again', 'Try the GPU again');
      again.onclick = async () => {
        // a reply under way holds the engine: the model could not be let go of, so nothing would change yet
        if (localBusy()) return toast('Wait for the reply to finish, then try again.', 4000);
        await retryGpu(m);
        if (loadedLocal()?.id === m.id) await unloadLocal('you tapped “Try the GPU again”'); // the next reply loads it on the GPU
        delete od().gpuCrashed[m.id];
        if (od().helperCrashed) delete od().helperCrashed[m.id]; // the phone forgot both (351 review)
        saveSettings(state.settings);
        toast(`${m.name} tries the GPU with the next reply. If the app closes, it goes back to the CPU.`, 6000);
        render();
      };
      note.append(again);
      box.append(note);
    } else if (s.backend === 'gpu' && od().helperCrashed?.[m.id]) {
      // decision 351: the app closed while its helper ran on the GPU with it – the model keeps the GPU, without the helper
      const said = od().helperCrashed[m.id];
      const note = el('p', 'hint od-gpu-crashed', `It runs on the GPU without its helper model: the app closed the last time the helper ran there with it.${typeof said === 'string' ? ` Android said: ${said}.` : ''} `);
      const again = el('button', 'link-btn od-gpu-again', 'Try the GPU again');
      again.onclick = async () => {
        if (localBusy()) return toast('Wait for the reply to finish, then try again.', 4000);
        await retryGpu(m);
        if (loadedLocal()?.id === m.id) await unloadLocal('you tapped “Try the GPU again”');
        delete od().helperCrashed[m.id];
        if (od().gpuCrashed) delete od().gpuCrashed[m.id];
        saveSettings(state.settings);
        toast(`${m.name} tries its helper on the GPU with the next reply. If the app closes, the helper is left out again.`, 6000);
        render();
      };
      note.append(again);
      box.append(note);
    }
    // decision 349: what followed the same words earlier in the chat is guessed, then checked
    box.append(pick('Guesses from the chat', 'ngram', [['', 'On (default)'], ['off', 'Off']], 'When the reply repeats words already in the chat (a rewrite, a quote, code being edited), what came next there is guessed and checked several words at a time – up to about 3× faster there in tests, with the same reply, and no slower otherwise. In Qwen3.5 and LFM2 a guess is shorter (at most 4 tokens, or as many as the MTP head guesses), as far as their memory can go back; some models of that kind (Mamba, RWKV, Jamba…) cannot use them at all.'));
    // decision 348: a thought cut after so many tokens, then the answer
    box.append(pick('Thinking budget', 'thinkBudget', [['', 'No limit (default)'], ...THINK_STEPS.map((n) => [n, `${fmtK(n)} tokens`])], 'With 🧠 thinking on: the thought ends after this many tokens and the model answers – sooner, but a hard question may get a worse answer. For models that think (Qwen3, Gemma 4, DeepSeek R1…). 512 tokens of the reply are always kept for the answer, so in a short chat the thought may end sooner.'));
    box.append(pick('CPU threads', 'threads', [['', "The phone's fast cores (default)"], ...[1, 2, 3, 4, 5, 6, 8].map((n) => [n, `${n}`])], `The threads that write the reply (the chat is read with every fast core). More is not always faster: the ⚡ Speed test tries ${countsSaid()} (1, 2 and 4 on the GPU, which needs few) and keeps the fastest when this is left at the default.`));
    box.append(repoExtras(m)); // decision 544
    if (m.mtp && !helperFor(m)) box.append(pick('MTP head', 'mtp', [['', 'As the speed test found (default)'], ['on', 'On'], ['off', 'Off']], ''));
    else if (helperFor(m)) box.append(helperRow(m, pick));
  } else {
    box.append(pick('Runs on', 'backend', [['', 'The GPU, else the CPU (default)'], ['gpu', 'GPU only'], ['cpu', 'CPU only']], ''));
    if (m.draft) box.append(pick('Draft head', 'mtp', [['', 'On (default)'], ['off', 'Off']], ''));
  }
  box.append(el('p', 'hint od-set-note', 'Samplers – used when the chat, its character or its preset sets none. Empty: the default.'));
  const grid = el('div', 'sampler-grid');
  grid.append(num('Temperature', 'temperature', 0, 2, 0.05, 0.8), num('Top-K', 'topK', 1, 1000, 1, 40), num('Top-P', 'topP', 0.01, 1, 0.01, 0.95));
  if (m.engine === 'llama') grid.append(num('Min-P', 'minP', 0, 1, 0.01, 0.05), num('Repeat penalty', 'repeatPenalty', 0.5, 3, 0.05, 1));
  box.append(grid);
  if (m.engine === 'llama') {
    // decision 612: the same fold as in a chat's samplers
    const fold = el('details', 'pc-adv sampler-rp');
    fold.open = RP_SAMPLERS.some(([, name]) => s[name] != null);
    const more = el('div', 'sampler-grid');
    for (const [, name, label, min, max, step, def] of RP_SAMPLERS) more.append(num(label, name, min, max, step, def <= 0 ? 'off' : def));
    fold.append(el('summary', '', 'Against repeats and clichés (DRY, XTC, Adaptive-P)'), el('p', 'hint', RP_SAMPLER_HINT), more);
    box.append(fold);
  }
  const reset = el('button', 'ghost-btn small', 'Reset to defaults');
  reset.onclick = () => {
    if (od().settings) delete od().settings[m.id];
    syncCustom();
    saveSettings(state.settings);
    refreshModels(true);
    render();
  };
  box.append(reset);
  return box;
}

// ---------- the model in memory, and how long it stays (decision 298) ----------
function renderNow() {
  const box = $('#od-now');
  if (!box) return;
  box.innerHTML = '';
  const l = loadedLocal();
  const line = el('div', 'od-now-line');
  // decision 309: "gpu (QUALCOMM Adreno(TM) 830)"; 351: the helper's note after it is said elsewhere, not here
  const gpu = /^gpu(?: \((.+?)\))?(?: \(without (?:its helper model|flash attention): .*)?$/.exec(l?.backend || '');
  // decision 427: "npu (HTP0)"
  const npu = /^npu(?: \((.+?)\))?$/.exec(l?.backend || '');
  const where = !l?.backend ? '' : gpu ? ` · on the GPU${gpu[1] ? ` (${gpu[1]})` : ''}` : npu ? ` · on the NPU${npu[1] ? ` (${npu[1]})` : ''}` : ' · on the CPU';
  line.append(el('span', null, l ? `In memory: ${l.name}${where}${hooks.localApiNow?.() ? ' · working for a program in Linux' : ''}` : 'No text model in memory'));
  if (l) {
    const b = el('button', 'ghost-btn small', localBusy() ? 'Let it go after this reply' : 'Let it go');
    b.title = 'Frees its memory now; the next reply loads it again';
    b.onclick = async () => {
      await unloadLocal('you tapped “Let it go”');
      toast(`${l.name} let go of its memory`);
      renderNow();
    };
    line.append(b);
  }
  box.append(line);
  const f = el('label', 'od-set-row');
  f.append(el('span', null, 'Keep a model loaded after its reply'));
  const sel = el('select', 'field');
  for (const [v, t] of [[0, 'Until the phone needs the memory'], [1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [60, '1 hour']]) sel.append(Object.assign(el('option', null, t), { value: String(v) }));
  sel.value = String(od().keepLoaded || 0);
  sel.onchange = () => {
    od().keepLoaded = Number(sel.value) || 0;
    syncCustom();
    saveSettings(state.settings);
  };
  f.append(sel, el('small', 'dim', `A loaded model answers at once; letting it go sooner gives the memory back to other apps.${keepInBackground() ? ' After you leave the app, a text model stays for 10 minutes at most.' : ''}`));
  box.append(f);
  // how the NPU does its sums (decision 429): shown once a text or speech model is set to the NPU
  if (Object.values(od().settings || {}).some((s) => s?.backend === 'npu') || od().npuMath) {
    const n = el('label', 'od-set-row');
    n.id = 'od-npu-math';
    n.append(el('span', null, 'The NPU’s sums (experimental)'));
    const ns = el('select', 'field');
    for (const [v, t] of [['fast', 'Standard – llama.cpp’s own (default)'], ['exact', 'Most exact – 16-bit throughout, slowest']]) ns.append(Object.assign(el('option', null, t), { value: v }));
    const chosen = od().npuMath === 'exact' ? 'exact' : 'fast'; // decision 433: 'careful' is gone
    ns.value = chosen;
    ns.onchange = () => {
      od().npuMath = ns.value;
      syncCustom();
      saveSettings(state.settings);
      renderNow();
    };
    const used = npuMathInUse();
    const why = 'If a model on the NPU writes nonsense or stops after a word (Gemma thinking), try Most exact. ⚡ Speed test shows what each costs. A change counts from the next start of the app.';
    const named = { fast: 'Standard', exact: 'Most exact', careful: 'Careful (no longer offered)' };
    n.append(ns, el('small', 'dim', used && used !== chosen ? `${why} The NPU is using ${named[used] || used} until the app is started again.` : why));
    box.append(n);
  }
  // what the phone says: a failed load, or Android taking the memory back, is shown as it is
  if (l) checkLoaded().then((now) => now !== l && renderNow());
}
// the line follows the model in memory: a reply loading one, the idle timer letting it go (decision 298 review)
onLocalChange(() => $('#models-sheet')?.classList.contains('open') && renderNow());
// a GGUF set to the GPU that runs on the CPU after all (decision 309): said once per load, with why
let gpuNoted = '';
onLocalChange(() => {
  const l = loadedLocal();
  const key = l ? `${l.id}|${l.backend}` : '';
  if (!l) gpuNoted = ''; // let go of: the next load says it again
  // a model kept off the GPU because the GPU once closed the app (decision 341 review): remembered, so its ⚙ offers to
  // try again also after the model is let go of or the app starts again; forgotten once it runs on the GPU
  // the NPU's the same way, in its own record (decision 427)
  if (l?.backend) for (const [dev, rec] of [['GPU', 'gpuCrashed'], ['NPU', 'npuCrashed']]) {
    const crashed = new RegExp(`${dev} closed the app`).test(l.backend);
    // with what Android said ended the app, when it said (decision 345)
    const mark = crashed ? new RegExp(`\\(Android: (.+)\\) – Try the ${dev} again`).exec(l.backend)?.[1]?.slice(0, 240) || true : undefined;
    if (crashed ? od()[rec]?.[l.id] !== mark : !!od()[rec]?.[l.id] && l.backend.startsWith(dev.toLowerCase())) {
      if (crashed) (od()[rec] ||= {})[l.id] = mark;
      else delete od()[rec][l.id];
      saveSettings(state.settings);
      if (shownNow()) render(); // an open ⚙ shows it now
    }
  }
  // the helper left out on the GPU (decision 351): remembered the same way, forgotten with Try the GPU again
  const helperOut = /without its helper model: the app closed/.test(l?.backend || '');
  // forgotten when the model runs on the GPU with the helper again or without asking for it (351 review: it stayed)
  if (!helperOut && od().helperCrashed?.[l?.id] && /^gpu/.test(l.backend || '')) {
    delete od().helperCrashed[l.id];
    saveSettings(state.settings);
  }
  if (helperOut) {
    const mark = /\(Android: (.+)\) – Try the GPU again/.exec(l.backend)?.[1]?.slice(0, 240) || true;
    if (od().helperCrashed?.[l.id] !== mark) {
      (od().helperCrashed ||= {})[l.id] = mark;
      saveSettings(state.settings);
      if (shownNow()) render();
    }
  }
  // decision 434: on the GPU without flash attention after the app closed there with it
  const faOut = /without flash attention: the app closed/.test(l?.backend || '');
  if ((!l?.backend?.startsWith('cpu (') && !helperOut && !faOut) || gpuNoted === key) return;
  gpuNoted = key;
  if (faOut) toast(`${l.name} runs on the GPU without flash attention: the app closed the last time it ran there with it. If it closes again, it goes to the CPU.`, 7000);
  else if (helperOut) toast(`${l.name} runs on the GPU without its helper model: the app closed the last time the helper ran there with it.`, 7000);
  else toast(`${l.name} runs on the CPU: ${l.backend.slice(5, -1)}`, 7000);
});

/** The Account & models row: what is on this phone. */
function paintAccountSum() {
  const t = allTextModels().filter(installed).length;
  const i = imageModels().filter(installed).length;
  const sum = $('#od-account-sum');
  if (sum) sum.textContent = t || i ? `On this phone: ${[t && `${t} text model${t === 1 ? '' : 's'}`, i && `${i} image model${i === 1 ? '' : 's'}`].filter(Boolean).join(', ')}` : 'Text and image models that run on this phone – offline, private, free';
}
hooks.paintOnDeviceSum = paintAccountSum;

function paintRow(id) {
  if (id.startsWith('up:')) {
    const u = UPSCALERS.find((x) => `up:${x.id}` === id);
    if (u && progress.has(id)) upStatus(u, upText(u));
    return;
  }
  if (id.startsWith('qnn:') || id.endsWith('-npu')) {
    const owner = imageModels().find((x) => x.id === npuBusy);
    if (owner && progress.has(id) && npuOf(owner)?.id === id) npuStatus(owner, npuText(npuOf(owner)));
    return;
  }
  const m = byId(id);
  if (!m) return;
  // only the numbers and the bar move while a file comes in: the row is not drawn again (in the Models sheet, and
  // the speech models' rows in 🎙 Transcribe audio – decision 421)
  const p = progress.get(id);
  for (const old of document.querySelectorAll(`#models-sheet .od-row[data-id="${id}"], #asr-sheet .od-row[data-id="${id}"]`)) {
    const size = old.querySelector('.od-size');
    if (size) size.textContent = sizeLine(m);
    const bar = old.querySelector('.od-bar i');
    if (bar && p) bar.style.width = `${Math.floor(((p.done || 0) / (p.total || m.size)) * 100)}%`;
  }
}

/** The models sheet or the Image Studio (decision 361) is showing: both are drawn by render(). */
const studioShown = () => !!$('#studio-sheet')?.classList.contains('open');
const shownNow = () => !!$('#models-sheet')?.classList.contains('open') || studioShown() || !!$('#asr-sheet')?.classList.contains('open');
function render() {
  paintAccountSum();
  if (!shownNow()) return;
  renderNow();
  $('#od-device').textContent = device ? `This phone: ${deviceLine(device)}` : Store ? 'Reading this phone…' : 'On-device models run in the Android app.';
  const picks = $('#od-picks');
  picks.innerHTML = '';
  for (const { tier, model } of picksFor(device)) {
    const card = el('button', 'od-pick');
    card.append(el('small', 'dim', tier.toUpperCase()), el('b', null, model.name), el('span', 'dim', installed(model) ? 'on this phone' : fmtBytes(model.size)));
    card.onclick = () => (installed(model) ? useInChat(model) : progress.has(model.id) ? null : download(model));
    picks.append(card);
  }
  if (!picks.children.length) picks.append(el('p', 'hint', device ? 'This phone has too little memory for the text models here.' : '…'));
  const tl = $('#od-text-list');
  tl.innerHTML = '';
  TEXT_MODELS.forEach((m) => tl.append(row(m)));
  // speech to text (decision 421) on its own tab (423): Qwen's own, then the ones tuned for one language; Qwen's own in
  // 🎙 Transcribe audio too, until one is on the phone
  for (const [sel, group] of [['#od-asr-list', 'main'], ['#od-asr-lang-list', 'lang'], ['#asr-model-list', 'main']]) {
    const box = $(sel);
    if (!box) continue;
    box.innerHTML = '';
    // a build known to write wrong text only while it is on the phone, to be deleted (decision 461)
    ASR_MODELS.filter((m) => m.group === group && (!asrBroken(m) || installed(m))).forEach((m) => box.append(row(m)));
  }
  hooks.asrModelsChanged?.();
  const gl = $('#od-gguf-list');
  gl.innerHTML = '';
  allTextModels()
    .filter((m) => m.engine === 'llama')
    .forEach((m) => gl.append(row(m)));
  // a helper GGUF added from a repo (decision 459) while it comes in or is on the phone: its progress, Pause and Delete
  // (decision 471: it had no row of its own – it could be deleted only from the ⚙ of a model from its repo)
  // decision 544: and the vision files, ggml-org's and those added from a repo, the same way
  [...customHelpers(), ...customVisions(), ...VISIONS]
    .filter((h) => installed(h) || progress.has(h.id))
    .forEach((h) => gl.append(row(h)));
  const il = $('#od-image-list');
  il.innerHTML = '';
  // Chronicle's picks for this phone first (decision 383), then the ones on this phone (decision 335), each group in
  // the list's own order
  const pick = (m) => chroniclePick(m, device);
  const here = (m) => installed(m) || npuInstalled(m);
  const rest = IMAGE_MODELS.filter((m) => !pick(m));
  [...IMAGE_MODELS.filter(pick), ...rest.filter(here), ...rest.filter((m) => !here(m))].forEach((m) => il.append(row(m)));
  // the upscalers: on a Snapdragon (their NPU builds), once the phone is read
  const ups = $('#od-up-list');
  ups.innerHTML = '';
  $('#od-up-sec').hidden = !(device && npuVariant(device) && Dream?.upscale);
  if (!$('#od-up-sec').hidden) UPSCALERS.forEach((u) => ups.append(upRow(u)));
  // your own models (decision 318): where the engine can convert and unpack them
  $('#od-own-sec').hidden = !Dream?.importFile;
  const own = $('#od-own-list');
  own.innerHTML = '';
  ownModels().forEach((m) => own.append(row(m)));
  // making images: once an image model is on the phone
  // made on another phone (decision 322): the models it offers that this app knows
  const offered = lanOffered().map((x) => x.id);
  const have = offered.length ? IMAGE_MODELS.filter((x) => offered.includes(x.id)) : imageModels().filter(installed);
  // paired with another phone: the choice of where stays in reach with no model here (decision 322 review)
  $('#od-imagine').hidden = !have.length && !od().lanUse;
  $('#studio-empty').hidden = !$('#od-imagine').hidden; // the Image Studio with nothing to make pictures with yet
  $('#od-studio-sum').textContent = have.length ? `Make pictures with ${have.length === 1 ? have[0].name : `${have.length} models`} – prompt, size, from a picture` : 'Download an image model below first';
  paintEngineChoice();
  const sel = $('#od-img-model');
  const was = sel.value;
  sel.innerHTML = '';
  for (const m of have) sel.append(Object.assign(el('option', null, m.name), { value: m.id }));
  const img = od().image || {};
  if (have.some((m) => m.id === was)) sel.value = was;
  else if (have.some((m) => m.id === img.model)) sel.value = img.model;
  // shown again only when the model (or what it can make) changed: not mid-drag of the CFG slider on a download's tick
  const shownKey = `${sel.value}|${npuInstalled(imageModels().find((x) => x.id === sel.value))}`;
  if (shownKey !== shownFor) showImageChoices();
  $('#od-shape').value = initPic?.shape || img.shape || 'square';
  sizeNote(); // the shape set here: a saved "Your own size" shows its boxes (decision 315 review)
  const orph = $('#od-orphans');
  orph.hidden = !orphans.length;
  if (orphans.length) {
    const bytes = orphans.reduce((n, f) => n + (f.bytes || 0), 0);
    orph.querySelector('span').textContent = orphans.every((f) => /^own-/.test(f.name))
      ? `Models of your own that were not finished (${fmtBytes(bytes)}).`
      : `NPU builds from an earlier version${orphans.some((f) => /^own-/.test(f.name)) ? ' and unfinished models of your own' : ''} (${fmtBytes(bytes)}) – they cannot be used.`;
  }
  $('#od-img-tool').checked = state.settings.prefs?.toolImage !== false;
  $('#od-stride').value = strideChoice();
  $('#od-keep').value = String(keepMinutes());
  $('#od-count').value = String(od().image?.count || 1);
  if (have.length && !draftShown) showDraft();
}
// decision 314: what was typed in the Image tab (prompt, what to leave out, seed, how much to change) is kept, so it is
// there again next time. Apart from the model's choices above: a chat model's picture (make_image) never takes the
// draft's seed or prompt
let draftShown = false;
function showDraft() {
  draftShown = true;
  const d = od().image?.draft || {};
  if (!$('#od-prompt').value && d.prompt) $('#od-prompt').value = d.prompt;
  if (!$('#od-negative').value && d.negative) $('#od-negative').value = d.negative;
  if (!$('#od-seed').value && d.seed !== undefined && d.seed !== '') $('#od-seed').value = String(d.seed);
  if (d.strength) {
    $('#od-strength').value = String(clampStrength(d.strength, 1));
    strengthLabel();
  }
  if (d.guide) $('#od-guide-val').textContent = $('#od-guide').value = String(clampGuide(d.guide));
}
let draftTimer = 0;
function saveDraft(now = false) {
  // what was kept is in the boxes first, so a save before the tab was shown (/imagine) does not wipe it (314 review)
  if (!draftShown) showDraft();
  clearTimeout(draftTimer);
  const save = () => {
    const seed = $('#od-seed').value.trim();
    od().image = { ...(od().image || {}), draft: { prompt: $('#od-prompt').value.slice(0, 8000), negative: $('#od-negative').value.slice(0, 4000), seed: seed === '' ? '' : cleanSeed(seed) ?? '', strength: clampStrength($('#od-strength').value, 1), guide: clampGuide($('#od-guide').value) } };
    saveSettings(state.settings);
  };
  if (now) save();
  else draftTimer = setTimeout(save, 700);
}
['#od-prompt', '#od-negative', '#od-seed'].forEach((q) => $(q).addEventListener('input', () => saveDraft()));
['#od-seed', '#od-strength', '#od-guide'].forEach((q) => $(q).addEventListener('change', () => saveDraft()));
// how often the picture so far shows (decision 315); "off" asks the engine for none
const strideChoice = () => od().image?.stride || (od().image?.preview === false ? 'off' : 'q');
$('#od-stride').onchange = (e) => {
  od().image = { ...(od().image || {}), stride: e.target.value, preview: e.target.value !== 'off' };
  saveSettings(state.settings);
};
// how long the engine stays loaded after a picture (decision 326)
$('#od-keep').onchange = async (e) => {
  od().image = { ...(od().image || {}), keepMin: Number(e.target.value) };
  saveSettings(state.settings);
  // counted again from now, when an engine is loaded and idle; none is started or stopped by the choice itself
  const st = await Dream?.status?.().catch(() => null);
  if (st?.running && !generating) armIdleStop();
  else clearIdleStop();
};
// how many pictures one Generate makes (decision 315)
$('#od-count').onchange = (e) => {
  od().image = { ...(od().image || {}), count: Math.max(1, Math.min(10, Number(e.target.value) || 1)) };
  saveSettings(state.settings);
};
// what the Image tab is set to is also what a chat model gets when it asks for a picture (make_image); the seed is
// not kept: a seed left in by mistake would make the same picture every time
/**
 * What a model makes pictures with (decision 312): its own steps, CFG, sampler and size once set for it – else its
 * defaults (the fast SDXL and DiT models: few steps, CFG 1), else the Image tab's last choices.
 */
function imagePrefsFor(m) {
  const g = od().image || {};
  const own = g.per?.[m?.id] || {};
  const p = { steps: g.steps, cfg: g.cfg, sampler: g.sampler, size: g.size, ...(m?.defaults || {}), ...own };
  const sides = sidesFor(m, npuInstalled(m));
  // a size of one's own (decision 315): kept per model, as each engine takes it
  const fam = familyOf(m);
  const cw = Number(p.cw) || (fam === 'sd15' ? 512 : 768);
  const ch = Number(p.ch) || (fam === 'sd15' ? 384 : 1024);
  return { ...p, cw, ch, size: sides.includes(Number(p.size)) ? Number(p.size) : sides.includes(512) ? 512 : sides[0], shape: g.shape || 'square' };
}
const SIDE_NAMES = { 1024: 'Largest (1024)', 768: 'Larger (768)', 512: 'Large (512)', 384: 'Medium (384)', 256: 'Small (256)' };
/** The model's choices into the Image tab: the sizes it makes, and what it was last set to. */
function showImageChoices() {
  const m = imageModels().find((x) => x.id === $('#od-img-model').value);
  shownFor = `${$('#od-img-model').value}|${npuInstalled(m)}`;
  const p = imagePrefsFor(m);
  const size = $('#od-size');
  size.innerHTML = '';
  for (const n of sidesFor(m, npuInstalled(m))) size.append(Object.assign(el('option', null, SIDE_NAMES[n] || String(n)), { value: String(n) }));
  size.value = String(p.size);
  const st = $('#od-steps');
  // decision 541: any count 1–32 (and 40, 50 for the usual models), named where the model has a name for it
  st.innerHTML = '';
  for (const { n, label } of stepMenu(m)) st.append(Object.assign(el('option', null, label), { value: String(n) }));
  const want = stepsFor(m, p.steps || m?.defaults?.steps || 20);
  if (![...st.options].some((o) => o.value === String(want))) st.append(Object.assign(el('option', null, `${want} steps`), { value: String(want) }));
  st.value = String(want);
  $('#od-cfg').value = String(clampCfg(p.cfg));
  $('#od-cfg-val').textContent = $('#od-cfg').value;
  $('#od-cfg-part').value = String(cleanCfgPart(p.cfgPart)); // decision 372
  // only the samplers this model's engine has are in the list (decision 362: a hidden one still showed, greyed, in the
  // picker): Anima's has Euler and Euler a (319 review); Anima Turbo's own engine adds DPM++ 2M, ER-SDE, Res multistep
  fillSamplers(samplersFor(familyOf(m)));
  $('#od-sampler').value = samplerFor(familyOf(m), p.sampler);
  showSchedule(m, p.schedule);
  // the DiT models have their own sampler and guidance built in
  const dit = isDitFamily(familyOf(m));
  $('#od-sampler').disabled = dit;
  $('#od-cfg').disabled = dit; // decision 365: an Anima Turbo build takes CFG too (made for 1)
  cfgNote(m);
  $('#od-w').value = String(p.cw);
  $('#od-h').value = String(p.ch);
  editChoices(m);
  sizeNote();
}
/** A model that edits with pictures (decision 315): pictures to take from, and a change up to 1 (the edit mode). */
function editChoices(m) {
  const edits = editsWithPictures(m);
  $('#od-refs').hidden = !edits;
  // Anima Turbo's engine without a picture encoder (decision 324): its picture is a guide to follow (decision 359);
  // with one (decision 493) it starts from the picture, or follows its layout when that is picked
  const both = turboStarts(m);
  $('#od-turbo-pic-f').hidden = !both;
  if (both) $('#od-turbo-pic').value = picMode();
  const guides = guidesWithPictures(m, picMode());
  $('#od-init-pick').textContent = edits ? '🖼 Edit a picture' : guides && !both ? '🖼 Follow a picture’s layout' : '🖼 Start from a picture';
  $('#od-init-pick').hidden = !!initPic || !startsFromPictures(m);
  $('#od-strength-f').hidden = guides;
  $('#od-guide-f').hidden = !guides;
  $('#od-mask-toggle').hidden = guides; // the whole picture is followed: no part painted to change
  if (guides) setPainting(false);
  // paint from another model is not used for a guide (359 review): not shown either
  $('#od-mask').style.visibility = guides ? 'hidden' : '';
  $('#od-mask-clear').hidden = guides || !initPic?.painted;
  initNote();
  strengthRange();
}
/** How much may change: up to 1 for an editing model, or a painted part (decision 542); else 0.95. */
function strengthRange() {
  const m = imageModels().find((x) => x.id === $('#od-img-model').value);
  const guides = guidesWithPictures(m, picMode());
  const st = $('#od-strength');
  st.max = editsWithPictures(m) || (initPic?.painted && !guides) ? '1' : '0.95';
  if (Number(st.value) > Number(st.max)) st.value = st.max;
  // decision 542: the close-up switch, for a painted part (not for an editing model, which makes the whole picture)
  $('#od-mask-focus-f').hidden = !initPic?.painted || guides || editsWithPictures(m);
  $('#od-mask-focus').checked = od().image?.maskFocus !== false;
  strengthLabel();
}
$('#od-mask-focus').addEventListener('change', () => {
  od().image = { ...(od().image || {}), maskFocus: $('#od-mask-focus').checked };
  saveSettings(state.settings);
});
/** Decision 493: on an Anima Turbo model with a picture encoder, what its picture is: a start ('start') or a guide. */
function picMode() {
  return od().image?.turboPic === 'guide' ? 'guide' : 'start';
}
$('#od-turbo-pic').addEventListener('change', () => {
  od().image = { ...(od().image || {}), turboPic: $('#od-turbo-pic').value === 'guide' ? 'guide' : 'start' };
  saveSettings(state.settings);
  editChoices(imageModels().find((x) => x.id === $('#od-img-model').value));
});
function strengthLabel() {
  const v = $('#od-strength').value;
  $('#od-strength-val').textContent = Number(v) >= 1 ? (initPic?.painted ? '1 – the painted part is made anew' : '1 – edit: the picture is a guide, the prompt says what changes') : v;
}
const saveImageDefaults = () => {
  // with a start picture the shape is that picture's: changed here, it is changed for the picture only (decision 310 review)
  if (initPic) initPic.shape = $('#od-shape').value || initPic.shape;
  const id = $('#od-img-model').value;
  const m0 = imageModels().find((x) => x.id === $('#od-img-model').value);
  const own = customDims(m0, $('#od-w').value, $('#od-h').value);
  const mine = { steps: clampSteps($('#od-steps').value), size: Number($('#od-size').value) || 512, cfg: clampCfg($('#od-cfg').value), cfgPart: cleanCfgPart($('#od-cfg-part').value), sampler: cleanSampler($('#od-sampler').value), ...($('#od-schedule').value && !$('#od-schedule').disabled ? { schedule: $('#od-schedule').value } : {}), cw: own.width, ch: own.height };
  // the boxes show what will be made (fitted to what the model makes)
  if ($('#od-shape').value === 'custom') {
    $('#od-w').value = String(own.width);
    $('#od-h').value = String(own.height);
  }
  const was = od().image || {};
  // the last choices are also what a model gets that has none of its own; a model with its own defaults keeps them apart
  const m = imageModels().find((x) => x.id === id);
  // what else is kept there (the draft, how many, how often the picture shows) stays (decision 320 review)
  od().image = { ...was, ...(m?.defaults ? {} : mine), model: id, shape: initPic ? was.shape || 'square' : $('#od-shape').value || 'square', per: { ...was.per, [id]: mine } };
  delete od().image.per?.undefined;
  saveSettings(state.settings);
  sizeNote();
};
// a model picked: its own choices first (they are not taken over from the one before)
$('#od-img-model').addEventListener('change', () => {
  od().image = { ...(od().image || {}), model: $('#od-img-model').value };
  saveSettings(state.settings);
  showImageChoices();
});
/**
 * Decision 541: the schedules this model's engine has (none: hidden). On local-dream a "_karras" sampler is Karras
 * already and LCM has none, so the menu shows what is used and cannot be changed there.
 */
function showSchedule(m, want) {
  const fam = familyOf(m);
  const keys = schedulesFor(fam);
  const sel = $('#od-schedule');
  $('#od-schedule-f').hidden = !keys.length;
  sel.innerHTML = '';
  for (const [v, label] of SCHEDULES) if (keys.includes(v)) sel.append(Object.assign(el('option', null, label), { value: v }));
  const sm = $('#od-sampler').value;
  sel.value = scheduleFor(fam, want, sm);
  sel.disabled = fam !== 'animaturbo' && (/_karras$/.test(sm) || sm === 'lcm');
}
$('#od-sampler').addEventListener('change', () => showSchedule(imageModels().find((x) => x.id === $('#od-img-model').value), $('#od-schedule').value));
['#od-steps', '#od-size', '#od-shape', '#od-cfg', '#od-cfg-part', '#od-sampler', '#od-schedule', '#od-w', '#od-h'].forEach((q) => $(q).addEventListener('change', saveImageDefaults));
function fillSamplers(keys) {
  const sel = $('#od-sampler');
  if ([...sel.options].map((o) => o.value).join() === keys.join()) return;
  sel.innerHTML = '';
  for (const [v, label] of SAMPLERS) if (keys.includes(v)) sel.append(Object.assign(el('option', null, label), { value: v }));
}
fillSamplers(samplersFor(''));
$('#od-cfg').addEventListener('input', () => {
  $('#od-cfg-val').textContent = $('#od-cfg').value;
  cfgNote(imageModels().find((x) => x.id === $('#od-img-model').value));
});
/** Decision 365: what CFG does on an Anima Turbo build – made for 1; above it, each step runs twice. */
function cfgNote(m) {
  const n = $('#od-cfg-note');
  n.hidden = familyOf(m) !== 'animaturbo';
  // decision 372: CFG on part of the steps, only where it is used
  $('#od-cfg-part-f').hidden = n.hidden || !(Number($('#od-cfg').value) > 1);
  n.textContent = Number($('#od-cfg').value) > 1 ? 'Above 1, each step is drawn twice (with the prompt and with what to leave out): about twice as long. Turbo builds are made for 1 – try 1.5 to 3; higher can look burnt.' : 'Turbo builds are made for 1, where what to leave out is not used. Above 1 it is, and each step takes about twice as long.';
}
$('#od-seed-clear').onclick = () => {
  $('#od-seed').value = '';
  saveDraft();
};
/**
 * A picture's settings (pasted, or from the history) into the Image tab (decision 320): the prompt, what to leave out
 * and the seed; the model when it is on this phone; its steps, CFG, sampler and size kept as that model's choices.
 * → a note on what could not be taken ('' when all of it was)
 */
function applyParams(p) {
  const notes = [];
  $('#od-prompt').value = p.prompt || '';
  $('#od-negative').value = p.negative || '';
  // a web UI's seed can be bigger than this engine takes (up to 2147483647): said, and a new one is used
  const seedOk = p.seed != null && p.seed <= 2147483647;
  $('#od-seed').value = seedOk ? String(p.seed) : '';
  if (p.seed != null && !seedOk) notes.push(`seed ${p.seed} is bigger than this engine takes, so a new one is used`);
  const have = imageModels().filter(installed);
  const named = (p.model || '').toLowerCase();
  let m = have.find((x) => x.id === p.modelId) || (named ? have.find((x) => x.name.toLowerCase() === named) : null);
  if (!m && (p.modelId || p.model)) notes.push(`${p.model || p.modelId} is not on this phone: the settings are for ${$('#od-img-model').selectedOptions[0]?.textContent || 'the model picked'}`);
  m ||= have.find((x) => x.id === $('#od-img-model').value);
  if (m) {
    const fam = familyOf(m);
    const dit = isDitFamily(fam);
    const was = od().image || {};
    const mine = { ...(was.per?.[m.id] || {}) };
    if (p.steps) {
      // a model made for a few counts takes up to 32 (decision 541); said (355 review)
      mine.steps = nearestSteps(m, clampSteps(p.steps));
      if (mine.steps !== clampSteps(p.steps)) notes.push(`${m.name} takes 1 to 32 steps, so ${mine.steps} is used for ${p.steps}`);
    }
    if (p.cfg != null && !dit) mine.cfg = clampCfg(p.cfg);
    // decision 372: settings with a CFG and no part were made with it on all the steps
    if (p.cfg != null && fam === 'animaturbo') mine.cfgPart = cleanCfgPart(p.cfgPart);
    // decision 541: "DPM++ 2M Karras" on Anima Turbo is DPM++ 2M on the Karras schedule
    if (p.sampler && !dit) mine.sampler = samplerFor(fam, fam === 'animaturbo' ? p.sampler.replace(/_karras$/, '') : p.sampler);
    if (p.schedule && schedulesFor(fam).length) {
      mine.schedule = scheduleFor(fam, p.schedule, mine.sampler || '');
      if (mine.schedule !== p.schedule && !/_karras$/.test(mine.sampler || '')) notes.push(`${m.name} has no ${scheduleName(p.schedule) || p.schedule} schedule, so ${scheduleName(mine.schedule)} is used`);
    }
    let shape = was.shape || 'square';
    if (p.width && p.height && !initPic) {
      const sides = sidesFor(m, npuInstalled(m));
      // the smallest side that makes it: an Anima Turbo build's 1024 and 768 can make the same portrait (357 review)
      const fit = ['square', 'portrait', 'landscape'].flatMap((sh) => sides.map((sd) => ({ sh, sd, d: imageDims(sh, sd, m) }))).filter((x) => x.d.width === p.width && x.d.height === p.height).sort((a, b) => a.sd - b.sd)[0];
      if (fit) {
        shape = fit.sh;
        mine.size = fit.sd;
      } else {
        shape = 'custom';
        const c = customDims(m, p.width, p.height);
        Object.assign(mine, { cw: c.width, ch: c.height });
        if (c.width !== p.width || c.height !== p.height) notes.push(`${c.width} × ${c.height} – ${m.name}'s nearest to ${p.width} × ${p.height}`);
      }
    }
    od().image = { ...was, model: m.id, shape, per: { ...was.per, [m.id]: mine } };
    saveSettings(state.settings);
    $('#od-img-model').value = m.id;
    showImageChoices();
    if (!initPic) $('#od-shape').value = shape;
    sizeNote();
  }
  // decision 369: the LoRAs it was made with, when it says (pictures and saved prompts from before keep the picks now)
  // decision 369: an Anima Turbo picture keeps its LoRAs, none included ([]); settings from before LoRAs (no list) leave the picks as they are
  if (Array.isArray(p.loras)) applyLoras(p.loras);
  saveDraft(true);
  return notes.length ? `Settings put in. ${notes.join(' · ')}` : '';
}
initImageHistory({ applyParams });
/** The Studio's prompt and settings now, as a saved prompt keeps them (decision 366). */
function studioParams() {
  const m = imageModels().find((x) => x.id === $('#od-img-model').value);
  const custom = $('#od-shape').value === 'custom';
  const d = custom ? customDims(m, $('#od-w').value, $('#od-h').value) : imageDims($('#od-shape').value, $('#od-size').value, m);
  const dit = isDitFamily(familyOf(m));
  const seed = cleanSeed($('#od-seed').value);
  const loras = familyOf(m) === 'animaturbo' ? lorasInUse(lorasPicked()) : [];
  return { prompt: $('#od-prompt').value, negative: $('#od-negative').value, modelId: m?.id || '', model: m?.name || '', steps: clampSteps($('#od-steps').value), ...(dit ? {} : { cfg: clampCfg($('#od-cfg').value), sampler: $('#od-sampler').value, ...($('#od-schedule').value ? { schedule: $('#od-schedule').value } : {}) }), width: d.width, height: d.height, ...(seed === undefined ? {} : { seed }), ...(familyOf(m) === 'animaturbo' ? { loras, ...(cfgPartNow(m) < 1 ? { cfgPart: cfgPartNow(m) } : {}) } : {}) };
}
/** Decision 372: the part of the steps CFG is on now, for an Anima Turbo build with CFG above 1 (else all: 1). */
function cfgPartNow(m) {
  return familyOf(m) === 'animaturbo' && Number($('#od-cfg').value) > 1 ? cleanCfgPart($('#od-cfg-part').value) : 1;
}
initImageTemplates({ current: studioParams, apply: applyParams, samplerName });
/** The pixels the choices give – and where they run when the model's NPU build cannot make them (decision 307). */
/** The size the Studio's choices make now. */
function studioDims(m) {
  return $('#od-shape').value === 'custom' ? customDims(m, $('#od-w').value, $('#od-h').value) : imageDims($('#od-shape').value, $('#od-size').value, m);
}
initLoras({ Dream, Store, roomLeft, model: () => imageModels().find((x) => x.id === $('#od-img-model').value), dims: () => studioDims(imageModels().find((x) => x.id === $('#od-img-model').value)) });
function sizeNote() {
  const m = imageModels().find((x) => x.id === $('#od-img-model').value);
  const custom = $('#od-shape').value === 'custom';
  $('#od-custom').hidden = !custom;
  $('#od-size').hidden = custom;
  showLoras(); // decision 369: whether this model and size take the LoRAs picked
  const d = studioDims(m);
  const f = familyOf(m);
  const npu = f === 'sd15' && m && npuInstalled(m);
  const slow = npu && !npuCanMake(d);
  const dit = !['sd15', 'sdxl', 'anima', 'animaturbo'].includes(f);
  const ownNpu = m?.own === 'sd15npu'; // decision 318: an NPU-only SD 1.5 makes only its sizes
  const note = slow
    ? ' · the ⚡ NPU build has no such size (it makes 512, 768 and 1024), so this runs on the GPU or CPU – slower'
    : ownNpu && d.width !== d.height
      ? ' · its NPU build makes squares only – pick Square'
      : cutFrom1024(f) && d.width !== d.height
      ? ' · made at 1024 × 1024 and cut to this shape'
      : custom && f === 'sd15' && !npu
        ? ' · each side 128–512 (the GPU or CPU)'
        : custom && dit
          ? ' · on the NPU · each side 512–2048, in steps of 64'
          : (cutFrom1024(f) || dit || ownNpu) && m?.own !== 'sdxlmnn'
            ? ' · on the NPU'
            : '';
  $('#od-size-note').textContent = `${d.width} × ${d.height} pixels${note}${turboMemNote(m, d, device)}`;
}
// NPU builds this phone can no longer run (decision 312 review): their space back in one tap
$('#od-orphans-del').onclick = async () => {
  const bytes = orphans.reduce((n, f) => n + (f.bytes || 0), 0);
  if (!orphans.length || !confirm(`Delete ${orphans.length} unused folder${orphans.length === 1 ? '' : 's'} (${fmtBytes(bytes)})?`)) return;
  for (const f of orphans) {
    await Store?.remove({ name: f.name }).catch(() => {});
    delete od().installed[f.name];
  }
  saveSettings(state.settings);
  await reconcile();
};
$('#od-img-tool').onchange = (e) => {
  // the same switch as Settings › Tools & agent: Settings shows the new value when it is back on top (decision 303)
  state.settings.prefs = { ...state.settings.prefs, toolImage: e.target.checked };
  saveSettings(state.settings);
};

async function readDevice() {
  device = Store ? await Store.device().catch(() => null) : null;
  await reconcile();
  render();
}

/**
 * What is on the phone decides what is installed (decision 295): a download that finished while the app was not
 * listening (it was closed, or reloaded) is found, and a model whose files are gone is not offered any more.
 */
async function reconcile() {
  if (!Store) return;
  const r = await Store.list().catch(() => null);
  if (!r?.models) return;
  const have = new Map(r.models.map((f) => [f.name, f]));
  // a one-file model downloaded part of the way (decision 509): known for its row's Resume / Delete – not as installed
  onPhone = new Map([...(r.partial || []).filter((p) => !have.has(p.name)).map((p) => [p.name, { name: p.name, bytes: p.bytes, partial: true }]), ...have]);
  // the NPU runtime ships in the app since decision 312: the one earlier versions downloaded is gone
  if (od().qnn) delete od().qnn;
  // the upscalers too (decision 310 review): one deleted outside the app is no longer offered as on the phone
  // the guide reader too (359 review): one gone (a restored backup, a cleared folder) is fetched at the next guide
  const entries = [...all(), TURBO_GUIDE, TURBO_ENCODER, ...(device ? [...IMAGE_MODELS.map((m) => npuBuild(m, device)), ...UPSCALERS.map((u) => upscalerBuild(u, device))].filter(Boolean) : [])];
  let changed = false;
  for (const m of entries) {
    const f = have.get(fileName(m));
    const ok = !!f && (m.files ? f.folder && f.bytes >= m.size : m.unzip ? f.folder : f.bytes === m.size);
    const busy = progress.has(m.id) || progress.has(`up:${m.id}`) || progress.has(`guide:${m.id}`) || progress.has(`enc:${m.id}`);
    if (ok && !od().installed[m.id] && !busy) {
      od().installed[m.id] = { at: Date.now(), bytes: m.size, found: true, ...(m.variant ? { variant: m.variant, file: fileName(m) } : {}) };
      changed = true;
    } else if (!ok && od().installed[m.id] && !busy) {
      delete od().installed[m.id];
      changed = true;
    }
  }
  // decision 495: the shared picture encoder deleted outside the app (or a cleared folder): no longer offered
  if (od().encShared && !have.has(SHARED_ENCODER) && ownBusy !== SHARED_ENCODER) {
    delete od().encShared;
    changed = true;
  }
  // NPU builds from before decision 312 on a phone the app now has no NPU runtime for: they cannot run, so they are named
  // with their size and can be deleted (Image tab)
  orphans = device && !npuVariant(device) ? IMAGE_MODELS.map((m) => have.get(`${m.id}-npu`)).filter(Boolean) : [];
  // and a model of your own left half made (decision 318: the app closed while it was copied or converted)
  // a model of your own whose folder is gone (deleted outside the app): out of the list, not a dead row
  const gone = (od().own || []).filter((x) => !have.has(x.id) && x.id !== ownBusy);
  if (gone.length) {
    od().own = od().own.filter((x) => !gone.includes(x));
    for (const x of gone) delete od().installed[x.id];
    if (gone.some((x) => x.id === od().image?.model)) delete od().image.model;
    changed = true;
  }
  const kept = new Set((od().own || []).map((x) => x.id));
  orphans.push(...[...have.values()].filter((f) => /^own-/.test(f.name) && !kept.has(f.name) && f.name !== ownBusy));
  if (changed) {
    saveSettings(state.settings);
    refreshModels(true);
  }
  render();
}

export async function openModelsSheet(tab = 'text') {
  syncCustom();
  showTab(tab);
  openSheet('#models-sheet', true);
  render();
  upkeepShown();
  await Promise.all([readDevice(), listen()]);
}
hooks.openModelsSheet = openModelsSheet;

/** The Image Studio (decision 361): making pictures, on a page of its own, away from the list of models. */
export async function openStudio() {
  syncCustom();
  openSheet('#models-sheet', false);
  openSheet('#studio-sheet', true);
  render();
  await Promise.all([readDevice(), listen()]);
  warmUp();
}
hooks.openStudio = openStudio;
// decision 439: tapping into the prompt is the sign a picture is coming (the Studio may have been open a while)
$('#od-prompt')?.addEventListener('focus', () => studioShown() && warmUp());
/** Draws the on-device model rows again (🎙 Transcribe audio's speech models, decision 421). */
hooks.renderLocalModels = () => render();
// the model picker's Local list (decision 429): the model in memory, and letting it go
hooks.localInMemory = () => {
  const l = loadedLocal();
  return l ? { name: l.name, busy: localBusy() } : null;
};
hooks.letGoLocal = async () => {
  const l = loadedLocal();
  if (!l) return;
  await unloadLocal('you tapped “Let it go”');
  toast(`${l.name} let go of its memory`);
};
// the picker follows the model in memory (a reply loading one, the idle timer letting it go)
onLocalChange(() => $('#model-sheet')?.classList.contains('open') && hooks.renderModelList?.());
hooks.localInstalled = (m) => installed(m);
hooks.reconcileLocal = () => reconcile().then(render);
// from the studio to the models and back: one sheet at a time (the models sheet is under the studio's)
const studioToModels = () => {
  openSheet('#studio-sheet', false);
  openModelsSheet('image');
};
$('#studio-models').onclick = studioToModels;
$('#studio-get-model').onclick = studioToModels;
$('#od-studio-open').onclick = () => openStudio();
$('#open-studio').onclick = () => openStudio();
/** Whether models can run on this phone (the model picker's Local chip shows even before one is downloaded). */
hooks.onDevicePossible = () => !!Store;

function showTab(tab) {
  document.querySelectorAll('#models-sheet .od-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $('#od-text').hidden = tab !== 'text';
  $('#od-image').hidden = tab !== 'image';
  $('#od-speech').hidden = tab !== 'speech';
}
document.querySelectorAll('#models-sheet .od-tab').forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
$('#open-models-2').onclick = () => openModelsSheet();
// the Speech tab → 🎙 Transcribe audio: one sheet at a time, as with the studio
$('#od-asr-open').onclick = () => {
  openSheet('#models-sheet', false);
  hooks.openTranscribe?.();
};

// ---------- GGUF: the MTP speed test and Hugging Face (decision 296) ----------
let speedBusy = '';
/** The CPU thread counts the speed test tries, in words: "4, 6 and 8". */
const inWords = (ns) => ns.join(', ').replace(/, (\d+)$/, ' and $1');
const countsSaid = () => inWords(CPU_COUNTS);
const draftsSaid = () => inWords(draftCounts());
function mtpLine(m) {
  const d = od().draft?.[m.id];
  // decision 471: ⚙'s On or Off wins over what the speed test chose, and the line says so (it told only the test's choice)
  const mode = settingsOf(m).mtp;
  const head = m.mtp && !helperFor(m) ? 'MTP head' : 'Helper model';
  const set = mode === 'off' ? `${head}: off (set in ⚙).` : mode === 'on' ? `${head}: on (set in ⚙), guessing ${draftFor(m) || 2} ahead.` : '';
  if (!d) return set || 'MTP head: off until a speed test shows it is faster on this phone.';
  return [set, ...speedLines(m, d)].filter(Boolean).join(' ');
}
async function speedTest(m) {
  if (speedBusy) return;
  // it loads this model on the phone: a reply on another phone model would lose its own
  if (state.runs.size) return toast('Wait for the replies being written to finish, then test');
  speedBusy = m.id;
  render();
  try {
    const r = await llamaSpeedTest(tuned(m)); // with its own chat length and threads, as its chats run
    od().draft ||= {};
    od().draft[m.id] = { ...r, at: Date.now() };
    syncCustom();
    saveSettings(state.settings);
    toast(`${m.name}: ${speedLines(m, r).join(' ')}`, 9000);
  } catch (err) {
    toast(`Speed test: ${err.message}`, 5000);
  } finally {
    speedBusy = '';
    render();
  }
}

/** A model added from Hugging Face but not downloaded: off the list. */
function forget(m) {
  od().custom = (od().custom || []).filter((x) => x.id !== m.id);
  syncCustom();
  saveSettings(state.settings);
  render();
}

const fmtCount = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
let searchSeq = 0;
async function hfSearch() {
  const q = $('#od-hf-q').value.trim();
  const out = $('#od-hf-results');
  if (!q) return;
  const seq = ++searchSeq; // a slower, older search does not overwrite a newer one
  out.innerHTML = '';
  out.append(el('p', 'hint', 'Searching Hugging Face…'));
  try {
    const list = await searchGguf(q);
    if (seq !== searchSeq) return;
    out.innerHTML = '';
    if (!list.length) out.append(el('p', 'hint', 'No GGUF models found for that.'));
    for (const r of list) {
      const b = el('button', 'od-hf-repo');
      b.append(el('b', null, r.repo), el('span', 'dim', ` ${fmtCount(r.downloads)} downloads`));
      b.onclick = () => hfRepo(r.repo, b);
      out.append(b);
    }
  } catch (err) {
    if (seq !== searchSeq) return;
    out.innerHTML = '';
    out.append(el('p', 'hint', `Could not search: ${err.message}`));
  }
}
// a mixture of experts bigger than the phone's RAM (decision 436)
const STREAMS_NOTE = "Bigger than this phone's memory: it runs on the CPU and reads the experts each word needs from storage – slower replies, and the first load reads the whole file once.";
/** A repo's files under its name: each quant with its size, the one suggested for this phone first in line. */
async function hfRepo(repo, anchor) {
  if (anchor.nextElementSibling?.classList.contains('od-hf-files')) return anchor.nextElementSibling.remove();
  const box = el('div', 'od-hf-files');
  anchor.after(box);
  box.append(el('p', 'hint', 'Reading its files…'));
  try {
    const info = await ggufFiles(repo);
    box.innerHTML = '';
    if (info.gated) return box.append(el('p', 'hint', 'This model needs a Hugging Face sign-in (gated) – not supported.'));
    if (!info.files.length) return box.append(el('p', 'hint', 'No GGUF model here that can be downloaded (or a part of one is missing).'));
    const pick = suggestedFile(info.files, device, info);
    box.append(el('p', 'dim', [info.arch, info.license && `licence: ${info.license}`].filter(Boolean).join(' · ') || repo));
    for (const f of info.files) {
      const line = el('div', 'od-hf-file');
      const fits = !device?.totalMem || ramFor(f.size, moeShare(info, f.path)) <= ramGb(device);
      const streams = fits && !!device?.totalMem && ramFor(f.size) > ramGb(device); // an MoE from storage (decision 436)
      const helper = isHelperGguf(f); // decision 459: a helper for this repo's models, not one to chat with
      const vision = isVisionGguf(f); // decision 544: a vision file – the models here then read pictures
      line.append(el('span', fits ? null : 'dim', `${helper ? `${f.path.split('/').pop()} · helper: guesses ahead for the models here` : vision ? `${f.path.split('/').pop()} · vision: lets the models here read pictures` : f.quant || f.path} · ${fmtBytes(f.size)}${f.parts ? ` in ${f.parts.length} parts` : ''}${f === pick && fits ? ' · suggested' : ''}${streams ? ' · runs from storage (slower)' : ''}${fits ? '' : ' · too big for this phone'}`));
      const add = el('button', f === pick ? 'primary-btn small' : 'ghost-btn small', '⬇ Add');
      add.onclick = () => addHf(info, f);
      line.append(add);
      box.append(line);
    }
  } catch (err) {
    box.innerHTML = '';
    box.append(el('p', 'hint', `Could not read it: ${err.message}`));
  }
}
function addHf(info, f) {
  const m = customFromHf(info, f);
  od().custom ||= [];
  if (!od().custom.some((x) => x.id === m.id)) od().custom.push(m);
  syncCustom();
  saveSettings(state.settings);
  render();
  download(byId(m.id) || m);
}
$('#od-hf-go').onclick = () => hfSearch();
// a listener, not onkeydown = … && …: a handler property that returns false cancels the key, and every key but Enter
// returned false – so Backspace deleted nothing (decision 340)
$('#od-hf-q').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return; // the Enter that ends a composition is not a search
  e.target.blur(); // the keyboard goes, so the results are not under it
  hfSearch();
});

// ---------- making images ----------
let genId = 0;
let generating = false;
let studio = false; // the Studio's Generate runs on this phone: all of its pictures, also between two of them
// the chats' pictures wait their turn: for the Studio's (the whole batch), for each other, for a model being converted
const picLine = pictureLine(() => generating || studio || !!convertingNow);
let textTurn = false; // a text model's reply has the turn, no picture
const picBusy = () => generating || studio || (picLine.turn() && !textTurn);
/** The engine was let go. The background protection ends only when no picture waits: Android does not let it start again behind another app. */
function engineFree() {
  picLine.next();
  if (generating || convertingNow || (studio && !stopBatch) || picLine.left() || hooks.replyPicsLeft?.()) hooks.workProgress?.('image', null); // not the last one's step
  else hooks.localWork?.('image', 0);
}
hooks.replyPicsDone = engineFree; // the last one is kept with its message
let idleStop = null;
// why the image engine is not running now (decision 326): said when a picture has to start it again
let engineGone = 'first';
// how long it stays loaded after a picture (decision 326): 10 minutes unless chosen; 0 = until the app closes
const keepMinutes = () => {
  const v = Number(od().image?.keepMin);
  return [0, 3, 10, 30].includes(v) ? v : 10;
};
function clearIdleStop() {
  clearTimeout(idleStop);
  idleStop = null;
}
function armIdleStop() {
  clearIdleStop();
  const min = keepMinutes();
  if (!min) return;
  idleStop = setTimeout(async () => {
    idleStop = null;
    if (generating || convertingNow) return;
    await letGo('idle');
  }, min * 60000);
}
/** The engine is stopped; why is kept for its next start – only when one was running (decision 326 review). */
async function letGo(why) {
  const st = await Dream?.status?.().catch(() => null);
  if (st?.running) engineGone = why;
  return stopPictures({ idle: `no picture for ${keepMinutes()} min`, text: 'a text model on the phone needed the memory', speech: 'turning speech into text needed the memory' }[why]);
}
/** The image engine is stopped; why: for the model log only (modellog.js). */
function stopPictures(why) {
  modelFreed('picture', why);
  return Dream?.stop().catch(() => {});
}
// The model log's view of the image engine (modellog.js): the phone says when the engine really starts ('engineStart'),
// not for whom – that is what was asked last.
let picFor = null; // { model, why, free } asked for now
let picLoad = null; // the engine's start for it, once there was one
let picFirst = 0; // when it first said it was at work
let picKey = '';
let picMaybe = ''; // something since that may have let it go
let picListening = false;
function pictureFor(o) {
  picFor = o;
  if (!picLoad?.entry) {
    // (a start still under way, the warm-up's, is this picture's too)
    picLoad = null;
    picFirst = 0;
  }
  if (picListening) return;
  picListening = true;
  Dream.addListener?.('engineStart', (e) => {
    if (modelIn('picture')) modelFreed('picture', e.key !== picKey ? `another model, size or option was needed (${picFor.why})` : `it had stopped, nobody said why (unknown${picMaybe && `; perhaps ${picMaybe}`})`);
    picKey = e.key;
    picMaybe = '';
    picLoad = modelAsked({ kind: 'picture', ...picFor });
  })?.catch?.(() => {});
}
/** What was asked for is there, or not. Of an error only its start: after it comes what the engine printed. */
function pictureCame(r, err = null) {
  const at = picLoad?.entry?.at;
  if (!at) return;
  const there = picFirst || (err ? 0 : Date.now());
  modelAnswered(picLoad, { backend: r?.backend, loadLog: { at, ...(there ? { ms: there - at } : {}) } }, err ? String(err.message || err).split(':')[0].slice(0, 80) : '');
}
// a text model on the phone loads only once the image engine has let go of its memory – never beside it (decision 295)
setBeforeNative(() => {
  // a chat's picture has the engine: the reply takes the next turn, before the pictures that wait. After its own
  // make_image it would else break off, as the next picture has begun by then
  if (picLine.turn() && !textTurn && !studio) return textAfterPicture();
  if (picBusy()) throw new Error('an image is being made on this phone – wait for it, then send again');
  clearIdleStop();
  return letGo('text');
});
/** Resolves when the phone's text model may load; the pictures go on once no text model writes any more. */
function textAfterPicture() {
  return new Promise((ready, fail) => {
    picLine
      .take(
        async (signal) => {
          textTurn = true;
          try {
            clearIdleStop();
            await letGo('text');
            ready();
            // (it is not busy yet while it loads its engine; one that was stopped meanwhile never is)
            for (let i = 0; !signal.aborted && (localBusy() || i < 10); i = localBusy() ? 10 : i + 1) await new Promise((r) => setTimeout(r, 200));
          } finally {
            textTurn = false;
          }
        },
        { first: true },
      )
      .catch(fail)
      .finally(engineFree);
  });
}
// decision 509: a transcription gets the memory too – the image engine lets go first, as for a text model
hooks.freeForSpeech = async () => {
  if (picBusy()) throw new Error('an image is being made on this phone – wait for it, then transcribe');
  clearIdleStop();
  await letAppFirst(); // a program in Linux using a phone model (decision 620)
  await letGo('speech');
};
// the engine that ran last (its key: kind, model, size patch…), for why the next start happens
let lastEngine = '';
/**
 * "Starting the image engine" only when the phone really starts one (decision 326 review): the native side says so,
 * as it alone knows whether the one running fits. → the listener, to be removed; say(text) is told why.
 */
function onEngineStart(say) {
  return Dream.addListener('engineStart', (e) => {
    const why =
      { idle: `it was let go after ${keepMinutes()} minutes unused`, text: 'a text model on the phone needed its memory' }[engineGone] ||
      (!lastEngine ? 'the first time takes a while' : lastEngine !== e.key ? 'another model or size needs it' : 'it had stopped');
    engineGone = '';
    lastEngine = e.key || '';
    say(why);
  });
}
/**
 * Decision 439: the Image Studio's model started – and Anima Turbo's drawing model loaded for its size – while the
 * prompt is typed, so the first picture does not wait for it (9–47 s measured, decisions 354–355). Not beside a text
 * model in memory (decision 295), not while a picture is made or a model converted, not for another phone.
 */
let warming = null;
async function warmUp() {
  if (!Dream?.start || warming || picBusy() || convertingNow || loadedLocal() || (od().image?.engine === 'lan' && od().lanUse)) return;
  const have = imageModels().filter(installed);
  const m = have.find((x) => x.id === od().image?.model) || have[0];
  if (!m) return;
  const pref = imagePrefsFor(m);
  const kind = familyOf(m);
  const want = pref.shape || 'square';
  const dims = want === 'custom' ? customDims(m, pref.cw, pref.ch) : imageDims(want, pref.size, m);
  const ownNpu = m.own === 'sd15npu';
  const npuName = ownNpu ? fileName(m) : kind === 'sd15' && npuInstalled(m) && npuCanMake(dims) ? fileName(npuOf(m)) : '';
  const slots = kind === 'animaturbo' && lorasInUse(lorasPicked()).length > 0;
  clearIdleStop();
  pictureFor({ model: m.name, why: 'the Image Studio was opened, ahead of a picture' });
  warming = Dream.start({ kind, name: ownNpu ? '' : fileName(m), npuName, ...(kind === 'anima' ? animaOf(m) : {}), ...dims, ...(slots ? { slots } : {}) })
    .then(pictureCame, (e) => pictureCame(null, e)) // a picture asked for later starts it and says why it could not
    .finally(() => {
      warming = null;
      if (!generating) armIdleStop(); // let go after a while if no picture comes, as after a picture
    });
}
hooks.warmImageEngine = warmUp;

/**
 * One picture on the phone (decision 295; decision 298 lets chat models ask for one): the image model chosen in the
 * Image tab (or the first on the phone), its steps and size unless asked otherwise. The text model lets go of its
 * memory first. → { url, seed, width, height, backend, model, seconds }
 */
async function makeImage(o = {}) {
  // the Image tab's pictures, made on another phone when that was chosen (decision 322); a chat's always here
  if (!o.chat && !o.forOther && od().image?.engine === 'lan' && od().lanUse) {
    const use = await lanEngineNow();
    if (!use) throw new Error('The other phone was connected on another Wi-Fi – join that Wi-Fi, or pick "Made on this phone"');
    return makeRemote(use, o);
  }
  return makeHere(o);
}
let remoteBusy = false;
/** A picture made by the other phone's engine (decision 322), kept in this phone's history like one made here. */
async function makeRemote(use, { prompt, negative = '', modelId = '', steps = 0, size = 0, shape = '', width = 0, height = 0, cfg = null, seed, sampler = '', start = null, startFrom = '', references = [], loras = [], onStatus = () => {}, onProgress = null, signal = null } = {}) {
  if (start || startFrom || references.some(Boolean)) throw new Error('A start picture or reference pictures are not sent to another phone – pick "Made on this phone" for this one');
  // decision 369: the LoRA files are on this phone – said, not left out of the picture without a word
  if (lorasInUse(loras).length) throw new Error('LoRAs are not sent to another phone – take them off, or pick "Made on this phone" for this one');
  if (remoteBusy) throw new Error('the other phone is making a picture for you already – wait for it');
  const m = IMAGE_MODELS.find((x) => x.id === modelId) || IMAGE_MODELS.find((x) => x.id === use.models[0]?.id);
  if (!m || !use.models.some((x) => x.id === m.id)) throw new Error('The other phone does not offer that model');
  remoteBusy = true;
  const t0 = Date.now();
  const dims = shape === 'custom' && width && height ? (familyOf(m) === 'animaturbo' ? customDims(m, width, height) : { width, height }) : imageDims(shape || 'square', Number(size) || 512, m);
  const s = cleanSeed(seed);
  try {
    onStatus(`Asking the other phone (${use.host})…`);
    onProgress?.({ step: 0, total: steps || 0, preview: '', ...dims });
    const r = await makeOnOther(use, { prompt, negative, modelId: m.id, steps, size, shape, width, height, cfg, sampler, ...(s === undefined ? {} : { seed: s }) }, {
      signal,
      onProgress: (p) => {
        onStatus(`Step ${p.step} of ${p.total}…`);
        onProgress?.({ step: p.step, total: p.total, preview: '', ...dims });
      },
    });
    const kind = familyOf(m);
    const dit = isDitFamily(kind);
    // what the other phone says it used, as numbers (it is another device's answer)
    if (typeof r?.png !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(r.png.slice(0, 200))) throw new Error('the other phone sent no picture');
    const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
    const used = { steps: Math.round(n(r.steps, 0)) || steps || 0, cfg: n(r.cfg, 0) || cfg || 7, sampler: typeof r.sampler === 'string' && /^[a-z_]{0,20}$/.test(r.sampler) ? r.sampler : sampler };
    const out = { png: undefined, b64: r.png, url: `data:image/png;base64,${r.png}`, seed: Math.round(n(r.seed, 0)), width: Math.round(n(r.width, dims.width)), height: Math.round(n(r.height, dims.height)), ms: n(r.ms, 0), backend: 'lan', model: m.name, modelId: m.id, style: m.style, steps: used.steps, cfg: dit ? 1 : clampCfg(used.cfg), sampler: dit ? '' : used.sampler, samplerName: dit ? 'its own sampler' : samplerName(used.sampler), change: null, painted: false, references: 0, seconds: Math.round((Date.now() - t0) / 1000), where: `on the other phone (${use.host})`, saved: '', convId: '' };
    await remember(out, { prompt, negative });
    return out;
  } finally {
    remoteBusy = false;
    onProgress?.(null);
  }
}
async function makeHere({ prompt, negative = '', modelId = '', steps = 0, quality = 0, size = 0, shape = '', width = 0, height = 0, cfg = null, cfgPart = null, seed, sampler = '', schedule = '', start = null, startFrom = '', maskFrom = '', maskAreas = [], maskGrow = null, maskFeather = null, maskFocus = true, maskPreview = false, strength = null, guide = null, turboPic = 'start', references = [], loras = [], convId = '', workspace = null, onStatus = () => {}, onProgress = null, signal = null, chat = false, forOther = false } = {}) {
  if (!Dream) throw new Error('Image making runs in the Android app');
  if (generating || (!chat && picLine.turn() && !textTurn)) throw new Error('a picture is being made on this phone already – wait for it');
  if (convertingNow) throw new Error('a model is being converted on this phone – wait for it'); // decision 318 review
  // a chat model's start picture: a file in the chat's workspace (decision 310); its own shape unless one is asked
  if (!start && startFrom) {
    start = { canvas: await workspacePicture(startFrom, workspace, convId) };
    shape ||= shapeOf(start.canvas.width, start.canvas.height);
    // inpainting from a chat (decision 325): the mask the Image tab's brush would make
    if (maskFrom || maskAreas?.length) {
      start.mask = await chatMask(start.canvas, { maskFrom, maskAreas, workspace, convId });
      // the picture's own shape: another would cut off part of it, and perhaps the masked part (decision 325 review)
      shape = shapeOf(start.canvas.width, start.canvas.height);
      // a masked part is made anew unless asked otherwise (0.6, the usual default, keeps too much of it)
      if (strength == null || strength === '') strength = 0.85;
    }
  }
  const have = imageModels().filter(installed);
  const m = have.find((x) => x.id === modelId) || have.find((x) => x.id === od().image?.model) || have[0];
  if (!m) throw new Error('No image model is on this phone – download one in On-device models › Image');
  const pref = imagePrefsFor(m);
  const kind = familyOf(m);
  if ((start || references.some(Boolean)) && !startsFromPictures(m)) throw new Error(`${m.name} draws from a prompt only – it cannot start from a picture`);
  // decision 359: Anima Turbo follows a whole picture's layout and pose – nothing of it is kept as it is
  const guided = !!start && guidesWithPictures(m, turboPic);
  if (guided && start.mask) throw new Error(turboStarts(m) ? `${m.name} follows a picture's layout here, so a part of it cannot be kept – pick "Start from it" to change only the painted part` : `${m.name} cannot change only a part of a picture: it follows a whole picture's layout and pose, and draws it anew. Leave out the mask, or pick another model (or add a picture encoder to it: decision 493)`);
  // a chat model's steps, CFG, sampler and size as this model takes them (decision 435): what it cannot take is the
  // Studio's, and said in the tool's result
  let notUsed = [];
  let askedDims = null;
  // decision 471: a chat model that asks for a size and no shape gets a square, not the Studio's own size – that one
  // takes its width and height and dropped the size, with no word in the result
  if (chat && Number(size) > 0 && !shape && pref.shape === 'custom') shape = 'square';
  if (chat) ({ steps, cfg, sampler, schedule, size, notUsed, dims: askedDims = null } = chatImageAsk(m, { steps, quality, cfg, sampler, schedule, size, shape: shape || pref.shape || 'square' }, sidesFor(m, npuInstalled(m))));
  if (signal?.aborted) throw new Error('cancelled');
  generating = true;
  hooks.localWork?.('image', 1);
  const id = `g${++genId}`;
  let sub = null;
  let startSub = null;
  const stop = () => Dream.cancel().catch(() => {});
  signal?.addEventListener?.('abort', stop);
  try {
    // what was asked, else the Image tab's choices (decision 307)
    const sides = sidesFor(m, npuInstalled(m));
    const want = shape || pref.shape || 'square';
    // a size of one's own (decision 315): the Image tab's, else the model's kept one
    const dims = want === 'custom' ? customDims(m, width || pref.cw, height || pref.ch) : askedDims || imageDims(want, sides.includes(Number(size)) ? Number(size) : pref.size, m);
    device = (await Store?.device().catch(() => null)) || device; // how hot the phone is now
    if (guided && guideWhyNot(dims)) throw new Error(`${m.name}: ${guideWhyNot(dims)}`);
    // decision 493: a start picture at a size the model's picture encoder has
    if (start && !guided && startWhyNot(m, dims)) throw new Error(`${m.name} cannot start from a picture at this size: ${startWhyNot(m, dims)}`);
    // decision 542: a painted part grown, softened at its edge and, when small, made close up – not for an editing
    // model (its 1 is the edit mode) nor SDXL's cut-out shapes (the picture sits in a square there)
    const fit = start?.mask && !guided && !editsWithPictures(m) && !(cutFrom1024(kind) && dims.width !== dims.height) ? fitMask(start, dims, { grow: maskGrow, feather: maskFeather, focus: maskFocus !== false }) : null;
    // the part to change, shown before anything is made
    if (maskPreview) {
      if (!fit) throw new Error(start?.mask ? `${m.name} keeps the paint as it is here: nothing to show` : 'a mask preview needs start_from and a mask');
      return { maskPreview: maskPreviewPng(fit), width: fit.W, height: fit.H, area: fit.area, grow: fit.grow, feather: fit.feather, model: m.name };
    }
    // decision 369: LoRAs through the size's slot graph – only a build that has one for this size
    const useLoras = kind === 'animaturbo' ? lorasInUse(loras) : [];
    if (useLoras.length && loraWhyNot(m, dims)) throw new Error(`LoRAs: ${loraWhyNot(m, dims)}`);
    const wantSteps = stepsFor(m, steps || Number(pref.steps) || 20);
    const heat = stepsForHeat(wantSteps, device, isDitFamily(kind) ? m.defaults?.steps || 0 : 0);
    if (heat.note) toast(heat.note, 4000);
    if (chat && heat.steps < wantSteps) notUsed.push(`${wantSteps} steps (the phone is hot: ${heat.steps} used)`); // decision 458
    // one big model in memory at a time: the text model goes while an image is made
    const stillWanted = () => {
      if (signal?.aborted) throw new Error('cancelled'); // Stop while it was getting ready: nothing is drawn
    };
    stillWanted();
    // the guide reader, the first time one is used (decision 359): 2.8 MB, one for every Anima Turbo model
    if (guided && !od().installed?.[TURBO_GUIDE.id]) {
      onStatus(`Getting the guide reader (${fmtBytes(TURBO_GUIDE.size)})…`);
      await getGuideReader();
      stillWanted();
    }
    const picWhy = forOther ? 'a picture for another phone' : chat ? 'a picture for a chat or a character' : 'a picture in the Image Studio';
    await unloadLocal(`${picWhy} needed the memory`);
    stillWanted();
    clearIdleStop();
    // an SD 1.5 NPU build makes 512 × 512 and its patch sizes: another size goes to the GPU or CPU (decision 312)
    // your own SD 1.5 NPU build (decision 318) is the NPU build itself, with no GPU/CPU build beside it
    const ownNpu = m.own === 'sd15npu';
    const npuName = ownNpu ? fileName(m) : kind === 'sd15' && npuInstalled(m) && npuCanMake(dims) ? fileName(npuOf(m)) : '';
    // "Starting the image engine" only when it is started, with why (decision 326): a loaded one draws at once
    let starting = false;
    onStatus('Getting ready…');
    // the step and the picture so far (decision 314): the last preview stays until a newer one comes
    let seen = '';
    const live = (e = {}) => onProgress?.({ step: e.step || 0, total: e.total || heat.steps, ...(e.entering ? { entering: true } : {}), preview: seen, width: dims.width, height: dims.height, starting });
    live();
    startSub = await onEngineStart((why) => {
      starting = true;
      onStatus(`Starting the image engine (${why})…`);
      live();
    });
    sub = await Dream.addListener('progress', (e) => {
      if (e.id !== id) return;
      picFirst ||= Date.now();
      if (e.preview) seen = `data:image/jpeg;base64,${e.preview}`;
      // step 0: the engine is getting ready (decision 355: its own counting is turned into the steps drawn)
      onStatus(e.step ? `Step ${e.step} of ${e.total}…` : 'Getting ready…');
      if (e.step) hooks.workProgress?.('image', { done: e.step, total: e.total }); // decision 610
      live(e);
    });
    stillWanted();
    const t0 = Date.now();
    const s = cleanSeed(seed);
    let useCfg = clampCfg(Number.isFinite(Number(cfg)) && cfg !== '' && cfg != null ? cfg : pref.cfg);
    // decision 458: Anima Turbo's engine goes up to CFG 12, and takes a negative prompt only above 1 – said, not hidden
    if (kind === 'animaturbo' && useCfg > 12) {
      if (chat) notUsed.push(`CFG ${useCfg} (${m.name} goes up to 12: 12 used)`);
      useCfg = 12;
    }
    if (chat && kind === 'animaturbo' && useCfg <= 1 && String(negative || '').trim()) notUsed.push(`negative (${m.name} uses one only with CFG above 1; give cfg 1.5–3 for it)`);
    const useSampler = samplerFor(kind, sampler || pref.sampler);
    // decision 541: the noise schedule – Anima Turbo's engine takes it as is; local-dream's as the sampler's Karras name
    const useSchedule = scheduleFor(kind, schedule || pref.schedule, useSampler);
    // decision 372: CFG on the first steps only (an Anima Turbo build's engine)
    const usePart = cleanCfgPart(cfgPart ?? pref.cfgPart);
    const cfgSteps = kind === 'animaturbo' ? cfgStepsFor(heat.steps, usePart, useCfg) : 0;
    // a picture to start from (decision 310): cut to the size asked, with the paint over what to change as a mask
    const from = start ? (fit ? fit.from : startImages(start, dims, cutFrom1024(kind) && dims.width !== dims.height ? 1024 : 0)) : null;
    const edits = editsWithPictures(m);
    // decision 542: a masked part may be made anew freely (1)
    const change = from && !guided ? clampStrength(strength, edits || fit ? 1 : 0.95) : null;
    const follow = guided ? clampGuide(guide) : null;
    const refs = edits ? references.filter(Boolean).slice(0, MAX_REFS) : [];
    const stride = od().image?.stride || (od().image?.preview === false ? 'off' : 'q');
    // decision 439: at 1024 and up a look on local-dream's engines is a decoder run of about 3 s (decision 355): by
    // default two in a picture, not four (Anima Turbo's are about 0.1 s and stay as they are)
    const looks = stride === 'q' && kind !== 'animaturbo' && dims.width * dims.height >= 1024 * 1024 ? Math.max(1, Math.ceil(heat.steps / 2)) : 0;
    const anima = kind === 'anima' ? animaOf(m) : null;
    pictureFor({ model: m.name, why: picWhy, free: device?.availMem });
    const r = await Dream.generate({ id, kind, name: ownNpu ? '' : fileName(m), npuName, ...(anima || {}), prompt, negative, steps: heat.steps, cfg: useCfg, scheduler: kind === 'animaturbo' ? useSampler : samplerWithSchedule(useSampler, useSchedule), ...(kind === 'animaturbo' && useSchedule !== 'simple' ? { schedule: useSchedule } : {}), ...(s === undefined ? {} : { seed: s }), ...dims, gpu: !!device?.opencl, preview: !!onProgress && stride !== 'off', stride: stride === 'q' ? looks : strideFor(stride, heat.steps), ...(refs.length ? { references: refs } : {}), ...(useLoras.length ? { loras: useLoras } : {}), ...(cfgSteps ? { cfgSteps } : {}), ...(guided ? { image: from.image, guide: follow, guideFile: TURBO_GUIDE.file } : from ? { image: from.image, ...(from.mask ? { mask: from.mask } : {}), denoise: change } : {}) }).catch((err) => {
      pictureCame(null, err);
      // the guide reader deleted since (decision 359): fetched again next time
      if (guided && /guide reader is not on this phone/.test(err?.message || '')) {
        delete od().installed[TURBO_GUIDE.id];
        saveSettings(state.settings);
      }
      // Low RAM off (decision 334): the engine stopping is most likely all of it not fitting at once – not said after
      // a Stop (the Image tab passes its signal too since decision 471), for a missing file or a refusal, nor to a phone borrowing this one;
      // read from the message's start, not the engine's log after it
      if (anima && !anima.lowram && !forOther && !signal?.aborted && err instanceof Error && !/cancelled|not complete|no NPU runtime|not part of this build|answered 4\d\d/i.test(err.message.slice(0, 60))) err.message = `${err.message} – Low RAM is off for this model; turn it back on if this happens again`;
      throw err;
    });
    pictureCame(r);
    // kept as a file in the chat's workspace (decision 308): images/image-<seed>.png, next to the chat's other files
    // decision 542: the new part put back into the start picture by its soft edge (from close up: shrunk to its place)
    if (fit && r.png) {
      r.png = await fitBack(fit, r.png, r);
      r.width = fit.W;
      r.height = fit.H;
    }
    const tGot = Date.now();
    const saved = convId ? await keepInWorkspace(convId, r.png, r.seed, workspace).catch(() => '') : '';
    if (saved && r.parts) r.parts.msSave = Date.now() - tGot; // said under the picture (decision 355)
    const dit = isDitFamily(kind);
    // decision 458: an NPU build that refused, so the picture was made on the GPU/CPU (and at its sizes) – said
    if (chat && npuName && r.backend !== 'npu') notUsed.push(`the NPU (it refused: ${String(r.npuError || 'no reason given').slice(0, 120)}; made ${device?.opencl ? 'on the GPU' : 'on the CPU'} at ${r.width}×${r.height})`);
    const out = { ...r, saved, madeIn: convId, convId: saved ? convId : '', b64: r.png, url: `data:image/png;base64,${r.png}`, png: undefined, model: m.name, modelId: m.id, style: m.style, steps: heat.steps, cfg: dit ? 1 : useCfg, ...(cfgSteps ? { cfgSteps, cfgPart: usePart } : {}), sampler: dit ? '' : useSampler, samplerName: dit ? 'its own sampler' : samplerName(useSampler), schedule: useSchedule, change, guide: follow, painted: !!from?.mask, ...(fit ? { maskEdge: fit.grow, closeUp: fit.area ? Math.round((fit.W / fit.area.w) * 10) / 10 : 0 } : {}), references: refs.length, ...(kind === 'animaturbo' ? { loras: useLoras, ...(useLoras.length ? { loraNote: r.lora || '' } : {}) } : {}), seconds: Math.round((Date.now() - t0) / 1000), where: r.backend === 'npu' ? 'on the NPU' : device?.opencl ? 'on the GPU' : 'on the CPU', npuName, ...(notUsed.length ? { notUsed } : {}) };
    // kept in the picture history (decision 320); waited for, so a batch does not pile up copies in memory
    // – not a picture made for another phone (decision 322): its prompt is that person's
    if (!forOther) await remember(out, { prompt, negative });
    return out;
  } finally {
    signal?.removeEventListener?.('abort', stop);
    sub?.remove?.();
    startSub?.remove?.();
    onProgress?.(null); // done (or stopped): the block goes
    generating = false;
    // the engine holds ~2 GB: let it go when no image is made for the time chosen (decision 326)
    armIdleStop();
    engineFree();
  }
}
/**
 * UltraFix (decision 317): local-dream's tiled img2img over a picture made 4× sharper – every part redrawn at the
 * model's own size and blended back, so the big picture gets real detail instead of the upscaler's smoothing. On the NPU
 * only; slow (minutes). r: the result being shown (its b64, or its URL, a JPEG at the 4× size).
 * → { url, b64, seconds }
 */
let ultrafixStopped = false;
async function ultrafixPicture(r, m, { prompt = '', negative = '', settings = {}, onStatus = () => {} } = {}) {
  if (!Dream) throw new Error('UltraFix runs in the Android app');
  if (picBusy()) throw new Error('a picture is being made on this phone already – wait for it');
  if (convertingNow) throw new Error('a model is being converted on this phone – wait for it'); // decision 318 review
  const kind = familyOf(m);
  const why = ultrafixWhyNot({ kind, width: r.width, height: r.height });
  if (why) throw new Error(why);
  const u = ultrafixSettings(settings);
  generating = true;
  hooks.localWork?.('image', 1);
  const id = `g${++genId}`;
  let sub = null;
  let startSub = null;
  // a Stop before the engine has the request (decision 317 review): asking it would forget the Stop
  ultrafixStopped = false;
  const stillWanted = () => {
    if (ultrafixStopped) throw new Error('cancelled');
  };
  $('#od-gen-cancel').hidden = false;
  try {
    await unloadLocal('UltraFix of a picture needed the memory');
    stillWanted();
    clearIdleStop();
    onStatus('UltraFix: getting ready…');
    startSub = await onEngineStart((why) => onStatus(`UltraFix: starting the image engine (${why})…`));
    sub = await Dream.addListener('progress', (e) => {
      if (e.id !== id) return;
      picFirst ||= Date.now();
      onStatus(`UltraFix: step ${e.step} of ${e.total}… (each step is every tile of the picture)`);
      if (e.step) hooks.workProgress?.('image', { done: e.step, total: e.total });
    });
    stillWanted();
    const t0 = Date.now();
    pictureFor({ model: m.name, why: 'UltraFix of a picture' });
    const res = await Dream.generate({
      id,
      kind,
      name: fileName(m),
      npuName: '',
      prompt: u.quality ? ULTRAFIX_PROMPT : prompt,
      negative,
      steps: u.steps,
      cfg: 1, // the regime local-dream tunes it for
      scheduler: samplerFor(kind, r.sampler || 'dpm'), // a picture made with ER-SDE (Anima Turbo) is fixed up with DPM++ (decision 362)
      seed: r.seed,
      width: r.width,
      height: r.height,
      image: r.b64 || r.url.split(',')[1],
      denoise: ultrafixStrength(u.change, u.steps),
      ultrafix: true,
      preview: false,
    }).catch((err) => {
      pictureCame(null, err);
      throw err;
    });
    pictureCame(res);
    const b64 = res.jpg || res.png;
    return { b64, url: `data:image/${res.jpg ? 'jpeg' : 'png'};base64,${b64}`, seconds: Math.round((Date.now() - t0) / 1000), steps: u.steps, change: u.change, quality: u.quality };
  } finally {
    sub?.remove?.();
    startSub?.remove?.();
    generating = false;
    $('#od-gen-cancel').hidden = true;
    armIdleStop();
    engineFree();
  }
}

/** A picture into a chat's workspace: images/image-<seed>.png (-2, -3… for the same seed again; -4x.jpg upscaled). → its path */
async function keepInWorkspace(convId, b64, seed, workspace = null, { suffix = '', ext = 'png' } = {}) {
  if (chatDeleted(convId)) return ''; // left (a temporary chat) or deleted while it was made: its files are gone, and stay gone (decision 650)
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // a tool's own workspace object when it has one (the one its run syncs and saves), else the chat's
  const w = workspace?.id === convId ? workspace : await getWorkspace(convId);
  const path = wsPut(w, shotName(w, `images/image-${seed ?? Date.now()}${suffix}`, ext, { bare: true }), bytes, { by: 'the image model' });
  if (state.current?.id === convId) hooks.filesChanged?.(); // the chat's 📁 count
  return path;
}
// ---------- a picture to start from (decision 310) ----------
/** The picture cut to cover w × h (centred), on a background when given. */
function cover(src, w, h, bg = '') {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (bg) {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
  }
  const k = Math.max(w / src.width, h / src.height);
  const dw = src.width * k;
  const dh = src.height * k;
  g.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
  return c;
}
/** { canvas, mask? } → the PNGs the engine takes: the picture at the size asked, and the mask white where to change. */
function startImages(start, dims, square = 0) {
  // see-through parts on white: the engine reads RGB, and a transparent PNG would otherwise start from black
  let pic = cover(start.canvas, dims.width, dims.height, '#fff');
  let paint = start.mask ? cover(start.mask, dims.width, dims.height, '#000') : null;
  if (square) {
    // SDXL makes another shape at 1024 × 1024 and cuts the middle out (decision 312 review): the picture goes in the
    // middle of that square, on a blurred copy of itself, and the paint in the same place, so nothing is zoomed
    const bg = cover(start.canvas, square, square, '#fff');
    const g = bg.getContext('2d');
    g.filter = 'blur(24px)';
    g.drawImage(bg, 0, 0);
    g.filter = 'none';
    g.drawImage(pic, (square - dims.width) / 2, (square - dims.height) / 2);
    pic = bg;
    if (paint) {
      const m = document.createElement('canvas');
      m.width = m.height = square;
      const mg = m.getContext('2d');
      mg.fillStyle = '#000';
      mg.fillRect(0, 0, square, square);
      mg.drawImage(paint, (square - dims.width) / 2, (square - dims.height) / 2);
      paint = m;
    }
  }
  const image = pic.toDataURL('image/png').split(',')[1];
  if (!paint) return { image, mask: '' };
  const c = paint;
  const g = c.getContext('2d');
  const d = g.getImageData(0, 0, c.width, c.height);
  let painted = 0;
  for (let i = 0; i < d.data.length; i += 4) {
    const on = d.data[i] + d.data[i + 1] + d.data[i + 2] > 0 ? 255 : 0; // any paint: change it
    if (on) painted++;
    d.data[i] = d.data[i + 1] = d.data[i + 2] = on;
    d.data[i + 3] = 255;
  }
  // all of the paint in a part the picture's new shape cuts off: nothing would change (decision 325 review)
  if (!painted) throw new Error('the part to change is outside what this shape keeps of the picture – pick its own shape');
  g.putImageData(d, 0, 0);
  return { image, mask: c.toDataURL('image/png').split(',')[1] };
}
/**
 * Decision 542: a painted part made so it fits in. The start picture and its paint at the size made; the paint grown a
 * little (hard, for the engine) and its edge softened (for putting the new part back); a small part made close up –
 * its area cut out, enlarged to the size made, and put back after. → { from: the engine's PNGs, full, soft, area,
 * grow, feather } (area null: the whole picture is made)
 */
function fitMask(start, dims, { grow, feather, focus = true } = {}) {
  const W = dims.width, H = dims.height;
  const full = cover(start.canvas, W, H, '#fff');
  const paint = cover(start.mask, W, H, '#000');
  const bits = maskBits(paint.getContext('2d').getImageData(0, 0, W, H).data, W, H);
  if (!maskBox(bits, W, H)) throw new Error('the part to change is outside what this shape keeps of the picture – pick its own shape');
  const g = cleanEdge(grow, edgeFor(W, H));
  const f = cleanEdge(feather, g);
  const grown = growMask(bits, W, H, g);
  const soft = softEdge(grown, W, H, f);
  const area = focus ? focusArea(maskBox(grown, W, H), W, H) : null;
  const maskC = document.createElement('canvas');
  maskC.width = W;
  maskC.height = H;
  const mg = maskC.getContext('2d');
  const md = mg.createImageData(W, H);
  for (let p = 0; p < W * H; p++) {
    const v = grown[p] ? 255 : 0;
    md.data[4 * p] = md.data[4 * p + 1] = md.data[4 * p + 2] = v;
    md.data[4 * p + 3] = 255;
  }
  mg.putImageData(md, 0, 0);
  const crop = (src) => {
    if (!area) return src;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const cg = c.getContext('2d');
    cg.imageSmoothingQuality = 'high';
    cg.drawImage(src, area.x, area.y, area.w, area.h, 0, 0, W, H);
    return c;
  };
  const b64 = (c) => c.toDataURL('image/png').split(',')[1];
  const pic = crop(full);
  const m = crop(maskC);
  if (area) {
    // enlarged, the mask is made hard again (the scaling softened it)
    const cg = m.getContext('2d');
    const d = cg.getImageData(0, 0, W, H);
    for (let i = 0; i < d.data.length; i += 4) d.data[i] = d.data[i + 1] = d.data[i + 2] = d.data[i] >= 128 ? 255 : 0;
    cg.putImageData(d, 0, 0);
  }
  return { from: { image: b64(pic), mask: b64(m) }, full, maskC, soft, area, grow: g, feather: f, W, H };
}
/** The made picture (base64 PNG) put back into the start picture by the soft edge (decision 542) → base64 PNG. */
async function fitBack(fit, png, made) {
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const { W, H, area } = fit;
  // made at another size (an NPU build that refused, on the GPU at its sizes) and not cut out: kept as made
  if (!area && (made.width !== W || made.height !== H)) return png;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  if (area) {
    g.drawImage(fit.full, 0, 0);
    g.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, area.x, area.y, area.w, area.h);
  } else g.drawImage(img, 0, 0, W, H);
  const out = g.getImageData(0, 0, W, H);
  blendBack(fit.full.getContext('2d').getImageData(0, 0, W, H).data, out.data, fit.soft);
  g.putImageData(out, 0, 0);
  return c.toDataURL('image/png').split(',')[1];
}
/** What the part to change looks like (decision 542): the start picture, the part in red, the close-up area outlined. */
function maskPreviewPng(fit) {
  const c = document.createElement('canvas');
  c.width = fit.W;
  c.height = fit.H;
  const g = c.getContext('2d');
  g.drawImage(fit.full, 0, 0);
  const over = document.createElement('canvas');
  over.width = fit.W;
  over.height = fit.H;
  const og = over.getContext('2d');
  const d = og.createImageData(fit.W, fit.H);
  for (let p = 0; p < fit.soft.length; p++) {
    d.data[4 * p] = 255;
    d.data[4 * p + 3] = Math.round(fit.soft[p] * 140);
  }
  og.putImageData(d, 0, 0);
  g.drawImage(over, 0, 0);
  if (fit.area) {
    g.strokeStyle = '#ffd400';
    g.lineWidth = Math.max(2, Math.round(fit.W / 256));
    g.setLineDash([8, 6]);
    g.strokeRect(fit.area.x + 1, fit.area.y + 1, fit.area.w - 2, fit.area.h - 2);
  }
  return c.toDataURL('image/png');
}
/** A picture (a URL: data:, blob:) into a canvas no bigger than 1024 a side. */
function pictureCanvas(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c);
    };
    img.onerror = () => reject(new Error('not a picture it can read'));
    img.src = url;
  });
}
/**
 * A chat model's mask (decision 325), the start picture's size: white where it is made anew. From a black-and-white
 * picture in the workspace (light = anew; a JPEG's grey noise is not), and/or areas as fractions of the picture.
 */
async function chatMask(pic, { maskFrom = '', maskAreas = [], workspace = null, convId = '' }) {
  const c = document.createElement('canvas');
  c.width = pic.width;
  c.height = pic.height;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  if (maskFrom) {
    const m = await workspacePicture(maskFrom, workspace, convId);
    g.drawImage(m, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2];
      const on = d.data[i + 3] >= 128 && lum >= 128 ? 255 : 0;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = on;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  }
  g.fillStyle = '#fff';
  for (const a of maskAreas || []) {
    const x = a.x * c.width, y = a.y * c.height, w = a.w * c.width, h = a.h * c.height;
    if (a.oval) {
      g.beginPath();
      g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      g.fill();
    } else g.fillRect(x, y, w, h);
  }
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let on = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 0) on++;
  if (!on) throw new Error(maskFrom ? `${maskFrom} has no white part: white is what is made anew` : 'the mask areas cover nothing');
  return c;
}
/** A workspace file as a start picture (make_image's start_from). */
async function workspacePicture(path, workspace, convId) {
  const w = workspace?.id === convId ? workspace : await getWorkspace(convId);
  const clean = cleanPath(String(path || ''));
  const bytes = w?.files?.[clean]?.data;
  if (!bytes) throw new Error(`${path} is not in this chat's workspace`);
  const url = URL.createObjectURL(new Blob([bytes]));
  try {
    return await pictureCanvas(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// the Image tab's start picture: the picture, and what was painted over it (same size)
async function setInitPicture(url) {
  const canvas = await pictureCanvas(url);
  const mask = $('#od-mask');
  mask.width = canvas.width;
  mask.height = canvas.height;
  mask.getContext('2d').clearRect(0, 0, mask.width, mask.height);
  // a size of your own stays (decision 315 review): the picture is fitted to it
  initPic = { canvas, mask, painted: false, shape: $('#od-shape').value === 'custom' ? 'custom' : shapeOf(canvas.width, canvas.height) };
  $('#od-init-img').src = canvas.toDataURL('image/png');
  $('#od-init-box').hidden = false;
  $('#od-init-pick').hidden = true;
  setPainting(false);
  // the shape follows the picture's (only for this picture: the saved choice is not changed)
  $('#od-shape').value = initPic.shape;
  sizeNote();
  initNote();
  showRefs();
  strengthLabel();
}
function clearInit() {
  initPic = null;
  $('#od-init-box').hidden = true;
  $('#od-init-pick').hidden = !startsFromPictures(imageModels().find((x) => x.id === $('#od-img-model').value));
  $('#od-init-img').removeAttribute('src');
  $('#od-shape').value = od().image?.shape || 'square';
  setPainting(false);
  sizeNote();
  showRefs();
  strengthLabel();
}
function initNote() {
  const n = $('#od-init-note');
  if (!initPic) return (n.textContent = '');
  const m = imageModels().find((x) => x.id === $('#od-img-model').value);
  if (guidesWithPictures(m, picMode())) {
    n.textContent = 'The new picture keeps this one’s layout and pose; its colours and details come from the prompt.' + (turboStarts(m) ? '' : ` To start from it (and paint a part), get the picture encoder on the model’s card (${fmtBytes(TURBO_ENCODER.size)}).`);
    return;
  }
  n.textContent = initPic.painted ? 'Only the painted part changes; the rest is kept. Its edge is grown and softened so it blends in. 1 draws something new there.' : 'The whole picture changes by this much. Paint over a part to change only that.';
}
function setPainting(on) {
  $('.od-init-stage').classList.toggle('painting', on);
  $('#od-mask-toggle').setAttribute('aria-pressed', String(on));
  $('#od-mask-toggle').textContent = on ? '✓ Done painting' : '🖌 Paint what to change';
  $('#od-brush').hidden = !on;
  $('#od-mask-clear').hidden = !initPic?.painted;
}
$('#od-init-pick').onclick = () => $('#od-init-file').click();
$('#od-init-file').onchange = async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  const url = URL.createObjectURL(f);
  try {
    await setInitPicture(url);
  } catch (err) {
    toast(err.message);
  } finally {
    URL.revokeObjectURL(url);
  }
};
$('#od-init-clear').onclick = clearInit;
$('#od-strength').addEventListener('input', strengthLabel);
$('#od-guide').addEventListener('input', () => ($('#od-guide-val').textContent = $('#od-guide').value));
// pictures to take from (decision 315): kept while the app is open, not saved (they can be large)
let refPics = [];
function showRefs() {
  const list = $('#od-ref-list');
  list.innerHTML = '';
  // the engine counts the start picture as picture 1 when there is one, else these from 1 (decision 315 review)
  const first = initPic ? 2 : 1;
  $('#od-refs-hint').textContent = initPic ? `– a face, a style, an object: say in the prompt what to take ("the dog from picture 2"). The start picture is picture 1.` : `– a face, a style, an object: say in the prompt what to take ("the dog from picture 1").`;
  refPics.forEach((r, i) => {
    const cell = el('div', 'od-ref');
    const img = el('img');
    img.src = r.url;
    img.alt = `Picture ${i + first} to take from`;
    const n = el('span', 'od-ref-n', String(i + first));
    const x = el('button', 'od-ref-x', '✕');
    x.type = 'button';
    x.title = 'Leave this picture out';
    x.onclick = () => {
      refPics.splice(i, 1);
      showRefs();
    };
    cell.append(img, n, x);
    list.append(cell);
  });
  $('#od-ref-add').hidden = refPics.length >= MAX_REFS;
}
$('#od-ref-add').onclick = () => $('#od-ref-file').click();
$('#od-ref-file').onchange = async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f || refPics.length >= MAX_REFS) return;
  const url = URL.createObjectURL(f);
  try {
    // no bigger than about a megapixel: each one lengthens what the model reads, and memory is what limits them
    const c = await pictureCanvas(url);
    const k = Math.min(1, Math.sqrt((1024 * 1024) / (c.width * c.height)));
    const out = document.createElement('canvas');
    out.width = Math.max(64, Math.round(c.width * k));
    out.height = Math.max(64, Math.round(c.height * k));
    const g = out.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(c, 0, 0, out.width, out.height);
    const data = out.toDataURL('image/jpeg', 0.92);
    refPics.push({ url: data, b64: data.split(',')[1] });
    showRefs();
  } catch (err) {
    toast(err.message);
  } finally {
    URL.revokeObjectURL(url);
  }
};
$('#od-mask-toggle').onclick = () => setPainting(!$('.od-init-stage').classList.contains('painting'));
$('#od-mask-clear').onclick = () => {
  if (!initPic) return;
  initPic.mask.getContext('2d').clearRect(0, 0, initPic.mask.width, initPic.mask.height);
  initPic.painted = false;
  setPainting($('.od-init-stage').classList.contains('painting'));
  initNote();
  strengthRange();
};
{
  // painting: a finger or the mouse leaves translucent red over what is to change
  const c = $('#od-mask');
  let last = null;
  const at = (e) => {
    const b = c.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * c.width, y: ((e.clientY - b.top) / b.height) * c.height };
  };
  const stroke = (p) => {
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(255, 64, 64, 0.55)';
    g.fillStyle = 'rgba(255, 64, 64, 0.55)';
    g.lineCap = g.lineJoin = 'round';
    g.lineWidth = Math.max(4, Number($('#od-brush').value || 0.08) * Math.max(c.width, c.height));
    g.beginPath();
    g.moveTo(last.x, last.y);
    g.lineTo(p.x, p.y);
    g.stroke();
    last = p;
  };
  c.addEventListener('pointerdown', (e) => {
    if (!initPic || !$('.od-init-stage').classList.contains('painting')) return;
    e.preventDefault();
    c.setPointerCapture?.(e.pointerId);
    last = at(e);
    stroke({ x: last.x + 0.01, y: last.y });
  });
  c.addEventListener('pointermove', (e) => last && stroke(at(e)));
  const up = () => {
    if (!last || !initPic) return void (last = null);
    last = null;
    // decision 542: a painted part is mostly redrawn – the 0.6 left from the whole picture kept too much of the old one
    if (!initPic.painted && $('#od-strength').value === '0.6') $('#od-strength').value = '0.85';
    initPic.painted = true;
    $('#od-mask-clear').hidden = false;
    initNote();
    strengthRange();
  };
  c.addEventListener('pointerup', up);
  c.addEventListener('pointercancel', up);
}

/**
 * A picture four times bigger on the NPU (decision 310): the upscaler that suits the model's style. → { url, b64,
 * width, height, seconds } (a JPEG)
 */
async function upscalePicture({ b64, style, ask = true, onStatus = () => {}, signal = null }) {
  if (!Dream?.upscale) throw new Error('4× upscaling runs in the Android app');
  const taken = () => generating || (ask && picBusy()); // (ask: the Studio's; a chat's has its turn already)
  if (taken()) throw new Error('a picture is being made on this phone already – wait for it');
  if (convertingNow) throw new Error('a model is being converted on this phone – wait for it'); // decision 318 review
  const u = upscalerFor(style);
  const b = upOf(u);
  if (!b) throw new Error("4× upscaling runs on a Snapdragon's NPU, which this phone does not have");
  if (!upInstalled(u)) {
    if (!ask) throw new Error(`the upscaler is not downloaded – the user can add "${u.name}" in On-device models › Image`);
    if (!confirm(`Download ${u.name} (${fmtBytes(b.size)})?`)) throw new Error('cancelled');
    onStatus(`Downloading ${u.name}…`);
    if (!(await getUpscaler(u))) throw new Error('the upscaler did not download');
    // a picture may have been started while it downloaded: one at a time (decision 310 review)
    if (taken()) throw new Error('a picture is being made on this phone already – wait for it');
  if (convertingNow) throw new Error('a model is being converted on this phone – wait for it'); // decision 318 review
  }
  if (signal?.aborted) throw new Error('cancelled');
  generating = true;
  hooks.localWork?.('image', 1);
  clearIdleStop();
  const stop = () => Dream.cancel().catch(() => {});
  signal?.addEventListener?.('abort', stop);
  try {
    onStatus('Making it 4× sharper on the NPU…');
    const t0 = Date.now();
    picMaybe = 'for the 4× upscaler';
    const r = await Dream.upscale({ upscaler: od().installed[u.id]?.file || fileName(b), png: b64 });
    return { url: `data:image/jpeg;base64,${r.jpg}`, b64: r.jpg, width: r.width, height: r.height, seconds: Math.round((Date.now() - t0) / 1000), upscaler: u.name };
  } finally {
    signal?.removeEventListener?.('abort', stop);
    generating = false;
    armIdleStop();
    engineFree();
  }
}

/**
 * The copy of a 4× picture that goes into the chat's messages: at most 1600 pixels a side (a 2048² JPEG would add
 * megabytes to every save of the chat) – the full one is the workspace file (decision 310 review).
 */
function chatCopy(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      if (k === 1) return resolve(url);
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(url);
    img.src = url;
  });
}

/**
 * For chat models (make_image): a picture, made 4× sharper too when asked and the upscaler is on the phone. Decision
 * 412: the model and LoRAs it names (o.model, o.loras: [{ name, weight }]) matched to the phone's; the LoRAs' trigger
 * words go into the prompt.
 */
hooks.makeImage = async (o) => {
  if (Dream) hooks.localWork?.('image', 1); // from the wait on, not only from the drawing
  try {
    return await picLine.take(
      (signal) => {
        if ((o.convId && chatDeleted(o.convId)) || o.gone?.()) throw new Error('cancelled'); // the chat was left (a temporary one) or deleted while it waited, or the reply
        return makeForChat({ ...o, signal });
      },
      {
        signal: o.signal,
        onWait: () => {
          const why = convertingNow ? 'Waiting for the model being converted…' : 'Waiting for the picture before it…';
          if (o.onStatus) o.onStatus(why);
          else toast(why, 4000);
        },
      },
    );
  } finally {
    engineFree();
  }
};
/** A chat's picture at its turn: what is on the phone is looked at now – a model may have come or gone while it waited. */
async function makeForChat(o) {
  const { model: wantModel, loras: wantLoras, ...rest } = o;
  const have = imageModels().filter(installed);
  const m = wantModel ? pickImageModel(have, wantModel) : have.find((x) => x.id === od().image?.model) || have[0];
  const asked = parseLoraArgs(wantLoras);
  let prompt = o.prompt;
  let loras = [];
  let triggersAdded = [];
  if (asked.length) {
    if (!m || !takesLoras(m)) throw new Error(`LoRAs: ${loraWhyNot(m)} – ${m?.name || 'this model'} cannot use them. Pick a model that takes LoRAs, or leave loras out`);
    const lib = await refreshLoraLibrary().catch(() => loraLibrary());
    const r = pickLoras(lib, asked, od().loraWords || {});
    loras = r.picks;
    ({ prompt, added: triggersAdded } = withTriggers(prompt, r.triggers));
  }
  const r = { ...(await makeImage({ ...rest, prompt, modelId: m?.id || '', loras, chat: true })), ...(triggersAdded.length ? { triggersAdded } : {}) };
  if (!o.upscale || r.maskPreview) return r;
  try {
    const u = await upscalePicture({ b64: r.b64, style: r.style, ask: false, onStatus: o.onStatus, signal: o.signal });
    // decision 458: a 4× copy that could not be saved is said – the file named is the 1× one then
    let saveErr = '';
    const saved = r.convId ? await keepInWorkspace(r.convId, u.b64, r.seed, o.workspace, { suffix: '-4x', ext: 'jpg' }).catch((e) => ((saveErr = e?.message || 'it could not be written'), '')) : '';
    // decision 510: with the LoRAs' trigger words, as the 1× copy has them
    await remember({ ...r, b64: u.b64, width: u.width, height: u.height }, { kind: '4x', prompt, negative: o.negative });
    return { ...r, url: await chatCopy(u.url), b64: u.b64, width: u.width, height: u.height, upscaled: true, saved: saved || r.saved, ...(saveErr ? { upscaleNote: `The 4× picture could not be saved in the workspace (${saveErr}); the file named is the picture before it was made sharper (${r.width}×${r.height}).` } : {}) };
  } catch (err) {
    return { ...r, upscaleNote: `It was not made 4× sharper: ${err.message}.` };
  }
}
/** Whether a chat model may be offered make_image: an image model is on this phone. */
hooks.canMakeImage = () => !!Dream && imageModels().some(installed);
/**
 * What a model is set to in the Image Studio, for make_image's description (decision 435): what a chat's picture gets
 * for what it leaves out, and the steps and samplers it takes. → "8 steps (takes 1–32; made for 8), CFG 1, Euler (has …), schedule simple (has …)"
 */
function settingsLine(m) {
  const p = imagePrefsFor(m);
  const kind = familyOf(m);
  const steps = stepsFor(m, Number(p.steps) || 20);
  const bits = [`${steps} steps${m.stepChoices?.length ? ` (takes 1–32; made for ${m.defaults?.steps || 8})` : ''}`];
  if (isDitFamily(kind)) bits.push('its own CFG and sampler');
  else bits.push(`CFG ${clampCfg(p.cfg)}`, `sampler ${samplerFor(kind, p.sampler)} (has ${samplersFor(kind).join(', ')})`);
  // decision 541: the noise schedule, where the engine has a choice
  const sch = schedulesFor(kind);
  if (sch.length) bits.push(`schedule ${scheduleFor(kind, p.schedule, samplerFor(kind, p.sampler))} (has ${sch.join(', ')})`);
  // decision 458: an Anima Turbo build's own sizes, width × height – its size choices are classes (768 makes 576×1024),
  // not long sides, so "sizes 512, 768" told a chat model it could not have the 1024 it can
  if (kind === 'animaturbo') bits.push(`sizes ${turboSizes(m).map((x) => x.replace('x', '×')).join(', ')} (size is the long side)`);
  else bits.push(`sizes ${[...sidesFor(m, npuInstalled(m))].sort((a, b) => a - b).join(', ')}`);
  return bits.join(', ');
}
/** What make_image's description lists (decision 412): the image models on this phone, and the LoRAs. */
hooks.imageChoices = () => {
  const have = imageModels().filter(installed);
  if (!Dream || !have.length) return null;
  const def = (have.find((x) => x.id === od().image?.model) || have[0]).id;
  return { models: have.map((m) => ({ id: m.id, name: m.name, style: m.style || '', family: familyOf(m), loraSizes: Array.isArray(m.loraSizes) ? m.loraSizes : [], picked: m.id === def, set: settingsLine(m) })), loras: loraLibrary().map(({ file, triggers, tags, why, civWords, brief }) => ({ file, triggers, tags, why, ...(civWords ? { civWords } : {}), ...(brief ? { brief } : {}) })), words: od().loraWords || {} };
};
// the LoRA files are listed once at start for it (the Studio reads them again when opened, and after an import)
if (Dream) setTimeout(() => refreshLoraLibrary().catch(() => {}), 3000);

let genAbort = null; // the Studio's Generate: aborted by Stop (decision 471)
async function generate() {
  if (!Dream) return toast('Image making runs in the Android app');
  if (picBusy()) return;
  const prompt = $('#od-prompt').value.trim();
  if (!prompt) return toast('Describe the image first');
  $('#od-generate').disabled = true;
  $('#od-gen-cancel').hidden = false;
  const status = $('#od-gen-status');
  status.textContent = 'Starting…'; // not the last picture's line while this one starts
  saveDraft(true);
  // the picture so far, a slow bar and the step (decision 314), where the last picture was until this one is made
  const live = $('#od-live');
  let liveNode = null;
  // several pictures from one Generate (decision 315): each its own seed (the one given, then the next ones)
  const count = Math.max(1, Math.min(10, Number($('#od-count').value) || 1));
  const tag = (n) => (count > 1 ? `Picture ${n} of ${count} · ` : '');
  let at = 1;
  const onProgress = (p) => {
    if (!p) return;
    liveNode = liveImageNode({ ...p, label: p.step ? `${tag(at)}Step ${p.step} of ${p.total}` : `${tag(at)}${p.starting ? 'Starting the image engine…' : 'Getting ready…'}` }, liveNode);
    if (!liveNode.isConnected) live.replaceChildren(liveNode);
    live.hidden = false;
    // the pictures made so far stay in view while the next is made (decision 315 review)
    if (!made.length) $('#od-gen-out').hidden = true;
  };
  const made = [];
  stopBatch = false;
  // decision 471: a Stop before the engine had the request (a text model unloading first) was forgotten and the picture
  // made anyway – the engine's own flag is set again when the request arrives. The batch's own signal is checked first
  genAbort = new AbortController();
  studio = !(od().image?.engine === 'lan' && od().lanUse); // made on another phone: this one's engine is free
  try {
    const seed0 = cleanSeed($('#od-seed').value);
    // what was set when Generate was pressed, for every picture of the batch (decision 315 review)
    const m = imageModels().find((x) => x.id === $('#od-img-model').value);
    const ask = { prompt, negative: $('#od-negative').value.trim(), modelId: $('#od-img-model').value, steps: clampSteps($('#od-steps').value), size: Number($('#od-size').value) || 512, shape: initPic?.shape || $('#od-shape').value, width: Number($('#od-w').value) || 0, height: Number($('#od-h').value) || 0, cfg: clampCfg($('#od-cfg').value), cfgPart: cleanCfgPart($('#od-cfg-part').value), sampler: $('#od-sampler').value, schedule: $('#od-schedule').disabled ? '' : $('#od-schedule').value, start: initPic ? { canvas: initPic.canvas, mask: initPic.painted && !guidesWithPictures(m, picMode()) ? initPic.mask : null } : null, turboPic: picMode(), strength: $('#od-strength').value, maskFocus: od().image?.maskFocus !== false, guide: $('#od-guide').value, references: editsWithPictures(m) ? refPics.map((x) => x.b64) : [], loras: familyOf(m) === 'animaturbo' ? lorasPicked() : [], convId: state.current?.messages?.length ? state.current.id : '' };
    for (; at <= count && !stopBatch; at++) {
      // past the largest seed: from 0 again, so each picture still has its own
      const r = await makeImage({ ...ask, signal: genAbort.signal, seed: seed0 === undefined ? '' : (seed0 + at - 1) % 2147483648, onStatus: (t) => (status.textContent = !live.hidden && /^Step \d/.test(t) ? `${tag(at)}Making the picture…` : t), onProgress });
      const how = r.change != null ? ` · changed ${Math.round(r.change * 100)}% of the ${r.painted ? `painted part${r.closeUp ? ` (made close up at ${r.closeUp}×)` : ''}` : 'start picture'}` : r.guide != null ? ` · following the guide picture's layout (${r.guide})` : '';
      const refs = r.references ? ` · took from ${r.references} more picture${r.references === 1 ? '' : 's'}` : '';
      r.line = `Made ${r.width} × ${r.height} ${r.where} in ${r.seconds} s${timingLine(r.parts, r.seconds * 1000)} · ${r.steps} steps · CFG ${r.cfg}${r.cfgSteps ? ` on the first ${r.cfgSteps}` : ''} · ${r.samplerName}${r.schedule && !['simple', 'normal'].includes(r.schedule) && !/_karras$/.test(r.sampler || '') ? ` · ${scheduleName(r.schedule)} schedule` : ''} · seed ${r.seed}${r.loras?.length ? ` · LoRA ${loraLine(r.loras)}${r.loraNote ? ` (${r.loraNote})` : ''}` : ''}${how}${refs}${r.saved ? ` · saved in this chat's workspace as ${r.saved}` : ''}${r.npuSkipped ? ` (not on the NPU: ${r.npuSkipped})` : r.npuName && r.backend !== 'npu' ? ` (the NPU refused: ${String(r.npuError || 'no reason given').slice(0, 120)})` : ''}`;
      r.prompt = prompt;
      r.negative = ask.negative; // UltraFix takes the picture's own (decision 317 review)
      // the PNG once (as its URL), and a small copy for the strip: up to 10 big pictures next to the engine otherwise
      delete r.b64;
      r.thumb = await thumbOf(r.url).catch(() => r.url);
      made.push(r);
      // each one shows as it is made, with the ones before it under it
      status.textContent = `${count > 1 ? `${made.length} of ${count} made · ` : ''}${r.line}`;
      batch = made;
      showResult(r.url, prompt, imageModels().find((x) => x.id === r.modelId), r);
      $('#od-gen-out').hidden = false;
      if (at < count) live.hidden = true;
    }
    if (stopBatch && made.length < count) status.textContent = `Stopped · ${made.length} of ${count} made.`;
  } catch (err) {
    const stopped = /cancelled/.test(err.message);
    status.textContent = stopped ? (made.length ? `Stopped · ${made.length} of ${count} made.` : 'Stopped.') : `Could not make it: ${err.message}${made.length ? ` (${made.length} of ${count} made)` : ''}`;
  } finally {
    clearTimeout(liveNode?._creep);
    live.hidden = true;
    live.replaceChildren();
    $('#od-gen-out').hidden = false;
    $('#od-generate').disabled = false;
    $('#od-gen-cancel').hidden = true;
    if (studio) {
      studio = false;
      engineFree();
    }
  }
}
/** A small copy of a picture for the strip under it (decision 315 review). */
function thumbOf(url) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => {
      const k = 128 / Math.max(i.width, i.height);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(i.width * k));
      c.height = Math.max(1, Math.round(i.height * k));
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    i.onerror = () => reject(new Error('no picture'));
    i.src = url;
  });
}
/** Stop: the picture being made, and the rest of the batch (decision 315). */
let stopBatch = false;
/** The pictures of the last Generate, shown small under the one in view (decision 315). */
let batch = [];

/** The ongoing notification's Stop (decision 283): downloads pause and the image being made stops (decision 295). */
hooks.stopLocalWork = () => {
  for (const id of progress.keys()) Store?.cancel({ id }).catch(() => {});
  // the pictures that wait too, whoever asked for them: each Stop only brought the next one before
  hooks.stopReplyPics?.();
  picLine.stop();
  if (generating || studio) {
    stopBatch = true;
    genAbort?.abort();
    Dream?.cancel().catch(() => {});
  }
};

let shownResult = null; // the result on screen: a long UltraFix does not take the screen back from another picture
function showResult(url, prompt, m, r) {
  shownResult = r;
  const out = $('#od-gen-out');
  out.innerHTML = '';
  const img = el('img');
  img.src = url;
  img.alt = prompt;
  img.onclick = () => openImageViewer(url, picName(r));
  const add = el('button', 'ghost-btn small', '💬 Add to this chat');
  add.onclick = () => addToChat(url, prompt, m, r);
  // the same seed with a changed prompt keeps the picture's layout: a variation instead of a new picture
  const keep = el('button', 'ghost-btn small od-keep-seed', `🔁 Same seed (${r.seed})`);
  keep.onclick = () => {
    $('#od-seed').value = String(r.seed);
    toast('Seed kept – change the prompt and Generate for a variation');
  };
  // decision 310: this picture as the start of the next one, and 4× bigger on the NPU
  const again = el('button', 'ghost-btn small od-change', '✏️ Change this');
  again.title = 'Start the next picture from this one';
  again.onclick = () =>
    setInitPicture(r.url)
      .then(() => {
        $('#od-init-box').scrollIntoView({ block: 'nearest' });
        toast('Change the prompt, set how much to change, and Generate');
      })
      .catch((e) => toast(e.message));
  // decision 320: what it was made with, as text web UIs read
  const copy = el('button', 'ghost-btn small od-copy-settings', '📋 Settings');
  copy.title = 'Copy what it was made with (prompt, steps, sampler, CFG, seed, size, model)';
  copy.onclick = () => copySettings(paramsOf(r, { prompt: r.prompt || prompt }));
  const btns = el('div', 'row gap-sm wrap');
  btns.append(add, keep, again, copy);
  if (Dream?.upscale && device && upscalerBuild(upscalerFor(r.style), device) && !r.upscaled) {
    const up = el('button', 'ghost-btn small od-upscale', '🔍 4× sharper');
    up.title = `${upscalerFor(r.style).name}: ${r.width * 4} × ${r.height * 4}, on the NPU`;
    up.onclick = async () => {
      const status = $('#od-gen-status');
      up.disabled = true;
      try {
        const u = await upscalePicture({ b64: r.b64 || r.url.split(',')[1], style: r.style, onStatus: (t) => (status.textContent = t) });
        Object.assign(r, { url: u.url, b64: u.b64, width: u.width, height: u.height, upscaled: true });
        await remember(r, { kind: '4x' });
        if (r.thumb) r.thumb = await thumbOf(u.url).catch(() => u.url);
        // next to the original in the chat's workspace: image-<seed>-4x.jpg
        if (r.convId) r.saved = await keepInWorkspace(r.convId, u.b64, r.seed, null, { suffix: '-4x', ext: 'jpg' }).catch(() => r.saved);
        status.textContent = `Made 4× sharper: ${u.width} × ${u.height} in ${u.seconds} s with ${u.upscaler}${r.saved ? ` · saved in this chat's workspace as ${r.saved}` : ''}`;
        r.line = status.textContent; // what tapping it in the strip shows again
        showResult(r.url, prompt, m, r);
      } catch (err) {
        status.textContent = /cancelled/.test(err.message) ? 'Not upscaled.' : `Could not upscale it: ${err.message}`;
        up.disabled = false;
      }
    };
    btns.append(up);
  }
  // decision 317: UltraFix, once it is 4× bigger – its own few steps, on the NPU
  let fixBox = null;
  if (Dream && r.upscaled && !r.ultrafixed && ultrafixable(m)) {
    const fix = el('button', 'ghost-btn small od-ultrafix-btn', '✨ UltraFix');
    fix.title = 'Redraw the 4× picture tile by tile, for real detail (slow)';
    fixBox = ultrafixBox(r, m, prompt);
    fix.onclick = () => {
      fixBox.hidden = !fixBox.hidden;
      if (!fixBox.hidden) fixBox.scrollIntoView({ block: 'nearest' });
    };
    btns.append(fix);
  }
  out.append(img, btns);
  if (fixBox) out.append(fixBox);
  if (batch.length > 1 && batch.includes(r)) {
    const strip = el('div', 'od-batch');
    for (const b of batch) {
      const t = el('img', b === r ? 'on' : '');
      t.src = b.thumb || b.url;
      t.alt = `Seed ${b.seed}`;
      t.title = `Seed ${b.seed}`;
      t.onclick = () => {
        $('#od-gen-status').textContent = b.line || '';
        showResult(b.url, b.prompt || prompt, imageModels().find((x) => x.id === b.modelId), b);
      };
      strip.append(t);
    }
    out.append(strip);
  }
}

const picName = (r) => `image-${r.seed}${r.ultrafixed ? '-4x-fix.jpg' : r.upscaled ? '-4x.jpg' : '.png'}`;

/** UltraFix's settings (kept per model, as local-dream keeps them) and its Run button. */
function ultrafixBox(r, m, prompt) {
  const box = el('div', 'od-ultrafix');
  box.hidden = true;
  const kept = () => ultrafixSettings(od().ultrafix?.[m.id] || {});
  const u = kept();
  box.innerHTML = `<p class="hint">Redraws this ${r.width} × ${r.height} picture in 1024 × 1024 tiles with the model, so it gets real detail. It suits anime models best. It takes minutes and warms the phone: keep it for the pictures you like.</p>
    <div class="od-uf-row"><label>Steps <select class="field small od-uf-steps"></select></label><label>Steps that change it <select class="field small od-uf-change"></select></label></div>
    <label class="toggle od-uf-q"><input type="checkbox" class="od-uf-quality"> <span>Use quality words instead of the prompt <span class="dim">(<i></i> – the tiles do not each redraw the subject)</span></span></label>
    <p class="dim od-uf-note"></p>
    <div class="row gap-sm"><button class="primary-btn small od-uf-run">✨ Run UltraFix</button></div>`;
  box.querySelector('.od-uf-q i').textContent = ULTRAFIX_PROMPT;
  const steps = box.querySelector('.od-uf-steps');
  const change = box.querySelector('.od-uf-change');
  const quality = box.querySelector('.od-uf-quality');
  for (let i = 1; i <= 20; i++) steps.append(new Option(String(i), String(i)));
  const fillChange = (want) => {
    change.innerHTML = '';
    for (let i = 1; i <= Math.min(10, Number(steps.value)); i++) change.append(new Option(String(i), String(i)));
    change.value = String(Math.min(want, Number(steps.value), 10));
  };
  steps.value = String(u.steps);
  fillChange(u.change);
  quality.checked = u.quality;
  const note = box.querySelector('.od-uf-note');
  const warn = (now) => (note.textContent = now.change / now.steps > 0.5 ? 'More than half the steps changing it: the picture may drift from the original (half or less is suggested).' : '');
  warn(u);
  const save = () => {
    const now = ultrafixSettings({ steps: steps.value, change: change.value, quality: quality.checked });
    od().ultrafix = { ...(od().ultrafix || {}), [m.id]: now };
    saveSettings(state.settings);
    warn(now);
  };
  steps.onchange = () => {
    fillChange(Number(change.value));
    save();
  };
  change.onchange = save;
  quality.onchange = save;
  const run = box.querySelector('.od-uf-run');
  let running = false;
  run.onclick = async () => {
    // it takes minutes: the button stops it while it runs
    if (running) {
      run.disabled = true;
      ultrafixStopped = true;
      Dream?.cancel().catch(() => {});
      return;
    }
    const status = $('#od-gen-status');
    save();
    running = true;
    run.textContent = '■ Stop UltraFix';
    try {
      const f = await ultrafixPicture(r, m, { prompt: r.prompt || prompt, negative: r.negative ?? $('#od-negative').value.trim(), settings: kept(), onStatus: (t) => (status.textContent = t) });
      Object.assign(r, { url: f.url, b64: f.b64, ultrafixed: true });
      await remember(r, { kind: 'ultrafix' });
      if (r.thumb) r.thumb = await thumbOf(f.url).catch(() => f.url);
      if (r.convId) r.saved = await keepInWorkspace(r.convId, f.b64, r.seed, null, { suffix: '-4x-fix', ext: 'jpg' }).catch(() => r.saved);
      status.textContent = `UltraFixed: ${r.width} × ${r.height} in ${f.seconds} s · ${f.change} of ${f.steps} steps${f.quality ? ' · quality words' : ''}${r.saved ? ` · saved in this chat's workspace as ${r.saved}` : ''}`;
      r.line = status.textContent;
      if (shownResult === r) showResult(r.url, prompt, m, r);
    } catch (err) {
      status.textContent = /cancelled/.test(err.message) ? 'UltraFix stopped.' : `UltraFix failed: ${err.message}`;
    } finally {
      running = false;
      run.disabled = false;
      run.textContent = '✨ Run UltraFix';
    }
  };
  return box;
}
/** The image as a reply in the chat on screen: shown under it, with what it was asked for. */
async function addToChat(url, prompt, m, r) {
  const conv = state.current;
  if (!conv) return;
  if (state.runs.has(conv.id)) return toast('Wait for the reply to finish'); // put after it, the reply stood still on screen (decision 650)
  // made while another chat (or an empty one) was on screen: the file goes into this chat's workspace now
  if (r.convId !== conv.id) {
    r.saved = await keepInWorkspace(conv.id, url.split(',')[1] || '', r.seed, null, r.upscaled ? { suffix: r.ultrafixed ? '-4x-fix' : '-4x', ext: 'jpg' } : {}).catch(() => '');
    r.convId = r.saved ? conv.id : '';
  }
  if (r.upscaled) url = await chatCopy(url);
  conv.messages.push({ role: 'assistant', content: `🎨 *${prompt.replace(/[*_]/g, '')}*`, at: Date.now(), model: `${m.name} (on this phone)`, ...(conv.acp ? { acpAside: true } : {}), shownImages: [{ shown: [{ url, name: picName(r), path: r.saved || '' }], caption: `${r.width}×${r.height} · ${r.steps} steps · CFG ${r.cfg} · seed ${r.seed}${r.upscaled ? ' · 4× sharper' : ''}${r.ultrafixed ? ' · UltraFix' : ''}` }], imagined: { prompt, model: m.id, seed: r.seed, width: r.width, height: r.height, steps: r.steps, cfg: r.cfg, sampler: r.sampler, ...(r.change != null ? { change: r.change } : {}), ...(r.upscaled ? { upscaled: true } : {}), ...(r.ultrafixed ? { ultrafixed: true } : {}) } });
  persist(conv);
  rerenderLast();
  openSheet('#models-sheet', false);
  openSheet('#studio-sheet', false);
  openSheet('#settings-sheet', false); // the chat it was added to shows
}

// ---------- your own models (decision 318) ----------
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * An Anima model's two memory choices (local-dream's), used the next time it starts: kept with your own model, or per
 * model for one from the list (decision 319). On by default; it may be switched off on any phone (decision 334) – under
 * 14 GiB all of it at once may not fit, so the switch says so, and a failed picture says to turn it back on.
 */
const animaNeedsLow = () => !!device && ramGb(device) < 14;
function animaOf(m) {
  const e = (od().own || []).find((x) => x.id === m.id);
  const saved = e || od().animaOpts?.[m.id] || {};
  const lowram = saved.lowram !== false;
  return { lowram, seqDit: lowram && !!saved.seqDit };
}
function animaOptions(m) {
  const box = el('div', 'od-anima');
  const e = (od().own || []).find((x) => x.id === m.id);
  const cur = animaOf(m);
  // kept as set, not as used: the one-half switch survives Low RAM going off and on again (decision 334 review)
  const kept = { ...cur, ...(od().animaOpts?.[m.id] || {}) };
  const opt = (label, key, on, title) => {
    const l = el('label', 'toggle small');
    const c = Object.assign(el('input'), { type: 'checkbox', checked: on });
    l.title = title;
    c.onchange = () => {
      if (e) e[key] = c.checked;
      else (od().animaOpts ||= {})[m.id] = { ...kept, [key]: c.checked };
      saveSettings(state.settings);
      render();
    };
    l.append(c, el('span', null, label));
    return l;
  };
  const low = opt('Low RAM', 'lowram', cur.lowram, animaNeedsLow() ? 'Loads its parts one at a time (on by default). Off is faster, but on a phone with less than 16 GB all of it at once may not fit: Android may close the image engine or the app – turn it back on if it does' : 'Loads its parts one at a time: slower, but fits a 12 GB phone (on by default)');
  box.append(low);
  if (cur.lowram) box.append(opt('One DiT half at a time', 'seqDit', cur.seqDit, 'Even less memory at once, slower per step'));
  return box;
}

/**
 * Decision 493: an Anima Turbo model of your own gets its picture encoder (enc.bin, built on the PC: the tiny Wan 2.1
 * encoder, the same for every Anima build) – then it starts from a picture and redraws a painted part.
 */
function encoderButton(m) {
  if (IMAGE_MODELS.includes(m)) withEnc(m, od().encSizes?.[m.id]);
  const has = turboStarts(m);
  // decision 496: the published one, downloaded; a file of one's own stays the other way
  if (!has) {
    const box = el('span', 'od-enc');
    const dl = el('button', 'ghost-btn small od-enc-get', progress.has(`enc:${TURBO_ENCODER.id}`) ? 'Getting the picture encoder…' : `⬇ Picture encoder · ${fmtBytes(TURBO_ENCODER.size)}`);
    dl.title = 'Optional: lets every Anima Turbo model start from a picture and change only a painted part (the tiny Wan 2.1 encoder, MIT licence, built for the 8 Elite). One download for all of them.';
    dl.disabled = progress.has(`enc:${TURBO_ENCODER.id}`);
    dl.onclick = async () => {
      if (generating) return toast('A picture is being made – wait for it');
      dl.disabled = true;
      dl.textContent = 'Getting the picture encoder…';
      try {
        await getEncoder();
        const n = imageModels().filter((x) => familyOf(x) === 'animaturbo' && installed(x) && turboStarts(x)).length;
        toast(`${n === 1 ? '1 Anima Turbo model' : `${n} Anima Turbo models`} now start${n === 1 ? 's' : ''} from a picture`, 5000);
      } catch (err) {
        if (!/cancelled/.test(err.message)) toast(err.message, 6000);
      }
      render();
      showImageChoices();
    };
    box.append(dl, fileEncoderButton(m, false));
    return box;
  }
  return fileEncoderButton(m, true);
}
function fileEncoderButton(m, has) {
  const b = el('button', 'ghost-btn small od-enc-add', has ? '🖼 Picture encoder ✓' : '📂 From a file');
  b.title = has ? `Starts from a picture at ${m.encSizes.map((x) => x.replace('x', ' × ')).join(', ')}. One file serves all your Anima Turbo models; tap to replace it.` : 'The picture encoder, built once on a PC (the guide: docs/anima-start-picture.md in Chronicle’s repository): one file for all your Anima Turbo models – with it they start from a picture and change only a painted part';
  b.onclick = async () => {
    if (ownBusy) return toast('Another model is being added – wait for it');
    if (generating) return toast('A picture is being made – wait for it');
    ownBusy = SHARED_ENCODER;
    b.disabled = true;
    const status = { textContent: '' };
    try {
      // decision 495: into the shared folder; copies added on cards before (the same file) are deleted there
      const r = await pickInto(SHARED_ENCODER, 'enc.bin', status);
      if (!r) return;
      const sizes = (r.encSizes || []).filter((x) => /^[0-9]{3,4}x[0-9]{3,4}$/.test(x));
      if (!sizes.length) return toast('That is not a picture encoder for Anima Turbo');
      od().encShared = sizes;
      od().encSizes = {}; // the per-model copies were the same file: the shared one serves them now
      for (const e of od().own || []) if (e.encSizes && !e.encFromZip) delete e.encSizes;
      saveSettings(state.settings);
      const turbo = imageModels().filter((x) => familyOf(x) === 'animaturbo' && installed(x));
      const n = turbo.filter(turboStarts).length;
      toast(`${n === 1 ? turbo.find(turboStarts)?.name || '1 model' : `${n} Anima Turbo models`} now start${n === 1 ? 's' : ''} from a picture (${sizes.map((x) => x.replace('x', ' × ')).join(', ')})${r.freed > 0 ? ` · ${fmtBytes(r.freed)} of copies freed` : ''}`, 6000);
      render();
      showImageChoices();
    } catch (err) {
      toast(`Could not add it: ${err.message || err}`, 5000);
    } finally {
      ownBusy = '';
      b.disabled = false;
    }
  };
  return b;
}

/** A model made or unpacked: kept in the list, on the phone, and picked in the Image tab. */
function keepOwn(entry) {
  od().own = [...(od().own || []).filter((x) => x.id !== entry.id), entry];
  od().installed[entry.id] = { at: Date.now(), bytes: entry.bytes || 0 };
  od().image = { ...(od().image || {}), model: entry.id };
  saveSettings(state.settings);
  render();
  // picked in the Image tab, over the one picked before (render keeps the shown pick)
  const sel = $('#od-img-model');
  if (sel.value !== entry.id) {
    sel.value = entry.id;
    showImageChoices();
  }
}

/** The picker → a file copied (or a zip unpacked) into the folder, with its progress on `status`. → the result, or null when nothing was picked */
async function pickInto(folder, as, status) {
  // decision 357: after an Anima Turbo build is unpacked, its picture sizes are read from its files
  const sub = await Dream.addListener('importProgress', (e) => e.folder === folder && (status.textContent = e.checking ? 'Reading which picture sizes it holds…' : `Copying… ${fmtBytes(e.done)}${e.total > 0 ? ` of ${fmtBytes(e.total)}` : ''}`));
  try {
    const r = await Dream.importFile({ folder, as });
    return r?.files || r?.bytes ? r : null;
  } finally {
    sub?.remove?.();
  }
}

function ownForm(kind) {
  const form = $('#od-own-form');
  if (!form.hidden && form.innerHTML) return toast('Finish or cancel the model being added first');
  $('#od-emb').hidden = true;
  form.hidden = false;
  const zip = kind === 'zip';
  form.innerHTML = `<h4>${zip ? 'Add a converted model' : 'Convert an SD 1.5 model'}</h4>
    <label class="field-label">Name <input class="field od-own-name" maxlength="60" placeholder="${zip ? 'My NPU model' : 'My SD 1.5 model'}"></label>
    <div class="od-own-grid">
      ${zip ? '' : '<label>CLIP skip <select class="field small od-own-clip"><option value="1">1 · most</option><option value="2">2 · anime</option></select></label>'}
      <label>Its pictures <select class="field small od-own-style"><option value="anime">Drawings / anime</option><option value="realistic">Photos</option></select></label>
    </div>
    <div class="row gap-sm wrap"><button class="ghost-btn small od-own-pick">📂 ${zip ? 'Pick the .zip' : 'Pick the model (.safetensors)'}</button><span class="dim od-own-picked"></span></div>
    ${zip ? '' : '<div class="od-own-loras"></div><button class="ghost-btn small od-own-lora-add" hidden>＋ Add a LoRA (.safetensors)</button>'}
    <p class="hint od-own-status">${zip ? 'A zip made for local-dream (an SD 1.5 NPU build, SDXL, Anima, or a DiT model), or an Anima Turbo build for the 8 Elite (part0–3.bin, text.bin, dec.bin…). It is unpacked here; what it is shows from its files.' : 'An SD 1.5 checkpoint (about 2–4 GB). Converting it takes a few minutes and a few GB of memory; the model is then about 1.2 GB and runs on the GPU/CPU, up to 512 × 512.'}</p>
    <div class="row gap-sm">${zip ? '' : '<button class="primary-btn small od-own-go" disabled>Convert</button>'}<button class="ghost-btn small od-own-cancel">Cancel</button></div>`;
  const q = (c) => form.querySelector(c);
  const status = q('.od-own-status');
  let folder = '';
  let picked = false;
  let picking = 0; // copies in flight
  let closed = false; // Cancel pressed: what comes back after it is not kept
  let n = 0;
  const loras = [];
  const done = () => {
    closed = true;
    form.hidden = true;
    form.innerHTML = '';
    ownBusy = '';
  };
  // Convert only with the model whole and no copy coming in
  const canGo = () => !zip && (q('.od-own-go').disabled = !picked || picking > 0 || convertingNow === folder);
  const pick = async (as) => {
    picking++;
    canGo();
    try {
      return await pickInto(folder, as, status);
    } finally {
      picking--;
      if (!closed) canGo();
    }
  };
  const drop = async () => {
    if (folder) await Store?.remove({ name: folder }).catch(() => {});
  };
  const meta = () => ({ name: q('.od-own-name').value.trim() || (zip ? 'My model' : 'My SD 1.5 model'), style: q('.od-own-style').value });
  q('.od-own-cancel').onclick = async () => {
    const f = folder;
    const wasPicking = picking > 0;
    done();
    if (convertingNow === f) return void Dream.cancel({ convert: true }).catch(() => {}); // the engine deletes nothing: the form's convert drops it
    // a copy coming in stops, and the engine deletes the folder; otherwise it goes now
    if (wasPicking) await Dream.cancelImport?.({ folder: f }).catch(() => {});
    else if (f) await Store?.remove({ name: f }).catch(() => {});
  };
  q('.od-own-pick').onclick = async () => {
    if (ownBusy && ownBusy !== folder) return toast('Another model is being added – wait for it');
    folder ||= ownId(meta().name);
    ownBusy = folder;
    const btn = q('.od-own-pick');
    btn.disabled = true;
    try {
      const r = await pick(zip ? '' : 'model.safetensors');
      if (closed) return;
      if (!r) {
        status.textContent = 'Nothing picked.';
        return;
      }
      if (zip) {
        const k = ownKind(r.files || [], r.sizes || [], r.loraSizes || [], r.encSizes || []);
        if (k.why) {
          await drop();
          folder = '';
          status.textContent = `This is not a model the image engine runs: ${k.why}.`;
          return;
        }
        keepOwn({ id: folder, ...meta(), ...k, ...(k.encSizes ? { encFromZip: true } : {}), bytes: r.bytes, from: 'zip', at: Date.now() });
        toast(`${meta().name} is on this phone – pick it in the 🎨 Image Studio`);
        done();
        return;
      }
      picked = true;
      q('.od-own-picked').textContent = `${r.name || 'model.safetensors'} · ${fmtBytes(r.bytes)}`;
      status.textContent = 'Add LoRAs if you like, then Convert.';
      q('.od-own-lora-add').hidden = false;
      canGo();
      btn.textContent = '📂 Pick another';
    } catch (e) {
      if (closed) return;
      status.textContent = /cancelled/.test(e.message) ? 'Stopped.' : e.message;
      // the engine deleted what came in: a zip's folder, or the model file (a new pick of it is needed)
      if (zip) folder = '';
      else {
        picked = false;
        q('.od-own-picked').textContent = '';
        canGo();
      }
    } finally {
      if (!closed) {
        btn.disabled = false;
        if (zip) ownBusy = ''; // a zip is unpacked in one go: kept, refused or failed, the next one may come
      }
    }
  };
  if (zip) return;
  q('.od-own-lora-add').onclick = async () => {
    if (loras.length >= 8) return toast('Up to 8 LoRAs');
    const as = `lora-${++n}.safetensors`;
    const r = await pick(as).catch((e) => (closed || (status.textContent = e.message), null));
    if (!r || closed) return;
    const item = { as, weight: 1, name: r.name || as };
    loras.push(item);
    const rowEl = el('div', 'row gap-sm od-own-lora');
    rowEl.innerHTML = `<span class="od-own-lora-name"></span><label>weight <input class="field small" type="number" min="-2" max="2" step="0.05" value="1"></label><button class="ghost-btn small" title="Take it off">✕</button>`;
    rowEl.querySelector('.od-own-lora-name').textContent = `${item.name} · ${fmtBytes(r.bytes)}`;
    rowEl.querySelector('input').onchange = (ev) => (item.weight = Math.max(-2, Math.min(2, Number(ev.target.value) || 0)));
    rowEl.querySelector('button').onclick = () => {
      loras.splice(loras.indexOf(item), 1);
      rowEl.remove();
      Dream.dropImportFile({ folder, as }).catch(() => {});
    };
    q('.od-own-loras').append(rowEl);
    status.textContent = 'Add more, or Convert.';
  };
  q('.od-own-go').onclick = async () => {
    if (!picked || picking) return;
    if (picBusy()) return toast('A picture is being made – wait for it');
    const go = q('.od-own-go');
    go.disabled = true;
    q('.od-own-pick').disabled = true;
    q('.od-own-lora-add').disabled = true;
    ownBusy = folder;
    convertingNow = folder;
    hooks.localWork?.('image', 1);
    const sub = await Dream.addListener('convertProgress', (e) => e.folder === folder && (status.textContent = `Converting… ${e.line}`));
    try {
      await unloadLocal('an image model is being converted'); // the conversion takes a few GB: the text model goes
      const clipSkip = Number(q('.od-own-clip').value) === 2 ? 2 : 1;
      const r = await Dream.convert({ folder, clipSkip, loras: loras.map(({ as, weight }) => ({ as, weight })) });
      const k = ownKind(r.files || []);
      if (k.why || k.native !== 'sd15cpu') throw new Error(k.why || 'the conversion made something unexpected');
      keepOwn({ id: folder, ...meta(), ...k, bytes: r.bytes, from: 'convert', clipSkip, loras: loras.length, at: Date.now() });
      toast(`${meta().name} is ready – pick it in the 🎨 Image Studio`);
      done();
    } catch (e) {
      if (closed) {
        await drop(); // Cancel while it converted: the converter has stopped, its folder goes
        return;
      }
      status.textContent = /cancelled/.test(e.message) ? 'Stopped.' : `It could not be converted: ${e.message}`;
      convertingNow = '';
      canGo();
      q('.od-own-pick').disabled = false;
      q('.od-own-lora-add').disabled = false;
      // the form stays open with its files: still this form's folder, not a leftover
    } finally {
      if (convertingNow === folder) convertingNow = '';
      sub?.remove?.();
      engineFree();
    }
  };
}

/** Embeddings (textual inversions): the engine reads them all when it starts; a prompt uses one by its name. */
async function showEmbeddings() {
  const box = $('#od-emb');
  box.hidden = false;
  box.innerHTML = `<h4>Embeddings</h4>
    <p class="hint">An embedding is a small .safetensors file that adds a word to your prompts – write its name in the prompt or in what to leave out (for example <i>easynegative</i>). One made for SD 1.5 is for SD 1.5 models, one for SDXL for SDXL. The image engine starts again to take a new one.</p>
    <div class="od-emb-list"><p class="dim">Loading…</p></div>
    <div class="row gap-sm"><button class="ghost-btn small od-emb-add">＋ Add an embedding</button><button class="ghost-btn small od-emb-close">Close</button></div>`;
  const list = box.querySelector('.od-emb-list');
  const fill = async () => {
    const r = await Dream.embeddings().catch(() => ({ embeddings: [] }));
    list.innerHTML = '';
    if (!r.embeddings?.length) list.append(el('p', 'dim', 'None yet.'));
    for (const e of r.embeddings || []) {
      const it = el('div', 'row gap-sm od-emb-row');
      const word = e.name.replace(/\.safetensors$/, '');
      it.innerHTML = `<b>${esc(word)}</b><span class="dim">${esc(fmtBytes(e.bytes))}</span>`;
      const del = el('button', 'ghost-btn small', '🗑');
      del.title = `Delete ${word}`;
      del.onclick = async () => {
        if (picBusy() || convertingNow) return toast('The image engine is busy – wait for it');
        if (!confirm(`Delete the embedding ${word}?`)) return;
        await Dream.removeEmbedding({ name: e.name }).catch((err) => toast(err.message));
        fill();
      };
      it.append(del);
      list.append(it);
    }
  };
  box.querySelector('.od-emb-add').onclick = async () => {
    if (picBusy() || convertingNow) return toast('The image engine is busy – wait for it');
    try {
      const r = await Dream.addEmbedding();
      if (r?.name) toast(`Added – write ${r.name.replace(/\.safetensors$/, '')} in a prompt to use it`);
    } catch (e) {
      toast(e.message);
    }
    fill();
  };
  box.querySelector('.od-emb-close').onclick = () => (box.hidden = true);
  fill();
}
$('#od-own-convert').onclick = () => ownForm('convert');
$('#od-own-zip').onclick = () => ownForm('zip');
$('#od-emb-btn').onclick = () => showEmbeddings();

$('#od-generate').onclick = () => (picBusy() ? toast('A picture is being made already (by a chat) – wait for it') : generate());
$('#od-gen-cancel').onclick = () => {
  stopBatch = true;
  genAbort?.abort();
  // the guide reader being fetched for the first guided picture (359 review): Stop ends that too
  if (progress.has(`guide:${TURBO_GUIDE.id}`)) Store?.cancel({ id: `guide:${TURBO_GUIDE.id}` }).catch(() => {});
  ultrafixStopped = true;
  Dream?.cancel().catch(() => {});
  cancelOther();
};

/** /imagine <prompt>: the Image tab with the prompt filled in (the composer's command). */
hooks.imagine = (prompt) => {
  openStudio().then(() => {
    if (prompt) {
      $('#od-prompt').value = prompt;
      saveDraft(true);
    }
    if (!imageModels().some(installed) && !lanOffered().length) toast('Download an image model first (about 1.2 GB)');
    else if (prompt) generate();
  });
};

// a download that finished while the app was closed is found at start (decision 295)
setTimeout(() => Store && readDevice().catch(() => {}), 4000);

wireImageHistory();
wireImageTemplates();
wireLoras();
// decision 321: where downloads come from, temporary files, the engine's caches and the logs
wireUpkeep({
  Store,
  Dream,
  busy: () => (picBusy() ? 'A picture is being made – wait for it' : convertingNow || ownBusy ? 'A model is being added – wait for it' : ''),
  nameOf: (folder) => imageModels().find((m) => fileName(m) === folder || npuOf(m) && fileName(npuOf(m)) === folder)?.name || folder,
  refresh: () => reconcile(),
});
// decision 322: lending this phone's image engine on the Wi-Fi, and using another phone's
wireLanEngine({
  makeImage: makeHere,
  offered: () => IMAGE_MODELS.filter(installed),
  busy: () => (picBusy() ? 'it is making a picture' : convertingNow || ownBusy ? 'it is adding a model' : localBusy() ? 'its text model is busy' : ''),
  changed: () => {
    shownFor = '';
    render();
  },
});
