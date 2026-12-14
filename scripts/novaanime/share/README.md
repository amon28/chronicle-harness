---
license: other
license_name: circlestone-labs-non-commercial-license
license_link: LICENSE.md
base_model: circlestone-labs/Anima
tags:
  - text-to-image
  - anime
  - qualcomm
  - qnn
  - snapdragon
  - android
---

# NovaAnime v3 Turbo for the Snapdragon 8 Elite NPU, with LoRA slots

### LoRAs from Civitai, on the phone's NPU, no PC needed

Download an Anima LoRA (kohya or diffusion-pipe format), pick it in Chronicle and draw: up to four at once, each at the
strength you choose. No conversion and no new build.

<table>
  <tr>
    <td><img src="sample-768-yukata.png" width="256" alt="A girl in a white yukata with red flowers"></td>
    <td><img src="sample-768-rooftop.png" width="256" alt="A girl on a rooftop at dusk"></td>
    <td><img src="sample-768-mountains.png" width="256" alt="Mountains above a green valley"></td>
  </tr>
  <tr>
    <td>768 × 768, CFG 1.5 on the first 6 steps, 29 s</td>
    <td>768 × 768, CFG 3 on the first 6 steps, 30 s</td>
    <td>768 × 768, CFG 3 on the first 6 steps, 30 s</td>
  </tr>
  <tr>
    <td><img src="sample-768-lora-fiaruud.png" width="256" alt="A red-haired girl in a blue uniform"></td>
    <td><img src="sample-768-lora-remielle.png" width="256" alt="A pink-haired girl with white wings"></td>
    <td><img src="sample-1024-lora-remielle.png" width="256" alt="A pink-haired girl with dark wings, reaching out"></td>
  </tr>
  <tr>
    <td>768 × 768, one LoRA (FiaRuud), CFG 1, 25 s</td>
    <td>768 × 768, two LoRAs (Remielle and ANIFR), CFG 1, 25 s</td>
    <td>1024 × 1024, one LoRA (Remielle), CFG 3, 108 s</td>
  </tr>
</table>

Made on a 12 GB Snapdragon 8 Elite phone in Chronicle: 8 steps, ER-SDE. The top row has no LoRA; the bottom row uses
LoRAs at strength 1, loaded by the app with no new build. The times are for the whole picture.

An **unofficial** phone build of [Nova Anime AM](https://civitai.com/models/2604424) v3.0 A by Crody. That is a
fine-tune of CircleStone Labs' [Anima](https://huggingface.co/circlestone-labs/Anima), merged here with Anima Turbo
v1.1. It is compiled for the **Snapdragon 8 Elite's NPU** (Hexagon v79) with Qualcomm's QAIRT 2.50.40. It makes a
picture in about 8 steps with CFG 1.

> **For now it works only in the [Chronicle](https://github.com/amon28/chronicle-harness) app** (Android). The zip is
> in Chronicle's own format: the drawing model is split into four pieces, and the LoRA slots follow Chronicle's own
> layout (`lora_slots.json`). Other apps cannot load it, and it does not run on a PC.

**LoRAs:** every picture size is in two versions: the plain one, and one with LoRA "slots". Chronicle fills the slots from
a LoRA file (kohya or diffusion-pipe, made for Anima), at the strength you choose, with no new build. Pictures with no
LoRA use the plain version. Drawing with LoRAs takes about 18 % longer.

**Not official:** this is not a product of CircleStone Labs or of Nova Anime's author, and neither endorses it.

## What it runs on

- **Phones: a Snapdragon 8 Elite (SM8750) only.** That includes the Galaxy S25's "8 Elite for Galaxy". The files are
  compiled for that NPU and will not load on any other chip: not the older 8 Gen 3, and not the newer 8 Elite Gen 5.
  Check your phone's chip before downloading about 5 GB.
- **The app: [Chronicle](https://github.com/amon28/chronicle-harness) only.** In Chronicle: Image Studio › Models ›
  Image › **＋ Add a converted model (.zip)**, then pick the zip. Its own engine runs the files. Its NPU runtime must be
  2.51 or newer.
- **Sizes:** 512 × 512, 768 × 768 and 1024 × 1024; 384 × 672 and 672 × 384; 576 × 1024 and 1024 × 576. LoRAs work at
  all of them.
- **Settings:** about 8 steps, CFG 1 (up to 3 with what to leave out), Euler or ER-SDE.
- **Memory: on a 12 GB phone, use 768 × 768 and smaller.** They run smoothly. 1024 × 1024 works, but the phone lags
  while it draws: the model at that size nearly fills a 12 GB phone's memory. A phone with 16 GB or more should
  handle 1024 better (not tested).

### Speed

On a 12 GB Snapdragon 8 Elite phone, in Chronicle, 8 steps, CFG 1, ER-SDE, with two LoRAs:

| size | in all | drawing |
| --- | --- | --- |
| 768 × 768 | 25 s | 17 s |
| 1024 × 1024 | 124 s | 68 s (plus 41 s loading the model at that size) |

The first picture after starting or changing size also loads the model; the next ones at the same size are faster.

## Files

- **`novaanime-v3-turbo-8elite-lora.zip`**, which unpacks to:
  - `part0–3.bin`: the drawing model;
  - `lora_slots.json`: the slots' layout;
  - `text.bin` and the word tables: the prompt reader;
  - `dec.bin`: the decoder;
  - the tokenizers.
- **`LICENSE.md`:** the CircleStone Labs Non-Commercial License.
- **`NOTICE`:** the attribution notice and what was changed.
- **`LICENSE-Apache-2.0.txt`:** the licence of the parts that come from Qwen and T5.

## Build it yourself

For another chip, another Anima fine-tune, or to check how this one was made. The scripts are in Chronicle's
repository, under `scripts/novaanime/`. They build on sebekblessing's 8 Elite build
([`sebekblessing/anima-qnn-8elite`](https://huggingface.co/sebekblessing/anima-qnn-8elite)) and its scripts.

- **The guides:** `docs/novaanime-npu-handoff.md` (the model at every size), then
  `docs/novaanime-share-handoff.md` (the LoRA slots at every size, `build_lora_sizes.sh`).
- **What it takes:** a PC with Linux or WSL2, Qualcomm's QAIRT SDK (free, with a Qualcomm account), about 80 GB of
  disk and about 48 GB of memory and swap. This build took about **7 hours**, mostly unattended.
- **Another chip:** the packing step names the chip (`SOC` and `ARCH` in `build_lora_sizes.sh`; the 8 Elite is
  `SOC=69 ARCH=v79`). The prompt reader and the decoder must be compiled for that chip too, with sebekblessing's
  scripts. The app must also carry Qualcomm's NPU runtime for that chip; Chronicle carries only the 8 Elite's today.
  Builds for other chips are untested.

### Starting from a picture, and painting a part

Out of the box, a picture only guides the layout and pose. To start from a picture (img2img) or redraw only a painted
part (inpaint), tap "⬇ Picture encoder · 13 MB" on the model's card in Chronicle: an optional download (the tiny Wan
2.1 encoder, MIT, built for the 8 Elite), one for all Anima Turbo models. To build your own, see
`docs/anima-start-picture.md` in Chronicle's repository.

## Licence

- **Non-commercial use only,** under the [CircleStone Labs Non-Commercial License](LICENSE.md). The rights come
  directly from CircleStone Labs; read `NOTICE`. It is shared free of charge. Under that licence, the pictures you
  make may be used for any purpose.
- **Nova Anime's author asks** that its pictures not be used commercially unless they are edited (turning them black
  and white does not count). Sharing them without making money is fine.
- **Do not use it** to make unlawful content, or intimate images of real people without their consent.

## Credits

- CircleStone Labs: Anima and Anima Turbo.
- Crody: Nova Anime.
- sebekblessing: the 8 Elite build and its scripts (`sebekblessing/anima-qnn-8elite`), and the prompt reader files.
- kohya-ss: Anima-LLLite, the guide adapter.
- Ollin Boer Bohan: taew2_1, the decoder (and the picture encoder, when you add one).
- Alibaba Cloud: Qwen3-0.6B; Google: T5.
