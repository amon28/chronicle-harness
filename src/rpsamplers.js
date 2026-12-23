// The roleplay samplers of llama.cpp (decision 612): DRY, XTC and Adaptive-P, for GGUF models on this phone. Off until
// set, and only in roleplays – code, tool calls and facts need exactly the likely and repeated words these push away.
// Pure: the sampler boxes, the presets, the import and the engine's call all read the one list here.

/** [key (SillyTavern's name), the name the phone's engine takes, label, min, max, step, what the engine uses when empty] */
export const RP_SAMPLERS = [
  ['dry_multiplier', 'dryMultiplier', 'DRY: strength', 0, 5, 0.1, 0],
  ['dry_base', 'dryBase', 'DRY: grows with length', 1, 4, 0.05, 1.75],
  ['dry_allowed_length', 'dryAllowed', 'DRY: free up to (tokens)', 0, 100, 1, 2],
  ['xtc_probability', 'xtcChance', 'XTC: chance', 0, 1, 0.05, 0],
  ['xtc_threshold', 'xtcThreshold', 'XTC: threshold', 0, 0.5, 0.01, 0.1],
  ['adaptive_target', 'adaptiveTarget', 'Adaptive-P: target', 0, 1, 0.05, -1],
  ['adaptive_decay', 'adaptiveDecay', 'Adaptive-P: memory', 0, 0.99, 0.01, 0.9],
];
export const RP_SAMPLER_KEYS = RP_SAMPLERS.map(([k]) => k);
export const RP_SAMPLER_HINT =
  'Only for GGUF models on this phone, and only in roleplays. Empty: off. DRY makes it less likely that a phrase from the chat is said again (0.8 is a good start). XTC sometimes skips the most expected words, against clichés (chance 0.5, threshold 0.1). Adaptive-P aims for words of a certain likelihood (0.5 is a good start, lower is wilder); Top-K, Top-P and the temperature then stay out of its way unless you set them.';

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const within = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/**
 * What the phone's engine is told, from the chat's samplers (its preset's and character's in them) over the model's own
 * (its ⚙, by the engine's names). Not a roleplay, or none set: {} – the engine's defaults, all three off.
 */
export function rpSamplersFor(samplers, model, roleplay) {
  if (!roleplay) return {};
  const v = {};
  for (const [k, name, , lo, hi, , def] of RP_SAMPLERS) {
    const x = finite(samplers?.[k]) ? samplers[k] : finite(model?.[name]) ? model[name] : def;
    v[name] = x === def ? def : within(x, lo, hi);
  }
  v.dryAllowed = Math.round(v.dryAllowed); // whole: Java's getInt takes 2.5 as missing (decision 476)
  const out = {};
  if (v.dryMultiplier > 0) Object.assign(out, { dryMultiplier: v.dryMultiplier, dryBase: v.dryBase, dryAllowed: v.dryAllowed });
  if (v.xtcChance > 0) Object.assign(out, { xtcChance: v.xtcChance, xtcThreshold: v.xtcThreshold });
  if (v.adaptiveTarget >= 0) Object.assign(out, { adaptiveTarget: v.adaptiveTarget, adaptiveDecay: v.adaptiveDecay });
  return out;
}

/**
 * From a SillyTavern preset. It writes all of these in every file, also the ones that are off (strength 0, chance 0,
 * a target below 0): those are left out, so an empty field stays an empty field.
 */
export function rpSamplersFromSt(j) {
  const out = {};
  const take = (...keys) => {
    for (const k of keys) {
      const [, , , lo, hi] = RP_SAMPLERS.find((f) => f[0] === k);
      if (finite(j?.[k])) out[k] = within(j[k], lo, hi);
    }
  };
  if (j?.dry_multiplier > 0) take('dry_multiplier', 'dry_base', 'dry_allowed_length');
  if (j?.xtc_probability > 0 && !(j.xtc_threshold > 0.5)) take('xtc_probability', 'xtc_threshold');
  if (finite(j?.adaptive_target) && j.adaptive_target >= 0) take('adaptive_target', 'adaptive_decay');
  if (out.dry_allowed_length != null) out.dry_allowed_length = Math.round(out.dry_allowed_length);
  return out;
}
