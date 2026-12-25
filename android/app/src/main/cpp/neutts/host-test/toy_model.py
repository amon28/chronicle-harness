"""A NeuTTS Mini model of random numbers (decision 658): the real engine runs with it, so what the app changed in the
engine is tested here without the real files, which are only given out to people who accept their terms. It says noise;
the lengths of its "words" are drawn around 0.3 s. Needs numpy and llama.cpp's gguf-py.
  toy_model.py FOLDER [f32|q8]"""
import os
import sys

import numpy as np
from gguf import GGMLQuantizationType, GGUFWriter, quantize

out, q8 = sys.argv[1], sys.argv[2:] == ["q8"]
os.makedirs(out, exist_ok=True)
r = np.random.default_rng(7)
D, LAYERS, HEADS, FFN, W, Z, X, DEPTH = 64, 2, 4, 128, 64, 64, 96, 2
NE = 10 + 100 + 1  # FRAME, EOS, 4 starts, 4 ends, lengths 0 to 100


class Out(GGUFWriter):
    def put(self, name, shape, scale=None, big=False, value=None):
        a = np.full(shape, value, np.float32) if value is not None else (r.standard_normal(shape) * (scale or 1 / np.sqrt(shape[-1]))).astype(np.float32)
        self.data(name, a, big)

    def data(self, name, a, big=False):
        if big and q8:
            self.add_tensor(name, quantize(a, GGMLQuantizationType.Q8_0), raw_dtype=GGMLQuantizationType.Q8_0)
        else:
            self.add_tensor(name, np.ascontiguousarray(a, np.float32))

    def done(self):
        self.write_header_to_file()
        self.write_kv_data_to_file()
        self.write_tensors_to_file()
        self.close()


# ---------- the backbone ----------
g = Out(os.path.join(out, "backbone.gguf"), "minitts")
letters = ["<unk>", "\u2581"] + [chr(c) for c in range(33, 127)]
LANGS = ["en", "de"]
lang0 = 1 + len(letters)
text_unit, stamps, ev0 = lang0 + 2, lang0 + 3, lang0 + 4
table = ev0 + NE
for k, v in dict(tok_vocab=len(letters), xdim=X, d=D, layers=LAYERS, heads=HEADS, ffn=FFN, head_depth=DEPTH, head_width=W, z_dim=Z, table_size=table).items():
    g.add_uint32("minitts." + k, v)
for k, v in dict(lang0=lang0, text_unit=text_unit, timestamps=stamps, ev0=ev0).items():
    g.add_uint32("minitts.ids." + k, v)
g.add_array("minitts.languages", LANGS)
g.add_float32("minitts.frames.scale", 1.0)
g.add_uint32("minitts.frames.k", X)
g.add_uint32("minitts.settings.steps", 8)
for k, v in dict(temp=0.4, text=1.0, voice=0.5, event_temp=1.0).items():
    g.add_float64("minitts.settings." + k, v)
g.add_bool("minitts.settings.ref_gap", True)
g.add_uint32("minitts.settings.dur_floor", 8)
g.add_uint32("minitts.settings.max_frames_cap", 375)
g.add_key_value("minitts.settings.r50", [3.5, 3.5], __import__("gguf").GGUFValueType.ARRAY, __import__("gguf").GGUFValueType.FLOAT64)
g.add_array("minitts.spm.pieces", letters)
g.add_array("minitts.spm.scores", [-float(i % 7) - 1 for i in range(len(letters))])
g.add_array("minitts.spm.types", [2] + [1] * (len(letters) - 1))
g.add_string("minitts.qwen.model", "gpt2")
g.add_string("minitts.qwen.pre", "qwen2")
vis = [*range(33, 127), *range(161, 173), *range(174, 256)]
bytes_ = [chr(b) for b in vis] + [chr(256 + i) for i in range(256 - len(vis))]
g.add_array("minitts.qwen.tokens", bytes_ + ["<|im_start|>", "<|im_end|>"])
g.add_array("minitts.qwen.token_type", [1] * 256 + [3, 3])
g.add_array("minitts.qwen.merges", ["a b"])

g.put("emb.weight", (table, D), 0.5)
g.put("inp.weight", (D, X), big=True)
g.put("bos", (D,), 0.5)
g.put("ln.weight", (D,), value=1)
g.put("ln.bias", (D,), value=0)
g.put("zproj.weight", (Z, D))
g.put("ev.weight", (NE, Z), 0.02)
n = np.arange(101)
bias = np.zeros(NE, np.float32)
bias[10:] = -((n - 15) ** 2) / (2 * 4.0**2)
bias[2:6] = -9  # there is a pause after every word
g.data("ev.bias", bias)
for i in range(LAYERS):
    b = f"blocks.{i}."
    for k in ("ln1", "ln2"):
        g.put(b + k + ".weight", (D,), value=1)
        g.put(b + k + ".bias", (D,), value=0)
    g.put(b + "qkv.weight", (3 * D, D), big=True)
    g.put(b + "o.weight", (D, D), big=True)
    g.put(b + "w1.weight", (FFN, D), big=True)
    g.put(b + "w2.weight", (D, FFN), big=True)
for k, i, o in (("inp", X, W), ("cond", Z, W), ("fada.1", W, 2 * W), ("out", W, X)):
    g.put(f"head.{k}.weight", (o, i), big=k == "fada.1")
    g.put(f"head.{k}.bias", (o,), value=0)
for i in range(DEPTH):
    b = f"head.blocks.{i}."
    g.put(b + "ln.weight", (W,), value=1)
    g.put(b + "ln.bias", (W,), value=0)
    for k, a, o in (("mlp.0", W, W), ("mlp.2", W, W), ("ada.1", W, 3 * W)):
        g.put(b + k + ".weight", (o, a), big=True)
        g.put(b + k + ".bias", (o,), value=0)
g.put("head.times.0.freq", (16,), 3.0)
g.put("head.times.0.mlp.0.weight", (W, 32))
g.put("head.times.0.mlp.0.bias", (W,), value=0)
g.put("head.times.0.mlp.2.weight", (W, W))
g.put("head.times.0.mlp.2.bias", (W,), value=0)
g.put("head.times.0.mlp.3.alpha", (W,), value=1)
g.put("frames.mean", (512,), value=0)
base = np.linalg.qr(r.standard_normal((512, 512)))[0].astype(np.float32)
g.data("frames.down_t", base[:X])
g.data("frames.up_t", base[:X].T)
g.done()

# ---------- the decoder ----------
g = Out(os.path.join(out, "decoder.gguf"), "minidec")
E, FF = 64, 128
for k, v in dict(d=128, dim=E, heads=4, ff=FF, window=96, samples_per_frame=1920, sample_rate=24000, layers=2, c0=32).items():
    g.add_uint32("minidec." + k, v)
ratios, widths, extra = [8, 6, 5, 4], [32, 16, 16, 16], [1, 0, 0, 0]
for k, v in dict(ratios=ratios, widths=widths, extra_res=extra).items():
    g.add_array("minidec." + k, v)
g.data("latent.winv", np.eye(512, dtype=np.float32))
g.put("latent.w_rvq", (128, 512))
g.put("norm.mean", (128,), value=0)
g.put("norm.std", (128,), value=1)
g.put("inp.weight", (E, 128), big=True)
g.put("inp.bias", (E,), value=0)
g.put("up.weight", (4, E), 0.5)
g.put("up.bias", (E,), value=0)
g.put("tf.norm", (E,), value=1)
for i in range(2):
    b = f"tf.{i}."
    for k in ("n1", "n2"):
        g.put(b + k, (E,), value=1)
    for k in ("ls1", "ls2"):
        g.put(b + k, (E,), value=0.3)
    for k, a, o in (("qkv", E, 3 * E), ("o", E, E), ("w1g", E, FF), ("w1u", E, FF), ("w2", FF, E)):
        g.put(b + k, (o, a), big=True)


def conv(name, k, i, o):
    g.put(name + ".weight", (k, o, i), 1 / np.sqrt(k * i))
    g.put(name + ".bias", (o,), value=0)


def snake(name, c):
    g.put(name + ".alpha", (c,), value=1)
    g.put(name + ".inv", (c,), value=1)


conv("conv0", 7, E, 32)
c = 32
for s, (a, w) in enumerate(zip(ratios, widths)):
    snake(f"st{s}.act", c)
    g.put(f"st{s}.up.weight", (2 * a * w, c))
    g.put(f"st{s}.up.bias", (w,), value=0)
    for u in range(1 + extra[s]):
        p = f"st{s}.res{u}."
        snake(p + "a1", w)
        conv(p + "conv1", 7, w, w)
        snake(p + "a2", w)
        g.put(p + "conv2.weight", (w, w))
        g.put(p + "conv2.bias", (w,), value=0)
    c = w
snake("out.act", c)
conv("out.conv", 7, c, 1)
g.done()
