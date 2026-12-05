# LoRA slots – a test build on your PC

**For:** the Claude session on the owner's PC (Windows, WSL2 Ubuntu 22.04) that built NovaAnime from
`docs/novaanime-npu-handoff.md` and `docs/novaanime-1024-rebuild-handoff.md`.

**What this is (decision 367):** LoRAs for the Turbo drawing model that the phone can switch on and off, without making
pictures that use none any slower. Each piece of the model gets a second graph next to the plain one, in the same file,
sharing its weights:

| graph | what it is |
| --- | --- |
| `s768x768` | the plain graph, as today |
| `l768x768` | the same, plus a "slot" on each of the 10 layers per block that LoRAs train (and the 6 modulation layers) |

A slot is two extra inputs, `a` (in × 32) and `b` (32 × out), added as `(x · a) · b` to the layer's output. The phone fills
them from a LoRA file; empty slots give exactly the plain picture. Pictures without a LoRA keep using `s768x768`.

**This test answers three questions** before any phone work is worth doing:
1. Does the export with slots match the model with the LoRA merged in? (`--check`, on the PC, in fp32)
2. Do the two graphs really share their weights? If they do, the file grows by a few MB; if not, it doubles.
3. Does the slot graph convert and build at all?

Only 768 × 768, Standard (8-bit). About 1–1½ hours, mostly unattended. Nothing on the phone changes yet.

## 0. Before you start

```bash
wsl -d Ubuntu-22.04
source ~/nova/env.sh          # QAIRT, MODELS, WORK, PY – as for the builds
echo "$MODELS | $WORK | $PY | $QNN_SDK_ROOT"; command -v qairt-converter
B=~/nova/anima-qnn-8elite/build/anima
cd ~/chronicle-harness && git pull  # or fetch the branch that has scripts/novaanime/build_lora_slots.sh
ls $MODELS/anima-turbo-v1.1.safetensors $MODELS/anima-lllite-any-test-like-v2.safetensors $WORK/testdata/rope_768x768.pt
df -h ~                       # about 25 GB free
```

`$MODELS/anima-turbo-v1.1.safetensors` must be the file the phone's build was made from (for NovaAnime, the merged
one). The export needs about 15 GB of memory, as the build's own.

## 1. Run it

```bash
SIZE=768x768 bash scripts/novaanime/build_lora_slots.sh 2>&1 | tee ~/nova/lora-slots.log
```

What it does:
1. **Export** (`export_lora_slots.py --check`): each piece twice, plain and with slots. Before exporting, it runs a random
   rank-8 LoRA through both the slot model and a copy with the LoRA merged in, and prints for each piece:
   - `empty slots vs plain` – must be exactly 0;
   - `slots vs merged` – must be under 1e-4;
   - `the LoRA changed it by` – must be over 1e-3, so the test LoRA really did something;
   - `N of N weights the same as the plain graph's` – the slot graph's weights renamed to the plain graph's names; the
     two numbers must be equal, or the pieces cannot share them.
   A failed check (`FAILED` on the line) stops the script before anything is exported.
2. **Convert** each graph to an 8-bit DLC, as the build does (`make_overrides.py … 8`, `qairt-converter`,
   `qairt-quantizer`).
3. **Build** each piece twice: both graphs in one weight-shared file (`both/`) and the plain graph alone (`plain/`).

It prints the sizes at the end. If it stops, the line before `FAILED` names the log to read. Run it again after a fix:
finished steps are skipped.

## 2. What to report back

Paste into the chat:
- the four `--check` blocks (one per piece);
- the last lines, with the sizes of `both/` and `plain/` per piece;
- the time each step took;
- any warning from the converter or the context builder about the inputs `a_*` / `b_*`.

**How to read the sizes:**
- `both` about 1–2 % larger than `plain`: the weights are shared. The phone support is worth building.
- `both` about twice `plain`: they are not. Stop there and send the logs (`$WORK/qnn/lora/768x768/work/p*/gen_both.log`);
  the names or the 8-bit settings differ between the two graphs.

Keep `$WORK/qnn/lora/768x768/both/` – the phone test uses those files. The `plain/` files and `work/` can go once
the sizes are noted.

## 3. Not part of this test

- Loading the slot graph on the phone, converting a LoRA file there, and the picker in the Studio – the next phase.
- Speed: whether the slot graph is slower than the plain one is measured on the phone with these files.
- Low memory (4-bit) and the other sizes.
- LoRAs of rank above 32 (they will be reduced on the phone) and LoRA parts for the text model (ignored).
