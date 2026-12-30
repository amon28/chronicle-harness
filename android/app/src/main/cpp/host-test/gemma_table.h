// A stand-in for the phone's GPU and NPU, and a small made-up Gemma 4 with a per-layer table: what llama.cpp does with
// that table on the GPU or the NPU can then be seen on a computer. The stand-in says what the OpenCL and the Hexagon
// backends say of themselves (no mapped files, memory the CPU cannot use as its own) and lets the CPU do its sums, so it
// shows where things are kept, not how fast a phone is.
#pragma once

#include "ggml-backend-impl.h"
#include "ggml-backend.h"
#include "ggml.h"
#include "gguf.h"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <random>
#include <string>
#include <vector>

#include <unistd.h>

namespace fake {

inline int fail_allocs = 0;           // this many of the next buffers are refused, as by a device that is full
inline size_t mem_free = 64ull << 30; // what the device says it has free

inline ggml_backend_dev_t cpu() { return ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_CPU); }

inline ggml_guid_t guid() {
    static ggml_guid g = {0xfa, 0x6e, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13};
    return &g;
}

inline ggml_backend_t init(ggml_backend_dev_t dev, const char *) {
    ggml_backend_i i = {};
    i.get_name = [](ggml_backend_t b) { return ggml_backend_dev_name(b->device); };
    i.free = [](ggml_backend_t b) {
        ggml_backend_free((ggml_backend_t) b->context);
        delete b;
    };
    i.graph_compute = [](ggml_backend_t b, ggml_cgraph *g) { return ggml_backend_graph_compute((ggml_backend_t) b->context, g); };
    ggml_backend_t sums = ggml_backend_dev_init(cpu(), nullptr);
    // one thread (else four of its own, which mostly wait for each other: the model is tiny)
    auto *threads = (ggml_backend_set_n_threads_t) ggml_backend_reg_get_proc_address(ggml_backend_dev_backend_reg(cpu()), "ggml_backend_set_n_threads");
    if (threads) threads(sums, 1);
    return new ggml_backend{guid(), i, dev, sums};
}

struct Device {
    std::string backend, name;
    ggml_backend_buffer_type_t own, host; // its memory; and the memory it shares with the CPU (the NPU has that, the GPU none)
};

/** A device of this name in the list llama.cpp picks from; a backend named "HTP" is the NPU to the engine. */
inline void add(const char *backend, const char *name) {
    auto *me = new Device{backend, name, nullptr, nullptr};
    auto *reg = new ggml_backend_reg{GGML_BACKEND_API_VERSION, {}, me};
    auto *dev = new ggml_backend_device{{}, reg, me};
    auto *buft = me->own = new ggml_backend_buffer_type{{}, dev, nullptr};
    reg->iface.get_name = [](ggml_backend_reg_t r) { return ((Device *) r->context)->backend.c_str(); };
    reg->iface.get_device_count = [](ggml_backend_reg_t) { return (size_t) 0; }; // (added by itself below)
    reg->iface.get_device = [](ggml_backend_reg_t, size_t) { return (ggml_backend_dev_t) nullptr; };
    reg->iface.get_proc_address = [](ggml_backend_reg_t, const char *) { return (void *) nullptr; };

    buft->iface.get_name = [](ggml_backend_buffer_type_t b) { return ggml_backend_dev_name(b->device); };
    buft->iface.get_alignment = [](ggml_backend_buffer_type_t) { return ggml_backend_buft_get_alignment(ggml_backend_dev_buffer_type(cpu())); };
    buft->iface.is_host = [](ggml_backend_buffer_type_t) { return false; };
    buft->iface.alloc_buffer = [](ggml_backend_buffer_type_t b, size_t n) {
        if (fail_allocs > 0) {
            fail_allocs--;
            return (ggml_backend_buffer_t) nullptr;
        }
        ggml_backend_buffer_t buf = ggml_backend_buft_alloc_buffer(ggml_backend_dev_buffer_type(cpu()), n);
        if (buf) buf->buft = b;
        return buf;
    };

    // the Hexagon backend's shared memory (HTP0-HOST): llama.cpp puts the copied table there, not in the CPU's own
    if (me->backend == "HTP") {
        me->host = new ggml_backend_buffer_type(*buft);
        me->host->iface.is_host = [](ggml_backend_buffer_type_t) { return true; };
    }

    auto &d = dev->iface;
    d.get_name = [](ggml_backend_dev_t x) { return ((Device *) x->context)->name.c_str(); };
    d.get_description = d.get_name;
    d.get_memory = [](ggml_backend_dev_t, size_t *f, size_t *t) { *f = *t = mem_free; };
    d.get_type = [](ggml_backend_dev_t) { return GGML_BACKEND_DEVICE_TYPE_GPU; };
    d.get_props = [](ggml_backend_dev_t x, ggml_backend_dev_props *p) {
        *p = {};
        p->name = p->description = ggml_backend_dev_name(x);
        p->memory_free = p->memory_total = mem_free;
        p->type = GGML_BACKEND_DEVICE_TYPE_GPU; // caps all false: as ggml-opencl.cpp and ggml-hexagon.cpp have mmap_support
    };
    d.init_backend = init;
    d.get_buffer_type = [](ggml_backend_dev_t x) { return ((Device *) x->context)->own; };
    d.get_host_buffer_type = [](ggml_backend_dev_t x) { return ((Device *) x->context)->host; };
    d.supports_op = [](ggml_backend_dev_t, const ggml_tensor *op) { return ggml_backend_dev_supports_op(cpu(), op); };
    d.supports_buft = [](ggml_backend_dev_t x, ggml_backend_buffer_type_t b) { return b == ((Device *) x->context)->own || b == ((Device *) x->context)->host; };
    ggml_backend_device_register(dev);
}

/**
 * Writes a Gemma 4 with random weights. rows: its words; layers × wide: the numbers a word has in the per-layer table
 * (35 × 256 in Q6_K: 7,350 bytes a word, as an E2B). wide 0: a Gemma 4 without that table.
 * hole: only the header is written and the numbers are a hole in the file (all 0), for a table too big for this disk.
 */
inline bool write_gemma(const std::string &path, int rows, int layers, int wide, bool hole = false) {
    const int64_t embd = 64, head = 32, heads = 2, ff = 128;
    std::mt19937 rnd(7);
    ggml_init_params ip = {ggml_tensor_overhead() * (size_t) (layers * 24 + 16), nullptr, /*.no_alloc =*/ true};
    ggml_context *c = ggml_init(ip);
    gguf_context *g = gguf_init_empty();
    std::vector<std::vector<uint8_t>> data;
    auto add = [&](const std::string &name, ggml_type type, int64_t a, int64_t b, float one = 0) {
        ggml_tensor *t = b ? ggml_new_tensor_2d(c, type, a, b) : ggml_new_tensor_1d(c, type, a);
        ggml_set_name(t, name.c_str());
        if (hole) return gguf_add_tensor(g, t);
        data.emplace_back(ggml_nbytes(t));
        uint8_t *p = data.back().data();
        if (type == GGML_TYPE_F32) {
            std::normal_distribution<float> n(0, 0.1f);
            for (size_t i = 0; i < data.back().size() / 4; i++) ((float *) p)[i] = one ? one : n(rnd);
        } else { // Q6_K: 210 bytes for 256 numbers, the last two their scale
            for (size_t i = 0; i + 4 <= data.back().size(); i += 4) *(uint32_t *) (p + i) = rnd();
            const ggml_fp16_t d = ggml_fp32_to_fp16(0.0005f);
            for (size_t i = 0; i + 210 <= data.back().size(); i += 210) memcpy(p + i + 208, &d, 2);
        }
        t->data = p;
        gguf_add_tensor(g, t);
    };
    // words: <unk> <s> </s>, the 256 bytes, then "▁", the letters, and "▁a" … "▁zzz…", each one letter longer than another
    const std::string gap = "\xE2\x96\x81";
    std::vector<std::string> words = {"<unk>", "<s>", "</s>"};
    std::vector<int32_t> kinds = {2, 3, 3};
    for (int i = 0; i < 256; i++) {
        char b[8];
        snprintf(b, sizeof(b), "<0x%02X>", i);
        words.push_back(b);
        kinds.push_back(6);
    }
    words.push_back(gap);
    for (char l = 'a'; l <= 'z'; l++) words.push_back(std::string(1, l));
    for (size_t at = 259; (int) words.size() < rows; at += at == 259 ? 27 : 1)
        for (char l = 'a'; l <= 'z' && (int) words.size() < rows; l++) words.push_back(words[at] + l);
    kinds.resize(words.size(), 1);
    std::vector<float> scores;
    std::vector<const char *> ptrs;
    for (auto &w : words) {
        scores.push_back(-(float) scores.size());
        ptrs.push_back(w.c_str());
    }
    const std::string a = "gemma4.";
    gguf_set_val_str(g, "general.architecture", "gemma4");
    gguf_set_val_u32(g, (a + "block_count").c_str(), layers);
    gguf_set_val_u32(g, (a + "context_length").c_str(), 8192);
    gguf_set_val_u32(g, (a + "embedding_length").c_str(), embd);
    gguf_set_val_u32(g, (a + "feed_forward_length").c_str(), ff);
    gguf_set_val_u32(g, (a + "embedding_length_per_layer_input").c_str(), wide);
    gguf_set_val_u32(g, (a + "attention.head_count").c_str(), heads);
    gguf_set_val_u32(g, (a + "attention.head_count_kv").c_str(), heads);
    for (const char *k : {"attention.key_length", "attention.value_length", "attention.key_length_swa", "attention.value_length_swa"}) gguf_set_val_u32(g, (a + k).c_str(), head);
    gguf_set_val_u32(g, (a + "attention.sliding_window").c_str(), 512);
    gguf_set_val_f32(g, (a + "attention.layer_norm_rms_epsilon").c_str(), 1e-6f);
    std::vector<uint8_t> swa(layers);
    for (int i = 0; i < layers; i++) swa[i] = i % 2 == 0;
    gguf_set_arr_data(g, (a + "attention.sliding_window_pattern").c_str(), GGUF_TYPE_BOOL, swa.data(), layers);
    gguf_set_val_str(g, "tokenizer.ggml.model", "llama");
    gguf_set_arr_str(g, "tokenizer.ggml.tokens", ptrs.data(), ptrs.size());
    gguf_set_arr_data(g, "tokenizer.ggml.scores", GGUF_TYPE_FLOAT32, scores.data(), scores.size());
    gguf_set_arr_data(g, "tokenizer.ggml.token_type", GGUF_TYPE_INT32, kinds.data(), kinds.size());
    gguf_set_val_str(g, "tokenizer.chat_template", "{% for m in messages %}{{ m['content'] }}\n{% endfor %}");

    data.reserve(layers * 24 + 16);
    const auto F = GGML_TYPE_F32;
    add("token_embd.weight", F, embd, rows);
    if (wide) {
        add("per_layer_token_embd.weight", GGML_TYPE_Q6_K, (int64_t) wide * layers, rows);
        add("per_layer_model_proj.weight", F, embd, (int64_t) wide * layers);
        add("per_layer_proj_norm.weight", F, wide, 0, 1);
    }
    add("output_norm.weight", F, embd, 0, 1);
    add("rope_freqs.weight", F, head / 2, 0, 1);
    for (int i = 0; i < layers; i++) {
        const std::string b = "blk." + std::to_string(i) + ".";
        for (const char *n : {"attn_norm", "post_attention_norm", "ffn_norm", "post_ffw_norm"}) add(b + n + ".weight", F, embd, 0, 1);
        for (const char *n : {"attn_q", "attn_k", "attn_v", "attn_output"}) add(b + n + ".weight", F, embd, head * heads);
        for (const char *n : {"attn_q_norm", "attn_k_norm"}) add(b + n + ".weight", F, head, 0, 1);
        add(b + "ffn_gate.weight", F, embd, ff);
        add(b + "ffn_up.weight", F, embd, ff);
        add(b + "ffn_down.weight", F, ff, embd);
        if (!wide) continue;
        add(b + "inp_gate.weight", F, embd, wide);
        add(b + "proj.weight", F, wide, embd);
        add(b + "post_norm.weight", F, embd, 0, 1);
    }
    bool ok = gguf_write_to_file(g, path.c_str(), hole);
    if (hole) {
        size_t end = gguf_get_meta_size(g);
        for (int64_t i = 0; i < gguf_get_n_tensors(g); i++) end = std::max(end, gguf_get_meta_size(g) + gguf_get_tensor_offset(g, i) + GGML_PAD(gguf_get_tensor_size(g, i), gguf_get_alignment(g)));
        ok = ok && truncate(path.c_str(), (off_t) end) == 0;
    }
    gguf_free(g);
    ggml_free(c);
    return ok;
}

/** What this process holds, in MB: "RssAnon" is memory of its own, "RssFile" pages of files, which can be dropped. */
inline double rss_mb(const char *what) {
    FILE *f = fopen("/proc/self/status", "r");
    char line[256];
    double kb = 0;
    while (f && fgets(line, sizeof(line), f))
        if (!strncmp(line, what, strlen(what))) kb = atof(line + strlen(what) + 1);
    if (f) fclose(f);
    return kb / 1024;
}

} // namespace fake
