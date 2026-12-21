import { describe, expect, it } from 'vitest';
import { clampLoraStrength, cleanLoraPicks, cleanLoraWords, loraFileOk, loraLabel, loraLine, loraMatches, lorasInUse, loraWhyNot, loraWords, MAX_LORA_WORDS, MAX_LORAS, promptWithWord } from '../../src/loras.js';
import { ownKind, ownModel } from '../../src/ondevice.js';
import { cleanParams } from '../../src/imageparams.js';

// decision 369: LoRAs for Anima Turbo builds with slot graphs
describe('LoRA picks', () => {
  it('takes plain .safetensors names only', () => {
    expect(loraFileOk('wuklamat.safetensors')).toBe(true);
    for (const bad of ['../x.safetensors', 'a/b.safetensors', '.x.safetensors', 'x.bin', '', null, 3]) expect(loraFileOk(bad)).toBe(false);
  });
  it('keeps strengths from −1 to 2, two decimals; not a number is 1', () => {
    expect(clampLoraStrength(0.8)).toBe(0.8);
    expect(clampLoraStrength('0.75')).toBe(0.75);
    expect(clampLoraStrength(5)).toBe(2);
    expect(clampLoraStrength(-3)).toBe(-1);
    expect(clampLoraStrength(0.333333)).toBe(0.33);
    expect(clampLoraStrength('')).toBe(1);
    expect(clampLoraStrength(undefined)).toBe(1);
    expect(clampLoraStrength('x')).toBe(1);
    expect(clampLoraStrength(0)).toBe(0);
  });
  it('checks a pick list: each file once, at most four', () => {
    const list = [{ file: 'a.safetensors', strength: 0.5 }, { file: 'a.safetensors', strength: 1 }, { file: '../b.safetensors' }, null, { file: 'b.safetensors' }, { file: 'c.safetensors', strength: 0 }, { file: 'd.safetensors' }, { file: 'e.safetensors' }];
    const c = cleanLoraPicks(list);
    expect(c).toEqual([{ file: 'a.safetensors', strength: 0.5 }, { file: 'b.safetensors', strength: 1 }, { file: 'c.safetensors', strength: 0 }, { file: 'd.safetensors', strength: 1 }]);
    expect(c.length).toBe(MAX_LORAS);
    expect(lorasInUse(list).map((p) => p.file)).toEqual(['a.safetensors', 'b.safetensors', 'd.safetensors']);
    expect(cleanLoraPicks('nope')).toEqual([]);
  });
  it('names them for the picture details', () => {
    expect(loraLabel('Wuklamat_v2.safetensors')).toBe('Wuklamat_v2');
    expect(loraLine([{ file: 'a.safetensors', strength: 0.8 }, { file: 'b.safetensors', strength: 0 }, { file: 'c.safetensors', strength: -0.5 }])).toBe('a 0.8 · c -0.5');
  });
});

describe('which models and sizes take LoRAs', () => {
  const files = ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'];
  it('an imported build keeps the sizes with slot graphs (only among its sizes)', () => {
    const k = ownKind(files, ['512x512', '768x768'], ['768x768', '1024x1024', 'junk']);
    expect(k.loraSizes).toEqual(['768x768']);
    expect(ownKind(files, ['512x512', '768x768']).loraSizes).toBeUndefined();
    const m = ownModel({ id: 'own-x', name: 'Nova', ...k });
    expect(m.loraSizes).toEqual(['768x768']);
    expect(ownModel({ id: 'own-y', name: 'Old', ...ownKind(files, ['768x768']) }).loraSizes).toBeUndefined();
  });
  it('says why not', () => {
    const turbo = { family: 'animaturbo', name: 'Nova', loraSizes: ['768x768'] };
    expect(loraWhyNot(turbo, { width: 768, height: 768 })).toBe('');
    expect(loraWhyNot(turbo, { width: 512, height: 512 })).toBe('Nova takes LoRAs at 768 × 768 only');
    expect(loraWhyNot({ family: 'animaturbo', name: 'Plain' }, { width: 768, height: 768 })).toBe('Plain was built without LoRA slots');
    expect(loraWhyNot({ family: 'sd15', name: 'SD' })).toMatch(/Anima Turbo/);
  });
  it('a picture’s settings keep the LoRAs it was made with', () => {
    expect(cleanParams({ prompt: 'x', loras: [{ file: 'a.safetensors', strength: 0.7 }, { file: '../evil' }] }).loras).toEqual([{ file: 'a.safetensors', strength: 0.7 }]);
    expect(cleanParams({ prompt: 'x', loras: [] }).loras).toEqual([]); // made with none: kept, so the picks are taken off
    expect(cleanParams({ prompt: 'x', loras: 'a.safetensors' }).loras).toBeUndefined();
    expect(cleanParams({ prompt: 'x' }).loras).toBeUndefined();
  });
});

describe('LoRA trigger words (decision 370)', () => {
  it('keeps words clean: one line each, no hidden characters, not too long, each once', () => {
    expect(cleanLoraWords(' zzzA, pink hair ,, Pink Hair,‮x\u0007y ')).toEqual(['zzzA', 'pink hair', 'x y']);
    expect(cleanLoraWords(['a', 5, null, 'x'.repeat(61), 'b'])).toEqual(['a', 'b']);
    expect(cleanLoraWords(Array.from({ length: 40 }, (_, i) => `w${i}`))).toHaveLength(MAX_LORA_WORDS);
    expect(cleanLoraWords(undefined)).toEqual([]);
  });
  it('takes the words typed on this phone over the file’s, and leaves triggers out of the tags', () => {
    const entry = { triggers: ['zzzdefault', 'zzzmoon'], tags: ['pink hair', 'ZZZMOON', 'wings'] };
    expect(loraWords(entry)).toEqual({ triggers: ['zzzdefault', 'zzzmoon'], tags: ['pink hair', 'wings'], typed: false, civitai: false });
    expect(loraWords(entry, ['mine', 'pink hair'])).toEqual({ triggers: ['mine', 'pink hair'], tags: ['ZZZMOON', 'wings'], typed: true, civitai: false });
    expect(loraWords(entry, [])).toMatchObject({ triggers: ['zzzdefault', 'zzzmoon'], typed: false });
    expect(loraWords(undefined)).toEqual({ triggers: [], tags: [], typed: false, civitai: false });
  });
  it('adds a word at the end of the prompt once', () => {
    expect(promptWithWord('', 'zzzA')).toBe('zzzA');
    expect(promptWithWord('1girl, smile', 'zzzA')).toBe('1girl, smile, zzzA');
    expect(promptWithWord('1girl, smile,  ', 'zzzA')).toBe('1girl, smile, zzzA');
    expect(promptWithWord('1girl, ZZZA, smile', 'zzzA')).toBe('1girl, ZZZA, smile');
    expect(promptWithWord('a zzzA b', 'zzzA')).toBe('a zzzA b, zzzA'); // only a whole tag counts as there
    expect(promptWithWord('x', '  ')).toBe('x');
  });
});

describe('Anima Turbo with a picture encoder (decision 493)', () => {
  const files = ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json', 'enc.bin'];
  it('a build keeps its encoder sizes (only among its sizes), and its model has them', async () => {
    const { turboStarts, guidesWithPictures, startWhyNot } = await import('../../src/ondevice.js');
    const k = ownKind(files, ['512x512', '768x768'], [], ['768x768', '1024x1024', 'junk']);
    expect(k.encSizes).toEqual(['768x768']);
    expect(ownKind(files, ['512x512']).encSizes).toBeUndefined();
    const m = ownModel({ id: 'own-e', name: 'Nova', ...k });
    expect(m.encSizes).toEqual(['768x768']);
    expect(turboStarts(m)).toBe(true);
    // it starts from a picture; it follows a layout only when that is asked
    expect(guidesWithPictures(m)).toBe(false);
    expect(guidesWithPictures(m, 'guide')).toBe(true);
    expect(startWhyNot(m, { width: 768, height: 768 })).toBe('');
    expect(startWhyNot(m, { width: 512, height: 512 })).toBe('its picture encoder has 768 × 768 – not 512 × 512');
    // without one: a guide always, and no size question
    const old = ownModel({ id: 'own-o', name: 'Old', ...ownKind(files.slice(0, -1), ['768x768']) });
    expect(turboStarts(old)).toBe(false);
    expect(guidesWithPictures(old)).toBe(true);
    expect(guidesWithPictures(old, 'start')).toBe(true);
    expect(startWhyNot(old, { width: 512, height: 512 })).toBe('');
    expect(turboStarts({ family: 'sdxl', encSizes: ['768x768'] })).toBe(false);
  });
});

// decision 555: the LoRA list's search
describe('LoRA search', () => {
  const x = { file: 'Wuk_Lamat_v2.safetensors', triggers: ['zzzwuk'], tags: ['tail', 'dark skin'] };
  it('every word somewhere in the name, words, tags or Civitai page, case aside', () => {
    expect(loraMatches(x, null, null, '')).toBe(true);
    expect(loraMatches(x, null, null, '  ')).toBe(true);
    expect(loraMatches(x, null, null, 'wuk')).toBe(true);
    expect(loraMatches(x, null, null, 'ZZZWUK tail')).toBe(true);
    expect(loraMatches(x, null, null, 'zzzwuk cat')).toBe(false);
    expect(loraMatches(x, { model: 'Wuk Lamat (FFXIV)', baseModel: 'Anima', words: ['wuklamat'], tags: ['character'] }, null, 'ffxiv character')).toBe(true);
    // a typed word replaces the file's for prompts, but the file's still find it
    expect(loraMatches(x, null, ['mine'], 'mine')).toBe(true);
    expect(loraMatches(x, null, ['mine'], 'zzzwuk')).toBe(true);
    expect(loraMatches({}, null, null, 'x')).toBe(false);
  });
});
