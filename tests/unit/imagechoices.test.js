import { describe, expect, it } from 'vitest';
import { imageChoicesText, parseLoraArgs, pickImageModel, pickLoras, takesLoras, withTriggers } from '../../src/imagechoices.js';
import { chatImageAsk } from '../../src/ondevice.js';

// decision 412: make_image picks the phone's image model and Anima Turbo LoRAs by name
const models = [
  { id: 'sd-absolutereality', name: 'Absolute Reality', style: 'realistic', family: 'sd15', loraSizes: [], picked: true },
  { id: 'sd-anythingv5', name: 'Anything V5', style: 'anime', family: 'sd15', loraSizes: [] },
  { id: 'nova-anime-turbo', name: 'NovaAnime Turbo', style: 'anime', family: 'animaturbo', loraSizes: ['1024x1024', '768x1024'] },
  { id: 'anima-turbo-plain', name: 'Anima Turbo', style: 'anime', family: 'animaturbo', loraSizes: [] },
];
const library = [
  { file: 'Wuklamat_v2.safetensors', triggers: ['wuklamat', '1girl'], tags: ['tail'] },
  { file: 'flat-colors.safetensors', triggers: [] },
  { file: 'broken.safetensors', why: 'not a LoRA for Anima' },
];

describe('imageChoicesText', () => {
  it('lists the models with their style, where LoRAs go, the default, and the LoRAs with their trigger words', () => {
    expect(imageChoicesText({ models, loras: library, words: { 'flat-colors.safetensors': ['flat color'] } })).toBe(
      'Image models on this phone (model): "Absolute Reality" (realistic; used when you leave model out), "Anything V5" (anime), "NovaAnime Turbo" (anime; takes LoRAs at 1024×1024, 768×1024), "Anima Turbo" (anime). ' +
        'LoRAs on this phone (loras, for a model that takes them): "Wuklamat_v2" (trigger words: wuklamat, 1girl), "flat-colors" (trigger words: flat color).',
    );
  });
  it('a LoRA looked up on Civitai: what it is, from its page, before its words (decision 483)', () => {
    const lib = [{ file: 'colorfix.safetensors', triggers: ['fromfile'], civWords: ['colorfix'], brief: 'Anima Colorfix; style, anime; strength 0.8–1 suggested' }];
    expect(imageChoicesText({ models, loras: lib })).toContain('"colorfix" (Anima Colorfix; style, anime; strength 0.8–1 suggested; trigger words: colorfix)');
  });
  it('no LoRA line when no model takes them, nothing with no model', () => {
    expect(imageChoicesText({ models: models.slice(0, 2), loras: library })).not.toContain('LoRAs on this phone');
    expect(imageChoicesText({ models: [], loras: library })).toBe('');
    expect(imageChoicesText(null)).toBe('');
  });
  it('takesLoras: an Anima Turbo build with LoRA slots only', () => {
    expect(models.map(takesLoras)).toEqual([false, false, true, false]);
  });
});

describe('pickImageModel', () => {
  it('by name or id, any case and spacing, or a unique part of a name', () => {
    expect(pickImageModel(models, 'anything v5').id).toBe('sd-anythingv5');
    expect(pickImageModel(models, 'sd-absolutereality').id).toBe('sd-absolutereality');
    expect(pickImageModel(models, 'nova').id).toBe('nova-anime-turbo');
    expect(pickImageModel(models, 'Anima Turbo').id).toBe('anima-turbo-plain'); // exact beats the part of another
  });
  it('an unknown or unclear name says which there are', () => {
    expect(() => pickImageModel(models, 'flux')).toThrow('No image model "flux" on this phone. The ones on it: "Absolute Reality", "Anything V5", "NovaAnime Turbo", "Anima Turbo"');
    expect(() => pickImageModel(models, 'turbo')).toThrow('image model "turbo" could be "NovaAnime Turbo", "Anima Turbo" – give the whole name');
    expect(() => pickImageModel([], 'x')).toThrow('No image model is on this phone');
  });
});

describe('parseLoraArgs', () => {
  it('takes a list, one object, a name, names with commas, or JSON text', () => {
    expect(parseLoraArgs([{ name: 'a', weight: 0.7 }, 'b'])).toEqual([{ name: 'a', weight: 0.7 }, { name: 'b' }]);
    expect(parseLoraArgs({ name: 'a' })).toEqual([{ name: 'a', weight: undefined }]);
    expect(parseLoraArgs('a, b')).toEqual([{ name: 'a' }, { name: 'b' }]);
    expect(parseLoraArgs('[{"name":"a","weight":0.5}]')).toEqual([{ name: 'a', weight: 0.5 }]);
    expect(parseLoraArgs({ file: 'x.safetensors', strength: 2 })).toEqual([{ name: 'x.safetensors', weight: 2 }]);
    expect(parseLoraArgs(undefined)).toEqual([]);
    expect(parseLoraArgs([{ weight: 1 }, null, ''])).toEqual([]);
    expect(() => parseLoraArgs('[{bad')).toThrow('loras: a list of');
  });
});

describe('pickLoras', () => {
  it('matches names to files, clamps weights, and gathers the trigger words (typed ones first)', () => {
    expect(pickLoras(library, [{ name: 'wuklamat' }, { name: 'Flat Colors', weight: 5 }], { 'flat-colors.safetensors': ['flat color'] })).toEqual({
      picks: [
        { file: 'Wuklamat_v2.safetensors', strength: 1 },
        { file: 'flat-colors.safetensors', strength: 2 },
      ],
      triggers: ['wuklamat', '1girl', 'flat color'],
    });
    expect(pickLoras(library, [{ name: 'wuklamat_v2.safetensors', weight: 0.6 }, { name: 'Wuklamat' }]).picks).toEqual([{ file: 'Wuklamat_v2.safetensors', strength: 0.6 }]);
  });
  it('one at weight 0 is not used, so its trigger words are not added (decision 458)', () => {
    expect(pickLoras(library, [{ name: 'wuklamat', weight: 0 }, { name: 'Flat Colors' }], { 'flat-colors.safetensors': ['flat color'] }).triggers).toEqual(['flat color']);
  });
  it('an unknown one, one that cannot be used, none on the phone, too many', () => {
    expect(() => pickLoras(library, [{ name: 'broken' }])).toThrow('No LoRA "broken" on this phone. The ones on it: "Wuklamat_v2", "flat-colors"');
    expect(() => pickLoras([], [{ name: 'x' }])).toThrow('No LoRA is on this phone');
    expect(() => pickLoras(library, ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name })))).toThrow('At most 4 LoRAs');
    expect(pickLoras(library, [])).toEqual({ picks: [], triggers: [] });
  });
});

describe('withTriggers', () => {
  it('adds each word not in the prompt yet, and says which', () => {
    expect(withTriggers('a cat, Wuklamat', ['wuklamat', '1girl'])).toEqual({ prompt: 'a cat, Wuklamat, 1girl', added: ['1girl'] });
    expect(withTriggers('', ['x'])).toEqual({ prompt: 'x', added: ['x'] });
  });
});

// decision 435: what a chat model asks for is used where the model has it, and what it cannot take is said
describe('chatImageAsk', () => {
  const turbo = { id: 'own-turbo', name: 'Nova', family: 'animaturbo', own: 'animaturbo', defaults: { steps: 8, cfg: 1, sampler: 'euler' }, stepChoices: [24, 20, 16, 12, 10, 8, 6, 4] };
  const sd = { id: 'sd-anythingv5', name: 'Anything V5', family: 'sd15' };
  it('a Turbo model takes the CFG, sampler and steps asked (they were the Studio\'s before)', () => {
    expect(chatImageAsk(turbo, { cfg: 2.5, sampler: 'er_sde', steps: 12 }, [768, 1024])).toEqual({ steps: 12, cfg: 2.5, sampler: 'er_sde', size: 0, notUsed: [] });
  });
  it('what it cannot take is the Studio\'s, and said', () => {
    const r = chatImageAsk(turbo, { quality: 30, sampler: 'dpm_karras', size: 512 }, [768, 1024]);
    expect(r).toMatchObject({ steps: 0, sampler: '', size: 512, cfg: null, dims: { width: 512, height: 512 } });
    expect(r.notUsed).toEqual([
      'quality (Nova is made for its own step counts; give steps to pick one)',
      'sampler dpm_karras (Nova has dpm, euler, euler_a, er_sde, res_multistep)',
    ]);
    // decision 541: any count from 1 to 32
    expect(chatImageAsk(turbo, { steps: 7 }, [])).toMatchObject({ steps: 7, notUsed: [] });
    expect(chatImageAsk(turbo, { steps: 40 }, [])).toMatchObject({ steps: 32, notUsed: ['40 steps (Nova takes 1 to 32: 32 used)'] });
    // a schedule it has is taken; one it does not is said
    expect(chatImageAsk(turbo, { schedule: 'beta' }, [])).toMatchObject({ schedule: 'beta', notUsed: [] });
    expect(chatImageAsk(sd, { schedule: 'beta' }, []).notUsed).toEqual(['schedule beta (Anything V5 has normal, karras)']);
    expect(chatImageAsk(sd, { schedule: 'karras' }, [])).toMatchObject({ schedule: 'karras', notUsed: [] });
    expect(chatImageAsk({ id: 'z', name: 'Z-Image', family: 'zimage', defaults: { steps: 8, cfg: 1 } }, { schedule: 'karras' }, []).notUsed).toEqual(['schedule karras (Z-Image uses its own)']);
  });
  // decision 458: the agent asked 1024 portrait, got 576×1024 as asked, and was told "768 used"
  it('a Turbo model takes size as the long side of the shape asked, from the sizes its build holds', () => {
    const six = { ...turbo }; // no sizes read: the six published ones
    expect(chatImageAsk(six, { size: 1024, shape: 'portrait' }, [768, 512])).toMatchObject({ dims: { width: 576, height: 1024 }, notUsed: [] });
    expect(chatImageAsk(six, { size: 1024, shape: 'landscape' }, [768, 512])).toMatchObject({ dims: { width: 1024, height: 576 }, notUsed: [] });
    expect(chatImageAsk(six, { size: 512 }, [768, 512])).toMatchObject({ dims: { width: 512, height: 512 }, notUsed: [] });
    // what it does not hold: the nearest, and said with the real size
    expect(chatImageAsk(six, { size: 1024, shape: 'square' }, [768, 512])).toMatchObject({ dims: { width: 768, height: 768 }, notUsed: ['size 1024 square (Nova makes square at 512×512, 768×768: 768×768 used)'] });
    expect(chatImageAsk(six, { size: 384, shape: 'landscape' }, [768, 512]).notUsed).toEqual(['size 384 landscape (Nova makes landscape at 672×384, 1024×576: 672×384 used)']);
    // a build with the 1024 class: 1024 square is there
    const big = { ...turbo, sizes: ['512x512', '768x768', '1024x1024', '576x1024', '896x1152'] };
    expect(chatImageAsk(big, { size: 1024 }, [1024, 768, 512])).toMatchObject({ dims: { width: 1024, height: 1024 }, notUsed: [] });
    expect(chatImageAsk(big, { size: 1152, shape: 'portrait' }, [1024, 768, 512])).toMatchObject({ dims: { width: 896, height: 1152 }, notUsed: [] });
  });
  it('a usual model takes the quality preset; Z-Image keeps its own CFG and sampler', () => {
    expect(chatImageAsk(sd, { quality: 30, cfg: 9, sampler: 'dpm_karras', size: 384 }, [512, 384, 256])).toEqual({ steps: 30, cfg: 9, sampler: 'dpm_karras', size: 384, notUsed: [] });
    const z = chatImageAsk({ id: 'z', name: 'Z-Image', family: 'zimage', defaults: { steps: 8, cfg: 1 } }, { cfg: 4, sampler: 'euler' }, [1024]);
    expect(z).toMatchObject({ cfg: null, sampler: '' });
    expect(z.notUsed).toEqual(['CFG 4 (Z-Image keeps its own)', 'sampler euler (Z-Image uses its own)']);
  });
});

it('imageChoicesText: what each model is set to (decision 435)', () => {
  const t = imageChoicesText({ models: [{ id: 'a', name: 'Nova', style: 'anime', family: 'animaturbo', loraSizes: [], picked: true, set: '8 steps (takes 8, 4), CFG 1, sampler euler (has euler, er_sde), sizes 768, 1024' }] });
  expect(t).toBe('Image models on this phone (model): "Nova" (anime; used when you leave model out; set to 8 steps (takes 8, 4), CFG 1, sampler euler (has euler, er_sde), sizes 768, 1024).');
});
