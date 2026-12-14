# Starting from a picture with Anima Turbo – building the picture encoder

Chronicle's Anima Turbo engine (Anima Turbo v1.1, NovaAnime and other Anima builds for the Snapdragon 8 Elite's NPU)
draws from a prompt. Without a picture encoder, a picture can only guide the layout and pose. With one, the model also:
- **starts from a picture** (img2img), changing it as much as you ask;
- **redraws only a painted part** (inpaint), keeping the rest exactly as it was.

The encoder is one file, `enc.bin`. It is the encoder half of Ollin Boer Bohan's tiny Wan 2.1 autoencoder (`taew2_1`,
MIT licence), compiled for the NPU.

**Most people need nothing from this page:** on any Anima Turbo model's card, tap **"⬇ Picture encoder · 13 MB"**. The
app downloads a ready-made one (Snapdragon 8 Elite, seven sizes from 384 × 672 to 1024 × 1024) and checks it by its
SHA-256. The rest of this page is for building your own: other sizes, or to check how it was made.
- **One file for all models.** It does not depend on the Anima model. One `enc.bin` works for every Anima Turbo model
  on the phone, at the picture sizes you build it for.
- **Not tied to your PC.** It runs on any Snapdragon 8 Elite phone with Chronicle, built with the same QAIRT version as
  below.

## What you need

- **A PC with Linux on x86-64,** or Windows with WSL2. Qualcomm's tools run there.
- **Qualcomm QAIRT 2.50.40.** It is free with a Qualcomm account. Use this version: a compiled NPU file loads only with
  the runtime version it was built for, and Chronicle carries 2.50.40's.
- **sebekblessing's 8 Elite build scripts:**
  [`sebekblessing/anima-qnn-8elite`](https://huggingface.co/sebekblessing/anima-qnn-8elite), folder `build/`. Its
  `anima/build_small_ms.sh` compiles the file, and `common/settings.sh` holds the paths. See its `build/README.md`.
- **A Python** with torch, safetensors, numpy, onnx, onnxruntime and pillow.
- **ComfyUI** (optional): to check the encoder against ComfyUI's own.
- **Chronicle's repository,** for `scripts/novaanime/export_enc.py`.
- **About 1 GB of disk and 15 minutes.**

## 1. Set up

```bash
source <QAIRT folder>/bin/envsetup.sh      # qairt-converter must be found
export MODELS=~/anima/models WORK=~/anima/work PY=python3
B=<anima-qnn-8elite>/build/anima           # where build_small_ms.sh is
mkdir -p $MODELS $WORK
curl -fL -o $MODELS/taew2_1.safetensors https://github.com/madebyollin/taehv/raw/main/safetensors/taew2_1.safetensors
export SHAPES="512x512 384x672 672x384 768x768 576x1024 1024x576"
```

- **`SHAPES`** is the picture sizes you want to start from. These six are the published builds' sizes. Add `1024x1024`
  (and `896x1152 1152x896`) if your model makes them.
- **`taew2_1.safetensors` will not download** (GitHub sometimes gives a web page): save it from the `safetensors/` folder
  of github.com/madebyollin/taehv by hand. `head -c 100` of the file must not show `<html`. If only `taew2_1.pth` is
  there, pass that file instead: the script loads it as tensors only.
- **`build_small_ms.sh` reads `common/settings.sh`.** Its `WORK` must be the same folder as yours.

## 2. Check and export

From Chronicle's repository:

```bash
env PYTHONPATH= STAGE=check $PY -I scripts/novaanime/export_enc.py --taew $MODELS/taew2_1.safetensors \
    [--comfyui <ComfyUI folder>] [--picture some-picture.png]
env PYTHONPATH= STAGE=shapes $PY -I scripts/novaanime/export_enc.py --taew $MODELS/taew2_1.safetensors \
    --out $WORK/onnx_ms/enc --shapes "$SHAPES"
```

`check` should print, as on the build it was first made with:

```
export form vs the time-parallel encoder: max difference 0.00e+00
export form vs ComfyUI's tiny Wan encoder: max difference 0.00e+00
512x512: latent mean … std 0.6–0.9 · encode→decode 27–38 dB
```

A "does not match" stops it; do not go on. `shapes` prints one line per size, then `exported encoder shapes`.

## 3. Compile it for the 8 Elite

```bash
cd $B && SHAPES="$SHAPES" ./build_small_ms.sh enc
ls -l $WORK/qnn/ms/enc.bin                  # about 14 MB with seven sizes
```

If it fails, the logs are `$WORK/qnn/ms/small/enc/conv_<size>.log` and `gen.log`.

## 4. On the phone

1. Copy `enc.bin` to the phone.
2. In Chronicle, go to On-device models › Image, find any Anima Turbo model's card and tap
   **"📂 From a file"** (beside the download button). Pick the file. A note says how many models now start from a picture.
3. In the 🎨 Image Studio, tap "🖼 Start from a picture". "Use the picture" offers:
   - **Start from it:** how much to change, and 🖌 painting a part;
   - **Follow its layout only:** the guide picture.

**One file for all of them.** The button is on every Anima Turbo model's card: the ones from the app's list (Anima
Turbo v1.1, NovaAnime) and the ones added from a zip. Add it once on any of them: every Anima Turbo model on the phone
then starts from a picture, at the sizes it makes. Deleting a model leaves it for the others.

For a build of your own, you can also put `enc.bin` in its folder before `scripts/novaanime/pack_for_phone.py`. It goes
into the zip, and that model uses its own.

**Good to know:**
- **Turbo moves in 8 steps.** "How much to change" sets where on the way down it starts. 0.3–0.5 keeps the picture;
  0.8 and up keeps little more than its layout. A painted part is usually redrawn at about 0.85.
- **The encoder is the tiny one.** A whole picture changed only a little can come back slightly softer. The
  unpainted part of a painted picture is pasted back from your original pixels, so it stays as it was.
