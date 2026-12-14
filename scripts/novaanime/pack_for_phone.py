#!/usr/bin/env python3
"""
Checks a finished Anima Turbo build for the app (decision 352, docs/novaanime-npu-handoff.md) and packs it into one zip
for Chronicle's "＋ Add a converted model (.zip)".

usage: python3 -I pack_for_phone.py <folder with the files> <out.zip>

The folder must hold: part0.bin part1.bin part2.bin part3.bin (the drawing model, every size inside), text.bin,
dec.bin, qwen_embed_q8.raw (or qwen_embed_f16.raw), t5_embed_f16.raw, qwen_tokenizer.json, t5_tokenizer.json.
Decision 369: pieces built with LoRA slots (scripts/novaanime/build_lora_slots.sh) also name l<W>x<H>; their
lora_slots.json, when it is in the folder, goes in too (the engine reads the build's residual scale from it).
Decision 493: enc.bin, the picture encoder, goes in when it is there (the model then starts from a picture).
Only standard-library Python.
"""
import os
import re
import sys
import zipfile

# the published build's six; a build of one's own may hold more (decision 357: 1024x1024, 896x1152, 1152x896)
SIX = ["512x512", "384x672", "672x384", "768x768", "576x1024", "1024x576"]
# a graph name standing alone: s<W>x<H>, as the app reads it at import (TurboSizes.java)
GRAPH = re.compile(rb"(?<![A-Za-z0-9_])s([0-9]{3,4})x([0-9]{3,4})(?![A-Za-z0-9_])")
SLOTS = re.compile(rb"(?<![A-Za-z0-9_])l([0-9]{3,4})x([0-9]{3,4})(?![A-Za-z0-9_])")
QWEN_ROWS, T5_ROWS, WIDTH = 151936, 32128, 1024
NEED = ["part0.bin", "part1.bin", "part2.bin", "part3.bin", "text.bin", "dec.bin", "t5_embed_f16.raw", "qwen_tokenizer.json", "t5_tokenizer.json"]


def has_text(path, words):
    """Which of these words are in the file (a context binary names its graphs and tensors in plain text)."""
    found, tail, want = set(), b"", [w.encode() for w in words]
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1 << 24)
            if not chunk:
                break
            data = tail + chunk
            for w in want:
                if w in data:
                    found.add(w.decode())
            tail = data[-64:]
    return found


def sizes_in(path, graph=GRAPH):
    """The picture sizes a context binary names as graphs (s768x768 -> "768x768"), as the app finds them."""
    found, tail = set(), b""
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1 << 24)
            data = tail + chunk
            for m in graph.finditer(data):
                # the tail's first 32 bytes were decided in the last read, with the byte before them (357 review)
                if tail and m.start() < 32:
                    continue
                w, h = int(m.group(1)), int(m.group(2))
                # a name running into the end of this read is taken with the next one (unless the file ends)
                if chunk and m.end() > len(data) - 16:
                    continue
                if 256 <= w <= 2048 and 256 <= h <= 2048 and w % 16 == 0 and h % 16 == 0:
                    found.add(f"{w}x{h}")
            if not chunk:
                break
            tail = data[-64:]
    return found


def area(s):
    w, h = s.split("x")
    return (int(w) * int(h), s)


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    d, out = sys.argv[1], sys.argv[2]
    bad = [f for f in NEED if not os.path.isfile(os.path.join(d, f)) or os.path.getsize(os.path.join(d, f)) == 0]
    q8, f16 = os.path.join(d, "qwen_embed_q8.raw"), os.path.join(d, "qwen_embed_f16.raw")
    q8ok = os.path.isfile(q8) and os.path.getsize(q8) == QWEN_ROWS * WIDTH + QWEN_ROWS * 4
    f16ok = os.path.isfile(f16) and os.path.getsize(f16) == QWEN_ROWS * WIDTH * 2
    # the engine takes the 8-bit table when it is the right size, else the fp16 one: only the one it will use goes in
    qwen = q8 if q8ok else f16
    if not q8ok and not f16ok:
        bad.append("qwen_embed_q8.raw or qwen_embed_f16.raw (" + ("wrong size" if os.path.isfile(q8) or os.path.isfile(f16) else "missing") + ")")
    elif os.path.isfile(q8) and not q8ok:
        print("note: qwen_embed_q8.raw is the wrong size - qwen_embed_f16.raw is packed instead")
    t5 = os.path.join(d, "t5_embed_f16.raw")
    if os.path.isfile(t5) and os.path.getsize(t5) != T5_ROWS * WIDTH * 2:
        bad.append("t5_embed_f16.raw (wrong size)")
    if bad:
        sys.exit("missing or wrong: " + ", ".join(bad))
    # the sizes: a graph s<W>x<H> in every drawing piece and in the decoder (the engine needs both for a picture)
    held = {f: sizes_in(os.path.join(d, f)) for f in ["part0.bin", "part1.bin", "part2.bin", "part3.bin", "dec.bin"]}
    every = set.intersection(*held.values())
    problems = []
    if not every:
        problems.append("no picture size is in all four drawing pieces and the decoder (graphs named s512x512 …)")
    for size in sorted(set.union(*held.values()) - every, key=area):
        lack = [f for f, got in held.items() if size not in got]
        problems.append(f"{size} is not in {', '.join(lack)} – the app will not offer it")
    # the tensors the engine passes, by name
    ports = {
        "part0.bin": ["x_out", "emb_out", "lora_out", "cemb"],
        "part1.bin": ["lora", "cemb", "x_out"],
        "part2.bin": ["lora", "cemb", "x_out"],
        "part3.bin": ["lora", "cemb"],
        "dec.bin": [],
        "text.bin": ["qwen_emb", "t5_emb", "src_bias", "tgt_bias", "keep"],
    }
    for f, want in ports.items():
        if not want:
            continue
        got = has_text(os.path.join(d, f), want)
        lack = [w for w in want if w not in got]
        if lack:
            problems.append(f"{f}: {', '.join(lack)} not found")
    if problems:
        print("warning – the app may refuse it:\n  " + "\n  ".join(problems))
        print("  (only the sizes in every piece and the decoder are offered; a missing tensor name is an error at the first picture)")
    sizes = sorted(every, key=area)
    print("sizes the app will offer: " + (", ".join(sizes) or "none"))
    slotted = set.intersection(*[sizes_in(os.path.join(d, f"part{k}.bin"), SLOTS) for k in range(4)]) & every
    print("sizes that take LoRAs: " + (", ".join(sorted(slotted, key=area)) or "none (built without LoRA slots)"))
    new = [x for x in sizes if x not in SIX]
    if new:
        print("  beyond the published six: " + ", ".join(new))
    files = NEED + [os.path.basename(qwen)]
    if slotted and os.path.isfile(os.path.join(d, "lora_slots.json")):
        files.append("lora_slots.json")
    elif slotted:
        print("note: no lora_slots.json here – the engine takes the build's usual scale (256)")
    # decision 493: the picture encoder (export_enc.py + build_small_ms.sh enc), when it is in the folder
    if os.path.isfile(os.path.join(d, "enc.bin")):
        enc = sizes_in(os.path.join(d, "enc.bin")) & every
        if enc:
            files.append("enc.bin")
            print("starts from a picture at: " + ", ".join(sorted(enc, key=area)))
            if every - enc:
                print("  not at: " + ", ".join(sorted(every - enc, key=area)) + " (the encoder lacks them)")
        else:
            print("note: enc.bin names none of these sizes - left out")
    else:
        print("starts from a picture: no (no enc.bin here - it can be added on the model's card later)")
    total = sum(os.path.getsize(os.path.join(d, f)) for f in files)
    tmp = out + ".tmp"
    # stored, not compressed: the files are already dense, and the phone unpacks it faster
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
        for f in files:
            z.write(os.path.join(d, f), "anima-turbo/" + f)
    os.replace(tmp, out)
    print(f"wrote {out}: {len(files)} files, {total / 1e9:.2f} GB")


if __name__ == "__main__":
    main()
