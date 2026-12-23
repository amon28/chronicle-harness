import { describe, expect, it } from 'vitest';
import { RP_SAMPLER_KEYS, rpSamplersFor, rpSamplersFromSt } from '../../src/rpsamplers.js';
import { localSamplers, localSamplerHints } from '../../src/localllm.js';
import { GGUF_MODELS, setModelSettings, tuned, TEXT_MODELS, modelIdOf } from '../../src/ondevice.js';
import { importPreset, planPresetChange } from '../../src/rppresets.js';
import { SAMPLER_KEYS } from '../../src/api.js';

const gguf = GGUF_MODELS[0];
const lm = TEXT_MODELS[0];

describe('DRY, XTC and Adaptive-P (decision 612)', () => {
  it('off until set, and off outside roleplays', () => {
    expect(rpSamplersFor(undefined, undefined, true)).toEqual({});
    expect(rpSamplersFor({ dry_multiplier: 0.8, xtc_probability: 0.5, adaptive_target: 0.5 }, { dryMultiplier: 1 }, false)).toEqual({});
    expect(rpSamplersFor({ dry_multiplier: 0.8 }, {}, true)).toEqual({ dryMultiplier: 0.8, dryBase: 1.75, dryAllowed: 2 });
    expect(rpSamplersFor({ dry_multiplier: 0 }, { dryMultiplier: 1 }, true)).toEqual({}); // the chat's 0 beats the model's own
    expect(rpSamplersFor({}, { xtcChance: 0.5, xtcThreshold: 0.05 }, true)).toEqual({ xtcChance: 0.5, xtcThreshold: 0.05 });
    expect(rpSamplersFor({ dry_multiplier: 99, dry_allowed_length: 2.6, adaptive_target: 0 }, {}, true)).toEqual({ dryMultiplier: 5, dryBase: 1.75, dryAllowed: 3, adaptiveTarget: 0, adaptiveDecay: 0.9 });
  });
  it("a GGUF's reply gets them, another engine's does not; Adaptive-P gets room", () => {
    const m = tuned(gguf);
    expect(localSamplers(m, undefined, { dry_multiplier: 0.8 })).not.toHaveProperty('dryMultiplier');
    expect(localSamplers(m, undefined, { dry_multiplier: 0.8 }, true)).toMatchObject({ dryMultiplier: 0.8, temperature: 0.8, topK: 40 });
    expect(localSamplers(m, undefined, { adaptive_target: 0.5 }, true)).toMatchObject({ adaptiveTarget: 0.5, temperature: 1, topK: 0, topP: 1, minP: 0.05 });
    expect(localSamplers(m, 0.7, { adaptive_target: 0.5, top_k: 60 }, true)).toMatchObject({ temperature: 0.7, topK: 60 });
    expect(localSamplers(tuned(lm), undefined, { dry_multiplier: 0.8 }, true)).not.toHaveProperty('dryMultiplier');
  });
  it("a model's own ⚙ values are checked, and shown greyed in a roleplay's box", () => {
    setModelSettings({ [gguf.id]: { dryMultiplier: 0.6, xtcThreshold: 7 } });
    expect(tuned(gguf).samplers).toMatchObject({ dryMultiplier: 0.6, xtcThreshold: 0.5 });
    expect(localSamplerHints(modelIdOf(gguf), true)).toMatchObject({ dry_multiplier: 0.6, dry_base: 1.75 });
    expect(localSamplerHints(modelIdOf(gguf))).not.toHaveProperty('dry_multiplier');
    setModelSettings({});
  });
  it('a SillyTavern preset: taken when on, left out when off', () => {
    const off = { dry_multiplier: 0, dry_base: 1.75, dry_allowed_length: 2, xtc_probability: 0, xtc_threshold: 0.1, adaptive_target: -0.01, adaptive_decay: 0.9 };
    expect(rpSamplersFromSt(off)).toEqual({});
    expect(rpSamplersFromSt({ ...off, dry_multiplier: 0.8 })).toEqual({ dry_multiplier: 0.8, dry_base: 1.75, dry_allowed_length: 2 });
    const p = importPreset(JSON.stringify({ temp: 1, ...off, xtc_probability: 0.5, adaptive_target: 0.55, adaptive_decay: 5 }), 'Lively');
    expect(p.samplers).toEqual({ temperature: 1, xtc_probability: 0.5, xtc_threshold: 0.1, adaptive_target: 0.55, adaptive_decay: 0.99 });
  });
  it('the assistant can set them in a preset; a server is never sent them', () => {
    const r = planPresetChange({}, 'create', { name: 'Dry', set: { samplers: { dry_multiplier: 0.8, dry_allowed_length: 3 } } });
    expect(r.list[0].samplers).toMatchObject({ dry_multiplier: 0.8, dry_allowed_length: 3 });
    expect(() => planPresetChange({}, 'create', { name: 'x', set: { samplers: { xtc_threshold: 0.9 } } })).toThrow(/xtc_threshold/);
    for (const k of RP_SAMPLER_KEYS) expect(SAMPLER_KEYS).not.toContain(k);
  });
});
