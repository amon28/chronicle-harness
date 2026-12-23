// On-device models' upkeep (decision 321, image phase E2): where downloads come from (Hugging Face or its mirror), a
// cleaner for temporary files, the image engine's caches per model, and the logs – all in the Models sheet's
// "Downloads and upkeep".
import { Capacitor, registerPlugin } from '@capacitor/core';
import { $, el, state, toast } from './core.js';
import { saveSettings } from '../store.js';
import { fmtBytes, SOURCES, tempLines } from '../ondevice.js';
import { openTextViewer } from './extras.js';

const od = () => (state.settings.ondevice ||= { installed: {} });
let ctx = { Store: null, Dream: null, busy: () => '', nameOf: (f) => f, refresh: () => {} };

async function cleanTemp() {
  const why = ctx.busy();
  if (why) return toast(why);
  const b = $('#od-clean-temp');
  b.disabled = true;
  try {
    const r = await ctx.Store.temp({});
    if (!r?.items?.length || !r.bytes) return toast('No temporary files to clean');
    if (!confirm(`Free ${fmtBytes(r.bytes)}?\n\n• ${tempLines(r.items).join('\n• ')}\n\nModels, upscalers and your pictures are not touched.`)) return;
    // checked again: something may have started meanwhile
    const why2 = ctx.busy();
    if (why2) return toast(why2);
    const done = await ctx.Store.temp({ clean: true });
    toast(`Freed ${fmtBytes(done?.freed || 0)}`);
    ctx.refresh();
  } catch (e) {
    toast(`Could not clean: ${e?.message || e}`);
  } finally {
    b.disabled = false;
  }
}

async function paintCaches() {
  const list = $('#od-cache-list');
  if (!ctx.Dream?.caches) return;
  list.replaceChildren(el('p', 'hint', 'Measuring…'));
  $('#od-cache-all').hidden = true;
  let caches = [];
  try {
    caches = (await ctx.Dream.caches())?.caches || [];
  } catch (e) {
    list.replaceChildren(el('p', 'hint', `Could not read them: ${e?.message || e}`));
    return;
  }
  list.replaceChildren();
  if (!caches.length) list.append(el('p', 'hint', 'No model has a cache now.'));
  for (const c of caches) {
    const row = el('div', 'od-emb-row row gap-sm');
    const b = el('button', 'ghost-btn small', 'Clear');
    b.onclick = () => clearCache(c.name, ctx.nameOf(c.name), b);
    row.append(el('b', null, ctx.nameOf(c.name)), el('span', 'dim', fmtBytes(c.bytes)), b);
    list.append(row);
  }
  $('#od-cache-all').hidden = caches.length < 2;
}

let clearing = false;
async function clearCache(name, label, btn) {
  if (clearing) return;
  const why = ctx.busy();
  if (why) return toast(why);
  if (!confirm(name ? `Clear ${label}'s cache? Its next picture takes longer while the engine makes it again.` : "Clear every model's cache? The next picture with each takes longer.")) return;
  clearing = true;
  if (btn) btn.disabled = true;
  try {
    const r = await ctx.Dream.clearCache({ name });
    toast(`Cleared ${fmtBytes(r?.freed || 0)}`);
  } catch (e) {
    toast(`Could not clear it: ${e?.message || e}`);
  } finally {
    clearing = false;
    if (btn) btn.disabled = false;
  }
  paintCaches();
}

const Phone = globalThis.__ocmPhone || (Capacitor.isNativePlatform() ? registerPlugin('Phone') : null);
async function showLogs() {
  try {
    const r = await ctx.Dream.logs();
    // decision 562: Android's records of the last native crashes – this process's own lines begin after them
    const exits = await Phone?.lastExits?.().catch(() => null);
    const crashes = (exits?.exits || []).filter((e) => e.native).map((e) => `-- ${new Date(e.at).toLocaleString()}${e.process ? ` (${e.process})` : ''}\n${e.native}`);
    const text = `Chronicle – logs from ${new Date().toLocaleString()}\nThey stay on this phone unless you share them. Read them before you do: they may name models, files and errors, and the engine's lines may hold your prompts.\n\n== The image engine (since the app started) ==\n${(r?.engine || '').trim() || '(nothing yet – it has not run since the app started)'}\n\n== This app (Android's log, this app's lines only) ==\n${(r?.app || '').trim() || '(empty)'}\n\n== Native crashes Android recorded ==\n${crashes.join('\n\n') || '(none)'}\n`;
    openTextViewer(`chronicle-logs-${new Date().toISOString().slice(0, 10)}.txt`, text, '🧾 Logs');
  } catch (e) {
    toast(`Could not read the logs: ${e?.message || e}`);
  }
}

/** Wired once, with what the Models sheet knows: the plugins, what is busy, and a model's name for its folder. */
export function wireUpkeep(c) {
  ctx = { ...ctx, ...c };
  const box = $('#od-upkeep');
  if (!box) return;
  box.hidden = !ctx.Store;
  const src = $('#od-source');
  src.replaceChildren(...SOURCES.map(([v, label]) => new Option(label, v)));
  src.value = SOURCES.some(([v]) => v === od().source) ? od().source : 'hf';
  src.onchange = () => {
    od().source = src.value;
    saveSettings(state.settings);
    toast(src.value === 'hf' ? 'Downloads come from Hugging Face' : 'Downloads come from hf-mirror.com, checked against Hugging Face', 4000);
  };
  $('#od-clean-temp').onclick = cleanTemp;
  const engine = !!ctx.Dream?.caches;
  $('#od-cache-sec').hidden = !engine;
  $('#od-logs').hidden = !ctx.Dream?.logs;
  $('#od-logs').onclick = showLogs;
  $('#od-cache-all').onclick = (e) => clearCache('', '', e.currentTarget);
  box.addEventListener('toggle', () => box.open && engine && paintCaches());
}

/** The Models sheet was opened: sizes painted again when the section was left open. */
export function upkeepShown() {
  if ($('#od-upkeep')?.open && ctx.Dream?.caches) paintCaches();
}
