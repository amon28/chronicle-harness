"""Anima Turbo with LoRA slots (decision 367): one picture size of the drawing model as ONNX, twice per piece –

  plain   the graph as it is built today (graph name s<size> once converted)
  slots   the same graph with a LoRA "slot" added to each layer a LoRA trains (graph name l<size>): every slot is a
          pair of graph inputs, a (blocks, in, R) and b (blocks, R, out), and the layer's output gets (x @ a) @ b.
          With a and b zero it is the plain graph; filled from a LoRA file it is the model with that LoRA, at the
          strength the phone chose, without a new build.

Both are exported from the same weights, and every weight of the slots graph gets the name the plain graph gave it,
so a context built with both graphs and weight sharing stores the weights once.

This is our own code. It imports the published build's model module (sebekblessing/anima-qnn-8elite,
build/anima/anima_qnn.py, which has no licence, so it is not copied here) from the folder given with --build, as the
build's own export does. It needs PyTorch, onnx, safetensors and numpy; not ComfyUI.

  python -I export_lora_slots.py --build ~/nova/anima-qnn-8elite/build/anima \\
      --model $MODELS/anima-turbo-v1.1.safetensors --ll $MODELS/anima-lllite-any-test-like-v2.safetensors \\
      --work $WORK --size 768x768 --out $WORK/onnx_lora/768x768 --check

--check first runs each piece in fp32: the slots graph with empty slots must give the plain graph's numbers, and with
a random LoRA the numbers of the weights with that LoRA merged in. Nothing is exported when a check fails.

The slot layout (what the phone fills) is SLOT_SPEC below; lora_to_slots() is the reference conversion from a LoRA
file's tensors, which the phone's own conversion must match.
"""
import argparse
import hashlib
import importlib
import json
import math
import os
import sys

import numpy as np
import torch
import torch.nn as nn

# The layers a LoRA trains in each block, as kohya's networks.lora_anima and diffusion-pipe name them, and where they
# are in the build's Block. "writer": the layer writes into the residual stream, whose weights the build divides by
# its scale s (so the LoRA's change is divided by s too).
TARGETS = [
    ("sa_q", "self_attn.q_proj", False),
    ("sa_k", "self_attn.k_proj", False),
    ("sa_v", "self_attn.v_proj", False),
    ("sa_o", "self_attn.output_proj", True),
    ("ca_q", "cross_attn.q_proj", False),
    ("ca_k", "cross_attn.k_proj", False),
    ("ca_v", "cross_attn.v_proj", False),
    ("ca_o", "cross_attn.output_proj", True),
    ("mlp1", "layer1", False),
    ("mlp2", "layer2", True),
]
# diffusion-pipe also trains the small modulation layers (adaln_modulation_<x>.1 and .2); kohya's LoRAs do not
MOD_TARGETS = [
    ("msa1", "mod_sa.l1", False),
    ("msa2", "mod_sa.l2", False),
    ("mca1", "mod_ca.l1", False),
    ("mca2", "mod_ca.l2", False),
    ("mml1", "mod_mlp.l1", False),
    ("mml2", "mod_mlp.l2", False),
]
# where each target is in a LoRA file: kohya (lora_unet_blocks_<i>_<name>) and diffusion-pipe / PEFT
# (diffusion_model.blocks.<i>.<path>)
KOHYA = {"sa_q": "self_attn_q_proj", "sa_k": "self_attn_k_proj", "sa_v": "self_attn_v_proj", "sa_o": "self_attn_output_proj",
         "ca_q": "cross_attn_q_proj", "ca_k": "cross_attn_k_proj", "ca_v": "cross_attn_v_proj", "ca_o": "cross_attn_output_proj",
         "mlp1": "mlp_layer1", "mlp2": "mlp_layer2", "msa1": "adaln_modulation_self_attn_1", "msa2": "adaln_modulation_self_attn_2",
         "mca1": "adaln_modulation_cross_attn_1", "mca2": "adaln_modulation_cross_attn_2", "mml1": "adaln_modulation_mlp_1",
         "mml2": "adaln_modulation_mlp_2"}
PEFT = {"sa_q": "self_attn.q_proj", "sa_k": "self_attn.k_proj", "sa_v": "self_attn.v_proj", "sa_o": "self_attn.output_proj",
        "ca_q": "cross_attn.q_proj", "ca_k": "cross_attn.k_proj", "ca_v": "cross_attn.v_proj", "ca_o": "cross_attn.output_proj",
        "mlp1": "mlp.layer1", "mlp2": "mlp.layer2", "msa1": "adaln_modulation_self_attn.1", "msa2": "adaln_modulation_self_attn.2",
        "mca1": "adaln_modulation_cross_attn.1", "mca2": "adaln_modulation_cross_attn.2", "mml1": "adaln_modulation_mlp.1",
        "mml2": "adaln_modulation_mlp.2"}


def module_at(block, path):
    m = block
    for p in path.split("."):
        m = getattr(m, p)
    return m


def slot_spec(A, part, rank, mods, skip=()):
    """[(name, path, writer, in, out)] for this piece, in input order (decision 376: without the targets in skip)."""
    out = []
    for name, path, writer in TARGETS + (MOD_TARGETS if mods else []):
        if name in skip:
            continue
        w = module_at(part.blocks[0], path).weight
        out.append((name, path, writer, w.shape[1], w.shape[0]))
    return out


class Slotted(nn.Module):
    """A piece with a LoRA slot on each target layer: forward(*the piece's inputs, *a_t, *b_t)."""

    def __init__(self, part, spec, n_base):
        super().__init__()
        self.p, self.spec, self.n_base, self.cur = part, spec, n_base, None
        for j, b in enumerate(part.blocks):
            for name, path, _w, _i, _o in spec:
                module_at(b, path).register_forward_hook(self._hook(j, name))

    def _hook(self, j, name):
        def h(_m, inp, out):
            if self.cur is None:
                return out
            a, b = self.cur[name]
            return out + (inp[0] @ a[j]) @ b[j]
        return h

    def forward(self, *a):
        base, slots = a[:self.n_base], a[self.n_base:]
        k = len(self.spec)
        self.cur = {s[0]: (slots[i], slots[k + i]) for i, s in enumerate(self.spec)} if slots else None
        try:
            if self.p.first:
                x, emb, ctx = base[:3]
                return self.p(x, emb, None, ctx, *base[3:])
            return self.p(*base)
        finally:
            self.cur = None


def lora_to_slots(tensors, block_range, spec, rank, s, strength=1.0):
    """
    The reference conversion (the phone's must match): a LoRA file's tensors -> {name: (a, b)} for one piece, numpy
    float32, a (blocks, in, rank) and b (blocks, rank, out). For each block and target: down (r, in), up (out, r) and
    alpha (default r); the change is up @ down * strength * alpha / r, divided by s for a writer. a = down^T padded
    with zero columns to rank, b = (up * scale)^T padded with zero rows. A LoRA of more than `rank` is refused here
    (the phone reduces it). Also returns which targets were found.
    """
    lo, hi = block_range
    found = set()
    out = {}
    for name, _path, writer, din, dout in spec:
        a = np.zeros((hi - lo, din, rank), np.float32)
        b = np.zeros((hi - lo, rank, dout), np.float32)
        for j, i in enumerate(range(lo, hi)):
            for down_k, up_k, alpha_k in (
                (f"lora_unet_blocks_{i}_{KOHYA[name]}.lora_down.weight", f"lora_unet_blocks_{i}_{KOHYA[name]}.lora_up.weight", f"lora_unet_blocks_{i}_{KOHYA[name]}.alpha"),
                (f"diffusion_model.blocks.{i}.{PEFT[name]}.lora_A.weight", f"diffusion_model.blocks.{i}.{PEFT[name]}.lora_B.weight", f"diffusion_model.blocks.{i}.{PEFT[name]}.alpha"),
            ):
                if down_k not in tensors:
                    continue
                down, up = np.asarray(tensors[down_k], np.float32), np.asarray(tensors[up_k], np.float32)
                r = down.shape[0]
                if r > rank:
                    raise ValueError(f"{down_k}: rank {r} is more than the slots' {rank}")
                alpha = float(np.asarray(tensors[alpha_k])) if alpha_k in tensors else float(r)
                scale = strength * alpha / r / (s if writer else 1.0)
                a[j, :, :r] = down.T
                b[j, :r, :] = (up * scale).T
                found.add(name)
                break
        out[name] = (a, b)
    return out, found


def lora_pair(tensors, i, name):
    """(down, up, alpha) of a LoRA file's target in block i, kohya's or diffusion-pipe's names, or None."""
    for down_k, up_k, alpha_k in (
        (f"lora_unet_blocks_{i}_{KOHYA[name]}.lora_down.weight", f"lora_unet_blocks_{i}_{KOHYA[name]}.lora_up.weight", f"lora_unet_blocks_{i}_{KOHYA[name]}.alpha"),
        (f"diffusion_model.blocks.{i}.{PEFT[name]}.lora_A.weight", f"diffusion_model.blocks.{i}.{PEFT[name]}.lora_B.weight", f"diffusion_model.blocks.{i}.{PEFT[name]}.alpha"),
    ):
        if down_k in tensors and up_k in tensors:
            down, up = tensors[down_k].float(), tensors[up_k].float()
            alpha = float(tensors[alpha_k]) if alpha_k in tensors else float(down.shape[0])
            return down, up, alpha
    return None


def merged_real(load, tensors, block_range, s, keep):
    """Decision 376: the piece with a real LoRA file merged in, only on the targets in keep (all it has if keep is None)."""
    m = load()
    for name, path, writer in TARGETS + MOD_TARGETS:
        if keep is not None and name not in keep:
            continue
        for j, i in enumerate(range(*block_range)):
            pr = lora_pair(tensors, i, name)
            if pr is None:
                continue
            down, up, alpha = pr
            lin = module_at(m.blocks[j], path)
            lin.weight.data += (up @ down) * (alpha / down.shape[0]) / (s if writer else 1.0)
    return m


def random_lora(spec, block_range, r, gen):
    t = {}
    for name, _p, _w, din, dout in spec:
        for i in range(*block_range):
            k = f"lora_unet_blocks_{i}_{KOHYA[name]}"
            t[k + ".lora_down.weight"] = torch.randn(r, din, generator=gen).numpy() * 0.05
            t[k + ".lora_up.weight"] = torch.randn(dout, r, generator=gen).numpy() * 0.05
            t[k + ".alpha"] = np.float32(r / 2)
    return t


def merged_copy(part, spec, lora, block_range, s, load):
    """The piece with the LoRA merged into its weights (what the slots must reproduce)."""
    m = load()
    for name, path, writer, _i, _o in spec:
        for j, i in enumerate(range(*block_range)):
            k = f"lora_unet_blocks_{i}_{KOHYA[name]}"
            down, up = torch.from_numpy(lora[k + ".lora_down.weight"]), torch.from_numpy(lora[k + ".lora_up.weight"])
            alpha = float(lora[k + ".alpha"])
            lin = module_at(m.blocks[j], path)
            lin.weight.data += (up @ down) * (alpha / down.shape[0]) / (s if writer else 1.0)
    return m


def align_names(plain_path, slots_path):
    """Give every weight of the slots graph the name the same weight has in the plain graph."""
    import onnx
    from onnx import numpy_helper

    def key(t):
        a = numpy_helper.to_array(t)
        return hashlib.sha256(a.tobytes() + str(a.shape).encode() + str(a.dtype).encode()).hexdigest()

    p = onnx.load(plain_path, load_external_data=True)
    names = {}
    for t in p.graph.initializer:
        names.setdefault(key(t), t.name)
    del p
    m = onnx.load(slots_path, load_external_data=True)
    rename = {}
    taken = {t.name for t in m.graph.initializer}
    for t in m.graph.initializer:
        want = names.get(key(t))
        if want and want != t.name and want not in taken:
            rename[t.name] = want
    for t in m.graph.initializer:
        if t.name in rename:
            t.name = rename[t.name]
    for n in m.graph.node:
        for i, x in enumerate(n.input):
            if x in rename:
                n.input[i] = rename[x]
    shared = sum(1 for t in m.graph.initializer if key(t) in names)
    d = os.path.dirname(slots_path)
    base = os.path.basename(slots_path)
    for f in os.listdir(d):  # the old external data goes; it is written again under one file
        if f != base and not f.endswith(".onnx") and not f.startswith("in_") and not f.startswith("ref_"):
            os.remove(os.path.join(d, f))
    onnx.save(m, slots_path, save_as_external_data=True, all_tensors_to_one_file=True, location=base + ".data")
    return len(rename), shared, len(m.graph.initializer)


# Anima 2.9B (JANIMA): 12 blocks added to Anima's 28, at 2, 5, 8, 11, 14, 17, 21, 24, 27, 30, 33, 36; old block j is OLD2NEW[j]
OLD2NEW = [0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 19, 20, 22, 23, 25, 26, 28, 29, 31, 32, 34, 35, 37, 38, 39]


def lora_block_map(arg, nblocks):
    """The map for lora_slots.json, or None for a 28-block build."""
    if arg == "auto":
        return OLD2NEW if nblocks == 40 else None
    m = [int(x) for x in arg.replace(",", " ").split()]
    if not m:
        return None
    if len(m) != 28 or any(b < 0 or b >= nblocks for b in m) or m != sorted(set(m)):
        sys.exit(f"--lora-block-map: 28 rising block numbers below {nblocks} are needed")
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", required=True, help="the published build's anima folder (has anima_qnn.py)")
    ap.add_argument("--model", required=True, help="the drawing model (the Turbo merge), .safetensors")
    ap.add_argument("--ll", default="", help="the guide reader's add-on file, as the build uses it")
    ap.add_argument("--work", required=True, help="the build's WORK folder (testdata/rope_<size>.pt from make_shapes.py)")
    ap.add_argument("--size", default="768x768")
    ap.add_argument("--out", required=True)
    ap.add_argument("--rank", type=int, default=32)
    ap.add_argument("--no-mods", action="store_true", help="no slots on the modulation layers")
    ap.add_argument("--skip", default="", help="decision 376: targets with no slot, e.g. 'mlp1' (names as in TARGETS)")
    ap.add_argument("--lora", action="append", default=[], help="decision 376: a real LoRA file; prints how much of its change the slots keep (repeatable)")
    ap.add_argument("--cuts", default="0 7 14 21 28")
    ap.add_argument("--lora-block-map", default="auto",
                    help="decision 554: where each of a 28-block LoRA's blocks is in a model with more blocks, as numbers; "
                         "'auto': Anima 2.9B's (OLD2NEW) when the cuts end at 40, none at 28; '' for none")
    ap.add_argument("--parts", default="0 1 2 3")
    ap.add_argument("--s", type=float, default=256.0)
    ap.add_argument("--prompt-rows", type=int, default=256, help="as the build's SLOTS (cross-attention prompt rows)")
    ap.add_argument("--gate", default="ogx")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--no-export", action="store_true", help="only the checks")
    args = ap.parse_args()
    skip = set(args.skip.replace(",", " ").split())
    known = {n for n, _p, _w in TARGETS + MOD_TARGETS}
    if skip - known:
        sys.exit(f"--skip: unknown targets {sorted(skip - known)} (known: {sorted(known)})")

    sys.path[:0] = [args.build, os.path.join(args.build, "..", "common")]
    A = importlib.import_module("anima_qnn")
    A.OPT["gate"] = args.gate
    from safetensors.torch import load_file

    torch.manual_seed(0)
    sd = load_file(args.model)
    lsd = load_file(args.ll) if args.ll else None
    rope = torch.load(f"{args.work}/testdata/rope_{args.size}.pt")
    hp, wp = rope["hp"], rope["wp"]
    A.L = hp * wp
    x = torch.randn(1, A.L, 68)
    emb = A.sinusoid(0.6)
    tf = f"{args.work}/testset/101.pt"
    ctx = torch.load(tf)["ctx"] if os.path.exists(tf) else torch.randn(1, 512, A.CTX_D) * 0.5
    if args.prompt_rows:
        A.OPT["slots"], A.OPT["slot_bias"] = args.prompt_rows, True
        ctx = ctx[:, :args.prompt_rows].contiguous()
    extra, extra_names = (), []
    if lsd is not None:
        cdim = lsd["lllite_conditioning1.proj.weight"].shape[0]
        extra = (torch.randn(1, A.L, cdim, generator=torch.Generator().manual_seed(3)), torch.zeros(1, 1))
        extra_names = ["cemb", "st"]
    cuts = [int(c) for c in args.cuts.split()]
    todo = [int(k) for k in args.parts.split()]
    os.makedirs(args.out, exist_ok=True)
    report = {"size": args.size, "rank": args.rank, "s": args.s, "mods": not args.no_mods, "skip": sorted(skip), "parts": []}
    # decision 554: the model's blocks, and for one grown from Anima's 28 where a 28-block LoRA's blocks go (the engine,
    # lora.cpp, puts them there; a build without these is a 28-block build, as before)
    report["nblocks"] = cuts[-1]
    block_map = lora_block_map(args.lora_block_map, cuts[-1])
    if block_map:
        report["lora_block_map"] = block_map
    real = [(os.path.basename(f), load_file(f)) for f in args.lora]
    lora_in = None
    for k, (lo, hi) in enumerate(zip(cuts, cuts[1:])):
        def load():
            p = A.load_part(A.Part(lo, hi, rope["P"], rope["Q"], args.s).eval(), sd)
            if lsd is not None:
                A.load_lllite(p, lsd)
            return p
        part = load()
        first, last = part.first, part.last
        spec = slot_spec(A, part, args.rank, not args.no_mods, skip)
        if first:
            base_args, names_in = (x, emb, ctx, *extra), ["x", "emb", "ctx"] + extra_names
            names_out = ["x_out", "emb_out", "lora_out"]
        else:
            base_args, names_in = (x, emb, lora_in, ctx, *extra), ["x", "emb", "lora", "ctx"] + extra_names
            names_out = ["out"] if last else ["x_out"]
        w = Slotted(part, spec, len(base_args)).eval()
        zeros = [torch.zeros(hi - lo, din, args.rank) for _n, _p, _w, din, _o in spec] + [torch.zeros(hi - lo, args.rank, dout) for _n, _p, _w, _i, dout in spec]
        with torch.no_grad():
            plain = w(*base_args)
        plain = plain if isinstance(plain, tuple) else (plain,)
        if args.check:
            with torch.no_grad():
                empty = w(*base_args, *zeros)
            empty = empty if isinstance(empty, tuple) else (empty,)
            d0 = max((a - b).abs().max().item() for a, b in zip(plain, empty))
            lora = random_lora(spec, (lo, hi), 8, torch.Generator().manual_seed(7 + k))
            slots, found = lora_to_slots(lora, (lo, hi), spec, args.rank, args.s)
            filled = [torch.from_numpy(slots[n][0]) for n, *_ in spec] + [torch.from_numpy(slots[n][1]) for n, *_ in spec]
            m = merged_copy(part, spec, lora, (lo, hi), args.s, load)
            mw = Slotted(m, spec, len(base_args)).eval()
            with torch.no_grad():
                got = w(*base_args, *filled)
                want = mw(*base_args)
            got = got if isinstance(got, tuple) else (got,)
            want = want if isinstance(want, tuple) else (want,)
            rel = max(((a - b).abs().max() / b.abs().max().clamp_min(1e-12)).item() for a, b in zip(got, want))
            moved = max(((a - b).abs().max() / b.abs().max().clamp_min(1e-12)).item() for a, b in zip(want, plain))
            ok = d0 == 0.0 and rel < 1e-4 and moved > 1e-3 and len(found) == len(spec)
            print(f"part{k} blocks {lo}-{hi}: empty slots vs plain {d0:.2e} (must be 0) | slots vs merged {rel:.2e} (< 1e-4) | the LoRA changed it by {moved:.2e} | {'OK' if ok else 'FAILED'}", flush=True)
            del m, mw
            if not ok:
                sys.exit(f"part{k}: the check failed – nothing exported")
        # decision 376: how much of a real LoRA's change survives this layout (the layers with no slot are left out)
        for lname, tensors in real:
            outs = {}
            for tag, keep in (("all", None), ("kept", {n for n, *_ in spec})):
                m = merged_real(load, tensors, (lo, hi), args.s, keep)
                with torch.no_grad():
                    o = Slotted(m, [], len(base_args)).eval()(*base_args)
                outs[tag] = (o if isinstance(o, tuple) else (o,))[0]
                del m
            full = (outs["all"] - plain[0]).norm().item()
            lost = (outs["all"] - outs["kept"]).norm().item()
            kept = 100.0 * (1.0 - lost / full) if full > 0 else 100.0
            print(f"part{k} blocks {lo}-{hi}: {lname}: the slots keep {kept:.1f} % of its change (lost {lost:.3e} of {full:.3e})", flush=True)
        if not args.no_export and k in todo:
            d = f"{args.out}/part{k}"
            os.makedirs(f"{d}/plain", exist_ok=True)
            os.makedirs(f"{d}/slots", exist_ok=True)
            torch.onnx.export(w, base_args, f"{d}/plain/part{k}.onnx", input_names=names_in, output_names=names_out,
                              opset_version=17, dynamo=False, external_data=True, do_constant_folding=True)
            slot_names = [f"a_{n}" for n, *_ in spec] + [f"b_{n}" for n, *_ in spec]
            torch.onnx.export(w, (*base_args, *zeros), f"{d}/slots/part{k}.onnx", input_names=names_in + slot_names,
                              output_names=names_out, opset_version=17, dynamo=False, external_data=True, do_constant_folding=True)
            renamed, shared, total = align_names(f"{d}/plain/part{k}.onnx", f"{d}/slots/part{k}.onnx")
            mb = sum(t.numel() for t in zeros) * 2 / 1e6
            print(f"part{k}: exported; slots graph: {shared} of {total} weights the same as the plain graph's ({renamed} renamed); slot inputs {mb:.0f} MB in fp16", flush=True)
            report["parts"].append({"part": k, "blocks": [lo, hi], "slots": [{"name": n, "in": i, "out": o, "writer": wr} for n, _p, wr, i, o in spec]})
        lora_in = lora_in if not first else plain[2]
        x = plain[0]
        if first:
            emb = plain[1]
        del part, w
    with open(f"{args.out}/lora_slots.json", "w") as f:
        json.dump(report, f, indent=1)
    print("DONE", flush=True)


if __name__ == "__main__":
    main()
