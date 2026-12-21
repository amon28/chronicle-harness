import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { insertTag, isPng, matchTags, paramsText, parseParams, parseTagList, pictureSize, pngText, pngWithText, samplerFromText, tagForPrompt, wordAt } from '../../src/imageparams.js';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

describe('settings as text (decision 320)', () => {
  it('writes what web UIs read, and reads it back', () => {
    const p = { prompt: '1girl, (smile:1.2)\nsecond line', negative: 'blurry, text', steps: 20, sampler: 'dpm_karras', cfg: 7.5, seed: 1234, width: 512, height: 768, model: 'Anything V5', modelId: 'anything-v5' };
    const t = paramsText(p);
    expect(t).toBe('1girl, (smile:1.2)\nsecond line\nNegative prompt: blurry, text\nSteps: 20, Sampler: DPM++ 2M Karras, CFG scale: 7.5, Seed: 1234, Size: 512x768, Model: Anything V5, Model id: anything-v5');
    expect(parseParams(t)).toEqual(p);
  });
  it('a DiT picture (no sampler of ours) leaves out the sampler and CFG', () => {
    const t = paramsText({ prompt: 'a cat', steps: 8, sampler: '', cfg: 1, seed: 5, width: 1024, height: 1024, model: 'Z-Image Turbo' });
    expect(t).toBe('a cat\nSteps: 8, Seed: 5, Size: 1024x1024, Model: Z-Image Turbo');
  });
  it('reads a web UI\'s own line, with quoted values and settings we do not have', () => {
    const t = 'masterpiece, cat\nNegative prompt: lowres\nSteps: 28, Sampler: Euler a, Schedule type: Karras, CFG scale: 5, Seed: 42, Size: 832x1216, Model hash: abc123, Model: "anima, base", Lora hashes: "x: 1, y: 2", Version: v1.10';
    expect(parseParams(t)).toEqual({ prompt: 'masterpiece, cat', negative: 'lowres', steps: 28, sampler: 'euler_a', schedule: 'karras', cfg: 5, seed: 42, width: 832, height: 1216, model: 'anima, base' });
  });
  it('the schedule (decision 541): written as Forge does, read from Forge and ComfyUI names', () => {
    const p = { prompt: 'x', steps: 12, sampler: 'er_sde', schedule: 'sgm_uniform', cfg: 1, seed: 3 };
    const t = paramsText(p);
    expect(t).toContain('Sampler: ER SDE, Schedule type: SGM Uniform, CFG scale: 1');
    expect(parseParams(t)).toEqual({ ...p, negative: '' });
    expect(parseParams('x\nSteps: 9, Schedule type: Beta').schedule).toBe('beta');
    expect(parseParams('x\nSteps: 9, Schedule type: Automatic').schedule).toBeUndefined();
    expect(parseParams('x\nSteps: 9, Schedule type: Align Your Steps').schedule).toBeUndefined();
    expect(paramsText({ prompt: 'x', steps: 4, schedule: 'nonsense' })).toBe('x\nSteps: 4');
  });
  it('a model name with a comma is quoted', () => {
    const t = paramsText({ prompt: 'x', steps: 4, seed: 1, model: 'a, b' });
    expect(t).toContain('Model: "a, b"');
    expect(parseParams(t).model).toBe('a, b');
  });
  it('is not settings text without a Steps line or a Negative prompt line', () => {
    expect(parseParams('just a prompt')).toBeNull();
    expect(parseParams('')).toBeNull();
    expect(parseParams('Steps: abc')).toBeNull();
    expect(parseParams('a cat\nNegative prompt: dog')).toEqual({ prompt: 'a cat', negative: 'dog' });
  });
  it('leaves out numbers that make no sense', () => {
    const p = parseParams('x\nSteps: 9999, CFG scale: -3, Seed: -1, Size: 5x5, Sampler: Heun');
    expect(p).toEqual({ prompt: 'x', negative: '' });
  });
  it('knows the sampler names', () => {
    expect(['DPM++ 2M', 'DPM++ 2M Karras', 'DPM++ SDE Karras', 'Euler', 'Euler a', 'LCM', 'UniPC'].map(samplerFromText)).toEqual(['dpm', 'dpm_karras', 'dpm_sde', 'euler', 'euler_a', 'lcm', '']);
  });
});

describe('PNG text chunks (decision 320)', () => {
  it('writes the settings into a PNG and reads them back (tEXt)', () => {
    const t = 'a cat\nSteps: 20, Seed: 1';
    const out = pngWithText(PNG, 'parameters', t);
    expect(isPng(out)).toBe(true);
    expect(out.length).toBeGreaterThan(PNG.length);
    expect(pngText(out)).toEqual({ parameters: t });
    // the chunk after IHDR: its type
    expect(String.fromCharCode(...out.slice(37, 41))).toBe('tEXt');
  });
  it('text that is not Latin-1 goes in iTXt as UTF-8', () => {
    const t = '猫, 桜\nSteps: 4, Seed: 9';
    const out = pngWithText(PNG, 'parameters', t);
    expect(String.fromCharCode(...out.slice(37, 41))).toBe('iTXt');
    expect(pngText(out).parameters).toBe(t);
  });
  it('a PNG without text, and what is not a PNG', () => {
    expect(pngText(PNG)).toEqual({});
    expect(pngText(new Uint8Array([1, 2, 3]))).toEqual({});
    expect(pngWithText(new Uint8Array([1, 2, 3]), 'k', 'v')).toEqual(new Uint8Array([1, 2, 3]));
  });
  it('a chunk that claims more bytes than there are stops the reading', () => {
    const out = pngWithText(PNG, 'parameters', 'x\nSteps: 1');
    const bad = out.slice(0, 50);
    expect(() => pngText(bad)).not.toThrow();
  });
});

describe('tag suggestions (decision 320)', () => {
  const csv = 'tag,category,count,alias\n1girl,0,5000000,"1girls,sole_female"\nlong_hair,0,3000000,"longhair,long-hair"\nlooking_at_viewer,0,2500000,\nhatsune_miku,4,100000,"miku,初音ミク"\n^_^,0,9000,\nhonkai:_star_rail,3,80000,\n\n';
  const list = parseTagList(csv);
  it('reads the tag-complete extension\'s CSV, most used first, and skips the header', () => {
    expect(list.map((t) => t.tag)).toEqual(['1girl', 'long_hair', 'looking_at_viewer', 'hatsune_miku', 'honkai:_star_rail', '^_^']);
    expect(list[0]).toEqual({ tag: '1girl', cat: 0, count: 5000000, aliases: ['1girls', 'sole_female'] });
    expect(list[3].cat).toBe(4);
  });
  it('also reads tag,count and one tag a line', () => {
    expect(parseTagList('cat_ears,500\ndog,900').map((t) => [t.tag, t.count])).toEqual([['dog', 900], ['cat_ears', 500]]);
    expect(parseTagList('red eyes\nblue sky').map((t) => t.tag)).toEqual(['red_eyes', 'blue_sky']);
  });
  it('matches what is typed and aliases, most used first', () => {
    expect(matchTags(list, 'lo').map((t) => t.tag)).toEqual(['long_hair', 'looking_at_viewer']);
    expect(matchTags(list, 'long h').map((t) => t.tag)).toEqual(['long_hair']);
    expect(matchTags(list, 'miku')).toEqual([expect.objectContaining({ tag: 'hatsune_miku', alias: 'miku' })]);
    expect(matchTags(list, 'l')).toEqual([]); // two letters at least
    expect(matchTags(list, 'lo', 1)).toHaveLength(1);
  });
  it('finds the word being typed', () => {
    expect(wordAt('1girl, long ha', 14)).toEqual({ start: 7, end: 14, word: 'long ha' });
    expect(wordAt('1girl, (smi', 11)).toEqual({ start: 8, end: 11, word: 'smi' });
    expect(wordAt('a\nbl', 4).word).toBe('bl');
    expect(wordAt('(smile:1.', 9).word).toBe(''); // a weight is not a tag
    expect(wordAt('', 0).word).toBe('');
  });
  it('puts the tag in as a prompt has it', () => {
    expect(tagForPrompt('long_hair')).toBe('long hair');
    expect(tagForPrompt('^_^')).toBe('^_^');
    expect(tagForPrompt('hatsune_miku_(cosplay)')).toBe('hatsune miku \\(cosplay\\)');
    let s = '1girl, long ha';
    let r = insertTag(s, wordAt(s, s.length), 'long_hair');
    expect(r).toEqual({ text: '1girl, long hair, ', caret: 18 });
    // the caret inside a word in the middle: the rest of that word goes, the comma after it is not doubled
    s = '1girl, lon, smile';
    r = insertTag(s, wordAt(s, 10), 'long_hair');
    expect(r.text).toBe('1girl, long hair, smile');
    // inside brackets with a weight: no comma
    s = '(lon:1.2)';
    r = insertTag(s, wordAt(s, 4), 'long_hair');
    expect(r).toEqual({ text: '(long hair:1.2)', caret: 10 });
  });
});

describe('decision 320 review', () => {
  // a PNG chunk by hand: length, type, data, CRC (not checked by the reader)
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    return out;
  };
  const withChunk = (c) => {
    const at = 33; // after the signature and IHDR
    const out = new Uint8Array(PNG.length + c.length);
    out.set(PNG.subarray(0, at));
    out.set(c, at);
    out.set(PNG.subarray(at), at + c.length);
    return out;
  };
  it('writing the settings again replaces the ones a picture had (no second "parameters")', () => {
    const once = pngWithText(PNG, 'parameters', 'old\nSteps: 1');
    const twice = pngWithText(once, 'parameters', 'new\nSteps: 2');
    expect(pngText(twice)).toEqual({ parameters: 'new\nSteps: 2' });
    expect(twice.length).toBe(PNG.length + (once.length - PNG.length) + 0);
    // another key stays
    const other = pngWithText(pngWithText(PNG, 'Comment', 'hi'), 'parameters', 'x\nSteps: 3');
    expect(pngText(other)).toEqual({ Comment: 'hi', parameters: 'x\nSteps: 3' });
  });
  it('compressed settings are read, and a chunk that unpacks to a lot is left out', () => {
    const z = (key, text) => chunk('zTXt', new Uint8Array([...new TextEncoder().encode(key), 0, 0, ...zlibSync(new TextEncoder().encode(text))]));
    expect(pngText(withChunk(z('parameters', 'a cat\nSteps: 9')))).toEqual({ parameters: 'a cat\nSteps: 9' });
    const bomb = withChunk(z('parameters', 'x'.repeat(5 * 1024 * 1024)));
    expect(pngText(bomb)).toEqual({});
    // compressed text under another key is not unpacked at all
    expect(pngText(withChunk(z('Comment', 'hello')))).toEqual({});
  });
  it('a long settings line from elsewhere is read quickly, and one too long is not settings', () => {
    const long = `x\nSteps: 1,${'a'.repeat(19000)}`;
    const t0 = Date.now();
    expect(parseParams(long)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(200);
    expect(parseParams(`x\nSteps: 3, Seed: 4,${' Foo: bar,'.repeat(300)}`)).toMatchObject({ steps: 3, seed: 4 });
  });
  it('the caret inside a tag of two words: the whole tag is replaced', () => {
    const s = 'blue eyes, x';
    const r = insertTag(s, wordAt(s, 3), 'blue_eyes');
    expect(r.text).toBe('blue eyes, x');
  });
  it('reads a picture\'s size from its header', () => {
    expect(pictureSize(PNG)).toEqual({ width: 1, height: 1 });
    // a JPEG: SOI, an APP0 segment, then SOF0 with 300 × 200
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 200, 1, 44, 3, 0, 0, 0, 0]);
    expect(pictureSize(jpg)).toEqual({ width: 300, height: 200 });
    expect(pictureSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('Anima Turbo settings in the text (decision 510)', () => {
  it('keep ER SDE / Res Multistep with their CFG, the CFG part and the LoRAs, and read them back', () => {
    const p = { prompt: 'a fox', steps: 8, sampler: 'er_sde', cfg: 2.5, cfgPart: 0.5, seed: 7, width: 1024, height: 1024, model: 'Anima Turbo', loras: [{ file: 'ink_style.safetensors', strength: 0.8 }, { file: 'fox_girl_v2.safetensors', strength: 1 }] };
    const t = paramsText(p);
    expect(t).toContain('Sampler: ER SDE, CFG scale: 2.5, CFG part: 0.5');
    expect(t).toContain('LoRAs: "ink_style.safetensors:0.8; fox_girl_v2.safetensors:1"');
    expect(parseParams(t)).toEqual({ ...p, negative: '' });
    expect(samplerFromText('Res Multistep')).toBe('res_multistep');
  });
});
