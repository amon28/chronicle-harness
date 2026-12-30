import { describe, expect, it } from 'vitest';
import { GB, IMAGE_MODELS, TEXT_MODELS, deviceLine, fileName, fmtBytes, memoryWarning, mirrorUrl, modelIdOf, nativeTurns, picksFor, tempLines, textModelById, urlOf, whyNot } from '../../src/ondevice.js';
import { localModels } from '../../src/localllm.js';

// decision 292: on-device models
const phone = (gb, extra = {}) => ({ totalMem: gb * GB, availMem: gb * 0.4 * GB, abi: 'arm64-v8a', freeBytes: 40 * GB, soc: 'SM8550', ...extra });

describe('the catalogue', () => {
  it('every file is pinned to a commit, with its size and SHA-256', () => {
    // a model made of several files (the DiT models, decision 312): each file pinned and checked
    const files = [...TEXT_MODELS, ...IMAGE_MODELS].flatMap((m) => (m.files ? m.files.map((f) => ({ ...f, id: m.id })) : [m]));
    for (const m of files) {
      expect(urlOf(m)).toMatch(/^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[\w./-]+$/);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      // the small parts: tokenizers, Anima Turbo's picture decoder and T5 word table (decision 324), and a LoRA slot
      // build's layout file (decision 382)
      expect(m.size).toBeGreaterThan(m.local === 'lora_slots.json' ? 1000 : /tokenizer\.json$/.test(m.local) ? 1e6 : /^(dec\.bin|t5_embed_f16\.raw)$/.test(m.local) ? 20e6 : 100e6);
    }
    for (const m of [...TEXT_MODELS, ...IMAGE_MODELS]) {
      expect(m.files || m.sha256).toBeTruthy();
      expect(m.size).toBeGreaterThan(100e6);
      expect(fileName(m)).toMatch(/^[A-Za-z0-9._-]+$/);
    }
    // a DiT model's files under the names the engine expects, adding up to its size
    for (const m of IMAGE_MODELS.filter((x) => x.files && isDitFamily(familyOf(x)))) {
      // (decision 316: the DiT as safetensors or GGUF; Qwen Image and Krea also the vision part of their prompt reader)
      const names = m.files.map((f) => f.local).filter((n) => n !== 'llm_vision.gguf');
      expect(names.map((n) => n.replace(/^dit\.gguf$/, 'dit.safetensors')).sort()).toEqual(['dit.safetensors', 'llm.gguf', 'tokenizer.json', 'vae.safetensors']);
      expect(m.size).toBe(m.files.reduce((n, f) => n + f.size, 0));
    }
    expect(new Set([...TEXT_MODELS, ...IMAGE_MODELS].map((m) => m.id)).size).toBe(TEXT_MODELS.length + IMAGE_MODELS.length);
    expect(IMAGE_MODELS.every((m) => (m.unzip || m.files) && fileName(m) === m.id)).toBe(true);
    expect(TEXT_MODELS.every((m) => fileName(m).endsWith('.litertlm'))).toBe(true);
    // decision 294: Gemma 4's files carry a draft head; Qwen's LiteRT builds dropped theirs
    expect(TEXT_MODELS.filter((m) => m.draft).map((m) => m.id)).toEqual(['gemma-4-e2b', 'gemma-4-e4b', 'gemma-4-12b']);
  });
});

describe('for this phone', () => {
  it('picks fast / balanced / best from what the RAM holds', () => {
    expect(picksFor(phone(16)).map((p) => [p.tier, p.model.id])).toEqual([['Fast', 'qwen3.5-0.8b'], ['Balanced', 'gemma-4-e2b'], ['Best', 'gemma-4-12b']]);
    expect(picksFor(phone(7.6)).map((p) => p.model.id)).toEqual(['qwen3.5-0.8b', 'gemma-4-e2b', 'gemma-4-e4b']);
    expect(picksFor(phone(5.6)).map((p) => p.model.id)).toEqual(['qwen3.5-0.8b', 'qwen3-1.7b', 'gemma-4-e2b']);
    expect(picksFor(phone(3.6)).map((p) => p.model.id)).toEqual(['qwen3.5-0.8b']);
    expect(picksFor(phone(2))).toEqual([]);
  });
  it('says why a model does not suit the phone', () => {
    const e4b = textModelById('gemma-4-e4b');
    expect(whyNot(e4b, phone(11))).toBe('');
    expect(whyNot(e4b, phone(5.5))).toMatch(/needs about 7.5 GB of RAM – this phone has 5.5 GB/);
    expect(whyNot(e4b, phone(11, { freeBytes: 1 * GB }))).toMatch(/needs 3.4 GB free/);
    expect(whyNot(e4b, phone(11, { abi: 'x86_64' }))).toMatch(/64-bit ARM/);
    expect(memoryWarning(e4b, { availMem: 0.5 * GB })).toMatch(/Only 512 MB of memory is free/);
    expect(memoryWarning(e4b, { availMem: 4 * GB })).toBe('');
  });
  it('a readable device line and sizes', () => {
    expect(deviceLine(phone(7.6))).toBe('7.6 GB RAM · SM8550 · 40 GB free');
    expect(fmtBytes(486539264)).toBe('464 MB');
    expect(fmtBytes(3659530240)).toBe('3.4 GB');
  });
});

describe('what the phone model gets', () => {
  it('instructions, earlier turns, and the newest message on its own', () => {
    const t = nativeTurns([
      { role: 'system', content: 'You are Lia.' },
      { role: 'assistant', content: 'Hi! (greeting)' },
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'two' },
      { role: 'tool', content: 'result' },
      { role: 'user', content: [{ type: 'text', text: 'three' }] },
    ]);
    expect(t.system).toBe('You are Lia.\n\n[The chat opened with this message of yours:]\nHi! (greeting)'); // the opener is kept (decision 295)
    expect(t.history).toEqual([{ role: 'user', content: 'one' }, { role: 'assistant', content: 'two' }]);
    expect(t.prompt).toBe('result\n\nthree');
    expect(t.context).toBe('');
  });
  // decision 295: what changes every turn goes with the message, so the loaded conversation still matches
  it('per-turn context is not part of the instructions', () => {
    const turn = (sheet) => nativeTurns([{ role: 'system', content: 'Card.' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'system', content: `[Current scene]\n${sheet}` }, { role: 'user', content: 'c' }]);
    const one = turn('Location: mill');
    const two = turn('Location: river');
    expect(one.system).toBe(two.system);
    expect(one.context).toBe('[Current scene]\nLocation: mill');
    expect(two.context).toBe('[Current scene]\nLocation: river');
    expect(one.history).toEqual(two.history);
  });
  it('a begun reply (prefill, continue) answers the user message, not "Go on."', () => {
    const t = nativeTurns([{ role: 'system', content: 's' }, { role: 'user', content: 'hello' }, { role: 'assistant', content: '*She smiles*' }]);
    expect(t.prompt).toBe('hello');
    expect(t.history).toEqual([]);
    expect(t.context).toMatch(/go on from exactly where it stops[^]*\*She smiles\*/);
  });
  it('a long chat: the kept history starts at the same turn for several turns (stepped cut)', () => {
    const chat = [{ role: 'system', content: 's' }];
    const starts = [];
    for (let i = 0; i < 60; i++) {
      chat.push({ role: 'user', content: `q${i} ` + 'x'.repeat(200) });
      const t = nativeTurns(chat, 4096);
      starts.push(t.history[0]?.content.slice(0, 4));
      chat.push({ role: 'assistant', content: `a${i} ` + 'y'.repeat(600) });
    }
    // the first kept turn changes far less often than every turn once the chat is long
    const changes = starts.slice(15).filter((x, i, arr) => i && x !== arr[i - 1]).length;
    expect(changes).toBeLessThan(12);
    expect(starts.at(-1)).not.toBe('q0 x');
  });
  it('a huge card does not crowd out the chat', () => {
    const t = nativeTurns([{ role: 'system', content: 'c'.repeat(40000) }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }], 4096);
    expect(t.system.length).toBeLessThan(5000);
    expect(t.history).toHaveLength(2);
  });
  it('a long chat keeps the newest turns that fit', () => {
    const msgs = [{ role: 'system', content: 's' }];
    for (let i = 0; i < 40; i++) msgs.push({ role: 'user', content: `q${i} ` + 'x'.repeat(400) }, { role: 'assistant', content: `a${i} ` + 'y'.repeat(400) });
    msgs.push({ role: 'user', content: 'last' });
    const t = nativeTurns(msgs, 4096);
    expect(t.prompt).toBe('last');
    expect(t.history.length).toBeLessThan(80);
    expect(t.history[0].role).toBe('user');
    expect(t.history.at(-1).content).toMatch(/^a39 /);
  });
});

describe('the model list', () => {
  it('a downloaded text model is in it; the old in-browser one is gone (decision 298)', () => {
    const ids = localModels({ 'gemma-4-e2b': { at: 1 } }).map((m) => m.id);
    expect(ids).toEqual([modelIdOf(textModelById('gemma-4-e2b'))]);
    expect(localModels({}).map((m) => m.id)).toEqual([]);
    expect(textModelById('local:gemma-4-e2b').name).toBe('Gemma 4 E2B');
  });
});

import { familyOf, isDitFamily, nearestSteps, npuBuild, npuVariant, scheduleFor, scheduleFromText, schedulesFor, samplerWithSchedule, sidesFor, stepMenu, stepName, stepsFor, stepsForHeat } from '../../src/ondevice.js';

// decision 293: the image engine on the Snapdragon NPU, and the phone's heat
describe('the NPU', () => {
  // decision 312: Qualcomm's runtime ships in the app for the Snapdragon 8 Elite only (Hexagon V79)
  it('the NPU is offered where the app carries its runtime: the Snapdragon 8 Elite, which takes the 8gen2 builds', () => {
    expect(npuVariant({ soc: 'SM8750', abi: 'arm64-v8a' })).toBe('8gen2');
    expect(npuVariant({ soc: 'SM8750P' })).toBe('8gen2');
    expect(npuVariant({ soc: 'SM8550' })).toBe(null);
    expect(npuVariant({ soc: 'SM8475' })).toBe(null);
    expect(npuVariant({ soc: 'SM8750', abi: 'armeabi-v7a' })).toBe(null);
    expect(npuVariant({ soc: 'MT6989' })).toBe(null);
    expect(npuVariant({ soc: 'Tensor G4' })).toBe(null);
    expect(npuVariant({})).toBe(null);
  });
  it('every SD 1.5 model has a pinned, checked NPU build for the 8 Elite; SDXL and the DiT models are the NPU only', () => {
    const sd15 = IMAGE_MODELS.filter((m) => familyOf(m) === 'sd15');
    expect(sd15).toHaveLength(5);
    for (const m of sd15) {
      const b = npuBuild(m, { soc: 'SM8750' });
      expect(urlOf(b)).toMatch(/^https:\/\/huggingface\.co\/xororz\/sd-qnn\/resolve\/[0-9a-f]{40}\/\w+_qnn2\.28_8gen2\.zip$/);
      expect(b.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(b.unzip).toBe(true);
      expect(fileName(b)).toBe(`${m.id}-npu`);
      expect(npuBuild(m, { soc: 'SM8550' })).toBe(null);
    }
    expect(npuBuild(IMAGE_MODELS[0], { soc: 'MT6989' })).toBe(null);
    // the bigger models: SDXL (4) and Z-Image / FLUX.2 Klein, each only where the NPU runtime is
    expect(IMAGE_MODELS.filter((m) => familyOf(m) === 'sdxl').map((m) => m.id)).toEqual(['sdxl-illustrious', 'sdxl-illustrious-dmd2', 'sdxl-cyberrealistic', 'sdxl-cyberrealistic-dmd2']);
    expect(IMAGE_MODELS.filter((m) => m.files).map((m) => [m.id, familyOf(m), m.license])).toEqual([
      ['anima-turbo-11', 'animaturbo', 'CircleStone Labs Non-Commercial License'],
      ['anima-turbo-11-low', 'animaturbo', 'CircleStone Labs Non-Commercial License'],
      ['novaanime-v3-turbo-lora', 'animaturbo', 'CircleStone Labs Non-Commercial License'],
      ['dit-zimage-turbo', 'zimage', 'Apache-2.0'],
      ['dit-flux2-klein-4b', 'klein', 'Apache-2.0'],
      ['dit-flux2-klein-9b', 'klein', 'FLUX Non-Commercial License'],
      ['dit-flux3-klein', 'klein', 'FLUX Kommunity License'],
      ['dit-qwen-image-21', 'qwen21', 'Qwen Research License'],
      ['dit-qwen-image-21-turbo', 'qwen21', 'Qwen Research License'],
      ['dit-krea2-turbo', 'krea2turbo', 'Krea 2 Community License'],
    ]);
    // decision 316: every file pinned to a commit and checked; one folder per model, under the names the engine reads
    for (const m of IMAGE_MODELS.filter((x) => x.files && familyOf(x) !== 'animaturbo')) {
      for (const f of m.files) {
        expect(f.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.size).toBeGreaterThan(1e6);
      }
      const names = m.files.map((f) => f.local);
      expect(new Set(names).size).toBe(names.length);
      expect(names).toContain('llm.gguf');
      expect(names).toContain('vae.safetensors');
      expect(names).toContain('tokenizer.json');
      expect(names.filter((n) => /^dit\.(safetensors|gguf)$/.test(n))).toHaveLength(1);
    }
    // the ones whose prompt reader also looks at pictures carry its vision part
    for (const id of ['dit-qwen-image-21', 'dit-qwen-image-21-turbo', 'dit-krea2-turbo']) expect(IMAGE_MODELS.find((m) => m.id === id).files.map((f) => f.local)).toContain('llm_vision.gguf');
    const big = IMAGE_MODELS.filter((m) => m.npuOnly);
    const elite = { soc: 'SM8750', abi: 'arm64-v8a', totalMem: 12 * 1024 ** 3, freeBytes: 100 * 1024 ** 3 };
    for (const m of big) {
      expect(npuBuild(m, elite)).toBe(null); // no separate NPU build: they are one
      expect(whyNot(m, elite)).toBe('');
      expect(whyNot(m, { ...elite, soc: 'SM8550' })).toMatch(/Snapdragon 8 Elite only/);
    }
    // the sizes each makes: SD 1.5 up to 512 (1024 with its NPU build), SDXL 1024, the DiT models 512–1024
    expect(sidesFor(IMAGE_MODELS[0])).toEqual([512, 384, 256]);
    expect(sidesFor(IMAGE_MODELS[0], true)).toEqual([1024, 768, 512, 384, 256]);
    expect(sidesFor(big[0])).toEqual([1024]);
    expect(sidesFor(big.at(-1))).toEqual([1024, 768]) // local-dream makes no side under 512;
  });
  it('a hot phone makes images with fewer steps', () => {
    expect(stepsForHeat(20, { thermal: 0 })).toEqual({ steps: 20, note: '' });
    expect(stepsForHeat(30, { thermal: 3 }).steps).toBe(12);
    expect(stepsForHeat(20, { thermal: 5 }).steps).toBe(8);
    expect(stepsForHeat(20, null).steps).toBe(20);
    // decision 316 review: a DiT model keeps its own count on a hot phone (only the note says so)
    expect(stepsForHeat(20, { thermal: 3 }, 20)).toEqual({ steps: 20, note: '' });
    expect(stepsForHeat(20, { thermal: 4 }, 20).steps).toBe(20);
    expect(stepsForHeat(20, { thermal: 4 }, 20).note).toMatch(/cool down/);
    expect(stepsForHeat(30, { thermal: 4 }, 16).steps).toBe(16);
    expect(stepsForHeat(8, { thermal: 4 }, 8)).toMatchObject({ steps: 8 });
    expect(stepsForHeat(8, { thermal: 4 }).note).not.toMatch(/needs its steps/); // an 8-step model is not cut: only the heat is said
  });
});

// decision 296: GGUF models on llama.cpp
import { GGUF_MODELS, allTextModels, customFromHf, ggufFiles, llamaMessages, moeShare, quantOf, ramFor, searchGguf, setCustomModels, streamsHere, suggestedFile } from '../../src/ondevice.js';
describe('GGUF models', () => {
  it('each catalogue entry is pinned: a commit, a size and a SHA-256, a .gguf file of its own name', () => {
    for (const m of GGUF_MODELS) {
      expect(m.engine).toBe('llama');
      expect(m.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.size).toBeGreaterThan(5e8);
      expect(m.file).toBe(`${m.id}.gguf`);
      expect(m.file).toMatch(/^[A-Za-z0-9._-]{1,160}$/);
      expect(urlOf(m)).toBe(`https://huggingface.co/${m.repo}/resolve/${m.commit}/${m.path}`);
    }
    expect(GGUF_MODELS.filter((m) => m.mtp).map((m) => m.id)).toEqual(['qwen3.5-2b-mtp', 'qwen3.5-9b-mtp']);
  });
  it('names the quant in a file name', () => {
    expect(quantOf('Qwen3.5-2B-Q4_0.gguf')).toBe('Q4_0');
    expect(quantOf('K2-Horizon-4B-Q4_K_M.gguf')).toBe('Q4_K_M');
    expect(quantOf('Qwen3.5-9B-UD-Q4_K_XL.gguf')).toBe('UD-Q4_K_XL');
    expect(quantOf('model-IQ4_NL.gguf')).toBe('IQ4_NL');
    // decision 429: the file's own (the last), not a Q4_0 in the model's name
    expect(quantOf('Huihui-gemma-4-E2B-it-qat-q4_0-unquantized-abliterated-Q4_K.gguf')).toBe('Q4_K');
    // one added before says its own too
    setCustomModels([{ id: 'hf-0123456789ab', engine: 'llama', name: 'Huihui', repo: 'huihui-ai/x-GGUF', path: 'x-qat-q4_0-abliterated-Q4_K.gguf', desc: 'huihui-ai/x-GGUF · Q4_0', params: 'Q4_0', size: 3e9, sha256: '0123456789ab' + 'a'.repeat(52), commit: 'e'.repeat(40) }]);
    expect(allTextModels().find((m) => m.id === 'hf-0123456789ab')).toMatchObject({ params: 'Q4_K', desc: 'huihui-ai/x-GGUF · Q4_K' });
    setCustomModels([]);
    expect(quantOf('model.gguf')).toBe('');
  });
  it('searches Hugging Face for GGUF repos, and refuses odd names', async () => {
    let asked = '';
    const f = async (u) => ((asked = u), { ok: true, json: async () => [{ id: 'unsloth/Qwen3.5-2B-GGUF', downloads: 5 }, { id: '../etc', downloads: 1 }] });
    const r = await searchGguf('qwen 3.5', f);
    expect(asked).toContain('filter=gguf');
    expect(asked).toContain('search=qwen%203.5');
    expect(r).toEqual([{ repo: 'unsloth/Qwen3.5-2B-GGUF', downloads: 5, likes: 0 }]);
    await expect(ggufFiles('../x', f)).rejects.toThrow(/not a Hugging Face model/);
  });
  it("lists a repo's GGUFs pinned to its commit, without a split one that misses a part", async () => {
    const sha = 'a'.repeat(64);
    const f = async () => ({
      ok: true,
      json: async () => ({
        sha: 'b'.repeat(40),
        cardData: { license: 'apache-2.0' },
        gguf: { architecture: 'qwen35' },
        siblings: [
          { rfilename: 'm-Q8_0.gguf', lfs: { sha256: sha, size: 2e9 } },
          { rfilename: 'm-Q4_0.gguf', lfs: { sha256: 'c'.repeat(64), size: 1e9 } },
          { rfilename: 'mmproj-F16.gguf', lfs: { sha256: sha, size: 5e8 } },
          { rfilename: 'big-Q4_K_M-00001-of-00002.gguf', lfs: { sha256: sha, size: 5e9 } },
          { rfilename: 'README.md', size: 100 },
        ],
      }),
    });
    const info = await ggufFiles('unsloth/Qwen3.5-2B-GGUF', f);
    expect(info).toMatchObject({ commit: 'b'.repeat(40), license: 'apache-2.0', arch: 'qwen35' });
    // decision 544: the vision file is listed (it goes with the repo's models), never suggested as the model
    expect(info.files.map((x) => x.path)).toEqual(['mmproj-F16.gguf', 'm-Q4_0.gguf', 'm-Q8_0.gguf']);
    expect(suggestedFile(info.files, { totalMem: 8 * 1024 ** 3 }).quant).toBe('Q4_0');
    // a phone too small for any: the smallest still offered
    expect(suggestedFile(info.files, { totalMem: 1 * 1024 ** 3 }).path).toBe('m-Q4_0.gguf');
    const m = customFromHf(info, info.files.find((f) => f.path === 'm-Q4_0.gguf'));
    expect(m).toMatchObject({ id: 'hf-cccccccccccc', file: 'hf-cccccccccccc.gguf', engine: 'llama', custom: true, commit: 'b'.repeat(40), minRam: ramFor(1e9) });
    // an entry from settings (imported, synced) is checked: its file name comes from its id, its room is clamped
    setCustomModels([{ ...m, file: 'qwen3.5-2b-mtp.gguf', ctx: 1e9 }, { ...m, id: 'hf-dddddddddddd' }, { ...m, repo: 'x/..' }, { ...m, path: '../m.gguf' }]);
    expect(allTextModels().filter((x) => x.custom)).toMatchObject([{ id: 'hf-cccccccccccc', file: 'hf-cccccccccccc.gguf', ctx: 4096 }]);
    expect(customFromHf({ ...info, repo: 'a/smtp-tools', ctxTrain: 2048 }, info.files[1])).toMatchObject({ mtp: false, ctx: 2048 });
    expect(customFromHf({ ...info, repo: 'a/Qwen-MTP-GGUF' }, info.files[1]).mtp).toBe(true);
    setCustomModels([m, { id: '../bad', engine: 'llama', sha256: sha, size: 1 }]);
    expect(allTextModels().filter((x) => x.custom).map((x) => x.id)).toEqual(['hf-cccccccccccc']);
    expect(textModelById('local:hf-cccccccccccc')?.path).toBe('m-Q4_0.gguf');
    setCustomModels([]);
  });
  it('a mixture of experts bigger than the RAM runs from storage (decision 436)', () => {
    const GB = 1024 ** 3;
    expect(moeShare({ repo: 'unsloth/Qwen3-30B-A3B-Instruct-2507-GGUF' }, 'Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf')).toBeCloseTo(0.1);
    expect(moeShare({ repo: 'x/Qwen3.5-35B-A3B-GGUF' })).toBeCloseTo(3 / 35);
    expect(moeShare({ repo: 'allenai/OLMoE-1B-7B-0125-Instruct-GGUF', arch: 'olmoe' })).toBe(0.25); // active first: by its architecture
    expect(moeShare({ repo: 'x/gpt-oss-20b-GGUF', arch: 'gpt-oss' })).toBe(0.25);
    expect(moeShare({ repo: 'unsloth/Qwen3-8B-GGUF', arch: 'qwen3' })).toBe(0);
    expect(moeShare({ repo: 'x/Model-3B-A30B-GGUF' })).toBe(0); // "active" above the total: not a name of that kind
    // an 18.6 GB Qwen3-30B-A3B: 24 GB of RAM read whole, 10 GB from storage (7 for it, 3 for Android – decision 437)
    const size = 18.6 * GB;
    expect(ramFor(size)).toBe(24);
    expect(ramFor(size, 0.1)).toBe(10);
    expect(ramFor(1e9, 0.5)).toBe(ramFor(1e9)); // never more than the file read whole
    const sha = 'e'.repeat(64);
    const info = { repo: 'unsloth/Qwen3-30B-A3B-GGUF', commit: 'b'.repeat(40), arch: 'qwen3moe', files: [] };
    const f = { path: 'Qwen3-30B-A3B-Q4_K_M.gguf', size, sha256: sha, quant: 'Q4_K_M' };
    const m = customFromHf(info, f);
    expect(m).toMatchObject({ moe: true, minRam: 10 });
    const phone = { totalMem: 11.2 * GB, abi: 'arm64-v8a', freeBytes: 100 * GB };
    expect(whyNot(m, phone)).toBe('');
    expect(streamsHere(m, phone)).toBe(true);
    expect(streamsHere(m, { ...phone, totalMem: 8 * GB })).toBe(false); // too small even so: whyNot says it
    expect(whyNot(m, { ...phone, totalMem: 8 * GB })).toMatch(/needs about 10 GB/);
    expect(streamsHere(m, { ...phone, totalMem: 32 * GB })).toBe(false); // it fits whole
    expect(suggestedFile([f], phone, info)).toBe(f);
    // one added before decision 436 (minRam from its whole size, no mark): worked out again from its name
    setCustomModels([{ ...m, minRam: 24, moe: undefined }]);
    expect(allTextModels().find((x) => x.id === m.id)).toMatchObject({ moe: true, minRam: 10 });
    setCustomModels([]);
  });
  it('a gated repo says so', async () => {
    await expect(ggufFiles('meta/llama', async () => ({ ok: false, status: 401 }))).rejects.toThrow(/sign-in/);
  });
  it('shapes the chat for llama.cpp: one system message, notes in the user turn, long chats cut in steps', () => {
    const msgs = [{ role: 'system', content: 'A' }, { role: 'system', content: 'B' }, { role: 'user', content: 'hi' }, { role: 'user', content: 'there' }, { role: 'assistant', content: '' }];
    expect(llamaMessages(msgs)).toEqual([{ role: 'system', content: 'A\n\nB' }, { role: 'user', content: 'hi\n\nthere' }]);
    const long = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `t${i} ` + 'x'.repeat(400) }));
    const a = llamaMessages([{ role: 'system', content: 'S' }, ...long], 4096, 512);
    expect(a[0]).toEqual({ role: 'system', content: 'S' });
    expect(a[1].role).toBe('user');
    expect(a.at(-1).content).toContain('t59');
    const size = a.reduce((n, m) => n + m.content.length, 0);
    expect(size).toBeLessThan((4096 - 512) * 3); // room left for the answer
    // a few more turns (about 1,600 characters): the start stays where it was (the engine's memory still matches)
    const more = [{ role: 'assistant', content: 'y'.repeat(800) }, { role: 'user', content: 'z'.repeat(800) }];
    const b = llamaMessages([{ role: 'system', content: 'S' }, ...long, ...more], 4096, 512);
    expect(b[1]).toEqual(a[1]);
    expect(b.at(-1).content).toBe('z'.repeat(800));
    // less room asked for: less of the chat
    expect(llamaMessages([{ role: 'system', content: 'S' }, ...long], 4096, 512, 0.6).length).toBeLessThan(a.length);
  });
  it('a huge card or long notes never crowd out the newest message or the room for the answer', () => {
    const fits = (out, maxOut) => out.reduce((n, m) => n + m.content.length, 0) + maxOut * 3 <= 4096 * 3;
    // a card far over half the room, and a long answer asked for
    const card = { role: 'system', content: 'C'.repeat(20000) };
    const a = llamaMessages([card, { role: 'user', content: 'hello there' }], 4096, 2048);
    expect(fits(a, 2048)).toBe(true);
    expect(a.at(-1)).toEqual({ role: 'user', content: 'hello there' });
    // the scene sheet and recalled moments after the newest message: trimmed, the message kept whole
    const notes = [{ role: 'system', content: 'N'.repeat(9000) }, { role: 'system', content: 'M'.repeat(3000) }];
    const b = llamaMessages([card, { role: 'user', content: 'what now?' }, ...notes], 4096, 2048);
    expect(fits(b, 2048)).toBe(true);
    expect(b.at(-1).content.startsWith('what now?\n\n[Note: NNN')).toBe(true);
    // one huge message: its end (with the notes) is kept, inside the room
    const c = llamaMessages([{ role: 'user', content: 'q'.repeat(30000) + 'END' }, notes[0]], 4096, 1024);
    expect(fits(c, 1024)).toBe(true);
    expect(c.at(-1).content).toMatch(/qEND\n\n\[Note: N+\]$/);
    // a squeeze (after a "too long") asks for less again
    const d = llamaMessages([card, { role: 'user', content: 'hello there' }], 4096, 2048, 0.6);
    expect(d[0].content.length).toBeLessThan(a[0].content.length);
  });
});

describe('decision 315: sizes of one\'s own, editing with pictures, how often the picture shows', async () => {
  const { customDims, strideFor, clampStrength, editsWithPictures, IMAGE_MODELS } = await import('../../src/ondevice.js');
  const by = (f) => IMAGE_MODELS.find((m) => (m.family || 'sd15') === f);
  it('fits a size to each engine', () => {
    expect(customDims(by('klein'), 1000, 1500)).toEqual({ width: 1024, height: 1472 });
    expect(customDims(by('klein'), 300, 4000)).toEqual({ width: 512, height: 2048 });
    expect(customDims(by('sd15'), 700, 300)).toEqual({ width: 512, height: 320 });
    // SDXL: the longer side is 1024, the other in proportion, in steps of 8
    expect(customDims(by('sdxl'), 1536, 1024)).toEqual({ width: 1024, height: 680 });
    expect(customDims(by('sdxl'), 900, 1600)).toEqual({ width: 568, height: 1024 }); // 900 → 896 first
    expect(customDims(by('sdxl'), 800, 800)).toEqual({ width: 1024, height: 1024 });
  });
  it('turns the choice of how often into a stride', () => {
    expect(strideFor('q', 20)).toBe(5);
    expect(strideFor('q', 4)).toBe(1);
    expect(strideFor('2', 20)).toBe(2);
    expect(strideFor('off', 20)).toBe(0);
  });
  it('lets an editing model change up to 1, the others up to 0.95', () => {
    expect(clampStrength(1)).toBe(0.95);
    expect(clampStrength(1, 1)).toBe(1);
    expect(editsWithPictures(by('klein'))).toBe(true);
    expect(editsWithPictures(by('zimage'))).toBe(false);
    expect(editsWithPictures(by('sd15'))).toBe(false);
  });
});

// decision 317: UltraFix
import { ULTRAFIX_PROMPT, ultrafixSettings, ultrafixStrength, ultrafixWhyNot, ultrafixable } from '../../src/ondevice.js';
describe('UltraFix', () => {
  it('settings: 10 steps and 4 changing by default, the change 1 to the steps (at most 10)', () => {
    expect(ultrafixSettings()).toEqual({ steps: 10, change: 4, quality: true });
    expect(ultrafixSettings({ steps: 3, change: 8 })).toEqual({ steps: 3, change: 3, quality: true });
    expect(ultrafixSettings({ steps: 99, change: 15, quality: false })).toEqual({ steps: 20, change: 10, quality: false });
    expect(ultrafixSettings({ steps: 10, change: 0 }).change).toBe(1); // the engine runs one at least
  });
  it('strength: the engine then runs exactly that many steps (its start is floor(steps × (1 − strength)))', () => {
    for (const steps of [1, 6, 10, 12, 20])
      for (let change = 1; change <= steps; change++) {
        const s = ultrafixStrength(change, steps);
        expect(steps - Math.floor(steps * (1 - s))).toBe(change);
      }
    expect(ultrafixStrength(0, 10)).toBe(0);
    expect(ultrafixStrength(4, 0)).toBe(0);
  });
  it('which models and pictures: the fast SDXL builds (CFG 1), as local-dream offers it; the engine\'s size rules', () => {
    expect(IMAGE_MODELS.filter(ultrafixable).map((m) => m.id)).toEqual(['sdxl-illustrious-dmd2', 'sdxl-cyberrealistic-dmd2']);
    expect(ultrafixable({})).toBe(false);
    expect(ultrafixable({ family: 'sdxl' })).toBe(false);
    expect(ultrafixWhyNot({ kind: 'sdxl', width: 4096, height: 3072 })).toBe('');
    expect(ultrafixWhyNot({ kind: 'sdxl', width: 1024, height: 768 })).toMatch(/at least 1024/);
    expect(ultrafixWhyNot({ kind: 'sdxl', width: 2050, height: 2048 })).toMatch(/multiples of 8/);
    expect(ultrafixWhyNot({ kind: 'sdxl', width: 9000, height: 2048 })).toMatch(/8192/);
    expect(ultrafixWhyNot({ kind: 'sd15', width: 2048, height: 2048 })).toMatch(/fast SDXL/);
    expect(ULTRAFIX_PROMPT).toBe('masterpiece, best quality, 4k resolution');
  });
});

import { cutFrom1024, ownId, ownKind, ownModel } from '../../src/ondevice.js';

describe('own image models (decision 318)', () => {
  it('names a folder plainly', () => {
    expect(ownId('My  Anime/Model!', 36 ** 3)).toBe('own-my-anime-model-1000');
    expect(ownId('', 1)).toBe('own-model-1');
    expect(ownId('***', 1)).toBe('own-model-1');
    expect(ownId('x'.repeat(80), 1).length).toBeLessThanOrEqual('own-'.length + 40 + 2);
  });
  // the parts local-dream's engine needs (main.cpp): an incomplete one is refused with what is missing
  const SD15 = ['tokenizer.json', 'clip_v2.mnn', 'pos_emb.bin', 'token_emb.bin'];
  const XL = ['tokenizer.json', 'clip.mnn', 'clip_2.mnn', 'pos_emb.bin', 'token_emb.bin', 'pos_emb_2.bin', 'token_emb_2.bin'];
  const ANIMA = ['tokenizer.json', 'tokenizer_t5.json', 'clip.bin', 'unet_part1.bin', 'unet_part2.bin', 'vae_decoder.bin', 'token_emb.bin'];
  it('knows a converted SD 1.5 model (CPU) from its unet.mnn', () => {
    expect(ownKind(['finished', 'unet.mnn', 'vae_decoder.mnn', ...SD15])).toEqual({ family: 'sd15', native: 'sd15cpu', sides: [512, 384, 256] });
    expect(ownKind(['unet.mnn', 'vae_decoder.mnn', 'tokenizer.json']).why).toBe('it is not a complete SD 1.5 model (clip_v2.mnn, pos_emb.bin, token_emb.bin missing)');
  });
  it('knows an NPU SD 1.5 zip and its square sizes, not its other shapes', () => {
    expect(ownKind(['unet.bin', 'vae_decoder.bin', ...SD15])).toEqual({ family: 'sd15', native: 'sd15npu', sides: [512], npuOnly: true });
    expect(ownKind(['unet.bin', 'vae_decoder.bin', ...SD15, '768x768.patch', '1024.patch', '768x512.patch']).sides).toEqual([1024, 768, 512]);
    expect(ownKind(['unet.bin', 'vae_decoder.mnn', ...SD15]).why).toMatch(/vae_decoder\.bin missing/);
  });
  it('carries a v-prediction marker', () => {
    expect(ownKind(['V_PRED', 'unet.mnn', 'vae_decoder.mnn', ...SD15]).vPred).toBe(true);
    expect(ownKind(['unet.mnn', 'vae_decoder.mnn', ...SD15]).vPred).toBeUndefined();
  });
  it('knows SDXL on the NPU and on MNN', () => {
    expect(ownKind(['SDXL', 'unet.bin', 'vae_decoder.bin', ...XL])).toMatchObject({ family: 'sdxl', native: 'sdxl', npuOnly: true });
    expect(ownKind(['SDXL', 'unet.mnn', 'vae_decoder.mnn', ...XL])).toEqual({ family: 'sdxl', native: 'sdxlmnn', sides: [1024] });
    expect(ownKind(['SDXL']).why).toMatch(/no unet/);
    expect(ownKind(['SDXL', 'unet.bin', 'vae_decoder.bin', ...XL.slice(0, 3)]).why).toMatch(/SDXL model \(pos_emb\.bin, token_emb\.bin, pos_emb_2\.bin, token_emb_2\.bin missing/);
  });
  it('knows Anima, and an incomplete one', () => {
    expect(ownKind(['ANIMA', ...ANIMA])).toMatchObject({ family: 'anima', sides: [1024], npuOnly: true });
    expect(ownKind(['unet_part1.bin']).why).toMatch(/Anima/);
    expect(ownKind(ANIMA.filter((f) => f !== 'unet_part2.bin')).why).toMatch(/unet_part2\.bin missing/);
  });
  it('knows the DiT markers and their files', () => {
    const DIT = ['llm.gguf', 'vae.safetensors'];
    expect(ownKind(['ZIMAGE', 'dit.gguf', ...DIT])).toMatchObject({ family: 'zimage', native: 'zimage' });
    expect(ownKind(['KLEIN', ...DIT]).why).toMatch(/dit\.safetensors or dit\.gguf missing/);
    expect(ownKind(['ZIMAGE', 'dit.gguf']).why).toMatch(/llm\.gguf, vae\.safetensors missing/);
    expect(ownKind(['QWEN_IMAGE_2_1', 'dit.gguf', ...DIT]).why).toMatch(/llm_vision/);
    expect(ownKind(['KREA_2_TURBO', 'dit.safetensors', 'llm_vision.gguf', ...DIT])).toMatchObject({ family: 'krea2turbo' });
  });
  it('knows an Anima Turbo build made at home, and an incomplete one (decision 352)', () => {
    const TURBO = ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'];
    expect(ownKind(TURBO)).toEqual({ family: 'animaturbo', native: 'animaturbo', sides: [768, 512], npuOnly: true });
    // the fp16 Qwen table does as well
    expect(ownKind(TURBO.map((f) => (f === 'qwen_embed_q8.raw' ? 'qwen_embed_f16.raw' : f))).family).toBe('animaturbo');
    expect(ownKind(TURBO.filter((f) => f !== 'part2.bin' && f !== 'qwen_embed_q8.raw')).why).toBe('it is not a complete Anima Turbo model (part2.bin, qwen_embed_q8.raw or qwen_embed_f16.raw missing)');
    expect(ownKind(TURBO.filter((f) => f !== 'text.bin')).why).toBe('it is not a complete Anima Turbo model (text.bin missing)');
    // part0.bin alone is not taken for one
    expect(ownKind(['part0.bin']).why).toMatch(/none of the files/);
    const m = ownModel({ id: 'own-nova-1', name: 'NovaAnime v3 · 8 Elite', family: 'animaturbo', native: 'animaturbo', sides: [768, 512], npuOnly: true, from: 'zip', bytes: 9 });
    expect(m).toMatchObject({ family: 'animaturbo', own: 'animaturbo', file: 'own-nova-1', params: 'Anima Turbo', npuOnly: true, sides: [768, 512], defaults: { steps: 8, cfg: 1, sampler: 'euler' }, stepChoices: [24, 20, 16, 12, 10, 8, 6, 4] });
    expect(m.desc).toBe('Your own Anima Turbo model, from a zip (NPU)');
  });
  it('refuses a folder with no model in it', () => {
    expect(ownKind(['readme.txt']).why).toMatch(/none of the files/);
    expect(ownKind().why).toBeTruthy();
  });
  it('makes an app model from a kept entry', () => {
    const m = ownModel({ id: 'own-a-1', name: 'A', family: 'sd15', native: 'sd15cpu', from: 'convert', clipSkip: 2, loras: 2, bytes: 5, sides: [512] });
    expect(m).toMatchObject({ id: 'own-a-1', file: 'own-a-1', own: 'sd15cpu', unzip: true, size: 5, params: 'SD 1.5', npuOnly: false, style: 'anime' });
    expect(m.desc).toMatch(/converted here · CLIP skip 2 · 2 LoRAs \(GPU\/CPU\)/);
    expect(ownModel({ id: 'z', name: 'Z', family: 'zimage', native: 'zimage', npuOnly: true }).defaults).toEqual({ cfg: 1 });
    const an = ownModel({ id: 'n', name: 'N', family: 'anima', native: 'anima', from: 'zip' });
    expect(an).toMatchObject({ lowram: true, seqDit: false, params: 'Anima' });
    expect(an.desc).toMatch(/from a zip \(NPU\)/);
  });
  it('cuts SDXL and Anima from 1024', () => {
    expect(cutFrom1024('sdxl')).toBe(true);
    expect(cutFrom1024('anima')).toBe(true);
    expect(cutFrom1024('sd15')).toBe(false);
  });
});

describe('Anima in the list (decision 319)', () => {
  const animas = IMAGE_MODELS.filter((m) => m.family === 'anima');
  it('lists CircleStone\'s Anima and eight fine-tunes, pinned to one commit, with their sizes and SHA-256', () => {
    expect(animas.map((m) => m.id)).toContain('anima-base-turbo');
    expect(animas).toHaveLength(9);
    for (const m of animas) {
      expect(m).toMatchObject({ repo: 'xororz/anima-qnn', commit: '69016e97f681a6de9aa34e55222c2ba697b7ec8e', unzip: true, npuOnly: true, sides: [1024], license: 'CircleStone Labs Non-Commercial License' });
      expect(m.path).toMatch(/_qnn2\.28_8gen3\.zip$/);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.size).toBeGreaterThan(4e9);
    }
    expect(new Set(animas.map((m) => m.sha256)).size).toBe(9);
  });
  it('takes the zips\' own settings: Euler, 10 steps, CFG 1, cut from 1024', () => {
    for (const m of animas) expect(m.defaults).toEqual({ steps: 10, cfg: 1, sampler: 'euler' });
    expect(cutFrom1024('anima')).toBe(true);
  });
});

import { samplerFor, spaceNeeded } from '../../src/ondevice.js';

describe('Anima review fixes (decision 319 review)', () => {
  const anima = IMAGE_MODELS.find((m) => m.id === 'anima-base-turbo');
  it('a zip needs room for itself and what it unpacks to', () => {
    expect(anima.unpacked).toBeGreaterThan(anima.size);
    expect(spaceNeeded(anima)).toBe(anima.size + 5734000000);
    const sdxl = IMAGE_MODELS.find((m) => m.id === 'sdxl-illustrious');
    expect(spaceNeeded(sdxl)).toBe(sdxl.size * 2);
    // warned before a download the phone would refuse: 9.5 GB free is not enough for 4.0 GB + 5.3 GB
    const phone = { abi: 'arm64-v8a', soc: 'SM8750', totalMem: 15 * GB, freeBytes: 9.5e9 };
    expect(whyNot(anima, phone)).toMatch(/needs 9\.3 GB free/);
    expect(whyNot(anima, { ...phone, freeBytes: 11e9 })).toBe('');
  });
  it('is for the 8 Elite NPU only, and needs about 10 GB of RAM', () => {
    expect(anima.minRam).toBe(10);
    expect(whyNot(anima, { abi: 'arm64-v8a', soc: 'SM8550', totalMem: 15 * GB, freeBytes: 50e9 })).toMatch(/NPU of a Snapdragon 8 Elite/);
    expect(whyNot(anima, { abi: 'arm64-v8a', soc: 'SM8750', totalMem: 7.5 * GB, freeBytes: 50e9 })).toMatch(/needs about 10 GB of RAM/);
  });
  it('gives Anima Euler or Euler a, as its engine knows', () => {
    expect(samplerFor('anima', 'euler')).toBe('euler');
    for (const s of ['dpm', 'dpm_karras', 'dpm_sde', 'lcm', 'euler_a', undefined]) expect(samplerFor('anima', s)).toBe('euler_a');
    expect(samplerFor('sdxl', 'lcm')).toBe('lcm');
    expect(samplerFor('sd15', 'nonsense')).toBe('dpm');
  });
});

describe('the download mirror (decision 321)', () => {
  const sha = 'c9e21f7bd437581502088af62cdd0eb3c15c51d317a81e60ee2207b6f664b942';
  const url = 'https://huggingface.co/xororz/anima-qnn/resolve/abc/a.zip';
  it('hf-mirror.com only for a file with a checksum, and only for Hugging Face links', () => {
    expect(mirrorUrl(url, sha, 'hf-mirror')).toBe('https://hf-mirror.com/xororz/anima-qnn/resolve/abc/a.zip');
    expect(mirrorUrl(url, sha, 'hf')).toBe(url);
    expect(mirrorUrl(url, sha, undefined)).toBe(url);
    expect(mirrorUrl(url, '', 'hf-mirror')).toBe(url);
    expect(mirrorUrl(url, 'abc', 'hf-mirror')).toBe(url);
    expect(mirrorUrl(url, sha.toUpperCase(), 'hf-mirror')).toBe(url);
    expect(mirrorUrl('https://example.com/huggingface.co/a', sha, 'hf-mirror')).toBe('https://example.com/huggingface.co/a');
  });
  it('the cleaner says what it found, by kind', () => {
    const MB = 1024 ** 2;
    expect(tempLines([{ kind: 'download', bytes: 3 * MB }, { kind: 'download', bytes: 2 * MB }, { kind: 'unpack', bytes: MB }, { kind: 'odd', bytes: MB }])).toEqual([
      '2 downloads that did not finish (5 MB) – they start again from nothing',
      '1 model left half unpacked (1 MB)',
      '1 file left half copied (1 MB)',
    ]);
    expect(tempLines([])).toEqual([]);
  });
});

import { imageDims as dimsFor, startsFromPictures } from '../../src/ondevice.js';
describe('Anima Turbo v1.1 (decision 324)', () => {
  const turbo = IMAGE_MODELS.filter((m) => m.family === 'animaturbo' && m.id.startsWith('anima-turbo-'));
  it('lists the standard and the low-memory build, pinned and NPU-only', () => {
    expect(turbo.map((m) => m.id)).toEqual(['anima-turbo-11', 'anima-turbo-11-low']);
    for (const m of turbo) {
      expect(m.npuOnly).toBe(true);
      expect(m.defaults).toEqual({ steps: 8, cfg: 1, sampler: 'euler' });
      expect(m.license).toMatch(/CircleStone/);
      const names = m.files.map((f) => f.local || f.name || f.path);
      expect(m.files).toHaveLength(10);
      expect(new Set(names).size).toBe(10);
      for (const f of m.files) {
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(urlOf(f)).toContain('sebekblessing/anima-qnn-8elite/resolve/7a0dba3033da916480ffc0d7865c4302630a59e3/');
      }
      expect(m.size).toBe(m.files.reduce((n, f) => n + f.size, 0));
    }
    expect(Math.round(turbo[0].size / 1e7)).toBe(431);
    expect(Math.round(turbo[1].size / 1e7)).toBe(366);
  });
  it('makes its six sizes only', () => {
    const m = turbo[0];
    expect(dimsFor('square', 512, m)).toEqual({ width: 512, height: 512 });
    expect(dimsFor('portrait', 512, m)).toEqual({ width: 384, height: 672 });
    expect(dimsFor('landscape', 768, m)).toEqual({ width: 1024, height: 576 });
    // a side it has no class for: the nearest it holds (decision 357; was the 512 class)
    expect(dimsFor('portrait', 1024, m)).toEqual({ width: 576, height: 1024 });
    expect(dimsFor('square', 1024, m)).toEqual({ width: 768, height: 768 });
    expect(dimsFor('portrait', 333, m)).toEqual({ width: 384, height: 672 });
    expect(sidesFor(m)).toEqual([768, 512]);
  });
  it('makes 1024 × 1024 when a build of one\'s own holds it (decision 357)', async () => {
    const { ownKind, ownModel, customDims, turboSides, nearestTurbo, TURBO_SIZES } = await import('../../src/ondevice.js');
    const TURBO = ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'text.bin', 'dec.bin', 'qwen_embed_q8.raw', 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'];
    const seven = [...TURBO_SIZES, '1024x1024'];
    const k = ownKind(TURBO, seven);
    expect(k).toEqual({ family: 'animaturbo', native: 'animaturbo', sides: [1024, 768, 512], npuOnly: true, sizes: seven });
    const m = ownModel({ id: 'own-nova-2', name: 'NovaAnime 1024', ...k, from: 'zip' });
    expect(m.sizes).toEqual(seven);
    expect(sidesFor(m)).toEqual([1024, 768, 512]);
    expect(dimsFor('square', 1024, m)).toEqual({ width: 1024, height: 1024 });
    // no 896 × 1152 in it: a portrait at 1024 is its largest portrait
    expect(dimsFor('portrait', 1024, m)).toEqual({ width: 576, height: 1024 });
    expect(dimsFor('landscape', 1024, m)).toEqual({ width: 1024, height: 576 });
    expect(dimsFor('square', 768, m)).toEqual({ width: 768, height: 768 });
    expect(customDims(m, 1000, 1000)).toEqual({ width: 1024, height: 1024 });
    expect(customDims(m, 800, 800)).toEqual({ width: 768, height: 768 });
    // with the tall and wide 1024 class too
    const nine = ownModel({ id: 'own-nova-3', name: 'n', ...ownKind(TURBO, [...seven, '896x1152', '1152x896']), from: 'zip' });
    expect(dimsFor('portrait', 1024, nine)).toEqual({ width: 896, height: 1152 });
    expect(dimsFor('landscape', 1024, nine)).toEqual({ width: 1152, height: 896 });
    expect(dimsFor('portrait', 768, nine)).toEqual({ width: 576, height: 1024 });
    // nothing read, or junk: the six, as before
    expect(ownKind(TURBO, [])).toEqual({ family: 'animaturbo', native: 'animaturbo', sides: [768, 512], npuOnly: true });
    expect(ownKind(TURBO, ['../x', 'big'])).toEqual({ family: 'animaturbo', native: 'animaturbo', sides: [768, 512], npuOnly: true });
    expect(ownModel({ id: 'o', name: 'o', family: 'animaturbo', native: 'animaturbo', sides: [768, 512] }).sizes).toBeUndefined();
    // a build with no square size still offers something
    expect(turboSides(['576x1024'])).toEqual([768, 512]);
    expect(nearestTurbo(['576x1024'], 512, 512)).toEqual({ width: 576, height: 1024 });
  });
  it('snaps a size of one\'s own to the nearest of them', async () => {
    const { customDims } = await import('../../src/ondevice.js');
    expect(customDims(turbo[0], 768, 1024)).toEqual({ width: 576, height: 1024 });
    expect(customDims(turbo[0], 500, 520)).toEqual({ width: 512, height: 512 });
    expect(customDims(turbo[0], 700, 400)).toEqual({ width: 672, height: 384 });
  });
  it('has its own samplers, Euler by default, and a guide picture instead of a start picture', async () => {
    const { samplerFor, samplersFor } = await import('../../src/ondevice.js');
    // decision 362: its own engine adds DPM++ 2M, ER-SDE and Res multistep to Euler and Euler a
    for (const s of ['euler_a', 'dpm', 'er_sde', 'res_multistep']) expect(samplerFor('animaturbo', s)).toBe(s);
    for (const s of ['euler', 'dpm_karras', 'dpm_sde', 'lcm', undefined, '']) expect(samplerFor('animaturbo', s)).toBe('euler');
    expect(samplersFor('animaturbo')).toEqual(['dpm', 'euler', 'euler_a', 'er_sde', 'res_multistep']);
    // the first Anima's engine has two; the others have the classic six, not the newer ones
    expect(samplersFor('anima')).toEqual(['euler', 'euler_a']);
    expect(samplerFor('anima', 'er_sde')).toBe('euler_a');
    expect(samplersFor('sd15')).toEqual(['dpm', 'dpm_karras', 'dpm_sde', 'euler', 'euler_a', 'lcm']);
    expect(samplerFor('sdxl', 'er_sde')).toBe('dpm');
    expect(samplerFor('sd15', 'res_multistep')).toBe('dpm');
    expect(samplerFor('anima', undefined)).toBe('euler_a'); // the first Anima keeps its own default
    // decision 359: it takes a picture, as a guide to follow; the other engines start from one
    const { guidesWithPictures } = await import('../../src/ondevice.js');
    expect(startsFromPictures(turbo[0])).toBe(true);
    expect(guidesWithPictures(turbo[0])).toBe(true);
    expect(guidesWithPictures(IMAGE_MODELS.find((m) => m.family === 'anima'))).toBe(false);
    expect(startsFromPictures(IMAGE_MODELS.find((m) => m.family === 'anima'))).toBe(true);
  });
  it('reads a guide picture with the published guide reader, at the six sizes (decision 359)', async () => {
    const { TURBO_GUIDE, guideWhyNot, clampGuide, urlOf } = await import('../../src/ondevice.js');
    expect(urlOf(TURBO_GUIDE)).toContain('sebekblessing/anima-qnn-8elite/resolve/7a0dba3033da916480ffc0d7865c4302630a59e3/ms/guide.bin');
    expect(TURBO_GUIDE).toMatchObject({ file: 'anima-guide.bin', size: 2838528, sha256: 'be08e2562eee3ef4a528e4c79b3c05b2489ab0266f3e885ea03df7e39dd58fbc' });
    for (const [w, h] of [[512, 512], [384, 672], [672, 384], [768, 768], [576, 1024], [1024, 576]]) expect(guideWhyNot({ width: w, height: h })).toBe('');
    expect(guideWhyNot({ width: 1024, height: 1024 })).toMatch(/six usual sizes .* not 1024 × 1024/);
    expect(clampGuide('')).toBe(1);
    expect(clampGuide(undefined)).toBe(1);
    expect(clampGuide('x')).toBe(1);
    expect(clampGuide(0)).toBe(0.1);
    expect(clampGuide(5)).toBe(2);
    expect(clampGuide('0.85')).toBe(0.85);
  });
  it('is not offered by a build without its engine (decision 324 review)', () => {
    const elite = { soc: 'SM8750', abi: 'arm64-v8a', totalMem: 12 * 1024 ** 3, freeBytes: 100 * 1024 ** 3 };
    expect(whyNot(turbo[0], elite)).toBe('');
    expect(whyNot(turbo[0], { ...elite, animaTurbo: true })).toBe('');
    expect(whyNot(turbo[0], { ...elite, animaTurbo: false })).toBe('this build of the app has no Anima Turbo engine');
    // the other models do not depend on it
    expect(whyNot(IMAGE_MODELS.find((m) => m.family === 'anima'), { ...elite, animaTurbo: false })).toBe('');
  });
});

// decision 355: the listed Anima Turbo builds (local-dream's) take 12, 10, 8 or 6 steps, named from the 10 they were made for
describe('steps of the listed Anima models', () => {
  const nova = IMAGE_MODELS.find((m) => m.id === 'anima-novaanime3-turbo');
  const turbo = IMAGE_MODELS.find((m) => m.family === 'animaturbo');
  it('names 12 to 6, and takes any count from 1 to 32 (decision 541)', () => {
    expect(nova.stepChoices).toEqual([12, 10, 8, 6]);
    expect(nova.stepChoices.map((n) => stepName(n, nova))).toEqual(['Finer (12 steps)', 'Standard (10 steps, as it was made)', 'Faster (8 steps)', 'Fastest (6 steps)']);
    expect(stepsFor(nova, 8)).toBe(8);
    expect(stepsFor(nova, 20)).toBe(20);
    expect(stepsFor(nova, 7)).toBe(7);
    expect(stepsFor(nova, 40)).toBe(32);
    expect(IMAGE_MODELS.filter((m) => m.family === 'anima').every((m) => m.stepChoices?.length === 4)).toBe(true);
    // pasted settings (355 review; 541): up to 32; another model takes the count as it is
    expect([30, 20, 11, 9, 7, 1, 33, 50].map((n) => nearestSteps(nova, n))).toEqual([30, 20, 11, 9, 7, 1, 32, 32]);
    expect(nearestSteps(IMAGE_MODELS.find((m) => !m.stepChoices), 30)).toBe(30);
  });
  it("Anima Turbo's own engine: 24 to 10 finer, 6 and 4 faster (decisions 356, 363)", () => {
    expect(turbo.stepChoices.map((n) => stepName(n, turbo))).toEqual(['Finest (24 steps)', 'Finer (20 steps)', 'Finer (16 steps)', 'Finer (12 steps)', 'Finer (10 steps)', 'Standard (8 steps, as it was made)', 'Faster (6 steps)', 'Fastest (4 steps)']);
    expect(stepsFor(turbo, 12)).toBe(12);
    expect(stepsFor(turbo, 20)).toBe(20);
    expect(stepsFor(turbo, 24)).toBe(24);
    expect(stepsFor(turbo, 30)).toBe(30);
    expect(stepsFor(turbo, 13)).toBe(13);
    expect([30, 18, 14, 45].map((n) => nearestSteps(turbo, n))).toEqual([30, 18, 14, 32]);
  });
  it('the Steps menu: 1 to 32 for every model, its own named; 40 and 50 for the usual ones (decision 541)', () => {
    const menu = stepMenu(turbo);
    expect(menu.map((x) => x.n)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
    expect(menu.find((x) => x.n === 8).label).toBe('Standard (8 steps, as it was made)');
    expect(menu.find((x) => x.n === 24).label).toBe('Finest (24 steps)');
    expect(menu.find((x) => x.n === 13).label).toBe('13 steps');
    const sd = stepMenu(IMAGE_MODELS.find((m) => m.id === 'sd-anythingv5'));
    expect(sd.length).toBe(34);
    expect(sd.slice(-2)).toEqual([{ n: 40, label: 'Finer (40 steps)' }, { n: 50, label: 'Finest (50 steps)' }]);
    expect(sd.find((x) => x.n === 20).label).toBe('Good (20 steps)');
    expect(sd.find((x) => x.n === 3).label).toBe('3 steps');
  });
  it('schedules (decision 541): Anima Turbo has six, local-dream Normal and Karras (its "_karras" samplers), the rest none', () => {
    expect(schedulesFor('animaturbo')).toEqual(['simple', 'normal', 'sgm_uniform', 'karras', 'exponential', 'beta']);
    expect(schedulesFor('sd15')).toEqual(['normal', 'karras']);
    expect(schedulesFor('sdxl')).toEqual(['normal', 'karras']);
    expect(schedulesFor('anima')).toEqual([]);
    expect(schedulesFor('zimage')).toEqual([]);
    expect(scheduleFor('animaturbo', undefined)).toBe('simple');
    expect(scheduleFor('animaturbo', 'beta')).toBe('beta');
    expect(scheduleFor('animaturbo', 'karras', 'dpm_karras')).toBe('karras');
    expect(scheduleFor('sd15', 'beta')).toBe('normal');
    expect(scheduleFor('sd15', 'normal', 'dpm_karras')).toBe('karras');
    expect(scheduleFor('anima', 'karras')).toBe('');
    expect(['dpm', 'dpm_sde', 'euler', 'euler_a', 'lcm', 'dpm_karras'].map((x) => samplerWithSchedule(x, 'karras'))).toEqual(['dpm_karras', 'dpm_sde_karras', 'euler_karras', 'euler_a_karras', 'lcm', 'dpm_karras']);
    expect(['dpm', 'euler_a', 'dpm_karras'].map((x) => samplerWithSchedule(x, 'normal'))).toEqual(['dpm', 'euler_a', 'dpm_karras']);
    expect(['Karras', 'SGM Uniform', 'sgm_uniform', 'Beta', 'Automatic', 'Align Your Steps', ''].map(scheduleFromText)).toEqual(['karras', 'sgm_uniform', 'sgm_uniform', 'beta', '', '', '']);
  });
});

import { turboMemNote, turboSizes, turboSides as sidesOfTurbo } from '../../src/ondevice.js';
import { loraWhyNot } from '../../src/loras.js';
describe('NovaAnime v3 with LoRA slots, from the owner\'s Hugging Face repository (decision 382)', () => {
  const m = IMAGE_MODELS.find((x) => x.id === 'novaanime-v3-turbo-lora');
  it('is pinned: every file of phone/ at one commit, with its size and SHA-256, the same files as the zip', () => {
    expect(m.family).toBe('animaturbo');
    expect(m.npuOnly).toBe(true);
    expect(m.license).toMatch(/CircleStone/);
    for (const f of m.files) {
      expect(urlOf(f)).toContain('Amon28/novaanime-v3-turbo-8elite-lora/resolve/0902517a5d28f7d2916cbc07c7f0d10f0ee177f5/phone/');
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(m.files.map((f) => f.local).sort()).toEqual(['dec.bin', 'lora_slots.json', 'part0.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'qwen_embed_q8.raw', 'qwen_tokenizer.json', 't5_embed_f16.raw', 't5_tokenizer.json', 'text.bin']);
    expect(m.size).toBe(4958714382); // the zip is 4958715946: these files and its own few bytes
  });
  it('the word table and tokenizers are the same bytes as sebekblessing\'s', () => {
    const at = IMAGE_MODELS.find((x) => x.id === 'anima-turbo-11');
    for (const n of ['qwen_embed_q8.raw', 'qwen_tokenizer.json', 't5_tokenizer.json']) expect(m.files.find((f) => f.local === n).sha256).toBe(at.files.find((f) => f.local === n).sha256);
  });
  it('offers its seven sizes, LoRAs at every one, as its own build was read at import', () => {
    expect(turboSizes(m)).toEqual(['512x512', '384x672', '672x384', '768x768', '576x1024', '1024x576', '1024x1024']);
    expect(m.loraSizes).toEqual(turboSizes(m));
    expect(m.sides).toEqual(sidesOfTurbo(turboSizes(m)));
    expect(loraWhyNot(m, { width: 1024, height: 1024 })).toBe('');
    expect(loraWhyNot(m, { width: 576, height: 1024 })).toBe('');
    expect(m.defaults).toEqual({ steps: 8, cfg: 1, sampler: 'er_sde' });
    expect(m.desc).toMatch(/12 GB phone use 768 and smaller/);
  });
  it('a 1024 picture on a phone under 16 GB says it may lag; 768 and smaller, and bigger phones, say nothing', () => {
    const gb = (n) => ({ totalMem: n * 2 ** 30 });
    expect(turboMemNote(m, { width: 1024, height: 1024 }, gb(11.2))).toMatch(/may lag while it draws \(768 runs smoothly\)/);
    expect(turboMemNote(m, { width: 768, height: 768 }, gb(11.2))).toBe('');
    expect(turboMemNote(m, { width: 576, height: 1024 }, gb(11.2))).toBe('');
    expect(turboMemNote(m, { width: 1024, height: 1024 }, gb(15.3))).toBe('');
    expect(turboMemNote(m, { width: 1024, height: 1024 }, null)).toBe('');
    expect(turboMemNote(IMAGE_MODELS.find((x) => x.id === 'sdxl-illustrious'), { width: 1024, height: 1024 }, gb(11.2))).toBe('');
  });
});

import { chroniclePick } from '../../src/ondevice.js';
describe("Chronicle's pick (decision 383)", () => {
  const nova = IMAGE_MODELS.find((x) => x.id === 'novaanime-v3-turbo-lora');
  const gb = (n, soc = 'SM8750') => ({ totalMem: n * 2 ** 30, soc, abi: 'arm64-v8a' });
  it('is NovaAnime, on an 8 Elite with the memory it needs only', () => {
    expect(IMAGE_MODELS.filter((m) => chroniclePick(m, gb(11.5))).map((m) => m.id)).toEqual(['novaanime-v3-turbo-lora']);
    expect(chroniclePick(nova, gb(7.6))).toBe(false); // too little memory
    expect(chroniclePick(nova, gb(11.5, 'SM8650'))).toBe(false); // an 8 Gen 3: not the chip it was made for
    expect(chroniclePick(nova, null)).toBe(false);
    expect(chroniclePick(IMAGE_MODELS.find((x) => x.id === 'anima-turbo-11'), gb(11.5))).toBe(false); // not Chronicle's build
  });
});

import { continueInside } from '../../src/ondevice.js';
import { P } from '../../src/prompts.js';
describe('Continue on a GGUF model (decision 603)', () => {
  it('the cut reply comes last, so the engine goes on inside it instead of starting a new turn', () => {
    const list = [
      { role: 'system', content: 'You are Mira.' },
      { role: 'user', content: 'Tell me a story.' },
      { role: 'assistant', content: 'Once upon a' },
      { role: 'system', content: 'Scene: a harbour.' },
    ];
    const r = continueInside(list);
    expect(r.at(-1)).toEqual({ role: 'assistant', content: 'Once upon a' });
    expect(r).toHaveLength(4);
    expect(list.at(-1).role).toBe('system'); // the list it was given is left alone
    // what llama.cpp is sent: still the reply last
    const sent = llamaMessages(r);
    expect((sent.messages || sent).at(-1)).toMatchObject({ role: 'assistant' });
  });
  it('nothing to go on in: null, and it is asked as before', () => {
    expect(continueInside([{ role: 'user', content: 'hi' }])).toBeNull();
    expect(continueInside([{ role: 'user', content: 'hi' }, { role: 'assistant', content: '' }])).toBeNull();
    expect(continueInside([])).toBeNull();
  });
});

describe('what stands after the chat reaches a phone model', () => {
  const sys = (content) => ({ role: 'system', content });
  const AUTHOR = "[Author's note: slow and quiet, no new people.]";
  const SHEET = '[Current scene]\nLocation: the old mill\nTime: night, rain\nMira: soaked, holds the lantern';
  const RULES = 'Write 2 to 4 paragraphs.\nNever speak for Tom.\nEnd every reply with the word LANTERN.';
  const NUDGE = '[Write the next reply only as Mira.]';
  const facts = `${P('memory_block')}\n\nAbout the user:\n${Array.from({ length: 12 }, (_, i) => `- Fact ${i}: ${'likes rain '.repeat(9)}`).join('\n')}`;
  const recalled = `[Recalled from earlier in this story]\n${[1, 2, 3].map((i) => `- Mira: moment ${i} ${'by the river '.repeat(38)}`).join('\n')}`;
  /** A roleplay as apiMessages lays it out: your note at a depth, the block that ends with the scene sheet, rules, whose turn. */
  const chat = ({ depth = 0, recall = false, begun = '', inside = false, turns = 20 } = {}) => {
    const hist = [];
    for (let i = 0; i < turns; i++) hist.push({ role: 'user', content: `u${i} ${'x'.repeat(300)}` }, { role: 'assistant', content: `a${i} ${'y'.repeat(1100)}` });
    hist.push({ role: 'user', content: 'NEWEST what now?' });
    if (begun) hist.push({ role: 'assistant', content: begun });
    hist.splice(hist.length - depth, 0, sys(AUTHOR));
    return [sys('C'.repeat(5000)), ...hist, sys([facts, ...(recall ? [recalled] : []), SHEET].join('\n\n')), sys(RULES), ...(inside ? [] : [sys(NUDGE)])];
  };
  const flat = (r) => (Array.isArray(r) ? r.map((m) => m.content).join('\n\n') : [r.system, ...r.history.map((m) => m.content), r.context, r.prompt].join('\n\n'));
  const size = (r) => (Array.isArray(r) ? r.reduce((n, m) => n + m.content.length, 0) : r.system.length + r.context.length + r.prompt.length + r.history.reduce((n, m) => n + m.content.length, 0));

  for (const ctx of [4096, 8192])
    for (const depth of [0, 4])
      for (const recall of [false, true])
        it(`${ctx / 1024}K, your note at depth ${depth}${recall ? ', recalled moments' : ''}: note, sheet, rules and whose turn are all there`, () => {
          const msgs = chat({ depth, recall });
          for (const r of [llamaMessages(msgs, ctx, 1024), nativeTurns(msgs, ctx)]) {
            const text = flat(r);
            for (const x of ['NEWEST what now?', AUTHOR, SHEET, RULES, NUDGE]) expect(text).toContain(x);
            expect(size(r)).toBeLessThan((ctx - 1024) * 3);
            // the memories gave way: what is left of them begins with their heading and the first fact
            if (text.includes('- Fact')) expect(text).toContain(facts.slice(0, facts.indexOf('- Fact 1')));
            else expect(text).not.toContain('What you know about the user');
          }
        });
  it('nothing too long: every note as it was', () => {
    const msgs = [sys('Card.'), { role: 'user', content: 'hi' }, sys(AUTHOR), sys(SHEET), sys(RULES)];
    expect(nativeTurns(msgs, 4096).context).toBe([AUTHOR, SHEET, RULES].join('\n\n'));
    expect(llamaMessages(msgs, 4096, 1024).at(-1).content).toBe(`hi\n\n[Note: ${AUTHOR}]\n\n[Note: ${SHEET}]\n\n[Note: ${RULES}]`);
  });
  it('rules longer than their share are cut too: the notes never take more than they may', () => {
    const msgs = [sys('Card.'), { role: 'user', content: 'hi' }, sys(AUTHOR), sys(`${facts}\n\n${SHEET}`), sys('Rule by rule. '.repeat(900))];
    const t = nativeTurns(msgs, 4096);
    expect(t.context.length).toBeLessThanOrEqual(4096 * 3 * 0.15);
    expect(t.context).toContain(AUTHOR);
    expect(t.context).toContain(SHEET);
    const l = llamaMessages(msgs, 4096, 1024).at(-1).content;
    expect(l).toContain(SHEET);
    expect(l.length).toBeLessThan((4096 - 1024) * 3); // (a chat this short leaves the rest of the room to them)
    const long = llamaMessages([...chat().slice(0, -3), ...msgs.slice(2)], 4096, 1024);
    expect(size(long)).toBeLessThan((4096 - 1024) * 3);
    expect(long.length).toBeGreaterThan(3); // … and in a long one the chat keeps its part
    expect(long.at(-1).content).toContain(SHEET);
    // hardly any room at all: still an answerable request
    expect(llamaMessages(chat({ recall: true }), 512, 128, 0.36).at(-1).content).toContain('NEWEST what now?');
  });
  it('an old note stays with its message when that is cut: only one near the end goes with the newest', () => {
    const msgs = chat({ turns: 30 });
    msgs.splice(1, 0, { role: 'user', content: 'early' }, sys('OLD NOTE'));
    const text = flat(llamaMessages(msgs, 4096, 1024));
    expect(text).toContain(AUTHOR);
    expect(text).not.toContain('OLD NOTE');
  });
  it('the lines around a card\'s example dialogues are not carried to your message when the examples are cut', () => {
    const msgs = chat({ turns: 2, depth: 4 });
    msgs.splice(1, 0, sys(P('rp_example_start').replace('{{char}}', 'Mira')), { role: 'user', content: 'e'.repeat(1500) }, { role: 'assistant', content: 'f'.repeat(1500) }, sys(P('rp_example_start').replace('{{char}}', 'Mira')), { role: 'user', content: 'g'.repeat(1500) }, { role: 'assistant', content: 'h'.repeat(1500) }, sys(P('rp_chat_start')));
    const text = llamaMessages(msgs, 4096, 1024).slice(1).map((m) => m.content).join('\n'); // (the first one stands before the chat)
    expect(text).not.toContain('ggg');
    expect(text).toContain(AUTHOR);
    expect(text).not.toMatch(/Example chat|Start of the roleplay/);
  });

  for (const ctx of [4096, 8192, 16384])
    for (const recall of [false, true])
      it(`Continue at ${ctx / 1024}K${recall ? ' with recalled moments' : ''}: the model is given where the reply stopped, and all the rest`, () => {
        for (const n of [300, 1500, 6000]) {
          const begun = `She lifts the lantern ${'and waits '.repeat(n / 10)}and says: "Tom, the wat`;
          const asked = nativeTurns(chat({ recall, begun, depth: 0 }), ctx);
          expect(asked.context.endsWith('and says: "Tom, the wat')).toBe(true);
          expect(asked.context).toContain('[Your reply so far');
          expect(asked.prompt).toBe('NEWEST what now?');
          expect(size(asked)).toBeLessThan((ctx - 1024) * 3);
          if (n <= 1500) expect(asked.context).toContain(begun);
          const inside = llamaMessages(continueInside(chat({ recall, begun, inside: true })), ctx, 1024);
          expect(inside.at(-1).role).toBe('assistant');
          expect(inside.at(-1).content.endsWith('and says: "Tom, the wat')).toBe(true);
          expect(size(inside)).toBeLessThan((ctx - 1024) * 3);
          for (const x of [AUTHOR, SHEET, RULES, 'NEWEST what now?']) {
            expect(asked.context + asked.prompt).toContain(x);
            expect(inside.at(-2).content).toContain(x);
          }
        }
      });

  // world info or a character's note, set a few messages back
  const lore = (count, size) => Array.from({ length: count }, (_, i) => sys(`Lore ${i}: ${'z'.repeat(size)}`));
  const withLore = (o, count, size) => {
    const msgs = chat({ depth: 4, ...o });
    msgs.splice(msgs.findIndex((m) => m.content === AUTHOR), 0, ...lore(count, size));
    return msgs;
  };
  it('a long note set back does not cost the turns before your message', () => {
    let alone = 0; // your message with no earlier turn at all (the cut goes in steps, so a few times it lands there)
    for (let turns = 5; turns < 25; turns++) {
      const r = llamaMessages(withLore({ turns }, 1, 1200), 4096, 1024);
      if (r.length < 4) alone++;
      expect(r.at(-1).content).toContain('Lore 0: zzz');
      for (const x of [AUTHOR, SHEET, RULES, NUDGE]) expect(r.at(-1).content).toContain(x);
      expect(size(r)).toBeLessThan((4096 - 1024) * 3);
    }
    expect(alone).toBeLessThanOrEqual(6); // as many as when the note was simply lost (18 with all of its length taken from the chat)
  });
  it('several long notes set back do not push out the scene sheet or the rules', () => {
    for (const [count, n] of [[2, 600], [5, 600], [5, 1200]])
      for (const r of [llamaMessages(withLore({}, count, n), 4096, 1024), nativeTurns(withLore({}, count, n), 4096)])
        for (const x of ['NEWEST what now?', AUTHOR, SHEET, RULES, NUDGE]) expect(flat(r)).toContain(x);
    // a longer scene sheet, and nothing remembered that could give way
    const sheet = `[Current scene]\n${'wet boots '.repeat(40)}END`;
    const msgs = withLore({}, 2, 600).map((m) => (m.content.includes(SHEET) ? sys(sheet) : m));
    for (const x of [AUTHOR, sheet, RULES, NUDGE]) expect(flat(llamaMessages(msgs, 4096, 1024))).toContain(x);
  });
  it('Continue with little room (a long answer asked for, or a second try): your message stays, the reply gives its start', () => {
    const msgs = chat({ begun: `${'b'.repeat(3000)}STOP`, inside: true });
    const at = msgs.findIndex((m) => m.content.startsWith('NEWEST'));
    msgs[at] = { role: 'user', content: `NEWEST ${'q'.repeat(250)}` };
    for (const [out, squeeze] of [[2048, 1], [1024, 0.6]]) {
      const r = llamaMessages(continueInside(msgs), 4096, out, squeeze);
      expect(r.at(-2).content).toContain(msgs[at].content);
      expect(r.at(-1).content.endsWith('bSTOP')).toBe(true);
      expect(r.at(-1).content.length).toBeGreaterThanOrEqual(600);
    }
    // a message of yours that fills everything leaves the reply its last words
    msgs[at] = { role: 'user', content: `NEWEST ${'q'.repeat(9000)}` };
    expect(llamaMessages(continueInside(msgs), 4096, 1024).at(-1).content.length).toBe(600);
  });
  it('an ordinary chat: the memories keep their heading and their first facts, as they did', () => {
    const memories = `${facts}\n\n${P('memory_episodes_head')}\n\nFrom "Trip":\n${Array.from({ length: 8 }, (_, i) => `- Old ${i} ${'by the sea '.repeat(13)}`).join('\n')}`;
    const msgs = [...chat({ turns: 8 }).filter((m) => m.role !== 'system'), sys(memories)];
    msgs.unshift(sys('C'.repeat(2500)));
    for (const r of [llamaMessages(msgs, 4096, 1024), nativeTurns(msgs, 4096)]) {
      expect(flat(r)).toContain(memories.slice(0, 1300));
    }
  });
  it('a note set further back than the chat goes arrives, though the instructions are cut', () => {
    const msgs = (card) => [sys('C'.repeat(card)), sys(AUTHOR), { role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello.' }, { role: 'user', content: 'NEWEST' }, sys(SHEET)];
    const long = llamaMessages(msgs(8000), 4096, 1024);
    expect(long[0].content).toMatch(/^C+$/);
    expect(long.at(-1).content).toBe(`NEWEST\n\n[Note: ${AUTHOR}]\n\n[Note: ${SHEET}]`);
    expect(nativeTurns(msgs(8000), 4096).context).toBe(`${AUTHOR}\n\n${SHEET}`);
    // where it all fits it stays in the instructions, as before
    expect(llamaMessages(msgs(2000), 4096, 1024)[0].content).toContain(AUTHOR);
    expect(nativeTurns(msgs(2000), 4096).system).toContain(AUTHOR);
  });
  it('Continue on a reply so long that the app sends nothing before it: its end and the notes arrive', () => {
    const msgs = (inside) => [sys('C'.repeat(6000)), { role: 'assistant', content: `${'b'.repeat(2500)}STOP` }, sys(AUTHOR), sys(`${facts}\n\n${SHEET}`), sys(RULES), ...(inside ? [] : [sys(P('rp_continue').replaceAll('{{char}}', 'Mira'))])];
    const gguf = llamaMessages(continueInside(msgs(true)), 4096, 1024);
    expect(gguf.map((m) => m.role)).toEqual(['system', 'user', 'assistant']);
    expect(gguf[2].content.endsWith('bSTOP')).toBe(true);
    const lite = nativeTurns(msgs(false), 4096);
    expect(lite.context.endsWith('bSTOP')).toBe(true);
    expect(lite.system).toMatch(/^C+$/);
    for (const x of [AUTHOR, SHEET, RULES]) {
      expect(gguf[1].content).toContain(x);
      expect(lite.context).toContain(x);
    }
    // an opening message is still one when there is no Continue
    expect(nativeTurns([sys('Card.'), { role: 'assistant', content: 'Welcome.' }, sys(RULES)], 4096).system).toContain('[The chat opened with this message of yours:]\nWelcome.');
  });
  it('the notes use the room the chat leaves: nothing is cut from a request that fits', () => {
    for (const msgs of [chat({ turns: 1 }), continueInside(chat({ turns: 1, begun: 'She waits', inside: true }))]) {
      const text = flat(llamaMessages(msgs, 4096, 1024));
      for (const m of msgs) expect(text).toContain(m.content);
    }
  });
});
