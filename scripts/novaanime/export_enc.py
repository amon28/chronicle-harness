#!/usr/bin/env python3
"""
The picture encoder for the app's Anima Turbo engine (decision 493): the encoder half of Ollin Boer Bohan's tiny
Wan 2.1 autoencoder (taew2_1, MIT licence, github.com/madebyollin/taehv), the same model whose decoder half is the
build's dec.bin. It turns a picture into the latent the drawing model starts from, so a Turbo build can start from a
picture (img2img) and redraw only a painted part (inpaint). It does not depend on the drawing model: one enc.bin with
a build's sizes works for every Anima build with those sizes (NovaAnime, JANIMA, the LoRA-slot builds).

    STAGE=check  python3 -I export_enc.py --taew taew2_1.safetensors [--comfyui $COMFYUI] [--picture some.png]
    STAGE=shapes python3 -I export_enc.py --taew taew2_1.safetensors --out $WORK/onnx_ms/enc --shapes "$SHAPES"

then, in the published build's anima/ folder:   ./build_small_ms.sh enc   (writes $WORK/qnn/ms/enc.bin)

The export form: a single picture is encoded the way TAEHV encodes a one-frame video – the frame repeated to the four
frames the encoder folds into one latent frame. With four equal frames the time pooling and the memory blocks reduce
to the explicit form below (two frame streams after the first pooling, one after the second), which is what is
exported: input "rgb" (1, 3, H, W), values 0..1; output "lat" (1, 16, H/8, W/8), the latent exactly as the drawing
model uses it (TAEHV needs no scale or shift; dec.bin takes the same latent).

`check` compares that form with the general time-parallel computation, with --comfyui also with ComfyUI's own
encoder, and with --picture, encodes and decodes a
picture and prints how close the round trip is. Needs: torch, safetensors, numpy; onnx and onnxruntime for `shapes`
(it checks each exported file against torch); pillow for --picture. No ComfyUI needed.
"""
import argparse
import os
import sys

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F


# ---- the tiny Wan 2.1 autoencoder's layout (taew2_1: 16 latent channels, no pixel shuffle) ----

def conv(n_in, n_out, **kw):
    return nn.Conv2d(n_in, n_out, 3, padding=1, **kw)


class Clamp(nn.Module):
    def forward(self, x):
        return torch.tanh(x / 3) * 3


class MemBlock(nn.Module):
    def __init__(self, n_in, n_out):
        super().__init__()
        self.conv = nn.Sequential(conv(n_in * 2, n_out), nn.ReLU(), conv(n_out, n_out), nn.ReLU(), conv(n_out, n_out))
        self.skip = nn.Conv2d(n_in, n_out, 1, bias=False) if n_in != n_out else nn.Identity()
        self.act = nn.ReLU()

    def forward(self, x, past):
        return self.act(self.conv(torch.cat([x, past], 1)) + self.skip(x))


class TPool(nn.Module):
    def __init__(self, n_f, stride):
        super().__init__()
        self.stride = stride
        self.conv = nn.Conv2d(n_f * stride, n_f, 1, bias=False)

    def forward(self, x):
        _, c, h, w = x.shape
        return self.conv(x.reshape(-1, self.stride * c, h, w))


class TGrow(nn.Module):
    def __init__(self, n_f, stride):
        super().__init__()
        self.stride = stride
        self.conv = nn.Conv2d(n_f, n_f * stride, 1, bias=False)

    def forward(self, x):
        _, c, h, w = x.shape
        return self.conv(x).reshape(-1, c, h, w)


class Taew(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = nn.Sequential(
            conv(3, 64), nn.ReLU(),
            TPool(64, 2), conv(64, 64, stride=2, bias=False), MemBlock(64, 64), MemBlock(64, 64), MemBlock(64, 64),
            TPool(64, 2), conv(64, 64, stride=2, bias=False), MemBlock(64, 64), MemBlock(64, 64), MemBlock(64, 64),
            TPool(64, 1), conv(64, 64, stride=2, bias=False), MemBlock(64, 64), MemBlock(64, 64), MemBlock(64, 64),
            conv(64, 16),
        )
        n = [256, 128, 64, 64]
        self.decoder = nn.Sequential(
            Clamp(), conv(16, n[0]), nn.ReLU(),
            MemBlock(n[0], n[0]), MemBlock(n[0], n[0]), MemBlock(n[0], n[0]), nn.Upsample(scale_factor=2), TGrow(n[0], 1), conv(n[0], n[1], bias=False),
            MemBlock(n[1], n[1]), MemBlock(n[1], n[1]), MemBlock(n[1], n[1]), nn.Upsample(scale_factor=2), TGrow(n[1], 2), conv(n[1], n[2], bias=False),
            MemBlock(n[2], n[2]), MemBlock(n[2], n[2]), MemBlock(n[2], n[2]), nn.Upsample(scale_factor=2), TGrow(n[2], 2), conv(n[2], n[3], bias=False),
            nn.ReLU(), conv(n[3], 3),
        )


def load(path):
    if path.endswith(".safetensors"):
        from safetensors.torch import load_file
        sd = load_file(path)
    else:
        sd = torch.load(path, map_location="cpu", weights_only=True)  # tensors only, never pickled code
    m = Taew()
    missing, unexpected = m.load_state_dict({k: v.float() for k, v in sd.items()}, strict=False)
    if missing:
        sys.exit(f"{path}: not the tiny Wan 2.1 autoencoder (missing {missing[:3]}…)")
    return m.float().eval()


def parallel(blocks, x, n=1):
    """TAEHV's time-parallel computation: x is (n·T, C, H, W); a memory block sees the frame before (zeros first)."""
    for b in blocks:
        if isinstance(b, MemBlock):
            nt, c, h, w = x.shape
            t = nt // n
            v = x.reshape(n, t, c, h, w)
            past = F.pad(v, (0, 0, 0, 0, 0, 0, 1, 0))[:, :t].reshape(x.shape)
            x = b(x, past)
        else:
            x = b(x)
    return x


def encode_reference(m, rgb):
    """One picture as a one-frame video: repeated to the 4 frames the encoder folds into one."""
    return parallel(m.encoder, rgb.repeat(4, 1, 1, 1))


def decode_reference(m, lat):
    """A latent frame → its 4 frames; the picture is the last (as the app's decoder keeps)."""
    return parallel(m.decoder, lat)[-1:].clamp(0, 1)


class EncOne(nn.Module):
    """The same latent as encode_reference for one picture, without the three repeated frames."""

    def __init__(self, enc):
        super().__init__()
        self.e = enc

    @staticmethod
    def mb(blk, x, past):
        return blk.act(blk.conv(torch.cat([x, past], 1)) + blk.skip(x))

    def forward(self, rgb):
        e = self.e
        x = e[1](e[0](rgb))                              # conv, act: the four frames are the same
        x = e[3](e[2].conv(torch.cat([x, x], 1)))        # time pool (2 → 1 of each pair), conv stride 2: two equal frames
        a, b = x, x
        for i in (4, 5, 6):                              # frame 2 remembers frame 1's input to each block
            a, b = self.mb(e[i], a, torch.zeros_like(a)), self.mb(e[i], b, a)
        x = e[8](e[7].conv(torch.cat([a, b], 1)))        # time pool (2 → 1), conv stride 2: one frame from here
        for i in (9, 10, 11):
            x = self.mb(e[i], x, torch.zeros_like(x))
        x = e[13](e[12].conv(x))                         # time pool of 1, conv stride 2
        for i in (14, 15, 16):
            x = self.mb(e[i], x, torch.zeros_like(x))
        return e[17](x)


def psnr(a, b):
    return 10 * np.log10(1.0 / max(float(((a - b) ** 2).mean()), 1e-12))


def test_picture(path, w, h):
    from PIL import Image
    im = Image.open(path).convert("RGB")
    # cover, then the middle: the shape the app cuts a start picture to
    s = max(w / im.width, h / im.height)
    im = im.resize((max(w, round(im.width * s)), max(h, round(im.height * s))), Image.LANCZOS)
    l, t = (im.width - w) // 2, (im.height - h) // 2
    im = im.crop((l, t, l + w, t + h))
    return torch.from_numpy(np.asarray(im).astype(np.float32) / 255).permute(2, 0, 1)[None]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--taew", required=True, help="taew2_1.safetensors (or taew2_1.pth)")
    ap.add_argument("--comfyui", help="check: a ComfyUI folder, to compare with its own tiny Wan encoder")
    ap.add_argument("--picture", help="check: a picture to encode and decode again")
    ap.add_argument("--out", help="shapes: the folder for <size>/enc.onnx ($WORK/onnx_ms/enc)")
    ap.add_argument("--shapes", default=os.environ.get("SHAPES", ""), help='shapes: the sizes, e.g. "512x512 768x768" (default $SHAPES)')
    a = ap.parse_args()
    stage = os.environ.get("STAGE", "check")
    torch.manual_seed(0)
    m = load(a.taew)
    enc = EncOne(m.encoder).eval()
    with torch.no_grad():
        x = torch.rand(1, 3, 96, 160)
        ref, mine = encode_reference(m, x), enc(x)
        if ref.shape != (1, 16, 12, 20) or mine.shape != ref.shape:
            sys.exit(f"unexpected latent shape {tuple(ref.shape)} / {tuple(mine.shape)}")
        diff = float((ref - mine).abs().max())
        print(f"export form vs the time-parallel encoder: max difference {diff:.2e}")
        if diff > 1e-4:
            sys.exit("the export form does not match – do not use it")
        if a.comfyui:
            # ComfyUI's own tiny autoencoder, on the same weights: the export form must give its latent
            sys.path.insert(0, a.comfyui)
            sys.argv = [sys.argv[0], "--cpu"]
            from comfy.taesd.taehv import TAEHV
            import comfy.utils
            tae = TAEHV(latent_channels=16, latent_format=None)
            tae.load_state_dict({k: v.float() for k, v in comfy.utils.load_torch_file(a.taew).items()}, strict=False)
            tae = tae.float().eval()
            cl = tae.encode(x.unsqueeze(2))[:, :, 0]  # (B, C, T, H, W) in and out
            cd = float((cl - mine).abs().max())
            print(f"export form vs ComfyUI's tiny Wan encoder: max difference {cd:.2e}")
            if cd > 1e-3:
                sys.exit("the export form does not match ComfyUI's encoder – do not use it")
        if a.picture:
            for s in ("512x512", "768x768"):
                w, h = (int(v) for v in s.split("x"))
                img = test_picture(a.picture, w, h)
                lat = enc(img)
                back = decode_reference(m, lat)
                print(f"{s}: latent mean {float(lat.mean()):+.3f} std {float(lat.std()):.3f} · encode→decode {psnr(back.numpy(), img.numpy()):.1f} dB")
        if stage == "shapes":
            if not a.out or not a.shapes.split():
                sys.exit("shapes: give --out and --shapes (or SHAPES)")
            import onnxruntime as ort
            for s in a.shapes.split():
                w, h = (int(v) for v in s.split("x"))
                if w % 16 or h % 16:
                    sys.exit(f"{s}: width and height must be multiples of 16")
                d = os.path.join(a.out, s)
                os.makedirs(d, exist_ok=True)
                f = os.path.join(d, "enc.onnx")
                x = torch.rand(1, 3, h, w)
                torch.onnx.export(enc, (x,), f, input_names=["rgb"], output_names=["lat"], opset_version=17, dynamo=False)
                got = ort.InferenceSession(f, providers=["CPUExecutionProvider"]).run(None, {"rgb": x.numpy()})[0]
                want = enc(x).numpy()
                err = float(np.abs(got - want).max())
                print(f"  {s}: lat {tuple(got.shape)}, onnxruntime vs torch {err:.1e}")
                if got.shape != (1, 16, h // 8, w // 8) or err > 1e-3:
                    sys.exit(f"{s}: the exported encoder does not match")
            print("exported encoder shapes", flush=True)


if __name__ == "__main__":
    main()
