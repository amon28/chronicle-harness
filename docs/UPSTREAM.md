# What Chronicle is built from, and what is newer

Checked 2026-12-04 by `node scripts/upstream.mjs --write` (decision 327). Each pin is read from the file in the last
column. A newer version is not taken by itself: it needs its own hash, the gate and a phone test.

**3** newer version · **1** new files · **1** check by hand · **5** takes the newest · **83** up to date

## Engines and native code

| What | Used for | Pinned | Newest | Status | Pinned in |
|---|---|---|---|---|---|
| [llama.cpp](https://github.com/ggml-org/llama.cpp/releases) | GGUF text engine (CPU, Adreno OpenCL) | b12973 | b12977 | newer version – 2 newer | scripts/fetch-llama.sh |
| [Qualcomm AI Runtime (QNN headers)](https://softwarecenter.qualcomm.com/catalog/item/Qualcomm_AI_Runtime_Community) | building the Anima Turbo engine | 2.51.0.260929 |  | check by hand – Qualcomm has no public version list; it must match the runtime local-dream ships | scripts/fetch-qnn.sh |
| [proot, libtalloc, libandroid-shmem (Termux)](https://github.com/termux/termux-packages) | the Linux shell (Claude Code, Python) | 5.1.107.105 / 2.6.0 / 0.7 | 5.1.107.105 / 2.6.0 / 0.7 | up to date – with a patch (scripts/proot): if the newer one has upstream f19f447, take that part out | scripts/fetch-proot.sh |
| [com.google.ai.edge.litertlm:litertlm-android](https://github.com/google-ai-edge/LiteRT-LM/releases) | LiteRT-LM text engine | 0.20.1 | 0.20.1 | up to date | android/app/build.gradle |
| [Khronos OpenCL-Headers](https://github.com/KhronosGroup/OpenCL-Headers/tags) | OpenCL for llama.cpp on the Adreno GPU | v2026.05.29 | v2026.05.29 | up to date | scripts/fetch-llama.sh |
| [Khronos OpenCL-ICD-Loader](https://github.com/KhronosGroup/OpenCL-ICD-Loader/tags) | OpenCL for llama.cpp on the Adreno GPU | v2026.05.29 | v2026.05.29 | up to date | scripts/fetch-llama.sh |
| [local-dream](https://github.com/xororz/local-dream/releases) | image engine, DiT engine, QNN runtime, upscalers | v3.0.0-alpha.8 | v3.0.0-alpha.8 | up to date | scripts/fetch-sd.sh |

## Android libraries

| What | Used for | Pinned | Newest | Status | Pinned in |
|---|---|---|---|---|---|
| [Android NDK](https://developer.android.com/ndk/downloads) | builds llama.cpp and the Anima Turbo engine | 30.0.16248370 | 30.0.16248370 | up to date | android/app/build.gradle |
| androidx.activity:activity | Android build / app library | 1.13.0 | 1.13.0 | up to date | android/variables.gradle |
| androidx.appcompat:appcompat | Android build / app library | 1.8.0 | 1.8.0 | up to date | android/variables.gradle |
| androidx.coordinatorlayout:coordinatorlayout | Android build / app library | 1.3.0 | 1.3.0 | up to date | android/variables.gradle |
| androidx.core:core | Android build / app library | 1.19.1 | 1.19.1 | up to date | android/variables.gradle |
| androidx.core:core-splashscreen | Android build / app library | 1.2.0 | 1.2.0 | up to date | android/variables.gradle |
| androidx.documentfile:documentfile | Android build / app library | 1.1.0 | 1.1.0 | up to date | android/app/build.gradle |
| androidx.fragment:fragment | Android build / app library | 1.9.1 | 1.9.1 | up to date | android/variables.gradle |
| androidx.webkit:webkit | Android build / app library | 1.18.0 | 1.18.0 | up to date | android/variables.gradle |
| [CMake (Android SDK)](https://developer.android.com/studio/projects/install-ndk) | the native build | 4.1.2 | 4.1.2 | up to date | android/app/build.gradle |
| com.android.tools.build:gradle | Android build / app library | 9.5.3 | 9.5.3 | up to date | android/build.gradle |
| com.google.gms:google-services | Android build / app library | 4.6.0 | 4.6.0 | up to date | android/build.gradle |
| [Gradle](https://gradle.org/releases/) | the Android build | 9.9.3 | 9.9.3 | up to date | android/gradle/wrapper/gradle-wrapper.properties |

## npm (in the app)

| What | Used for | Pinned | Newest | Status | Pinned in |
|---|---|---|---|---|---|
| [@anthropic-ai/sdk](https://www.npmjs.com/package/@anthropic-ai/sdk) | package.json: ^1.8.0 | 1.17.0 | 1.17.0 | up to date | package-lock.json |
| [@capacitor/android](https://www.npmjs.com/package/@capacitor/android) | package.json: ^9.0.0 | 9.0.0 | 9.0.0 | up to date | package-lock.json |
| [@capacitor/app](https://www.npmjs.com/package/@capacitor/app) | package.json: ^9.0.2 | 9.0.2 | 9.0.2 | up to date | package-lock.json |
| [@capacitor/core](https://www.npmjs.com/package/@capacitor/core) | package.json: ^9.0.0 | 9.0.0 | 9.0.0 | up to date | package-lock.json |
| [@capacitor/filesystem](https://www.npmjs.com/package/@capacitor/filesystem) | package.json: ^9.0.0 | 9.0.0 | 9.0.0 | up to date | package-lock.json |
| [@capacitor/inappbrowser](https://www.npmjs.com/package/@capacitor/inappbrowser) | package.json: ^5.0.0 | 5.0.0 | 5.0.0 | up to date | package-lock.json |
| [@capacitor/share](https://www.npmjs.com/package/@capacitor/share) | package.json: ^9.0.2 | 9.0.2 | 9.0.2 | up to date | package-lock.json |
| [@huggingface/transformers (CDN)](https://www.npmjs.com/package/@huggingface/transformers) | semantic search embeddings | 4.3.2 | 4.3.2 | up to date | src/embed.worker.js |
| [@xterm/addon-fit](https://www.npmjs.com/package/@xterm/addon-fit) | package.json: ^0.11.0 | 0.11.0 | 0.11.0 | up to date | package-lock.json |
| [@xterm/xterm](https://www.npmjs.com/package/@xterm/xterm) | package.json: ^6.0.0 | 6.0.0 | 6.0.0 | up to date | package-lock.json |
| [acorn](https://www.npmjs.com/package/acorn) | package.json: ^8.19.0 | 8.19.0 | 8.19.0 | up to date | package-lock.json |
| [buffer](https://www.npmjs.com/package/buffer) | package.json: ^6.0.3 | 6.0.3 | 6.0.3 | up to date | package-lock.json |
| [dompurify](https://www.npmjs.com/package/dompurify) | package.json: ^3.4.17 | 3.5.1 | 3.5.1 | up to date | package-lock.json |
| [fflate](https://www.npmjs.com/package/fflate) | package.json: ^0.8.3 | 0.8.3 | 0.8.3 | up to date | package-lock.json |
| [highlight.js](https://www.npmjs.com/package/highlight.js) | package.json: ^11.12.0 | 11.12.0 | 11.12.0 | up to date | package-lock.json |
| [isomorphic-git](https://www.npmjs.com/package/isomorphic-git) | package.json: ^1.27.1 | 1.45.0 | 1.45.0 | up to date | package-lock.json |
| [jsqr](https://www.npmjs.com/package/jsqr) | package.json: ^1.4.0 | 1.4.0 | 1.4.0 | up to date | package-lock.json |
| [katex](https://www.npmjs.com/package/katex) | package.json: ^0.19.1 | 0.19.1 | 0.19.1 | up to date | package-lock.json |
| [lucide](https://www.npmjs.com/package/lucide) | package.json: 1.87.0 | 1.87.0 | 1.87.0 | up to date | package-lock.json |
| [marked](https://www.npmjs.com/package/marked) | package.json: ^18.1.3 | 18.4.0 | 18.4.0 | up to date | package-lock.json |
| [mermaid](https://www.npmjs.com/package/mermaid) | package.json: ^12.3.0 | 12.4.1 | 12.4.1 | up to date | package-lock.json |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist) | package.json: ^6.5.438 | 6.5.438 | 6.5.438 | up to date | package-lock.json |
| [Pyodide (CDN)](https://github.com/pyodide/pyodide/releases) | the Python sandbox | 314.0.8 | 314.0.8 | up to date | src/sandbox.js |

## npm (build and tests)

| What | Used for | Pinned | Newest | Status | Pinned in |
|---|---|---|---|---|---|
| [@iconify-json/material-symbols](https://www.npmjs.com/package/@iconify-json/material-symbols) | package.json: 1.2.101 | 1.2.101 | 1.2.102 | newer version | package-lock.json |
| [@playwright/test](https://www.npmjs.com/package/@playwright/test) | package.json: 1.63.0 | 1.63.0 | 1.65.2 | newer version – 5 newer | package-lock.json |
| [@capacitor/cli](https://www.npmjs.com/package/@capacitor/cli) | package.json: ^9.0.0 | 9.0.0 | 9.0.0 | up to date | package-lock.json |
| [@iconify-json/fluent-emoji-flat](https://www.npmjs.com/package/@iconify-json/fluent-emoji-flat) | package.json: 1.2.6 | 1.2.6 | 1.2.6 | up to date | package-lock.json |
| [@iconify-json/ph](https://www.npmjs.com/package/@iconify-json/ph) | package.json: 1.2.2 | 1.2.2 | 1.2.2 | up to date | package-lock.json |
| [eslint](https://www.npmjs.com/package/eslint) | package.json: ^10.16.0 | 10.16.0 | 10.16.0 | up to date | package-lock.json |
| [globals](https://www.npmjs.com/package/globals) | package.json: ^17.15.0 | 17.15.0 | 17.15.0 | up to date | package-lock.json |
| [vite](https://www.npmjs.com/package/vite) | package.json: ^8.3.5 | 8.4.1 | 8.4.1 | up to date | package-lock.json |
| [vitest](https://www.npmjs.com/package/vitest) | package.json: ^5.1.2 | 5.1.2 | 5.1.2 | up to date | package-lock.json |

## Installed on the phone at run time

| What | Used for | Pinned | Newest | Status | Pinned in |
|---|---|---|---|---|---|
| [@agentclientprotocol/claude-agent-acp](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp) | its ACP adapter | not pinned | 0.114.0 | takes the newest – installed or updated from the app | src/claudecode.js |
| [@anthropic-ai/claude-code](https://www.npmjs.com/package/@anthropic-ai/claude-code) | Claude Code on the phone | not pinned | 2.1.336 | takes the newest – installed or updated from the app | src/claudecode.js |
| [Debian (Linux shell)](https://hub.docker.com/_/debian) | the Linux the shell runs | trixie-slim (newest image) | Debian 13.8 (trixie) | takes the newest – the shell downloads the newest image | src/shell.js |
| [Node.js](https://nodejs.org/en/about/previous-releases) | runs Claude Code in the Linux shell | 26.x (newest) | v26.14.0 (newest LTS v26.14.0) | takes the newest | src/claudecode.js |

## Models (Hugging Face)

| What | Used for | Pinned | Newest | Status | Pinned in |
|---|---|---|---|---|---|
| [LiquidAI/LFM3-1.7B-GGUF](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF) | LFM3 1.7B | bad5729 | cd0c74c (2026-11-03) | new files – new: LFM3-1.7B-NVFP4.gguf | src/ondevice.js |
| [onnx-community/embeddinggemma-300m-ONNX](https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX) | semantic search embeddings | not pinned | 5090578 (2025-09-04) | takes the newest – downloaded on first use | src/embed.worker.js |
| [bartowski/Qwen_Qwen3-8B-GGUF](https://huggingface.co/bartowski/Qwen_Qwen3-8B-GGUF) | FLUX.2 Klein 9B | 0b69f75 | 0b69f75 (2025-04-28) | up to date | src/ondevice.js |
| [bartowski/Qwen_Qwen3-VL-4B-Instruct-GGUF](https://huggingface.co/bartowski/Qwen_Qwen3-VL-4B-Instruct-GGUF) | FLUX.3 Image Klein, Krea 2 Turbo | 30cab06 | 30cab06 (2025-10-30) | up to date | src/ondevice.js |
| [bartowski/Qwen_Qwen3-VL-8B-Instruct-GGUF](https://huggingface.co/bartowski/Qwen_Qwen3-VL-8B-Instruct-GGUF) | Qwen Image 2.1, Qwen Image 2.1 Turbo | 6398fcc | 6398fcc (2025-10-30) | up to date | src/ondevice.js |
| [black-forest-labs/FLUX.2-klein-4b-fp8](https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8) | FLUX.2 Klein 4B | 5b4408e | 5b4408e (2026-02-24) | up to date | src/ondevice.js |
| [Comfy-Org/Qwen-Image-2.1](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) | Qwen Image 2.1, Qwen Image 2.1 Turbo | aacf31a | aacf31a (2026-10-29) | up to date | src/ondevice.js |
| [gguf-org/krea-2-gguf](https://huggingface.co/gguf-org/krea-2-gguf) | Krea 2 Turbo | 7813603 | 7813603 (2026-07-06) | up to date | src/ondevice.js |
| [IFM/K2-Horizon-3.7B-GGUF](https://huggingface.co/IFM/K2-Horizon-3.7B-GGUF) | K2 Horizon 3.7B | 839b82c | 839b82c (2026-11-22) | up to date | src/ondevice.js |
| [Kijai/Z-Image_comfy_fp8_scaled](https://huggingface.co/Kijai/Z-Image_comfy_fp8_scaled) | Z-Image Turbo | 952c727 | 952c727 (2025-11-29) | up to date | src/ondevice.js |
| [leejet/FLUX.2-klein-9B-GGUF](https://huggingface.co/leejet/FLUX.2-klein-9B-GGUF) | FLUX.2 Klein 9B | cc58849 | cc58849 (2026-01-17) | up to date | src/ondevice.js |
| [litert-community/gemma-4-12B-it-litert-lm](https://huggingface.co/litert-community/gemma-4-12B-it-litert-lm) | Gemma 4 12B | 689ac18 | 689ac18 (2026-11-11) | up to date | src/ondevice.js |
| [litert-community/gemma-4-E2B-it-litert-lm](https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm) | Gemma 4 E2B | 2e12bfd | 2e12bfd (2026-11-20) | up to date | src/ondevice.js |
| [litert-community/gemma-4-E4B-it-litert-lm](https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm) | Gemma 4 E4B | f254b5b | f254b5b (2026-11-11) | up to date | src/ondevice.js |
| [litert-community/Qwen3-1.7B](https://huggingface.co/litert-community/Qwen3-1.7B) | Qwen 3 1.7B | c421cc3 | c421cc3 (2026-11-10) | up to date | src/ondevice.js |
| [litert-community/Qwen3.5-0.8B](https://huggingface.co/litert-community/Qwen3.5-0.8B) | Qwen 3.5 0.8B | 7c656dc | 7c656dc (2026-11-20) | up to date | src/ondevice.js |
| [litert-community/Qwen3.5-4B](https://huggingface.co/litert-community/Qwen3.5-4B) | Qwen 3.5 4B | fbb2224 | fbb2224 (2026-11-28) | up to date | src/ondevice.js |
| [Osrivers/wan_2.1_vae.safetensors](https://huggingface.co/Osrivers/wan_2.1_vae.safetensors) | Krea 2 Turbo | 71a9712 | 71a9712 (2025-09-19) | up to date | src/ondevice.js |
| [Qwen/Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B) | FLUX.2 Klein 4B | 1cfa9a7 | 1cfa9a7 (2025-07-26) | up to date | src/ondevice.js |
| [Qwen/Qwen3-8B](https://huggingface.co/Qwen/Qwen3-8B) | FLUX.2 Klein 9B | b968826 | b968826 (2025-07-26) | up to date | src/ondevice.js |
| [Qwen/Qwen3-VL-4B-Instruct](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct) | FLUX.3 Image Klein, Krea 2 Turbo | ebb281e | ebb281e (2025-10-15) | up to date | src/ondevice.js |
| [Qwen/Qwen3-VL-8B-Instruct](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct) | Qwen Image 2.1, Qwen Image 2.1 Turbo | 0c351dd | 0c351dd (2025-10-15) | up to date | src/ondevice.js |
| [sebekblessing/anima-qnn-8elite](https://huggingface.co/sebekblessing/anima-qnn-8elite) | Anima Turbo v1.1, Anima Turbo v1.1 · Low memory | 7a0dba3 | 7a0dba3 (2026-11-29) | up to date | src/ondevice.js |
| [Tongyi-MAI/Z-Image-Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo) | Z-Image Turbo | f332072 | f332072 (2026-01-30) | up to date | src/ondevice.js |
| [unsloth/flux-3-image-klein](https://huggingface.co/unsloth/flux-3-image-klein) | FLUX.3 Image Klein | 6766261 | 6766261 (2026-10-16) | up to date | src/ondevice.js |
| [unsloth/Qwen-Image-2.1-FP8](https://huggingface.co/unsloth/Qwen-Image-2.1-FP8) | Qwen Image 2.1 | bb21a8b | bb21a8b (2026-10-05) | up to date | src/ondevice.js |
| [unsloth/Qwen-Image-2.1-Turbo-FP8](https://huggingface.co/unsloth/Qwen-Image-2.1-Turbo-FP8) | Qwen Image 2.1 Turbo | 3162aea | 3162aea (2026-10-16) | up to date | src/ondevice.js |
| [unsloth/Qwen3.5-2B-MTP-GGUF](https://huggingface.co/unsloth/Qwen3.5-2B-MTP-GGUF) | Qwen 3.5 2B (MTP) | e05864f | e05864f (2026-05-16) | up to date | src/ondevice.js |
| [unsloth/Qwen3.5-9B-MTP-GGUF](https://huggingface.co/unsloth/Qwen3.5-9B-MTP-GGUF) | Qwen 3.5 9B (MTP) | 9716a63 | 9716a63 (2026-05-16) | up to date | src/ondevice.js |
| [XHToken/Spark-X2.6-4B-GGUF](https://huggingface.co/XHToken/Spark-X2.6-4B-GGUF) | Spark X2.6 4B | fe31f8d | 8e2c9cd (2026-12-03) | up to date – only other files changed | src/ondevice.js |
| [xororz/anima-qnn](https://huggingface.co/xororz/anima-qnn) | Anima · Turbo, WAI Anima v1 · Turbo, NovaAnime v3 · Turbo, NovaAnime v2.5 · Turbo +5 | 69016e9 | 69016e9 (2026-07-11) | up to date | src/ondevice.js |
| [xororz/sd-mnn](https://huggingface.co/xororz/sd-mnn) | Absolute Reality, Anything V5, QteaMix, ChilloutMix +1 | 332f02a | 332f02a (2025-11-29) | up to date | src/ondevice.js |
| [xororz/sd-qnn](https://huggingface.co/xororz/sd-qnn) | Absolute Reality, Anything V5, QteaMix, ChilloutMix +1 | 64d1603 | 64d1603 (2025-12-24) | up to date | src/ondevice.js |
| [xororz/sdxl-qnn](https://huggingface.co/xororz/sdxl-qnn) | Illustrious XL v16, Illustrious XL v16 · fast, CyberRealistic XL v10, CyberRealistic XL v10 · fast | ead90f4 | ead90f4 (2026-06-10) | up to date | src/ondevice.js |
| [xororz/upscaler](https://huggingface.co/xororz/upscaler) | 4× sharper · drawings, 4× sharper · photos | 8cad540 | 8cad540 (2025-10-12) | up to date | src/ondevice.js |
| [zhiyuanasad/flux2_klein_adreno](https://huggingface.co/zhiyuanasad/flux2_klein_adreno) | FLUX.2 Klein 4B, FLUX.2 Klein 9B, FLUX.3 Image Klein | 233d195 | 233d195 (2026-02-20) | up to date | src/ondevice.js |
| [zhiyuanasad/z_image_turbo_adreno](https://huggingface.co/zhiyuanasad/z_image_turbo_adreno) | Z-Image Turbo | 63709f2 | 63709f2 (2026-02-20) | up to date | src/ondevice.js |
