# Third-party code and models

Chronicle's own code is under the Apache License 2.0 with the Commons Clause (`LICENSE`). What is listed here was made by others and keeps its own licence.

## On-device models (decision 292)

### local-dream – the on-device image engine
- What: `libstable_diffusion_core.so`, the image server (Stable Diffusion 1.5 on the CPU/GPU with MNN and on the NPU
  with QNN, SDXL on the NPU, the 4× upscalers), and `libdit_engine.so`, its DiT engine for Z-Image Turbo, FLUX Klein, Qwen Image 2.1 and Krea 2 Turbo
  (decision 312).
- Author: xororz – https://github.com/xororz/local-dream
- Licence: **Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)** – https://creativecommons.org/licenses/by-nc/4.0/ – full text: https://github.com/xororz/local-dream/blob/master/LICENSE
- Used non-commercially, with credit (Chronicle is not sold or monetised). It is credited in the app (📴 On-device models › Credits and licences). The binary is not changed.
- Where the binaries come from (decision 312): local-dream's own signed release APK, tag `v3.0.0-alpha.8`
  (`LocalDream_armv8a_3.0.0-alpha.8.apk`, SHA-256 `3fc1a1de5a69f525a69a6ff8d64e507b31386080fdeb15115eb3fdded1824f7b`);
  each file taken from it is checked against its own SHA-256 (`scripts/fetch-sd.sh`). Before decision 312 the engine was
  the build Off Grid AI ships (below).
- The DiT engine is built on **stable-diffusion.cpp** (leejet, MIT – https://github.com/leejet/stable-diffusion.cpp; local-dream
  uses happyyzy's fork with phone optimisations, https://github.com/happyyzy/stable-diffusion.cpp) and
  **ggml** (the ggml authors, MIT – https://github.com/ggml-org/ggml), with ggml's Hexagon NPU part
  (`libggml-htp-v79.so`).
- Converting your own SD 1.5 model (decision 318) uses local-dream's base files, shipped as they are in
  `android/app/src/main/assets/cvtbase/` (from local-dream's source, commit `acc081e3b1689018fea8c7b1921bdd77681e2b17`,
  `app/src/main/assets/cvtbase/`): the MNN graphs `unet.mnn`, `vae_decoder.mnn`, `vae_encoder.mnn`, `clip_skip_1.mnn`,
  `clip_skip_2.mnn` (the structure the converter fills with your model's weights) and `tokenizer.json` (the Stable
  Diffusion 1.5 / CLIP tokenizer, CreativeML OpenRAIL-M). SHA-256: unet.mnn `6d45620816d5…`, vae_decoder.mnn
  `e13f3368faca…`, vae_encoder.mnn `22d581c61a6d…`, clip_skip_1.mnn `32c4f7a0c76c…`, clip_skip_2.mnn `0383c3a1b1d3…`,
  tokenizer.json `5f120510b5c0…`. The conversion itself is the engine's own (`--convert`).

### Anima models in the list (decision 319)
Downloaded by you from Hugging Face (`xororz/anima-qnn`, commit `69016e97f681a6de9aa34e55222c2ba697b7ec8e`), each zip
checked by SHA-256; none is shipped in the app.
- Anima – CircleStone Labs with Comfy Org (https://huggingface.co/circlestone-labs/Anima), on NVIDIA
  Cosmos-Predict2-2B. Licence: **CircleStone Labs Non-Commercial License v1.2**. "The CircleStone Model is licensed by
  CircleStone Labs LLC under the CircleStone Non-Commercial License. Copyright CircleStone Labs LLC."
- Fine-tunes of it, by their own authors and under the same licence: WAI Anima, NovaAnime v2.5 and v3, AnimaYume,
  Miaomiao, Rin Flanime, Sam Anima Realistic, CyberRealistic (Anima).
- Turbo builds for the Snapdragon NPU (QNN 2.28, 8 Gen 3 and newer) by xororz, local-dream's author.

### Anima Turbo v1.1 (decision 324)
Downloaded by you from Hugging Face (`sebekblessing/anima-qnn-8elite`, commit
`7a0dba3033da916480ffc0d7865c4302630a59e3`), every file checked by SHA-256; none is shipped in the app.
- The model: CircleStone Labs' Anima (see above), Turbo v1.1. Licence: **CircleStone Labs Non-Commercial License**.
- The NPU build (QAIRT 2.50.40, Hexagon V79, a standard and a low-memory set) by sebekblessing.
- The engine that runs it (`android/app/src/main/cpp/anima/`, `libanima_engine.so`) is the app's own, written from
  the model card. It reads the two tokenizer files with code of its own, and uses llama.cpp's Unicode tables
  (MIT, above) for the Qwen tokenizer's text splitting.
- It is built against Qualcomm's QNN headers from the Qualcomm AI Runtime SDK 2.51 (Qualcomm's own terms). They are
  fetched at build time by `scripts/fetch-qnn.sh` and are not in this repository.

### The Anima Turbo picture encoder (decisions 493–496)
An optional download (`anima-turbo-picture-encoder-8elite.bin`, from the `anima-encoder-v1` release of
github.com/amon28/chronicle-harness, checked by SHA-256); not shipped in the app.
- What: the encoder half of the tiny Wan 2.1 autoencoder, taew2_1, by Ollin Boer Bohan
  (https://github.com/madebyollin/taehv). Licence: **MIT**, Copyright (c) 2025 Ollin Boer Bohan; the licence text is
  published beside the file.
- Compiled for the Snapdragon 8 Elite's NPU with Qualcomm QAIRT 2.50.40, using the export script of our own
  (`scripts/novaanime/export_enc.py`) and sebekblessing's `build_small_ms.sh`.

### llama.cpp – the GGUF text engine (decision 296)
- What: llama.cpp and ggml, built from source into the app (`libllama.so`, `libggml*.so`, `libllama-common.so`), with a small engine of our own around it (`android/app/src/main/cpp/llama_engine.cpp`).
- Authors: Georgi Gerganov and the ggml authors – https://github.com/ggml-org/llama.cpp
- Licence: MIT – https://github.com/ggml-org/llama.cpp/blob/master/LICENSE
- Version: release `b12973`, commit `59b716523f1ba73be12a9f0f51eb4c072b7fa523` (`scripts/fetch-llama.sh` checks it). Not changed.
- It brings Arm's KleidiAI kernels (Apache 2.0, https://gitlab.arm.com/kleidi/kleidiai) and LLVM's OpenMP runtime (`libomp.so`, Apache 2.0 with LLVM exceptions) from the NDK.

### NeuTTS Mini 1 – the on-device voice (decision 655)
- What: Neuphonic's NeuTTS runtime 2.0.1 (`libneutts.so`), its word lists and 22 stock voices, shipped in the app; our bridge is `android/app/src/main/cpp/neutts/neutts_jni.cpp`.
- Author: Neuphonic Limited – https://github.com/neuphonic/neutts, commit `508ae30ef672c0c523365d1671fbbd29851ada4d` (`scripts/fetch-neutts.sh` checks it). Changed in one thing: `scripts/neutts-tune.patch` lets the app set how it speaks – liveliness, rhythm, likeness, pace, pauses and detail – and hear the recording a voice was made from (each changed file says so). Built with its usage reports compiled out (its own build option) and without its Android layer.
- Licence: NeuTTS Open License 1.1 – free, commercial use only for those below US$1 million of revenue a year; whoever gets the app gets the licence. It, the notices and the licences of what it contains (ggml, ICU, jieba, pypinyin, Open JTalk, MeCab, SentencePiece, Arm Optimized Routines, llama.cpp's tokenizer) are in the APK under `assets/neutts/licenses`.
- Voices: made by Neuphonic from recordings of Google's FLEURS (CC BY 4.0) and Mozilla Common Voice (CC0 1.0); which is which is in `assets/neutts/voices/VOICES.md`.
- The model files (`neutts-backbone-q8_0.gguf`, `neutts-decoder-q8_0.gguf`, and `neutts-voice-encoder-q8_0.gguf` for cloning) are not shipped: each user accepts Neuphonic's terms at https://huggingface.co/neuphonic/neutts-mini-1 and downloads them.

### GGUF models in the list (decision 296)
Downloaded by you from Hugging Face, pinned to a commit and checked by SHA-256; none is shipped in the app.
- LFM3 1.7B – Liquid AI, LFM Open License v1.0 – https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF
- Qwen 3.5 2B and 9B with MTP – Alibaba (Qwen), Apache 2.0; GGUF builds by unsloth – https://huggingface.co/unsloth/Qwen3.5-2B-MTP-GGUF
- K2 Horizon 3.7B – IFM, Apache 2.0 – https://huggingface.co/IFM/K2-Horizon-3.7B-GGUF
- Spark X2.6 4B – XHToken, Apache 2.0 – https://huggingface.co/XHToken/Spark-X2.6-4B-GGUF
- Qwen3-ASR 0.6B and 1.7B (speech to text, decision 421) – Alibaba (Qwen), Apache 2.0; GGUF builds by ggml-org – https://huggingface.co/ggml-org/Qwen3-ASR-0.6B-GGUF, https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF. Run by llama.cpp's mtmd library (MIT), linked with the engine.
- Qwen3-ASR 1.7B in LiteRT-LM's format (decision 424) – Alibaba (Qwen), Apache 2.0; converted by litert-community – https://huggingface.co/litert-community/Qwen3-ASR-1.7B (`Qwen3-ASR-1.7B.litertlm`, commit `cb8ee0db6220e082b71cd685172de0b1a1e9ba1c`, SHA-256 `a10efff25e2c…`). Run by LiteRT-LM (below). How a piece is handed to it (a 16-bit wav per message, greedy sampling, the language started for it) follows its model card and its Android sample (Daisuke Majima, MIT): ideas only, no code taken.
- Qwen3-ASR 0.6B as LiteRT graphs built for the Snapdragon 8 Elite's NPU (decision 426) – Alibaba (Qwen), Apache 2.0; converted and compiled by litert-community – https://huggingface.co/litert-community/Qwen3-ASR-0.6B (`qwen3_asr_0.6b_5s_f32_Qualcomm_SM8750.tflite`, commit `5028edc410addd0f9cf0b35a58a38aeb8bea4604`, SHA-256 `dd2f2d2debc6…`), with Qwen's `vocab.json` from https://huggingface.co/Qwen/Qwen3-ASR-0.6B (commit `5eb144179a02acc5e5ba31e748d22b0cf3e303b0`) to turn its tokens back into text. The log-mel (Whisper's), the prompt and the mask the graph takes were worked out from its model card and checked against its CPU graph.
- Speech models tuned for one language from Qwen3-ASR (decision 423), each by its maker, under its own licence; GGUF builds by mradermacher unless named:
  - Japanese – neosophie/Qwen3-ASR-1.7B-JA, Apache 2.0 (GGUF by minimalcorp)
  - Japanese anime and game voices – jaykwok/Qwen3-ASR-0.6B-JA-Anime-Galgame, licence "other": its card asks users to follow the training data's terms (litagin/Galgame_Speech_ASR_16kHz)
  - Korean – TeamUNIVA/qwen3_asr_1.7b_ko, Apache 2.0 (GGUF by Hamster)
  - Cantonese (Hong Kong) – koelony/Qwen3-ASR-0.6B-Cantonese-HK, Apache 2.0
  - Arabic dialects – lemuralabs/lemura-arabic-asr-qwen3, Apache 2.0
  - Vietnamese songs – sunbv56/Qwen3-ASR-0.6B-Lyrics-Viet-v3, Apache 2.0
  - Urdu – zaltahir/qwen3-asr-0.6b-urdu, Apache 2.0
  - Khmer – seanghay/Qwen3-ASR-0.6B-Khmer, Apache 2.0
  - Tamil – lemuralabs/tamil-asr-qwen3, Apache 2.0
  - Uzbek – azni-uz/qwen3-asr-uzbek, Apache 2.0
  - Somali – chrullis/Qwen3-ASR-1.7B-Somali, Apache 2.0
  - Kazakh – ai4kazakh/qwen3-asr-0.6b-kazakh, CC BY-NC 4.0 (non-commercial use only)
- The list follows Off Grid AI's catalogue (`catalog/models.json`, below). A model you add from a Hugging Face search keeps its own licence, which the app shows before the download.

### Off Grid AI – the model screen this one follows, and the build of local-dream used before decision 312
- https://github.com/off-grid-ai/OGAM (also alichherawalla/off-grid-mobile)
- Licence: MIT

```
MIT License

Copyright (c) 2026 Mohammed Ali Chherawalla

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### llama.cpp's Snapdragon NPU backend (ggml-hexagon) – decision 425
- Part of llama.cpp (MIT, the ggml authors; the backend written by Qualcomm), in the vendored source
  `android/app/src/main/cpp/llama.cpp/ggml/src/ggml-hexagon/`, built as `libchronicle_npu_hexagon.so` (the ARM side) and
  `libggml-htp-v73/v75/v79/v81/v85.so` (the NPU side, one per Hexagon version).
- Built with Qualcomm's **Hexagon SDK 6.7** (Qualcomm's licence), copied out of Qualcomm's public build image
  `ghcr.io/snapdragon-toolchain/arm64-android` (pinned by digest) by `scripts/fetch-hexagon.sh`. The SDK is not committed
  and not shipped; only the libraries built with it are.

### Google LiteRT-LM – the on-device text engine
- `com.google.ai.edge.litertlm:litertlm-android` 0.20.1 (Google Maven) – https://github.com/google-ai-edge/LiteRT-LM
- Licence: Apache License 2.0

### Google LiteRT and its Qualcomm NPU dispatch – decision 426
- `libLiteRt.so` comes with LiteRT-LM (`com.google.ai.edge.litert:litert` 2.4.1, which it depends on);
  `com.google.ai.edge.litert:litert-npu-runtime-qualcomm` 2.4.1 (Google Maven) adds `libLiteRtDispatch_Qualcomm.so` and
  `libLiteRtCompilerPlugin_Qualcomm.so` – https://github.com/google-ai-edge/LiteRT – Apache License 2.0.
- `android/app/src/main/cpp/asr_npu/engine_main.cpp` declares the few LiteRT C functions and types it calls as LiteRT
  2.4.1's `litert/c` headers declare them (Apache 2.0), and opens the library at run time. They run with Qualcomm's QNN
  runtime 2.52 in `assets/qnn252` (see the Qualcomm QNN runtime below; decision 456).

### Models (downloaded on demand, not shipped in the app)
- Text: Qwen 3 / Qwen 3.5 (Alibaba) and Gemma 4 (Google), `.litertlm` builds from https://huggingface.co/litert-community – Apache 2.0.
- Images: Stable Diffusion 1.5 models (Absolute Reality, Anything V5, QteaMix, ChilloutMix, CuteYukiMix) converted for MNN by xororz – https://huggingface.co/xororz/sd-mnn – CreativeML OpenRAIL-M (its use restrictions apply to what you make).
- SDXL for the NPU, converted by xororz (https://huggingface.co/xororz/sdxl-qnn, decision 312):
  - Illustrious XL v16 (OnomaAI) – Illustrious XL licence (based on the SDXL CreativeML OpenRAIL++-M; the v16 terms are
    as OnomaAI publishes them, not checked here);
  - CyberRealistic XL v10 (Cyberdelia) – CreativeML OpenRAIL++-M (the SDXL licence);
  - the "fast" builds add DMD2 (Tianwei Yin et al., https://github.com/tianweiy/DMD2) – CC BY-NC 4.0, non-commercial.
- DiT models (decision 312), the files local-dream v3 uses:
  - Z-Image Turbo (Tongyi-MAI, Alibaba) – Apache 2.0 – the model as fp8 by Kijai (https://huggingface.co/Kijai/Z-Image_comfy_fp8_scaled),
    the text encoder and VAE for Adreno/Hexagon by zhiyuanasad (https://huggingface.co/zhiyuanasad/z_image_turbo_adreno),
    the tokenizer from https://huggingface.co/Tongyi-MAI/Z-Image-Turbo;
  - FLUX.2 Klein 4B (Black Forest Labs) – Apache 2.0 – https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8,
    its text encoder (Qwen3 4B, Apache 2.0) and VAE by zhiyuanasad (https://huggingface.co/zhiyuanasad/flux2_klein_adreno),
    the tokenizer from https://huggingface.co/Qwen/Qwen3-4B.
  - decision 316, the rest of local-dream v3's DiT list (the same files its app takes, pinned by commit and SHA-256).
    These licences are not open-source ones: what you make with them is for your own, non-commercial use unless the
    licence you accept from the maker says otherwise. Each is shown on the model's row before it downloads:
    - FLUX.2 Klein 9B (Black Forest Labs) – FLUX Non-Commercial License – as GGUF Q4_0 by leejet
      (https://huggingface.co/leejet/FLUX.2-klein-9B-GGUF), with Qwen3 8B (Alibaba, Apache 2.0) as GGUF by bartowski
      (https://huggingface.co/bartowski/Qwen_Qwen3-8B-GGUF), the Klein VAE above and the tokenizer from
      https://huggingface.co/Qwen/Qwen3-8B;
    - FLUX.3 Image Klein (Black Forest Labs) – FLUX Kommunity License – fp8 by unsloth
      (https://huggingface.co/unsloth/flux-3-image-klein), with Qwen3-VL 4B Instruct (Alibaba, Apache 2.0) as GGUF by
      bartowski (https://huggingface.co/bartowski/Qwen_Qwen3-VL-4B-Instruct-GGUF), the Klein VAE above and the tokenizer
      from https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct;
    - Qwen Image 2.1 and Qwen Image 2.1 Turbo (Qwen, Alibaba) – Qwen Research License – fp8 by unsloth
      (https://huggingface.co/unsloth/Qwen-Image-2.1-FP8, https://huggingface.co/unsloth/Qwen-Image-2.1-Turbo-FP8), the VAE
      from https://huggingface.co/Comfy-Org/Qwen-Image-2.1, with Qwen3-VL 8B Instruct (Apache 2.0) and its vision part as
      GGUF by bartowski (https://huggingface.co/bartowski/Qwen_Qwen3-VL-8B-Instruct-GGUF) and the tokenizer from
      https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct;
    - Krea 2 Turbo (Krea) – Krea 2 Community License – as GGUF by gguf-org (https://huggingface.co/gguf-org/krea-2-gguf),
      with Qwen3-VL 4B Instruct and its vision part (above) and the Wan 2.1 VAE (Wan-AI, Alibaba, Apache 2.0) from the
      copy local-dream uses, https://huggingface.co/Osrivers/wan_2.1_vae.safetensors.
  - zhiyuanasad's two repositories are marked licence "other" on Hugging Face and carry no licence text; the files are
    conversions of the Apache 2.0 models above. They are downloaded by the user, not shipped in the app.

### Qualcomm QNN runtime (the image engine's NPU path, decisions 293, 312)
- What: Qualcomm AI Engine Direct (QNN) runtime 2.51.0.260929 – `libQnnHtp.so`, `libQnnSystem.so` and the Hexagon V79
  libraries (`libQnnHtpV79.so`, `libQnnHtpV79Skel.so`, `libQnnHtpV79Stub.so`) – for the Snapdragon 8 Elite only.
- Shipped in the app (decision 312), as local-dream v3 ships them: taken from local-dream's release APK above, unchanged,
  with Qualcomm's licence and notices next to them (`assets/ldrt/licenses/QNN_LICENSE.pdf`, `QNN_NOTICE.txt`). They are
  Qualcomm's, under Qualcomm's terms for the QNN SDK runtime; they are copied to the app's private storage and used only
  by the image engine. (Before decision 312 an older runtime was downloaded on demand from Off Grid AI's repository.)
- For the speech engine on the NPU (decision 456): QNN runtime 2.52.0.261104 – `libQnnHtp.so`, `libQnnSystem.so`,
  `libQnnHtpV79Skel.so`, `libQnnHtpV79Stub.so` – read out of Qualcomm's public Qualcomm AI Runtime SDK download by
  `scripts/fetch-qnn-speech.sh` (pinned by SHA-256, not in git), unchanged, with the same licence and notices
  (`assets/qnn252/licenses/`). LiteRT 2.4.1's Qualcomm dispatch is built against 2.52 and refuses 2.51's System
  library; they are copied to the app's private storage and used only by the speech engine on the NPU.
- NPU model builds: https://huggingface.co/xororz/sd-qnn (SD 1.5, local-dream's, the `8gen2` builds) and
  https://huggingface.co/xororz/sdxl-qnn (SDXL).
- 4× upscalers: https://huggingface.co/xororz/upscaler (local-dream's NPU builds) – Real-ESRGAN x4plus anime 6B (Xintao Wang et al., BSD-3-Clause, https://github.com/xinntao/Real-ESRGAN) and 4x-UltraSharp V2 Lite (Kim2091, CC BY-NC-SA 4.0).
