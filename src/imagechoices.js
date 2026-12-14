// make_image's model and LoRAs (decision 412): a chat model picks the phone's image model and Anima Turbo LoRAs by name.
// Pure: the list the tool's description shows, and a name as the model writes it matched to a model or a LoRA file.
import { clampLoraStrength, loraLabel, loraWords, loraWhyNot, promptWithWord, MAX_LORAS } from './loras.js';

const MAX_MODELS_SHOWN = 20;
const MAX_LORAS_SHOWN = 30;
const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\.safetensors$/, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();
const quote = (s) => `"${String(s).replace(/"/g, "'")}"`;
const sizeText = (s) => String(s).replace('x', '×');

/** Whether a model takes LoRAs at some size: an Anima Turbo build with LoRA slots. */
export const takesLoras = (m) => !loraWhyNot(m);

/**
 * choices: { models: [{ id, name, style, family, loraSizes, picked, set }], loras: [{ file, triggers?, tags?, why? }],
 * words: { file: [typed trigger words] } } → the lines the tool's description ends with ('' with nothing to list).
 */
export function imageChoicesText(choices) {
  const models = Array.isArray(choices?.models) ? choices.models : [];
  if (!models.length) return '';
  const lines = [];
  const shown = models.slice(0, MAX_MODELS_SHOWN).map((m) => {
    // decision 435: what it is set to – what a picture gets for what you leave out – and what it takes
    const bits = [m.style, takesLoras(m) && `takes LoRAs at ${m.loraSizes.map(sizeText).join(', ')}`, m.picked && 'used when you leave model out', typeof m.set === 'string' && m.set && `set to ${m.set.slice(0, 200)}`].filter(Boolean);
    return `${quote(m.name)}${bits.length ? ` (${bits.join('; ')})` : ''}`;
  });
  lines.push(`Image models on this phone (model): ${shown.join(', ')}${models.length > MAX_MODELS_SHOWN ? `, and ${models.length - MAX_MODELS_SHOWN} more` : ''}.`);
  const loras = usableLoras(choices?.loras);
  if (loras.length && models.some(takesLoras)) {
    const ls = loras.slice(0, MAX_LORAS_SHOWN).map((x) => {
      const t = loraWords(x, choices?.words?.[x.file]).triggers;
      // decision 483: what it is, from its Civitai page when it was looked up
      const bits = [x.brief, t.length && `trigger words: ${t.join(', ')}`].filter(Boolean);
      return `${quote(loraLabel(x.file))}${bits.length ? ` (${bits.join('; ')})` : ''}`;
    });
    lines.push(`LoRAs on this phone (loras, for a model that takes them): ${ls.join(', ')}${loras.length > MAX_LORAS_SHOWN ? `, and ${loras.length - MAX_LORAS_SHOWN} more` : ''}.`);
  }
  return lines.join(' ');
}

const usableLoras = (lib) => (Array.isArray(lib) ? lib.filter((x) => x && typeof x.file === 'string' && !x.why) : []);

/** One of many by name: exact (id, name), then a unique part of a name. → the item, or throws with the names it could be. */
function byName(list, want, nameOf, idOf, what, all) {
  const w = norm(want);
  if (!w) return null;
  const exact = list.find((x) => norm(idOf(x)) === w || norm(nameOf(x)) === w);
  if (exact) return exact;
  const part = list.filter((x) => norm(nameOf(x)).includes(w) || norm(idOf(x)).includes(w));
  if (part.length === 1) return part[0];
  const names = (part.length ? part : list).map((x) => quote(nameOf(x))).join(', ');
  throw new Error(part.length ? `${what} ${quote(want)} could be ${names} – give the whole name` : `No ${what} ${quote(want)} on this phone. ${all}: ${names || 'none'}`);
}

/** The image model asked for (its name or id), among those on the phone. */
export function pickImageModel(models, want) {
  if (!Array.isArray(models) || !models.length) throw new Error('No image model is on this phone');
  return byName(models, want, (m) => m.name, (m) => m.id, 'image model', 'The ones on it');
}

/**
 * loras as a chat model gives them: [{ name, weight }], a name alone, one object, or the list as JSON text (Claude
 * Code's arguments are not coerced). → [{ name, weight? }]
 */
export function parseLoraArgs(v) {
  let x = v;
  if (typeof x === 'string') {
    const t = x.trim();
    if (!t) return [];
    if (/^[[{]/.test(t)) {
      try {
        x = JSON.parse(t);
      } catch {
        throw new Error('loras: a list of {"name": "…", "weight": 0.8}');
      }
    } else x = t.split(',').map((n) => ({ name: n.trim() }));
  }
  if (x && typeof x === 'object' && !Array.isArray(x)) x = [x];
  if (!Array.isArray(x)) return [];
  return x.map((e) => (typeof e === 'string' ? { name: e } : e && typeof e === 'object' ? { name: e.name ?? e.file ?? e.lora, weight: e.weight ?? e.strength } : null)).filter((e) => e && String(e.name ?? '').trim());
}

/**
 * The LoRAs asked for, matched to the files on the phone: { picks: [{ file, strength }], triggers: [words] } – the
 * trigger words of each (the typed ones on this phone, else the file's), for the prompt.
 */
export function pickLoras(library, asked, words = {}) {
  const lib = usableLoras(library);
  if (!asked.length) return { picks: [], triggers: [] };
  if (!lib.length) throw new Error('No LoRA is on this phone – the user adds them in the Image Studio (LoRAs › Add)');
  if (asked.length > MAX_LORAS) throw new Error(`At most ${MAX_LORAS} LoRAs at once`);
  const picks = [];
  const triggers = [];
  for (const a of asked) {
    const f = byName(lib, a.name, (x) => loraLabel(x.file), (x) => x.file, 'LoRA', 'The ones on it');
    if (picks.some((p) => p.file === f.file)) continue;
    const strength = clampLoraStrength(a.weight == null || a.weight === '' ? 1 : a.weight);
    picks.push({ file: f.file, strength });
    // decision 458: one at 0 is not used, so its trigger words are not added either
    if (strength === 0) continue;
    for (const t of loraWords(f, words?.[f.file]).triggers) if (!triggers.some((x) => x.toLowerCase() === t.toLowerCase())) triggers.push(t);
  }
  return { picks, triggers };
}

/** The prompt with the LoRAs' trigger words at its end, unless in it already. → { prompt, added } */
export function withTriggers(prompt, triggers) {
  let p = String(prompt || '');
  const added = [];
  for (const t of triggers || []) {
    const next = promptWithWord(p, t);
    if (next !== p) added.push(t);
    p = next;
  }
  return { prompt: p, added };
}
