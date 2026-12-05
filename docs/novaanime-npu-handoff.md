# NovaAnime on the 8 Elite's NPU – building it on your PC

**Goal:** NovaAnime v3 running in Chronicle on the same fast engine as Anima Turbo v1.1, in about the same time per
picture. Today NovaAnime takes minutes per picture. Anima Turbo's maker measured about 6–7 s for a 512 picture at
8 steps on an iQOO 13, which is also an 8 Elite.

**Is it possible?** Yes, on a Linux PC.
- **Same model underneath:** NovaAnime is a fine-tune of CircleStone's Anima, the same model Anima Turbo v1.1 is built
  from.
- **The build is public:** the 8 Elite build of Anima Turbo (`sebekblessing/anima-qnn-8elite`) publishes the scripts
  that made it.
- **What changes:** you build the drawing model (`part0.bin` … `part3.bin`) from NovaAnime's weights instead of
  Anima Turbo's. You reuse the rest.
- **What the app needs:** a version that imports such a build (decision 352). It is in the APK sent with this file.

**What is not known yet:**
- whether NovaAnime still looks like NovaAnime after the Turbo step (step 2);
- whether the result runs as fast on your phone.

I could not run any of it here. I checked the two small scripts
below on test files, and the app's import of such a zip with unit tests.

---

## 0. Licences – read first

- **Anima and every fine-tune of it** (NovaAnime included) are under the *CircleStone Labs Non-Commercial License*.
  Personal, non-commercial use is fine. Anima's licence lets you use pictures you make commercially.
  - Sharing what you build requires following the licence's distribution terms and its notice.
- **NovaAnime's author** (Crody) adds terms of their own, stricter than Anima's: its pictures may not be used
  commercially unless edited (turning them black-and-white does not count); sharing them without making money is fine.
  Check the model's page before sharing the model itself with anyone.
- **The build scripts** are sebekblessing's, shared "as is". Run them as they are for your own build. Chronicle does
  not include them.

## 1. What you need

| | |
|---|---|
| Computer | x86-64 with **Linux** (Ubuntu 22.04 is the safe choice). Windows: WSL2 with Ubuntu 22.04 should work, but the build guide names Linux only and I have not tried it; see "On Windows with WSL2" below. No graphics card needed. |
| Memory | **32 GB** works with one packing job at a time (`JOBS=1`); 64 GB is comfortable. The guide says about 15 GB per packing job. |
| Disk | about **150 GB** free: the model files, ONNX files for each picture size, and the results. |
| Qualcomm | **QAIRT 2.50.40** (Qualcomm AI Runtime SDK), free download (the owner's PC got it from Qualcomm's public download server with no account). Use 2.50.40, the version the published build used. Never newer than **2.51**: Chronicle's NPU runtime is 2.51, and a file compiled by a newer SDK may not load. |
| Python | 3.10 in a venv: `torch` (the CPU build is enough), `onnx`, `onnxruntime`, `safetensors`, `numpy`, `tokenizers`, `transformers`, `pandas`, `huggingface_hub`. QAIRT's own Python packages as its documentation says. |
| ComfyUI | a recent checkout. The exporters reuse its Anima model code. |

### On Windows with WSL2

The owner chose WSL2 with Ubuntu 22.04. Everything above and below runs inside Ubuntu as written, with these changes:

- **Memory:** WSL2 gives Linux only part of the PC's memory, by default half of it. Before building, raise it in
  `%UserProfile%\.wslconfig` on the Windows side, then run `wsl --shutdown` in PowerShell and open Ubuntu again:

  ```ini
  [wsl2]
  # on a 32 GB PC: 20 GB, which leaves Windows about 11 GB, and keep JOBS=1
  memory=20GB
  # a file inside the VM, so it takes disk, not Windows' memory; it carries the packing step's peaks
  swap=48GB
  ```

  More is not better: on the owner's 32 GB PC, 26 GB left Windows under 1 GB free during the build and the VM stopped
  responding. `free -g` inside Ubuntu shows what it got. A packing job killed with no error, or a log ending in "Killed", means
  memory ran out.
- **Keep the work inside Linux:** use `~/nova`, not `/mnt/c/...`. Windows folders seen from WSL are many times slower,
  which matters with files of several GB and a build that writes many of them.
- **Disk:** Ubuntu's files live in a virtual disk on the Windows drive that holds WSL, usually C:. That drive needs
  the 150 GB free. The virtual disk grows as needed but does not shrink by itself after files are deleted.
- **QAIRT:** take the Linux (x86-64, Ubuntu) download of QAIRT 2.50.40 and install it inside Ubuntu, not the Windows
  one.
- **ComfyUI for the check in step 3:** runs inside Ubuntu (CPU is enough for a few test pictures, but slow), or use a
  ComfyUI you already have on Windows. Copy the merged file across for that.
- **Three fixes the build needed on the owner's PC** (none in the published scripts):
  - the `.sh` files from Hugging Face arrive without their executable bit: `chmod +x ~/nova/anima-qnn-8elite/build/*/*.sh`;
  - `export.py` imports `comfy` before it adds ComfyUI to Python's path, and the build clears `PYTHONPATH`: a file
    `comfyui.pth` holding ComfyUI's folder, in the export venv's `site-packages`, puts it on the path;
  - QAIRT's converter needs `onnx` in its own venv: install QAIRT's Python packages in a venv of their own, at the
    versions its Linux setup guide pins, apart from the export venv.
- **Getting the zip to the phone:** in Windows Explorer, open `\\wsl.localhost\Ubuntu-22.04\home\<your Linux name>\nova`
  and copy the zip to the phone over USB.

## 2. The files

Download them into one folder, for example `~/nova/dl`:

```bash
pip install huggingface_hub
# the build scripts, and the parts of the 8 Elite build you can reuse (pinned to the commit the app uses)
huggingface-cli download sebekblessing/anima-qnn-8elite --revision 7a0dba3033da916480ffc0d7865c4302630a59e3 \
  --include "build/**" "ms/dec.bin" "models/text.bin" "models/qwen_embed_q8.raw" "models/t5_embed_f16.raw" \
            "models/qwen_tokenizer.json" "models/t5_tokenizer.json" "LICENSE.md" "NOTICE" \
  --local-dir ~/nova/anima-qnn-8elite
# CircleStone's Anima: Turbo, the base it is subtracted from, and the text encoder
huggingface-cli download circlestone-labs/Anima \
  split_files/diffusion_models/anima-turbo-v1.1.safetensors \
  split_files/diffusion_models/anima-base-v1.0.safetensors \
  split_files/text_encoders/qwen_3_06b_base.safetensors --local-dir ~/nova/dl
# the guide-picture add-on: the app's engine feeds its inputs, so the drawing model must be built with it
huggingface-cli download kohya-ss/Anima-LLLite anima-lllite-any-test-like-v2.safetensors --local-dir ~/nova/dl
```

- **NovaAnime v3:** its drawing-model file, a `.safetensors` of about 4.2 GB, from where its author publishes it.
  - A full checkpoint with the text encoder inside works too: the merge script takes only the drawing model.
  - **Note which Anima it was trained from** (its page usually says: Anima base v1.0, preview3…). Step 3 needs it.
- **Ready-made Turbo:** if NovaAnime's author publishes a Turbo version of NovaAnime, use that file in step 4 and skip
  step 3.

## 3. A Turbo version of NovaAnime

Chronicle's Anima Turbo engine always draws at CFG 1 in 4, 6 or 8 steps. The plain NovaAnime needs about 30 steps at
CFG 4, so it has to be made "Turbo" first:

```
NovaAnime Turbo = NovaAnime + (Anima Turbo v1.1 − the Anima NovaAnime was trained from)
```

`merge_turbo.py`, in this repository at `scripts/novaanime/`, does that:
- it checks that all three files are Anima drawing models (685 tensors each);
- it writes the result under the name the build scripts read;
- it says whether NovaAnime changed the prompt adapter, which decides whether you rebuild the prompt reader.

```bash
# the export venv's Python (it has torch and safetensors), and this repository's scripts
# (amon28/chronicle-harness)
PY=~/venvs/anima/bin/python S=~/chronicle-harness/scripts/novaanime
mkdir -p ~/nova/models
$PY -I $S/merge_turbo.py --finetune ~/nova/dl/novaanime_v3.safetensors \
  --turbo ~/nova/dl/split_files/diffusion_models/anima-turbo-v1.1.safetensors \
  --base  ~/nova/dl/split_files/diffusion_models/anima-base-v1.0.safetensors \
  --out   ~/nova/models/anima-turbo-v1.1.safetensors
```

- **`--base`** is the Anima NovaAnime was trained from. If its page does not say, start with base v1.0.
- **`--out`** goes into a folder of its own (`~/nova/models`). Never overwrite CircleStone's file.
- **Check it in ComfyUI before compiling.** Compiling takes hours. Load the merged file, then draw at 8 steps, CFG 1,
  `euler`, `simple` scheduler, model shift 3, at 768 × 768. Compare it with NovaAnime itself at its usual settings.
  - **Looks right:** go on.
  - **Burnt or over-sharp:** merge again with `--alpha 0.8`, or 0.6.
  - **Loses NovaAnime's look:** `--base` is probably the wrong Anima.

This "add the difference" merge is an approximation, which is why the ComfyUI check comes first. I have not seen what
it gives for NovaAnime.

## 4. Building the phone files

Lay out the build's `MODELS` folder:

```bash
cd ~/nova/models
ln -s ~/nova/dl/split_files/text_encoders/qwen_3_06b_base.safetensors .
ln -s ~/nova/dl/anima-lllite-any-test-like-v2.safetensors .
ls   # anima-turbo-v1.1.safetensors (your merge), qwen_3_06b_base.safetensors, anima-lllite-any-test-like-v2.safetensors
```

Then build. The guide is `~/nova/anima-qnn-8elite/build/README.md`. Only the Standard (8-bit) drawing model is
needed; the Low memory one is optional.

```bash
source <QAIRT 2.50.40 folder>/bin/envsetup.sh
export MODELS=~/nova/models WORK=~/nova/work PY=~/venvs/anima/bin/python COMFYUI=~/ComfyUI
B=~/nova/anima-qnn-8elite/build/anima
cd $B

# 1. position tables for the six picture sizes, and the example prompt the exporters use
(cd $COMFYUI && CUDA_VISIBLE_DEVICES= $PY $B/make_shapes.py)

# 2. ONLY IF merge_turbo.py said "the prompt adapter changed": the prompt reader and its tables
(cd $COMFYUI && STAGE=export $PY $B/export_text.py)
$PY make_q8_table.py $WORK/tables/qwen_embed_f16.raw $WORK/tables/qwen_embed_q8.raw
ONNXDIR=$WORK/onnx_text ./build_variant.sh text_b8 text 8 32

# 3. the drawing model in all six sizes, Standard only (VARIANTS="w8 m4" also builds Low memory)
VARIANTS=w8 JOBS=1 ./build_shapes.sh
```

- **The slow, memory-hungry part** is step 3's packing. `JOBS=1` keeps it to one job at a time.
- **If it stops:** `build_shapes.sh` says which size and piece failed and where its log is. Running it again skips
  what is finished.

**What comes out:**
- `$WORK/qnn/ms/w8/part0.bin` … `part3.bin`: about 0.86 GB each, holding all six sizes;
- if you built the prompt reader: `$WORK/qnn/text_b8/text.bin` and `$WORK/tables/`.

## 5. One folder, one zip

```bash
mkdir -p ~/nova/phone && cd ~/nova/phone
cp $WORK/qnn/ms/w8/part{0,1,2,3}.bin .
cp ~/nova/anima-qnn-8elite/ms/dec.bin .   # the decoder does not depend on the model
cp ~/nova/anima-qnn-8elite/models/{qwen_tokenizer.json,t5_tokenizer.json} .
# the prompt reader: the published one if the adapter did not change...
cp ~/nova/anima-qnn-8elite/models/{text.bin,qwen_embed_q8.raw,t5_embed_f16.raw} .
# ...or, if you built your own in step 2, those instead:
# cp $WORK/qnn/text_b8/text.bin $WORK/tables/{qwen_embed_q8.raw,t5_embed_f16.raw} .

$PY -I ~/chronicle-harness/scripts/novaanime/pack_for_phone.py ~/nova/phone ~/nova/novaanime-v3-turbo-8elite.zip
```

`pack_for_phone.py` checks the folder before it writes the zip:
- every file is there, and the two word tables are the right size (an 8-bit Qwen table of the wrong size is left
  out and the fp16 one packed, as the engine would use it);
- the sizes every drawing piece and the decoder hold (it prints "sizes the app will offer: …"; the published build's
  are `512x512`, `384x672`, `672x384`, `768x768`, `576x1024` and `1024x576`), and the tensors the engine passes.

It writes an uncompressed zip of about 4.3 GB.

## 6. On the phone

1. **Space:** the phone needs about 9 GB free while it unpacks, for the zip and its unpacked copy.
2. **Copy** the zip to the phone (USB, or any way you like).
3. **Import:** in Chronicle, go to Models → Image → **Your own models** → **＋ Add a converted model (.zip)**.
   - Give it a name ("NovaAnime v3 · 8 Elite"), choose "Drawings / anime", and pick the zip.
   - The app reads the files, recognises it as an Anima Turbo build, and lists it as your own model.
4. **Draw:** pick it in the Image tab, as you would Anima Turbo.
   - **Sizes:** 512 and 768 classes (square, 9:16, 16:9).
   - **Steps:** 12, 10, 8, 6 or 4 (8 is what it was made for).
   - **CFG:** fixed at 1.
   - **Start pictures:** none, as with Anima Turbo.

**When something is off:**

| What you see | What it means |
|---|---|
| "this model makes no 768x768 pictures" | `part0.bin` lacks that size. |
| An error naming a tensor | A piece was built differently from what the engine expects. Use the published `build_shapes.sh` unchanged. |
| Noise, or flat colour | Draw the same prompt in ComfyUI with your merged file. If ComfyUI is fine, the conversion went wrong: the guide's "If you change the scripts" lists the converter's traps, and its `check_*.py` scripts compare the phone's numbers with ComfyUI's. |

## 1024 × 1024

The six sizes above stop at 768 × 768 for a square. `docs/novaanime-1024-rebuild-handoff.md` adds 1024 × 1024 to a
finished build: one more size for the drawing model, and a decoder built with the same sizes (decision 357).

## Other Anima models

The same build works for any model of Anima's design: 685 tensors, about 4.18 GB in bf16, the same text encoder and
decoder. `merge_turbo.py` refuses anything else. CircleStone's newer files (checked 2026-12-05) are all of that
design:

| Model | What to do |
|---|---|
| **Anima Turbo v1.2, v1.2b** | Already Turbo: skip step 3. Copy it into `~/nova/models` as `anima-turbo-v1.1.safetensors`, the name the build scripts read, and build. Always do build step 2 (the prompt reader, about 6 min): whether its prompt adapter changed since v1.1 is not known. |
| **Anima Aesthetic v1.1 (or v1.0)** | Not Turbo: it needs about 30 steps at CFG 4–5. Merge it like NovaAnime: `--finetune` the Aesthetic file, `--base` anima-base-v1.0. Check it in ComfyUI first: Aesthetic already has style LoRAs merged in, so the Turbo difference may push it too far, in which case try `--alpha 0.8`. |
| **Any Anima fine-tune** (Civitai and others) | Like NovaAnime: `--finetune` it, and `--base` the Anima it was trained from (its page usually says: base v1.0, preview2, preview3). |
| **JANIMA** | A fine-tune of the 2B Anima: `docs/janima-npu-handoff.md` walks through it, in folders of its own (decision 358). |

Not this way: SDXL, Illustrious, Pony, FLUX, Qwen Image and other designs. The app runs some of those through other
engines, but this build makes only Anima.

Before more builds, test the first one on the phone: a fault in it would repeat in every later build.

## What was checked, and what was not

**Checked here:**
- `merge_turbo.py` on small test checkpoints with Anima's names (`net.` and `model.diffusion_model.` prefixes, a full
  checkpoint with a text encoder inside). The difference lands where it should, and the output name and prefix are
  what the build scripts read.
- `pack_for_phone.py` on a test folder, including one with a missing piece.
- The app's import of such a zip, with unit tests (decision 352).

**Done on the owner's PC (2026-12-05, WSL2, Ubuntu 22.04, 32 GB):**
- NovaAnime v3 (Crody's Nova Anime AM v3.0, "Anima-base v1.0 based") merged at alpha 1.0. The prompt adapter
  changed, so the prompt reader was rebuilt.
- The ComfyUI check at 768, 8 steps, CFG 1: clean, with NovaAnime's look.
- The whole build took about 2 hours: the prompt reader about 6 min, then per size about 9–10 min to convert, and
  about 9 min per piece to pack. `pack_for_phone.py` passed on the 3.39 GB zip.
- Its pieces are about 0.63 GB each, against 0.84–0.88 GB for the published Standard ones, with the same six sizes
  and the same QAIRT. Likely cause, not proven: `make_overrides.py` squeezes to 8 bits only the matrix weights it finds
  directly in the exported model, and leaves the rest at 16 bits; a newer PyTorch or ComfyUI export may expose more of
  them that way. The line "N of M tables squeezed" in each piece's `log_<size>.txt` under `$WORK/qnn/ms/w8/work/`
  would show it. If the phone draws noise or names a tensor, start with the build guide's `check_*.py` scripts.

**Not checked:**
- Whether the phone loads and runs it, and how fast.
