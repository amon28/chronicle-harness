# NovaAnime with LoRAs at every size – build it, then share it

**For:** the Claude session on the owner's PC (Windows, WSL2 Ubuntu 22.04). It built NovaAnime (`~/nova/work`,
`~/nova/phone-1024`) and its 768 LoRA slots (`~/nova/work/qnn/lora/768x768/both/`).

**First:** `cd ~/chronicle-harness && git pull` (for the new script `scripts/novaanime/build_lora_sizes.sh` and the
files in `scripts/novaanime/share/`).

## Why

- **Every size:** LoRAs work on the phone, but only at 768 × 768, the one size built with slots. The owner chose the
  full slot layout (decision 377), so this build puts it at **all seven sizes** of the 1024 rebuild. LoRAs will then
  work at every size the app offers, 1024 × 1024 and the tall and wide ones included.
- **Sharing:** the owner wants to share this build. Only **NovaAnime** can be shared:
  - **NovaAnime:** Crody allows derivatives on Civitai.
  - **JANIMA:** its Civitai settings do not allow derivatives, so **JANIMA's builds stay private.**
  - **The licence:** Anima's licence (CircleStone Labs Non-Commercial License v1.2) allows sharing a modified version
    for non-commercial use. It must come with the licence, its attribution notice and a statement of what was
    changed, and must not suggest it is official. The NOTICE and model card in `scripts/novaanime/share/` do that.

**Share nothing until step 3 has passed on the phone and the owner says go.**

## 0. Before you start

```bash
wsl -d Ubuntu-22.04
source ~/nova/env.sh                   # QAIRT, MODELS, WORK, PY – NovaAnime's own (not JANIMA's)
B=~/nova/anima-qnn-8elite/build/anima
cd ~/chronicle-harness && git pull
echo "$MODELS | $WORK"                 # must be NovaAnime's folders
for s in 512x512 384x672 672x384 768x768 576x1024 1024x576 1024x1024; do ls $WORK/testdata/rope_$s.pt; done
ls ~/nova/phone-1024/                  # text.bin, dec.bin (seven sizes), the word tables, the tokenizers
free -g; df -h ~
```

- **Disk:** about 80 GB free.
- **Memory:** the published build's note says a packing job with 15 graphs peaked at about **45 GB**. This one packs
  14 (7 plain and 7 with slots). If `free -g` shows less than about 48 GB of memory and swap together, give WSL more
  swap first: `swap=48GB` under `[wsl2]` in `%UserProfile%\.wslconfig`, then `wsl --shutdown`.
- **A missing `rope_<size>.pt`:** run `make_shapes.py` again, as in the first build.

## 1. Build (about 4–6 hours, mostly unattended)

```bash
cd ~/chronicle-harness
bash scripts/novaanime/build_lora_sizes.sh 2>&1 | tee ~/nova/lora-sizes.log
```

**What it does:**
1. **For each size:**
   - export both graphs, with `--check`: `empty slots vs plain` must be 0, and `slots vs merged` under 1e-4;
   - convert each to an 8-bit DLC, as the build does;
   - delete the ONNX files.

   The 768 DLCs from the earlier slot build are reused if `$WORK/qnn/lora/768x768/work/` is still there.
2. **Pack:** one weight-shared file per piece, with all 14 graphs, one piece at a time. The results go to
   `$WORK/qnn/lora/all/part0–3.bin` and `lora_slots.json`.

**If it stops:**
- A `FAILED` line names the log to read.
- Run it again after a fix: finished steps are skipped.
- If the packing runs out of memory, add swap (step 0) and run `STAGE=ctx bash scripts/novaanime/build_lora_sizes.sh`.

**Note from the log:** the `--check` lines for each size, each piece's size, and the times.

**How to read the sizes:** each piece should be about as large as the 1024 rebuild's (the weights are stored once)
plus a few tens of MB. Twice as large means the weights are not shared between the graphs. Stop there and send
`$WORK/qnn/lora/all/work/p0/gen_all.log`.

## 2. Pack it for the phone

```bash
T=~/nova/phone-lora && rm -rf $T && mkdir -p $T
cp ~/nova/phone-1024/{text.bin,dec.bin,t5_embed_f16.raw,qwen_tokenizer.json,t5_tokenizer.json} $T/
cp ~/nova/phone-1024/qwen_embed_q8.raw $T/ 2>/dev/null || cp ~/nova/phone-1024/qwen_embed_f16.raw $T/
cp $WORK/qnn/lora/all/{part0.bin,part1.bin,part2.bin,part3.bin,lora_slots.json} $T/
python3 -I scripts/novaanime/pack_for_phone.py $T ~/nova/novaanime-v3-turbo-8elite-lora.zip
cp ~/nova/novaanime-v3-turbo-8elite-lora.zip /mnt/d/nova/
```

It must say:
- `sizes the app will offer:` all seven;
- `sizes that take LoRAs:` the same seven.

## 3. The phone test (the owner)

1. Import the zip as `NovaAnime LoRA` (Image Studio › Models › Image › **＋ Add a converted model (.zip)**).
2. With one LoRA at 1, ER-SDE, 8 steps, CFG 1, and a fixed seed:
   - 1024 × 1024 (Square, the largest);
   - a portrait;
   - 768 × 768: this should match `Nova LoRA test` with the same seed;
   - one picture without a LoRA.
3. Report the line under each picture, and whether the LoRA shows at every size.

## 4. Share it (only after 3, and when the owner says go)

### 4a. The folder

```bash
S=~/nova/share && rm -rf $S && mkdir -p $S
cp ~/nova/novaanime-v3-turbo-8elite-lora.zip $S/
cp ~/chronicle-harness/scripts/novaanime/share/README.md $S/README.md
cp ~/chronicle-harness/scripts/novaanime/share/NOTICE.txt $S/NOTICE
curl -fsSL -o $S/LICENSE.md https://huggingface.co/circlestone-labs/Anima/resolve/main/LICENSE.md
curl -fsSL -o $S/LICENSE-Apache-2.0.txt https://www.apache.org/licenses/LICENSE-2.0.txt
head -1 $S/LICENSE.md                  # "CircleStone Labs Non-Commercial License v1.2" (or newer)
(cd $S && sha256sum novaanime-v3-turbo-8elite-lora.zip > SHA256SUMS)
unzip -l $S/novaanime-v3-turbo-8elite-lora.zip
ls -la $S
```

**Check before uploading:**
- the zip holds only the model files that `unzip -l` listed: no LoRA files, nothing of the owner's;
- the folder holds only these 6 files;
- `README.md` lists the sizes the packer reported in step 2. Correct it if they differ.

### 4b. Upload (the owner signs in, not you)

- **Signing in:** the owner signs in to Hugging Face in the WSL terminal themselves, by typing
  `hf auth login` (or `huggingface-cli login` on an older version). They paste a write token from their Hugging Face
  settings.
- **Never ask for the token, never print it,** and do not put it in a file or a command line.
- **If the owner would rather not sign in on the PC,** they can upload the 6 files on huggingface.co instead: "New
  model", then "Files", then "Add file".

```bash
hf auth whoami                         # the owner's account name
R=<account>/novaanime-v3-turbo-8elite  # the owner chooses the name
hf repo create $R --repo-type model --private
hf upload $R ~/nova/share . --repo-type model
```

- **Private first:** the owner checks the page (the model card, the licence, the files) on huggingface.co.
- **Then public:** they make it public themselves under Settings › Change visibility.
- **Older versions:** `huggingface-cli repo create` and `huggingface-cli upload` are the older names of the same
  commands.

## 5. What to report back

- the `--check` lines, the sizes and the times from step 1;
- the packer's two `sizes …` lines;
- the phone test's lines (from the owner);
- after 4: the repository's address and the zip's SHA-256 (from `SHA256SUMS`).

**With those, the app side can list the build as a download:** the address, size and hash pinned, as it does for
sebekblessing's builds.

## Clean-up afterwards

- **Can go once the zip is made:** `$WORK/qnn/lora/all/work/` (the DLCs) and `~/nova/phone-lora/`.
- **Keep:** `$WORK/qnn/lora/all/part*.bin` and the zip.
- **Can go:** the JANIMA variant builds (`~/nova/work-janima/qnn/lora/768x768-{nomods,nol1}/`, their `onnx_lora`
  folders, and the two variant zips). The owner chose the full layout.
