# On-device models: research and plan (Dec 2026)

**Status (decision 292):** phase 1 is built: the Models screen, the downloader, LiteRT-LM text, and image generation with local-dream (the owner approved it: Chronicle is non-commercial, and it is credited). The image engine runs on MNN CPU/GPU; the NPU build is still to do. Phase 2 (decisions 296–297) added GGUF models on llama.cpp. Decision 298 moved the screen to the model picker (📴 Local › Manage), added each model's settings, and lets any chat model draw with the image model. The rest below is the research it was built from.

The owner asked for an "Off Grid AI"-style section: local text models, image generation and the rest, with a model downloader, made efficient for phones. At the time, Chronicle had one on-device model: Qwen2.5-0.5B on transformers.js / ONNX-WASM inside the WebView. It was slow, had no downloader UI and no other modalities; decision 298 removed it. Everything below comes from three research passes on 3 Dec 2026; sources are linked.

## What Off Grid AI does
- **Repository and licence:** the public repo is MIT (https://github.com/off-grid-ai/OGAM, also alichherawalla/off-grid-mobile). Its model logic, catalogue and "Pro" parts are in private repos.
- **Framework:** React Native.
- **Text:** llama.cpp through its own llama.rn fork, plus Google LiteRT-LM 0.20.0 for Gemma 4 `.litertlm`.
- **Image generation:** local-dream (MNN on CPU, Qualcomm QNN on NPU), run as a localhost HTTP subprocess.
  - Licence: **CC BY-NC 4.0, so not usable here.**
  - It also uses stable-diffusion.cpp for GGUF image models, on CPU only on Snapdragon.
- **Speech-to-text:** whisper.rn. **Text-to-speech:** Kokoro through ExecuTorch.
- **Documents:** MiniLM GGUF embeddings, SQLite storage, brute-force cosine search, exposed as a `search_knowledge_base` tool. PDF text comes from `PdfRenderer`.
- **Video:** Wan 2.1/2.2 on stable-diffusion.cpp, 320×192, 17 frames.
- **Downloader:**
  - Catalogue: a JSON catalogue (files pinned to Hugging Face commits, size, sha256, `minRamGb`, `minLlamaBuild`) plus Hugging Face search.
  - Transfer: a WorkManager foreground worker with Range resume and a SHA-256 check.
- **"For this phone":** chosen from total RAM, with a budget of about 52% of RAM on Android.
- **Efficiency:**
  - GPU layers capped by RAM: 0 at 6 GB or less, 12 at 8 GB or less, 24 above.
  - Context capped by RAM: 2K / 4K / 8K.
  - KV cache in f16 / q8_0 / q4_0.
  - Models evicted under memory pressure.
  - Their own note: crashes follow *free* RAM, not total RAM.
- **Models it offers:** "K2 Horizon" (IFM) and "Spark X2.6" (SparkLLM / XHToken) are third-party Apache-2.0 models, not Off Grid's own.

## Text models: which runtime
| | LiteRT-LM (Google) | llama.cpp |
|---|---|---|
| Getting it | Google Maven `com.google.ai.edge.litertlm:litertlm-android` 0.20.0, no NDK | no official AAR; build with the NDK (`examples/llama.android/lib`) |
| Size added | ~20 MB arm64 | ~6.5 MB core, +6 MB chat templates and tools, +2 MB vision, +5 MB OpenCL |
| GPU | maintained OpenCL path across vendors | OpenCL only on Adreno 750+ (8 Gen 3 and newer); Vulkan often slower than CPU |
| Models | `.litertlm` (litert-community: Gemma 4 E2B/E4B, Qwen3.5 …) | any GGUF on Hugging Face |
| Extras | images, audio, tool calling, thinking, multi-token prediction (up to 2.2× decode) | tool calling and Jinja templates, images (`mtmd`) |
| Licence | Apache-2.0 | MIT |
| Speed | Gemma 4 E2B on S26 Ultra GPU: prefill 3808 tok/s, decode 52 tok/s, 676 MB CPU memory | Qwen3.5-2B Q4_0 on 8+ Gen 1 CPU: prefill ~100 tok/s, decode ~15 tok/s |

MediaPipe LLM Inference is deprecated in favour of LiteRT-LM. MLC, ONNX Runtime GenAI and ExecuTorch are not worth adopting first.

**Plan:** LiteRT-LM first, as a Java Capacitor plugin that streams tokens; llama.cpp second, for any GGUF; NPU later. Keep transformers.js as the fallback.

## Making it efficient on a phone
- **RAM tiers:** keep weights + KV cache at or below about 45% of total RAM, and check *free* RAM before loading.
  | Phone RAM | What fits |
  |---|---|
  | 4 GB | ~1B |
  | 6 GB | 2B / Gemma 4 E2B (GPU) |
  | 8 GB | 3–4B Q4 |
  | 12 GB | E4B / 4B Q8 |
  | 16 GB | 9B Q4 |
- **Quantization:**
  - llama.cpp: Q4_0, repacked for ARM at load and the fastest prefill. Q4_K_M only for quality. Q3/Q2 only for 4 GB phones.
  - LiteRT: int4 / mixed-int4.
- **Context:** 4–8K. Quantize the KV cache to q8_0 (needs flash attention). 4 threads on the big cores; `n_ubatch` 256–512.
- **Reuse the prompt between turns:**
  - Keep the context alive and evaluate only the new part.
  - Hybrid and sliding-window models (Qwen3.5, Gemma 4) cannot roll back to any point, so keep history append-only and checkpoint.
  - LiteRT `Conversation` keeps state; `Session.clone()` branches from a shared prefix.
- **Thermals:**
  - Watch `PowerManager.getThermalHeadroom` and the thermal status listener; under heat use fewer threads and a shorter context.
  - Unload at `onTrimMemory(BACKGROUND)`. From API 34 `onLowMemory` is never called.
  - Long runs in the existing foreground service.
- **Device check:**
  - RAM: `ActivityManager.MemoryInfo.totalMem` / `availMem`.
  - Chip: `Build.SOC_MODEL`.
  - Vulkan / OpenCL: probe for them.
  - Map these to Fast / Balanced / Best.

## Downloader
- **Where files come from:**
  - `https://huggingface.co/{repo}/resolve/{commit}/{file}` redirects to the CDN.
  - The redirect carries `X-Linked-Size`, plus `X-Linked-ETag` (= SHA-256 = the LFS oid).
  - It also carries `x-repo-commit`: pin that commit.
  - The CDN honours Range (206).
- **Transfer:**
  - Our own resumable loop: a `.part` file, SHA-256 hashed while writing, survives restarts.
  - Check free space first with `StorageManager.getAllocatableBytes`.
  - Store in `getExternalFilesDir()`: no permission needed, removed on uninstall.
- **Catalogue:**
  - A JSON list shipped with the app: repo, commit, file, size, sha256, engine, min RAM, abilities, licence.
  - Plus Hugging Face search for GGUF once llama.cpp is in.
- **Starting list** (sizes from the Hugging Face API):
  | Model | Size | Licence | Abilities | Tier |
  |---|---|---|---|---|
  | Qwen3.5-0.8B | 563 MB | Apache-2.0 | vision | Fast |
  | Qwen3.5-2B | 1.21 GB | Apache-2.0 | | |
  | Gemma 4 E2B `.litertlm` | 2.59 GB | Apache-2.0 | text + image + audio | Balanced |
  | Granite 4.2 3B | 2.13 GB | Apache-2.0 | | |
  | Qwen3.5-4B | 2.6–2.75 GB | Apache-2.0 | | |
  | Gemma 4 E4B `.litertlm` | 3.66 GB | Apache-2.0 | | Best |
  | Qwen3.5-9B | 5.4 GB | Apache-2.0 | | 12–16 GB phones |
  | K2 Horizon 3.7B | — | Apache-2.0 | | |
  | Spark X2.6 4B | — | Apache-2.0 | | |

## The other tabs
- **Documents (Q&A over your files):**
  - ONNX Runtime Android AAR (Maven) with bge-small-en-v1.5 int8, about 35 MB, MIT.
  - Vectors in IndexedDB or SQLite.
  - `PdfRenderer.getTextContents()` on API 35+, PdfBox-Android (Apache) as the fallback. MuPDF is AGPL, so no.
  - Chronicle already has EmbeddingGemma for 🧠 Smart memory; that can serve here too.
- **Speech-to-text:**
  - Moonshine Voice: Maven `ai.moonshine:moonshine-voice`, MIT, streaming, 34M-parameter Tiny model on demand.
  - sherpa-onnx AAR (Apache-2.0, about 50 MB, not on Maven) for many languages; it also does TTS.
- **Text-to-speech:**
  - Android's own `TextToSpeech` (already used) as the free baseline.
  - Kokoro int8 or a permissive Piper voice through sherpa-onnx, on demand. Since sherpa-onnx v2 the phonemiser has no GPL parts; normalise numbers ourselves.
  - Do not bundle espeak-ng (GPL-3.0).
- **Image generation:**
  - Ship last, as a beta for Snapdragon 8 Gen 2+ with 8 GB+ RAM.
  - SD 1.5 (ideally a few-step LCM) from Qualcomm AI Hub assets through `onnxruntime-android-qnn` (Maven). UNet takes about 76 ms per step on 8 Gen 3, about 2–4 s per image (estimated).
  - Not local-dream (non-commercial). MediaPipe Image Generator is stale; use it only for a prototype.
  - SD3.5 / FLUX: no phone-ready runtime found.
- **Video:** not practical. Qualcomm's research demo needs Snapdragon 8 Gen 4 and is unreleased; Off Grid's 320×192 clips are a toy. Skip.

## Phases
1. **Downloader and LiteRT-LM text.**
   - A Models screen (Text first) with "For this phone" picks from RAM and chip.
   - A catalogue with commit-pinned files, resumable checked downloads, storage view and delete.
   - A native `LocalLlm` plugin on LiteRT-LM (GPU, CPU fallback) that streams into the existing model list as "On-device" models.
   - Memory and thermal guards.
2. **llama.cpp for GGUF** (decision 296, built). NDK build, CPU + KleidiAI with the CPU variant for the phone's chip
   picked at start, prompt reuse (longest shared start, plus checkpoints for Qwen 3.5's recurrent layers), side
   requests that keep the chat's memory, real "continue", Qwen 3.5's MTP head behind a speed test measured on the
   phone, a GGUF list (LFM3 1.7B, Qwen 3.5 2B/9B MTP, K2 Horizon 3.7B, Spark X2.6 4B) and Hugging Face GGUF search.
   Not yet: OpenCL on Adreno (llama.cpp's OpenCL backend), vision models (mmproj). (Split GGUFs work since decision 612.)
3. **Speech.** Moonshine speech-to-text in place of the system recogniser when chosen; Kokoro voices.
4. **Documents.** On-device embeddings and PDF text, as a chat tool.
5. **Image generation (beta).** SD 1.5 on Qualcomm NPU.
