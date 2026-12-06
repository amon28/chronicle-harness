# LoRA slots – a cheaper layout (the PC side)

**For:** the Claude session on the owner's PC (Windows, WSL2 Ubuntu 22.04). It built NovaAnime's slot pieces from
`docs/lora-slots-handoff.md` (`~/nova/work/qnn/lora/768x768/both/`).

**First:** `git pull` (the build script has a new variant option).

## Why

LoRAs work on the phone (decisions 369–373). Filling the slots now takes seconds, and the app keeps them for next time.
What is left is the drawing itself: **the slot graph draws about 18 % slower than the plain graph**, whether it holds
one LoRA or two.

The phone's numbers (768 × 768, ER-SDE, 8 steps; the line under each picture now shows the NPU's own time):

| | drawing | in the NPU |
| --- | --- | --- |
| plain graph, CFG 3 (no LoRA, from before) | 29.0 s | – |
| slot graph, CFG 1, two LoRAs | 17.1 s | 16.8 s |
| slot graph, CFG 3, two LoRAs | 33.8 s | 33.5 s |

- The app's own work between the pieces is only about 2 % of the drawing.
- At CFG 1 the plain graph would draw in about 14.5 s, so the slots cost about 2.6 s a picture: 32 piece runs, about
  80 ms each.
- **The arithmetic cannot explain it.** A rank-32 slot adds about 3 % to a 2048 × 2048 layer's work. The cost must be
  something else. Two likely causes:
  - **Many small operations:** 16 slots in each of the 28 blocks means 448 pairs of thin matrix products (… × 32) and
    their adds. Each is a separate operation on the NPU, with its own overhead.
  - **Moving the slot inputs:** every run hands the NPU all of a piece's `a_*` and `b_*` inputs again (tens of MB in
    fp16). The phone side will test keeping them in memory the NPU shares (see "Meanwhile on the phone"), so this
    handoff does not change that.

**This handoff:** two variants of the slot layout, built the same way as today's. The phone compares their speed with
the current one. The app already supports both without an update: it reads the slots' rank and layers from the
graph.

| variant | what changes | what it costs |
| --- | --- | --- |
| `nomods` | no slots on the 6 modulation layers per block: 10 slots per block instead of 16 (280 pairs, not 448) | LoRAs that train those layers (diffusion-pipe's, like ANIFR) lose those parts; kohya's (both the owner's current ones) lose nothing |
| `r16` | every slot is rank 16, not 32: half the slot work and inputs | LoRAs above rank 16, and pairs whose ranks add up past 16, are reduced more on the phone |

If `nomods` is much faster than today, the cost is the number of operations, and fusing slots could be the next step.
For example, q, k and v could share one `a` (one product of 96 columns instead of three of 32). If `r16` is faster and
`nomods` is not, the cost is the size of the slots.

## 0. Before you start

```bash
wsl -d Ubuntu-22.04
source ~/nova/env.sh          # QAIRT, MODELS, WORK, PY – as for the builds
B=~/nova/anima-qnn-8elite/build/anima
cd ~/chronicle-harness && git pull
ls $MODELS/anima-turbo-v1.1.safetensors $MODELS/anima-lllite-any-test-like-v2.safetensors $WORK/testdata/rope_768x768.pt
ls ~/nova/lora-test/                  # the test model's folder from the last test (text.bin, dec.bin, …)
df -h ~                               # each variant needs about 25 GB while it builds
```

- `$MODELS/anima-turbo-v1.1.safetensors` must be the file the current slot build was made from (NovaAnime's merge).
- The export needs about 15 GB of memory, as before.
- If `~/nova/lora-test/` is gone, make it again as in step 1 of `docs/lora-slots-phone-test.md`. It only needs the
  files other than the four pieces and `lora_slots.json`.

## 1. Build the two variants

One after the other, not at the same time (memory). Each takes about 1–1½ hours, mostly unattended:

```bash
cd ~/chronicle-harness
VARIANT=nomods SLOT_ARGS="--no-mods" SIZE=768x768 bash scripts/novaanime/build_lora_slots.sh 2>&1 | tee ~/nova/lora-nomods.log
VARIANT=r16    SLOT_ARGS="--rank 16" SIZE=768x768 bash scripts/novaanime/build_lora_slots.sh 2>&1 | tee ~/nova/lora-r16.log
```

- Each writes `$WORK/qnn/lora/768x768-<variant>/both/` (part0–3.bin and lora_slots.json). Today's build in
  `768x768/` is not touched.
- The export's `--check` must pass, as before: `empty slots vs plain` exactly 0, `slots vs merged` under 1e-4, and
  all weights the same as the plain graph's. It stops on a `FAILED` line, and the line before it names the log.
- Run it again after a fix: finished steps are skipped.
- From each log, note the `slot inputs … MB in fp16` line per piece, the sizes at the end, and the time each step took.

## 2. Pack each one for the phone

```bash
for V in nomods r16; do
  T=~/nova/lora-$V && rm -rf $T && mkdir -p $T
  cp ~/nova/lora-test/{text.bin,dec.bin,t5_embed_f16.raw,qwen_tokenizer.json,t5_tokenizer.json} $T/
  cp ~/nova/lora-test/qwen_embed_q8.raw $T/ 2>/dev/null || cp ~/nova/lora-test/qwen_embed_f16.raw $T/
  cp $WORK/qnn/lora/768x768-$V/both/{part0.bin,part1.bin,part2.bin,part3.bin,lora_slots.json} $T/
  python3 -I scripts/novaanime/pack_for_phone.py $T ~/nova/nova-lora-$V.zip
done
```

Each must say `sizes that take LoRAs: 768x768`. Copy both zips (about 2.4 GB each) to the phone, as last time.

## 3. (Optional) Where the time goes, per operation

Only if the phone shows up in `adb devices` (Windows' `adb.exe` works from WSL), and only after 1 and 2:
- Profile one piece (part1) of today's build on the phone with the QAIRT SDK's own runner (`qnn-net-run` for
  aarch64-android with the HTP backend, `--retrieve_context`, detailed profiling).
- Run each graph, `s768x768` and `l768x768`, with zero-filled inputs of the right sizes.
- Read the per-operation times with `qnn-profile-viewer`.
- **What to report:** the total for each graph, and the 15 most expensive operations of the slot graph. Say whether
  the slot products and adds are many small items or a few large ones, and how long the graph takes to take in its
  inputs.
- Use the SDK's own documentation for the exact flags. If it does not work within about 30 minutes, skip it; the phone
  test below answers most of it.
- Push nothing to the phone except into `/data/local/tmp`, and delete it afterwards.

## 4. What to report back

Paste into the chat:
- for each variant: the `--check` lines, the `slot inputs … MB` lines, the sizes, and the times;
- any warning from the converter or the context builder about the `a_*` / `b_*` inputs;
- if step 3 ran: its totals and the top operations;
- which zips are ready, and where.

Keep both `768x768-<variant>/both/` folders until the phone test is done. `onnx_lora/768x768-<variant>/` and
`qnn/lora/768x768-<variant>/work/` can go once the zips are made.

## The phone test (for the owner, afterwards)

1. Import each zip in Image Studio › Models › Image › **＋ Add a converted model (.zip)**, as `Nova LoRA nomods` and
   `Nova LoRA r16`.
2. With each of the three (`Nova LoRA test`, `nomods`, `r16`):
   - one prompt, seed 123, Square 768, ER-SDE, 8 steps, CFG 1;
   - the same kohya LoRA at 1 (BunnySlop), two pictures;
   - then no LoRA, one picture.
3. Report the line under each picture (`drawing … s, NPU … s`), and whether `r16`'s picture with the LoRA looks
   different from the others.

**How to read it:** the drawing with the LoRA against the drawing without it, for each model. That is what the slots
cost in each layout.

## Meanwhile on the phone

- The app side can keep the slot inputs in memory the NPU shares, registered once, instead of handing them over on
  every run. That needs no new build.
- Whether it helps shows in the same numbers. It can be tried with today's build while this one runs.

## Not part of this

- Other sizes, and the Low memory (4-bit) version: built once a layout is chosen.
- Fused slots (q, k, v sharing one `a`): only if `nomods` shows the number of operations is the cost. That needs a
  change in the phone's fill too.

## Round 2 (after the profile, decision 376)

The profile (step 3) answered the main question. Its summary:

- **Moving the slot inputs costs nothing.** Shared memory on the phone would not help, so the phone side is not doing it.
- **The extra 13 % of NPU cycles** (+21 % in time) is in three places:
  - the slot adds, about 38 %;
  - **the slot on `mlp.layer1`**, about a third: it splits the layer's product from the activation after it, which the
    plain graph fuses into one operation;
  - the slot products, the smallest part.
- The modulation slots are almost free in cycles. `r16` would only halve the products, so **`r16` is dropped.**
  `nomods` stays optional, only to test whether the remaining 8 % (time beyond the cycles) is the number of operations.

**The next layout to try is `nol1`: no slot on `mlp.layer1`.** There is no way to keep that layer's LoRA change
without splitting the fusion. The add has to sit between the product and the activation. So the question is how much
of a real LoRA's effect is lost without it.

### 2a. Measure it first (no build, about 30 minutes)

The export can now merge a real LoRA file into each piece in fp32, once on every layer and once on only the layers a
layout has slots for. It prints how much of the LoRA's change the slots keep. Copy two or three of the owner's LoRAs
from the phone first, for example to `~/nova/loras/`: BunnySlop, glass_mf and the Remielle one (kohya, rank 32 or
less).

```bash
cd ~/chronicle-harness && git pull   # the export has --skip and --lora
L=~/nova/loras
for SK in "" "mlp1"; do
  $PYX -I scripts/novaanime/export_lora_slots.py --build "$B" --model "$MODELS/anima-turbo-v1.1.safetensors" \
    --ll "$MODELS/anima-lllite-any-test-like-v2.safetensors" --work "$WORK" --size 768x768 --out /tmp/lora-measure \
    --no-export --skip "$SK" --lora $L/<bunnyslop>.safetensors --lora $L/<glass>.safetensors --lora $L/<remielle>.safetensors \
    2>&1 | grep "keep" | tee -a ~/nova/lora-keep-${SK:-all}.log
done
```

(`$PYX` comes from the build's `common/settings.sh`, as in `build_lora_slots.sh`; source it first, or use `$PY`.)

- With no skip, every line must say **100.0 %**: the check of the measurement itself.
- With `mlp1` skipped, it says how much each piece keeps of each LoRA.
- Report the lines from both runs.

### 2b. Build `nol1` (about 1–1½ hours)

Build it whatever 2a shows, unless 2a keeps under about 70 % in every piece:

```bash
VARIANT=nol1 SLOT_ARGS="--skip mlp1" SIZE=768x768 bash scripts/novaanime/build_lora_slots.sh 2>&1 | tee ~/nova/lora-nol1.log
```

Then pack it as in step 2, with `V=nol1`. If adb still reaches the phone, profile part1 of `nol1` as in step 3. Its
cycles against today's slot graph show how much of the extra is gone.

Optional, after that: `nomods`, as in step 1, only if `nol1` leaves a clear gap between time and cycles.

### 2c. The phone test

As in "The phone test" above, with `Nova LoRA test` and `Nova LoRA nol1`:
- the same seed and the same LoRA;
- report the drawing times, and **put the two pictures side by side**.

The line under the `nol1` picture will say how many of the LoRA's layers have no slot in this build.

**Note on the profile's absolute times:** `qnn-net-run` took about 2 s per piece run, against about 0.5 s in the app.
That is probably its own performance settings. Only its ratios are used here.

