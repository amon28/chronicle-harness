# Anima Turbo: starting from a picture and painting a part – the picture encoder on your PC

**For:** the Claude session on the owner's PC (Windows, WSL2 Ubuntu 22.04) that built NovaAnime from
`docs/novaanime-npu-handoff.md` and `docs/novaanime-1024-rebuild-handoff.md`. Its notes are in
`NOVAANIME-BUILD-STATUS.md`.

**What this adds:**
- **A start picture (img2img) for the Anima Turbo builds.** The phone's Turbo engine can only turn a latent into a
  picture (`dec.bin`), not a picture into a latent, so a picture could only guide the layout (decision 359). This
  builds the missing half: the **picture encoder**, `enc.bin`.
- **Painting a part (inpaint).** With the encoder, only the painted part is redrawn; the rest is kept, and pasted back
  from the original pixels at the end.

**What it is:** the encoder half of the tiny Wan 2.1 autoencoder (`taew2_1`, MIT licence, Ollin Boer Bohan). Its decoder
half is the `dec.bin` the builds already use, and `taew2_1.safetensors` is already in `$MODELS` from the decoder step.
- **No model rebuild.** The encoder does not depend on NovaAnime, JANIMA or the LoRA slots. One `enc.bin` with your
  build's sizes works for every Anima Turbo build with those sizes.
- **Small and quick:** about 3 MB. Expect 5–15 minutes, mostly the converter.

**The app's part is done (decision 493).** Install the Chronicle APK sent with this file, or a newer one. On the
phone, the model's card in On-device models › Image gets **"🖼 Add picture encoder (enc.bin)"**.

**What was checked without a PC:**
- `export_enc.py` was run in the repository's session with CPU torch and the real `taew2_1` weights:
  - its export form equals the general time-parallel encoder exactly (max difference 0);
  - a test picture encoded and decoded again came back at 36 dB at 512 and 768;
  - the ONNX files matched torch to 1e-6 in onnxruntime, at 512 × 512, 384 × 672 and 1024 × 1024.
- **Not checked:**
  - the comparison with ComfyUI's own encoder (step 1 does it);
  - the QNN conversion;
  - anything on the phone.

## 0. Before you start

Open the same setup as for the 1024 rebuild:

```bash
wsl -d Ubuntu-22.04
source ~/nova/env.sh         # QAIRT, MODELS, WORK, PY, COMFYUI
echo "$MODELS | $WORK | $PY | $COMFYUI | $QNN_SDK_ROOT"; command -v qairt-converter
B=~/nova/anima-qnn-8elite/build/anima
cd ~/chronicle-harness && git pull  # scripts/novaanime/export_enc.py
ls -l $MODELS/taew2_1.safetensors         # the decoder's weights: the encoder is in the same file
```

- **The sizes:** set `SHAPES` to the sizes your phone model makes. For the 1024 build:

  ```bash
  export SHAPES="512x512 384x672 672x384 768x768 576x1024 1024x576 1024x1024"
  ```

  For the first six-size build, leave out `1024x1024`. Extra sizes cost nothing but a little time; the app uses only
  those the model also has.
- **`$PY` needs:** torch, safetensors, numpy, onnx, onnxruntime and pillow. The export Python from the first build
  has all but perhaps `onnxruntime` and `pillow`: `$PY -m pip install onnxruntime pillow`.

## 1. Check the encoder against ComfyUI's

Use any picture of your own for the round trip (a PNG or JPEG):

```bash
cd ~/chronicle-harness
env PYTHONPATH= STAGE=check $PY -I scripts/novaanime/export_enc.py --taew $MODELS/taew2_1.safetensors \
    --comfyui $COMFYUI --picture /mnt/d/nova/some-picture.png
```

**What it should print:**

```
export form vs the time-parallel encoder: max difference 0.00e+00
export form vs ComfyUI's tiny Wan encoder: max difference …e-06 (anything under 1e-3 passes)
512x512: latent mean … std 0.7–0.9 · encode→decode 30–38 dB
768x768: …
```

- **It stops with "does not match":** do not go on. Send the output back.
- **The ComfyUI import fails** (`comfy.taesd.taehv`, `comfy.utils`): your ComfyUI is older than its tiny-video support.
  Run `git -C $COMFYUI pull`, or run the check without `--comfyui` (the first line is the important one), and say
  which in the report.
- **A round trip under 25 dB:** say so. The encoder still works, but the kept parts of a painted picture would look soft
  before the paste-back.

## 2. One ONNX per size

```bash
env PYTHONPATH= STAGE=shapes $PY -I scripts/novaanime/export_enc.py --taew $MODELS/taew2_1.safetensors \
    --out $WORK/onnx_ms/enc --shapes "$SHAPES"
```

- It prints one line per size, `<size>: lat (1, 16, H/8, W/8), onnxruntime vs torch …e-07`, then
  `exported encoder shapes`.
- The files are `$WORK/onnx_ms/enc/<size>/enc.onnx`: the layout `build_small_ms.sh` reads, as for `dec` and `guide`.
- Input `rgb` (1, 3, H, W) with values 0..1; output `lat` (1, 16, H/8, W/8). The phone's engine also takes the
  channels-last forms, if the converter chooses them.

## 3. Compile it for the 8 Elite

```bash
cd $B && SHAPES="$SHAPES" ./build_small_ms.sh enc
ls -l $WORK/qnn/ms/enc.bin
```

- It prints `enc: 3.xM`: all sizes in one file, as with `dec.bin`. fp16, like the decoder.
- **It fails:** the converter's log for each size is `$WORK/qnn/ms/small/enc/conv_<size>.log`, and the packer's is
  `$WORK/qnn/ms/small/enc/gen.log`. Send the last 30 lines of the one that failed.

## 4. To the phone

```bash
cp $WORK/qnn/ms/enc.bin /mnt/d/nova/enc.bin
```

On the phone (with the new APK):
1. Copy `enc.bin` to the phone, for example to Downloads.
2. Go to On-device models › Image and find your model's card (for example "My NovaAnime V3 1024"). Tap
   **"🖼 Add picture encoder (enc.bin)"** and pick the file.
3. A note says "… now starts from a picture (512 × 512, …)", listing the sizes it has. The button then reads
   "🖼 Picture encoder ✓".

The same `enc.bin` can be added to every Anima Turbo model on the phone. For later builds, put it in the folder before
`pack_for_phone.py`: it goes into the zip, and the model starts from a picture as soon as it is imported.

## 5. Try it

In the 🎨 Image Studio, with that model picked:
1. **Start from a picture.** Tap "🖼 Start from a picture" and pick one. "Use the picture" says **Start from it**.
   - Set "How much to change" to 0.5, write a prompt and press Generate.
   - Try 0.3 and 0.8 as well: low keeps the picture, high keeps little more than its layout.
2. **Paint a part.** Tap "🖌 Paint what to change", paint over one thing (the hair, the background), and Generate at
   about 0.85. Only that part should change, and the rest should stay exactly as it was.
3. **Follow the layout.** "Use the picture" › **Follow its layout only** is the guide picture from before, unchanged.

The chat's agent uses it too: `make_image` with `start_from` (and `mask_areas`) on this model starts from the picture.

## 6. What to report back

- Step 1's output (the three or four lines).
- Step 3's `enc:` line, or the failing log.
- From the phone:
  - the time line under a picture made from a start picture;
  - whether a painted picture kept the rest as it was;
  - any error text in full.
- **Known limits to look for:**
  - The encoder is the tiny one, so at a low change the picture may come back slightly softer. A painted picture's
    unpainted part is pasted back from the original pixels, so only the painted part can look different.
  - The edge of a painted part may show a seam. The paste-back is softened over 6 pixels outside the painted edge;
    tell me if one shows.
