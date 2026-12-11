# LoRA slots – the phone test

**For:** the owner, with the PC session that ran `docs/lora-slots-handoff.md`, and the phone.

**Where things stand (decisions 367 and 369):**
- The PC built NovaAnime's four drawing pieces at 768 × 768 with both graphs: the plain one and the one with LoRA
  slots. They share their weights (`~/nova/work/qnn/lora/768x768/both/`).
- The app can now:
  - keep LoRA files on the phone;
  - pick up to four in the Image Studio, each at a strength;
  - run them through the slot graph.
  Pictures without a LoRA keep using the plain graph.
- **Untested:** whether the phone runs the slot graph, how fast, and whether pictures with a LoRA look right.

## 1. On the PC: a test model with the slot pieces

A copy of NovaAnime's phone folder, with the four drawing pieces swapped for the ones with both graphs:

```bash
wsl -d Ubuntu-22.04
cd ~/chronicle-harness && git pull  # the packer that knows LoRA sizes
T=~/nova/lora-test && rm -rf $T && mkdir -p $T
cp ~/nova/phone/{text.bin,dec.bin,t5_embed_f16.raw,qwen_tokenizer.json,t5_tokenizer.json} $T/
cp ~/nova/phone/qwen_embed_q8.raw $T/ 2>/dev/null || cp ~/nova/phone/qwen_embed_f16.raw $T/
cp ~/nova/work/qnn/lora/768x768/both/{part0.bin,part1.bin,part2.bin,part3.bin,lora_slots.json} $T/
python3 -I scripts/novaanime/pack_for_phone.py $T ~/nova/nova-lora-test.zip
```

The packer must say:
- `sizes the app will offer: 768x768` (the test pieces hold only that size);
- `sizes that take LoRAs: 768x768`.

Copy `nova-lora-test.zip` (about 2.4 GB) to the phone, for example to `D:\nova\` and then over USB.

Use the decoder and prompt files of the build the phone runs now (`~/nova/phone`, or the 1024 rebuild's folder). The
decoder only needs a `768x768` graph, which all of them have.

## 2. On the phone: import it and add a LoRA

1. Install the APK sent with this file.
2. Go to Image Studio › Models › Image › **＋ Add a converted model (.zip)**, name it `Nova LoRA test`, and pick the zip.
3. Get one or two LoRAs made for Anima, as `.safetensors` (Civitai or Hugging Face). Ones known to load:
   - kohya's format, such as nokolora's `ff14-wuklamat` (rank 8);
   - diffusion-pipe's, such as BobinaCouncil (rank 32).
4. In the Studio, pick `Nova LoRA test`, Square, Larger (768). Under **🧩 LoRAs**:
   - tap **＋ Add a LoRA**, then **＋ Add a LoRA file**, and pick it;
   - the list shows its rank and how many layers it changes, and it is put in use at strength 1.

## 3. What to try

Use one prompt and one fixed seed (e.g. 42) for every picture, with Euler at 8 steps and CFG 1:

| # | LoRAs | what it shows |
| --- | --- | --- |
| 1 | none | the plain graph: the time to beat |
| 2 | the LoRA at 1 | the slot graph: loading it, filling the slots, drawing |
| 3 | the same again | drawing only: the slots are kept |
| 4 | the LoRA at 0.5 | the slots filled again (a new strength) |
| 5 | none again | back to the plain graph |
| 6 | two LoRAs at 0.8 each | ranks side by side (or fitted into 32) |

Use the LoRA's trigger words in the prompt for 2–6.

## 4. What to report

For each picture, the line under it:
- `loading … · drawing …`, and `LoRA name 1 (N layers …)`.
- Pictures 2 and 3: **drawing** against picture 1 is the cost of the slot graph. **Loading** in picture 2 is switching
  graphs plus filling the slots.

Also report:
- **The pictures, 1 next to 2:** does the LoRA show (the character, the style), and does it look clean, not noisy
  or burnt?
- **Errors:** any error, word for word, and the engine log if a picture fails: Models › Image › Downloads and upkeep ›
  **🧾 Logs**.
- **Memory:** whether the app or the engine was closed while drawing with a LoRA. The slot graph needs about 60 MB
  more per piece.

## 5. Not covered yet

- Sizes other than 768 × 768, and the Low memory (4-bit) version. The PC builds those once this test shows the slots
  are worth it.
- LoRAs for the prompt reader: those parts are left out and counted under "skipped".
- DoRA, LoHa and LoKr files are refused.
