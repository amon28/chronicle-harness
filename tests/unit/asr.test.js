import { describe, expect, it } from 'vitest';
import { ASR_BACKENDS, ASR_KINDS, ASR_MODELS, asrBroken, backendsFor, cleanAsrBackend, cleanAsrKind, isLitertAsr, runtimeOf, cleanAsrLanguage, cleanAsrWords, etaSeconds, fmtTime, mainLanguage, outName, parseTimed, transcriptSrt, transcriptText, translateMessages, translateParts } from '../../src/asr.js';

// Speech to text on the phone (decision 421): what the app does with the pieces the engine gives back.
const pieces = [
  { start: 0, end: 25, language: 'English', text: 'The New York Times from July twenty-first. This is the moment.' },
  { start: 25, end: 46.6, language: 'English', text: 'Men walk on moon declares the bold headline.' },
  { start: 46.6, end: 60, language: 'English', text: '' }, // silence
  { start: 60, end: 3725, language: 'Japanese', text: 'こんにちは。' },
];

describe('the speech models', () => {
  it('are two files each for llama.cpp, one for LiteRT-LM, the graph and its vocabulary for the NPU build, named as the engine reads them, pinned and sized', () => {
    const files = { llama: ['model.gguf', 'mmproj.gguf'], litert: ['model.litertlm'], 'litert-npu': ['model.tflite', 'vocab.json'] };
    for (const m of ASR_MODELS) {
      expect(m.files.map((f) => f.local)).toEqual(files[runtimeOf(m)]);
      expect(m.size).toBe(m.files.reduce((n, f) => n + f.size, 0));
      expect(m.file).toBe(m.id);
      for (const f of m.files) {
        expect(f.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
    expect(etaSeconds(300, 'asr-qwen3-0.6b')).toBe(100);
    expect(etaSeconds(300, 'asr-qwen3-1.7b')).toBe(200);
    expect(etaSeconds(300, 'asr-ko-1.7b')).toBe(200); // by its size, a tuned one too
    expect(etaSeconds(300, 'asr-ur-0.6b')).toBe(100);
  });
  it("are Qwen's own two, then a dozen tuned for one language by others, each with its licence (decision 423)", () => {
    expect(ASR_MODELS.filter((m) => m.group === 'main').map((m) => m.id)).toEqual(['asr-qwen3-0.6b', 'asr-qwen3-1.7b', 'asr-qwen3-1.7b-litert', 'asr-qwen3-0.6b-litert', 'asr-qwen3-0.6b-8elite']);
    const lang = ASR_MODELS.filter((m) => m.group === 'lang');
    expect(lang.length).toBe(12);
    expect(new Set(ASR_MODELS.map((m) => m.id)).size).toBe(ASR_MODELS.length);
    expect(new Set(ASR_MODELS.map((m) => m.files[0].sha256)).size).toBe(ASR_MODELS.length);
    for (const m of lang) {
      expect(m.license).toBeTruthy();
      expect(['0.6B', '1.7B']).toContain(m.params);
      expect(m.minRam).toBe(m.params === '1.7B' ? 5 : 3);
      // the 8-bit files only: on this engine the 4-bit ones were slower, not faster
      expect(m.files[0].path).toMatch(/Q8_0\.gguf$/i);
      expect(m.files[1].path).toMatch(/mmproj/i);
      expect(m.files[0].repo).toBe(m.files[1].repo);
    }
    expect(ASR_MODELS.find((m) => m.id === 'asr-kk-0.6b').license).toBe('CC-BY-NC-4.0');
  });
  it('has the 1.7B in LiteRT-LM\'s format too, run on the CPU or the GPU (decision 424)', () => {
    const m = ASR_MODELS.find((x) => x.id === 'asr-qwen3-1.7b-litert');
    expect(m.runtime).toBe('litert');
    expect(m.files[0]).toMatchObject({ repo: 'litert-community/Qwen3-ASR-1.7B', path: 'Qwen3-ASR-1.7B.litertlm', size: 2693267456, sha256: 'a10efff25e2c7c7645d023cba19776aec77fa7ef5d87e0d6e10f4a4a37dfc8af' });
    expect(m.license).toBe('Apache-2.0');
    expect(etaSeconds(300, m.id)).toBe(200);
    expect(ASR_MODELS.filter((x) => !isLitertAsr(x)).every((x) => x.runtime === 'llama')).toBe(true);
    expect(isLitertAsr(m)).toBe(true);
    expect(backendsFor(m).map((b) => b.id)).toEqual(['cpu', 'gpu']);
    expect(cleanAsrBackend('gpu', m)).toBe('gpu');
    expect(cleanAsrBackend('npu', m)).toBe('cpu');
    expect(cleanAsrBackend(undefined, m)).toBe('cpu');
  });
  it('runs a llama.cpp model on the CPU or the Snapdragon NPU (decision 425)', () => {
    const m = ASR_MODELS.find((x) => x.id === 'asr-ja-1.7b');
    expect(backendsFor(m).map((b) => b.id)).toEqual(['cpu', 'gpu-hear', 'npu-hear', 'npu']);
    expect(backendsFor(m).find((b) => b.id === 'npu').name).toMatch(/experimental/);
    // decision 484: the text on the CPU, the audio heard on the GPU or the NPU
    expect(backendsFor(m).find((b) => b.id === 'gpu-hear').name).toBe('CPU + GPU for hearing');
    expect(cleanAsrBackend('gpu-hear', m)).toBe('gpu-hear');
    expect(cleanAsrBackend('gpu-hear', ASR_MODELS.find((x) => x.runtime === 'litert-npu'))).toBe('npu');
    expect(ASR_BACKENDS.length).toBe(6);
    expect(cleanAsrBackend('npu', m)).toBe('npu');
    expect(cleanAsrBackend('gpu', m)).toBe('cpu');
    expect(cleanAsrBackend('npu', null)).toBe('npu'); // no model: llama.cpp's choices
  });
  it("has the 0.6B built for the 8 Elite's NPU, run there only (decision 426)", () => {
    const m = ASR_MODELS.find((x) => x.id === 'asr-qwen3-0.6b-8elite');
    expect(m).toMatchObject({ runtime: 'litert-npu', npuOnly: true, params: '0.6B', license: 'Apache-2.0' });
    // not "<id>-npu": that is how an image model's NPU build is named, and goes when that model is deleted
    expect(ASR_MODELS.some((x) => x.id.endsWith('-npu'))).toBe(false);
    expect(m.files[0]).toMatchObject({ repo: 'litert-community/Qwen3-ASR-0.6B', path: 'qwen3_asr_0.6b_5s_f32_Qualcomm_SM8750.tflite', size: 1896782144 });
    expect(m.files[1]).toMatchObject({ repo: 'Qwen/Qwen3-ASR-0.6B', path: 'vocab.json', size: 2776833 });
    expect(isLitertAsr(m)).toBe(true); // words to expect cannot reach it
    expect(runtimeOf(m)).toBe('litert-npu');
    expect(backendsFor(m).map((b) => b.id)).toEqual(['npu']);
    expect(backendsFor(m)[0].name).toBe('NPU');
    expect(cleanAsrBackend('cpu', m)).toBe('npu');
    expect(cleanAsrBackend(undefined, m)).toBe('npu');
    expect(etaSeconds(300, m.id)).toBe(100);
    // decision 461: its NPU build writes wrong text (16-bit sums overflow) – known as such, with the way that works
    expect(asrBroken(m)).toMatch(/16-bit/);
    expect(asrBroken(m)).toContain('Run on: NPU (experimental)');
    expect(ASR_MODELS.filter((x) => asrBroken(x)).map((x) => x.id)).toEqual(['asr-qwen3-0.6b-litert', 'asr-qwen3-0.6b-8elite']);
    // decision 465: the 0.6B on LiteRT-LM Omni was taken out – kept only to be deleted from a phone that has it
    expect(asrBroken(ASR_MODELS.find((x) => x.id === 'asr-qwen3-0.6b-litert'))).toMatch(/no longer runs it.*delete it to free 960 MB/);
    expect(asrBroken(null)).toBe('');
  });
  it('know what kind of recording it is, and the words to expect', () => {
    expect(ASR_KINDS.map((k) => k.id)).toEqual(['talk', 'soft', 'song']);
    expect(cleanAsrKind('soft')).toBe('soft');
    expect(cleanAsrKind('meeting')).toBe('talk');
    expect(cleanAsrKind(undefined)).toBe('talk');
    expect(cleanAsrWords('  Alex,\n Kubernetes  ')).toBe('Alex, Kubernetes');
    expect(cleanAsrWords('x'.repeat(400)).length).toBe(300);
    expect(cleanAsrWords(null)).toBe('');
  });
  it('take a language by its own name, or detect it', () => {
    expect(cleanAsrLanguage('Japanese')).toBe('Japanese');
    expect(cleanAsrLanguage('Klingon')).toBe('');
    expect(cleanAsrLanguage('')).toBe('');
  });
});

describe('a transcript', () => {
  it('times read like a clock', () => {
    expect(fmtTime(0)).toBe('0:00');
    expect(fmtTime(75.9)).toBe('1:15');
    expect(fmtTime(3725)).toBe('1:02:05');
  });
  it('is the pieces as paragraphs, silence left out, with times when asked', () => {
    expect(transcriptText(pieces)).toBe('The New York Times from July twenty-first. This is the moment.\n\nMen walk on moon declares the bold headline.\n\nこんにちは。');
    expect(transcriptText(pieces, { times: true }).split('\n\n')).toEqual(['[0:00] The New York Times from July twenty-first. This is the moment.', '[0:25] Men walk on moon declares the bold headline.', '[1:00] こんにちは。']);
  });
  it('makes subtitles: numbered cues, timed within each piece, sentences kept whole', () => {
    const long = [{ start: 10, end: 20, text: 'First sentence here is fairly long, it goes on a while. Second one is also quite long and runs on. Third.' }];
    const srt = transcriptSrt(long);
    const cues = srt.trim().split('\n\n');
    expect(cues.length).toBe(2);
    expect(cues[0]).toMatch(/^1\n00:00:10,000 --> 00:00:1\d,\d{3}\nFirst sentence/);
    expect(cues[1]).toMatch(/^2\n00:00:1\d,\d{3} --> 00:00:20,000\nSecond one is also quite long and runs on\. Third\.$/);
    expect(transcriptSrt(pieces)).toContain('01:02:05,000');
  });
  it('names the language heard most', () => {
    expect(mainLanguage(pieces)).toBe('English');
    expect(mainLanguage([])).toBe('');
  });
  it('is saved under the recording’s name', () => {
    expect(outName('interview 3.m4a', 'txt')).toBe('interview 3.txt');
    expect(outName('a/b:c.mp3', 'srt', 'English')).toBe('a_b_c (English).srt');
    expect(outName('', 'txt')).toBe('recording.txt');
  });
});

describe('translating a transcript', () => {
  it('goes in parts of whole pieces', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ start: i * 30, end: i * 30 + 30, text: 'x'.repeat(1000) }));
    const parts = translateParts(many, 3500);
    expect(parts.map((p) => p.length)).toEqual([3, 3, 3, 1]);
    expect(translateParts(pieces).length).toBe(1);
  });
  it('asks for the translation only, with the time marks kept', () => {
    const [sys, user] = translateMessages(pieces.slice(0, 2), 'Filipino', { times: true, from: 'English' });
    expect(sys.content).toMatch(/from English into Filipino/);
    expect(sys.content).toMatch(/Keep every time mark like \[1:15\]/);
    expect(user.content).toBe('[0:00] The New York Times from July twenty-first. This is the moment.\n\n[0:25] Men walk on moon declares the bold headline.');
    expect(translateMessages(pieces, 'English')[0].content).not.toMatch(/time mark/);
  });
  it('comes back as pieces by its time marks – or as plain text when the marks are lost', () => {
    const back = parseTimed('[0:00] Ang New York Times.\n\n[0:25] Naglakad ang tao sa buwan.\n\n[1:00] Kumusta.', pieces);
    expect(back).toEqual([
      { start: 0, end: 25, language: '', text: 'Ang New York Times.' },
      { start: 25, end: 46.6, language: '', text: 'Naglakad ang tao sa buwan.' },
      { start: 60, end: 3725, language: '', text: 'Kumusta.' },
    ]);
    expect(parseTimed('Ang New York Times. Naglakad ang tao sa buwan.', pieces)).toBe(null);
    // a mark the model made up is joined to the paragraph before
    expect(parseTimed('[0:00] A.\n\n[0:07] B.\n\n[0:25] C.\n\n[1:00] D.', pieces).map((p) => p.text)).toEqual(['A.\n\nB.', 'C.', 'D.']);
  });
});
