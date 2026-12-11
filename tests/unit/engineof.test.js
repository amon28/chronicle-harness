import { describe, expect, it } from 'vitest';
import { GGUF_MODELS, HELPERS, IMAGE_MODELS, TEXT_MODELS, UPSCALERS, engineOf, familyOf, isDitFamily } from '../../src/ondevice.js';
import { ASR_MODELS } from '../../src/asr.js';

// decision 424: a chip on each on-device row names the engine that runs the model
describe('which engine runs a model', () => {
  it('names one for every on-device model', () => {
    for (const m of [...TEXT_MODELS, ...GGUF_MODELS, ...HELPERS, ...IMAGE_MODELS, ...UPSCALERS, ...ASR_MODELS]) {
      const e = engineOf(m);
      expect(e?.name, m.id).toBeTruthy();
      expect(e.title.length).toBeGreaterThan(20);
    }
    expect(engineOf(null)).toBe(null);
    expect(engineOf({ id: 'x' })).toBe(null);
  });
  it('LiteRT-LM for .litertlm files, llama.cpp for GGUF', () => {
    for (const m of TEXT_MODELS) expect(engineOf(m).name).toBe('LiteRT-LM');
    for (const m of [...GGUF_MODELS, ...HELPERS]) expect(engineOf(m).name).toBe('llama.cpp');
    expect(engineOf({ id: 'mine', custom: true }).name).toBe('llama.cpp');
    expect(engineOf(ASR_MODELS.find((m) => m.id === 'asr-qwen3-1.7b')).name).toBe('llama.cpp');
    expect(engineOf(ASR_MODELS.find((m) => m.id === 'asr-qwen3-1.7b-litert')).name).toBe('LiteRT-LM');
    // decision 426: LiteRT itself, in the app's own engine, on the 8 Elite's NPU
    const npu = engineOf(ASR_MODELS.find((m) => m.id === 'asr-qwen3-0.6b-8elite'));
    expect(npu.name).toBe('LiteRT');
    expect(npu.title).toMatch(/8 Elite's NPU/);
  });
  it('the image engines by family', () => {
    for (const m of IMAGE_MODELS) {
      const f = familyOf(m);
      expect(engineOf(m).id).toBe(f === 'animaturbo' ? 'anima' : isDitFamily(f) ? 'dit' : 'localdream');
    }
    for (const u of UPSCALERS) expect(engineOf(u).name).toBe('local-dream');
  });
});
