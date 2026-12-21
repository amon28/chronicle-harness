// The Image tab's picture history, settings as text, and tag suggestions (decision 320, image phase E1).
//  - Every picture made on this phone (in the Image tab, or by a chat model) is kept with what it was made with: the
//    newest 200 by default (Keep: off, 50 … 5000). Kept in the app's own database, never sent anywhere. The history
//    can be searched, filtered by model, exported as a .zip (the PNGs carry their settings, as web UIs write them)
//    and imported back on another phone.
//  - Copy settings / Paste settings: the text web UIs use ("Steps: 20, Sampler: …"), both ways.
//  - Tag suggestions while typing a prompt, from a tag list you import (danbooru.csv); none is downloaded.
import { $, copyText, el, hooks, state, toast } from './core.js';
import { openSheet } from './chatlist.js';
import { pictures, saveSettings, tagList } from '../store.js';
import { fmtBytes } from '../files.js';
import { openZip } from '../zipread.js';
import { shareStream } from './extras.js';
import { cleanParams, insertTag, isJpeg, isPng, matchTags, MAX_TAG_FILE, paramsText, parseParams, parseTagList, pictureSize, pngText, pngWithText, wordAt } from '../imageparams.js';

export { cleanParams };
const od = () => (state.settings.ondevice ||= { installed: {} });
export const KEEP_CHOICES = [0, 50, 200, 500, 1000, 5000];
export const keepCount = () => {
  const k = od().history?.keep;
  return KEEP_CHOICES.includes(k) ? k : 200;
};
const MAX_PICTURE = 40 * 1024 * 1024;
/** The most pixels a picture from elsewhere may have to be shown (decoded it is 4 bytes a pixel). */
const MAX_PIXELS = 6400 * 6400;
/** An export bigger than this is refused: a zip without zip64 stops at 4 GB. */
const MAX_EXPORT = 3.5 * 1024 ** 3;

let hooksIn = { applyParams: () => '' };
/** models-ui hands in how settings are put into the Image tab (it owns the tab's choices). */
export function initImageHistory(h) {
  hooksIn = { ...hooksIn, ...h };
}

const b64ToBytes = (b64) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
let idSeq = 0;
/** Ids sort by time (the database lists them in order), then a counter and a little chance for two in one ms. */
const newId = (at = Date.now()) => `${Math.floor(at).toString(36).padStart(9, '0')}${(idSeq++ % 1296).toString(36).padStart(2, '0')}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
const ID_RX = /^[0-9a-z]{9,16}$/;

function thumbFrom(src, side = 192) {
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => {
      const k = Math.min(1, side / Math.max(i.naturalWidth, i.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(i.naturalWidth * k));
      c.height = Math.max(1, Math.round(i.naturalHeight * k));
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
      resolve({ thumb: c.toDataURL('image/jpeg', 0.75), w: i.naturalWidth, h: i.naturalHeight });
    };
    i.onerror = () => resolve(null);
    i.src = src;
  });
}

/**
 * The settings of a result from makeImage. A 4× or UltraFix copy keeps the size the picture was made at (a quarter of
 * its own): "Use these settings" makes the picture again, not a 4× one in one go.
 */
export const paramsOf = (r, { prompt = r.prompt, negative = r.negative } = {}) => {
  const k = r.upscaled ? 4 : 1;
  return cleanParams({ prompt, negative, steps: r.steps, sampler: r.sampler || '', cfg: r.sampler ? r.cfg : undefined, seed: r.seed, width: r.width && Math.round(r.width / k), height: r.height && Math.round(r.height / k), model: r.model, modelId: r.modelId, strength: r.change ?? undefined, loras: r.loras, cfgPart: r.cfgSteps ? r.cfgPart : undefined, schedule: r.schedule && !['simple', 'normal'].includes(r.schedule) && !/_karras$/.test(r.sampler || '') ? r.schedule : undefined });
};

// one trim after another, each with its own limit (a lowered Keep while one runs is not lost)
let trimming = Promise.resolve();
function trim(keep) {
  trimming = trimming.catch(() => {}).then(async () => {
    const ids = await pictures.ids();
    if (ids.length > keep) await pictures.remove(ids.slice(0, ids.length - keep));
  });
  return trimming;
}

/**
 * Keep a picture just made. r: makeImage's result (b64 or a data URL), kind: 'made' | '4x' | 'ultrafix'. Never throws:
 * a full phone must not lose the picture on screen.
 */
export async function remember(r, { kind = 'made', prompt, negative } = {}) {
  try {
    const keep = keepCount();
    if (!keep) return null;
    const b64 = r.b64 || String(r.url || '').split(',')[1];
    if (!b64) return null;
    const bytes = b64ToBytes(b64);
    const type = isPng(bytes) ? 'image/png' : isJpeg(bytes) ? 'image/jpeg' : '';
    if (!type || bytes.length > MAX_PICTURE) return null;
    const t = await thumbFrom(`data:${type};base64,${b64}`);
    const meta = { id: newId(), at: Date.now(), type, bytes: bytes.length, kind, w: t?.w, h: t?.h, params: paramsOf({ ...r, upscaled: kind !== 'made' }, { prompt: prompt ?? r.prompt, negative: negative ?? r.negative }), seconds: typeof r.seconds === 'number' ? r.seconds : undefined, where: typeof r.where === 'string' ? r.where.slice(0, 40) : undefined };
    await pictures.put(meta, new Blob([bytes], { type }), t?.thumb || '');
    await trim(keep);
    if ($('#od-history-sheet')?.classList.contains('open')) await renderHistory();
    paintCount();
    return meta.id;
  } catch (e) {
    console.warn('The picture was not kept in the history:', e?.message || e);
    return null;
  }
}

// ---- settings as text ----

export function copySettings(params) {
  return copyText(paramsText(params));
}

/**
 * Paste settings: a sheet with the text (from the clipboard when the phone lets the app read it, else pasted into
 * the box), what it will set, and a button to put them in – nothing in the Image tab changes before that.
 */
export async function pasteSettings() {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    /* Android may not let a page read the clipboard: it is pasted into the box instead */
  }
  $('#odp-text').value = parseParams(text) ? text.slice(0, 20000) : '';
  previewPaste();
  openSheet('#od-paste-sheet', true);
  if (!$('#odp-text').value) $('#odp-text').focus();
}
function previewPaste() {
  const p = parseParams($('#odp-text').value);
  const out = $('#odp-preview');
  $('#odp-use').disabled = !p;
  if (!$('#odp-text').value.trim()) return (out.textContent = 'Paste a picture\'s settings: a prompt, then "Negative prompt: …" and "Steps: 20, Sampler: …, Seed: …" lines.');
  if (!p) return (out.textContent = 'That is not a picture\'s settings: it needs a "Steps: …" line (or a "Negative prompt:" line).');
  const bits = [p.steps && `${p.steps} steps`, p.sampler && `sampler ${p.sampler.replace('_', ' ')}`, p.cfg != null && `CFG ${p.cfg}`, p.seed != null && `seed ${p.seed}`, p.width && `${p.width} × ${p.height}`, p.model && `model ${p.model}`].filter(Boolean);
  out.textContent = `Replaces the prompt${p.negative ? ', what to leave out' : ''}${bits.length ? ` and sets ${bits.join(', ')}` : ''}.`;
}

// ---- the history sheet ----

let all = []; // records, newest first
let shown = 60;
let open = null; // the record whose picture is shown
let openUrl = '';

const filtered = () => {
  const q = $('#odh-q').value.trim().toLowerCase();
  const model = $('#odh-model').value;
  return all.filter((r) => (!model || r.params.model === model) && (!q || `${r.params.prompt}\n${r.params.negative || ''}`.toLowerCase().includes(q)));
};

async function paintCount() {
  const b = $('#od-hist-open');
  if (!b) return;
  const n = (await pictures.ids().catch(() => [])).length;
  b.textContent = n ? `🕘 History (${n})` : '🕘 History';
}

export async function openHistory() {
  shown = 60;
  closeDetail();
  $('#odh-q').value = ''; // all of it again: a search left from last time would hide the new picture
  $('#odh-model').value = '';
  $('#odh-keep').value = String(keepCount());
  openSheet('#od-history-sheet', true);
  await renderHistory();
}

async function renderHistory() {
  all = (await pictures.list().catch(() => [])).reverse();
  const sel = $('#odh-model');
  const was = sel.value;
  const models = [...new Set(all.map((r) => r.params.model).filter(Boolean))].sort();
  sel.replaceChildren(new Option('All models', ''), ...models.map((m) => new Option(m, m)));
  sel.value = models.includes(was) ? was : '';
  paintGrid();
}

function paintGrid() {
  const list = filtered();
  const grid = $('#odh-grid');
  grid.replaceChildren();
  for (const r of list.slice(0, shown)) {
    const b = el('button', 'odh-cell');
    b.type = 'button';
    const img = el('img');
    img.alt = r.params.prompt.slice(0, 120) || 'Picture';
    img.hidden = true; // until its small copy is read: no broken picture meanwhile
    pictures.thumb(r.id).then((t) => {
      if (t) {
        img.src = t;
        img.hidden = false;
      } else b.prepend(el('span', 'odh-none', '🖼'));
    });
    b.append(img);
    if (r.kind !== 'made') b.append(el('span', 'odh-tag', r.kind === '4x' ? '4×' : 'Fix'));
    b.title = r.params.prompt.slice(0, 200);
    b.onclick = () => showDetail(r);
    grid.append(b);
  }
  const bytes = all.reduce((n, r) => n + (r.bytes || 0), 0);
  $('#odh-count').textContent = all.length ? `${list.length === all.length ? '' : `${list.length} of `}${all.length} picture${all.length === 1 ? '' : 's'} · ${fmtBytes(bytes)} on this phone` : keepCount() ? 'No pictures yet – the ones you make are kept here.' : 'The history is off (Keep, below).';
  $('#odh-more').hidden = list.length <= shown;
  $('#odh-export').textContent = list.length && list.length < all.length ? `⬇ Export these ${list.length}` : '⬇ Export (.zip)';
  $('#odh-export').disabled = !list.length;
  $('#odh-clear').textContent = list.length && list.length < all.length ? `🗑 Delete these ${list.length}` : '🗑 Delete all';
  $('#odh-clear').disabled = !list.length;
}

/** The sheet closed: the records and the big picture go from memory. */
function closedSheet() {
  closeDetail();
  all = [];
  $('#odh-grid').replaceChildren();
}
function closeDetail() {
  if (openUrl) URL.revokeObjectURL(openUrl);
  openUrl = '';
  open = null;
  $('#odh-detail').hidden = true;
  $('#odh-list-view').hidden = false;
}

async function showDetail(r) {
  const blob = await pictures.file(r.id).catch(() => null);
  if (!blob) return toast('The picture is gone');
  closeDetail();
  open = r;
  openUrl = URL.createObjectURL(blob);
  $('#odh-img').src = openUrl;
  $('#odh-img').alt = r.params.prompt.slice(0, 200) || 'Picture';
  const p = r.params;
  $('#odh-when').textContent = `${new Date(r.at).toLocaleString()}${r.kind === '4x' ? ` · made 4× sharper${r.w ? ` (${r.w} × ${r.h})` : ''}` : r.kind === 'ultrafix' ? ` · UltraFixed${r.w ? ` (${r.w} × ${r.h})` : ''}` : ''}${r.seconds != null ? ` · ${r.seconds} s` : ''}${r.where ? ` ${r.where}` : ''} · ${fmtBytes(r.bytes || blob.size)}`;
  $('#odh-params').textContent = paramsText(p);
  $('#odh-list-view').hidden = true;
  $('#odh-detail').hidden = false;
  $('#odh-detail').scrollIntoView({ block: 'start' });
}

const fileNameOf = (r) => `${r.id}-${r.params.seed ?? 'x'}${r.type === 'image/jpeg' ? '.jpg' : '.png'}`;
/** A picture's file as it leaves the app: a PNG carries its settings ("parameters"), as web UIs write them. */
async function fileBytes(r) {
  const blob = await pictures.file(r.id);
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return r.type === 'image/png' ? pngWithText(bytes, 'parameters', paramsText(r.params)) : bytes;
}

async function exportZip(list) {
  if (!list.length) return;
  const size = list.reduce((n, r) => n + (r.bytes || 0), 0);
  if (size > MAX_EXPORT) return toast(`That is ${fmtBytes(size)} – too much for one .zip (up to ${fmtBytes(MAX_EXPORT)}). Export fewer: search, or pick a model.`, 6000);
  const { Zip, ZipPassThrough, strToU8 } = await import('fflate');
  const name = `chronicle-pictures-${new Date().toISOString().slice(0, 10)}.zip`;
  const status = $('#odh-count');
  try {
    await shareStream(name, async (write) => {
      let pending = Promise.resolve();
      let failed = null;
      const zip = new Zip((err, chunk) => {
        if (err) failed = err;
        else pending = pending.then(() => write(chunk));
      });
      const records = [];
      let n = 0;
      for (const r of list) {
        const bytes = await fileBytes(r).catch(() => null);
        if (!bytes) continue;
        const path = `pictures/${fileNameOf(r)}`;
        const f = new ZipPassThrough(path); // PNG and JPEG are compressed already
        zip.add(f);
        f.push(bytes, true);
        const { thumb: _t, ...rest } = r;
        records.push({ ...rest, file: path });
        await pending;
        if (failed) throw failed;
        status.textContent = `Exporting… ${++n} of ${list.length}`;
      }
      const j = new ZipPassThrough('history.json');
      zip.add(j);
      j.push(strToU8(JSON.stringify({ app: 'chronicle', kind: 'picture-history', version: 1, pictures: records }, null, 1)), true);
      zip.end();
      await pending;
      if (failed) throw failed;
    });
  } catch (e) {
    if (!/cancel/i.test(e?.message || '')) toast(`Could not export: ${e?.message || e}`, 5000);
  } finally {
    paintGrid();
  }
}

/**
 * Pictures from an exported history (.zip), a zip of PNGs, or PNG/JPEG files → the history. → how many came in
 * Each gets a new id from its (checked) time: an id from the file is only used to skip a picture already here, so a
 * zip cannot put pictures "after" every one made from now on (they would outlive them when Keep is full).
 */
async function importFiles(files) {
  const items = []; // { get, rec? }
  for (const file of files) {
    // by what the file is, not its name (a file shared from another app may have none)
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) {
      const z = await openZip(file);
      let recs = [];
      if (z.has('history.json') && z.size('history.json') < 64 * 1024 * 1024) {
        try {
          const j = JSON.parse(new TextDecoder().decode(await z.get('history.json')));
          recs = Array.isArray(j?.pictures) ? j.pictures.slice(0, 20000) : [];
        } catch {
          recs = [];
        }
      }
      const byFile = new Map(recs.filter((r) => r && typeof r.file === 'string').map((r) => [r.file, r]));
      for (const name of z.names) {
        if (!/\.(png|jpe?g)$/i.test(name) || z.size(name) > MAX_PICTURE) continue;
        items.push({ get: () => z.get(name), rec: byFile.get(name) });
      }
    } else if ((head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) || isJpeg(head)) {
      if (file.size <= MAX_PICTURE) items.push({ get: async () => new Uint8Array(await file.arrayBuffer()) });
    }
  }
  if (!items.length) {
    toast('No pictures in it (PNG or JPEG files, or a history .zip)');
    return 0;
  }
  const have = await pictures.list();
  const known = new Set(have.flatMap((r) => [r.id, r.from].filter(Boolean)));
  const fresh = items.filter((it) => !(typeof it.rec?.id === 'string' && known.has(it.rec.id)));
  if (!fresh.length) {
    toast('These pictures are in the history already');
    return 0;
  }
  // more than Keep holds: raise it, or say how many of the oldest would go – nothing is deleted without asking
  const keep = keepCount();
  const total = have.length + fresh.length;
  if (keep && total > keep) {
    const up = KEEP_CHOICES.find((k) => k >= total);
    if (up && confirm(`The history keeps the newest ${keep} pictures; with these it would have ${total}. Keep the newest ${up} instead?`)) {
      od().history = { ...(od().history || {}), keep: up };
      saveSettings(state.settings);
      $('#odh-keep').value = String(up);
    } else if (!confirm(`Then the ${total - keep} oldest pictures will be deleted (yours or these, by when they were made). Import anyway?`)) return 0;
  }
  let n = 0;
  const status = $('#odh-count');
  for (const it of fresh) {
    const bytes = await it.get().catch(() => null);
    if (!bytes) continue;
    const type = isPng(bytes) ? 'image/png' : isJpeg(bytes) ? 'image/jpeg' : '';
    const dims = type && pictureSize(bytes);
    if (!dims || !dims.width || !dims.height || dims.width * dims.height > MAX_PIXELS) continue; // too big to show
    const rec = it.rec || {};
    const fromPng = type === 'image/png' ? parseParams(pngText(bytes).parameters) : null;
    const at = typeof rec.at === 'number' && rec.at > 0 && rec.at <= Date.now() ? rec.at : Date.now();
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const t = await thumbFrom(url);
    URL.revokeObjectURL(url);
    if (!t) continue; // not a picture the phone can show
    const params = cleanParams(rec.params && typeof rec.params === 'object' ? rec.params : fromPng || {});
    params.width ??= t.w;
    params.height ??= t.h;
    const kind = ['made', '4x', 'ultrafix'].includes(rec.kind) ? rec.kind : 'made';
    const from = typeof rec.id === 'string' && ID_RX.test(rec.id) ? rec.id : undefined;
    await pictures.put({ id: newId(at), from, at, type, bytes: bytes.length, kind, w: t.w, h: t.h, params, seconds: typeof rec.seconds === 'number' ? rec.seconds : undefined, where: typeof rec.where === 'string' ? rec.where.slice(0, 40) : undefined }, new Blob([bytes], { type }), t.thumb);
    if (from) known.add(from);
    n++;
    status.textContent = `Importing… ${n} of ${fresh.length}`;
  }
  if (keepCount()) await trim(keepCount());
  return n;
}

// ---- tag suggestions ----

let tags = null; // [{ tag, cat, count, aliases }] most used first, once loaded
let tagsLoading = null;
const tagInfo = () => od().tags || null; // { name, count, at }

function loadTags() {
  if (tags || !tagInfo()) return Promise.resolve(tags);
  tagsLoading ||= tagList
    .get()
    .then((v) => {
      tags = Array.isArray(v?.rows) ? v.rows.map(([tag, cat, count, al]) => ({ tag: String(tag), cat: Number(cat) || 0, count: Number(count) || 0, aliases: al ? String(al).split(',') : [] })) : null;
      // the settings say there is a list but it is not here (restored from a backup of another phone): it is off
      if (!tags) {
        delete od().tags;
        saveSettings(state.settings);
        paintTagInfo();
      }
      return tags;
    })
    .finally(() => (tagsLoading = null));
  return tagsLoading;
}

function paintTagInfo() {
  const i = tagInfo();
  $('#od-tags-info').textContent = i ? `${i.count.toLocaleString()} tags from ${i.name}` : 'off – import a tag list to have tags suggested while you type';
  $('#od-tags-remove').hidden = !i;
  $('#od-tags-import').textContent = i ? 'Replace the list' : 'Import a tag list (.csv)';
}

async function importTags(file) {
  if (file.size > MAX_TAG_FILE) return toast(`That file is too big for a tag list (${fmtBytes(file.size)}; up to ${fmtBytes(MAX_TAG_FILE)})`);
  const list = parseTagList(await file.text());
  if (list.length < 10) return toast('No tag list in that file (a CSV with a tag on each line: tag,category,count,"aliases")');
  await tagList.put({ rows: list.map((t) => [t.tag, t.cat, t.count, t.aliases.join(',')]) });
  tags = list;
  od().tags = { name: file.name.slice(0, 80), count: list.length, at: Date.now() };
  saveSettings(state.settings);
  paintTagInfo();
  toast(`${list.length.toLocaleString()} tags – they are suggested as you type a prompt`);
}

/** Suggestions under a prompt box while a word is typed; a tap puts the tag in. */
function suggestFor(box) {
  const bar = el('div', 'od-tag-bar');
  bar.hidden = true;
  bar.id = `${box.id}-tags`;
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Tag suggestions');
  bar.setAttribute('aria-live', 'polite');
  box.setAttribute('aria-controls', bar.id);
  box.after(bar);
  let hideTimer = 0;
  let paintTimer = 0;
  // a big list is searched once typing pauses for a moment, not on every key
  const soon = () => {
    clearTimeout(paintTimer);
    paintTimer = setTimeout(paint, tags && tags.length > 20000 ? 90 : 0);
  };
  const paint = async () => {
    if (!tagInfo()) return (bar.hidden = true);
    await loadTags();
    const at = wordAt(box.value, box.selectionStart);
    const hits = tags ? matchTags(tags, at.word) : [];
    if (!hits.length || document.activeElement !== box) return (bar.hidden = true);
    bar.replaceChildren();
    for (const t of hits) {
      const b = el('button', `od-tag od-tag-c${t.cat}`);
      b.type = 'button';
      b.append(el('span', null, t.alias ? `${t.alias.replace(/_/g, ' ')} → ${t.tag.replace(/_/g, ' ')}` : t.tag.replace(/_/g, ' ')));
      if (t.count) b.append(el('small', null, t.count >= 1e6 ? `${Math.round(t.count / 1e5) / 10}M` : t.count >= 1000 ? `${Math.round(t.count / 100) / 10}k` : String(t.count)));
      // keep the keyboard up: the box does not lose focus to the tap
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      b.onclick = () => {
        const now = wordAt(box.value, box.selectionStart);
        const r = insertTag(box.value, now, t.tag);
        box.value = r.text;
        box.setSelectionRange(r.caret, r.caret);
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.focus();
      };
      bar.append(b);
    }
    bar.hidden = false;
  };
  box.addEventListener('input', soon);
  box.addEventListener('click', soon);
  box.addEventListener('keyup', (e) => /^Arrow|Home|End/.test(e.key) && soon());
  box.addEventListener('focus', () => {
    clearTimeout(hideTimer);
    paint();
  });
  box.addEventListener('blur', () => (hideTimer = setTimeout(() => (bar.hidden = true), 150)));
}

// ---- wiring ----

export function wireImageHistory() {
  hooks.openPictureHistory = openHistory; // from the Storage view
  hooks.paintPictureCount = paintCount;
  $('#od-hist-open').onclick = () => openHistory();
  $('#od-paste-settings').onclick = () => pasteSettings();
  $('#odp-text').addEventListener('input', previewPaste);
  $('#odp-use').onclick = () => {
    const p = parseParams($('#odp-text').value);
    if (!p) return;
    const note = hooksIn.applyParams(p);
    openSheet('#od-paste-sheet', false);
    toast(note || 'Settings put in – Generate to make it', 6000);
  };
  $('#odh-q').addEventListener('input', () => {
    shown = 60;
    paintGrid();
  });
  $('#odh-model').onchange = () => {
    shown = 60;
    paintGrid();
  };
  $('#odh-more').onclick = () => {
    shown += 60;
    paintGrid();
  };
  $('#odh-keep').replaceChildren(...KEEP_CHOICES.map((k) => new Option(k ? `the newest ${k.toLocaleString()}` : 'none (off)', String(k))));
  $('#odh-keep').value = String(keepCount());
  $('#odh-keep').onchange = async (e) => {
    const k = Number(e.target.value);
    const n = (await pictures.ids()).length;
    if (k && n > k && !confirm(`Delete the oldest ${n - k} picture${n - k === 1 ? '' : 's'} now, to keep the newest ${k}?`)) {
      e.target.value = String(keepCount());
      return;
    }
    od().history = { ...(od().history || {}), keep: k };
    saveSettings(state.settings);
    if (k) await trim(k);
    await renderHistory();
    paintCount();
  };
  $('#odh-export').onclick = () => exportZip(filtered());
  $('#odh-import').onclick = () => $('#odh-file').click();
  $('#odh-file').onchange = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    try {
      const n = await importFiles(files);
      if (n) toast(`${n} picture${n === 1 ? '' : 's'} added to the history`);
    } catch (err) {
      toast(`Could not import: ${err?.message || err}`, 5000);
    }
    await renderHistory();
    paintCount();
  };
  $('#odh-clear').onclick = async () => {
    const list = filtered();
    if (!list.length) return;
    const every = list.length === all.length;
    if (!confirm(every ? `Delete all ${all.length} pictures in the history? This cannot be undone.` : `Delete these ${list.length} pictures from the history? This cannot be undone.`)) return;
    await pictures.remove(list.map((r) => r.id));
    await renderHistory();
    paintCount();
  };
  $('#odh-back').onclick = () => closeDetail();
  $('#odh-use').onclick = () => {
    if (!open) return;
    const note = hooksIn.applyParams(open.params);
    openSheet('#od-history-sheet', false);
    toast(note || 'Settings put in – Generate to make it again', 5000);
  };
  $('#odh-copy').onclick = () => open && copySettings(open.params);
  $('#odh-share').onclick = async () => {
    if (!open) return;
    const r = open;
    try {
      const bytes = await fileBytes(r);
      if (!bytes) return toast('The picture is gone');
      await shareStream(fileNameOf(r), async (write) => write(bytes));
    } catch (e) {
      if (!/cancel/i.test(e?.message || '')) toast(`Could not share it: ${e?.message || e}`);
    }
  };
  $('#odh-del').onclick = async () => {
    if (!open || !confirm('Delete this picture from the history?')) return;
    await pictures.remove(open.id);
    closeDetail();
    await renderHistory();
    paintCount();
  };
  // closing the sheet lets the big picture go
  new MutationObserver(() => !$('#od-history-sheet').classList.contains('open') && closedSheet()).observe($('#od-history-sheet'), { attributes: true, attributeFilter: ['class'] });

  $('#od-tags-import').onclick = () => $('#od-tags-file').click();
  $('#od-tags-file').onchange = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) await importTags(f).catch((err) => toast(`Could not read the tag list: ${err?.message || err}`));
  };
  $('#od-tags-remove').onclick = async () => {
    if (!confirm('Remove the tag list? Tags are no longer suggested.')) return;
    await tagList.remove().catch(() => {});
    tags = null;
    delete od().tags;
    saveSettings(state.settings);
    paintTagInfo();
  };
  paintTagInfo();
  suggestFor($('#od-prompt'));
  suggestFor($('#od-negative'));
  paintCount();
}
