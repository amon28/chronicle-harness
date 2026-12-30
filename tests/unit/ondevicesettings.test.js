import { describe, expect, it } from 'vitest';
import { cfgStepsFor, cleanCfgPart, stepsFor, timingLine, GGUF_MODELS, IMAGE_MODELS, TEXT_MODELS, UPSCALERS, clampCfg, clampSteps, clampStrength, cleanSampler, cleanSeed, ctxChoices, draftFor, imageDims, npuBuild, npuCanMake, setDraftChoices, setModelSettings, shapeOf, tuned, upscalerBuild, upscalerFor } from '../../src/ondevice.js';
import { localSamplers } from '../../src/localllm.js';
import { runTool, toolDefs, toolsSystemPrompt } from '../../src/tools.js';

// decision 298: each phone model's settings, the samplers they give, and chat models making pictures
const gemma = TEXT_MODELS.find((m) => m.id === 'gemma-4-e2b');
const qwen = GGUF_MODELS.find((m) => m.id === 'qwen3.5-2b-mtp');

describe("a phone model's settings", () => {
  it('chat lengths: a LiteRT-LM file up to 32K unless it was refused, a GGUF up to what it was trained on (32K at most)', () => {
    expect(ctxChoices(gemma)).toEqual([2048, 4096, 8192, 16384, 32768]);
    setModelSettings({ [gemma.id]: { ctx: 32768 } });
    expect(tuned(gemma).ctx).toBe(32768);
    // the phone would not load it at 32K (decision 307): that length and above is not offered, the default is used
    setModelSettings({ [gemma.id]: { ctx: 32768, ctxRefused: 32768 } });
    expect(ctxChoices(gemma)).toEqual([2048, 4096, 8192, 16384]);
    expect(tuned(gemma).ctx).toBe(8192);
    setModelSettings({ [gemma.id]: { ctxRefused: 16384 } });
    expect(ctxChoices(gemma)).toEqual([2048, 4096, 8192]);
    setModelSettings({});
    expect(ctxChoices(qwen)).toEqual([2048, 4096, 8192, 16384, 32768]);
    expect(ctxChoices({ ...qwen, ctxMax: 8192 })).toEqual([2048, 4096, 8192]);
  });
  it('are applied when they make sense, and odd values are ignored', () => {
    setModelSettings({ [gemma.id]: { ctx: 4096, backend: 'cpu', maxOut: 512, topK: 20 }, [qwen.id]: { ctx: 999, threads: 40, temperature: 9, mtp: 'on' } });
    expect(tuned(gemma)).toMatchObject({ ctx: 4096, backend: 'cpu', maxOut: 512, threads: 0, samplers: { topK: 20 } });
    const q = tuned(qwen);
    expect(q).toMatchObject({ ctx: 4096, threads: 8, backend: 'cpu', mtpMode: 'on', samplers: { temperature: 2 } });
    // a GGUF: the CPU unless set to the GPU (decision 309); "auto" is LiteRT's alone
    setModelSettings({ [qwen.id]: { backend: 'gpu' } });
    expect(tuned(qwen).backend).toBe('gpu');
    setModelSettings({ [qwen.id]: { backend: 'auto' } });
    expect(tuned(qwen).backend).toBe('cpu');
    setModelSettings({ [gemma.id]: { ctx: 4096, backend: 'cpu', maxOut: 512, topK: 20 }, [qwen.id]: { ctx: 999, threads: 40, temperature: 9, mtp: 'on' } });
    // MTP: the setting wins over the speed test
    setDraftChoices({ [qwen.id]: { draft: 0 } });
    expect(draftFor(qwen)).toBe(2);
    setModelSettings({ [qwen.id]: { mtp: 'off' } });
    setDraftChoices({ [qwen.id]: { draft: 2 } });
    expect(draftFor(qwen)).toBe(0);
    setModelSettings({});
    expect(draftFor(qwen)).toBe(2); // the speed test's answer
    // measured on the CPU: not used on the GPU, and the other way round (decision 309 review)
    setModelSettings({ [qwen.id]: { backend: 'gpu' } });
    expect(draftFor(qwen)).toBe(0);
    setDraftChoices({ [qwen.id]: { draft: 2, backend: 'gpu' } });
    expect(draftFor(qwen)).toBe(2);
    setModelSettings({});
    expect(draftFor(qwen)).toBe(0);
    // decision 346: 3 or 4 ahead when the speed test found it; on uses the measured count, else 2
    setDraftChoices({ [qwen.id]: { draft: 4 } });
    expect(draftFor(qwen)).toBe(4);
    setDraftChoices({ [qwen.id]: { draft: 9 } });
    expect(draftFor(qwen)).toBe(4);
    setModelSettings({ [qwen.id]: { mtp: 'on' } });
    setDraftChoices({ [qwen.id]: { draft: 3 } });
    expect(draftFor(qwen)).toBe(3);
    setDraftChoices({ [qwen.id]: { draft: 3, backend: 'gpu' } });
    expect(draftFor(qwen)).toBe(2); // measured on the GPU, run on the CPU
    setModelSettings({});
    setDraftChoices({});
    expect(tuned(gemma)).toMatchObject({ ctx: 8192, backend: 'auto', maxOut: 0 });
  });
  it("samplers: the chat's own win, then the model's, then the defaults", () => {
    const m = { ...tuned(qwen), samplers: { temperature: 0.3, topK: 10, minP: 0.2 }, maxOut: 512 };
    expect(localSamplers(m, undefined, {})).toMatchObject({ temperature: 0.3, topK: 10, topP: 0.95, minP: 0.2, repeatPenalty: 1, maxOutput: 512 });
    expect(localSamplers(m, 0.9, { top_k: 50, max_tokens: 100 })).toMatchObject({ temperature: 0.9, topK: 50, minP: 0.2, maxOutput: 100 });
    expect(localSamplers(tuned(qwen), undefined, undefined)).toMatchObject({ temperature: 0.8, topK: 40, maxOutput: undefined });
  });
});

describe('make_image: a chat model draws with the phone', () => {
  it('is offered only when an image model is there, with guidance', () => {
    const names = (e) => toolDefs(e).map((d) => d.function.name);
    expect(names({ files: true })).not.toContain('make_image');
    expect(names({ files: true, image: true })).toContain('make_image');
    expect(toolsSystemPrompt({ files: true, image: true }, 0)).toMatch(/make_image draws a picture/);
  });
  it('makes the picture and shows it under the reply', async () => {
    let asked;
    const ctx = { makeImage: async (o) => ((asked = o), { url: 'data:image/png;base64,AA', seed: 7, width: 384, height: 384, model: 'Anything V5', seconds: 12 }) };
    const call = (args) => ({ name: 'make_image', arguments: JSON.stringify(args), function: { name: 'make_image', arguments: JSON.stringify(args) } });
    const r = await runTool(call({ prompt: 'a fox in snow, watercolor', size: 384, quality: 'fast' }), ctx);
    expect(asked).toMatchObject({ prompt: 'a fox in snow, watercolor', size: 384, quality: 12, steps: 0 });
    expect(r.ok).toBe(true);
    expect(r.result).toMatch(/shown to the user/);
    expect(r.display.shown).toEqual([{ url: 'data:image/png;base64,AA', name: 'image-7.png', path: '' }]);
    // decision 307: a shape, the finest quality, a CFG and a seed go through, and the seed is said for a variation
    const ctx2 = { makeImage: async (o) => ((asked = o), { url: 'data:image/png;base64,AA', seed: 99, width: 384, height: 512, steps: 50, cfg: 9, model: 'Anything V5', seconds: 40, saved: 'images/image-99.png' }) };
    const r2 = await runTool(call({ prompt: 'a knight', shape: 'portrait', quality: 'finest', cfg: 9, seed: 99 }), ctx2);
    expect(asked).toMatchObject({ prompt: 'a knight', shape: 'portrait', quality: 50, cfg: 9, seed: 99 });
    expect(r2.result).toMatch(/384×512/);
    expect(r2.result).toMatch(/seed 99/);
    expect(r2.result).toMatch(/saved in this chat's workspace as images\/image-99\.png/); // decision 308
    expect(r2.display.shown[0].path).toBe('images/image-99.png');
    // the chat's own copy can be a smaller one: shown under its own name, while the file named is the exact one
    const r2b = await runTool(call({ prompt: 'a knight' }), { ...ctx2, chatPic: async (x, name) => ({ url: x.url.replace('png', 'jpeg'), name: name.replace('.png', '.jpg') }) });
    expect(r2b.display).toMatchObject({ path: 'images/image-99.png', shown: [{ url: 'data:image/jpeg;base64,AA', name: 'image-99.jpg', path: 'images/image-99.png' }] });
    // decision 310: the sampler, a start picture with how much to change, and 4× – said in the result
    const ctx3 = { makeImage: async (o) => ((asked = o), { url: 'data:image/jpeg;base64,AA', seed: 5, width: 2048, height: 2048, steps: 20, cfg: 7.5, sampler: 'euler_a', change: 0.3, upscaled: true, model: 'Anything V5', seconds: 30, saved: 'images/image-5-4x.jpg' }) };
    const r3 = await runTool(call({ prompt: 'the fox, at night', sampler: 'euler_a', start_from: 'images/image-7.png', change: 0.3, upscale: true }), ctx3);
    expect(asked).toMatchObject({ sampler: 'euler_a', startFrom: 'images/image-7.png', strength: 0.3, upscale: true });
    expect(r3.result).toMatch(/from images\/image-7\.png, changed 30%/);
    expect(r3.result).toMatch(/Euler a/);
    expect(r3.result).toMatch(/made 4× sharper/);
    expect(r3.display.shown[0]).toMatchObject({ name: 'image-5-4x.jpg', path: 'images/image-5-4x.jpg' });
    // decision 325: inpainting – areas of the start picture, or a mask file; the rest is kept, and the result says so
    const ctx5 = { makeImage: async (o) => ((asked = o), { url: 'data:image/png;base64,AA', seed: 8, width: 512, height: 512, change: 0.85, painted: true, model: 'Anything V5', seconds: 9 }) };
    const r5 = await runTool(call({ prompt: 'the girl, smiling', start_from: 'images/image-7.png', change: 0.85, mask_areas: [{ x: 0.3, y: 0.1, w: 0.4, h: 0.3, shape: 'oval' }, { x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, { x: 'a' }] }), ctx5);
    expect(asked.maskAreas).toEqual([
      { x: 0.3, y: 0.1, w: 0.4, h: 0.3, oval: true },
      { x: 0.9, y: 0.9, w: 0.09999999999999998, h: 0.09999999999999998, oval: false }, // kept inside the picture
    ]);
    expect(r5.result).toMatch(/changed 85% of the masked part \(the rest kept as it was\)/);
    await runTool(call({ prompt: 'x', start_from: 'images/image-7.png', mask: 'images/mask.png' }), ctx5);
    expect(asked).toMatchObject({ maskFrom: 'images/mask.png', maskAreas: [] });
    // a mask needs a picture to change, and areas it can read
    expect((await runTool(call({ prompt: 'x', mask_areas: [{ x: 0, y: 0, w: 1, h: 1 }] }), ctx5)).result).toMatch(/A mask needs start_from/);
    expect((await runTool(call({ prompt: 'x', start_from: 'a.png', mask_areas: [{ x: 2 }] }), ctx5)).result).toMatch(/mask_areas: each needs x, y, w and h/);
    // one area as an object, or the list as JSON text, is taken; something it cannot read is never a whole redraw
    await runTool(call({ prompt: 'x', start_from: 'a.png', mask_areas: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }), ctx5);
    expect(asked.maskAreas).toEqual([{ x: 0.1, y: 0.1, w: 0.2, h: 0.2, oval: false }]);
    await runTool(call({ prompt: 'x', start_from: 'a.png', mask_areas: '[{"x":0.5,"y":0.5,"w":0.2,"h":0.2,"shape":"oval"}]' }), ctx5);
    expect(asked.maskAreas).toEqual([{ x: 0.5, y: 0.5, w: 0.2, h: 0.2, oval: true }]);
    for (const bad of ['not json', { y: 1 }, 'true']) expect((await runTool(call({ prompt: 'x', start_from: 'a.png', mask_areas: bad }), ctx5)).result).toMatch(/mask_areas/);
    expect(toolsSystemPrompt({ files: true, image: true }, 0)).toMatch(/To change only part of a picture/);
    // an unknown sampler is left to the user's setting; no upscaler on the phone is said
    const ctx4 = { makeImage: async (o) => ((asked = o), { url: 'data:image/png;base64,AA', seed: 6, width: 512, height: 512, model: 'Anything V5', seconds: 9, upscaleNote: 'It was not made 4× sharper: the upscaler is not downloaded.' }) };
    const r4 = await runTool(call({ prompt: 'x', sampler: 'karras', upscale: true }), ctx4);
    expect(asked).toMatchObject({ sampler: '', startFrom: '', strength: null, upscale: true });
    expect(r4.result).toMatch(/not made 4× sharper/);
    // no image model: says where to get one
    const none = await runTool(call({ prompt: 'x' }), {});
    expect(none.ok).toBe(false);
    expect(none.result).toMatch(/No image model/);
  });
});

describe('image settings (decision 307)', () => {
  it('shapes keep the long side and a 3:4 short side in multiples of 64', () => {
    expect(imageDims('square', 512)).toEqual({ width: 512, height: 512 });
    expect(imageDims('portrait', 512)).toEqual({ width: 384, height: 512 });
    expect(imageDims('landscape', 384)).toEqual({ width: 384, height: 256 });
    expect(imageDims('portrait', 256)).toEqual({ width: 192, height: 256 });
    expect(imageDims('odd', 999)).toEqual({ width: 512, height: 512 });
  });
  it('steps, CFG and seed are kept in range; the NPU makes 512 square and its patch sizes', () => {
    expect(clampSteps(50)).toBe(50);
    expect(clampSteps(80)).toBe(50);
    expect(clampSteps('x')).toBe(20);
    expect(clampCfg(9.3)).toBe(9.5);
    expect(clampCfg(40)).toBe(15);
    expect(clampCfg('')).toBe(7.5);
    expect(clampCfg(null)).toBe(7.5);
    expect(cleanSeed('')).toBeUndefined();
    expect(cleanSeed('42')).toBe(42);
    expect(cleanSeed(5.7)).toBe(5);
    expect(cleanSeed(-1)).toBeUndefined(); // often meant as "random"
    expect(cleanSeed(1e12)).toBe(2147483647);
    expect(npuCanMake({ width: 512, height: 512 })).toBe(true);
    expect(npuCanMake({ width: 384, height: 512 })).toBe(false);
    // decision 312: the NPU builds' patch sizes, and the sizes made for them
    for (const shape of ['square', 'portrait', 'landscape']) for (const side of [768, 1024]) expect(npuCanMake(imageDims(shape, side))).toBe(true);
    expect(npuCanMake(imageDims('portrait', 512))).toBe(false); // 384 × 512 has no patch
    expect(imageDims('portrait', 768)).toEqual({ width: 512, height: 768 });
    expect(imageDims('landscape', 1024)).toEqual({ width: 1024, height: 768 });
    expect(npuCanMake({ width: 576, height: 768 })).toBe(false);
  });
});

describe('image extras (decision 310)', () => {
  const phone = { soc: 'SM8750', abi: 'arm64-v8a' };
  it('two more models, each with NPU builds', () => {
    for (const id of ['sd-chilloutmix', 'sd-cuteyukimix']) {
      const m = IMAGE_MODELS.find((x) => x.id === id);
      expect(m).toMatchObject({ repo: 'xororz/sd-mnn', unzip: true });
      expect(npuBuild(m, phone).path).toMatch(/_qnn2\.28_8gen2\.zip$/);
    }
  });
  it('upscalers follow the chip, and suit the model', () => {
    const b = upscalerBuild(UPSCALERS[0], phone);
    expect(b).toMatchObject({ id: 'up-anime', file: 'up-anime-8gen2.bin', path: 'realesrgan_x4plus_anime_6b/upscaler_8gen2.bin', size: 8353936, variant: '8gen2' });
    // decision 312: only where the app carries the NPU runtime (the 8 Elite)
    expect(upscalerBuild(UPSCALERS[1], { soc: 'SM7325', abi: 'arm64-v8a' })).toBeNull();
    expect(upscalerBuild(UPSCALERS[1], { soc: 'SM8750', abi: 'arm64-v8a' })).toMatchObject({ file: 'up-photo-8gen2.bin', size: 23461888 });
    expect(upscalerBuild(UPSCALERS[0], { soc: 'MT6989', abi: 'arm64-v8a' })).toBeNull(); // not a Snapdragon
    expect(upscalerFor('realistic').id).toBe('up-photo');
    expect(upscalerFor('anime').id).toBe('up-anime');
    expect(upscalerFor('cute').id).toBe('up-anime');
  });
  it('sampler, strength and the shape of a start picture', () => {
    expect(cleanSampler('euler_a')).toBe('euler_a');
    // decision 312: v3's samplers
    for (const v of ['dpm_karras', 'dpm_sde', 'euler', 'lcm']) expect(cleanSampler(v)).toBe(v);
    expect(cleanSampler('ddim')).toBe('dpm');
    expect(clampStrength('')).toBe(0.6);
    expect(clampStrength(0.42)).toBe(0.42);
    expect(clampStrength(2)).toBe(0.95);
    expect(clampStrength(0)).toBe(0.1);
    expect(shapeOf(600, 800)).toBe('portrait');
    expect(shapeOf(800, 600)).toBe('landscape');
    expect(shapeOf(512, 540)).toBe('square');
  });
  it('Anima Turbo takes 24 to 4 steps (decisions 346, 356, 363); where its time went', () => {
    const turbo = IMAGE_MODELS.find((m) => m.id === 'anima-turbo-11');
    expect(turbo.stepChoices).toEqual([24, 20, 16, 12, 10, 8, 6, 4]);
    expect(stepsFor(turbo, 4)).toBe(4);
    expect(stepsFor(turbo, 6)).toBe(6);
    expect(stepsFor(turbo, 30)).toBe(30); // decision 541: any count up to 32
    expect(stepsFor(turbo, 33)).toBe(32);
    expect(stepsFor(IMAGE_MODELS.find((m) => m.id === 'sd-anythingv5'), 20)).toBe(20);
    expect(stepsFor(undefined, 70)).toBe(50);
    expect(timingLine({ msText: 613, msLoad: 4112, msDraw: 14883, msDecode: 54 })).toBe(' (prompt 0.6 s · loading 4.1 s · drawing 14.9 s · decoding 0.1 s)');
    expect(timingLine({ msText: 0, msLoad: 0, msDraw: 7400, msDecode: 54 })).toBe(' (drawing 7.4 s · decoding 0.1 s)');
    // a first picture: the engine started too (the whole 40 s, 20 of it in the parts)
    expect(timingLine({ msText: 613, msLoad: 4112, msDraw: 14883, msDecode: 54 }, 40000)).toBe(' (prompt 0.6 s · loading 4.1 s · drawing 14.9 s · decoding 0.1 s · starting the engine and saving 20.3 s)');
    expect(timingLine({ msText: 613, msLoad: 0, msDraw: 14883, msDecode: 54 }, 16000)).toBe(' (prompt 0.6 s · drawing 14.9 s · decoding 0.1 s)');
    expect(timingLine(undefined)).toBe('');
    // decision 372: the NPU's own share of the drawing; a number past the drawing is not believed
    expect(timingLine({ msText: 0, msLoad: 0, msDraw: 34400, msNpu: 26100, msDecode: 600 })).toBe(' (drawing 34.4 s, NPU 26.1 s · decoding 0.6 s)');
    expect(timingLine({ msDraw: 3000, msNpu: 9000 })).toBe(' (drawing 3.0 s)');
    expect(timingLine({ msDraw: 3000, msNpu: 0 })).toBe(' (drawing 3.0 s)');
    expect(timingLine({ msDraw: 0 })).toBe('');
    // decision 354: local-dream's engine, timed by the app from its steps
    expect(timingLine({ msStart: 9200, msReady: 3100, msDraw: 60500, msDecode: 4200 }, 78000)).toBe(' (starting the engine 9.2 s · getting ready 3.1 s · drawing 60.5 s · decoding 4.2 s)');
    expect(timingLine({ msStart: 9200, msReady: 3100, msDraw: 60500, msDecode: 4200 }, 80000)).toBe(' (starting the engine 9.2 s · getting ready 3.1 s · drawing 60.5 s · decoding 4.2 s · saving and the rest 3.0 s)');
    expect(timingLine({ msStart: 12, msReady: 900, msDraw: 60500, msDecode: 4200 })).toBe(' (getting ready 0.9 s · drawing 60.5 s · decoding 4.2 s)');
    // decision 355: the engine's own counting followed – its parts after the decoder, and the chat's copy
    expect(timingLine({ msStart: 0, msReady: 2900, msLoad: 100, msDraw: 60000, msDecode: 3300, msFinish: 1800, msSave: 21000 }, 90000)).toBe(" (getting ready 2.9 s · loading 0.1 s · drawing 60.0 s · decoding 3.3 s · finishing the picture 1.8 s · saving it in the chat's files 21.0 s)");
    expect(timingLine({ msStart: 0, msReady: 2900, msLoad: 0, msDraw: 60000, msDecode: 3300, msFinish: 200 }, 70000)).toBe(' (getting ready 2.9 s · drawing 60.0 s · decoding 3.3 s · the rest 3.6 s)');
    // the engine was already running: what is left is not its start (354 review)
    expect(timingLine({ msStart: 12, msReady: 900, msDraw: 60500, msDecode: 4200 }, 70000)).toBe(' (getting ready 0.9 s · drawing 60.5 s · decoding 4.2 s · saving and the rest 4.4 s)');
  });
});

describe('CFG on part of the steps (decision 372)', () => {
  it('turns a part into the steps drawn with CFG', () => {
    expect(cfgStepsFor(8, 0.75, 3)).toBe(6);
    expect(cfgStepsFor(8, 0.5, 3)).toBe(4);
    expect(cfgStepsFor(10, 0.75, 2)).toBe(8); // 7.5 up
    expect(cfgStepsFor(4, 0.5, 2)).toBe(2);
    expect(cfgStepsFor(2, 0.5, 2)).toBe(1);
    expect(cfgStepsFor(8, 1, 3)).toBe(0); // all: not sent
    expect(cfgStepsFor(8, 0.75, 1)).toBe(0); // no CFG: nothing to cut
    expect(cfgStepsFor(1, 0.5, 3)).toBe(0);
    expect(cfgStepsFor(8, 0.3, 3)).toBe(0); // not a part offered: all
  });
  it('keeps only the parts offered', () => {
    expect(cleanCfgPart('0.75')).toBe(0.75);
    expect(cleanCfgPart(0.5)).toBe(0.5);
    for (const v of [undefined, null, '', 'x', 0, 0.3, 2]) expect(cleanCfgPart(v)).toBe(1);
  });
});
