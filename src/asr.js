// Speech to text on the phone (decision 421): Qwen3-ASR (Apache-2.0) run by llama.cpp – an audio file, or a video's
// sound, becomes text offline. The models, their languages, and how a transcript is written out, timed and translated.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { modelAnswered, modelAsked, modelFreed } from './modellog.js';

const part = (repo, commit, path, local, size, sha256) => ({ repo, commit, path, local, size, sha256 });
const ASR = (id, name, desc, params, files, minRam, more = {}) => ({
  id,
  name,
  desc,
  params,
  files,
  size: files.reduce((s, f) => s + f.size, 0),
  file: id, // the folder in the models folder: model.gguf and mmproj.gguf (model.litertlm for LiteRT-LM, model.tflite and vocab.json for LiteRT on the NPU)
  engine: 'asr',
  license: 'Apache-2.0',
  minRam,
  runtime: 'llama', // llama: llama.cpp · litert: LiteRT-LM (decision 424) · litert-npu: LiteRT on the 8 Elite's NPU (decision 426)
  group: 'main', // main: Qwen's own; lang: tuned for one language by others (decision 423)
  ...more,
});
export const ASR_MODELS = [
  ASR('asr-qwen3-0.6b', 'Qwen3-ASR 0.6B', 'Speech to text in 30 languages – fast; about 3× faster than real time on a recent phone', '0.6B', [
    part('ggml-org/Qwen3-ASR-0.6B-GGUF', 'b98bf4381df3b400b929dcaff0dc83b6dafe221b', 'Qwen3-ASR-0.6B-Q8_0.gguf', 'model.gguf', 804749536, '05c9e10cecb37f6fc0cac0e786195dba82f12c15021f0b8a09473dbf3b6f090d'),
    part('ggml-org/Qwen3-ASR-0.6B-GGUF', 'b98bf4381df3b400b929dcaff0dc83b6dafe221b', 'mmproj-Qwen3-ASR-0.6B-Q8_0.gguf', 'mmproj.gguf', 214392544, '3b5e371a03e7d14bc1b5a66f38ff3c5eec3a99b3f96deb72b3814da9adafb16d'),
  ], 3),
  ASR('asr-qwen3-1.7b', 'Qwen3-ASR 1.7B', 'More accurate – names, accents, noisy recordings – and about twice as slow', '1.7B', [
    part('ggml-org/Qwen3-ASR-1.7B-GGUF', '3b2c29585c2180452ccb14d3b6b58127f352400d', 'Qwen3-ASR-1.7B-Q8_0.gguf', 'model.gguf', 2165035232, 'cd5f5ce9d7c9c03ff47d54d7f2726e63a39e61e3001640c5d08b6e4d3aed1e6d'),
    part('ggml-org/Qwen3-ASR-1.7B-GGUF', '3b2c29585c2180452ccb14d3b6b58127f352400d', 'mmproj-Qwen3-ASR-1.7B-Q8_0.gguf', 'mmproj.gguf', 355709376, '24eaf9a96fa94fe36ed0c1de68d44cccdb3f2229ee614e5b1b5bab951bc37883'),
  ], 5),
  // the same 1.7B in LiteRT-LM's format (decision 424), Google's engine, already in the app for its .litertlm chat
  // models: one file (the audio encoder inside), the text part on the CPU or the GPU. Its template has no system
  // turn, so words to expect cannot reach it; a language picked still can.
  ASR('asr-qwen3-1.7b-litert', 'Qwen3-ASR 1.7B · LiteRT', 'The 1.7B run by LiteRT-LM instead of llama.cpp – can use the GPU; words to expect do not reach it', '1.7B', [
    part('litert-community/Qwen3-ASR-1.7B', 'cb8ee0db6220e082b71cd685172de0b1a1e9ba1c', 'Qwen3-ASR-1.7B.litertlm', 'model.litertlm', 2693267456, 'a10efff25e2c7c7645d023cba19776aec77fa7ef5d87e0d6e10f4a4a37dfc8af'),
  ], 6, { runtime: 'litert' }),
  // the 0.6B's .litertlm on LiteRT-LM's Omni engine, built on the owner's PC (decisions 463, 464): on the phone it read a
  // 2-hour recording in the same time as the llama.cpp 0.6B (30:14 against 31:17) and wrote worse text – words left out
  // and Chinese slipped in, since Omni's Qwen3-ASR cannot be told the language. Taken out (decision 465): the entry stays
  // only so a copy on the phone is shown, said to be gone, and can be deleted (`broken`: not offered, never picked)
  ASR('asr-qwen3-0.6b-litert', 'Qwen3-ASR 0.6B · LiteRT', "The 0.6B's LiteRT-LM file, once run by LiteRT-LM's Omni engine", '0.6B', [
    part('litert-community/Qwen3-ASR-0.6B', '5028edc410addd0f9cf0b35a58a38aeb8bea4604', 'qwen3_asr_0.6b_5s_i8.litertlm', 'model.litertlm', 959627232, 'd4444d51f0c08142f57e16097673150f3ea02900a00b29a58a41f6e7578db251'),
  ], 3, {
    runtime: 'litert',
    broken: 'Chronicle no longer runs it: it was no faster than Qwen3-ASR 0.6B (llama.cpp) and wrote worse text, because it cannot be told the language – delete it to free 960 MB',
  }),
  // the 0.6B as litert-community's LiteRT graph built ahead of time for the Snapdragon 8 Elite's NPU (decision 426), run
  // by the app's own engine (libasr_npu.so) with Qualcomm's runtime the image models use; Qwen's vocabulary turns its
  // tokens back into text. 5 seconds at a time, so the pieces are short.
  ASR('asr-qwen3-0.6b-8elite', 'Qwen3-ASR 0.6B · 8 Elite NPU', "The 0.6B built for the Snapdragon 8 Elite's NPU, leaving the CPU free – experimental; words to expect do not reach it", '0.6B', [
    part('litert-community/Qwen3-ASR-0.6B', '5028edc410addd0f9cf0b35a58a38aeb8bea4604', 'qwen3_asr_0.6b_5s_f32_Qualcomm_SM8750.tflite', 'model.tflite', 1896782144, 'dd2f2d2debc670025f2a31afa9fca7e7536ecd50ff03fa58e53798b5cb2b2fca'),
    part('Qwen/Qwen3-ASR-0.6B', '5eb144179a02acc5e5ba31e748d22b0cf3e303b0', 'vocab.json', 'vocab.json', 2776833, 'ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910'),
  ], 4, {
    runtime: 'litert-npu',
    npuOnly: true,
    // decision 461: what it wrote on the owner's 8 Elite was nonsense. The same engine with the CPU build of the same
    // graph writes the right words, so it is the NPU build: it does every sum in 16-bit floats (Qualcomm's compiler,
    // QAIRT 2.44, fp16), and the decoder's normalisation squares values that reach about 5,800 – past 16 bits' 65,504.
    // LiteRT's own speech sample lists Qwen3-ASR for the CPU only. Not offered; one on the phone says so and can go
    broken: "it writes wrong text: litert-community's NPU build does its sums in 16-bit numbers, and this model's own sums overflow there – the file itself, not something Chronicle can change. Qwen3-ASR 0.6B with Run on: NPU (experimental) uses the NPU through llama.cpp instead",
  }),
  // tuned for one language by others, from Qwen3-ASR (decision 423): the same engine runs them (each file's header
  // was checked to be Qwen3-ASR's: qwen3vl with a qwen3a audio encoder); how well each does in its language is its
  // maker's word, not checked by Chronicle
  ASR('asr-ja-1.7b', 'Japanese · Qwen3-ASR 1.7B JA', 'Tuned for Japanese by neosophie', '1.7B', [
    part('minimalcorp/Qwen3-ASR-1.7B-JA-GGUF', '7017bd6ff5156a4e9ad32997d2a9e38eedcb370e', 'Qwen3-ASR-1.7B-JA-Q8_0.gguf', 'model.gguf', 1834422688, '77b760ea80ee34ac3c6746cf6028e3e0fd630b2fae26270bce1feb33b0a06ef5'),
    part('minimalcorp/Qwen3-ASR-1.7B-JA-GGUF', '7017bd6ff5156a4e9ad32997d2a9e38eedcb370e', 'mmproj-Qwen3-ASR-1.7B-JA-Q8_0.gguf', 'mmproj.gguf', 355709760, '81356edc3c64538f130d9156843beee7f4f65d7354820f0d5cabbf9db9798f13'),
  ], 5, { license: 'Apache-2.0', group: 'lang', lang: 'Japanese' }),
  ASR('asr-ja-anime-0.6b', 'Japanese anime and game voices · 0.6B', 'Tuned on visual-novel and anime voice acting by jaykwok – for expressive character voices; its maker has not checked it as a general Japanese model', '0.6B', [
    part('mradermacher/Qwen3-ASR-0.6B-JA-Anime-Galgame-GGUF', '2efed6929be6178c8420452ee94ffaf8c139d334', 'Qwen3-ASR-0.6B-JA-Anime-Galgame.Q8_0.gguf', 'model.gguf', 639444224, 'ee51bec821198866c6ccff88af6d949e2b15a97ede0690064aed41efe14bc1fd'),
    part('mradermacher/Qwen3-ASR-0.6B-JA-Anime-Galgame-GGUF', '2efed6929be6178c8420452ee94ffaf8c139d334', 'Qwen3-ASR-0.6B-JA-Anime-Galgame.mmproj-Q8_0.gguf', 'mmproj.gguf', 214393344, '5bd069c09f60f089377dd7efcdf940ad50509ae4c527b062aac7ce83b4d19d74'),
  ], 3, { license: 'Other – see its model card', group: 'lang', lang: 'Japanese' }),
  ASR('asr-ko-1.7b', 'Korean · Qwen3-ASR 1.7B ko', 'Tuned for Korean by TeamUNIVA', '1.7B', [
    part('Hamster/Qwen3-ASR-1.7B-ko-GGUF', '209f22cde27dba8270cea8fa50a6d4a60f2244c6', 'Qwen3-ASR-1.7B-ko-Q8_0.gguf', 'model.gguf', 2165035392, 'f55adb74a2396be60760faee09dce12f160d3c9e8c5ce199d09bad288769c129'),
    part('Hamster/Qwen3-ASR-1.7B-ko-GGUF', '209f22cde27dba8270cea8fa50a6d4a60f2244c6', 'mmproj-Qwen3-ASR-1.7B-ko-Q8_0.gguf', 'mmproj.gguf', 355709728, '09c8b7b871ecea291d932c42120bb5c886a537c1d5b90f5d3ce1f113bb2a3525'),
  ], 5, { license: 'Apache-2.0', group: 'lang', lang: 'Korean' }),
  ASR('asr-yue-hk-0.6b', 'Cantonese (Hong Kong) · 0.6B', 'Hong Kong colloquial Cantonese with English mixed in, written in Traditional Chinese – by koelony', '0.6B', [
    part('mradermacher/Qwen3-ASR-0.6B-Cantonese-HK-GGUF', '1a072807fdc95764c7969decb8bb44ec74458b78', 'Qwen3-ASR-0.6B-Cantonese-HK.Q8_0.gguf', 'model.gguf', 639444032, '9ec22e7c9b1ba5eddad88b8790665368c486922b8b9550a99651463a02c3d59c'),
    part('mradermacher/Qwen3-ASR-0.6B-Cantonese-HK-GGUF', '1a072807fdc95764c7969decb8bb44ec74458b78', 'Qwen3-ASR-0.6B-Cantonese-HK.mmproj-Q8_0.gguf', 'mmproj.gguf', 214393056, 'bfc8c7d9fcad827f8aa726a070086d2a985d0894a49823e42f5b4b6390447b39'),
  ], 3, { license: 'Apache-2.0', group: 'lang', lang: 'Cantonese' }),
  ASR('asr-ar-1.7b', 'Arabic dialects · 1.7B', 'Gulf, Egyptian, Levantine, Iraqi and Maghrebi Arabic and Modern Standard Arabic – by Lemura Labs', '1.7B', [
    part('mradermacher/lemura-arabic-asr-qwen3-GGUF', 'b8579a7677551900f59f62a716c1622587008a5f', 'lemura-arabic-asr-qwen3.Q8_0.gguf', 'model.gguf', 1834424128, '67430e84000f6012b7482c87bd7edd3e6f117c5977f67b0cb9a827b54334969e'),
    part('mradermacher/lemura-arabic-asr-qwen3-GGUF', 'b8579a7677551900f59f62a716c1622587008a5f', 'lemura-arabic-asr-qwen3.mmproj-Q8_0.gguf', 'mmproj.gguf', 355710784, '18f9d2d95b67be1cc0c8381b44c8086ee0dac78902b8355cf7d680a14e37daca'),
  ], 5, { license: 'Apache-2.0', group: 'lang', lang: 'Arabic' }),
  ASR('asr-vi-lyrics-0.6b', 'Vietnamese songs · 0.6B', 'Vietnamese song lyrics, over the music – by sunbv56', '0.6B', [
    part('mradermacher/Qwen3-ASR-0.6B-Lyrics-Viet-v3-GGUF', '856af6a341c677e980fa0e2bafbb9d1b72361ad1', 'Qwen3-ASR-0.6B-Lyrics-Viet-v3.Q8_0.gguf', 'model.gguf', 639444608, 'e9d3133b84a1272dd5561165d0472cead61c8b8ee4c7d4f5ac418b8445e20f45'),
    part('mradermacher/Qwen3-ASR-0.6B-Lyrics-Viet-v3-GGUF', '856af6a341c677e980fa0e2bafbb9d1b72361ad1', 'Qwen3-ASR-0.6B-Lyrics-Viet-v3.mmproj-Q8_0.gguf', 'mmproj.gguf', 214393440, '2fcbb5af5600945c4273e0ef04190963eb1338f8ec167e6a07fe57902355fcdf'),
  ], 3, { license: 'Apache-2.0', group: 'lang', lang: 'Vietnamese' }),
  ASR('asr-ur-0.6b', 'Urdu · 0.6B', 'Adds Urdu, which the base model does not know – by zaltahir', '0.6B', [
    part('mradermacher/qwen3-asr-0.6b-urdu-GGUF', '472aaabd91ac00af4bb9e5023c8c2a9ca924fe52', 'qwen3-asr-0.6b-urdu.Q8_0.gguf', 'model.gguf', 639444608, 'e5331717863b2cdab385a2ebda898daa8795bec3c9fb47d2b736a86b0c9d5c4c'),
    part('mradermacher/qwen3-asr-0.6b-urdu-GGUF', '472aaabd91ac00af4bb9e5023c8c2a9ca924fe52', 'qwen3-asr-0.6b-urdu.mmproj-Q8_0.gguf', 'mmproj.gguf', 214393440, 'cc0b1b409b351a6d04e48956c67b75ea7d9c97291d82319c6b7826a1a2a14b89'),
  ], 3, { license: 'Apache-2.0', group: 'lang' }),
  ASR('asr-km-0.6b', 'Khmer · 0.6B', 'Adds Khmer – by seanghay', '0.6B', [
    part('mradermacher/Qwen3-ASR-0.6B-Khmer-GGUF', '963ce745e585dc707a43f44fba264bc69ed0cc3b', 'Qwen3-ASR-0.6B-Khmer.Q8_0.gguf', 'model.gguf', 639444128, '4bbeb068291be560339910ccf944f13ba2d6a3d0c520faa853c6a4151d1843c9'),
    part('mradermacher/Qwen3-ASR-0.6B-Khmer-GGUF', '963ce745e585dc707a43f44fba264bc69ed0cc3b', 'Qwen3-ASR-0.6B-Khmer.mmproj-Q8_0.gguf', 'mmproj.gguf', 214393280, 'f79f0fe4144e776b2c0d7c95ad8cb5906e007d7005e7e28f59c5feea1dd7680f'),
  ], 3, { license: 'Apache-2.0', group: 'lang' }),
  ASR('asr-ta-1.7b', 'Tamil · 1.7B', 'Adds Tamil – by Lemura Labs', '1.7B', [
    part('mradermacher/tamil-asr-qwen3-GGUF', 'ad9ed3ba7f7d29aa5e1286f0c6a992e4c34d2dfd', 'tamil-asr-qwen3.Q8_0.gguf', 'model.gguf', 1834424000, 'bfbaf53d71178ccd245c43c81203b0a0812c101ed1585aa828479dd3cb5331c0'),
    part('mradermacher/tamil-asr-qwen3-GGUF', 'ad9ed3ba7f7d29aa5e1286f0c6a992e4c34d2dfd', 'tamil-asr-qwen3.mmproj-Q8_0.gguf', 'mmproj.gguf', 355710656, '007b15e2ee99f726a729be79606c65ead12f98da35a3ac31fd753e4c48600896'),
  ], 5, { license: 'Apache-2.0', group: 'lang' }),
  ASR('asr-uz-1.7b', 'Uzbek · 1.7B', 'Adds Uzbek – by azni-uz', '1.7B', [
    part('mradermacher/qwen3-asr-uzbek-GGUF', '4529ebdf3d7c63a7ea8a74dd9004ea0c45d6a136', 'qwen3-asr-uzbek.Q8_0.gguf', 'model.gguf', 1834423040, '4ff0bff8ace47e784ae2092d275ba90a0f98a3ea4ba8deed1f7f48140dce780a'),
    part('mradermacher/qwen3-asr-uzbek-GGUF', '4529ebdf3d7c63a7ea8a74dd9004ea0c45d6a136', 'qwen3-asr-uzbek.mmproj-Q8_0.gguf', 'mmproj.gguf', 355709728, '04417ed474342ab5dc677e5359e64acb869658a95c77d8b677c37025109a0fa8'),
  ], 5, { license: 'Apache-2.0', group: 'lang' }),
  ASR('asr-so-1.7b', 'Somali · 1.7B', 'Adds Somali – by chrullis', '1.7B', [
    part('mradermacher/Qwen3-ASR-1.7B-Somali-GGUF', '846ff80a2054147bd6f85e419c990cf2066c45d0', 'Qwen3-ASR-1.7B-Somali.Q8_0.gguf', 'model.gguf', 1834423136, '097f68f05d9ca4700383e7188986ff53d2c6f9e446fe2eb08141f3e41c6abbc0'),
    part('mradermacher/Qwen3-ASR-1.7B-Somali-GGUF', '846ff80a2054147bd6f85e419c990cf2066c45d0', 'Qwen3-ASR-1.7B-Somali.mmproj-Q8_0.gguf', 'mmproj.gguf', 355709792, '5f165591047cd7bc6da345d29858adbf4aeba1a656c56359323ca69af49ea8e5'),
  ], 5, { license: 'Apache-2.0', group: 'lang' }),
  ASR('asr-kk-0.6b', 'Kazakh · 0.6B', 'Adds Kazakh – by ai4kazakh; for non-commercial use only', '0.6B', [
    part('mradermacher/qwen3-asr-0.6b-kazakh-GGUF', 'efbcaf44a30c0be450493dac83910932c87d073a', 'qwen3-asr-0.6b-kazakh.Q8_0.gguf', 'model.gguf', 639444608, '8e2baec72992f17baf59fd804671666236448e2b27a08586591768dc6496bc88'),
    part('mradermacher/qwen3-asr-0.6b-kazakh-GGUF', 'efbcaf44a30c0be450493dac83910932c87d073a', 'qwen3-asr-0.6b-kazakh.mmproj-Q8_0.gguf', 'mmproj.gguf', 214393664, '55dee80726db353fd638e44e5b920956bd7831d4db3f3c1f87b650083c277b04'),
  ], 3, { license: 'CC-BY-NC-4.0', group: 'lang' }),
];

/** The languages Qwen3-ASR transcribes (its own names for them: the model is told one by this name). */
export const ASR_LANGUAGES = ['Arabic', 'Cantonese', 'Chinese', 'Czech', 'Danish', 'Dutch', 'English', 'Filipino', 'Finnish', 'French', 'German', 'Greek', 'Hindi', 'Hungarian', 'Indonesian', 'Italian', 'Japanese', 'Korean', 'Macedonian', 'Malay', 'Persian', 'Polish', 'Portuguese', 'Romanian', 'Russian', 'Spanish', 'Swedish', 'Thai', 'Turkish', 'Vietnamese'];
export const cleanAsrLanguage = (v) => (ASR_LANGUAGES.includes(v) ? v : '');

/**
 * What the recording is (decision 423), and what that changes in the engine (asr_engine.cpp tuning()): measured on
 * test recordings, the ones kept here are the ones that changed the result.
 */
export const ASR_KINDS = [
  { id: 'talk', name: 'Talk, a meeting, a lecture', hint: 'Speech. A recording from across a room or with echo comes out clearly better with a 1.7B model.' },
  { id: 'soft', name: 'Soft-spoken, whisper, ASMR', hint: 'Raised up to +40 dB, very quiet sounds still count, and a word said over and over is kept.' },
  { id: 'song', name: 'Song, chant, repeated words', hint: 'A chorus or a line said again and again is kept – in Talk, a run of the same words is taken for the model stuck on them.' },
];
export const cleanAsrKind = (v) => (ASR_KINDS.some((k) => k.id === v) ? v : 'talk');
/** Names and terms to expect, as the engine is given them: one line, at most 300 characters. */
export const cleanAsrWords = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 300);

/** Languages offered to translate into: the common ones, and any typed in. */
export const TRANSLATE_TO = ['English', 'Filipino', 'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Japanese', 'Korean', 'Chinese (Simplified)', 'Chinese (Traditional)', 'Indonesian', 'Vietnamese', 'Thai', 'Hindi', 'Arabic', 'Russian', 'Turkish', 'Dutch', 'Polish'];

/** 75 → "1:15", 3725 → "1:02:05". */
export function fmtTime(s) {
  const t = Math.max(0, Math.floor(Number(s) || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const spoken = (pieces) => (pieces || []).filter((p) => p && String(p.text || '').trim());

/** The transcript as text: one paragraph per piece, with "[1:15]" before each when `times`. */
export function transcriptText(pieces, { times = false } = {}) {
  return spoken(pieces)
    .map((p) => (times ? `[${fmtTime(p.start)}] ` : '') + String(p.text).trim())
    .join('\n\n');
}

const srtTime = (s) => {
  const ms = Math.max(0, Math.round((Number(s) || 0) * 1000));
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${sec},${String(ms % 1000).padStart(3, '0')}`;
};

/** Subtitles (.srt): one cue per piece, its sentences split so none is a wall of text on screen. */
export function transcriptSrt(pieces) {
  const cues = [];
  for (const p of spoken(pieces)) {
    const sentences = String(p.text).trim().match(/[^.!?。！？]+[.!?。！？]*["”’)]*\s*/g) || [String(p.text)];
    // grouped into cues of up to ~90 characters, timed by their share of the piece's characters
    const groups = [];
    for (const s of sentences) {
      const last = groups[groups.length - 1];
      if (last && (last + s).length <= 90) groups[groups.length - 1] = last + s;
      else groups.push(s);
    }
    const total = groups.reduce((n, g) => n + g.length, 0) || 1;
    let t = Number(p.start) || 0;
    const span = Math.max(0, (Number(p.end) || 0) - t);
    for (const g of groups) {
      const end = t + (span * g.length) / total;
      cues.push([t, end, g.trim()]);
      t = end;
    }
  }
  return cues.map(([a, b, text], i) => `${i + 1}\n${srtTime(a)} --> ${srtTime(b)}\n${text}\n`).join('\n');
}

/** The most-named language of the pieces (what the model heard), or ''. */
export function mainLanguage(pieces) {
  const n = new Map();
  for (const p of spoken(pieces)) if (p.language) n.set(p.language, (n.get(p.language) || 0) + String(p.text).length);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

/**
 * The transcript in parts a chat model translates one at a time (a long recording is more than one reply can hold):
 * whole pieces, up to about `max` characters each, with their times.
 */
export function translateParts(pieces, max = 3500) {
  const parts = [];
  let cur = [];
  let len = 0;
  for (const p of spoken(pieces)) {
    const n = String(p.text).length;
    if (cur.length && len + n > max) {
      parts.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(p);
    len += n;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

/** The request for one part: the text, its time marks kept, nothing added. */
export function translateMessages(pieces, target, { times = false, from = '' } = {}) {
  const text = transcriptText(pieces, { times });
  return [
    {
      role: 'system',
      content:
        `You translate transcripts of recorded speech${from ? ` from ${from}` : ''} into ${target}. Translate everything, faithfully and naturally, keeping the meaning, tone and names. ` +
        (times ? 'Keep every time mark like [1:15] exactly where it is, at the start of its paragraph. ' : '') +
        'Keep the paragraphs. Reply with the translation only – no notes, no introduction, no quotation marks around it. Speech recognition can mishear a word: translate what was most likely said.',
    },
    { role: 'user', content: text },
  ];
}

/**
 * A translation written with the transcript's time marks ("[1:15] …") → pieces with those times (for subtitles and the
 * Times switch), matched to the original pieces by their marks. null when the marks did not come back.
 */
export function parseTimed(text, pieces) {
  const src = spoken(pieces);
  const byMark = new Map(src.map((p) => [fmtTime(p.start), p]));
  const out = [];
  const re = /^\[((?:\d+:)?\d{1,2}:\d{2})\]\s*/gm;
  const marks = [...String(text || '').matchAll(re)];
  if (!marks.length) return null;
  marks.forEach((m, i) => {
    const p = byMark.get(m[1]);
    const body = String(text).slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : undefined).trim();
    if (p && body) out.push({ start: p.start, end: p.end, language: '', text: body });
    else if (body && out.length) out[out.length - 1].text += '\n\n' + body;
  });
  return out.length >= Math.ceil(src.length / 2) ? out : null;
}

/** A file name for what is saved: "interview.m4a" → "interview.txt" / "interview (English).txt". */
export function outName(name, ext, lang = '') {
  const base = String(name || 'recording').replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'recording';
  return `${base}${lang ? ` (${lang})` : ''}.${ext}`;
}

/** Minutes the phone will take, roughly: ~3× faster than the audio for 0.6B, ~1.5× for 1.7B. */
export const etaSeconds = (seconds, modelId) => (Number(seconds) || 0) / (ASR_MODELS.find((m) => m.id === modelId)?.params === '1.7B' ? 1.5 : 3);

/**
 * Where a speech model runs. LiteRT-LM (decision 424): its text part on the CPU or the GPU (the audio encoder is on the
 * CPU either way). llama.cpp (decision 425): the CPU, or a Snapdragon's NPU through llama.cpp's Hexagon backend –
 * experimental there, so the CPU takes over when the NPU will not. A LiteRT graph built for the 8 Elite's NPU
 * (decision 426): there only.
 */
export const ASR_BACKENDS = [
  { id: 'cpu', name: 'CPU', runtimes: ['llama', 'litert'] },
  { id: 'gpu', name: 'GPU', runtimes: ['litert'] },
  // decision 484: the text written on the CPU (four pieces at a time) while the audio is heard – most of the time – on
  // the GPU (llama.cpp's OpenCL backend, the Adreno), or on the NPU. Back to the CPU, said, when that device fails
  { id: 'gpu-hear', name: 'CPU + GPU for hearing', runtimes: ['llama'] },
  { id: 'npu-hear', name: 'CPU + NPU for hearing (experimental)', runtimes: ['llama'] },
  { id: 'npu', name: 'NPU (experimental)', runtimes: ['llama'] },
  { id: 'npu', name: 'NPU', runtimes: ['litert-npu'] },
];
/** How the Done line names where it ran. */
export const BACKEND_LABEL = { cpu: 'CPU', gpu: 'GPU', npu: 'NPU', 'gpu-hear': 'CPU, heard on the GPU', 'npu-hear': 'CPU, heard on the NPU' };
/** LiteRT runs it – LiteRT-LM, or LiteRT on the NPU: words to expect cannot reach either. */
/** A speech model whose build is known to give wrong text (decision 461): not offered, and not picked to transcribe. */
export const asrBroken = (m) => (m?.broken ? String(m.broken) : '');
export const isLitertAsr = (m) => m?.runtime === 'litert' || m?.runtime === 'litert-npu';
export const runtimeOf = (m) => (m?.runtime === 'litert' || m?.runtime === 'litert-npu' ? m.runtime : 'llama');
export const backendsFor = (m) => ASR_BACKENDS.filter((b) => b.runtimes.includes(runtimeOf(m)));
export const cleanAsrBackend = (v, m) => {
  const list = backendsFor(m);
  return list.some((b) => b.id === v) ? v : list[0].id;
};

// ---------- the native plugin ----------
const Plugin = globalThis.__ocmAsr || (Capacitor.isNativePlatform() ? registerPlugin('Asr') : null); // tests put a stand-in in
export const canTranscribe = () => !!Plugin;
export const pickAudio = () => Plugin.pick();
export const audioInfo = (source) => Plugin.info({ source });
export const cancelTranscribe = (id) => Plugin?.cancel({ id }).catch(() => {});

/**
 * A file (content:// or a path) → its transcript. onPiece({ start, end, language, text }) as each piece is done;
 * onProgress({ stage, done, total }). → { pieces, seconds, ms, cancelled, engine, backend, fallback? } – fallback: why
 * it ran on the CPU instead of the GPU or NPU asked for
 */
export async function transcribe(id, source, { model, language = '', kind = 'talk', words = '', backend = 'cpu', onPiece, onProgress } = {}) {
  if (!Plugin) throw new Error('Transcribing runs in the Android app');
  // for the model log: loaded for this recording, and let go with its end
  let asked = null;
  let heard = false;
  const subs = await Promise.all([
    Plugin.addListener('asrPiece', (e) => e.id === id && ((heard = true), onPiece?.(e))),
    Plugin.addListener('asrProgress', (e) => {
      if (e.id !== id) return;
      if (e.stage === 'loading') asked ||= modelAsked({ kind: 'speech', model: model?.name, why: String(id).startsWith('clone-') ? 'writing down a voice’s recording' : 'Transcribe audio' });
      onProgress?.(e);
    }),
  ]);
  try {
    const litert = isLitertAsr(model);
    const r = await Plugin.transcribe({
      id,
      source,
      folder: model.file,
      language: cleanAsrLanguage(language),
      kind: cleanAsrKind(kind),
      words: litert ? '' : cleanAsrWords(words),
      runtime: runtimeOf(model),
      backend: cleanAsrBackend(backend, model),
    });
    modelAnswered(asked, { backend: r?.backend });
    if (asked) modelFreed('speech', r?.cancelled ? 'you stopped it' : 'the recording was done');
    if (r?.freedNpu) modelFreed('picture', 'speech on the NPU was needed');
    return r;
  } catch (e) {
    modelAnswered(asked, {}, heard ? '' : e?.message);
    if (asked) modelFreed('speech', `it failed: ${String(e?.message || e).split(':')[0]}`);
    throw e;
  } finally {
    for (const s of subs) s?.remove?.();
  }
}
