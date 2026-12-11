// Chronicle's speech-to-text engine (decision 421) – see asr_engine.h.
#include "asr_engine.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>

#include "ggml-backend.h"
#include "llama.h"
#include "mtmd-helper.h"
#include "mtmd.h"

namespace chronicle {
namespace asr {

namespace {

std::string json_escape(const std::string &s) {
    std::string o;
    o.reserve(s.size() + 8);
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') o += '\\', o += (char) c;
        else if (c == '\n') o += "\\n";
        else if (c == '\r') o += "\\r";
        else if (c == '\t') o += "\\t";
        else if (c < 0x20) {
            char b[8];
            snprintf(b, sizeof(b), "\\u%04x", c);
            o += b;
        } else o += (char) c;
    }
    return o;
}

// the bytes at the end of s that are the start of a UTF-8 character not yet complete
size_t incomplete_utf8(const std::string &s) {
    size_t n = s.size();
    for (size_t k = 1; k <= 4 && k <= n; k++) {
        unsigned char c = (unsigned char) s[n - k];
        if ((c & 0xC0) == 0x80) continue; // a continuation byte
        size_t need = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
        return need > k ? k : 0;
    }
    return 0;
}

// the last `max` bytes of a text, from a whole character (and a word start when there is one near)
std::string tail_of(const std::string &s, size_t max) {
    if (s.size() <= max) return s;
    size_t i = s.size() - max;
    while (i < s.size() && ((unsigned char) s[i] & 0xC0) == 0x80) i++;
    size_t sp = s.find(' ', i);
    if (sp != std::string::npos && sp - i < 24) i = sp + 1;
    return s.substr(i);
}

double rms(const float *p, size_t n) {
    if (!n) return 0;
    double s = 0;
    for (size_t i = 0; i < n; i++) s += (double) p[i] * p[i];
    return std::sqrt(s / (double) n);
}

} // namespace

struct Asr {
    llama_model *model = nullptr;
    llama_context *ctx = nullptr;
    mtmd_context *mtmd = nullptr;
    const llama_vocab *vocab = nullptr;
    llama_sampler *smpl = nullptr;
    int n_batch = 1024;
    std::string backend = "cpu";
    std::atomic<bool> stop{false};
    ~Asr() {
        if (smpl) llama_sampler_free(smpl);
        if (mtmd) mtmd_free(mtmd);
        if (ctx) llama_free(ctx);
        if (model) llama_model_free(model);
    }
};

static Asr *load_on(const std::string &model, const std::string &mmproj, int n_threads, std::string &err, ggml_backend_dev_t dev);

Asr *load(const std::string &model, const std::string &mmproj, int n_threads, std::string &err, void *device) {
    auto dev = static_cast<ggml_backend_dev_t>(device);
    if (dev) {
        std::string why;
        Asr *a = nullptr;
        try {
            a = load_on(model, mmproj, n_threads, why, dev);
        } catch (const std::exception &x) {
            why = x.what();
        }
        if (a) return a;
        // the NPU is experimental in llama.cpp: when it will not take the model, the CPU does
        a = load_on(model, mmproj, n_threads, err, nullptr);
        if (a) a->backend = "cpu (the NPU could not load it: " + (why.empty() ? std::string("no reason given") : why) + ")";
        return a;
    }
    return load_on(model, mmproj, n_threads, err, nullptr);
}

std::string where(const Asr *a) { return a ? a->backend : ""; }
void set_where(Asr *a, const std::string &backend) {
    if (a) a->backend = backend;
}

static Asr *load_on(const std::string &model, const std::string &mmproj, int n_threads, std::string &err, ggml_backend_dev_t dev) {
    auto a = std::make_unique<Asr>();
    llama_model_params mp = llama_model_default_params();
    // on the CPU by default: a small model, and the GPU stays the chat model's; on the NPU when asked (decision 425)
    mp.n_gpu_layers = dev ? 999 : 0;
    ggml_backend_dev_t devs[2] = {dev ? dev : ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_CPU), nullptr};
    if (devs[0]) mp.devices = devs;
    if (dev) a->backend = std::string("npu (") + ggml_backend_dev_name(dev) + ")";
    a->model = llama_model_load_from_file(model.c_str(), mp);
    if (!a->model) {
        err = "llama.cpp could not load the speech model (" + model + ")";
        return nullptr;
    }
    a->vocab = llama_model_get_vocab(a->model);
    llama_context_params cp = llama_context_default_params();
    // a piece (at most 37.5 s) is about 490 audio tokens, its text at most 12 a second and 48, and the words given
    // (300 characters): under 1,300 – 2048 holds it with room. 4096 was memory set aside and cleared for nothing (437)
    cp.n_ctx = 2048;
    cp.n_batch = cp.n_ubatch = a->n_batch;
    cp.n_seq_max = 1;
    cp.n_threads = cp.n_threads_batch = n_threads > 0 ? n_threads : 4;
    cp.no_perf = true;
    a->ctx = llama_init_from_model(a->model, cp);
    if (!a->ctx) {
        err = "llama.cpp could not make a context for the speech model (too little memory free?)";
        return nullptr;
    }
    mtmd_context_params mcp = mtmd_context_params_default();
    mcp.use_gpu = dev != nullptr; // the audio encoder where the model is
    mcp.device = dev;
    mcp.print_timings = false;
    mcp.n_threads = cp.n_threads;
    mcp.warmup = false;
    a->mtmd = mtmd_init_from_file(mmproj.c_str(), a->model, mcp);
    if (!a->mtmd) {
        err = "llama.cpp could not load the speech model's audio part (" + mmproj + ")";
        return nullptr;
    }
    if (!mtmd_support_audio(a->mtmd)) {
        err = "this model's second file takes no audio";
        return nullptr;
    }
    if (mtmd_get_audio_sample_rate(a->mtmd) != RATE) {
        err = "this speech model wants audio at another rate than 16 kHz";
        return nullptr;
    }
    a->smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(a->smpl, llama_sampler_init_greedy()); // a transcript has one right answer
    return a.release();
}

void free_asr(Asr *a) { delete a; }

void cancel(Asr *a) {
    if (a) a->stop = true;
}

std::vector<size_t> cut_points(const float *pcm, size_t n, int piece_s) {
    std::vector<size_t> cuts;
    // at least 2 s (decision 437: at least 5 made the NPU's 4-second pieces 5, the last up to 6.25 – cut again mid-word)
    const size_t piece = (size_t) std::max(2, piece_s) * RATE;
    const size_t frame = RATE / 5, hop = RATE / 50; // 200 ms looked at, every 20 ms
    size_t pos = 0;
    while (n - pos > piece + piece / 4) {
        size_t from = pos + piece * 2 / 3, to = pos + piece, best = to;
        double quiet = 1e9;
        for (size_t s = from; s + frame <= to; s += hop) {
            double r = rms(pcm + s, frame);
            if (r < quiet) quiet = r, best = s + frame / 2;
        }
        cuts.push_back(best);
        pos = best;
    }
    cuts.push_back(n);
    return cuts;
}

float level_gain(const float *pcm, size_t n, float max_gain) {
    const size_t frame = RATE / 50; // 20 ms
    std::vector<float> lv;
    lv.reserve(n / frame + 1);
    for (size_t s = 0; s + frame <= n; s += frame) lv.push_back((float) rms(pcm + s, frame));
    if (lv.empty()) return 1.f;
    size_t k = lv.size() * 9 / 10;
    std::nth_element(lv.begin(), lv.begin() + k, lv.end());
    float level = lv[k];
    if (level >= 0.05f) return 1.f; // -26 dBFS or louder: as it is
    return level <= 0.1f / max_gain ? max_gain : 0.1f / level;
}

bool is_silent(const float *pcm, size_t n, float silence) {
    const size_t frame = RATE / 50; // 20 ms
    size_t loud = 0;
    for (size_t s = 0; s + frame <= n; s += frame)
        if (rms(pcm + s, frame) > silence) loud++; // 0.005: about -46 dBFS
    return loud < 5; // under 0.1 s of anything
}

void parse_output(const std::string &out, std::string &language, std::string &text) {
    static const std::string TAG = "<asr_text>";
    size_t t = out.find(TAG);
    if (t == std::string::npos) {
        text = out;
    } else {
        std::string head = out.substr(0, t);
        if (head.rfind("language ", 0) == 0) head = head.substr(9);
        while (!head.empty() && (head.back() == ' ' || head.back() == '\n')) head.pop_back();
        if (!head.empty() && head != "None") language = head;
        text = out.substr(t + TAG.size());
    }
    size_t a = text.find_first_not_of(" \n\t");
    size_t b = text.find_last_not_of(" \n\t");
    text = a == std::string::npos ? "" : text.substr(a, b - a + 1);
}

size_t loop_cut(const std::string &out, bool repeats) {
    const size_t n = out.size();
    for (size_t L = 1; L <= 80 && L * 3 <= n; L++) {
        size_t r = 1;
        while ((r + 1) * L <= n && out.compare(n - (r + 1) * L, L, out, n - L, L) == 0) r++;
        if (repeats) {
            // a chorus or a whispered word said over and over is real: only a run no recording has is cut
            if (r >= 16 && r * L >= 160) return n - (r - 1) * L;
            continue;
        }
        // a long run: 3 copies of a phrase, or a short unit (a letter, a syllable) over 60 bytes
        if (r >= 3 && r * L >= 60) return n - (r - 1) * L;
        if (L >= 12 && r >= 4) return n - (r - 1) * L;
    }
    return n;
}

Tuning tuning(const std::string &kind) {
    Tuning t;
    if (kind == "soft") { // soft-spoken, whispered, ASMR: raised more, quieter sounds count, repeats are real
        t.max_gain = 100.f; // +40 dB
        t.silence = 0.002f;
        t.repeats = true;
    } else if (kind == "song") { // lyrics, a chant: a chorus repeats
        t.repeats = true;
    }
    return t;
}

std::string tidy(const std::string &out, bool repeats) {
    size_t keep = loop_cut(out, repeats);
    return out.substr(0, keep - incomplete_utf8(out.substr(0, keep)));
}

// one piece → the model's output ("language English<asr_text>…"); false when stopped or on an error (err set)
static bool run_piece(Asr *a, const float *pcm, size_t n, const Opts &o, const Tuning &tu, const std::string &context, std::string &out, std::string &err) {
    llama_memory_clear(llama_get_memory(a->ctx), false); // the cells are let go; their data is written over (437)
    llama_sampler_reset(a->smpl);
    std::string prompt = "<|im_start|>system\n" + context + "<|im_end|>\n<|im_start|>user\n" + mtmd_get_marker(a->mtmd) +
                         "<|im_end|>\n<|im_start|>assistant\n";
    if (!o.language.empty()) prompt += "language " + o.language + "<asr_text>";
    std::unique_ptr<mtmd_bitmap, void (*)(mtmd_bitmap *)> bmp(mtmd_bitmap_init_from_audio(n, pcm), mtmd_bitmap_free);
    std::unique_ptr<mtmd_input_chunks, void (*)(mtmd_input_chunks *)> chunks(mtmd_input_chunks_init(), mtmd_input_chunks_free);
    mtmd_input_text txt{prompt.c_str(), prompt.size(), true, true};
    const mtmd_bitmap *bitmaps[1] = {bmp.get()};
    if (int r = mtmd_tokenize(a->mtmd, chunks.get(), &txt, bitmaps, 1)) {
        err = "could not prepare the audio (" + std::to_string(r) + ")";
        return false;
    }
    llama_pos n_past = 0;
    if (mtmd_helper_eval_chunks(a->mtmd, a->ctx, chunks.get(), 0, 0, a->n_batch, true, &n_past)) {
        err = "could not read the audio";
        return false;
    }
    // speech is ~3 words a second; a piece's text is never near this unless the model loops
    const int max_tokens = (int) (n / RATE) * 12 + 48;
    llama_batch batch = llama_batch_init(1, 0, 1);
    std::string pending;
    bool ok = true;
    for (int i = 0; i < max_tokens; i++) {
        if (a->stop) {
            ok = false;
            break;
        }
        llama_token tok = llama_sampler_sample(a->smpl, a->ctx, -1);
        llama_sampler_accept(a->smpl, tok);
        if (llama_vocab_is_eog(a->vocab, tok)) break;
        char buf[256];
        int k = llama_token_to_piece(a->vocab, tok, buf, sizeof(buf), 0, true);
        if (k > 0) out.append(buf, (size_t) k);
        if ((i & 15) == 15) {
            size_t keep = loop_cut(out, tu.repeats);
            if (keep < out.size()) {
                out.resize(keep);
                break;
            }
        }
        batch.n_tokens = 1;
        batch.token[0] = tok;
        batch.pos[0] = n_past++;
        batch.n_seq_id[0] = 1;
        batch.seq_id[0][0] = 0;
        batch.logits[0] = 1;
        if (llama_decode(a->ctx, batch)) {
            err = "the speech model stopped (decode)";
            ok = false;
            break;
        }
    }
    llama_batch_free(batch);
    out = tidy(out, tu.repeats);
    if (!o.language.empty()) out = "language " + o.language + "<asr_text>" + out;
    return ok;
}

std::string transcribe(Asr *a, const float *pcm, size_t n, const Opts &o, const std::function<void(const Piece &)> &on_piece) {
    if (!a) return "{\"error\":\"no speech model\"}";
    a->stop = false;
    auto t0 = std::chrono::steady_clock::now();
    std::vector<size_t> cuts = cut_points(pcm, n, o.piece_s);
    const Tuning tu = tuning(o.kind);
    const float gain = level_gain(pcm, n, tu.max_gain); // a quiet recording is raised, or its pieces read as silence
    std::vector<float> loud;
    std::string context;
    size_t from = 0;
    int pieces = 0;
    bool cancelled = false;
    for (size_t c : cuts) {
        Piece p;
        p.start = (double) from / RATE;
        p.end = (double) c / RATE;
        p.language = o.language;
        const float *src = pcm + from;
        if (gain != 1.f) {
            loud.resize(c - from);
            for (size_t i = 0; i < loud.size(); i++) loud[i] = std::clamp(src[i] * gain, -1.f, 1.f);
            src = loud.data();
        }
        if (!is_silent(src, c - from, tu.silence)) {
            std::string out, err, ctx;
            if (!o.words.empty()) ctx = "Words that may come up: " + o.words;
            if (o.context && !context.empty()) ctx += (ctx.empty() ? "" : "\n") + tail_of(context, 200);
            if (!run_piece(a, src, c - from, o, tu, ctx, out, err)) {
                if (!err.empty()) return "{\"error\":\"" + json_escape(err) + "\"}";
                cancelled = true;
                break;
            }
            parse_output(out, p.language, p.text);
            if (!p.text.empty()) context += (context.empty() ? "" : " ") + p.text;
        }
        on_piece(p);
        pieces++;
        from = c;
    }
    long ms = (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    char f[160];
    snprintf(f, sizeof(f), "{\"pieces\":%d,\"seconds\":%.2f,\"ms\":%ld,\"cancelled\":%s,\"backend\":\"", pieces, (double) n / RATE, ms, cancelled ? "true" : "false");
    return f + json_escape(a->backend) + "\"}";
}

} // namespace asr
} // namespace chronicle
