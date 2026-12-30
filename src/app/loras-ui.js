// LoRAs in the Image Studio (decision 369): for an Anima Turbo build made with LoRA slots, up to four LoRA files kept
// on this phone, each at a strength, used for the pictures made until taken off. The files are added with the phone's
// file picker into the models folder (anima-loras); the engine reads them (lora.cpp) and fills the size's slot graph.
import { $, el, state, toast } from './core.js';
import { openSheet } from './chatlist.js';
import { saveSettings } from '../store.js';
import { askText, confirmSheet } from './choose.js';
import { fmtBytes } from '../ondevice.js';
import { cleanLoraPicks, cleanLoraWords, clampLoraStrength, loraLabel, loraMatches, loraWords, loraWhyNot, promptWithWord, LORA_STRENGTH, MAX_LORAS } from '../loras.js';
import { BLUR_FROM, CIVITAI, baseModelNote, civitaiSearchUrl, civitaiThumb, exampleLine, loraBrief, loraFileName, lookupLora, parseCivitaiModelItem, parseCivitaiRef, parseCivitaiSearch, withCivitaiKey } from '../civitai.js';
import { httpRequest } from '../api.js';

const od = () => (state.settings.ondevice ||= { installed: {} });
let Dream = null;
let Store = null; // the model downloader (decision 485: LoRAs from Civitai)
let hooks = { model: () => null, dims: () => null };
let library = null; // what listLoras said last: [{ file, bytes, layers, rank, format, why? }]
let importing = false;

/** models-ui hands in the engine plugin, the model picked and the size the Studio would make. */
export function initLoras(h) {
  Dream = h.Dream || null;
  Store = h.Store || null;
  hooks = { ...hooks, ...h };
}

/** The LoRAs picked in the Studio (kept with the app's settings). */
export const lorasPicked = () => cleanLoraPicks(od().image?.loras);
function setPicked(list) {
  od().image = { ...(od().image || {}), loras: cleanLoraPicks(list) };
  saveSettings(state.settings);
  showLoras();
}
/** Decision 369: picks put back from a saved prompt or a picture's settings (unknown files are kept, shown as missing). */
export function applyLoras(list) {
  if (Array.isArray(list)) setPicked(list);
}

// decision 370: trigger words typed for a LoRA on this phone, by file (over what the file says)
const typedWords = (file) => od().loraWords?.[file];
function setTypedWords(file, words) {
  const all = { ...(od().loraWords || {}) };
  if (words.length) all[file] = words;
  else delete all[file];
  od().loraWords = all;
  saveSettings(state.settings);
}
const entryOf = (file) => (library || []).find((x) => x.file === file);

// ---------- decision 482: what Civitai says about each file ----------
// od().loraInfo[file] = { sha256, bytes, mtime, civitai?: { model, version, baseModel, words, url, images, … }, notFound?: when }
const infoAll = () => (od().loraInfo ||= {});
/** What is known of a file, while it is the same file (same size and date as when its hash was taken). */
function infoOf(x) {
  const i = infoAll()[x?.file];
  return i && i.bytes === x.bytes && (i.mtime == null || x.mtime == null || i.mtime === x.mtime) ? i : null;
}
/** For Settings › Storage (decision 759): found on Civitai, this very file; and trigger words you typed for it, which go with it. */
export const loraKnown = (file, bytes) => ({ civitai: !!infoOf({ file, bytes })?.civitai, words: !!typedWords(file)?.length });
function setInfo(file, patch) {
  const all = infoAll();
  if (patch === null) delete all[file];
  else all[file] = { ...(all[file] || {}), ...patch };
  saveSettings(state.settings);
}
/** A LoRA's file is gone: out of the picks and the list, with what was looked up. keepWords: moved, not deleted – your words wait for it. */
export async function forgetLora(file, { keepWords = false } = {}) {
  if (!keepWords) setTypedWords(file, []);
  setInfo(file, null);
  setPicked(lorasPicked().filter((p) => p.file !== file));
  opened.delete(file);
  await loadLibrary().catch(() => {});
}
const civGet = (url) => (globalThis.__ocmCivitaiGet || httpRequest)(url, { timeoutMs: 30000 });
/** The file's SHA-256: kept from before while its size and date are the same, else read (a few seconds). */
async function hashOf(x) {
  const have = infoOf(x);
  if (have?.sha256) return have.sha256;
  if (!Dream?.hashLora) throw new Error('This version of the app cannot read the file’s fingerprint');
  const r = await Dream.hashLora({ file: x.file });
  // a new fingerprint: what was found for the old file is not this one's
  setInfo(x.file, { sha256: String(r.sha256).toLowerCase(), bytes: r.bytes ?? x.bytes, mtime: r.mtime ?? x.mtime, civitai: undefined, notFound: undefined });
  return infoAll()[x.file].sha256;
}
/** Looks one file up on Civitai: kept with the app's settings. → 'found' | 'missing' */
async function lookUp(x, say = () => {}) {
  say('reading its fingerprint…');
  const sha = await hashOf(x);
  say('asking Civitai…');
  const r = await lookupLora(sha, civGet);
  if (r.notFound) {
    setInfo(x.file, { civitai: undefined, notFound: Date.now() });
    return 'missing';
  }
  setInfo(x.file, { civitai: r.info, notFound: undefined });
  return 'found';
}
let looking = false;
/**
 * The LoRAs not looked up yet (decision 489): not one found on Civitai, nor one Civitai did not have – that one has its
 * own Look again. (One found before decision 483 has no page details yet – tags, description: it is looked up again.)
 */
const notLookedUp = () => (library || []).filter((x) => !x.why && !infoOf(x)?.notFound && (!infoOf(x)?.civitai || !Array.isArray(infoOf(x).civitai.tags)));
/** The Look up button says how many are new; nothing to do, it says so and does nothing. */
function lookUpButton() {
  const b = $('#od-lora-civ-all');
  if (!b) return;
  const n = notLookedUp().length;
  b.textContent = n ? `🔎 Look up ${n} new on Civitai` : '✓ All looked up on Civitai';
  b.disabled = looking || !n;
}
async function lookUpAll() {
  if (looking) return;
  const todo = notLookedUp();
  const status = $('#od-lora-status');
  if (!todo.length) return (status.textContent = (library || []).length ? 'Every LoRA here is looked up already.' : 'No LoRAs on this phone yet.');
  looking = true;
  $('#od-lora-civ-all').disabled = true;
  let found = 0;
  let missing = 0;
  const failed = [];
  try {
    for (let i = 0; i < todo.length; i++) {
      const x = todo[i];
      const say = (what) => (status.textContent = `${i + 1} of ${todo.length}, ${loraLabel(x.file)}: ${what}`);
      try {
        (await lookUp(x, say)) === 'found' ? found++ : missing++;
      } catch (e) {
        failed.push(`${loraLabel(x.file)} (${e?.message || e})`);
      }
      await attachCivitai();
      renderLibrary();
    }
    status.textContent = [`Found ${found} on Civitai`, missing && `${missing} not there (made elsewhere, or taken down)`, failed.length && `could not look up ${failed.join('; ')}`].filter(Boolean).join(' · ') + '.';
  } finally {
    looking = false;
    lookUpButton();
  }
}
/** The words Civitai lists go with the file's entry, where loraWords and the chat model's list read them. */
async function attachCivitai() {
  library = (library || []).map((x) => {
    const civ = infoOf(x)?.civitai;
    const { civWords, brief, ...rest } = x;
    const b = loraBrief(civ, loraLabel(x.file)); // decision 483: what it is, for a chat model's make_image
    return { ...rest, ...(civ?.words?.length ? { civWords: civ.words } : {}), ...(b ? { brief: b } : {}) };
  });
}
const openPage = (url) => import('./extras.js').then((m) => m.openExternal(url)).catch(() => window.open(url, '_blank'));

/** A file's Civitai part in the library: its example picture, name, base model, words, and its page; or a way to look it up. */
function civBox(x) {
  const box = el('div', 'od-lora-civ');
  const info = infoOf(x);
  const civ = info?.civitai;
  const ask = (label) => {
    const b = el('button', 'ghost-btn small od-lora-civ-ask', label);
    b.type = 'button';
    b.onclick = async () => {
      if (looking) return;
      looking = true;
      b.disabled = true;
      try {
        const r = await lookUp(x, (w) => (b.textContent = w));
        await attachCivitai();
        toast(r === 'found' ? `${loraLabel(x.file)} found on Civitai` : `${loraLabel(x.file)} is not on Civitai`);
      } catch (e) {
        toast(`Could not look it up: ${e?.message || e}`, 5000);
      } finally {
        looking = false;
        renderLibrary();
        showLoras();
      }
    };
    return b;
  };
  if (!civ) {
    if (x.why) return box;
    if (info?.notFound) box.append(el('span', 'dim od-lora-civ-none', `Not on Civitai (looked ${new Date(info.notFound).toLocaleDateString()})`), ask('Look again'));
    else box.append(ask('🔎 Look up on Civitai'));
    return box;
  }
  const shown = civ.images || [];
  let at = 0;
  const later = []; // decision 543: the example goes first in the opened card, as the mockup has it
  if (shown.length) {
    const fig = el('figure', 'od-lora-civ-pic');
    const img = el('img');
    img.alt = `An example made with ${civ.model}`;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    const cap = el('figcaption', 'dim');
    const use = el('button', 'ghost-btn small od-lora-civ-prompt', 'Use its prompt');
    use.type = 'button';
    const draw = () => {
      const im = shown[at];
      img.src = civitaiThumb(im.url);
      fig.classList.toggle('blur', blurred(im));
      cap.textContent = [shown.length > 1 ? `${at + 1}/${shown.length}` : '', exampleLine(im)].filter(Boolean).join(' · ');
      use.hidden = !im.prompt;
    };
    // tapped: a blurred one is shown; then the next example
    img.onclick = () => {
      if (fig.classList.contains('blur')) {
        revealed.add(shown[at].url);
        return draw();
      }
      at = (at + 1) % shown.length;
      draw();
    };
    use.onclick = () => {
      const im = shown[at];
      const box2 = $('#od-prompt');
      if (!box2 || !im.prompt) return;
      box2.value = im.prompt;
      box2.dispatchEvent(new Event('input', { bubbles: true }));
      const neg = $('#od-negative');
      if (neg && im.negative) {
        neg.value = im.negative;
        neg.dispatchEvent(new Event('input', { bubbles: true }));
      }
      toast(`The example’s prompt is in the Studio${exampleLine(im) ? ` – it was made with ${exampleLine(im)}` : ''}`, 5000);
    };
    fig.append(img, cap);
    later.push(fig, use);
    draw();
  }
  const head = el('div', 'od-lora-civ-head');
  head.append(el('b', null, [civ.model, civ.version].filter(Boolean).join(' · ')));
  const page = el('button', 'ghost-btn small od-lora-civ-page', '↗ Civitai');
  page.type = 'button';
  page.onclick = () => openPage(civ.url);
  const again = ask('↻');
  again.setAttribute('aria-label', 'Look it up on Civitai again');
  head.append(el('span', 'row gap-sm'));
  head.lastChild.append(again, page);
  box.append(head);
  const note = baseModelNote(civ.baseModel);
  box.append(el('span', note ? 'od-lora-civ-base warn' : 'dim od-lora-civ-base', note || `Base model: ${civ.baseModel || 'not said'}`));
  // decision 483: what its page says it is – tags, the strength suggested, the description (tap for all of it)
  const facts = [civ.tags?.length && civ.tags.join(', '), civ.weight && `strength ${civ.weight} suggested`].filter(Boolean).join(' · ');
  if (facts) box.append(el('span', 'dim od-lora-civ-facts', facts));
  if (civ.about) {
    const about = el('p', 'dim od-lora-civ-about', civ.about);
    about.title = 'Tap for all of it';
    about.onclick = () => about.classList.toggle('open');
    box.append(about);
  }
  if (civ.words?.length) {
    const chips = el('div', 'od-lora-chips');
    chips.append(el('span', 'dim od-lora-wlabel', 'Civitai trigger words:'));
    for (const w of civ.words) chips.append(wordChip(w, 'trig'));
    box.append(chips);
  } else box.append(el('span', 'dim', 'Its page lists no trigger words.'));
  box.prepend(...later);
  return box;
}

// decision 540: mature examples blurred until tapped – a switch on the sheet (on, as before), and a picture once shown
// stays shown while the app runs (the list is drawn again after every change, which blurred it again)
const revealed = new Set();
const blurOn = () => state.settings.prefs?.loraBlur !== false;
const blurred = (im) => blurOn() && im.nsfw >= BLUR_FROM && !revealed.has(im.url);
$('#od-lora-blur')?.addEventListener('change', (e) => {
  state.settings.prefs = { ...(state.settings.prefs || {}), loraBlur: e.target.checked };
  saveSettings(state.settings);
  renderLibrary();
  if (found.length) renderFound();
});

/** A word chip: tapped, the word goes at the end of the prompt. */
function wordChip(w, cls) {
  const b = el('button', `od-lora-word ${cls}`);
  b.type = 'button';
  b.textContent = w;
  b.title = 'Add to the prompt';
  b.onclick = () => {
    const box = $('#od-prompt');
    const next = promptWithWord(box.value, w);
    if (next === box.value) return toast(`“${w}” is in the prompt already`);
    box.value = next;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    toast(`Added “${w}” to the prompt`);
  };
  return b;
}

/** The words of a LoRA in use: its trigger words, the tags it was trained with (folded), and a way to type them. */
function wordsBox(file) {
  const box = el('div', 'od-lora-words');
  const { triggers, tags, typed } = loraWords(entryOf(file), typedWords(file));
  const trig = el('div', 'od-lora-chips');
  if (triggers.length) {
    trig.append(el('span', 'dim od-lora-wlabel', typed ? 'Your words:' : loraWords(entryOf(file), typedWords(file)).civitai ? 'Civitai trigger words:' : 'Trigger words:'));
    for (const w of triggers) trig.append(wordChip(w, 'trig'));
  } else trig.append(el('span', 'dim od-lora-wlabel', library ? 'Its file names no trigger words.' : ''));
  const edit = el('button', 'ghost-btn small od-lora-edit', typed ? '✎' : triggers.length ? '✎' : '✎ Type them');
  edit.type = 'button';
  edit.setAttribute('aria-label', `Trigger words of ${loraLabel(file)}`);
  edit.onclick = async () => {
    const v = await askText(`Trigger words of ${loraLabel(file)}`, (typedWords(file) || triggers).join(', '), { hint: 'Separated by commas, as the page you got it from lists them. Empty: the file’s own.', placeholder: 'word, another word', max: 1000 });
    if (v == null) return;
    setTypedWords(file, cleanLoraWords(v));
    showLoras();
  };
  trig.append(edit);
  box.append(trig);
  if (tags.length) {
    const d = el('details', 'od-lora-tags');
    d.append(el('summary', 'dim', `Trained with (${tags.length} most used tags)`));
    const chips = el('div', 'od-lora-chips');
    for (const w of tags) chips.append(wordChip(w, 'tag'));
    d.append(chips);
    box.append(d);
  }
  return box;
}

/** The LoRA files on this phone as last read (decision 412: listed for a chat model's make_image). */
export const loraLibrary = () => library || [];
/** Read again from the phone. → [{ file, … }] */
export const refreshLoraLibrary = () => loadLibrary();

async function loadLibrary() {
  if (!Dream?.listLoras) return [];
  const r = await Dream.listLoras().catch(() => null);
  library = Array.isArray(r?.loras) ? r.loras : [];
  await attachCivitai();
  return library;
}

/** The Studio's LoRA section for the model and size picked now. */
export function showLoras() {
  const sec = $('#od-lora-sec');
  if (!sec) return;
  const m = hooks.model();
  sec.hidden = m?.family !== 'animaturbo' || !Dream?.listLoras;
  if (sec.hidden) return;
  const why = loraWhyNot(m, hooks.dims());
  const picks = lorasPicked();
  const list = $('#od-lora-list');
  list.innerHTML = '';
  for (const p of picks) {
    const have = !library || library.some((x) => x.file === p.file);
    const row = el('div', 'od-lora');
    row.innerHTML = `<div class="od-lora-top"><span class="od-lora-name"></span><button type="button" class="icon-btn small od-lora-off" aria-label="Take this LoRA off">✕</button></div><label class="sampler-f od-lora-f">Strength <b class="od-lora-val"></b><input type="range" min="${LORA_STRENGTH.min}" max="${LORA_STRENGTH.max}" step="${LORA_STRENGTH.step}" /></label>`;
    row.querySelector('.od-lora-name').textContent = loraLabel(p.file) + (have ? '' : ' (not on this phone)');
    if (!have) row.classList.add('missing');
    const range = row.querySelector('input');
    const val = row.querySelector('.od-lora-val');
    range.value = String(p.strength);
    val.textContent = String(p.strength);
    range.setAttribute('aria-label', `Strength of ${loraLabel(p.file)}`);
    range.oninput = () => (val.textContent = String(clampLoraStrength(range.value)));
    range.onchange = () => setPicked(lorasPicked().map((x) => (x.file === p.file ? { ...x, strength: clampLoraStrength(range.value) } : x)));
    row.querySelector('.od-lora-off').onclick = () => setPicked(lorasPicked().filter((x) => x.file !== p.file));
    if (have) row.append(wordsBox(p.file));
    list.append(row);
  }
  const noSlots = !!why && !(m.loraSizes || []).length;
  $('#od-lora-add').hidden = noSlots || picks.length >= MAX_LORAS;
  const note = $('#od-lora-note');
  note.textContent = noSlots
    ? `${why}. A build with LoRA slots (scripts/novaanime/build_lora_slots.sh) takes them.`
    : why
      ? `${why}: pick that size, or take the LoRAs off.`
      : picks.length
        ? 'Used for every picture until taken off. 0 leaves one out; below 0 pushes away from it.'
        : 'Add a LoRA file (.safetensors) made for Anima: kohya’s or diffusion-pipe’s.';
  note.classList.toggle('warn', !!why && picks.length > 0);
  // the library is read once the section is first shown: a pick whose file was deleted then says so
  if (!library) loadLibrary().then(() => library && showLoras());
}

// decision 543: the library as cards, like the cast's – a picture, the name and what it is, then Use, delete and ⌄ for
// the rest (its Civitai page: the examples, words, description; the words you typed; the file). Opened cards stay open
// while the app runs (the list is drawn again after every change).
const opened = new Set();
/** The card's picture: its first Civitai example (blurred as the examples are), else a plain mark. */
function cardThumb(x, open) {
  const civ = infoOf(x)?.civitai;
  const im = civ?.images?.[0];
  const t = el('button', 'od-lora-thumb');
  t.type = 'button';
  if (!im) {
    t.classList.add('none');
    t.textContent = '🧩';
    t.setAttribute('aria-label', `Show more about ${loraLabel(x.file)}`);
    t.onclick = open;
    return t;
  }
  const img = el('img');
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = civitaiThumb(im.url);
  t.append(img);
  const blur = blurred(im);
  t.classList.toggle('blur', blur);
  t.setAttribute('aria-label', blur ? 'Show the blurred picture' : `Show more about ${loraLabel(x.file)}`);
  // tapped: a blurred one is shown; else the card opens
  t.onclick = () => {
    if (t.classList.contains('blur')) {
      revealed.add(im.url);
      return renderLibrary();
    }
    open();
  };
  return t;
}
/** The words you typed for a file (they come before its own), and a way to type them. */
function yourWords(x) {
  const row = el('div', 'od-lora-chips od-lora-yours');
  const typed = typedWords(x.file);
  row.append(el('span', 'dim od-lora-wlabel', 'Your words:'));
  for (const w of typed || []) row.append(wordChip(w, 'trig'));
  const edit = el('button', 'ghost-btn small od-lora-edit', typed?.length ? '✎' : '✎ Type them');
  edit.type = 'button';
  edit.setAttribute('aria-label', `Trigger words of ${loraLabel(x.file)}`);
  edit.onclick = async () => {
    const v = await askText(`Trigger words of ${loraLabel(x.file)}`, (typed || loraWords(x, null).triggers).join(', '), { hint: 'Separated by commas, as the page you got it from lists them. Empty: the file’s own.', placeholder: 'word, another word', max: 1000 });
    if (v == null) return;
    setTypedWords(x.file, cleanLoraWords(v));
    renderLibrary();
    showLoras();
  };
  row.append(edit);
  return row;
}

function renderLibrary() {
  const box = $('#od-lora-lib');
  box.innerHTML = '';
  lookUpButton();
  const picked = lorasPicked();
  $('#od-lora-empty').hidden = !!library?.length;
  // decision 555: the search above the list (shown once there are a few)
  const search = $('#od-lora-search');
  if (search) search.hidden = (library?.length || 0) < 2 && !search.value;
  const q = search && !search.hidden ? search.value : '';
  const shown = (library || []).filter((x) => loraMatches(x, infoOf(x)?.civitai, typedWords(x.file), q));
  if (q.trim() && !shown.length) box.append(el('p', 'hint od-lora-nomatch', `No LoRA here matches “${q.trim()}”.`));
  for (const x of shown) {
    const row = el('div', 'od-lora-item');
    const isOpen = opened.has(x.file);
    row.classList.toggle('open', isOpen);
    const toggle = () => {
      if (opened.has(x.file)) opened.delete(x.file);
      else opened.add(x.file);
      renderLibrary();
    };
    const head = el('div', 'od-lora-card-head');
    const info = el('div', 'od-lora-info');
    info.append(el('b', 'od-lora-name', loraLabel(x.file)));
    info.append(el('span', 'dim od-lora-meta', x.why ? `${fmtBytes(x.bytes)} · cannot be used: ${x.why}` : `${fmtBytes(x.bytes)} · rank ${x.rank} · ${x.layers} layers · ${x.format}${x.blocks === 40 ? ' · for Anima 2.9B (40 blocks)' : ''}`));
    const trig = loraWords(x, typedWords(x.file)).triggers;
    if (trig.length && !x.why) info.append(el('span', 'od-lora-trig', `Triggers: ${trig.join(', ')}`));
    head.append(cardThumb(x, toggle), info);
    const acts = el('div', 'od-lora-acts');
    const pick = picked.find((p) => p.file === x.file);
    const use = el('button', `ghost-btn small od-lora-use${pick ? ' on' : ''}`, pick ? `✓ In use · ${pick.strength}` : '＋ Use');
    use.type = 'button';
    use.disabled = !!pick || !!x.why || picked.length >= MAX_LORAS;
    use.onclick = () => {
      setPicked([...lorasPicked(), { file: x.file, strength: 1 }]);
      renderLibrary();
      toast(`${loraLabel(x.file)} is used for the next pictures`);
    };
    const del = el('button', 'icon-btn small od-lora-del', '🗑');
    del.type = 'button';
    del.setAttribute('aria-label', 'Delete this LoRA');
    del.onclick = async () => {
      if (!(await confirmSheet(`Delete ${loraLabel(x.file)} from this phone?`, 'Pictures made with it stay.'))) return;
      await Dream.deleteLora({ file: x.file }).catch((e) => toast(e?.message || String(e)));
      await forgetLora(x.file);
      renderLibrary();
    };
    const more = el('button', 'icon-btn small od-lora-more', isOpen ? '⌃' : '⌄');
    more.type = 'button';
    more.setAttribute('aria-expanded', String(isOpen));
    more.setAttribute('aria-label', isOpen ? `Less about ${loraLabel(x.file)}` : `More about ${loraLabel(x.file)}`);
    more.onclick = toggle;
    acts.append(use, del, el('span', 'od-lora-gap'), more);
    const details = el('div', 'od-lora-details');
    details.hidden = !isOpen;
    if (isOpen) {
      const civ = civBox(x);
      if (civ.childNodes.length) details.append(civ);
      if (!x.why) details.append(yourWords(x));
      details.append(el('span', 'dim od-lora-file', x.file));
    }
    row.append(head, acts, details);
    box.append(row);
  }
}

async function openLibrary() {
  $('#od-lora-status').textContent = '';
  if ($('#od-lora-blur')) $('#od-lora-blur').checked = blurOn();
  openSheet('#od-lora-sheet', true);
  await loadLibrary();
  renderLibrary();
}

async function importOne() {
  if (importing) return;
  importing = true;
  const status = $('#od-lora-status');
  const btn = $('#od-lora-import');
  btn.disabled = true;
  $('#od-lora-cancel').hidden = false;
  const sub = await Dream.addListener?.('importProgress', (e) => e.folder === 'anima-loras' && e.done && (status.textContent = `Copying… ${fmtBytes(e.done)}${e.total > 0 ? ` of ${fmtBytes(e.total)}` : ''}`));
  try {
    status.textContent = 'Pick a .safetensors LoRA made for Anima.';
    const r = await Dream.importLora();
    if (!r?.file) {
      status.textContent = 'Nothing picked.';
      return;
    }
    const trig = loraWords(r).triggers;
    status.textContent = `${loraLabel(r.file)} added: rank ${r.rank}, ${r.layers} layers.${trig.length ? ` Trigger words: ${trig.join(', ')}.` : ' Its file names no trigger words: type them under it in the Studio.'}`;
    await loadLibrary();
    if (lorasPicked().length < MAX_LORAS && !lorasPicked().some((p) => p.file === r.file)) setPicked([...lorasPicked(), { file: r.file, strength: 1 }]);
    renderLibrary();
    // decision 489: looked up on Civitai at once (unless turned off) – not left for you to find in the list
    const x = (library || []).find((e) => e.file === r.file);
    if (autoLookUp() && x && !x.why && !looking) {
      const added = status.textContent;
      looking = true;
      lookUpButton();
      try {
        const got = await lookUp(x, (w) => (status.textContent = `${added} Civitai: ${w}`));
        await attachCivitai();
        const civ = infoOf(x)?.civitai;
        status.textContent = `${added} ${got === 'found' ? `On Civitai: ${civ?.model || ''}${civ?.version ? ` · ${civ.version}` : ''}.` : 'Not on Civitai.'}`;
      } catch (e) {
        status.textContent = `${added} Could not look it up on Civitai: ${e?.message || e}`;
      } finally {
        looking = false;
        renderLibrary();
        showLoras();
      }
    }
  } catch (e) {
    status.textContent = /cancelled/.test(e?.message || '') ? 'Stopped.' : e?.message || String(e);
  } finally {
    sub?.remove?.();
    importing = false;
    btn.disabled = false;
    $('#od-lora-cancel').hidden = true;
  }
}

/** A LoRA added is looked up on Civitai at once (decision 489) – on unless turned off under Look up. */
const autoLookUp = () => od().loraAutoLookUp !== false;

// ---------- decision 485: finding Anima LoRAs on Civitai, and downloading them here ----------
let found = []; // the result cards' models, as parseCivitaiModelItem makes them
let nextPage = '';
const civKey = () => String(state.settings.civitaiKey || '').trim();
const civJson = async (url) => {
  const r = await civGet(url);
  if (r.status === 404) throw new Error('Civitai has no such model');
  if (r.status === 429) throw new Error('Civitai is busy – try again in a minute');
  if (r.status < 200 || r.status >= 300) throw new Error(`Civitai answered ${r.status}`);
  try {
    return JSON.parse(r.body);
  } catch {
    throw new Error('Civitai answered something that is not its usual reply');
  }
};
/** On this phone already: a file whose fingerprint is that file's. */
const haveSha = (sha) => Object.values(infoAll()).some((i) => i?.sha256 === sha);

async function findOnCivitai(more = false) {
  const status = $('#od-civ-status');
  const q = $('#od-civ-q').value.trim();
  $('#od-civ-go').disabled = true;
  try {
    if (!more) {
      found = [];
      nextPage = '';
    }
    const ref = more ? null : parseCivitaiRef(q);
    if (ref) {
      // a link: that model (a download link names a version only: its model is asked for first)
      status.textContent = 'Asking Civitai for that model…';
      const modelId = ref.modelId || (await civJson(`${CIVITAI}/api/v1/model-versions/${ref.versionId}`)).modelId;
      const item = parseCivitaiModelItem(await civJson(`${CIVITAI}/api/v1/models/${modelId}`));
      if (!item) throw new Error('That model has no .safetensors file to download');
      if (ref.versionId) item.versions.sort((a, b) => (b.versionId === ref.versionId) - (a.versionId === ref.versionId));
      found = [item];
    } else {
      status.textContent = more ? 'Asking Civitai for more…' : q ? `Looking for “${q}” among Anima LoRAs…` : 'Asking Civitai for the most downloaded Anima LoRAs…';
      const r = parseCivitaiSearch(await civJson(more ? nextPage : civitaiSearchUrl(q)));
      found = [...found, ...r.items];
      nextPage = r.next;
    }
    status.textContent = found.length ? '' : 'Nothing found.';
  } catch (e) {
    status.textContent = `Could not ask Civitai: ${e?.message || e}`;
  } finally {
    $('#od-civ-go').disabled = false;
    $('#od-civ-more').hidden = !nextPage;
    renderFound();
  }
}

const coming = new Map(); // download id → the file name it will have
const downloading = new Map(); // versionId → what it says while it downloads
function renderFound() {
  const box = $('#od-civ-results');
  box.innerHTML = '';
  for (const item of found) {
    const card = el('div', 'od-lora-item od-civ-item');
    let v = item.versions[0];
    const info = el('div', 'od-lora-info');
    info.append(el('b', 'od-lora-name', item.name), el('span', 'dim od-lora-meta', [item.creator && `by ${item.creator}`, `${item.downloads.toLocaleString()} downloads`].filter(Boolean).join(' · ')));
    card.append(info);
    const body = el('div', 'od-lora-civ');
    const draw = () => {
      body.innerHTML = '';
      if (item.versions.length > 1) {
        const sel = el('select', 'field small od-civ-ver');
        sel.setAttribute('aria-label', `Version of ${item.name}`);
        for (const x of item.versions) sel.append(new Option(`${x.name || x.versionId}${x.baseModel ? ` · ${x.baseModel}` : ''}`, String(x.versionId)));
        sel.value = String(v.versionId);
        sel.onchange = () => {
          v = item.versions.find((x) => String(x.versionId) === sel.value) || v;
          draw();
        };
        body.append(sel);
      }
      const im = v.info?.images?.[0];
      if (im) {
        const fig = el('figure', 'od-lora-civ-pic');
        const img = el('img');
        img.alt = `An example made with ${item.name}`;
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.src = civitaiThumb(im.url);
        if (blurred(im)) fig.classList.add('blur');
        img.onclick = () => (revealed.add(im.url), fig.classList.remove('blur'));
        fig.append(img);
        body.append(fig);
      }
      const note = baseModelNote(v.baseModel);
      body.append(el('span', note ? 'od-lora-civ-base warn' : 'dim od-lora-civ-base', [note || `Base model: ${v.baseModel || 'not said'}`, fmtBytes(v.file.bytes)].join(' · ')));
      if (v.info?.words?.length) body.append(el('span', 'dim od-civ-words', `Trigger words: ${v.info.words.join(', ')}`));
      const row = el('div', 'row gap-sm');
      const have = haveSha(v.file.sha256);
      const busy = downloading.get(v.versionId);
      const get = el('button', 'ghost-btn small od-civ-get', have ? '✓ On this phone' : busy ? 'Stop' : '⬇ Download');
      get.type = 'button';
      get.disabled = have;
      get.onclick = () => (busy ? Store?.cancel?.({ id: `civ-${v.versionId}` }) : download(item, v));
      const page = el('button', 'ghost-btn small', '↗ Civitai');
      page.type = 'button';
      page.onclick = () => openPage(`${CIVITAI}/models/${item.modelId}?modelVersionId=${v.versionId}`);
      row.append(get, page);
      body.append(row);
      if (busy) body.append(el('span', 'dim od-civ-progress', busy));
    };
    draw();
    card.append(body);
    box.append(card);
  }
}

async function download(item, v) {
  if (!Store?.download) return toast('Downloading runs in the Android app');
  if (!civKey()) {
    $('#od-civ-key').focus();
    return toast('Civitai asks for an API key to download: paste yours under the search (civitai.com › Account settings › API keys)', 7000);
  }
  const after = await hooks.roomLeft({ id: `civ-${v.versionId}` }, v.file.bytes);
  if (downloading.has(v.versionId) || (after && !confirm(`${item.name}: ${fmtBytes(v.file.bytes)} to download. ${after}\n\nDownload it anyway?`))) return;
  if (!library) await loadLibrary();
  const id = `civ-${v.versionId}`;
  // decision 565: not the name of one still coming in either (two versions often share theirs)
  const name = loraFileName(v.file.name, [...(library || []).map((x) => x.file), ...coming.values()]);
  coming.set(id, name);
  downloading.set(v.versionId, 'starting…');
  renderFound();
  const subs = [];
  const done = new Promise((resolve) => {
    subs.push(Store.addListener('progress', (e) => e.id === id && (downloading.set(v.versionId, `${fmtBytes(e.done)}${e.total > 0 ? ` of ${fmtBytes(e.total)}` : ''}`), renderFound())));
    subs.push(Store.addListener('waiting', (e) => e.id === id && e.for && (downloading.set(v.versionId, e.for === 'network' ? 'waiting for the network' : 'waiting for Wi-Fi'), renderFound())));
    subs.push(Store.addListener('finished', (e) => e.id === id && resolve(e)));
  });
  try {
    await Store.download({ id, url: withCivitaiKey(v.file.url, civKey()), name, folder: 'anima-loras', size: v.file.exact ? v.file.bytes : 0, sha256: v.file.sha256 });
    const end = await done;
    if (!end.ok) {
      const err = String(end.error || 'it did not finish');
      throw new Error(/HTTP 40[13]/.test(err) ? 'Civitai did not take the API key (check it, or that the model may be downloaded)' : /sha|checksum|size/i.test(err) ? 'what came was not the file Civitai lists – nothing was kept' : err);
    }
    // the file: what Civitai says of it is kept with it, as a lookup would (its fingerprint is Civitai's own)
    await loadLibrary();
    const x = (library || []).find((e) => e.file === name);
    setInfo(name, { sha256: v.file.sha256, bytes: x?.bytes ?? v.file.bytes, mtime: x?.mtime, civitai: v.info || undefined, notFound: undefined });
    await attachCivitai();
    renderLibrary();
    toast(x?.why ? `${item.name} is on this phone, but Anima Turbo cannot use it: ${x.why}` : `${item.name} is on this phone – ＋ Use it in the list`, 5000);
  } catch (e) {
    toast(`Could not download ${item.name}: ${e?.message || e}`, 7000);
  } finally {
    downloading.delete(v.versionId);
    coming.delete(id);
    for (const s2 of subs) (await s2)?.remove?.();
    renderFound();
  }
}

export function wireLoras() {
  if (!$('#od-lora-sec')) return;
  $('#od-lora-add').onclick = () => openLibrary();
  $('#od-lora-import').onclick = () => importOne();
  $('#od-lora-cancel').onclick = () => Dream?.cancelImport?.({ folder: 'anima-loras' });
  $('#od-lora-civ-all').onclick = () => lookUpAll();
  $('#od-lora-search')?.addEventListener('input', () => renderLibrary());
  const auto = $('#od-lora-civ-auto');
  auto.checked = autoLookUp();
  auto.onchange = () => {
    od().loraAutoLookUp = auto.checked;
    saveSettings(state.settings);
  };
  $('#od-civ-go').onclick = () => findOnCivitai();
  $('#od-civ-more').onclick = () => findOnCivitai(true);
  $('#od-civ-q').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), findOnCivitai())); // a listener: a property returning false ate every other key (340)
  // opened the first time: the most downloaded ones, to look through
  $('#od-civ-find').addEventListener('toggle', () => $('#od-civ-find').open && !found.length && findOnCivitai());
  const key = $('#od-civ-key');
  key.value = civKey();
  key.onchange = () => {
    state.settings.civitaiKey = key.value.trim();
    saveSettings(state.settings);
    toast(key.value.trim() ? 'Civitai key kept on this phone' : 'Civitai key removed');
  };
}
