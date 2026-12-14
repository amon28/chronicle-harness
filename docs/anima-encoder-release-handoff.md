# Publishing the Anima Turbo picture encoder as a GitHub release

**For:** the agent that controls the owner's PC (Windows, with WSL2 Ubuntu 22.04, where the encoder was built).
**What to do:** create one GitHub release on the owner's public repository `amon28/chronicle-harness`, holding the
picture encoder (`enc.bin`, built in `docs/anima-start-picture-handoff.md`) and its licence. The Chronicle app
(decision 496) downloads it from there.

**Why it is done on the PC:** the Claude Code session that wrote the app may not create GitHub releases. That is a rule
of its environment; creating the release was refused there.

**What the app expects, exactly** (it downloads this address and checks the file's SHA-256):
- **Repository:** `amon28/chronicle-harness`
- **Tag:** `anima-encoder-v1`, made on `main`
- **File:** `anima-turbo-picture-encoder-8elite.bin`
  - 13,799,424 bytes
  - SHA-256 `2c868c2540d24ebcfb2b8829f1356724fd63a147b354df63f40dbb53199c9a0d`
- **Address:** `https://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/anima-turbo-picture-encoder-8elite.bin`

A different tag, a different file name or a different file means the app's download fails. Do not rename anything.

**Do not:**
- change the existing `latest` release, which holds the app's APK;
- push commits to the repository;
- mark this release as the latest.

## 1. Find the file and check it

In WSL:

```bash
mkdir -p ~/nova/enc-release && cd ~/nova/enc-release
# the encoder from the build (one of these is it)
cp ~/nova/work/qnn/ms/enc.bin anima-turbo-picture-encoder-8elite.bin 2>/dev/null || \
  cp /mnt/d/nova/enc.bin anima-turbo-picture-encoder-8elite.bin
ls -l anima-turbo-picture-encoder-8elite.bin       # 13799424 bytes
sha256sum anima-turbo-picture-encoder-8elite.bin   # must print 2c868c2540d24ebcfb2b8829f1356724fd63a147b354df63f40dbb53199c9a0d
```

**If the hash differs, stop and tell the owner.** It is not the file the app was set up for: perhaps the encoder was
built again. Upload nothing.

## 2. The licence and the release notes

Write these two files into `~/nova/enc-release` exactly as given.

**`LICENSE-taew2_1.txt`** (the encoder's MIT licence; it must go with the file):

```bash
cat > LICENSE-taew2_1.txt <<'LICENCE'
MIT License

Copyright (c) 2025 Ollin Boer Bohan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
LICENCE
```

**`notes.md`** (the release's description):

```bash
cat > notes.md <<'NOTES'
The picture encoder for Chronicle's Anima Turbo engine on the Snapdragon 8 Elite (Hexagon v79) NPU. With it, Anima Turbo models (Anima Turbo v1.1, NovaAnime and other Anima Turbo builds) can start from a picture (img2img) and redraw only a painted part (inpaint). Chronicle offers it as an optional download on any Anima Turbo model's card; one file serves every Anima Turbo model.

- **What it is:** the encoder half of Ollin Boer Bohan's tiny Wan 2.1 autoencoder (taew2_1, MIT licence, github.com/madebyollin/taehv), compiled with Qualcomm QAIRT 2.50.40 as a QNN context binary, fp16.
- **Sizes:** 512×512, 384×672, 672×384, 768×768, 576×1024, 1024×576, 1024×1024.
- **File:** `anima-turbo-picture-encoder-8elite.bin`, 13,799,424 bytes, SHA-256 `2c868c2540d24ebcfb2b8829f1356724fd63a147b354df63f40dbb53199c9a0d`.
- **Checked on the PC it was built on:** identical to ComfyUI's tiny Wan encoder (max difference 0); the NPU simulator agrees at correlation 0.9999994.
- **Build it yourself:** `docs/anima-start-picture.md` and `scripts/novaanime/export_enc.py`.
- **Licence:** taew2_1 is MIT (see `LICENSE-taew2_1.txt`). The Anima models it is used with have their own licences (CircleStone Labs Non-Commercial License).
NOTES
```

## 3. Create the release

**With the GitHub CLI** (in WSL or Windows):

```bash
gh auth status          # signed in as amon28, with access to amon28/chronicle-harness
gh release create anima-encoder-v1 \
  --repo amon28/chronicle-harness \
  --target main \
  --title "Anima Turbo picture encoder (8 Elite) v1" \
  --notes-file notes.md \
  --latest=false \
  anima-turbo-picture-encoder-8elite.bin LICENSE-taew2_1.txt
```

- **`gh` is not installed or not signed in:** ask the owner before signing in. Or use the web page below.
- **"tag already exists" or "release already exists":** stop and tell the owner. Do not delete or replace anything.

**Or in the browser** (the owner's own GitHub session):
1. Open https://github.com/amon28/chronicle-harness/releases/new
2. **Choose a tag:** type `anima-encoder-v1`, then pick "Create new tag on publish". Target: `main`.
3. **Release title:** `Anima Turbo picture encoder (8 Elite) v1`.
4. **Description:** paste the content of `notes.md`.
5. **Attach** `anima-turbo-picture-encoder-8elite.bin` and `LICENSE-taew2_1.txt` from `\\wsl$\Ubuntu-22.04\home\<user>\nova\enc-release\`.
6. **Untick "Set as the latest release".** Leave "Set as a pre-release" unticked.
7. **Publish release.**

## 4. Check it as the app will

```bash
cd /tmp && curl -fL -o check.bin \
  https://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/anima-turbo-picture-encoder-8elite.bin
sha256sum check.bin     # 2c868c2540d24ebcfb2b8829f1356724fd63a147b354df63f40dbb53199c9a0d
gh api repos/amon28/chronicle-harness/releases/latest --jq .tag_name   # must still print: latest (the APK's release)
rm -f check.bin
```

## 5. Report back to the owner

- the release's address;
- the `sha256sum` line from step 4;
- whether the `latest` release is still the APK's.

On the phone, with Chronicle 498389 or newer: go to On-device models › Image and tap **"⬇ Picture encoder · 13 MB"**
on an Anima Turbo model's card. Then try a start picture in the 🎨 Image Studio.
