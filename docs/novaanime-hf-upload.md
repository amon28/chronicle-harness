# NovaAnime on Hugging Face – what to upload, and how

**For:** the Claude session on the owner's PC (WSL2). It built `~/nova/novaanime-v3-turbo-8elite-lora.zip` with
`docs/novaanime-share-handoff.md`. **The phone test passed and the owner said go.**

**Results from the phone** (12 GB, Snapdragon 8 Elite, two LoRAs at 1):
- 768 × 768: smooth, 25 s;
- 1024 × 1024: works, 124 s, but the phone lags while it draws (memory).

The model card now says this.

**Get the files:** `cd ~/chronicle-harness && git pull`. The card is
`scripts/novaanime/share/README.md`. It says:
- 8 Elite only;
- use 768 and smaller on 12 GB phones;
- the speed;
- how to build it yourself.

## 1. The folder (6 files, nothing else)

```bash
S=~/nova/share && rm -rf $S && mkdir -p $S
cp ~/nova/novaanime-v3-turbo-8elite-lora.zip $S/
cp ~/chronicle-harness/scripts/novaanime/share/README.md $S/README.md
cp ~/chronicle-harness/scripts/novaanime/share/NOTICE.txt $S/NOTICE
curl -fsSL -o $S/LICENSE.md https://huggingface.co/circlestone-labs/Anima/resolve/main/LICENSE.md
curl -fsSL -o $S/LICENSE-Apache-2.0.txt https://www.apache.org/licenses/LICENSE-2.0.txt
(cd $S && sha256sum novaanime-v3-turbo-8elite-lora.zip > SHA256SUMS)
ls -la $S
```

| file | what it is |
| --- | --- |
| `novaanime-v3-turbo-8elite-lora.zip` | the model (about 5 GB) |
| `README.md` | the model card: the page people see |
| `NOTICE` | the attribution notice and what was changed (the licence requires it) |
| `LICENSE.md` | the CircleStone Labs Non-Commercial License (the licence requires it) |
| `LICENSE-Apache-2.0.txt` | the licence of the Qwen and T5 parts |
| `SHA256SUMS` | the zip's checksum |

## 2. Check before uploading

Stop and tell the owner if any of these fails.

```bash
head -1 $S/LICENSE.md                  # CircleStone Labs Non-Commercial License v1.2 (or newer)
unzip -l $S/novaanime-v3-turbo-8elite-lora.zip
grep -n "512 × 512\|1024 × 1024\|8 Elite (SM8750) only\|12 GB" $S/README.md
grep -rn -i "$USER\|/home/\|/mnt/\|C:\\\\" $S/README.md $S/NOTICE || echo "no personal paths"
```

- **The zip holds only model files:**
  - `part0–3.bin`, `lora_slots.json`;
  - `text.bin`, `dec.bin`;
  - the word tables (`*_embed_*.raw`);
  - the two tokenizers;
  - whatever the packer adds itself.

  **No LoRA files** (no `.safetensors`), nothing of the owner's.
- **The sizes in `README.md`** match the packer's `sizes the app will offer:` line (seven sizes). Correct the card if
  not.
- **No personal paths or user names** in `README.md` or `NOTICE`.
- **The folder holds exactly the 6 files above.**

## 3. Sign in (the owner, not you)

- The owner types `hf auth login` in the WSL terminal themselves (`huggingface-cli login` on older versions), and
  pastes a **write** token from huggingface.co › Settings › Access Tokens.
- **Never ask for the token, never print it, never put it in a file or a command line.**
- If the owner would rather not sign in on the PC: they make the repository on huggingface.co ("New model") and add
  the 6 files under "Files" › "Add file" › "Upload files". Then skip to 5.

## 4. Upload (private first)

```bash
hf auth whoami                                        # the owner's account name
R=<account>/novaanime-v3-turbo-8elite-lora            # the owner may choose another name
hf repo create $R --repo-type model --private
hf upload $R ~/nova/share . --repo-type model
```

The older command names, `huggingface-cli repo create` and `huggingface-cli upload`, do the same.

## 5. The owner checks the page, then makes it public

On `https://huggingface.co/<account>/novaanime-v3-turbo-8elite-lora`:
- the card shows:
  - "unofficial";
  - **8 Elite only**;
  - the 12 GB / 768 advice;
  - the licence (`license: other`, linked to `LICENSE.md`);
  - the credits;
- the 6 files are there, and the zip's size is right;
- the page shows a content warning: the card is tagged `not-for-all-audiences`, because Nova Anime can draw adult
  pictures. Hugging Face asks for that tag on such models. Keep it.
- **A sample picture (optional):** only a safe-for-work one. Upload it to the repository and add
  `![sample](sample.png)` under the title in `README.md`.

**Then public:** Settings › Change repository visibility › Public. The owner does this.

## 6. Report back to the app side

- the repository's address;
- the zip's size in bytes (`stat -c %s ~/nova/share/novaanime-v3-turbo-8elite-lora.zip`);
- the SHA-256 from `SHA256SUMS`.

With those, the app can list the build as a download: the address, size and hash pinned, as it does for
sebekblessing's builds.

## 7. The files for the app's download list (after 6)

The app downloads a model file by file: each one is checked against its size and SHA-256, a broken download resumes
at that file, and the phone never needs room for a 5 GB zip plus its unpacked copy. So the repository also gets the
zip's files unpacked, in a folder `phone/`. The zip stays, for people who import it by hand.

```bash
P=~/nova/share-phone && rm -rf $P && mkdir -p $P
unzip -q ~/nova/share/novaanime-v3-turbo-8elite-lora.zip -d $P
ls -la $P/anima-turbo/                 # part0–3.bin, lora_slots.json, text.bin, dec.bin, the word tables, the tokenizers
(cd $P/anima-turbo && sha256sum * > ../phone-SHA256SUMS && cat ../phone-SHA256SUMS)
hf upload <account>/novaanime-v3-turbo-8elite-lora $P/anima-turbo phone --repo-type model
```

- Same files as in the zip, nothing added: check `ls` against the zip's `unzip -l`.
- **Report back:** the `phone-SHA256SUMS` lines, and the commit the upload made (`hf` prints it, or the repository's
  "Files" › history on huggingface.co).
- The app side reads the sizes and hashes from Hugging Face once the repository is public, and pins that commit.

## Not part of this

- **JANIMA's builds:** never uploaded. Its author does not allow derivatives.
- **The owner's LoRA files:** never uploaded.
- **Builds for other chips:** none. The card says how to make one.
