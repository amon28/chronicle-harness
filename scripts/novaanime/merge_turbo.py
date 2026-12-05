#!/usr/bin/env python3
"""
Makes a Turbo version of an Anima fine-tune (NovaAnime and the like) for the app's Anima Turbo engine, which always
draws with CFG 1 in 4-8 steps (decision 352, docs/novaanime-npu-handoff.md).

    merged = fine-tune + alpha * (Anima Turbo v1.1 - the Anima the fine-tune was trained from)

"Add the difference": the fine-tune's changes are kept, and the step-distillation that makes Turbo work at CFG 1 in
few steps is added on top. It is an approximation - check the result in ComfyUI (8 steps, CFG 1, euler, simple,
shift 3) before spending hours compiling it.

usage: python3 -I merge_turbo.py --finetune novaanime_v3.safetensors --turbo anima-turbo-v1.1.safetensors \
           --base anima-base-v1.0.safetensors --out anima-turbo-v1.1.safetensors [--alpha 1.0]

The output is named for the build scripts, which read "anima-turbo-v1.1.safetensors" from their MODELS folder: write
it into a folder of its own, never over CircleStone's file. Needs: torch, safetensors (pip install torch safetensors).
It also says whether the prompt adapter (llm_adapter) differs from Anima Turbo's: if it does not, the prompt reader
(text.bin, t5_embed_f16.raw) of the 8 Elite build can be used as it is.
"""
import argparse
import os
import sys

PREFIXES = ("model.diffusion_model.", "diffusion_model.", "net.")


def canon(name):
    for p in PREFIXES:
        if name.startswith(p):
            return name[len(p):]
    return None  # a text encoder or VAE inside a full checkpoint: not the drawing model


def keys(f):
    out = {}
    for k in f.keys():
        c = canon(k)
        if c is not None:
            out[c] = k
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--finetune", required=True)
    ap.add_argument("--turbo", required=True)
    ap.add_argument("--base", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--alpha", type=float, default=1.0)
    a = ap.parse_args()
    try:
        import torch
        from safetensors import safe_open
        from safetensors.torch import save_file
    except ImportError:
        sys.exit("needs torch and safetensors: pip install torch safetensors")
    for p in (a.finetune, a.turbo, a.base):
        if not os.path.isfile(p):
            sys.exit(f"not found: {p}")
    if os.path.abspath(a.out) in {os.path.abspath(p) for p in (a.finetune, a.turbo, a.base)}:
        sys.exit("--out must be a new file, not one of the inputs")

    with safe_open(a.finetune, "pt") as ft, safe_open(a.turbo, "pt") as tu, safe_open(a.base, "pt") as ba:
        kf, kt, kb = keys(ft), keys(tu), keys(ba)
        if len(kt) != 685 or set(kt) != set(kb):
            sys.exit(f"--turbo and --base are not both Anima drawing models ({len(kt)} and {len(kb)} tensors; Anima has 685)")
        if set(kf) != set(kt):
            missing, extra = sorted(set(kt) - set(kf)), sorted(set(kf) - set(kt))
            sys.exit(f"--finetune is not an Anima fine-tune: {len(missing)} tensors missing (e.g. {missing[:3]}), {len(extra)} others (e.g. {extra[:3]})")
        out, moved, adapter_vs_turbo, adapter_vs_base = {}, 0.0, 0.0, 0.0
        for i, c in enumerate(sorted(kt)):
            f, t, b = ft.get_tensor(kf[c]).float(), tu.get_tensor(kt[c]).float(), ba.get_tensor(kb[c]).float()
            if f.shape != t.shape or t.shape != b.shape:
                sys.exit(f"{c}: shapes differ {tuple(f.shape)} {tuple(t.shape)} {tuple(b.shape)}")
            m = f + a.alpha * (t - b)
            moved = max(moved, (f - b).abs().max().item())
            if c.startswith("llm_adapter."):
                adapter_vs_turbo = max(adapter_vs_turbo, (m - t).abs().max().item())
                adapter_vs_base = max(adapter_vs_base, (f - b).abs().max().item())
            out["model.diffusion_model." + c] = m.to(torch.bfloat16).contiguous()
            if i % 100 == 0:
                print(f"  {i}/{len(kt)}", flush=True)
    if moved == 0:
        print("warning: the fine-tune is identical to --base: nothing of it would be kept")
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    save_file(out, a.out + ".tmp")
    os.replace(a.out + ".tmp", a.out)
    print(f"wrote {a.out} ({len(out)} tensors, alpha {a.alpha})")
    print(f"prompt adapter: fine-tune vs base differs by up to {adapter_vs_base:.3g}; merged vs Anima Turbo by up to {adapter_vs_turbo:.3g}")
    if adapter_vs_turbo < 1e-3:
        print("-> the prompt adapter is Anima Turbo's: the 8 Elite build's text.bin, t5_embed_f16.raw and qwen_embed_q8.raw can be used as they are")
    else:
        print("-> the prompt adapter changed: build the prompt reader (text.bin) and its tables from this file too (step 2 of the guide)")


if __name__ == "__main__":
    main()
