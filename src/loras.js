// LoRAs for Anima Turbo (decision 369): files kept on the phone (anima-loras in the models folder), picked per picture
// with a strength, and run through the size's slot graph – a build made with scripts/novaanime/build_lora_slots.sh.
// The pure parts: what a pick list may hold, whether a model and size take LoRAs, and the line said under a picture.

export const MAX_LORAS = 4;
export const LORA_STRENGTH = { min: -1, max: 2, step: 0.05 };
const FILE = /^[A-Za-z0-9._-]{1,100}\.safetensors$/;

export const loraFileOk = (f) => typeof f === 'string' && FILE.test(f) && !f.startsWith('.');
/** A strength as the slider and the engine take it: −1 to 2, two decimals; anything not a number 1. */
export function clampLoraStrength(v) {
  const n = typeof v === 'string' && !v.trim() ? NaN : Number(v);
  if (v == null || !Number.isFinite(n)) return 1;
  return Math.round(Math.max(LORA_STRENGTH.min, Math.min(LORA_STRENGTH.max, n)) * 100) / 100;
}
/** The LoRAs a picture uses: [{ file, strength }], files checked, each once, at most MAX_LORAS. */
export function cleanLoraPicks(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const p of list) {
    if (!p || !loraFileOk(p.file) || out.some((x) => x.file === p.file)) continue;
    out.push({ file: p.file, strength: clampLoraStrength(p.strength) });
    if (out.length >= MAX_LORAS) break;
  }
  return out;
}
/** The LoRAs actually sent: those not at 0. */
export const lorasInUse = (picks) => cleanLoraPicks(picks).filter((p) => p.strength !== 0);

/** A LoRA's name as shown: its file without .safetensors. */
export const loraLabel = (file) => String(file || '').replace(/\.safetensors$/, '');

/** "768 × 768" from "768x768". */
const sizeText = (s) => s.replace('x', ' × ');

/**
 * Why a model and size cannot take LoRAs ('' when they can): an Anima Turbo build with slot graphs (loraSizes, read
 * at import), at one of those sizes.
 */
export function loraWhyNot(m, dims) {
  if (m?.family !== 'animaturbo') return 'LoRAs are for Anima Turbo builds made with LoRA slots';
  const ls = Array.isArray(m.loraSizes) ? m.loraSizes : [];
  if (!ls.length) return `${m.name} was built without LoRA slots`;
  if (dims && !ls.includes(`${dims.width}x${dims.height}`)) return `${m.name} takes LoRAs at ${ls.map(sizeText).join(', ')} only`;
  return '';
}

/** "Wuklamat 0.8 · Style 1" for the picture's details. */
export const loraLine = (picks) =>
  lorasInUse(picks)
    .map((p) => `${loraLabel(p.file)} ${p.strength}`)
    .join(' · ');

// ---------- decision 370: trigger words ----------

export const MAX_LORA_WORDS = 16;
/** Words as kept and shown: from a comma list (or a list), one line each, no control characters, ≤ 60 characters, each once. */
export function cleanLoraWords(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out = [];
  for (const w of list) {
    if (typeof w !== 'string') continue;
    const t = w.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 60 || out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    out.push(t);
    if (out.length >= MAX_LORA_WORDS) break;
  }
  return out;
}
/**
 * A LoRA's words: its trigger words (the ones typed for it on this phone, else what its file says) and the tags it was
 * trained with most (from the file).
 */
export function loraWords(entry, own) {
  const typed = cleanLoraWords(own);
  // decision 482: the words its Civitai page lists come before what the file says (its author's own list)
  const civ = cleanLoraWords(entry?.civWords);
  const triggers = typed.length ? typed : civ.length ? civ : cleanLoraWords(entry?.triggers);
  const tags = cleanLoraWords(entry?.tags).filter((t) => !triggers.some((x) => x.toLowerCase() === t.toLowerCase()));
  return { triggers, tags, typed: typed.length > 0, civitai: !typed.length && civ.length > 0 };
}
/**
 * Decision 555: whether a LoRA in the list is one the search names: every word of the search is somewhere in its name,
 * file name, trigger words or tags (the file's, Civitai's or typed), or its Civitai model, version and base model –
 * case aside. An empty search names them all.
 */
export function loraMatches(entry, civ, typed, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const w = loraWords(entry, typed);
  const text = [loraLabel(entry?.file || ''), entry?.file, ...w.triggers, ...w.tags, ...cleanLoraWords(entry?.triggers), civ?.model, civ?.version, civ?.baseModel, ...(Array.isArray(civ?.words) ? civ.words : []), ...(Array.isArray(civ?.tags) ? civ.tags : [])]
    .filter((x) => typeof x === 'string')
    .join('\n')
    .toLowerCase();
  return words.every((x) => text.includes(x));
}
/** The prompt with a word added at its end (", " between); the same prompt when the word is in it already as a tag. */
export function promptWithWord(prompt, word) {
  const p = String(prompt || '');
  const w = String(word || '').trim();
  if (!w) return p;
  if (p.split(',').some((x) => x.trim().toLowerCase() === w.toLowerCase())) return p;
  const head = p.replace(/[\s,]+$/, '');
  return head ? `${head}, ${w}` : w;
}
