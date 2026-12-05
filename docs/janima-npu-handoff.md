# JANIMA on the 8 Elite's NPU – a second build on your PC

**For:** the Claude session on the owner's PC (Windows, WSL2 Ubuntu 22.04) that built NovaAnime from
`docs/novaanime-npu-handoff.md`. Its notes are in `NOVAANIME-BUILD-STATUS.md`. This is the same build with another
model, so read that handoff first; this file says only what differs.

**Goal:** JANIMA in Chronicle on the Anima Turbo engine, like "My NovaAnime V3 Elite" (768 × 768 in 23 s at 8 steps).

**What JANIMA is:**
- A fine-tune of CircleStone's 2B Anima, on Civitai (civitai.com/models/2642932/janima). It is for anime and stylised
  pictures.
- It is made for about 24–30 steps at CFG 5 with er_sde. So, like NovaAnime, it gets the Turbo merge first.
- **Licence:** CircleStone's Anima licence: non-commercial. Read JANIMA's own page for its terms on pictures.

**The owner's choices:**
- **The six sizes**, as NovaAnime: 512 and 768 classes, square, 9:16 and 16:9. No 1024 for now.
- **Standard (8-bit) only.**

**Nothing new to install.** QAIRT 2.50.40, both venvs, ComfyUI, the published build in `~/nova/anima-qnn-8elite` and
the downloads in `~/nova/dl` (Anima Turbo v1.1, Anima base v1.0, the Qwen text encoder, the LLLite add-on) all serve
again. About 2 hours, as last time.

**Not known yet:**
- whether JANIMA still looks like JANIMA after the Turbo merge (step 2 checks it);
- which Anima it was trained from (step 1).

## 0. Its own folders – read first

`build_shapes.sh` skips every size it finds already converted in `$WORK`. If JANIMA's build used NovaAnime's
`~/nova/work`, it would say "already converted", pack NovaAnime's model again, and the zip would draw NovaAnime.

So JANIMA gets:
- **its own `MODELS` folder** (`~/nova/models-janima`): its merge must be named `anima-turbo-v1.1.safetensors`, the
  name the scripts read, like NovaAnime's;
- **its own `WORK` folder** (`~/nova/work-janima`).

Also:
- **Do not run `~/nova/build_all.sh` as it is.** It uses NovaAnime's folders and its `.done-*` markers. Run the steps
  below by hand, or copy it to a new script with the paths below.
- **Every new shell needs the setup below again**, including after `wsl --shutdown`.

```bash
wsl -d Ubuntu-22.04                       # from Windows
source ~/nova/env.sh                      # QAIRT and the venvs, as for NovaAnime
# then JANIMA's own folders – after env.sh, which sets NovaAnime's
export MODELS=~/nova/models-janima WORK=~/nova/work-janima PY=~/venvs/anima/bin/python COMFYUI=~/ComfyUI
B=~/nova/anima-qnn-8elite/build/anima S=~/chronicle-harness/scripts/novaanime
echo "$MODELS | $WORK | $QNN_SDK_ROOT"; command -v qairt-converter
mkdir -p $MODELS $WORK
df -h ~                                   # about as much free as the NovaAnime build used; 60 GB is safe
```

If `~/nova/env.sh` is not there, or `QNN_SDK_ROOT` is empty, set QAIRT up as for NovaAnime. Use the paths in
`NOVAANIME-BUILD-STATUS.md`; for example:

```bash
source ~/venvs/qairt/bin/activate
source ~/qairt/qairt/2.50.40.260831/bin/envsetup.sh
```

**Short of disk:** `~/nova/work` (NovaAnime's) is needed again only for a 1024 rebuild of NovaAnime. Its zip and
`~/nova/phone` are what matter. Ask the owner before deleting anything.

## 1. The JANIMA file

1. **Download it from its Civitai page** (civitai.com/models/2642932/janima), the newest version. Use a browser on
   Windows, since Civitai may want you signed in. Several Tensor.Art pages carry copies of it; take Civitai's.
   - The file is the drawing model, a `.safetensors` of about 4.2 GB, the file ComfyUI keeps in
     `models/diffusion_models`.
   - A full checkpoint with the text encoder or VAE inside works too: the merge takes only the drawing model.
2. **Copy it into WSL:**

   ```bash
   cp "/mnt/c/Users/<you>/Downloads/<the file>.safetensors" ~/nova/dl/janima.safetensors
   ```

3. **Note which Anima it was trained from.** Look on its Civitai page, in the "Base Model" field and the description:
   base v1.0, preview3…
   - If it does not say, start with base v1.0, as NovaAnime was.
   - If it names a preview, download that file from huggingface.co/circlestone-labs/Anima
     (`split_files/diffusion_models/`) into `~/nova/dl`.
   - Step 2 takes it as `BASE`:

     ```bash
     BASE=~/nova/dl/split_files/diffusion_models/anima-base-v1.0.safetensors   # or the preview's file
     ```
4. **Make sure it is the 2B Anima.** `merge_turbo.py` checks it (685 tensors) and refuses anything else. Do not confuse
   it with "OOO_ANIMA-29B", a larger, different fine-tune this build cannot take.

## 2. The Turbo merge, and the ComfyUI check

Get this repository's scripts up to date first:

```bash
cd ~/chronicle-harness && git pull

$PY -I $S/merge_turbo.py --finetune ~/nova/dl/janima.safetensors \
  --turbo ~/nova/dl/split_files/diffusion_models/anima-turbo-v1.1.safetensors \
  --base  $BASE \
  --out   $MODELS/anima-turbo-v1.1.safetensors
```

- **Note its last lines:** they say whether the prompt adapter changed. That decides step 3's prompt reader.
- **`--out` is JANIMA's own folder.** Never write it over NovaAnime's merge in `~/nova/models`, or CircleStone's
  file.

**Check it in ComfyUI before compiling:**
1. Link both files into ComfyUI's `models/diffusion_models`, each under a name of its own:

   ```bash
   ln -sf $MODELS/anima-turbo-v1.1.safetensors ~/ComfyUI/models/diffusion_models/janima-turbo.safetensors
   ln -sf ~/nova/dl/janima.safetensors ~/ComfyUI/models/diffusion_models/janima.safetensors
   ```

2. Draw at 768 × 768: 8 steps, CFG 1, `euler`, `simple` scheduler, model shift 3.
3. Draw the same prompt with JANIMA itself at its own settings (about 28 steps, CFG 5, er_sde) and compare.

| What you see | What to do |
|---|---|
| Clean, and JANIMA's look | Go on. |
| Burnt, over-sharp or over-saturated | Merge again with `--alpha 0.8`, or 0.6. |
| Clean, but it looks like plain Anima Turbo | `--base` is probably the wrong Anima: try the one its page names, or preview3. |
| Noise | Check the files given to `--turbo` and `--base`. |

Write down the alpha and base that worked, for the report.

**A merge again after step 3 has started** (another alpha or base, now or after a bad result on the phone): the build
would keep the old one. It says "already converted" and "already built" for what it finds in `WORK`, and
`make_shapes.py` keeps its example prompt. So start JANIMA's build afresh:

```bash
rm -rf ~/nova/work-janima ~/nova/phone-janima && mkdir -p ~/nova/work-janima
```

Then merge again, check it in ComfyUI, and run step 3 from the start.

## 3. Building the phone files

As NovaAnime's section 4, in JANIMA's folders (step 0's `export` must be in effect):

```bash
cd $MODELS
ln -sf ~/nova/dl/split_files/text_encoders/qwen_3_06b_base.safetensors .
ln -sf ~/nova/dl/anima-lllite-any-test-like-v2.safetensors .
ls        # anima-turbo-v1.1.safetensors (JANIMA's merge), qwen_3_06b_base.safetensors, anima-lllite-any-test-like-v2.safetensors

cd $B
# 1. position tables and the example prompt, into JANIMA's WORK
(cd $COMFYUI && env PYTHONPATH= CUDA_VISIBLE_DEVICES= $PY $B/make_shapes.py)

# 2. ONLY IF merge_turbo.py said "the prompt adapter changed": the prompt reader and its tables (about 6 min)
(cd $COMFYUI && env PYTHONPATH= STAGE=export $PY $B/export_text.py)
env PYTHONPATH= $PY make_q8_table.py $WORK/tables/qwen_embed_f16.raw $WORK/tables/qwen_embed_q8.raw
ONNXDIR=$WORK/onnx_text ./build_variant.sh text_b8 text 8 32

# 3. the drawing model in the six sizes, Standard only
VARIANTS=w8 JOBS=1 ./build_shapes.sh 2>&1 | tee -a ~/nova/build-janima.log
```

**Check that it really converted:**
- On the first run, the log must show `<size>: converted in … s` for each of the six sizes. "already converted" on
  that first run means `WORK` is not JANIMA's own: stop and redo step 0. On a run again after a failure, "already
  converted" for the sizes finished before is expected.
- `tee` hides the build's exit status. In a script, put `set -o pipefail` before it.
- At the end: `DONE`, and four `$WORK/qnn/ms/w8/part*.bin` of about 0.63 GB each, like NovaAnime's.

**If it stops:**
- `build_shapes.sh` names the size and piece that failed and the log to read. Running it again skips what is finished.
- **A packing job killed for memory** ("Killed", exit 137): close Windows programs and raise `swap=` in `.wslconfig`
  to 64GB. Then `wsl --shutdown`, step 0 again, and run it again. **Keep `memory=20GB`:** 28 GB hung the PC before.

## 4. One folder, one zip

```bash
mkdir -p ~/nova/phone-janima && cd ~/nova/phone-janima
cp $WORK/qnn/ms/w8/part{0,1,2,3}.bin .
cp ~/nova/anima-qnn-8elite/ms/dec.bin .                  # the six-size decoder: it does not depend on the model
cp ~/nova/anima-qnn-8elite/models/{qwen_tokenizer.json,t5_tokenizer.json} .
```

Then the prompt reader. Run **one** of these two, by what `merge_turbo.py` said:

```bash
# A. "the prompt adapter changed" (NovaAnime's did): JANIMA's own, from step 3 – never NovaAnime's
cp $WORK/qnn/text_b8/text.bin $WORK/tables/{qwen_embed_q8.raw,t5_embed_f16.raw} .

# B. "the prompt adapter is Anima Turbo's": the published one
cp ~/nova/anima-qnn-8elite/models/{text.bin,qwen_embed_q8.raw,t5_embed_f16.raw} .
```

`pack_for_phone.py` cannot tell a wrong prompt reader. The zip would draw, but follow prompts badly.

```bash
$PY -I $S/pack_for_phone.py ~/nova/phone-janima ~/nova/janima-turbo-8elite.zip
cp ~/nova/janima-turbo-8elite.zip /mnt/d/nova/
```

It should print `sizes the app will offer: 384x672, 672x384, 512x512, 1024x576, 576x1024, 768x768`, then
`wrote …: 10 files, …`, about 3.4 GB.

## 5. On the phone

1. **Space:** about 9 GB free while it unpacks; then about 3.5 GB kept, beside NovaAnime's.
2. **Import:** Models → Image → **Your own models** → **＋ Add a converted model (.zip)**. Name it ("JANIMA · 8 Elite"),
   choose "Drawings / anime", and pick the zip.
3. **Draw:** pick it in the Image tab. Its choices are the same as NovaAnime's:
   - sizes 768 and 512 (square, portrait, landscape);
   - steps 24, 20, 16, 12, 10, 8, 6 or 4;
   - CFG fixed at 1.

**When something is off:** see the table in NovaAnime's handoff, section 6. If JANIMA draws like NovaAnime, the build
used NovaAnime's `WORK` (step 0).

## 6. What to report back

- The JANIMA version and file name, the `--base` and `--alpha` used, and what the ComfyUI check showed.
- Whether the prompt adapter changed.
- From `~/nova/build-janima.log`: the six `converted in … s` lines and the four `w8 part<k>: … in … s` lines.
- `pack_for_phone.py`'s output.
- From the phone: the time line under a 768 picture.

## Later: 1024 × 1024

Not wanted now. If it is wanted later, `docs/novaanime-1024-rebuild-handoff.md` adds it to a finished build. That file
is written for NovaAnime, so change every NovaAnime path:
- after its `source ~/nova/env.sh`, run step 0's `export` here, which sets JANIMA's `MODELS` and `WORK`;
- move the old pieces to `~/nova/old-six-janima`, not `~/nova/old-six`, which holds NovaAnime's;
- copy the prompt reader and the tokenizers from `~/nova/phone-janima`, not `~/nova/phone`;
- pack to `~/nova/phone-janima-1024` and `~/nova/janima-turbo-1024-8elite.zip`.

It adds an estimated 50–150 MB to the zip.

## What was checked, and what was not

- **Checked:**
  - JANIMA's public pages: a fine-tune of the 2B Anima, CircleStone's licence, about 24–30 steps at CFG 5.
  - That the build scripts skip converted sizes found in `WORK`; this is why step 0 gives JANIMA its own folders.
  - The scripts and commands are the ones that built NovaAnime on this PC.
- **Not checked:** JANIMA's file itself, which Anima it was trained from, how the merge looks, the build, and the
  phone.
