// On-device models (decision 292): the catalogue, which of them suit this phone, and how a chat's messages are handed
// to a model running on it. Files are pinned to a Hugging Face commit with their size and SHA-256, so a download is
// checked and can never change under you. Text models run on Google's LiteRT-LM (.litertlm); images on local-dream's
// Stable Diffusion engine (MNN), credited in the Models sheet and docs/THIRD_PARTY.md.
import { RP_SAMPLERS } from './rpsamplers.js';
import { P } from './prompts.js';

const HF = 'https://huggingface.co';
const file = (repo, commit, path) => `${HF}/${repo}/resolve/${commit}/${path}`;
export const GB = 1024 ** 3;

/**
 * quality: a rough rank for picking (higher = better answers); minRam: the phone's RAM (GB, as Android reports it,
 * a bit under the box number) below which it is not offered as a pick.
 */
export const TEXT_MODELS = [
  {
    id: 'qwen3.5-0.8b',
    name: 'Qwen 3.5 0.8B',
    desc: 'Tiny and very fast – quick questions, rewriting, titles',
    repo: 'litert-community/Qwen3.5-0.8B',
    commit: '7c656dc9e84b135df6b702e54fbe14a05c67abb8',
    path: 'Qwen3.5-0.8B_mixed48_h1024.litertlm',
    size: 486539264,
    sha256: '61c65dbcaa86461184df1b60a82941c5d3e65fb535411d1b2192ccf222e98b35',
    license: 'Apache-2.0',
    params: '0.8B',
    quality: 1,
    minRam: 3,
    ctx: 4096,
  },
  {
    id: 'qwen3-1.7b',
    name: 'Qwen 3 1.7B',
    desc: 'Small, fast, and a thinker – everyday chat on any phone',
    repo: 'litert-community/Qwen3-1.7B',
    commit: 'c421cc3775575372ac2ca4aa1bebc97300ae36b6',
    path: 'Qwen3-1.7B_dynamic_wi4b32_afp32.litertlm',
    size: 977184032,
    sha256: '2a72330b504a6596d53a2c00923c57173b10f1b83e6a541213ffec08d1fc5de8',
    license: 'Apache-2.0',
    params: '1.7B',
    quality: 2,
    minRam: 4,
    ctx: 4096,
  },
  {
    id: 'gemma-4-e2b',
    draft: true, // a draft head for speculative decoding: faster on the GPU (decision 294)
    name: 'Gemma 4 E2B',
    desc: "Google's phone model – fast on the GPU, good all-round answers",
    repo: 'litert-community/gemma-4-E2B-it-litert-lm',
    commit: '2e12bfd869b2962984f97a1f2a26807316d534cc',
    path: 'gemma-4-E2B-it.litertlm',
    size: 2588147712,
    sha256: '181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c',
    license: 'Apache-2.0',
    params: '2B (5B with its embeddings)',
    quality: 3,
    minRam: 5.5,
    ctx: 8192,
    gpu: true,
  },
  {
    id: 'qwen3.5-4b',
    name: 'Qwen 3.5 4B',
    desc: 'Stronger reasoning and writing; wants a newer phone',
    repo: 'litert-community/Qwen3.5-4B',
    commit: 'fbb2224ddec0ae5e4c834547c2e2fc326736477a',
    path: 'Qwen3.5-4B_mixed_int4_gpu_composite_v0190.litertlm',
    size: 2712846336,
    sha256: 'fd3e26a66c61f50dbb00013b612f0a3f12a006cdea056879bd66b5458e2f01b2',
    license: 'Apache-2.0',
    params: '4B',
    quality: 4,
    minRam: 7.5,
    ctx: 8192,
    gpu: true,
  },
  {
    id: 'gemma-4-e4b',
    draft: true, // a draft head for speculative decoding: faster on the GPU (decision 294)
    name: 'Gemma 4 E4B',
    desc: "Google's bigger phone model – the best answers that fit 8 GB+",
    repo: 'litert-community/gemma-4-E4B-it-litert-lm',
    commit: 'f254b5ba6e36f7d89cc7892e268e9877bc20f0a0',
    path: 'gemma-4-E4B-it.litertlm',
    size: 3659530240,
    sha256: '0b2a8980ce155fd97673d8e820b4d29d9c7d99b8fa6806f425d969b145bd52e0',
    license: 'Apache-2.0',
    params: '4B (8B with its embeddings)',
    quality: 5,
    minRam: 7.5,
    ctx: 8192,
    gpu: true,
  },
  {
    id: 'gemma-4-12b',
    draft: true, // a draft head for speculative decoding: faster on the GPU (decision 294)
    name: 'Gemma 4 12B',
    desc: 'Near-cloud answers for 16 GB phones – slow, and warm',
    repo: 'litert-community/gemma-4-12B-it-litert-lm',
    commit: '689ac189e26fa5ca9b59b9f9e067690c1be3810b',
    path: 'gemma-4-12B-it.litertlm',
    size: 6883278368,
    sha256: '58fd31b778ca2c21c80d634fb34fc5a89d11d563a38dfd3cbf1b40dbf252a8b6',
    license: 'Apache-2.0',
    params: '12B',
    quality: 6,
    minRam: 15,
    ctx: 8192,
    gpu: true,
  },
];

/**
 * GGUF models (decision 296): run by llama.cpp on the phone's CPU, so any model on Hugging Face in llama.cpp's format
 * works – these are the ones offered first. "mtp": the file carries Qwen 3.5's MTP head, which can guess tokens ahead
 * (whether that is faster on a phone is measured there – the speed test in the Models sheet).
 */
const gguf = (m) => ({ ...m, engine: 'llama', file: `${m.id}.gguf`, ctx: m.ctx || 4096 });
export const GGUF_MODELS = [
  gguf({
    id: 'lfm3-1.7b',
    name: 'LFM3 1.7B',
    desc: "Liquid AI's fast small model – quick chat and tool-style tasks on any phone",
    repo: 'LiquidAI/LFM3-1.7B-GGUF',
    commit: 'bad5729bba61d076fff20d2548e62526665af215',
    path: 'LFM3-1.7B-Q4_K_M.gguf',
    size: 1099627808,
    sha256: '3793e1e6e2266919d6e015287221b41100175a98eddaba92e111aed3b05c93c4',
    license: 'LFM Open License 1.0',
    params: '1.7B',
    quality: 2.5,
    minRam: 4,
  }),
  gguf({
    id: 'qwen3.5-2b-mtp',
    mtp: true,
    name: 'Qwen 3.5 2B (MTP)',
    desc: 'Small and capable, with its multi-token-prediction head',
    repo: 'unsloth/Qwen3.5-2B-MTP-GGUF',
    commit: 'e05864f8066d874d5f85aaff007ae57a2a7d1efe',
    path: 'Qwen3.5-2B-Q4_0.gguf',
    size: 1256787360,
    sha256: '5865aef7b9983e463901ad0683c7f11cde89c86420d239c7fb5f051ded7b070e',
    license: 'Apache-2.0',
    params: '2B',
    quality: 3.2,
    minRam: 4,
  }),
  gguf({
    id: 'k2-horizon-3.7b',
    name: 'K2 Horizon 3.7B',
    desc: 'Strong reasoning and writing for its size',
    repo: 'IFM/K2-Horizon-3.7B-GGUF',
    commit: '839b82cdd4e8b7c824b509172ae0cd1fab56576e',
    path: 'K2-Horizon-4B-Q4_K_M.gguf',
    size: 3156598144,
    sha256: '07773aed93890d4f5d08b421430000d5c8d73cefc74fbdc32e67d820f23207b2',
    license: 'Apache-2.0',
    params: '3.7B',
    quality: 4.3,
    minRam: 6,
  }),
  gguf({
    id: 'spark-x2.6-4b',
    name: 'Spark X2.6 4B',
    desc: 'The best agent and coding model at 4B (per Off Grid AI)',
    repo: 'XHToken/Spark-X2.6-4B-GGUF',
    commit: 'fe31f8d64890302cc3a1d365d700357b4b75ba77',
    path: 'Spark-X2.6-4B-Q4_K_M.gguf',
    size: 3543441312,
    sha256: '91cb2811aebb47ac916aa619d27d4cdd7f4143106b7917accb8ead4cd7f5cbd9',
    license: 'Apache-2.0',
    params: '4B',
    quality: 4.5,
    minRam: 6,
  }),
  gguf({
    id: 'qwen3.5-9b-mtp',
    mtp: true,
    name: 'Qwen 3.5 9B (MTP)',
    desc: 'Near-cloud answers for 12 GB+ phones – slow on the CPU',
    repo: 'unsloth/Qwen3.5-9B-MTP-GGUF',
    commit: '9716a636ee4bddc3fed678220b7a33dd2a4160ae',
    path: 'Qwen3.5-9B-Q4_0.gguf',
    size: 5551599968,
    sha256: '1b69b7e765387778195c044b5aa1db9c5232568f9dbdc4704b940f612b7d7498',
    license: 'Apache-2.0',
    params: '9B',
    quality: 5.5,
    minRam: 11,
  }),
];

// GGUFs found on Hugging Face and added in the Models sheet (kept in settings.ondevice.custom)
let customModels = [];
const CUSTOM_ID = /^hf-[0-9a-f]{12}$/;
// an entry read from settings (perhaps imported or synced) is checked, and its file name and room made again from it
const customOk = (m) => m && CUSTOM_ID.test(m.id) && m.engine === 'llama' && /^[0-9a-f]{64}$/.test(m.sha256) && (m.parts ? partsOk(m.parts) && m.id === splitId(m.parts) && m.path === m.parts[0].path && !isHelperGguf(m) && !isVisionGguf(m) : m.sha256.startsWith(m.id.slice(3)) && !SPLIT.test(m.path)) && m.size > 0 && okRepo(m.repo) && /^[0-9a-f]{40}$/.test(m.commit || '') && okPath(m.path);
// a model added before decision 429 named the first quant in its file name ("qat-q4_0" in a Q4_K file): its own again
const ownQuant = (m) => {
  const q = typeof m.path === 'string' ? quantOf(m.path) : '';
  if (!q || !m.params || m.params === 'GGUF' || m.params === q) return m;
  return { ...m, params: q, desc: String(m.desc || '').replace(` · ${m.params}`, ` · ${q}`) };
};
export const setCustomModels = (list) =>
  (customModels = (Array.isArray(list) ? list : [])
    .filter(customOk)
    .map(ownQuant)
    .map((m) => (m.parts ? { ...m, size: m.parts.reduce((n, p) => n + p.size, 0) } : m))
    .map((m) => ({ ...m, custom: true, ...customFiles(m), ctx: Math.round(Math.max(512, Math.min(4096, Number(m.ctx) || 4096))), ctxMax: Math.round(Math.max(0, Number(m.ctxMax) || 0)), mtp: !!m.mtp, minRam: ramFor(m.size, moeShare(m)), moe: moeShare(m) > 0, name: String(m.name || m.id).slice(0, 60), ...(isHelperGguf(m) ? { engine: 'helper', mtp: false, minRam: 1, desc: `Helper – guesses the next words for the models of ${m.repo}` } : isVisionGguf(m) ? { engine: 'vision', mtp: false, minRam: 1, desc: `Vision file – lets the models of ${m.repo} read pictures` } : {}) })));
/**
 * A small "mtp-…" GGUF (decision 459): a helper model that guesses ahead for the models of its repo – how ggml-org names
 * Gemma 4's ("mtp-gemma-4-E4B-it-Q8_0.gguf") and others copy it ("mtp-ggml-model-bf16.gguf") – not a model to chat
 * with. The engine checks it against the model before it uses it.
 */
export const isHelperGguf = (f) => /^mtp[-_]/i.test(String(f?.path || '').split('/').pop()) && Number(f?.size) > 0 && Number(f.size) < 1.5e9;
/**
 * A vision file (decision 544): the "mmproj…" GGUF beside a model that reads pictures (Gemma 3 and 4, SmolVLM…) – it
 * turns a picture into tokens the model reads. Not a model to chat with; used with the models of its own repo.
 */
export const isVisionGguf = (f) => /(^|[^a-z])mmproj([^a-z]|$)/i.test(String(f?.path || '').split('/').pop()) && Number(f?.size) > 0 && Number(f.size) < 4e9;
/** Helpers added from Hugging Face (decision 459), each for the models of its own repo. */
export const customHelpers = () => customModels.filter((m) => m.engine === 'helper');
/** Vision files added from Hugging Face (decision 544), each for the models of its own repo. */
export const customVisions = () => customModels.filter((m) => m.engine === 'vision');
/** Every text model the phone can run: LiteRT-LM's, the GGUF catalogue, and those added from Hugging Face. */
export const allTextModels = () => [...TEXT_MODELS, ...GGUF_MODELS, ...customModels.filter((m) => m.engine !== 'helper' && m.engine !== 'vision')];
/**
 * The vision files that fit this GGUF (decision 544): those added from its own repo, then ggml-org's for a Gemma 4 of
 * its size (by what the engine read from the file, else its name) – the ones on the phone first.
 */
export function visionsFor(m) {
  if (m?.engine !== 'llama') return [];
  const own = m.repo ? customModels.filter((v) => v.engine === 'vision' && v.repo === m.repo) : [];
  const info = modelInfo[m.id];
  const words = `${m.name || ''} ${m.path || ''} ${m.repo || ''}`;
  const made = info?.arch ? (info.arch === 'gemma4' ? VISIONS.filter((v) => v.nEmbd === Number(info.nEmbd)) : []) : m.arch && m.arch !== 'gemma4' ? [] : VISIONS.filter((v) => v.name_re.test(words));
  const all = [...own, ...made];
  return [...all.filter((v) => helpersHere.has(v.file)), ...all.filter((v) => !helpersHere.has(v.file))];
}
/** The vision file this model reads pictures with: one that fits it and is on the phone, or null. */
export const visionOn = (m) => {
  const v = visionsFor(m)[0];
  return v && helpersHere.has(v.file) ? v : null;
};

// the measured MTP choice per model (the speed test): how many tokens to draft, 0 = off
let draftChoice = {};
/** Where a GGUF is set to run: "gpu" (decision 309), "npu" (decision 427, experimental), else "cpu". */
export const llamaWhere = (s) => (s?.backend === 'gpu' || s?.backend === 'npu' ? s.backend : 'cpu');
export const setDraftChoices = (o) => (draftChoice = o && typeof o === 'object' ? o : {});
/** How many tokens the MTP head guesses ahead: the model's setting (on / off), else what the speed test measured. */
export const draftFor = (m) => {
  if (!m?.mtp) return 0;
  const mode = settingsOf(m).mtp;
  if (mode === 'off') return 0;
  // measured on the GPU or the CPU (no mark: the CPU, before decision 309): only used where it was measured. The
  // speed test tries 1 to 4 ahead (decision 346; localllm.js draftCounts); on: its count when it found one, else 2
  const c = draftChoice[m.id];
  const here = (c?.backend || 'cpu') === llamaWhere(settingsOf(m));
  const n = here ? Math.max(0, Math.min(4, Math.round(Number(c?.draft) || 0))) : 0;
  return mode === 'on' ? n || 2 : n;
};

// ---------- helper models that guess ahead for a GGUF without its own MTP head (decision 347) ----------
// Google's Gemma 4 "assistant" models, converted by ggml-org next to its Gemma 4 GGUFs: a small model that guesses the
// next tokens from the big one's own memory. The engine checks a helper against the model (kind, width, vocabulary)
// before it uses it, so a name that misleads costs nothing but the download.
const HELPER = (id, name, size, nEmbd, repo, commit, path, sha256) => ({ id, name, size, nEmbd, repo, commit, path, sha256, arch: 'gemma4', file: `${id}.gguf`, license: 'Apache-2.0', engine: 'helper', minRam: 1 });
export const HELPERS = [
  { ...HELPER('helper-gemma4-e2b', 'Gemma 4 E2B helper', 97817696, 1536, 'ggml-org/gemma-4-E2B-it-GGUF', '2a8538c2e2d4687953a86c422c7c623cfd022880', 'mtp-gemma-4-E2B-it-Q8_0.gguf', 'c4fba8d43b40c9fab8c3db15ca6ef00fd28192208753f1f038269c176437068a'), name_re: /gemma[-_ ]?4[-_ ]?e2b/i },
  { ...HELPER('helper-gemma4-e4b', 'Gemma 4 E4B helper', 98653280, 2560, 'ggml-org/gemma-4-E4B-it-GGUF', '8903cb408c7df39cde2ed15fac397e6d7be92951', 'mtp-gemma-4-E4B-it-Q8_0.gguf', 'f38ae62962657c7a6303c49bbb147e9ae23634e911cfa532fac0818c2e18b665'), name_re: /gemma[-_ ]?4[-_ ]?e4b/i },
];
// Gemma 4's vision files as ggml-org converted them (decision 544), in 8 bits: about half the size of the BF16 ones a
// fine-tune's repo often carries, and made for the same model – a fine-tune of its text part reads pictures with them
const VISION = (id, name, size, nEmbd, repo, commit, path, sha256, name_re) => ({ id, name, size, nEmbd, repo, commit, path, sha256, name_re, arch: 'gemma4', file: `${id}.gguf`, license: 'Apache-2.0', engine: 'vision', minRam: 1 });
export const VISIONS = [
  VISION('vision-gemma4-e2b', 'Gemma 4 E2B vision', 557368096, 1536, 'ggml-org/gemma-4-E2B-it-GGUF', '2a8538c2e2d4687953a86c422c7c623cfd022880', 'mmproj-gemma-4-E2B-it-Q8_0.gguf', '042cc2561806cd3b5cb5efb25cab76911e3100c43cc09d854904f921924b1429', /gemma[-_ ]?4[-_ ]?e2b/i),
  VISION('vision-gemma4-e4b', 'Gemma 4 E4B vision', 559874848, 2560, 'ggml-org/gemma-4-E4B-it-GGUF', '8903cb408c7df39cde2ed15fac397e6d7be92951', 'mmproj-gemma-4-E4B-it-Q8_0.gguf', '9257f21a0f5358204b4a612cff83fad2e56412f4f607f0049331ce60c0cf9d34', /gemma[-_ ]?4[-_ ]?e4b/i),
];
// what the engine said about each model when it loaded it (its kind and width), and the helpers on the phone
let modelInfo = {};
let helpersHere = new Set();
export const setModelInfo = (o) => (modelInfo = o && typeof o === 'object' ? o : {});
export const setHelpersOnPhone = (names) => (helpersHere = new Set(names || []));
/**
 * The helper made for this GGUF, or null: by what the engine read from the file when it last loaded it (Gemma 4 and
 * its width), else by its kind on Hugging Face and its name ("gemma-4-E2B…"). Not for a model with its own MTP head.
 */
export function helperFor(m) {
  if (!m || m.engine !== 'llama') return null;
  const info = modelInfo[m.id];
  // its own MTP head – unless the engine found none in a file named so (a Gemma 4 GGUF in an "…-MTP" repo, 347 review)
  if (m.mtp && !(info?.arch === 'gemma4' && info.ownHead === false)) return null;
  // one added from its own repo (decision 459) comes first: made for it, whatever its kind
  const own = customModels.find((h) => h.engine === 'helper' && h.repo === m.repo);
  if (own) return own;
  if (info?.arch) return info.arch === 'gemma4' ? HELPERS.find((h) => h.nEmbd === Number(info.nEmbd)) || null : null;
  if (m.arch && m.arch !== 'gemma4') return null;
  const words = `${m.name || ''} ${m.path || ''} ${m.repo || ''}`;
  return HELPERS.find((h) => h.name_re.test(words)) || null;
}
/** The helper this model guesses with: made for it and on the phone (its ⚙ "Helper model" on / off is draftFor's). */
export const helperOn = (m) => {
  const h = helperFor(m);
  return h && helpersHere.has(h.file) ? h : null;
};

/**
 * The threads that write a GGUF's replies as the speed test found fastest on this phone (decision 344; on the GPU too,
 * decision 346), or 0 (the CPU: the fast cores, at most 4; the GPU: 2). Only where it was measured, and not when the
 * model's setting names a count.
 */
export const measuredThreads = (m, where = llamaWhere(settingsOf(m))) => {
  const c = draftChoice[m?.id];
  if (!c || (c.backend || 'cpu') !== where || llamaWhere(settingsOf(m)) !== where) return 0;
  const n = Math.round(Number(c.threads) || 0);
  return n >= 1 && n <= 8 ? n : 0;
};

/** What the speed test found (decision 344): the threads, the MTP head, and the GPU against the CPU. */
export function speedLines(m, d) {
  const f = (x) => (Number(x) || 0).toFixed(1);
  const out = [];
  const n = d.threads ? ` with ${d.threads} CPU thread${d.threads === 1 ? '' : 's'}` : d.sweep?.length ? ' with the default threads' : '';
  // decision 429: with the NPU's sums it ran with
  const sums = d.backend === 'npu' && d.npuMath ? ` (${{ fast: 'standard', careful: 'careful', exact: 'most exact' }[d.npuMath] || d.npuMath} sums)` : '';
  const where = d.backend === 'gpu' || d.backend === 'npu' ? `On the ${d.backend.toUpperCase()}${sums}${n}` : d.threads ? `With ${d.threads} threads` : d.sweep?.length ? 'With the default threads' : 'Here';
  // decision 460: set to the GPU or the NPU, it ran on the CPU – first, so the numbers below are read as the CPU's
  if (d.fellBack?.from) out.push(`Set to the ${String(d.fellBack.from).toUpperCase()}, it ran on the CPU${d.fellBack.why ? `: ${d.fellBack.why}` : ''}.`);
  out.push(`${where}: ${f(d.draft ? d.mtp : d.plain)} tokens/s writing${d.read ? `, ${Math.round(d.read)} reading the chat` : ''}.`);
  if (d.sweep?.length > 1) out.push(`Threads tried: ${d.sweep.map((x) => `${x.threads} → ${f(x.tps)}`).join(', ')}.`);
  const own = Math.round(Number(settingsOf(m).threads) || 0);
  if (d.threads && own && own !== d.threads) out.push(`Its ⚙ setting of ${own} threads is kept – set CPU threads to the default to use ${d.threads}.`);
  // the model's own MTP head, or a helper model (decision 347)
  const head = m.mtp && !helperFor(m) ? 'MTP head' : 'Helper model';
  const guesses = m.mtp || d.helper != null;
  // not taken: with the engine's reason, else plainly (347 review: a missing reason fell through to "with it")
  if (d.helper === false) out.push(`Helper model not used${d.helperWhy ? `: ${d.helperWhy}` : ' – the engine did not take it'}.`);
  else if (guesses && d.mtp) out.push(`${head}: ${d.draft ? `on, guessing ${d.draft} ahead` : 'off'} – ${f(d.mtp)} tokens/s with it, ${f(d.plain)} without (${d.accepted || 0} of ${d.drafted || 0} guesses taken).`);
  if (guesses && d.helper !== false && d.drafts?.length > 1) out.push(`Guesses tried: ${d.drafts.map((x) => `${x.draft} ahead → ${f(x.tps)}`).join(', ')}.`);
  // what the engine fell back on (decision 347): attention without flash attention, a step split between the GPU and
  // the CPU. Two pieces is usual (llama.cpp looks the words up on the CPU, 347 review); more: some of the work is on
  // the CPU. The writing step's count ("pp / tg": the last)
  if (/^off \(/.test(d.fa || '')) out.push(`Flash attention ${d.fa}.`);
  if (d.stream) out.push(`Runs from storage: ${d.stream}.`); // decision 436
  const pieces = Number(String(d.splits || '').split('/').pop()) || 0;
  const dev = d.backend === 'npu' ? 'NPU' : 'GPU';
  if ((d.backend === 'gpu' || d.backend === 'npu') && pieces > 2) out.push(`Each word is written in ${pieces} pieces between the ${dev} and the CPU (2 is usual) – some of this model runs on the CPU${d.cpuParts ? ` (the CPU's part ${d.cpuParts})` : ''}.`);
  if (d.cpu) {
    const gpuW = d.draft ? d.mtp : d.plain;
    out.push(`On the CPU: ${f(d.cpu.tps)} tokens/s writing, ${Math.round(d.cpu.read)} reading.`);
    if (d.cpu.tps > gpuW * 1.15) out.push(`The CPU writes faster here – choose it in ⚙ Settings › Runs on${d.cpu.read < (d.read || 0) ? ` (the ${dev} still reads a long chat faster)` : ''}.`);
    // the NPU's gain is in reading (decision 427): said when it reads faster but writes slower
    else if (d.backend === 'npu' && (d.read || 0) > d.cpu.read * 1.15) out.push(`The NPU reads a long chat ${f((d.read || 0) / Math.max(1, d.cpu.read))}× as fast as the CPU.`);
  }
  return out;
}
// ---------- each phone model's own settings (the Models sheet's ⚙, decision 298) ----------
let modelSettings = {};
export const setModelSettings = (o) => (modelSettings = o && typeof o === 'object' ? o : {});
export const settingsOf = (m) => (m?.id && modelSettings[m.id]) || {};
export const CTX_STEPS = [2048, 4096, 8192, 16384, 32768];
export const OUT_STEPS = [256, 512, 1024, 2048, 4096];
/** The thinking budgets a GGUF may be given (decision 348): the longest thought, in tokens. */
export const THINK_STEPS = [256, 512, 1024, 2048];
/**
 * The chat lengths (tokens) a model may be given: a GGUF up to what it was trained on (when known; 32K at most on a
 * phone), a LiteRT-LM file up to the length it was built for.
 */
export function ctxChoices(m) {
  // a GGUF: up to what it was trained on – one added before that was read, and trained on less than 4K, stays at its own.
  // A LiteRT-LM file was converted for some longest chat this app cannot read from it (decision 307): up to 32K is
  // offered, and a length the file refused (the reply then went back to the model's own) is not offered again
  const refused = Number(settingsOf(m).ctxRefused) || 0;
  const max = m.engine === 'llama' ? Math.min(32768, m.ctxMax || (m.custom && m.ctx < 4096 ? m.ctx : 32768)) : Math.min(32768, m.ctxMax || 32768, refused ? refused - 1 : Infinity);
  return [...new Set([...CTX_STEPS.filter((n) => n <= max), m.ctx])].sort((a, b) => a - b);
}
const within = (x, lo, hi) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : undefined);
// DRY, XTC and Adaptive-P set in a GGUF's ⚙ (decision 612): used in roleplays, when the chat and its preset set none
const rpModelSamplers = (s) => Object.fromEntries(RP_SAMPLERS.map(([, name, , lo, hi]) => [name, within(s[name], lo, hi)]).filter(([, v]) => v !== undefined));
/** The model as it runs here: its entry with the user's settings applied (each checked, so an odd value is ignored). */
export function tuned(m) {
  if (!m) return m;
  const s = settingsOf(m);
  const ctx = ctxChoices(m).includes(Number(s.ctx)) ? Number(s.ctx) : m.ctx;
  return {
    ...m,
    ctx,
    maxOut: OUT_STEPS.includes(Number(s.maxOut)) ? Math.min(Number(s.maxOut), ctx / 2) : 0, // 0: the chat's or about a quarter of the room
    // guesses from the chat itself, up to 16 at once (decision 349): on unless set off
    ngram: m.engine === 'llama' && s.ngram !== 'off' ? 16 : 0,
    // the longest thought with 🧠 on (decision 348): 0, no limit
    thinkBudget: m.engine === 'llama' && THINK_STEPS.includes(Number(s.thinkBudget)) ? Number(s.thinkBudget) : 0,
    // the setting, else what the speed test found fastest (decision 344), else 0: the phone's fast cores
    threads: m.engine === 'llama' ? Math.round(within(s.threads, 1, 8) || 0) || measuredThreads(m, 'cpu') : 0,
    // the count the speed test found on the GPU (decision 346): sent apart, so a model the GPU did not take after all
    // runs with the CPU's own count, not the GPU's one or two
    // (on the NPU, its own count – decision 427)
    gpuThreads: m.engine === 'llama' && !(Number(s.threads) > 0) && llamaWhere(s) !== 'cpu' ? measuredThreads(m, llamaWhere(s)) : 0,
    // a helper model on the phone guesses ahead for it (decision 347): then it drafts as a model with an MTP head does.
    // Not on the NPU (decision 427): the engine does not load one there
    ...(m.engine === 'llama' && helperOn(m) && llamaWhere(s) !== 'npu' ? { mtp: true, helper: helperOn(m).file } : {}),
    // its vision file on the phone (decision 544): the model reads the chat's pictures (on the NPU too – the vision file
    // itself runs on the CPU there)
    ...(visionOn(m) ? { vision: visionOn(m).file } : {}),
    // LiteRT-LM: GPU, CPU or the GPU else the CPU; a GGUF: the CPU unless set to the GPU (decision 309) or the NPU (427)
    backend: m.engine === 'llama' ? llamaWhere(s) : ['gpu', 'cpu'].includes(s.backend) ? s.backend : 'auto',
    mtpMode: ['on', 'off'].includes(s.mtp) ? s.mtp : 'auto',
    samplers: { temperature: within(s.temperature, 0, 2), topK: within(s.topK == null ? s.topK : Math.round(s.topK), 1, 1000), topP: within(s.topP, 0.01, 1), minP: within(s.minP, 0, 1), repeatPenalty: within(s.repeatPenalty, 0.5, 3), ...rpModelSamplers(s) },
  };
}

const SD = { repo: 'xororz/sd-mnn', commit: '332f02a38932005d1f5af35c6dab0448f8b13996' };
const SD15_MODELS = [
  { id: 'sd-absolutereality', name: 'Absolute Reality', desc: 'Photo-like pictures (Stable Diffusion 1.5)', path: 'AbsoluteReality.zip', size: 1190041452, sha256: 'ef619a92e0efcca78c369aad46f9764a7ae3288ca66537a2a2c9cb2903fe0b30', style: 'realistic' },
  { id: 'sd-anythingv5', name: 'Anything V5', desc: 'Anime and illustration (Stable Diffusion 1.5)', path: 'AnythingV5.zip', size: 1191044427, sha256: '6183835e6b3f438a743ee16d4f929cb8bd2f20e50dc56d1a8eab0185e0734bbf', style: 'anime' },
  { id: 'sd-qteamix', name: 'QteaMix', desc: 'Cute, soft 3D-style characters (Stable Diffusion 1.5)', path: 'QteaMix.zip', size: 1191096924, sha256: 'b00654c8ddab20a699cf851e8ce13a17da7f19e4ed9e2dc40247595313c86761', style: 'cute' },
  { id: 'sd-chilloutmix', name: 'ChilloutMix', desc: 'Photo-like people and portraits (Stable Diffusion 1.5)', path: 'ChilloutMix.zip', size: 1203917293, sha256: '1fbd028a5e08dca3dde9ab8dc1b3922eb91962fa2599f1c0fcb6d44bdccd737b', style: 'realistic' },
  { id: 'sd-cuteyukimix', name: 'CuteYukiMix', desc: 'Soft, cute anime illustration (Stable Diffusion 1.5)', path: 'CuteYukiMix.zip', size: 1188112898, sha256: '32715edb416d32d65b8126799f229e972f5c905f68cab5081101b304725889fb', style: 'anime' },
].map((m) => ({ ...m, ...SD, license: 'CreativeML OpenRAIL-M', unzip: true, minRam: 5.5, params: 'SD 1.5', family: 'sd15' }));

/**
 * The bigger image models of local-dream v3 (decision 312) – on the NPU only, so for the phones whose NPU runtime ships
 * in the app (the Snapdragon 8 Elite). Pinned commits, each file checked.
 * - SDXL (xororz/sdxl-qnn): 1024 × 1024, other shapes cut from it; the DMD2 builds make a picture in 8 LCM steps.
 * - DiT (local-dream's DiT engine): Z-Image Turbo and FLUX.2 Klein 4B, made from several files into one folder under
 *   the names the engine expects; guidance-distilled (CFG 1), any size from 512 to 2048.
 */
const SDXL = { repo: 'xororz/sdxl-qnn', commit: 'ead90f4635e21e7412b8200a5efd220b0193beeb' };
const SDXL_MODELS = [
  { id: 'sdxl-illustrious', name: 'Illustrious XL v16', desc: 'Anime and illustration, 1024 × 1024 (SDXL)', path: 'illustrious_v16_qnn2.28_8gen3.zip', size: 3726876852, sha256: 'dec2d0b44437141a00a23f517d940e1143fa5f6f030bb7265fb1ba6c273e7271', style: 'anime', license: 'Illustrious XL licence (SDXL OpenRAIL++)' },
  { id: 'sdxl-illustrious-dmd2', name: 'Illustrious XL v16 · fast', desc: 'Anime and illustration in 8 steps (SDXL, DMD2)', path: 'illustrious_v16_dmd2_qnn2.28_8gen3.zip', size: 3722127035, sha256: '8b032c91982c40f5e3dec2e7f2dd91211df2442bb397f92cfca28e99208fa979', style: 'anime', license: 'Illustrious XL licence; DMD2 CC BY-NC 4.0', defaults: { steps: 8, cfg: 1, sampler: 'lcm' } },
  { id: 'sdxl-cyberrealistic', name: 'CyberRealistic XL v10', desc: 'Photo-like pictures, 1024 × 1024 (SDXL)', path: 'cyber_realistic_v10_qnn2.28_8gen3.zip', size: 3745235842, sha256: '2af39e9c80629a27406112e91627657981b50f28b477e7adaf9415d886e08ea2', style: 'realistic', license: 'CreativeML OpenRAIL++-M' },
  { id: 'sdxl-cyberrealistic-dmd2', name: 'CyberRealistic XL v10 · fast', desc: 'Photo-like pictures in 8 steps (SDXL, DMD2)', path: 'cyber_realistic_v10_dmd2_qnn2.28_8gen3.zip', size: 3745395451, sha256: '14a15fe451c27fb810cf3407f183e68e97ca7a409eed2daa0a1aba86a57ebb05', style: 'realistic', license: 'CreativeML OpenRAIL++-M; DMD2 CC BY-NC 4.0', defaults: { steps: 8, cfg: 1, sampler: 'lcm' } },
].map((m) => ({ ...SDXL, ...m, unzip: true, minRam: 8, params: 'SDXL', family: 'sdxl', npuOnly: true, sides: [1024] }));

// CircleStone Labs' Anima (with Comfy Org; 2B, on NVIDIA Cosmos-Predict2, Qwen3 0.6B text encoder, Qwen-Image VAE) and
// community fine-tunes of it, as Turbo builds for the NPU by local-dream's author (8 Gen 3 and newer, so the 8 Elite).
// Each zip's own config.json: Euler, 10 steps, CFG 1 (decision 319)
// Anima Turbo on the app's own engine (decisions 324, 346): made for 8 steps at CFG 1; CircleStone advises 8–12, so 10
// and 12 are offered as finer (decision 356), 6 and 4 as faster; 16, 20 and 24 for whoever wants to try more (decision
// 363: the engine takes 1–50, and a home-built merge – JANIMA's base was made for 24–30 – may gain from them)
export const TURBO_STEPS = [24, 20, 16, 12, 10, 8, 6, 4];
const ANIMA = { repo: 'xororz/anima-qnn', commit: '69016e97f681a6de9aa34e55222c2ba697b7ec8e', license: 'CircleStone Labs Non-Commercial License', defaults: { steps: 10, cfg: 1, sampler: 'euler' } };
const ANIMA_MODELS = [
  { id: 'anima-base-turbo', name: 'Anima · Turbo', desc: "CircleStone's Anima: anime and illustration from tags or plain words, in 10 steps", path: 'anima_base_v1_turbo_qnn2.28_8gen3.zip', size: 4290828128, sha256: 'c9e21f7bd437581502088af62cdd0eb3c15c51d317a81e60ee2207b6f664b942' },
  { id: 'anima-wai-turbo', name: 'WAI Anima v1 · Turbo', desc: 'Anima tuned for clean, bright anime pictures', path: 'wai_anima_v1_turbo_qnn2.28_8gen3.zip', size: 4281870655, sha256: 'e91ee46cc9cb0fcfba1cd32faf9f710d0aa25a8cd63ac731cbc564b880ced2cd' },
  { id: 'anima-novaanime3-turbo', name: 'NovaAnime v3 · Turbo', desc: 'Anima tuned for anime (NovaAnime)', path: 'novaanime_v3_turbo_qnn2.28_8gen3.zip', size: 4292018537, sha256: '77e6de27cd1e9fbe36f5a3f05f63ceed516573ee0d0a47905bd11b1f8725e266' },
  { id: 'anima-novaanime25-turbo', name: 'NovaAnime v2.5 · Turbo', desc: 'Anima tuned for anime (NovaAnime, the earlier version)', path: 'novaanime_v2.5_turbo_qnn2.28_8gen3.zip', size: 4290744025, sha256: '9539b25543f5d07aaeb7b393be63c800288bfbffadf237bbff7119efeaaf2e77' },
  { id: 'anima-animayume-turbo', name: 'AnimaYume v1 · Turbo', desc: 'Anima tuned for a soft anime look', path: 'animayume_v1_turbo_qnn2.28_8gen3.zip', size: 4287096388, sha256: '8f8127dc04bc0cd72ab9a1a99ec5668f813238e4f8f9a07220234f9ab11d868f' },
  { id: 'anima-miaomiao-turbo', name: 'Miaomiao v1.4 · Turbo', desc: 'Anima tuned for anime (Miaomiao)', path: 'miaomiao_v1.4_turbo_qnn2.28_8gen3.zip', size: 4299044507, sha256: '2e8f5b8f26f03486a3eba8d7b1e81b73975525a7113166cee484db8fe2d251f1' },
  { id: 'anima-rinflanime-turbo', name: 'Rin Flanime v1 · Turbo', desc: 'Anima tuned for flat-colour anime', path: 'rin_flanime_v1_turbo_qnn2.28_8gen3.zip', size: 4854654219, sha256: 'e99dc63e7f2d6c125a44dbf0a347c011395fc60adc9a796cc5d02f1ee9e75b8c' },
  { id: 'anima-samrealistic-turbo', name: 'Sam Anima Realistic v2.3 · Turbo', desc: 'Anima tuned towards a more realistic look', path: 'sam_anima_realistic_v2.3_turbo_qnn2.28_8gen3.zip', size: 4290163015, sha256: 'c3b850e362be40315b9cc537488537bddea52f34eb0675704e442ef63ae2cd53', style: 'realistic' },
  { id: 'anima-cyberrealistic-turbo', name: 'CyberRealistic Anima v3 · Turbo', desc: 'Anima tuned for photo-like pictures (CyberRealistic)', path: 'cyberrealistic_v3_turbo_qnn2.28_8gen3.zip', size: 4853683064, sha256: 'a2d3526981239e1e24bea1c469422e142926a35736f33d0bbb427a462f51ca74', style: 'realistic' },
// each unpacks to 5.73 GB (all nine checked): the free-space check counts that, not the zip's size
// Turbo builds (CFG 1, 8–12 steps as CircleStone advises): 10 as made, 12 finer, 8 and 6 faster (decision 355)
].map((m) => ({ style: 'anime', ...ANIMA, ...m, unzip: true, unpacked: 5734000000, minRam: 10, params: 'Anima 2B', family: 'anima', npuOnly: true, sides: [1024], stepChoices: [12, 10, 8, 6] }));

// a file of a DiT model: [repo, commit, path in the repo, name in the model's folder, bytes, sha256]
const dit = (repo, commit, path, local, size, sha256) => ({ repo, commit, path, local, size, sha256 });
const QWEN3_4B_Q4 = (repo, commit) => dit(repo, commit, 'llm.gguf', 'llm.gguf', 2262670048, 'd16827df1afc5231db8811bdc8b6ca7f4f845600f6ebca55ec0f6ae53ea8b481');
const QWEN3_TOKENIZER = dit('Qwen/Qwen3-4B', '1cfa9a7208912126459214e8b04321603b3df60c', 'tokenizer.json', 'tokenizer.json', 11422654, 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4');
// shared parts of the decision 316 models (the same files local-dream's app takes)
const KLEIN_VAE = dit('zhiyuanasad/flux2_klein_adreno', '233d195563e9f3edeb7c85c6f2b46cb9e7315411', 'vae.safetensors', 'vae.safetensors', 336213556, 'd64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5');
const QWEN3_8B_Q4 = dit('bartowski/Qwen_Qwen3-8B-GGUF', '0b69f75b7472688e6808490aa2b85efdb81b5ce7', 'Qwen_Qwen3-8B-Q4_0.gguf', 'llm.gguf', 4787332640, 'c9bd6e5597ad3a70ef5b9a0acb995f739e545c5f16cbdf52b1c78835172b893c');
const QWEN3_VL_4B_Q4 = dit('bartowski/Qwen_Qwen3-VL-4B-Instruct-GGUF', '30cab06d3c6ade289ddc97a9d7c75c2b847ff32a', 'Qwen_Qwen3-VL-4B-Instruct-Q4_0.gguf', 'llm.gguf', 2375774112, 'e3cd49fa176a75aa91c01dc1922aec7cbb69d83e6e7b0c954aca3758ad32d094');
const QWEN3_VL_TOKENIZER = (repo, commit) => dit(repo, commit, 'tokenizer.json', 'tokenizer.json', 7032403, 'a5d85b6dcc535e6b93115a9ef287e6132fdbf30270da6218194ba742261173c7');
// Qwen Image 2.1 (and Turbo) after its DiT: Qwen3-VL 8B reads the prompt and the pictures to take from
const QWEN_IMAGE_REST = [
  dit('bartowski/Qwen_Qwen3-VL-8B-Instruct-GGUF', '6398fcccbd940691854d2cffd85b435ed8eee4ca', 'Qwen_Qwen3-VL-8B-Instruct-Q4_0.gguf', 'llm.gguf', 4787333600, 'd8c6a8e4c7c00a2502f0491e3b780ac5c1466fad23a1ad4b0beec019071edbc9'),
  dit('bartowski/Qwen_Qwen3-VL-8B-Instruct-GGUF', '6398fcccbd940691854d2cffd85b435ed8eee4ca', 'mmproj-Qwen_Qwen3-VL-8B-Instruct-f16.gguf', 'llm_vision.gguf', 1159029920, '8c3872ce326ac133cf3c383c83e84c76f03bd5c35d1789a746fa7b4b13f69229'),
  QWEN3_VL_TOKENIZER('Qwen/Qwen3-VL-8B-Instruct', '0c351dd01ed87e9c1b53cbc748cba10e6187ff3b'),
  dit('Comfy-Org/Qwen-Image-2.1', 'aacf31a6d48e707f352ecba714cee0680da3479b', 'vae/qwen_image_2.1_vae_bf16.safetensors', 'vae.safetensors', 675509688, 'bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9'),
];
const DIT_MODELS = [
  {
    id: 'dit-zimage-turbo',
    name: 'Z-Image Turbo',
    desc: 'Photo-quality pictures in 8 steps, with readable text (Tongyi-MAI, 6B)',
    family: 'zimage',
    style: 'realistic',
    license: 'Apache-2.0',
    defaults: { steps: 8, cfg: 1, size: 1024 },
    files: [
      dit('Kijai/Z-Image_comfy_fp8_scaled', '952c72754beb38038a35c87a03a6da85d8232278', 'z-image-turbo_fp8_scaled_e4m3fn_KJ.safetensors', 'dit.safetensors', 6158115074, '59610861d46ae8d5d1d371ab7b2532ce64c0835052b395551a8550fa0e3eb3cf'),
      QWEN3_4B_Q4('zhiyuanasad/z_image_turbo_adreno', '63709f2e05e6e7b8c70f8060ff05cb5084cf7372'),
      dit('zhiyuanasad/z_image_turbo_adreno', '63709f2e05e6e7b8c70f8060ff05cb5084cf7372', 'vae.safetensors', 'vae.safetensors', 335304388, 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38'),
      dit('Tongyi-MAI/Z-Image-Turbo', 'f332072aa78be7aecdf3ee76d5c247082da564a6', 'tokenizer/tokenizer.json', 'tokenizer.json', 11422654, 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4'),
    ],
  },
  {
    id: 'dit-flux2-klein-4b',
    name: 'FLUX.2 Klein 4B',
    desc: 'Sharp, varied pictures in 4 steps (Black Forest Labs)',
    family: 'klein',
    style: 'realistic',
    license: 'Apache-2.0',
    defaults: { steps: 4, cfg: 1, size: 1024 },
    files: [
      dit('black-forest-labs/FLUX.2-klein-4b-fp8', '5b4408e59397a4a37ccb46afe426d8ed86379441', 'flux-2-klein-4b-fp8.safetensors', 'dit.safetensors', 4070624520, '97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6'),
      QWEN3_4B_Q4('zhiyuanasad/flux2_klein_adreno', '233d195563e9f3edeb7c85c6f2b46cb9e7315411'),
      dit('zhiyuanasad/flux2_klein_adreno', '233d195563e9f3edeb7c85c6f2b46cb9e7315411', 'vae.safetensors', 'vae.safetensors', 336213556, 'd64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5'),
      QWEN3_TOKENIZER,
    ],
  },
  // decision 316: the rest of local-dream v3's DiT models, from the files its app takes (Model.kt), pinned and checked
  {
    id: 'dit-flux2-klein-9b',
    name: 'FLUX.2 Klein 9B',
    desc: 'The larger Klein: more detail and better hands, in 4 steps; edits with pictures (Black Forest Labs)',
    family: 'klein',
    style: 'realistic',
    license: 'FLUX Non-Commercial License',
    defaults: { steps: 4, cfg: 1, size: 1024 },
    files: [
      dit('leejet/FLUX.2-klein-9B-GGUF', 'cc588497a95ffc2937ebbd6b9b3916a11ada6e5b', 'flux-2-klein-9b-Q4_0.gguf', 'dit.gguf', 5616208032, 'a7e77afa96871d16679ff7b949bd25f20c8179f219c4b662cac91e81ed99b944'),
      QWEN3_8B_Q4,
      KLEIN_VAE,
      dit('Qwen/Qwen3-8B', 'b968826d9c46dd6066d109eabc6255188de91218', 'tokenizer.json', 'tokenizer.json', 11422654, 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4'),
    ],
  },
  {
    id: 'dit-flux3-klein',
    name: 'FLUX.3 Image Klein',
    desc: 'The newest Klein: sharper pictures and text, in 16 steps; edits with pictures (Black Forest Labs)',
    family: 'klein',
    style: 'realistic',
    license: 'FLUX Kommunity License',
    defaults: { steps: 16, cfg: 1, size: 1024 },
    files: [
      dit('unsloth/flux-3-image-klein', '67662613c10c92a1364cb3da8c6f7447977c7ce9', 'variants/fp8r/model.safetensors', 'dit.safetensors', 6270949144, '30054053f630725b488aead9a81b422793cee18027856a16bd17b902ad612018'),
      QWEN3_VL_4B_Q4,
      KLEIN_VAE,
      QWEN3_VL_TOKENIZER('Qwen/Qwen3-VL-4B-Instruct', 'ebb281ec70b05090aa6165b016eac8ec08e71b17'),
    ],
  },
  {
    id: 'dit-qwen-image-21',
    name: 'Qwen Image 2.1',
    desc: 'Strong at text in pictures and at following long prompts, in 20 steps; edits with pictures (Qwen)',
    family: 'qwen21',
    style: 'realistic',
    license: 'Qwen Research License',
    defaults: { steps: 20, cfg: 1, size: 1024 },
    files: [dit('unsloth/Qwen-Image-2.1-FP8', 'bb21a8ba7f0371c19ad1f72c82a5e8fc10f39939', 'Qwen-Image-2.1-FP8.safetensors', 'dit.safetensors', 7122877560, '70e151cfbedd37de7f4a11bda8f58180965c85f4960584c3d10acff599fcd205'), ...QWEN_IMAGE_REST],
  },
  {
    id: 'dit-qwen-image-21-turbo',
    name: 'Qwen Image 2.1 Turbo',
    desc: 'Qwen Image 2.1 in 8 steps; edits with pictures (Qwen)',
    family: 'qwen21',
    style: 'realistic',
    license: 'Qwen Research License',
    defaults: { steps: 8, cfg: 1, size: 1024 },
    files: [dit('unsloth/Qwen-Image-2.1-Turbo-FP8', '3162aea250af0c50101b75f454aa54ed49832292', 'Qwen-Image-2.1-Turbo-FP8.safetensors', 'dit.safetensors', 7122899992, 'e76adc43f2b3e9bd70455583d717bbdba2670c78bfd7421cf155b779e340cbac'), ...QWEN_IMAGE_REST],
  },
  {
    id: 'dit-krea2-turbo',
    name: 'Krea 2 Turbo',
    desc: 'Natural, photographic pictures with good light, in 8 steps (Krea)',
    family: 'krea2turbo',
    style: 'realistic',
    license: 'Krea 2 Community License',
    defaults: { steps: 8, cfg: 1, size: 1024 },
    files: [
      dit('gguf-org/krea-2-gguf', '7813603b1acf32759db87950268afb7e61b362b1', 'krea2_turbo-mxfp4_moe.gguf', 'dit.gguf', 6837146720, '902c89a3de295eaeedd5841b2335de838d9b883b3e38b92026ea269f77de0e55'),
      QWEN3_VL_4B_Q4,
      dit('bartowski/Qwen_Qwen3-VL-4B-Instruct-GGUF', '30cab06d3c6ade289ddc97a9d7c75c2b847ff32a', 'mmproj-Qwen_Qwen3-VL-4B-Instruct-f16.gguf', 'llm_vision.gguf', 836180256, '5d5e698305f6e092c682d3e8e8deb1db88915e69a7dd66c0279e7ce810bfee48'),
      QWEN3_VL_TOKENIZER('Qwen/Qwen3-VL-4B-Instruct', 'ebb281ec70b05090aa6165b016eac8ec08e71b17'),
      dit('Osrivers/wan_2.1_vae.safetensors', '71a9712151865905a2416774eb7847d73681d768', 'wan_2.1_vae.safetensors', 'vae.safetensors', 253815318, '2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b'),
    ],
  },
].map((m) => ({ ...m, file: m.id, size: m.files.reduce((n, f) => n + f.size, 0), minRam: 11, params: 'DiT', npuOnly: true, sides: [1024, 768] })); // local-dream makes no side under 512

// Anima Turbo v1.1 (decision 324): CircleStone Labs' Anima compiled for the 8 Elite's NPU by sebekblessing (QAIRT
// 2.50.40, Hexagon V79), run by the app's own engine (libanima_engine.so) – six sizes in a 512 and a 768 class, about 7 s
// for a 512 picture in 8 steps. Pinned commit, every file checked; the guide picture and LoRA parts are not taken yet.
const AT = (path, local, size, sha256) => dit('sebekblessing/anima-qnn-8elite', '7a0dba3033da916480ffc0d7865c4302630a59e3', path, local, size, sha256);
const ANIMA_TURBO_SHARED = [
  AT('ms/dec.bin', 'dec.bin', 28733440, 'ad27c46bb5263501841df726019b72b2acf1396da5880707bff5f32ecb230e66'),
  AT('models/t5_embed_f16.raw', 't5_embed_f16.raw', 65798144, '00dd8cf6b508b889d4a6d4a4c67106ca96475d45569c06d23595b1759be94161'),
  AT('models/qwen_tokenizer.json', 'qwen_tokenizer.json', 11422924, '476870a1f2fb6f6a2759a6ede2383bf9d5d738f17844563b65c91965b722ae09'),
  AT('models/t5_tokenizer.json', 't5_tokenizer.json', 2424256, '6cd1badb7467cdab971403bbeb1945070ca385652385a2b6549f672b08089dfc'),
];
const ANIMA_TURBO_MODELS = [
  {
    id: 'anima-turbo-11',
    name: 'Anima Turbo v1.1',
    desc: 'Anime and illustration in 8 steps (about 7 s at 512 by its maker) – a newer, faster Anima on the 8 Elite NPU',
    files: [
      AT('models/text.bin', 'text.bin', 585802136, '3f0b0d613582bd46b0c57ee46ba542b5a97ef31430a1f513c4c71401a423cb83'),
      AT('models/qwen_embed_q8.raw', 'qwen_embed_q8.raw', 156190208, 'fb6245ef25bb7ec7da86f34b43cbd0d268893374983c47d4a15bf0c42f8e327a'),
      AT('ms/standard/part0.bin', 'part0.bin', 879665152, '48231acac1349a891eb682295577b9dc2e90f73dd7cb4d4984b7eefc60bac29d'),
      AT('ms/standard/part1.bin', 'part1.bin', 856461312, '279caa17017f72a09b676de4c57290e70dbacddd1ea7f455962cba92de60e329'),
      AT('ms/standard/part2.bin', 'part2.bin', 857042944, '60e67708161d3a642a417d96924e5e728944b3c3f7e87925a8cf050a58c18bfa'),
      AT('ms/standard/part3.bin', 'part3.bin', 861999104, 'ce13d9feb0365099a5590a78db9ccbcfd566e1f0c5f1f2ea6fa0edacebc5e0d7'),
      ...ANIMA_TURBO_SHARED,
    ],
  },
  {
    id: 'anima-turbo-11-low',
    name: 'Anima Turbo v1.1 · Low memory',
    desc: 'The same with a 4-bit prompt reader and drawing layers: smaller and lighter, pictures vary more',
    files: [
      AT('extra/low/text.bin', 'text.bin', 365359512, 'cd33f98b183067399429ac7e543f8b1a91a1b1ca4d668f8e41839c920744d054'),
      AT('extra/low/qwen_embed_q8.raw', 'qwen_embed_q8.raw', 156190208, 'a2b69d0f917071dd4e3f1457bf5a0e19b40aa293061fc1fbc45d89f855ddd60b'),
      AT('ms/low/part0.bin', 'part0.bin', 779153408, 'b43037f6ad3c43c19552eabf297edd75f5bdfcff37fa35a6b6587243db9e6ddf'),
      AT('ms/low/part1.bin', 'part1.bin', 744615936, 'e159529d6cb5306d3d307375c140ce4fab6a87512ed1a0bdfb0800c2a2f2db83'),
      AT('ms/low/part2.bin', 'part2.bin', 744574976, 'd46fc002ef7855564f786ab50ecf30c9856fb7df126285b70340cc5473996db4'),
      AT('ms/low/part3.bin', 'part3.bin', 759263232, '94d82f81d991aef65bf8c495d92a5c422e0c0d84120a847acc3e4a25efc5c91f'),
      ...ANIMA_TURBO_SHARED,
    ],
  },
].map((m) => ({ style: 'anime', ...m, file: m.id, size: m.files.reduce((n, f) => n + f.size, 0), license: 'CircleStone Labs Non-Commercial License', defaults: { steps: 8, cfg: 1, sampler: 'euler' }, minRam: 8, params: 'Anima 2B', family: 'animaturbo', npuOnly: true, sides: [768, 512], stepChoices: TURBO_STEPS }));

// NovaAnime v3 Turbo with LoRA slots (decision 382): Crody's Nova Anime merged with Anima Turbo v1.1, built on the owner's
// PC with the scripts in scripts/novaanime/ (decisions 357, 378) and shared on Hugging Face under CircleStone's licence.
// Seven sizes up to 1024 × 1024, every one with LoRA slots. Pinned commit, every file checked; its prompt reader word
// table and tokenizers are the same bytes as sebekblessing's.
const NA = (path, local, size, sha256) => dit('Amon28/novaanime-v3-turbo-8elite-lora', '0902517a5d28f7d2916cbc07c7f0d10f0ee177f5', path, local, size, sha256);
const NOVA_SIZES = ['512x512', '384x672', '672x384', '768x768', '576x1024', '1024x576', '1024x1024'];
const NOVA_ANIME_MODELS = [
  {
    id: 'novaanime-v3-turbo-lora',
    name: 'NovaAnime v3 · 8 Elite · LoRA',
    pick: true, // made for Chronicle (decision 383)
    desc: 'Nova Anime (by Crody) as an 8-step Anima Turbo, with LoRAs at every size up to 1024 × 1024. On a 12 GB phone use 768 and smaller: 1024 works, but the phone lags while it draws',
    files: [
      NA('phone/text.bin', 'text.bin', 585802136, '633923221c78b2a2d3819990f09cf6fc70e9660fc39a15996f30c69ba4ab1458'),
      NA('phone/qwen_embed_q8.raw', 'qwen_embed_q8.raw', 156190208, 'fb6245ef25bb7ec7da86f34b43cbd0d268893374983c47d4a15bf0c42f8e327a'),
      NA('phone/part0.bin', 'part0.bin', 1036279808, 'f84d9c9386be04709e5b81c5e3058c7743b52090dce82e1cad3dd0ae327ab7f2'),
      NA('phone/part1.bin', 'part1.bin', 1020862464, '8eaa742c77d1fdaa3e21696160a26999f77ba5a3edb97654e860c6e281e44273'),
      NA('phone/part2.bin', 'part2.bin', 1020825600, '75dfdba37a447f72044a84ea975ceec852651e7507d9e028061b0c1c300ec17b'),
      NA('phone/part3.bin', 'part3.bin', 1026936832, '92a706ef87c3fa3a82bbaa9175a9838b910a9ab34eb3c0cf2a74ed9a776755db'),
      NA('phone/lora_slots.json', 'lora_slots.json', 6122, '2d4989b6cac22fde4f53246ef452631e2716788f5fcf26acf1f9c21731afdd80'),
      NA('phone/dec.bin', 'dec.bin', 32165888, '1cc863baddf61c2518974f3d865baa40467b4314459af7759ae0029f6459458b'),
      NA('phone/t5_embed_f16.raw', 't5_embed_f16.raw', 65798144, 'a4a644639a6998e5c3be447b6f6d2677921ece857e196794224e295e184264be'),
      NA('phone/qwen_tokenizer.json', 'qwen_tokenizer.json', 11422924, '476870a1f2fb6f6a2759a6ede2383bf9d5d738f17844563b65c91965b722ae09'),
      NA('phone/t5_tokenizer.json', 't5_tokenizer.json', 2424256, '6cd1badb7467cdab971403bbeb1945070ca385652385a2b6549f672b08089dfc'),
    ],
  },
].map((m) => ({ style: 'anime', ...m, file: m.id, size: m.files.reduce((n, f) => n + f.size, 0), license: 'CircleStone Labs Non-Commercial License', defaults: { steps: 8, cfg: 1, sampler: 'er_sde' }, minRam: 10, params: 'Anima 2B', family: 'animaturbo', npuOnly: true, sizes: NOVA_SIZES, loraSizes: NOVA_SIZES, sides: [1024, 768, 512], stepChoices: TURBO_STEPS }));

/**
 * Decision 383: a build made for Chronicle (its own LoRA slots, its engine), shown first with a label – only on a phone it
 * was compiled for (chipFit exact: the 8 Elite with the app's NPU runtime) and with the memory it needs.
 */
export const chroniclePick = (m, device) => !!m?.pick && !!chipFit(m, device)?.exact && fits(m, device);

/**
 * Decision 382: a picture larger than 768 × 768 (the 1024 class) nearly fills a 12 GB phone with an Anima Turbo model –
 * the owner's NovaAnime test drew 1024 × 1024 on 12 GB, but the phone lagged while it did; 768 ran smoothly.
 */
export function turboMemNote(m, dims, device) {
  if (familyOf(m) !== 'animaturbo' || !device?.totalMem || ramGb(device) >= 14 || !dims) return '';
  return dims.width * dims.height > 768 * 768 ? ' · on a phone with less than 16 GB this size nearly fills the memory: it works, but the phone may lag while it draws (768 runs smoothly)' : '';
}

/** Every image model: SD 1.5 (CPU/GPU, and the NPU builds below), then SDXL and the DiT models (the NPU only). */
export const IMAGE_MODELS = [...SD15_MODELS, ...SDXL_MODELS, ...ANIMA_MODELS, ...ANIMA_TURBO_MODELS, ...NOVA_ANIME_MODELS, ...DIT_MODELS];
/** The engine a model runs on: sd15 · sdxl · zimage · klein · qwen21 · krea2turbo (decision 316). */
export const familyOf = (m) => m?.family || 'sd15';
/** The DiT models (local-dream's DiT engine): their own sampler and guidance, any size 512–2048. */
export const isDitFamily = (f) => ['zimage', 'klein', 'qwen21', 'krea2turbo'].includes(f);
/** The long sides a model can make on this phone (the SD 1.5 NPU builds add 768 and 1024 through their patches). */
export const sidesFor = (m, npu = false) => m?.sides || (npu ? [1024, 768, 512, 384, 256] : [512, 384, 256]);

/**
 * The Qualcomm NPU builds of the image models (decision 293): 3–5× faster than the CPU/GPU on Snapdragon. Which
 * build a chip takes follows local-dream (Model.kt getChipsetSuffix). Since decision 312 the NPU runtime ships in the
 * app for the Snapdragon 8 Elite only (Qualcomm's QNN 2.51, Hexagon V79), which takes the 8gen2 builds; the other
 * chips' builds stay listed for a later runtime.
 */
const QNN = { repo: 'xororz/sd-qnn', commit: '64d16039e0c3a71d3c5db1faccc090faae93cb28' };
const NPU_BUILDS = {
  'sd-absolutereality': { '8gen1': [1059732796, 'a54328d733ee95b145d5d3355f0f5366ff62a70ea6dcd5341af5893a7062087d'], '8gen2': [1054661172, 'f479f3221fb90d31de1e695577f5aec9a5afb5fb7e076cfac40f00e039b22977'], min: [993451663, 'c4396637a90dbd4ded0e8c0d2747e2f60925ced9c64fb286328be6478e9d6913'] },
  'sd-anythingv5': { '8gen1': [1061290117, 'b41e72897602fd4a7746fcddd8f51ad81e60b1a7acf83a0647051aa4b70f2226'], '8gen2': [1057820237, 'b744c6ec55cf8ce38b641e4b9a1d8d8c9c336f410dca01841be4fe52e290e33f'], min: [995100213, 'c00225884b000fdf855ccb6a8759b477a2c732cfafd54cb86a1748ab63ff0731'] },
  'sd-qteamix': { '8gen1': [1061160208, 'fa4346daff5f3115e52559c360176055002c901a4f52bd56b2c3e7b7e8c944eb'], '8gen2': [1056615116, '57d2ee95cf0dbf47ab1c75be2c1d8a10b0697b4885d04b34c6e6070b9e6aedc6'], min: [995347176, 'a62832bdaa92c62130d6dfa7e1200d7401973a2a8302a46aa02ba3a025faea20'] },
  'sd-chilloutmix': { '8gen1': [1073617353, '02ac8d1587bc2498320d4bc90ae0e298bb1a73c46329c728ed02e8062289bfd1'], '8gen2': [1069856038, '104b02923baed3d3395c9b5d5ce18912c20884bb7b404b550733c0241c6eba3e'], min: [1007485231, 'f521d77eef922dd54872b5168d562c242bda2c102664bad30ec9943ab92a2822'] },
  'sd-cuteyukimix': { '8gen1': [1059582346, '2a643c831edb4f1fcaf5cc3f16ae944929e6de65859833230e41dc4a09bba9ba'], '8gen2': [1057299173, '1db55574aee9f773ba113121347e70fbc0c0ef70ce2d93e1ea9ad124a81fdbcb'], min: [993526703, 'd165a12e9f1c004adc79030bdefa9039692449db2f8195c172138ff919875979'] },
};
const NPU_STEM = { 'sd-absolutereality': 'AbsoluteReality', 'sd-anythingv5': 'AnythingV5', 'sd-qteamix': 'QteaMix', 'sd-chilloutmix': 'ChilloutMix', 'sd-cuteyukimix': 'CuteYukiMix' };
/** The chips whose NPU runtime ships in the app (decision 312): the Snapdragon 8 Elite (SM8750, Hexagon V79). */
const NPU_CHIPS = new Set([8750]);
/** The NPU build this phone takes, or null (no NPU runtime in the app for its chip, or not a 64-bit Snapdragon). */
export function npuVariant(device) {
  const m = String(device?.soc || '').toUpperCase().match(/^SM(\d{4})/);
  if (!m || (device?.abi && !/arm64/.test(device.abi))) return null;
  return NPU_CHIPS.has(Number(m[1])) ? '8gen2' : null;
}
/** A Snapdragon's marketing name by its part number (the chips the NPU runtime is for). */
const CHIP_NAMES = { 8750: '8 Elite' };
/**
 * Which chip an image model's NPU build was made for, against this phone's (decision 338): only on a phone whose NPU
 * the app runs. exact: compiled for this very chip. Anima Turbo is (sebekblessing's 8 Elite build); local-dream's
 * SDXL and Anima zips are its 8 Gen 3 builds and its SD 1.5 ones the "8gen2" build it gives every newer chip, which
 * run here without being made for it; the DiT models' files (safetensors and GGUF) are not compiled for any chip and
 * are run by an engine built for this NPU. null where none of it applies.
 */
export function chipFit(m, device) {
  if (!m || !npuVariant(device)) return null;
  const chip = CHIP_NAMES[Number(String(device.soc).toUpperCase().match(/^SM(\d{4})/)[1])] || 'chip';
  const f = familyOf(m);
  if (f === 'animaturbo') return { exact: true, label: `Made for your ${chip}`, title: `Compiled for the Snapdragon ${chip}'s NPU – this phone's chip` };
  if (f === 'sdxl' || f === 'anima') return { exact: false, label: '8 Gen 3 build', title: `Compiled for the Snapdragon 8 Gen 3's NPU. It runs on your ${chip}, but was not made for it, so it may be slower than it could be` };
  if (isDitFamily(f)) return { exact: false, label: 'Not chip-specific', title: `Plain model files, not compiled for a chip: the app's image engine, built for your ${chip}, runs them on its NPU` };
  if (NPU_BUILDS[m.id]) return { exact: false, label: '8 Gen 2+ build', title: `Its NPU build is local-dream's for the Snapdragon 8 Gen 2 and newer chips: it runs on your ${chip}, but was not made for it` };
  return null;
}
/** The NPU download for an image model on this phone: a catalogue entry of its own, or null. */
export function npuBuild(m, device) {
  const v = npuVariant(device);
  const b = v && NPU_BUILDS[m.id]?.[v];
  if (!b) return null;
  return { id: `${m.id}-npu`, name: `${m.name} (NPU)`, of: m.id, variant: v, ...QNN, path: `${NPU_STEM[m.id]}_qnn2.28_${v}.zip`, size: b[0], sha256: b[1], unzip: true, license: m.license };
}
/**
 * 4× upscalers (decision 310): local-dream's, built for Qualcomm's NPU only (xororz/upscaler, pinned). One for drawings
 * (anime, art), one for photos; the build follows the chip as the NPU image models do. They need the NPU runtime too.
 */
const UPS = { repo: 'xororz/upscaler', commit: '8cad540f76a4061f5aa601e6f6473f4a98b53021' };
export const UPSCALERS = [
  {
    id: 'up-anime',
    name: '4× sharper · drawings',
    desc: 'Real-ESRGAN x4plus anime 6B – for anime, art and illustration',
    dir: 'realesrgan_x4plus_anime_6b',
    license: 'BSD-3-Clause',
    builds: { '8gen1': [11286672, '33eaa0c667e4864ff42ac3d5b6ccee426e10c7a4cbf44c398ac3c8f7bb954d0f'], '8gen2': [8353936, '04680cf168adde187b708403ebc1834a0c2b548a6b1e7a44e91d6ead33b16769'], min: [10492056, '0c0a4189317db6e0a372b4dfeab5de65a3d7b409b95e1eae5edc4a2586a5cd19'] },
  },
  {
    id: 'up-photo',
    name: '4× sharper · photos',
    desc: '4x-UltraSharp V2 Lite by Kim2091 – for photos and realistic pictures',
    dir: '4x_UltraSharpV2_Lite',
    license: 'CC BY-NC-SA 4.0',
    builds: { '8gen1': [23662592, 'b22f3b1606e626e2a8e884a7a7f851b024cd313c503d2a18c1c544c69a3c0608'], '8gen2': [23461888, '7800f35efd8965e045f2f85925a6aa1f6fd95da0b00950036dd94caa9f3b19e9'], min: [21647360, 'c62f31e57e8872f10838fedb3a116d3ed6b9f9a60ba6b9f86e00a986ba52bf17'] },
  },
];
/** An upscaler's download for this phone's chip, or null (not a 64-bit Snapdragon). */
export function upscalerBuild(u, device) {
  const v = npuVariant(device);
  const b = v && u?.builds[v];
  if (!b) return null;
  return { id: u.id, name: u.name, ...UPS, path: `${u.dir}/upscaler_${v}.bin`, file: `${u.id}-${v}.bin`, size: b[0], sha256: b[1], variant: v, license: u.license };
}
/** The upscaler that suits a picture from a model of this style: photos for realistic ones, drawings otherwise. */
export const upscalerFor = (style) => UPSCALERS.find((u) => u.id === (style === 'realistic' ? 'up-photo' : 'up-anime'));

/** The sampler (decisions 310, 312): what local-dream v3 has. LCM is for the fast (DMD2/LCM) models. */
export const SAMPLERS = [
  ['dpm', 'DPM++ 2M (sharp, the default)'],
  ['dpm_karras', 'DPM++ 2M Karras (cleaner at few steps)'],
  ['dpm_sde', 'DPM++ SDE (more detail, slower)'],
  ['euler', 'Euler (simple, steady)'],
  ['euler_a', 'Euler a (softer, more varied)'],
  ['lcm', 'LCM (for the fast 8-step models)'],
  // decision 362: ComfyUI's newer samplers, in Anima Turbo's own engine (the anima-family checkpoints recommend them)
  ['er_sde', 'ER-SDE (detailed, the newer one)'],
  ['res_multistep', 'Res multistep (clean in few steps)'],
];
export const cleanSampler = (v) => (SAMPLERS.some(([k]) => k === v) ? v : 'dpm');
/** Anima's engine knows two samplers (decision 319 review): Euler, and anything else is Euler a. */
export const ANIMA_SAMPLERS = ['euler', 'euler_a'];
/** Anima Turbo's own engine (decision 362): Euler, Euler a, DPM++ 2M, ER-SDE and Res multistep, as ComfyUI has them. */
export const TURBO_SAMPLERS = ['dpm', 'euler', 'euler_a', 'er_sde', 'res_multistep'];
const NEWER = ['er_sde', 'res_multistep'];
/** The samplers a model's engine has, in the list's order: what its sampler choice offers. */
export const samplersFor = (family) =>
  family === 'anima' ? ANIMA_SAMPLERS : family === 'animaturbo' ? SAMPLERS.map(([k]) => k).filter((k) => TURBO_SAMPLERS.includes(k)) : SAMPLERS.map(([k]) => k).filter((k) => !NEWER.includes(k));
export const samplerFor = (family, v) =>
  family === 'anima' ? (v === 'euler' ? 'euler' : 'euler_a') : family === 'animaturbo' ? (TURBO_SAMPLERS.includes(v) ? v : 'euler') : NEWER.includes(v) ? 'dpm' : cleanSampler(v);
export const samplerName = (v) => (SAMPLERS.find(([k]) => k === v)?.[1] || SAMPLERS[0][1]).replace(/ \(.*$/, '');
/**
 * Decision 541: the noise schedule (ComfyUI's "scheduler", A1111's "Schedule type"). Anima Turbo's own engine has
 * ComfyUI's six (simple is what it was made with); local-dream has Normal and Karras, as the sampler's "_karras" names
 * (no LCM Karras); Anima and the DiT models keep their own.
 */
export const SCHEDULES = [
  ['simple', 'Simple (as it was made)'],
  ['normal', 'Normal'],
  ['sgm_uniform', 'SGM Uniform'],
  ['karras', 'Karras'],
  ['exponential', 'Exponential'],
  ['beta', 'Beta'],
];
const KARRAS_OK = ['dpm', 'dpm_sde', 'euler', 'euler_a'];
export const schedulesFor = (family) => (family === 'animaturbo' ? SCHEDULES.map(([k]) => k) : family === 'anima' || isDitFamily(family) ? [] : ['normal', 'karras']);
/** The schedule this model uses for v: one it has, else its first ('' for none). A "_karras" sampler is Karras already. */
export function scheduleFor(family, v, sampler = '') {
  const all = schedulesFor(family);
  if (!all.length) return '';
  if (family !== 'animaturbo' && /_karras$/.test(sampler)) return 'karras';
  return all.includes(v) ? v : all[0];
}
export const scheduleName = (v) => (SCHEDULES.find(([k]) => k === v)?.[1] || '').replace(/ \(.*$/, '');
/** local-dream's sampler for a sampler and schedule: Karras makes it the "_karras" one where there is one. */
export function samplerWithSchedule(sampler, schedule) {
  const base = String(sampler || 'dpm').replace(/_karras$/, '');
  return schedule === 'karras' && KARRAS_OK.includes(base) ? `${base}_karras` : sampler || 'dpm';
}
/** A schedule name as ComfyUI or a web UI writes it ("Karras", "SGM Uniform", "sgm_uniform") → our id, or ''. */
export function scheduleFromText(t) {
  const s = String(t || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'automatic') return '';
  return SCHEDULES.some(([k]) => k === s) ? s : '';
}
/**
 * What a chat model asked make_image for, as this model takes it (decision 435). Before, a model with its own defaults
 * (Anima, Anima Turbo, the fast SDXL builds) dropped the chat's steps, CFG and sampler for the Image Studio's, without
 * a word. Now what was asked is used where the model has it; what it cannot take is left to the Studio's setting, and
 * said. ask: { steps (asked exactly), quality (a preset's count, for the usual models), cfg, sampler, size, shape };
 * sides: the long sides it makes. → { steps, cfg, sampler, size, dims (Anima Turbo: the size to make), notUsed: [why] }
 * (0 / null / '' = the Studio's)
 */
export function chatImageAsk(m, ask = {}, sides = []) {
  const kind = familyOf(m);
  const dit = isDitFamily(kind);
  const notUsed = [];
  const name = m?.name || 'this model';
  let steps = Number.isFinite(Number(ask.steps)) && Number(ask.steps) > 0 ? clampSteps(ask.steps) : 0;
  // the quality presets (12–50) are for the usual models: one made for its own few steps keeps them
  if (!steps && ask.quality > 0) {
    if (m?.defaults?.steps) notUsed.push(`quality (${name} is made for its own step counts; give steps to pick one)`);
    else steps = clampSteps(ask.quality);
  }
  if (steps && m?.stepChoices?.length && steps > STEPS_FREE) {
    const n = nearestSteps(m, steps);
    notUsed.push(`${steps} steps (${name} takes 1 to ${STEPS_FREE}: ${n} used)`);
    steps = n;
  }
  let cfg = ask.cfg == null || ask.cfg === '' || !Number.isFinite(Number(ask.cfg)) ? null : Number(ask.cfg);
  if (cfg != null && dit) {
    notUsed.push(`CFG ${cfg} (${name} keeps its own)`);
    cfg = null;
  }
  let sampler = typeof ask.sampler === 'string' ? ask.sampler : '';
  if (sampler && (dit || !samplersFor(kind).includes(sampler))) {
    notUsed.push(`sampler ${sampler} (${dit ? `${name} uses its own` : `${name} has ${samplersFor(kind).join(', ')}`})`);
    sampler = '';
  }
  // decision 541: a schedule the model's engine has; local-dream's Karras is its sampler's "_karras" name
  let schedule = typeof ask.schedule === 'string' ? ask.schedule : '';
  if (schedule && !schedulesFor(kind).includes(schedule)) {
    const has = schedulesFor(kind);
    notUsed.push(`schedule ${schedule} (${has.length ? `${name} has ${has.join(', ')}` : `${name} uses its own`})`);
    schedule = '';
  }
  // a size it does not make: the nearest it does (the tool says so), not the Studio's
  let size = Number(ask.size) || 0;
  // Anima Turbo (decision 458): the chat's size is the long side of its shape, as the tool says – not the Studio's
  // size class (768 there makes 576 × 1024 too). The nearest size the build holds; said only when it is not that.
  if (size && kind === 'animaturbo') {
    const shape = IMAGE_SHAPES.includes(ask.shape) ? ask.shape : 'square';
    const short = Math.round((size * 9) / 16);
    const [w, h] = shape === 'portrait' ? [short, size] : shape === 'landscape' ? [size, short] : [size, size];
    const dims = nearestTurbo(turboSizes(m), w, h);
    const got = shapeOf(dims.width, dims.height);
    if (Math.max(dims.width, dims.height) !== size || got !== shape) {
      const same = turboSizes(m).map(dimsOf).filter(([a, b]) => shapeOf(a, b) === shape);
      notUsed.push(`size ${size} ${shape} (${name} makes ${same.length ? `${shape} at ${same.sort((p, q) => Math.max(...p) - Math.max(...q)).map(([a, b]) => `${a}×${b}`).join(', ')}` : `no ${shape} size`}: ${dims.width}×${dims.height} used)`);
    }
    return { steps, cfg, sampler, ...(schedule ? { schedule } : {}), size, dims, notUsed };
  }
  if (size && sides.length && !sides.includes(size)) {
    const n = [...sides].sort((a, b) => Math.abs(a - size) - Math.abs(b - size) || b - a)[0];
    notUsed.push(`size ${size} (${name} makes ${[...sides].sort((a, b) => a - b).join(', ')}: ${n} used)`);
    size = n;
  }
  return { steps, cfg, sampler, ...(schedule ? { schedule } : {}), size, notUsed };
}
/** How much of a start picture changes: 0.1 (a touch) … 0.95 (almost all); 0.6 when not given. */
export function clampStrength(v, max = 0.95) {
  const n = v === '' || v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(0.1, n)) * 100) / 100 : 0.6;
}
/**
 * Models that edit with pictures (decision 315): FLUX.2 Klein (and Qwen Image) take the start picture and up to
 * MAX_REFS more as references, and a change of 1 keeps the start picture only as a guide (the engine's edit mode).
 */
export const editsWithPictures = (m) => ['klein', 'qwen21'].includes(familyOf(m));
/**
 * Whether a model's engine takes a start picture. Anima Turbo's has no picture encoder (decision 324), but follows a
 * guide picture's layout and pose (decision 359), so it takes one too, as a guide.
 */
export const startsFromPictures = (m) => !!m;
/**
 * Decision 493: an Anima Turbo model with a picture encoder (enc.bin, built on the PC) starts from a picture and
 * redraws a painted part, as the other engines do – at the sizes the encoder has.
 */
/** Decision 495: the folder of the one picture encoder all Anima Turbo models share (StartInput.SHARED). */
export const SHARED_ENCODER = 'anima-encoder';
/**
 * Decision 496: the picture encoder as an optional download – the owner's build (the tiny Wan 2.1 encoder, taew2_1,
 * MIT; QAIRT 2.50.40, 8 Elite), a release of Chronicle's public repository, pinned by its SHA-256. One file for every
 * Anima Turbo model, at these sizes.
 */
export const TURBO_ENCODER = {
  id: 'anima-encoder-dl',
  name: 'Anima Turbo picture encoder',
  url: 'https://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/anima-turbo-picture-encoder-8elite.bin',
  file: 'anima-encoder.bin',
  size: 13799424,
  sha256: '2c868c2540d24ebcfb2b8829f1356724fd63a147b354df63f40dbb53199c9a0d',
  sizes: ['384x672', '672x384', '512x512', '1024x576', '576x1024', '768x768', '1024x1024'],
  license: 'MIT (taew2_1, Ollin Boer Bohan)',
};
export const turboStarts = (m) => familyOf(m) === 'animaturbo' && Array.isArray(m?.encSizes) && m.encSizes.length > 0;
/**
 * Decision 359: a model whose picture is a guide (its layout and pose followed), not a start: Anima Turbo's engine –
 * always without a picture encoder, and with one when the guide is asked for (mode 'guide', decision 493).
 */
export const guidesWithPictures = (m, mode = 'start') => familyOf(m) === 'animaturbo' && (!turboStarts(m) || mode === 'guide');
/** Decision 493: why an Anima Turbo model cannot start from a picture at this size, or ''. */
export function startWhyNot(m, dims) {
  if (!turboStarts(m)) return '';
  const key = `${dims?.width}x${dims?.height}`;
  if (m.encSizes.includes(key)) return '';
  return `its picture encoder has ${m.encSizes.map((x) => x.replace('x', ' × ')).join(', ')} – not ${dims?.width} × ${dims?.height}`;
}
/**
 * The guide reader (kohya's Anima-LLLite any-test-like-v2, as the 8 Elite build exports it): every Anima Turbo model
 * has the guide built into its drawing pieces, and this reads a picture for it – one file for all of them, for the six
 * published sizes.
 */
export const TURBO_GUIDE = { id: 'anima-guide', name: 'Anima guide reader', repo: 'sebekblessing/anima-qnn-8elite', commit: '7a0dba3033da916480ffc0d7865c4302630a59e3', path: 'ms/guide.bin', file: 'anima-guide.bin', size: 2838528, sha256: 'be08e2562eee3ef4a528e4c79b3c05b2489ab0266f3e885ea03df7e39dd58fbc', license: 'CircleStone Labs Non-Commercial License' };
/** Why a guide picture cannot be used at this size, or '': the guide reader has the six published sizes. */
export function guideWhyNot(dims) {
  if (TURBO_SIZES.includes(`${dims?.width}x${dims?.height}`)) return '';
  return `a guide picture works at its six usual sizes (up to 768 × 768, 576 × 1024 and 1024 × 576) – not ${dims?.width} × ${dims?.height}`;
}
/** How closely a guide picture is followed: 0.1–2, 1 (the build's advice) when not a number. */
export const clampGuide = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? 1 : Math.max(0.1, Math.min(2, Math.round(Number(v) * 100) / 100)));
export const MAX_REFS = 3;
/**
 * A chat model's mask (decision 325): areas of the start picture to make anew, as fractions of its width and height
 * (0–1), each a box or an oval; up to 8. → [{ x, y, w, h, oval }] inside the picture, empty ones dropped.
 */
export function cleanMaskAreas(list) {
  const out = [];
  for (const a of Array.isArray(list) ? list.slice(0, 8) : []) {
    const n = (v) => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : NaN);
    const x = n(a?.x), y = n(a?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const w = Math.min(n(a?.w), 1 - x), h = Math.min(n(a?.h), 1 - y);
    if (!(w > 0.005 && h > 0.005)) continue;
    out.push({ x, y, w, h, oval: a?.shape === 'oval' || a?.shape === 'ellipse' || a?.oval === true });
  }
  return out;
}
/**
 * A size of one's own (decision 315), as each engine takes it:
 * - the DiT models: each side 512–2048 in steps of 64;
 * - SDXL: made at 1024 × 1024 and cut to the shape asked (the engine's aspect ratio), so only the shape counts;
 * - SD 1.5 on the GPU/CPU: each side 128–512 in steps of 64 (its NPU builds make only their own sizes).
 */
export function customDims(m, width, height) {
  const f = familyOf(m);
  const snap = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round((Number(v) || 512) / 64) * 64));
  if (f === 'sdxl' || f === 'anima') {
    const w = snap(width, 64, 4096);
    const h = snap(height, 64, 4096);
    // the side that is longer is 1024; the other in proportion, in steps of 8 (as the engine cuts it)
    if (w === h) return { width: 1024, height: 1024 };
    return w > h ? { width: 1024, height: Math.max(64, Math.floor((1024 * h) / w / 8) * 8) } : { width: Math.max(64, Math.floor((1024 * w) / h / 8) * 8), height: 1024 };
  }
  if (f === 'sd15') return { width: snap(width, 128, 512), height: snap(height, 128, 512) };
  // Anima Turbo: the nearest of the sizes it holds – its shape, then the nearest long side (decision 357)
  if (f === 'animaturbo') return nearestTurbo(turboSizes(m), Number(width) || 512, Number(height) || 512);
  return { width: snap(width, 512, 2048), height: snap(height, 512, 2048) };
}
/** How often the picture so far shows (decision 315): 'q' about every quarter of the steps, a number every n steps, 'off'. */
export function strideFor(choice, steps) {
  if (choice === 'off' || choice === false) return 0;
  const n = Number(choice);
  if (Number.isFinite(n) && n >= 1) return Math.min(50, Math.round(n));
  return Math.max(1, Math.ceil((Number(steps) || 20) / 4));
}
/** The shape nearest a picture's own: a portrait or landscape when one side is clearly longer. */
export const shapeOf = (w, h) => (h > w * 1.15 ? 'portrait' : w > h * 1.15 ? 'landscape' : 'square');


/**
 * How hot the phone is (Android's thermal status: 0 none … 3 severe, 4 critical …): a hot phone makes images with
 * fewer steps, and says so, instead of throttling halfway (decision 293).
 */
/**
 * A picture's size (decisions 307, 312): the long side and a shape; the short side of a portrait or landscape is ¾ of
 * it (⅔ at 768, the size the SD 1.5 NPU builds have a patch for), both in steps of 64 as the engine takes them.
 * Stable Diffusion 1.5 is made for 512; its NPU builds also make 768 and 1024, SDXL 1024, the DiT models 512–1024 here.
 */
export const IMAGE_SIDES = [1024, 768, 512, 384, 256];
export const IMAGE_SHAPES = ['square', 'portrait', 'landscape'];
// Anima Turbo's sizes (decision 324): the published build holds these six – a 512 and a 768 class, square, 9:16, 16:9.
// A build of one's own may hold more (decision 357: 1024 × 1024, and 896 × 1152 / 1152 × 896 beside it).
export const TURBO_SIZES = ['512x512', '384x672', '672x384', '768x768', '576x1024', '1024x576'];
const TURBO_DIMS = {
  512: { square: [512, 512], portrait: [384, 672], landscape: [672, 384] },
  768: { square: [768, 768], portrait: [576, 1024], landscape: [1024, 576] },
  1024: { square: [1024, 1024], portrait: [896, 1152], landscape: [1152, 896] },
};
const dimsOf = (s) => String(s).split('x').map(Number);
/** The sizes an Anima Turbo model holds: those read from its build at import (decision 357), else the six. */
export const turboSizes = (m) => (Array.isArray(m?.sizes) && m.sizes.length ? m.sizes : TURBO_SIZES);
/** The long sides to offer for these sizes: each square one, largest first. */
export function turboSides(sizes) {
  const sq = [...new Set(sizes.map(dimsOf).filter(([w, h]) => w === h).map(([w]) => w))].sort((a, b) => b - a);
  return sq.length ? sq : [768, 512];
}
/** The size nearest w × h among these: the same shape when there is one, then the nearest long side (the smaller on a tie). */
export function nearestTurbo(sizes, w, h) {
  const all = sizes.map(dimsOf).filter(([a, b]) => a > 0 && b > 0);
  const shape = shapeOf(w, h);
  const same = all.filter(([a, b]) => shapeOf(a, b) === shape);
  const long = Math.max(w, h);
  const far = (d) => Math.abs(Math.max(...d) - long);
  const [width, height] = (same.length ? same : all).sort((p, q) => far(p) - far(q) || Math.max(...p) - Math.max(...q))[0] || [512, 512];
  return { width, height };
}
export function imageDims(shape, side, m = null) {
  if (familyOf(m) === 'animaturbo') {
    // a side with no class of its own (a build with 640 × 640…): that square, and 9:16 / 16:9 at it (357 review)
    const n = Number(side) > 0 ? Number(side) : 512;
    const c = TURBO_DIMS[n] || { square: [n, n], portrait: [Math.round((n * 9) / 16), n], landscape: [n, Math.round((n * 9) / 16)] };
    const [w, h] = c[shape] || c.square;
    return nearestTurbo(turboSizes(m), w, h);
  }
  const long = IMAGE_SIDES.includes(Number(side)) ? Number(side) : 512;
  const short = long === 768 ? 512 : Math.max(128, Math.floor((long * 3) / 4 / 64) * 64);
  if (shape === 'portrait') return { width: short, height: long };
  if (shape === 'landscape') return { width: long, height: short };
  return { width: long, height: long };
}
/** Steps the engine takes (1–50), CFG (how closely it follows the prompt), and a seed it can take (or none: random). */
export const clampSteps = (n) => Math.max(1, Math.min(50, Math.round(Number(n)) || 20));
/**
 * The steps for this model (decision 541: any count from 1 to 32 for a model made for a few – Anima Turbo, the listed
 * Anima – its named counts are only the ones it was made around; more than 32 only takes longer for them).
 */
export const STEPS_FREE = 32;
export const stepsFor = (m, n) => {
  const k = clampSteps(n);
  return m?.stepChoices ? Math.min(k, STEPS_FREE) : k;
};
/**
 * Decision 541: the Steps menu – 1 to 32 for every model, named where the model has a name for the count; the usual
 * models also keep 40 and 50 (their Fast/Good/Best/Finer/Finest presets keep those names). → [{ n, label }]
 */
const PRESET_NAMES = { 12: 'Fast (12 steps)', 20: 'Good (20 steps)', 30: 'Best (30 steps)', 40: 'Finer (40 steps)', 50: 'Finest (50 steps)' };
export function stepMenu(m) {
  const own = m?.stepChoices;
  const ns = Array.from({ length: STEPS_FREE }, (_, i) => i + 1).concat(own ? [] : [40, 50]);
  return ns.map((n) => ({ n, label: own ? (own.includes(n) ? stepName(n, m) : `${n} steps`) : PRESET_NAMES[n] || `${n} steps` }));
}
/**
 * Where a picture's time went, as Anima Turbo's engine says (decision 346): " (prompt 0.6 s · loading 4.1 s · drawing
 * 14.9 s · decoding 0.1 s)", or "" when the engine did not say. A part that took no time (the same prompt again, the
 * drawing model already loaded) is left out. With the whole time (ms), more than 2 s of it outside these parts – the
 * engine starting, the picture saved – is added as "starting the engine and saving".
 * local-dream's engine (decision 354) is timed by the app from its step events instead: "starting the engine" (msStart)
 * and "getting ready" (msReady: the prompt, and with Low RAM the parts loaded before the first step).
 */
export function timingLine(parts, totalMs = 0) {
  const s = (ms) => `${(Math.max(0, Number(ms) || 0) / 1000).toFixed(1)} s`;
  if (!parts || !(Number(parts.msDraw) > 0)) return '';
  const out = [];
  if (Number(parts.msText) >= 50) out.push(`prompt ${s(parts.msText)}`);
  if (Number(parts.msStart) >= 50) out.push(`starting the engine ${s(parts.msStart)}`);
  if (Number(parts.msReady) >= 50) out.push(`getting ready ${s(parts.msReady)}`);
  if (Number(parts.msLoad) >= 50) out.push(`loading ${s(parts.msLoad)}`);
  // decision 372: of the drawing, the NPU's own time (the rest is the engine passing the pieces their inputs)
  const npu = Number(parts.msNpu);
  out.push(npu > 0 && npu <= Number(parts.msDraw) ? `drawing ${s(parts.msDraw)}, NPU ${s(npu)}` : `drawing ${s(parts.msDraw)}`);
  if (Number(parts.msDecode) > 0) out.push(`decoding ${s(parts.msDecode)}`);
  // decision 355: after the decoder (the picture sent over and made a PNG), and kept in the chat's files
  if (Number(parts.msFinish) >= 500) out.push(`finishing the picture ${s(parts.msFinish)}`);
  if (Number(parts.msSave) >= 500) out.push(`saving it in the chat's files ${s(parts.msSave)}`);
  const rest = (Number(totalMs) || 0) - ['msStart', 'msReady', 'msText', 'msLoad', 'msDraw', 'msDecode', 'msFinish', 'msSave'].reduce((n, k) => n + (Number(parts[k]) || 0), 0);
  if (rest > 2000) out.push(`${parts.msFinish != null ? 'the rest' : parts.msReady != null ? 'saving and the rest' : 'starting the engine and saving'} ${s(rest)}`);
  return ` (${out.join(' · ')})`;
}
/**
 * Decision 372: CFG on part of an Anima Turbo picture's steps – all of them (1), the first three quarters or the first
 * half; the steps after are drawn once, so they take half as long. The early steps set the layout, where CFG matters most.
 */
export const CFG_PARTS = [1, 0.75, 0.5];
export function cleanCfgPart(v) {
  const n = Number(v);
  return CFG_PARTS.includes(n) ? n : 1;
}
/** How many of the steps are drawn with CFG for a part of them: 0 for all (and with no CFG, nothing to cut). */
export function cfgStepsFor(steps, part, cfg) {
  const p = cleanCfgPart(part);
  const n = Math.round(Number(steps) || 0);
  if (!(Number(cfg) > 1) || p >= 1 || n < 2) return 0;
  const k = Math.max(1, Math.ceil(n * p));
  return k < n ? k : 0;
}
/** For a model made for a few counts, n up to 32 (decision 541; it was the nearest of its few, 355 review); any other model takes n. */
export function nearestSteps(m, n) {
  if (!m?.stepChoices?.length) return n;
  return Math.max(1, Math.min(STEPS_FREE, Math.round(Number(n)) || 1));
}
/**
 * A step count's name for a model made for a few (decision 346; the listed Anima models, 355; Anima Turbo's 10 and 12,
 * 356): the count it was made for is "Standard", more is "Finer" (the most "Finest"), fewer "Faster" (the fewest
 * "Fastest").
 */
export function stepName(n, m) {
  const made = m?.defaults?.steps || 8;
  const all = m?.stepChoices || [made];
  const above = all.filter((k) => k > made).length;
  if (n === made) return `Standard (${n} steps, as it was made)`;
  if (n > made) return above > 1 && n === Math.max(...all) ? `Finest (${n} steps)` : `Finer (${n} steps)`;
  return n === Math.min(...all) ? `Fastest (${n} steps)` : `Faster (${n} steps)`;
}
export const clampCfg = (n) => (Number.isFinite(Number(n)) && n !== '' && n != null ? Math.max(1, Math.min(15, Math.round(Number(n) * 2) / 2)) : 7.5);
// empty or negative (-1 is often meant as "random"): a new seed
export const cleanSeed = (n) => (n === '' || n == null || !Number.isFinite(Number(n)) || Number(n) < 0 ? undefined : Math.min(2147483647, Math.floor(Number(n))));
/** The sizes an SD 1.5 NPU build makes (512 × 512 and the patches it carries): another runs on the GPU or CPU, up to 512. */
const NPU_SIZES = new Set(['512x512', '768x768', '1024x1024', '512x768', '768x512', '768x1024', '1024x768']);
export const npuCanMake = ({ width, height }) => NPU_SIZES.has(`${width}x${height}`);

/**
 * Fewer steps on a hot phone – but never under `least` (decision 316 review): a DiT model made for its own count (Qwen
 * Image's 20, FLUX.3 Klein's 16) gives a half-made picture with fewer, so there only the note says to let it cool.
 */
export function stepsForHeat(steps, device, least = 0) {
  const t = device?.thermal ?? 0;
  const cap = t >= 4 ? 8 : t >= 3 ? 12 : Infinity;
  const n = Math.max(Math.min(steps, cap), Math.min(steps, least));
  if (t >= 4) return { steps: n, note: n < steps ? 'The phone is very hot – fewer steps, and let it cool down.' : least > 0 && n > cap ? 'The phone is very hot – let it cool down; this model needs its steps, so it will be slow.' : 'The phone is very hot – let it cool down.' };
  if (t >= 3 && n < steps) return { steps: n, note: 'The phone is hot – fewer steps this time.' };
  return { steps, note: '' };
}

/**
 * Where downloads come from (decision 321): Hugging Face, or hf-mirror.com – a copy of it, often faster where Hugging
 * Face is slow or blocked. Only a file pinned with its SHA-256 goes to the mirror: what comes back is checked against
 * the pin made from Hugging Face itself (the phone refuses the mirror for anything else).
 */
export const SOURCES = [
  ['hf', 'Hugging Face'],
  ['hf-mirror', 'hf-mirror.com (a copy of Hugging Face)'],
];
export const mirrorUrl = (url, sha256, source) => (source === 'hf-mirror' && /^[0-9a-f]{64}$/.test(String(sha256 || '')) ? String(url).replace(/^https:\/\/huggingface\.co\//, 'https://hf-mirror.com/') : url);
export const urlOf = (m) => file(m.repo, m.commit, m.path.split('/').map(encodeURIComponent).join('/'));
/** The name it has in the phone's models folder: the catalogue id (a folder for an unpacked image model). */
export const fileName = (m) => m.file || m.id + (m.unzip ? '' : '.litertlm');
export const LOCAL_NATIVE = 'local:';
export const modelIdOf = (m) => `${LOCAL_NATIVE}${m.id}`;
export const textModelById = (id) => allTextModels().find((m) => m.id === id || modelIdOf(m) === id);

export const ramGb = (device) => (device?.totalMem || 0) / GB;
export const fits = (m, device) => ramGb(device) >= m.minRam;
/** What a download needs free at its peak: the file, and for a zip what it unpacks to beside it (decision 319 review). */
export const spaceNeeded = (m) => m.size + (m.unzip ? Math.max(m.size, m.unpacked || 0) : 0);
// have: what is here already of a download left part of the way (decision 612) – that room is not asked for twice
const enoughSpace = (m, device, have = 0) => !(device?.freeBytes > 0) || device.freeBytes > spaceNeeded(m) - have + 256 * 1024 ** 2;

/**
 * "For this phone": the fast, balanced and best text models among those its RAM can hold – like Off Grid's picks,
 * by RAM (a model whose minRam is above the phone's is never suggested). Fewer than three fit: fewer picks.
 */
export function picksFor(device, list = TEXT_MODELS) {
  const ok = list.filter((m) => fits(m, device)).sort((a, b) => a.quality - b.quality);
  if (!ok.length) return [];
  const fast = ok[0];
  const best = ok[ok.length - 1];
  const mid = ok[Math.floor((ok.length - 1) / 2)];
  const out = [{ tier: 'Fast', model: fast }];
  if (mid !== fast && mid !== best) out.push({ tier: 'Balanced', model: mid });
  if (best !== fast) out.push({ tier: 'Best', model: best });
  return out;
}

/** Why a model cannot be offered to this phone, or '' when it can. */
export function whyNot(m, device, have = 0) {
  if (device?.abi && !/arm64/.test(device.abi)) return 'needs a 64-bit ARM phone';
  if (m.npuOnly && !npuVariant(device)) return "runs on the NPU of a Snapdragon 8 Elite only – the app carries Qualcomm's NPU runtime for that chip";
  if (familyOf(m) === 'animaturbo' && device?.animaTurbo === false) return 'this build of the app has no Anima Turbo engine';
  if (!fits(m, device)) return `needs about ${m.minRam} GB of RAM – this phone has ${ramGb(device).toFixed(1)} GB`;
  if (!enoughSpace(m, device, have)) return `needs ${fmtBytes(spaceNeeded(m) - have)} ${have ? 'more ' : ''}free – this phone has ${fmtBytes(device.freeBytes)}`;
  return '';
}

/** Free RAM right now is what matters when a model loads (Off Grid's lesson): a warning when it looks too low. */
export function memoryWarning(m, device) {
  const avail = device?.availMem || 0;
  if (!avail) return '';
  const need = Math.min(m.size, 2.5 * GB) * 0.6; // the file is memory-mapped: not all of it is resident at once
  return avail < need ? `Only ${fmtBytes(avail)} of memory is free right now – close other apps if loading fails.` : '';
}

export function fmtBytes(n) {
  if (!(n > 0)) return '0 MB';
  return n >= GB ? `${(n / GB).toFixed(n >= 10 * GB ? 0 : 1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`;
}

/** A device line: "7.6 GB RAM · SM8550 · 41 GB free". */
export function deviceLine(d) {
  if (!d) return '';
  return [d.totalMem ? `${ramGb(d).toFixed(1)} GB RAM` : '', d.soc || d.hardware || '', d.freeBytes > 0 ? `${fmtBytes(d.freeBytes)} free` : ''].filter(Boolean).join(' · ');
}

const textOf = (c) => (typeof c === 'string' ? c : (c || []).filter((p) => typeof p?.text === 'string').map((p) => p.text).join('\n')); // a picture's part adds no empty line (544)
/** A message's pictures (decision 544): the addresses of its image parts (data: URLs, as the chat sends them). */
const picturesOf = (c) => (Array.isArray(c) ? c.map((p) => (p?.type === 'image_url' ? (typeof p.image_url === 'string' ? p.image_url : p.image_url?.url) : '')).filter((u) => typeof u === 'string' && u) : []);
/** About how many tokens a picture takes in an on-device model (Gemma 4's default is 280; others 64–300+). */
export const PICTURE_TOKENS = 300;
/** At most this many of the chat's newest pictures go to an on-device model (each is read again if the chat is cut). */
export const LOCAL_MAX_PICTURES = 4;
const CHARS_PER_TOKEN = 3;
/** Is this note the app's own text of that kind (an entry of prompts.js, up to its first {{name}})? */
const isPrompt = (n, ...keys) => keys.map((k) => P(k).split('{{')[0].trim()).some((head) => head && n.startsWith(head));
/** The lines around a card's example dialogues: they belong to those, and go when the examples are cut. */
const isExampleMark = (n) => isPrompt(n, 'rp_example_start', 'rp_chat_start');
/** What is remembered from before: where the room is short it gives way to the notes that say how to write this reply. */
const isMemory = (n) => /^\[(?:Story memory|Recalled from earlier|The user's own earlier words)/.test(n) || isPrompt(n, 'memory_block', 'memory_episodes_head', 'memory_episodes_rp_head');
/** A shortened note with less than this left of it (of a list: after its heading) is not worth its room. */
const NOTE_LEAST = 100;
/**
 * What the app puts after the chat, made to fit `room` characters (`each`: what a note takes besides its words).
 * own: this turn's notes; back: those set further back in the chat (the author's note, world info at a depth).
 * Cut at the end of them all, as it was, the scene sheet, the rules for the reply and whose turn it is went first,
 * without a word. Now they are served in this order: short notes set back (a quarter of the room at most), this turn's
 * own, the longer ones set back, the memories. Within each kind the longest gives way first, and at its end.
 */
function fitNotes(own, back, room, each = 2) {
  const all = [...back, ...own];
  let left = room + 2; // nothing follows the last one
  if (all.reduce((n, x) => n + x.length + each, 0) <= left) return all;
  // memories, recalled moments and the scene sheet come joined to one text: here each is a note of its own
  const parts = all.flatMap((n, note) => n.split(/\n\n(?=\[)/).map((text) => ({ note, text, rank: isMemory(text) ? 3 : note < back.length ? 2 : 1 }))).filter((p) => !isExampleMark(p.text));
  const bySize = [...parts].sort((a, b) => a.text.length - b.text.length);
  let quarter = left / 4;
  for (const p of bySize) if (p.rank === 2 && (quarter -= p.text.length + each) >= 0) p.rank = 1;
  for (const rank of [1, 2, 3]) {
    const some = bySize.filter((p) => p.rank === rank);
    for (const [i, p] of some.entries()) {
      const most = Math.floor(left / (some.length - i)) - each;
      if (p.text.length > most) {
        const least = rank === 1 ? 1 : NOTE_LEAST + Math.max(0, rank === 3 ? p.text.indexOf('\n- ') : 0);
        p.text = most < least ? '' : p.text.slice(0, most);
      }
      if (p.text) left -= p.text.length + each;
    }
  }
  return all.map((_, note) => parts.filter((p) => p.note === note && p.text).map((p) => p.text).join('\n\n')).filter((n) => n.trim());
}
/**
 * The instructions before the chat, when they are too long (`most`) and get cut at their end: the notes among them – one
 * set further back than the chat goes, or everything after a chat that is not there – are taken out, for fitNotes.
 */
function leadNotes(heads, most) {
  if (heads.join('\n\n').length <= most) return [heads, []];
  const note = (n, i) => i > 0 && n.trim() && !isExampleMark(n);
  return [heads.filter((n, i) => !note(n, i)), heads.filter(note)];
}
/** How much of the end of a reply already begun is kept, where there is room, so the model can go on where it stops. */
const BEGUN_KEPT = 2000;
const BEGUN_LEAST = 600; // … and where your own message takes all of it
/** How many turns from the end a note is still one for the next reply (deeper ones are left with their message). */
const NOTES_NEAR = 8;
/**
 * The request as the phone's model takes it (decisions 292, 295), shaped so the conversation it keeps loaded can be
 * reused turn after turn:
 * - system: the instructions before the chat (the card, the persona…) – they stay the same from turn to turn;
 * - context: what changes every turn and the app puts after the history (the scene sheet, recalled moments, a note
 *   about a failed reply, continue / carry-on instructions) – sent with the new message, not in the instructions; and
 *   the end of a reply already begun, which takes its room from the history, not from those notes;
 * - history: the earlier turns; a chat that opens with the character's first message keeps it (in the instructions);
 * - prompt: the newest message.
 * A long chat keeps its newest turns, but the cut moves in steps (half the room at a time), not every turn – so the
 * history the phone already holds still matches for several turns.
 */
export function nativeTurns(messages, ctx = 4096) {
  const all = (messages || []).filter((m) => m && m.role).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user', content: textOf(m.content) }));
  let lead = 0;
  while (lead < all.length && all[lead].role === 'system') lead++;
  let late = []; // [note, how much of the chat stands before it]
  const turns = [];
  let said = 0;
  for (const m of all.slice(lead)) {
    if (m.role === 'system') {
      late.push([m.content, said]);
      continue;
    }
    said++;
    // two messages of the same side in a row (a tool result after a user turn…) become one
    if (turns.length && turns.at(-1).role === m.role) turns.at(-1).content += '\n\n' + m.content;
    else turns.push({ ...m });
  }
  const room = ctx * CHARS_PER_TOKEN;
  let prompt = '';
  let begun = '';
  // the reply already begun (an assistant prefill, or "continue" on a cut reply): the message it answers is the prompt
  if (turns.length >= 2 && turns.at(-1).role === 'assistant' && turns.at(-2).role === 'user') begun = turns.pop().content;
  if (turns.length && turns.at(-1).role === 'user') prompt = turns.pop().content;
  const most = Math.floor(room * 0.4); // a huge card must not crowd out the chat
  const heads = all.slice(0, lead).map((m) => m.content);
  // the character's opening message: part of the instructions (it never changes), so the history starts on a user turn
  let opener = '';
  if (turns.length && turns[0].role === 'assistant') {
    opener = turns.shift().content;
    // "continue" on a reply so long that the app sends nothing before it: that is no opening message, and its end must arrive
    if (!turns.length && !prompt && late.some(([n]) => isPrompt(n, 'rp_continue')) && heads.join('\n\n').length + opener.length > most) [begun, opener] = [opener, ''];
    else opener = `[The chat opened with this message of yours:]\n${opener}`;
  }
  const [first, moved] = leadNotes(heads, most - (opener && opener.length + 2));
  const system = [first.join('\n\n'), opener].filter(Boolean).join('\n\n').slice(0, most);
  late = [...moved.map((n) => [n, said ? -1 : 0]), ...late]; // (0: there is no chat, so they are this turn's)
  const those = (own) => late.filter(([, at]) => (at === said) === own).map(([n]) => n);
  const notes = fitNotes(those(true), those(false), Math.floor(room * 0.15)).join('\n\n');
  // what is left for the history: the room, less the instructions, this turn's message and notes, and the answer
  const free = room - system.length - prompt.length - notes.length - Math.min(2048, ctx / 4) * CHARS_PER_TOKEN;
  let budget = Math.max(1500, free);
  if (begun.trim()) {
    // the newest part of the chat, so it is served first: its end, as much as there is room for
    const most = Math.min(Math.max(Math.min(BEGUN_KEPT, room / 4), room * 0.15), Math.max(BEGUN_LEAST, free - 100));
    begun = `[Your reply so far – go on from exactly where it stops, without repeating it:]\n${begun.slice(-Math.floor(most))}`;
    budget = Math.max(300, free - begun.length);
  }
  const total = turns.reduce((n, t) => n + t.content.length, 0);
  let start = 0;
  if (total > budget) {
    // cut at steps of half the budget: the start moves only when the chat has grown by that much
    const step = budget / 2;
    const cut = Math.ceil((total - budget) / step) * step;
    let sum = 0;
    while (start < turns.length && sum < cut) sum += turns[start++].content.length;
  }
  let history = turns.slice(start);
  while (history.length && history[0].role === 'assistant') history = history.slice(1);
  return { system, context: [notes, begun].filter((x) => x.trim()).join('\n\n'), history, prompt: prompt || 'Go on.' };
}



// ---------- GGUF from Hugging Face (decision 296) ----------
const HF_API = `${HF}/api/models`;
const REPO = /^[A-Za-z0-9][\w.-]{0,95}\/[\w.-]{1,96}$/;
const okRepo = (r) => REPO.test(String(r)) && !/(^|\/)\.+$|\.\./.test(String(r)); // not "x/.." or "x/."
// a file in a repo: plain path segments ending in .gguf, no "..", nothing odd
const okPath = (p) => typeof p === 'string' && p.length < 300 && /\.gguf$/i.test(p) && p.split('/').every((x) => /^[\w.+ -]{1,200}$/.test(x) && !/^\.+$/.test(x));
export const QUANT = /(?:^|[-_.])((?:UD-)?(?:IQ\d_[A-Z0-9]+|Q\d_K_[SMLX]{1,2}|Q\d_K|Q\d_\d|Q\d_0|Q\d_1|BF16|F16|F32|MXFP4))(?=[-_.])/i;
// the last one in the name (decision 429): "…-qat-q4_0-unquantized-…-Q4_K.gguf" is a Q4_K file made from a Q4_0 model
const QUANT_ALL = new RegExp(QUANT.source, 'gi');
export const quantOf = (path) => ([...String(path).matchAll(QUANT_ALL)].pop()?.[1] || '').toUpperCase();
// on a phone's CPU: Q4_0 is repacked for ARM's fast int8 kernels; the K-quants are close behind
const QUANT_RANK = ['Q4_0', 'Q4_K_M', 'IQ4_NL', 'Q4_K_S', 'UD-Q4_K_XL', 'IQ4_XS', 'Q5_K_M', 'Q5_0', 'Q3_K_M', 'Q6_K', 'Q8_0'];

/** Hugging Face search, GGUF repos only, most downloaded first. */
export async function searchGguf(query, fetchFn = fetch) {
  const q = String(query || '').trim().slice(0, 100);
  if (!q) return [];
  const r = await fetchFn(`${HF_API}?search=${encodeURIComponent(q)}&filter=gguf&sort=downloads&direction=-1&limit=20`);
  if (!r.ok) throw new Error(`Hugging Face said ${r.status}`);
  const list = await r.json();
  return (Array.isArray(list) ? list : []).filter((m) => okRepo(m?.id || '')).map((m) => ({ repo: m.id, downloads: m.downloads || 0, likes: m.likes || 0 }));
}

/**
 * A big model cut into several files (decision 612): "name-00001-of-00003.gguf", as Hugging Face and llama.cpp have it.
 * All its parts are one model here – one size, one row, one download into a folder of its own; the engine opens the
 * first part and finds the others beside it by their names.
 */
const SPLIT = /-(\d{5})-of-(\d{5})\.gguf$/i;
const MAX_PARTS = 60;
const partsOk = (parts) =>
  Array.isArray(parts) &&
  parts.length >= 2 &&
  parts.length <= MAX_PARTS &&
  parts.every((p, i) => {
    const s = SPLIT.exec(p?.path || '');
    return s && okPath(p.path) && Number(s[1]) === i + 1 && Number(s[2]) === parts.length && p.path.replace(SPLIT, '') === parts[0].path.replace(SPLIT, '') && /^[0-9a-f]{64}$/.test(p.sha256 || '') && Number.isSafeInteger(p.size) && p.size > 0;
  });
// from every part's SHA-256: a first part can hold only the model's description, the same in two of a repo's sizes
const splitId = (parts) => `hf-${parts.reduce((n, p) => n ^ BigInt(`0x${p.sha256.slice(0, 12)}`), 0n).toString(16).padStart(12, '0')}`;
/** What a model added from Hugging Face is called on the phone: one file, or a folder with its parts in it. */
const customFiles = (m) =>
  m.parts
    ? { file: m.id, files: m.parts.map((p, i) => ({ repo: m.repo, commit: m.commit, path: p.path, size: p.size, sha256: p.sha256, local: `${m.id}-${String(i + 1).padStart(5, '0')}-of-${String(m.parts.length).padStart(5, '0')}.gguf` })) }
    : { file: `${m.id}.gguf` };
/** The parts among a repo's files as one entry each; a model with a part missing is left out. */
function joinParts(files) {
  const sets = new Map();
  const out = [];
  for (const f of files) {
    const s = SPLIT.exec(f.path);
    if (!s) {
      out.push(f);
      continue;
    }
    const key = `${f.path.replace(SPLIT, '')}/${s[2]}`;
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(f);
  }
  for (const set of sets.values()) {
    const parts = set.sort((a, b) => (a.path < b.path ? -1 : 1)).map(({ path, size, sha256 }) => ({ path, size, sha256 }));
    const whole = { ...set[0], size: parts.reduce((n, p) => n + p.size, 0), parts };
    if (partsOk(parts) && !isHelperGguf(whole) && !isVisionGguf(whole)) out.push(whole);
  }
  return out;
}

/**
 * A repo's GGUF files, pinned to its current commit with each file's size and SHA-256 (so the download is checked
 * like the catalogue's); a model split into parts is one entry (decision 612). Vision files ("mmproj…") are listed too (decision 544):
 * they go with the repo's models.
 */
export async function ggufFiles(repo, fetchFn = fetch) {
  if (!okRepo(repo)) throw new Error('not a Hugging Face model name');
  const r = await fetchFn(`${HF_API}/${repo}?blobs=true`);
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'this model needs a Hugging Face sign-in (gated) – not supported' : `Hugging Face said ${r.status}`);
  const d = await r.json();
  if (!/^[0-9a-f]{40}$/.test(d?.sha || '')) throw new Error('Hugging Face did not say which version this is');
  const files = joinParts((d.siblings || [])
    .filter((f) => okPath(f.rfilename) && /^[0-9a-f]{64}$/.test(f.lfs?.sha256 || '') && (f.lfs?.size || f.size) > 0)
    .map((f) => ({ path: f.rfilename, size: f.lfs?.size || f.size, sha256: f.lfs.sha256, quant: quantOf(f.rfilename) })))
    .sort((a, b) => a.size - b.size);
  const card = d.cardData || {};
  return { repo, commit: d.sha, license: String(card.license_name || card.license || '').slice(0, 60), gated: !!d.gated, arch: d.gguf?.architecture || '', ctxTrain: d.gguf?.context_length || 0, files };
}

/** The file to offer first: the best quant for a phone's CPU that this phone's RAM can hold. */
export function suggestedFile(files, device, info) {
  files = files.filter((f) => !isHelperGguf(f) && !isVisionGguf(f)); // a helper or a vision file is not a model to chat with (decisions 459, 544)
  const ok = files.filter((f) => !device?.totalMem || ramFor(f.size, moeShare(info, f.path)) <= ramGb(device));
  const pool = ok.length ? ok : files;
  for (const q of QUANT_RANK) {
    const f = pool.find((x) => x.quant === q);
    if (f) return f;
  }
  return pool[0] || null;
}

const STREAM_OS_GB = 3;
/**
 * About how much RAM (GB) a GGUF of this size needs to run with a 4K-token chat. A mixture of experts (share: the part
 * of its weights each token uses, decision 436) runs from a file bigger than the RAM: llama.cpp maps the file, and the
 * experts a token needs are read from storage when they are not in memory – about 2.5 times its active part kept in
 * memory was 40% of the full speed on the host test (OLMoE 7B-A1B: 1.5 of 3.7 tokens a second in a 1.5 GB limit),
 * and the phone's own share on top.
 */
export const ramFor = (size, share = 0) => {
  const gb = (s) => Math.ceil(((s / GB) * 1.2 + 1.2) * 2) / 2;
  // decision 437: that limit was the memory the model had to itself; a phone's RAM is also Android's and the other
  // apps' – about 3 GB more, so its experts still have the room measured
  return share > 0 && share < 1 ? Math.min(gb(size), gb(size * Math.min(1, share * 2.5)) + STREAM_OS_GB) : gb(size);
};
// the architectures llama.cpp runs as a mixture of experts, as Hugging Face names them (GGUF general.architecture)
const MOE_ARCH = /moe|^(deepseek|mixtral|gpt-oss|llama4|dots1|arctic|jamba|hunyuan|bailing|ernie4_5-moe|glm4moe|qwen3next|minimax)/i;
const MOE_NAME = /(?:^|[^0-9.])(\d+(?:\.\d+)?)b-a(\d+(?:\.\d+)?)b(?![a-z])/i; // "Qwen3-30B-A3B": its total, then its active part
/**
 * The part of a mixture of experts' weights each token uses (decision 436): "30B-A3B" in the file or repo name → 0.1;
 * a mixture-of-experts architecture without such a name → 0.25; any other model → 0.
 */
export function moeShare(m, path = m?.path) {
  const n = MOE_NAME.exec(`${path || ''} ${m?.repo || ''}`);
  if (n && +n[2] > 0 && +n[1] > +n[2]) return +n[2] / +n[1];
  return MOE_ARCH.test(String(m?.arch || '')) ? 0.25 : 0;
}
/** A mixture of experts bigger than this phone's RAM: it runs on the CPU, reading experts from storage (decision 436). */
export const streamsHere = (m, device) => !!m?.moe && !!device?.totalMem && ramFor(m.size) > ramGb(device) && fits(m, device);

const MTP_NAME = /(^|[^a-z])mtp([^a-z]|$)/i; // "…-MTP-GGUF", not "smtp"
/** A model added from Hugging Face, as a catalogue entry (its file name and id come from its SHA-256). */
export function customFromHf(info, f) {
  const id = f.parts ? splitId(f.parts) : `hf-${f.sha256.slice(0, 12)}`;
  const base = f.path.split('/').pop().replace(SPLIT, '').replace(/\.gguf$/i, '');
  return {
    id,
    engine: 'llama',
    custom: true,
    ...(f.parts ? { parts: f.parts } : {}),
    ...customFiles({ id, repo: info.repo, commit: info.commit, parts: f.parts }),
    name: base.slice(0, 60),
    desc: `${info.repo}${f.quant ? ` · ${f.quant}` : ''}`,
    repo: info.repo,
    commit: info.commit,
    path: f.path,
    size: f.size,
    sha256: f.sha256,
    license: info.license || 'see its page',
    params: f.quant || 'GGUF',
    quality: 0,
    minRam: ramFor(f.size, moeShare(info, f.path)),
    moe: moeShare(info, f.path) > 0,
    ctx: info.ctxTrain > 0 ? Math.max(512, Math.min(4096, info.ctxTrain)) : 4096, // a model trained on less: no more than it knows
    ctxMax: info.ctxTrain > 0 ? info.ctxTrain : 0, // how far its ⚙ may raise it
    mtp: MTP_NAME.test(info.repo) || MTP_NAME.test(f.path),
    ...(info.arch ? { arch: String(info.arch).slice(0, 40) } : {}), // a helper model is paired by it (decision 347)
  };
}

/**
 * The chat as llama.cpp takes it (decision 296): the messages themselves – the model's own template makes the prompt,
 * and the engine reads only what changed. Instructions first (one system message); a system note later in the chat
 * becomes a note in the user's turn (most templates allow a system message only at the start); turns of one side in a
 * row are joined; a reply already begun stays last, and the engine continues it. A long chat keeps its newest turns,
 * cut in steps of half the room so the start stays the same – and the engine's memory still matches – for a while.
 */
export function llamaMessages(messages, ctx = 4096, maxOut = 1024, squeeze = 1, maxPics = 0) {
  const all = (messages || []).filter((m) => m && m.role).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user', content: textOf(m.content), images: m.role === 'assistant' ? [] : picturesOf(m.content) }));
  let lead = 0;
  while (lead < all.length && all[lead].role === 'system') lead++;
  // a turn: its own text, and the system notes that came with it – kept apart, so a long note never pushes out the text
  const turns = [];
  for (const m of all.slice(lead)) {
    const role = m.role === 'system' ? 'user' : m.role;
    if (!turns.length || turns.at(-1).role !== role) turns.push({ role, text: '', notes: [], gone: '', images: [] });
    const t = turns.at(-1);
    t.images.push(...m.images);
    if (m.role !== 'system') t.text += (t.text ? '\n\n' : '') + m.content;
    else if (m.content.trim()) t.notes.push(m.content);
  }
  if (turns.length && turns.at(-1).role === 'assistant' && !turns.at(-1).text.trim()) turns.pop();
  // the squeeze (after a "too long") is fewer characters to a token: for the chat and for the answer's room alike
  const room = Math.floor(ctx * CHARS_PER_TOKEN * squeeze);
  // pictures (decision 544): the newest maxPics are sent, each taking about PICTURE_TOKENS of the room; older ones
  // (and all of them for a model without a vision file) are left out – a note in their turn says one was there
  let pics = Math.max(0, maxPics) * (squeeze < 1 ? 0.5 : 1);
  for (let i = turns.length; i-- > 0;) {
    const t = turns[i];
    const keep = Math.min(t.images.length, Math.floor(pics));
    pics -= keep;
    const gone = t.images.length - keep;
    t.images = t.images.slice(t.images.length - keep);
    if (gone) t.gone = `[${gone === 1 ? 'A picture was' : `${gone} pictures were`} here.]`;
  }
  const picRoom = turns.reduce((n, t) => n + t.images.length, 0) * PICTURE_TOKENS * CHARS_PER_TOKEN * squeeze;
  const avail = Math.max(600, room - Math.min(maxOut, ctx / 2) * CHARS_PER_TOKEN * squeeze - 200);
  // the instructions: at most half the room, and they leave the chat at least 40% of what is left after the answer
  const most = Math.floor(Math.min(room * 0.5, avail * 0.6));
  const [first, moved] = leadNotes(all.slice(0, lead).map((m) => m.content).filter(Boolean), most);
  const sys = first.join('\n\n').slice(0, most);
  // a chat without a message of yours in what is sent (Continue on a very long reply): one to carry those notes
  const alone = moved.length && !turns.some((t) => t.role === 'user');
  if (alone) turns.unshift({ role: 'user', text: 'Go on.', notes: moved, gone: '', images: [] });
  const budget = Math.max(300, avail - sys.length - picRoom);
  // the newest user turn; after it there may be a reply already begun, which the engine goes on in
  const begun = turns.length > 1 && turns.at(-1).role === 'assistant' ? turns.at(-1) : null;
  const asked = turns.length - (begun ? 2 : 1);
  const last = turns[asked];
  const noted = (t) => [...t.notes.map((n) => `[Note: ${n}]`), t.gone].filter(Boolean).join('\n\n');
  const len = (t) => t.text.length + noted(t).length + 2;
  const sum = (list) => list.reduce((n, t) => n + len(t), 0);
  // this turn's notes (scene sheet, recalled moments…): all of them where there is room beside the chat, else 30% of it
  const own = last?.notes || [];
  const back = alone ? [] : moved;
  const fitLast = (list) => {
    if (!last) return;
    last.notes = [];
    last.notes = fitNotes(own, back, Math.floor(Math.max(budget * 0.3, budget - sum(list) - 2)), '[Note: ]\n\n'.length);
  };
  fitLast(turns);
  const total = sum(turns);
  let start = 0;
  if (total > budget) {
    const step = budget / 2;
    const cut = Math.ceil((total - budget) / step) * step;
    for (let gone = 0; start < asked && gone < cut; start++) {
      gone += len(turns[start]);
      // a note set a few messages back (the author's note, world info at a depth) is meant to be there in every request:
      // when its message is cut, it goes with the newest one
      if (start >= turns.length - NOTES_NEAR) back.push(...turns[start].notes.filter((n) => !isExampleMark(n)));
    }
  }
  let kept = turns.slice(start);
  // after a cut the chat starts on a user turn (an opener at the very start is kept)
  if (start > 0) while (kept.length > 1 && kept[0].role === 'assistant') kept = kept.slice(1);
  if (start > 0) fitLast(kept);
  kept = kept.map((t) => ({ ...t }));
  // still too long (a huge newest message): the oldest text goes first, each keeping its end; the notes are kept
  let over = sum(kept) - budget;
  const shorten = (t, least = 0) => {
    const c = Math.max(0, Math.min(over, t.text.length - least));
    t.text = t.text.slice(c);
    over -= c;
  };
  // (of a reply already begun its end stays, before older turns and – a shorter one – before the whole of your message)
  const end = begun && kept.at(-1);
  if (end) shorten(end, BEGUN_KEPT);
  kept.slice(0, end ? -2 : -1).forEach((t) => shorten(t));
  if (end) shorten(end, BEGUN_LEAST);
  kept.slice(end ? -2 : -1).forEach((t) => shorten(t));
  const out = kept.map((t) => ({ role: t.role, content: [t.text, noted(t)].filter((x) => x.trim()).join('\n\n'), ...(t.images.length ? { images: t.images } : {}) })).filter((t) => t.content || t.images);
  if (!out.some((t) => t.role === 'user')) out.unshift({ role: 'user', content: 'Go on.' });
  return [...(sys ? [{ role: 'system', content: sys }] : []), ...out];
}

/**
 * Continue on a llama.cpp model (decision 603): the request with the cut reply last, so the engine goes on inside it.
 * What the prompt puts after the chat (the scene sheet, instructions for the reply) goes before that reply: after it, it
 * became a new turn of yours, and the model answered that instead. → null when the last thing said is not a reply
 */
export function continueInside(messages) {
  let at = messages.length - 1;
  while (at >= 0 && messages[at].role === 'system') at--;
  if (at < 0 || messages[at].role !== 'assistant' || !textOf(messages[at].content).trim()) return null;
  return [...messages.slice(0, at), ...messages.slice(at + 1), messages[at]];
}

// ---------- UltraFix (decision 317) ----------
/** What local-dream's UltraFix runs on by default: quality words with no subject, so the tiles do not each redraw it. */
export const ULTRAFIX_PROMPT = 'masterpiece, best quality, 4k resolution';
/**
 * Its own steps (1–20, default 10) and how many of them change the picture (1–10, at most the steps; default 4). Not 0:
 * the engine always runs at least one (decision 317 review).
 */
export const ultrafixSettings = (o = {}) => {
  const steps = Math.max(1, Math.min(20, Math.round(Number(o.steps)) || 10));
  const n = Number(o.change);
  const change = Math.max(1, Math.min(10, steps, Number.isFinite(n) && o.change !== '' && o.change != null ? Math.round(n) : 4));
  return { steps, change, quality: o.quality !== false };
};
/**
 * The strength that makes the engine run exactly `change` of `steps` steps: it starts at floor(steps × (1 − strength)),
 * so aim at the middle of that step (as local-dream's app does) – rounding can then never tip it over.
 */
export const ultrafixStrength = (change, steps) => (steps > 0 ? Math.max(0, Math.min(1, (Math.max(0, Math.min(steps, change)) - 0.5) / steps)) : 0);
/**
 * Whether a model can UltraFix: as local-dream offers it (decision 317 review), the fast SDXL builds (DMD2, CFG 1) only –
 * its recipe is tuned for few steps at CFG 1, and SD 1.5 was "not worth it" there.
 */
export const ultrafixable = (m) => familyOf(m) === 'sdxl' && m?.defaults?.cfg === 1;
/**
 * Why a picture cannot be UltraFixed, or '' – the engine's own rules: sides in 8s, the shorter at least its 1024 tile,
 * the longer at most 8192.
 */
export function ultrafixWhyNot({ kind, width, height }) {
  if (kind !== 'sdxl') return 'UltraFix is for the fast SDXL models';
  const least = 1024;
  if (width % 8 || height % 8) return `its sides must be multiples of 8 (it is ${width} × ${height})`;
  if (Math.min(width, height) < least) return `its shorter side must be at least ${least} – make it 4× sharper first`;
  if (Math.max(width, height) > 8192) return 'it is larger than 8192 pixels a side';
  return '';
}

// ---------- your own image models (decision 318) ----------
/** SDXL and Anima are made at 1024 × 1024 and cut to another shape. */
export const cutFrom1024 = (f) => f === 'sdxl' || f === 'anima';
/** A folder name for one: own-<slug>-<time>, a plain name the phone's model folder takes. */
export const ownId = (name, now = Date.now()) => `own-${String(name || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'model'}-${now.toString(36)}`;
/**
 * What a converted or unpacked model is, from the files in it (local-dream's markers and parts): → { family, native,
 * sides, npuOnly } or { why } when it is nothing the engine runs. native: the engine's type for it.
 */
export function ownKind(files = [], sizes = [], loraSizes = [], encSizes = []) {
  const has = (f) => files.includes(f);
  // the parts local-dream's engine will not start without (decision 318 review): a zip short of one is refused now,
  // not at its first picture
  const lacks = (need) => need.filter((f) => !(Array.isArray(f) ? f.some(has) : has(f))).map((f) => (Array.isArray(f) ? f.join(' or ') : f));
  const missing = (need, what) => {
    const l = lacks(need);
    return l.length ? { why: `it is not a complete ${what} model (${l.join(', ')} missing)` } : null;
  };
  const vPred = has('V_PRED') ? { vPred: true } : {};
  // an Anima Turbo build for the 8 Elite's NPU (decision 352), as sebekblessing's scripts make it – one made at home from
  // another Anima (NovaAnime…): the app's own engine runs it
  // (351 review: a build missing its text.bin is named as one, so what is missing is said)
  // decision 357: its sizes are the graphs found in all four pieces and dec.bin at import (sizes); none read → the six
  if (has('part0.bin') && (has('text.bin') || has('part1.bin'))) {
    const held = (Array.isArray(sizes) ? sizes : []).filter((x) => /^[0-9]{3,4}x[0-9]{3,4}$/.test(x));
    // decision 369: the sizes whose pieces also hold a LoRA slot graph (always among the sizes held)
    const slots = (Array.isArray(loraSizes) ? loraSizes : []).filter((x) => held.includes(x));
    // decision 493: the sizes its picture encoder (enc.bin) has – among the sizes it makes
    const enc = (Array.isArray(encSizes) ? encSizes : []).filter((x) => /^[0-9]{3,4}x[0-9]{3,4}$/.test(x) && (!held.length || held.includes(x)));
    return missing(['text.bin', 'part1.bin', 'part2.bin', 'part3.bin', 'dec.bin', ['qwen_embed_q8.raw', 'qwen_embed_f16.raw'], 't5_embed_f16.raw', 'qwen_tokenizer.json', 't5_tokenizer.json'], 'Anima Turbo') || { family: 'animaturbo', native: 'animaturbo', sides: turboSides(held.length ? held : TURBO_SIZES), npuOnly: true, ...(held.length ? { sizes: held } : {}), ...(slots.length ? { loraSizes: slots } : {}), ...(enc.length ? { encSizes: enc } : {}) };
  }
  const dit = [['ZIMAGE', 'zimage'], ['KLEIN', 'klein'], ['QWEN_IMAGE_2_1', 'qwen21'], ['KREA_2_TURBO', 'krea2turbo']].find(([k]) => has(k));
  if (dit) {
    const vision = dit[1] === 'qwen21' || dit[1] === 'krea2turbo' ? ['llm_vision.gguf'] : [];
    return missing([['dit.safetensors', 'dit.gguf'], 'llm.gguf', 'vae.safetensors', ...vision], 'DiT') || { family: dit[1], native: dit[1], sides: [1024, 768], npuOnly: true };
  }
  if (has('ANIMA') || has('unet_part1.bin')) {
    return missing(['tokenizer.json', 'tokenizer_t5.json', 'clip.bin', 'unet_part1.bin', 'unet_part2.bin', 'vae_decoder.bin', 'token_emb.bin'], 'Anima') || { family: 'anima', native: 'anima', sides: [1024], npuOnly: true };
  }
  if (has('SDXL')) {
    const npu = has('unet.bin');
    if (!npu && !has('unet.mnn')) return { why: 'it is marked SDXL but has no unet' };
    const ext = npu ? 'bin' : 'mnn';
    return missing(['tokenizer.json', 'clip.mnn', 'clip_2.mnn', `vae_decoder.${ext}`, 'pos_emb.bin', 'token_emb.bin', 'pos_emb_2.bin', 'token_emb_2.bin'], 'SDXL') || (npu ? { family: 'sdxl', native: 'sdxl', sides: [1024], npuOnly: true, ...vPred } : { family: 'sdxl', native: 'sdxlmnn', sides: [1024], ...vPred });
  }
  if (has('unet.bin') || has('unet.mnn')) {
    const npu = has('unet.bin');
    const short = missing(['tokenizer.json', 'clip_v2.mnn', `vae_decoder.${npu ? 'bin' : 'mnn'}`, 'pos_emb.bin', 'token_emb.bin'], 'SD 1.5');
    if (short) return short;
    if (!npu) return { family: 'sd15', native: 'sd15cpu', sides: [512, 384, 256], ...vPred };
    const sq = [1024, 768].filter((n) => has(`${n}.patch`) || has(`${n}x${n}.patch`));
    return { family: 'sd15', native: 'sd15npu', sides: [...sq, 512], npuOnly: true, ...vPred };
  }
  return { why: 'it has none of the files of a model the image engines run (unet.bin, unet.mnn, unet_part1.bin, a DiT, or an Anima Turbo build)' };
}
/** A kept own model as the app's image model: listed, picked and run as the catalogue's are. */
export function ownModel(e) {
  const fam = e.family || 'sd15';
  const params = { sd15: 'SD 1.5', sdxl: 'SDXL', anima: 'Anima', animaturbo: 'Anima Turbo' }[fam] || 'DiT';
  const where = e.native === 'sd15cpu' || e.native === 'sdxlmnn' ? 'GPU/CPU' : 'NPU';
  const how = e.from === 'convert' ? `converted here${e.clipSkip === 2 ? ' · CLIP skip 2' : ''}${e.loras ? ` · ${e.loras} LoRA${e.loras === 1 ? '' : 's'}` : ''}` : 'from a zip';
  return {
    id: e.id,
    name: e.name,
    desc: `Your own ${params} model, ${how} (${where})`,
    family: fam,
    own: e.native,
    file: e.id,
    unzip: true, // a folder on the phone
    size: e.bytes || 0,
    params,
    license: 'its own licence',
    style: e.style || 'anime',
    minRam: 0,
    sides: e.sides || [512],
    npuOnly: !!e.npuOnly,
    ...(isDitFamily(fam) ? { defaults: { cfg: 1 } } : {}),
    ...(fam === 'anima' ? { lowram: e.lowram !== false, seqDit: !!e.seqDit } : {}),
    // as the listed Anima Turbo models (decision 352)
    ...(fam === 'animaturbo' ? { defaults: { steps: 8, cfg: 1, sampler: 'euler' }, stepChoices: TURBO_STEPS, ...(Array.isArray(e.sizes) && e.sizes.length ? { sizes: e.sizes } : {}), ...(Array.isArray(e.loraSizes) && e.loraSizes.length ? { loraSizes: e.loraSizes } : {}), ...(Array.isArray(e.encSizes) && e.encSizes.length ? { encSizes: e.encSizes } : {}) } : {}),
  };
}

// decision 321: what the temporary-file cleaner found, said by kind
const KINDS = {
  download: ['download that did not finish', 'downloads that did not finish', ' – they start again from nothing'],
  unpack: ['model left half unpacked', 'models left half unpacked', ''],
  copy: ['file left half copied', 'files left half copied', ''],
  share: ['copy made for sharing', 'copies made for sharing', ''],
};

/** "2 downloads that did not finish (1.2 GB) – they start again from nothing" for each kind found. */
export function tempLines(items) {
  const by = new Map();
  for (const it of items || []) {
    const k = KINDS[it.kind] ? it.kind : 'copy';
    const b = by.get(k) || { n: 0, bytes: 0 };
    b.n++;
    b.bytes += it.bytes || 0;
    by.set(k, b);
  }
  return [...by].map(([k, b]) => `${b.n} ${KINDS[k][b.n === 1 ? 0 : 1]} (${fmtBytes(b.bytes)})${KINDS[k][2]}`);
}

// ---------- which engine runs a model (decision 424) ----------
// A chip on each on-device row says what runs it, so what a model can do (GPU, NPU, its speed) is not a guess.
const ENGINES = {
  litert: { id: 'litert', name: 'LiteRT-LM', title: "Google's LiteRT-LM runs it (a .litertlm file) – on the CPU or the GPU" },
  litertnpu: { id: 'litert', name: 'LiteRT', title: "Google's LiteRT runs it in Chronicle's own engine – a graph built ahead of time for the Snapdragon 8 Elite's NPU, with Qualcomm's runtime" },
  llama: { id: 'llama', name: 'llama.cpp', title: 'llama.cpp runs it (a GGUF file) – on the CPU, or where chosen a Snapdragon GPU (chat models) or NPU (speech models, experimental)' },
  localdream: { id: 'localdream', name: 'local-dream', title: "xororz's local-dream runs it – MNN on the CPU/GPU, Qualcomm's QNN on the NPU" },
  dit: { id: 'dit', name: 'local-dream DiT', title: "local-dream's DiT engine runs it – stable-diffusion.cpp and ggml, on the Snapdragon NPU" },
  anima: { id: 'anima', name: 'Anima engine', title: "Chronicle's own Anima engine runs it – Qualcomm's QNN on the Snapdragon NPU" },
};
/** { id, name, title } of the engine that runs `m` on the phone, or null when it is not an on-device model. */
export function engineOf(m) {
  if (!m) return null;
  if (m.engine === 'asr') return { litert: ENGINES.litert, 'litert-npu': ENGINES.litertnpu }[m.runtime] || ENGINES.llama;
  if (m.engine === 'llama' || m.engine === 'helper' || m.engine === 'vision' || m.custom) return ENGINES.llama;
  if (TEXT_MODELS.includes(m)) return ENGINES.litert;
  if (UPSCALERS.includes(m)) return ENGINES.localdream;
  if (IMAGE_MODELS.includes(m)) {
    const f = familyOf(m);
    if (f === 'animaturbo') return ENGINES.anima;
    if (isDitFamily(f)) return ENGINES.dit;
    return ENGINES.localdream;
  }
  return null;
}
