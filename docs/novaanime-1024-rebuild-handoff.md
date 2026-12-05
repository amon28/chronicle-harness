# NovaAnime at 1024 × 1024 – rebuilding it on your PC

**For:** the Claude session on the owner's PC (Windows, WSL2 Ubuntu 22.04) that made the first NovaAnime build from
`docs/novaanime-npu-handoff.md`. Its notes are in `NOVAANIME-BUILD-STATUS.md`.

**Where things stand:**
- The first build works on the phone: "My NovaAnime V3 Elite", 768 × 768 in 23 s at 8 steps.
- It holds the six sizes of the published build: `512x512`, `384x672`, `672x384`, `768x768`, `576x1024` and
  `1024x576`. So 768 × 768 is its largest square.
- The owner wants 1024 × 1024, as local-dream's NovaAnime makes.

**What this rebuild changes:**
- **The drawing model** (`part0–3.bin`) gets a seventh size, `1024x1024`.
- **The decoder** (`dec.bin`) is built with the same seven sizes. The published decoder copied last time has only the six,
  and the engine needs the size in both.
- **Nothing else changes:** the prompt reader, the word tables and the tokenizers stay as they are. Take them from the
  first build's `~/nova/phone`.

**The app's part is done (decision 357).** The phone needs the Chronicle APK sent with this file, or a newer one:
- On import, it reads which sizes a build's pieces and decoder hold. A build with `1024x1024` then offers
  "Largest (1024)" under Size.
- An older app offers only 768 and 512 for any imported build, so 1024 would be in the zip but never used.

About 1–1½ hours, mostly unattended. No new merge and no new ComfyUI check: the merged model is the same file.

## 0. Before you start

Open the same setup as last time:

```bash
wsl -d Ubuntu-22.04          # from Windows
source ~/nova/env.sh         # QAIRT, MODELS, WORK, PY, COMFYUI – as for the first build
echo "$MODELS | $WORK | $PY | $COMFYUI | $QNN_SDK_ROOT"; command -v qairt-converter
B=~/nova/anima-qnn-8elite/build/anima
```

If `~/nova/env.sh` is not there, or a value above is empty, set them as section 4 of the first handoff does. Use the
paths of the first build (`NOVAANIME-BUILD-STATUS.md`); for example:

```bash
source ~/venvs/qairt/bin/activate                              # QAIRT's own venv, as in the first build
source ~/qairt/qairt/2.50.40.260831/bin/envsetup.sh            # sets QNN_SDK_ROOT; the build stops without it
export MODELS=~/nova/models WORK=~/nova/work PY=~/venvs/anima/bin/python COMFYUI=~/ComfyUI
```

**Every new shell needs step 0 again** (a new WSL window, or after `wsl --shutdown`), including `B=`.

Check what the first build left, so only the new size is made:

```bash
ls $WORK/qnn/ms/w8/work/p{0,1,2,3}/q/    # s512x512.dlc … s1024x576.dlc: the six sizes already converted
ls $WORK/testdata/rope_1024x1024.pt      # position tables for 1024 × 1024
ls -l $WORK/qnn/ms/w8/part*.bin          # the first build's pieces
df -h ~                                  # keep at least 30 GB free
```

- **The `.dlc` files are there:** only `1024x1024` is converted. They are what saves the hour.
- **They are gone:** all seven sizes are converted again. That takes about 1 hour more, and nothing else changes.
- **`rope_1024x1024.pt` is missing:** run `make_shapes.py` again, as in step 1 of the first build. It makes tables for 15
  sizes, 1024 × 1024 among them, so it is normally there already.

**Do not run `~/nova/build_all.sh` again as it is.** Its `~/nova/work/.done-*` markers would skip every step. Run the
steps below by hand, or copy them into a new script.

## 1. Move the old pieces aside

`build_shapes.sh` skips a piece whose `part<k>.bin` already exists. Move the old ones out of its way. Keep them until
the new zip works on the phone.

```bash
mkdir -p ~/nova/old-six
mv $WORK/qnn/ms/w8/part{0,1,2,3}.bin ~/nova/old-six/
```

The first zip (`D:\nova\novaanime-v3-turbo-8elite.zip`) stays as it is, as the fallback.

## 2. The drawing model with seven sizes

```bash
cd $B
export SHAPES="512x512 384x672 672x384 768x768 576x1024 1024x576 1024x1024"
VARIANTS=w8 JOBS=1 ./build_shapes.sh 2>&1 | tee -a ~/nova/build-1024.log
```

**What happens:**
1. The six sizes say "already converted".
2. `1024x1024` is exported and converted: `1024x1024: converted in … s`. 768 took 9–10 minutes; expect about twice that.
3. The four pieces are packed again, one at a time, each now holding seven sizes:
   `w8 part0: … in … s`. Last time this took about 9 minutes per piece; expect somewhat more.

**Memory:** packing is the hungry part.
- The script's own note says one packing job peaked at about 45 GB with 15 sizes. Seven sizes need less, but probably
  more than the 20 GB of memory, so the 48 GB of swap will be used and it will be slower.
- Keep `JOBS=1`.
- **Do not raise `memory=` in `.wslconfig` above 20GB.** 28 GB left Windows under 1 GB and hung the PC last time.
- **If a job is killed** ("Killed", "FAILED: context w8 part…", exit 137): close Windows programs, raise `swap=` to
  64GB, run `wsl --shutdown` from Windows, open WSL again, redo step 0 (`source`, `B=`), then run step 2 again with
  its `export SHAPES=…`. The pieces already built are skipped.

**Done when:** it prints `DONE` and there are four new `$WORK/qnn/ms/w8/part*.bin` files. Each should be a little
larger than before (0.63 GB last time). Each extra size adds its own program; the weights are shared.

**Optional, the tall and wide 1024 sizes:**
- Add `896x1152 1152x896` to `SHAPES`, after `1024x1024`, in steps 2 and 3.
- With them, Size "Largest (1024)" also makes 896 × 1152 portraits and 1152 × 896 landscapes. Without them, a portrait
  or landscape at 1024 is the 576 × 1024 or 1024 × 576 already in the build.
- Each adds about the same time and packing memory as `1024x1024`.
- Get 1024 × 1024 working first. Adding them later means moving the pieces aside again; the converted sizes are kept.

## 3. The decoder with the same sizes

The decoder is Ollin Boer Bohan's tiny Wan 2.1 decoder (`taew2_1`, MIT licence), so it does not depend on NovaAnime. A
decoder built with these sizes works for any Anima build with the same sizes.

```bash
# the decoder's weights, if they are not in $MODELS yet (the build README's table names this source)
ls $MODELS/taew2_1.safetensors || \
  curl -fL -o $MODELS/taew2_1.safetensors https://github.com/madebyollin/taehv/raw/main/safetensors/taew2_1.safetensors

# one ONNX per size, in $WORK/onnx_ms/dec/<size>/dec.onnx (run from inside ComfyUI, without QAIRT's Python packages)
(cd $COMFYUI && env PYTHONPATH= STAGE=shapes SHAPES="$SHAPES" $PY $B/export_dec.py)

# all sizes in one file: $WORK/qnn/ms/dec.bin
cd $B && ./build_small_ms.sh dec
```

- `export_dec.py` prints `exported decoder shapes`; `build_small_ms.sh` prints `dec:` and the file's size, a little
  more than the published six-size decoder's 28.7 MB.
- **`taew2_1.safetensors` will not download:** it is in the `safetensors/` folder of github.com/madebyollin/taehv. Save
  it into `$MODELS` by hand. If `head -c 100` of the file shows `<!DOCTYPE` or `<html`, the link gave a web page,
  not the file.
- **`export_dec.py` fails importing `comfy.taesd.taehv`:** the ComfyUI checkout is older than its tiny-video-decoder
  support. Run `git -C $COMFYUI pull`, then try again.
- **Both scripts use `$SHAPES`.** Run them in the same shell as step 2, or export it again.
- **`export_dec.py` looks for `$WORK/testset/prompts.json` first.** If it is there (only `make_testset.py` makes it),
  the script compares against that test set's pictures before exporting, and fails if they are gone. Move the file aside
  for this step: `mv $WORK/testset/prompts.json $WORK/testset/prompts.json.off`.

## 4. One folder, one zip

Get the newer `pack_for_phone.py` first: it now reports which sizes a build holds instead of checking for the six.

```bash
cd ~/chronicle-harness && git pull

mkdir -p ~/nova/phone-1024 && cd ~/nova/phone-1024
cp $WORK/qnn/ms/w8/part{0,1,2,3}.bin .
cp $WORK/qnn/ms/dec.bin .                 # the new decoder – not the published one
cp ~/nova/phone/{text.bin,qwen_tokenizer.json,t5_tokenizer.json,t5_embed_f16.raw} .
cp ~/nova/phone/qwen_embed_q8.raw . 2>/dev/null || cp ~/nova/phone/qwen_embed_f16.raw .

$PY -I ~/chronicle-harness/scripts/novaanime/pack_for_phone.py ~/nova/phone-1024 ~/nova/novaanime-v3-turbo-1024-8elite.zip
cp ~/nova/novaanime-v3-turbo-1024-8elite.zip /mnt/d/nova/
```

**What it should print:**

```
sizes the app will offer: 384x672, 672x384, 512x512, 1024x576, 576x1024, 768x768, 1024x1024
  beyond the published six: 1024x1024
wrote …: 10 files, … GB
```

**If it warns `1024x1024 is not in dec.bin`** (or in a piece), that file came from the old build. Copy the new one.

## 5. On the phone

1. Install the new Chronicle APK first.
2. Delete "My NovaAnime V3 Elite" in the Image tab's own models, or keep it if there is room. Each takes about 3.5 GB.
3. **"＋ Add a converted model (.zip)"**, then pick the new zip. Name it, for example "NovaAnime V3 1024".
4. In the Image tab, pick it. Size should list "Largest (1024)", "Larger (768)" and "Large (512)".
5. Make one picture at 1024 square, 8 steps.

**What to expect at 1024:**
- 1024 × 1024 has 4096 picture patches against 2304 at 768. Drawing should take roughly twice as long: perhaps
  30–40 s at 8 steps against 14.8 s. This has not been measured.
- The first picture at a new size loads that size's programs, about 5 s, as at 768.
- **The risk is memory on the phone.** The published build once held 15 sizes, 1024 × 1024 among them, and was cut to
  these six; its scripts do not say why. If 1024 fails with a memory error or the engine stops, 768 and 512 still work
  from the same model. Note the error text.

## 6. What to report back

- From `~/nova/build-1024.log`: the `converted in … s` line for 1024 and the four `w8 part<k>: … in … s` lines.
- Anything that failed, with the log it names.
- `pack_for_phone.py`'s output.
- From the phone: the time line under a 1024 picture ("prompt … · loading … · drawing … · decoding …") and one under a
  768 picture from the new model, to compare with the first build's 23 s.

## What was checked here, and what was not

Checked in this repository's session (no QAIRT and no GPU here):
- In the published build scripts (sebekblessing/anima-qnn-8elite at the pinned commit):
  - `build_shapes.sh` takes its sizes from `SHAPES` and skips sizes already converted and pieces already built;
  - `make_shapes.py` already makes tables for `1024x1024`;
  - `export_dec.py` (`STAGE=shapes`) and `build_small_ms.sh dec` build the decoder for the sizes in `SHAPES`.
- The app's import reads the sizes from the published `dec.bin` and the first 8 MB of the published `part0.bin` (the six
  found, in 0.1 s), and from test files with 1024 × 1024. Unit and end-to-end tests cover the sizes offered.
- `pack_for_phone.py` was run on test folders: seven sizes, a decoder without 1024, and a name split across a read.

Not tested:
- the rebuild itself;
- the 1024 graph's memory and speed on the phone;
- importing a real seven-size zip.
