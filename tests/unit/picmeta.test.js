import { describe, it, expect } from 'vitest';
import { exifComment, fromComfy, pictureSettings, promptLoras, sameName } from '../../src/picmeta.js';
import { picRequest, cleanLook } from '../../src/rppics.js';
import { moodPrompt } from '../../src/rpmoods.js';
import { runCreatorTool } from '../../src/creatortools.js';
import { toolDefs } from '../../src/tools.js';

// decision 431: how a reference picture was drawn, so roleplay pictures can match it
const enc = (s) => new TextEncoder().encode(s);
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type, data) => [...be32(data.length), ...latin(type), ...data, 0, 0, 0, 0];
function png(texts = {}) {
  const ihdr = [...be32(1), ...be32(1), 8, 2, 0, 0, 0];
  const t = Object.entries(texts).flatMap(([k, v]) => chunk('tEXt', [...latin(k), 0, ...latin(v)]));
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', ihdr), ...t, ...chunk('IEND', [])]);
}
/** A TIFF block whose EXIF user comment is text, as A1111 writes it (UNICODE, UTF-16 big-endian). */
function tiffComment(text, le = false) {
  const u16 = (n) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n) => (le ? [...be32(n)].reverse() : be32(n));
  const body = [...latin('UNICODE\0')];
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    body.push(...(le ? [c & 255, c >> 8] : [c >> 8, c & 255]));
  }
  const head = [...(le ? latin('II') : latin('MM')), ...u16(42), ...u32(8)];
  const ifd0 = [...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0)];
  const exif = [...u16(1), ...u16(0x9286), ...u16(7), ...u32(body.length), ...u32(44), ...u32(0)];
  return Uint8Array.from([...head, ...ifd0, ...exif, ...body]);
}
function jpeg(tiff) {
  const seg = [...latin('Exif\0\0'), ...tiff];
  const len = seg.length + 2;
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...seg, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
}
function webp(tiff) {
  const ch = [...latin('EXIF'), tiff.length & 255, (tiff.length >> 8) & 255, 0, 0, ...tiff, ...(tiff.length & 1 ? [0] : [])];
  const vp8 = [...latin('VP8 '), 0, 0, 0, 0];
  const size = 4 + vp8.length + ch.length;
  return Uint8Array.from([...latin('RIFF'), size & 255, (size >> 8) & 255, 0, 0, ...latin('WEBP'), ...vp8, ...ch]);
}
const A1111 = 'masterpiece, best quality, anime screencap, 1girl, silver hair <lora:animeStyle_v2:0.8>, soft lighting\nNegative prompt: lowres, bad hands\nSteps: 28, Sampler: Euler a, CFG scale: 6, Seed: 12345, Size: 832x1216, Model: animagineXL_v31';

describe('reading how a picture was drawn', () => {
  it('A1111 / Forge text in a PNG, with its LoRAs taken out of the prompt', () => {
    const s = pictureSettings(png({ parameters: A1111 }));
    expect(s).toMatchObject({ source: 'A1111/Forge', prompt: 'masterpiece, best quality, anime screencap, 1girl, silver hair, soft lighting', negative: 'lowres, bad hands', model: 'animagineXL_v31', seed: 12345, steps: 28, cfg: 6, width: 832, height: 1216 });
    expect(s.loras).toEqual([{ name: 'animeStyle_v2', weight: 0.8 }]);
    expect(promptLoras('<lora:a> x, <lyco:b:0.5>').loras).toEqual([
      { name: 'a', weight: 1 },
      { name: 'b', weight: 0.5 },
    ]);
  });
  it('the same text in a JPEG or WebP EXIF user comment (both byte orders)', () => {
    expect(pictureSettings(jpeg(tiffComment(A1111)))).toMatchObject({ source: 'A1111/Forge', model: 'animagineXL_v31', seed: 12345 });
    expect(pictureSettings(webp(tiffComment(A1111, true)))).toMatchObject({ source: 'A1111/Forge', loras: [{ name: 'animeStyle_v2', weight: 0.8 }] });
    expect(exifComment(tiffComment('hi'))).toBe('hi');
  });
  it("ComfyUI's graph: the sampler's positive and negative text, followed through links", () => {
    const g = {
      3: { class_type: 'KSampler', inputs: { seed: 77, steps: 20, cfg: 5.5, sampler_name: 'dpmpp_2m', model: ['10', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
      4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'ponyDiffusionV6XL.safetensors' } },
      5: { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
      6: { class_type: 'CLIPTextEncode', inputs: { text: ['12', 0], clip: ['10', 1] } },
      7: { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, lowres', clip: ['10', 1] } },
      10: { class_type: 'LoraLoader', inputs: { lora_name: 'watercolor.safetensors', strength_model: 0.7, model: ['4', 0], clip: ['4', 1] } },
      12: { class_type: 'PrimitiveString', inputs: { value: 'watercolor, 1boy, red scarf' } },
    };
    expect(pictureSettings(png({ prompt: JSON.stringify(g), workflow: '{}' }))).toMatchObject({ source: 'ComfyUI', prompt: 'watercolor, 1boy, red scarf', negative: 'blurry, lowres', model: 'ponyDiffusionV6XL.safetensors', loras: [{ name: 'watercolor.safetensors', weight: 0.7 }], seed: 77, steps: 20, cfg: 5.5, sampler: 'dpmpp_2m', width: 1024, height: 1024 });
    expect(fromComfy({ x: 1 })).toBe(null);
  });
  it('NovelAI and InvokeAI', () => {
    expect(pictureSettings(png({ Software: 'NovelAI', Description: 'x', Comment: JSON.stringify({ prompt: '1girl, flat color', uc: 'lowres', steps: 28, scale: 5, seed: 9, sampler: 'k_euler' }) }))).toMatchObject({ source: 'NovelAI', prompt: '1girl, flat color', negative: 'lowres', seed: 9, cfg: 5 });
    expect(pictureSettings(png({ invokeai_metadata: JSON.stringify({ positive_prompt: 'oil painting, castle', negative_prompt: 'text', model: { name: 'juggernautXL' }, seed: 4, loras: [{ model: { name: 'impasto' }, weight: 0.6 }] }) }))).toMatchObject({ source: 'InvokeAI', prompt: 'oil painting, castle', model: 'juggernautXL', loras: [{ name: 'impasto', weight: 0.6 }] });
  });
  it('a picture without settings, or a broken one, gives null', () => {
    expect(pictureSettings(png({}))).toBe(null);
    expect(pictureSettings(png({ parameters: 'just some words' }))).toBe(null);
    expect(pictureSettings(png({ prompt: '{not json' }))).toBe(null);
    expect(pictureSettings(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 1]))).toBe(null);
    expect(pictureSettings(new Uint8Array(10))).toBe(null);
  });
  it('names for the same model or LoRA file', () => {
    expect(sameName('animagineXL_v31.safetensors', 'Animagine XL v3.1')).toBe(true);
    expect(sameName('animagineXL_v31.safetensors', 'animagine-xl-v31')).toBe(true);
    expect(sameName('loras/watercolor.safetensors', 'watercolor')).toBe(true);
    expect(sameName('a', 'ab')).toBe(false);
  });
});

describe('the art style in pictures drawn during roleplay', () => {
  const ivy = { name: 'Ivy', look: cleanLook({ words: 'green hair', style: 'watercolor, soft lighting', model: 'nova', loras: [{ file: 'wc.safetensors', strength: 0.7 }] }) };
  const sam = { name: 'Sam', look: cleanLook({ words: 'tall man' }) };
  it('goes into every picture of the chat, scenes too, with its model and LoRAs', () => {
    const r = picRequest({ prompt: 'a garden at dusk', caption: 'Sam waits' }, [ivy, sam]);
    expect(r.prompt).toBe('watercolor, soft lighting, tall man, a garden at dusk');
    expect(r.model).toBe('nova');
    expect(r.loras).toEqual([{ name: 'wc.safetensors', weight: 0.7 }]);
    const sc = picRequest({ prompt: 'an old library', scene: true }, [ivy, sam]);
    expect(sc.prompt).toBe('watercolor, soft lighting, an old library, scenery, no humans');
    expect(sc.model).toBe('nova');
    // someone named with their own model keeps it
    const own = picRequest({ prompt: 'Sam smiles' }, [ivy, { name: 'Sam', look: cleanLook({ words: 'tall man', model: 'other' }) }]);
    expect(own.model).toBe('other');
    expect(own.loras).toBeUndefined();
    // no style: as before
    expect(picRequest({ prompt: 'an old library', scene: true }, [sam])).toEqual({ prompt: 'an old library, scenery, no humans', negative: expect.any(String), shape: 'portrait', who: [] });
    expect(moodPrompt(ivy.look, 'happy').prompt.startsWith('watercolor, soft lighting, green hair')).toBe(true);
  });
});

describe('the persona maker reads a reference picture and keeps its style', () => {
  const choices = { models: [{ id: 'nova', name: 'NovaAnime', style: 'anime' }], loras: [{ file: 'animeStyle_v2.safetensors' }, { file: 'broken.safetensors', why: 'too big' }] };
  const mkCtx = (extra = {}) => {
    const calls = [];
    return {
      calls,
      ask: async (q) => (calls.push(['ask', q]), q.startsWith('Change') ? 'Change it' : 'Add it'),
      userImage: (n) => (n === 1 ? 'data:image/jpeg;base64,AAAA' : null),
      userImagePath: (n) => (n === 1 ? 'ref.png' : null),
      creator: {
        imageChoices: () => choices,
        character: async (c, img, rep, ts) => (calls.push(['character', c, ts]), { name: c.data.name, lorebook: 0 }),
        edit: async (id, ch) => calls.push(['edit', id, ch]),
        persona: async (p) => (calls.push(['persona', p]), { updated: false }),
        find: () => null,
        list: () => [],
        read: () => ({ id: 'p_ivy', name: 'Ivy', character: true, card: { name: 'Ivy', description: 'A gardener.' } }),
      },
      ...extra,
    };
  };
  it('picture_settings reads the file as sent (not the smaller copy) and says what the phone has', async () => {
    const ctx = mkCtx();
    const read = [];
    const r = await runCreatorTool('picture_settings', {}, ctx, { imageBytes: async (p) => (read.push(p), png({ parameters: A1111 })) });
    expect(read).toEqual(['ref.png']);
    expect(r.result).toContain('Settings kept in ref.png (A1111/Forge)');
    expect(r.result).toContain('Prompt: masterpiece, best quality, anime screencap');
    expect(r.result).toContain('Model: animagineXL_v31 – not on this phone');
    expect(r.result).toContain('LoRA: animeStyle_v2 at 0.8 – on this phone as animeStyle_v2.safetensors');
    expect(r.result).toContain('This phone draws with: NovaAnime (nova, anime)');
    expect(r.result).toContain('keep in the look');
    expect(toolDefs({ creator: true }).some((t) => t.function.name === 'picture_settings')).toBe(true);
  });
  it('without settings: a model that saw the picture describes the style; one that cannot see asks a vision model', async () => {
    const seen = mkCtx({ vision: true });
    const a = await runCreatorTool('picture_settings', { image: 1 }, seen, { imageBytes: async () => png({}) });
    expect(a.result).toMatch(/keeps no drawing settings .*Look at it \(you were shown it in this chat\)/);
    const blind = mkCtx({ vision: false, describeImages: async (imgs, ask) => ({ model: 'Vis', text: `${imgs[0].url.slice(0, 15)} | ${ask.slice(0, 30)}` }) });
    const b = await runCreatorTool('picture_settings', {}, blind, { imageBytes: async () => png({}) });
    expect(b.result).toContain('Its art style, described by Vis');
    expect(b.result).toContain('data:image/jpeg | Describe only the art style');
    // a file it has not seen is shown to it
    const file = await runCreatorTool('picture_settings', { image_path: '/phone/Pictures/ref.jpg' }, mkCtx({ vision: true }), { imageBytes: async () => png({}), shrinkImage: async () => 'data:image/png;base64,QQ' });
    expect(file.images).toEqual([{ path: 'ref.jpg', url: 'data:image/png;base64,QQ' }]);
    await expect(runCreatorTool('picture_settings', { image: 3 }, mkCtx(), {})).rejects.toThrow('3 pictures');
  });
  it('save_character and edit_persona keep a look; a model or LoRA the phone lacks is refused with what it has', async () => {
    const ctx = mkCtx();
    await runCreatorTool('save_character', { card: { name: 'Ivy', description: 'A gardener.' }, look: { appearance: 'green hair', style: 'anime screencap, soft lighting', model: 'NovaAnime', loras: [{ file: 'animeStyle_v2', strength: 0.8 }] } }, ctx);
    expect(ctx.calls[0][1]).toContain('look (appearance, art style, model, LoRAs)');
    expect(ctx.calls[0][1]).toContain('Art style: anime screencap, soft lighting');
    expect(ctx.calls[1][2].look).toEqual({ words: 'green hair', style: 'anime screencap, soft lighting', model: 'nova', loras: [{ file: 'animeStyle_v2.safetensors', strength: 0.8 }] });
    await expect(runCreatorTool('save_character', { card: { name: 'Ivy', description: 'x' }, look: { model: 'animagineXL_v31' } }, mkCtx())).rejects.toThrow('No image model "animagineXL_v31" on this phone – it has: NovaAnime (nova)');
    await expect(runCreatorTool('save_character', { card: { name: 'Ivy', description: 'x' }, look: { loras: [{ file: 'broken' }] } }, mkCtx())).rejects.toThrow('No LoRA "broken" on this phone – it has: animeStyle_v2.safetensors');
    const ed = mkCtx();
    const r = await runCreatorTool('edit_persona', { persona: 'Ivy', look: { style: 'watercolor', model: '' } }, ed);
    expect(ed.calls.find((c) => c[0] === 'edit')[2].look).toEqual({ style: 'watercolor', model: '' });
    expect(r.result).toContain('look (art style, model)');
  });
  it("edit_persona sets a character's own expressions and draws their portraits after the user agrees (decision 443)", async () => {
    const ctx = mkCtx();
    const asked = [];
    ctx.creator.portraitPlan = (id, want, look) => (asked.push([id, want, look]), { moods: ['smug', 'happy'] });
    ctx.creator.drawPortraits = async (id, moods) => (ctx.calls.push(['draw', id, moods]), { drawn: ['smug'], error: 'out of memory' });
    const r = await runCreatorTool('edit_persona', { persona: 'Ivy', look: { expressions: [{ name: 'Smug!', draw: 'smirking, half-lidded eyes', cues: ['smirk', 'Smug'] }] }, draw_portraits: ['smug', 'happy'] }, ctx);
    expect(asked[0]).toEqual(['p_ivy', ['smug', 'happy'], { expressions: [{ name: 'smug', draw: 'smirking, half-lidded eyes', cues: ['smirk', 'smug'] }] }]);
    expect(ctx.calls[0][1]).toContain('look (own expressions), draw 2 portraits (smug, happy)');
    expect(ctx.calls[0][1]).toContain('Own expressions: smug');
    // the look is changed first, then they are drawn from it
    expect(ctx.calls.map((c) => c[0])).toEqual(['ask', 'edit', 'draw']);
    expect(r.result).toContain('Portraits: drew smug – stopped: out of memory.');
    // a mood it does not have, or no image model: refused before the user is asked
    const no = mkCtx();
    no.creator.portraitPlan = () => ({ error: 'No mood grumpy' });
    await expect(runCreatorTool('edit_persona', { persona: 'Ivy', draw_portraits: ['grumpy'] }, no)).rejects.toThrow('No mood grumpy');
    expect(no.calls).toEqual([]);
    await expect(runCreatorTool('edit_persona', { persona: 'Ivy', look: { expressions: [{ name: '?' }] } }, mkCtx())).rejects.toThrow('each needs a name');
  });
});
