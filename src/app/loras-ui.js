// LoRAs in the Image Studio (decision 369): for an Anima Turbo build made with LoRA slots, up to four LoRA files kept
// on this phone, each at a strength, used for the pictures made until taken off. The files are added with the phone's
// file picker into the models folder (anima-loras); the engine reads them (lora.cpp) and fills the size's slot graph.
import { $, el, state, toast } from './core.js';
import { openSheet } from './chatlist.js';
import { saveSettings } from '../store.js';
import { askText, confirmSheet } from './choose.js';
import { fmtBytes } from '../ondevice.js';
import { cleanLoraPicks, cleanLoraWords, clampLoraStrength, loraLabel, loraWords, loraWhyNot, promptWithWord, LORA_STRENGTH, MAX_LORAS } from '../loras.js';

const od = () => (state.settings.ondevice ||= { installed: {} });
let Dream = null;
let hooks = { model: () => null, dims: () => null };
let library = null; // what listLoras said last: [{ file, bytes, layers, rank, format, why? }]
let importing = false;

/** models-ui hands in the engine plugin, the model picked and the size the Studio would make. */
export function initLoras(h) {
  Dream = h.Dream || null;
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
    trig.append(el('span', 'dim od-lora-wlabel', typed ? 'Your words:' : 'Trigger words:'));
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

function renderLibrary() {
  const box = $('#od-lora-lib');
  box.innerHTML = '';
  const picked = lorasPicked();
  $('#od-lora-empty').hidden = !!library?.length;
  for (const x of library || []) {
    const row = el('div', 'od-lora-item');
    row.innerHTML = `<div class="od-lora-info"><b class="od-lora-name"></b><span class="dim od-lora-meta"></span></div><div class="row gap-sm"><button type="button" class="ghost-btn small od-lora-use"></button><button type="button" class="icon-btn small od-lora-del" aria-label="Delete this LoRA">🗑</button></div>`;
    row.querySelector('.od-lora-name').textContent = loraLabel(x.file);
    const trig = loraWords(x, typedWords(x.file)).triggers;
    row.querySelector('.od-lora-meta').textContent = x.why ? `${fmtBytes(x.bytes)} · cannot be used: ${x.why}` : `${fmtBytes(x.bytes)} · rank ${x.rank} · ${x.layers} layers · ${x.format}${trig.length ? ` · triggers: ${trig.join(', ')}` : ''}`;
    const use = row.querySelector('.od-lora-use');
    const on = picked.some((p) => p.file === x.file);
    use.textContent = on ? '✓ In use' : '＋ Use';
    use.disabled = on || !!x.why || picked.length >= MAX_LORAS;
    use.onclick = () => {
      setPicked([...lorasPicked(), { file: x.file, strength: 1 }]);
      renderLibrary();
      toast(`${loraLabel(x.file)} is used for the next pictures`);
    };
    row.querySelector('.od-lora-del').onclick = async () => {
      if (!(await confirmSheet(`Delete ${loraLabel(x.file)} from this phone?`, 'Pictures made with it stay.'))) return;
      await Dream.deleteLora({ file: x.file }).catch((e) => toast(e?.message || String(e)));
      setTypedWords(x.file, []);
      setPicked(lorasPicked().filter((p) => p.file !== x.file));
      await loadLibrary();
      renderLibrary();
    };
    box.append(row);
  }
}

async function openLibrary() {
  $('#od-lora-status').textContent = '';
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
  } catch (e) {
    status.textContent = /cancelled/.test(e?.message || '') ? 'Stopped.' : e?.message || String(e);
  } finally {
    sub?.remove?.();
    importing = false;
    btn.disabled = false;
    $('#od-lora-cancel').hidden = true;
  }
}

export function wireLoras() {
  if (!$('#od-lora-sec')) return;
  $('#od-lora-add').onclick = () => openLibrary();
  $('#od-lora-import').onclick = () => importOne();
  $('#od-lora-cancel').onclick = () => Dream?.cancelImport?.({ folder: 'anima-loras' });
}
