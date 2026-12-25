// Chronicle's speech-to-text engine (decision 421) – see asr_engine.h.
#include "asr_engine.h"

#include <algorithm>
#include <atomic>
#include <cctype>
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
    int lanes = 1; // sequences the context holds (decision 472)
    std::string backend = "cpu";
    // decision 484: the audio encoder ("hearing") on a device of its own – the GPU, or the NPU – while the text is written
    // on the CPU. What it needs to be put back on the CPU when that device fails mid-run
    ggml_backend_dev_t hear = nullptr;
    ggml_backend_t started = nullptr; // decision 564: that device's backend, started before the audio part is put on it
    std::string mmproj_path;
    int n_threads = 4;
    std::atomic<bool> stop{false};
    std::atomic<bool> drop{false}; // only what is being written now is not wanted any more (decision 653)
    int nodes = 0; // the audio encoder's steps, counted (droppable)
    long read_ms = 0, write_ms = 0; // decision 472: reading a piece (its audio and prompt) and writing its text, summed
    ~Asr() {
        if (smpl) llama_sampler_free(smpl);
        if (mtmd) mtmd_free(mtmd);
        if (started) ggml_backend_free(started);
        if (ctx) llama_free(ctx);
        if (model) llama_model_free(model);
    }
};

// Live captions (decision 653): hearing a piece is most of the work, and a draft nobody wants any more must not finish it.
// The encoder asks every few steps – often in its first ones, the convolutions, which take most of its time – and the text
// model between its own. What they leave behind is never read.
static bool hear_step(ggml_tensor *, bool ask, void *p) {
    auto *a = static_cast<Asr *>(p);
    if (ask) return ++a->nodes % (a->nodes <= 48 ? 6 : 48) == 0;
    return !(a->stop || a->drop);
}
static bool read_step(void *p) {
    auto *a = static_cast<Asr *>(p);
    return a->stop || a->drop;
}

static Asr *load_on(const std::string &model, const std::string &mmproj, int n_threads, std::string &err, ggml_backend_dev_t dev, int lanes = 1, ggml_backend_dev_t hear = nullptr, bool droppable = false);

/** The audio part made again on the CPU (decision 484): the device it was on failed. False when that cannot be done either. */
static bool hear_on_cpu(Asr *a) {
    if (!a || !a->hear) return false;
    mtmd_context_params mcp = mtmd_context_params_default();
    mcp.use_gpu = false;
    mcp.print_timings = false;
    mcp.n_threads = a->n_threads;
    mcp.warmup = false;
    mtmd_context *m = mtmd_init_from_file(a->mmproj_path.c_str(), a->model, mcp);
    if (!m) return false;
    mtmd_free(a->mtmd);
    a->mtmd = m;
    a->hear = nullptr;
    a->backend = "cpu (hearing went back to the CPU: the " + std::string(a->backend.find("npu") != std::string::npos ? "NPU" : "GPU") + " failed while reading the audio)";
    return true;
}

Asr *load(const std::string &model, const std::string &mmproj, int n_threads, std::string &err, void *device, int lanes, void *hear_device, bool droppable) {
    auto dev = static_cast<ggml_backend_dev_t>(device);
    if (!dev && hear_device) return load_on(model, mmproj, n_threads, err, nullptr, lanes, static_cast<ggml_backend_dev_t>(hear_device));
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
        a = load_on(model, mmproj, n_threads, err, nullptr, lanes);
        if (a) a->backend = "cpu (the NPU could not load it: " + (why.empty() ? std::string("no reason given") : why) + ")";
        return a;
    }
    return load_on(model, mmproj, n_threads, err, nullptr, lanes, nullptr, droppable);
}

std::string where(const Asr *a) { return a ? a->backend : ""; }
void set_where(Asr *a, const std::string &backend) {
    if (a) a->backend = backend;
}

static Asr *load_on(const std::string &model, const std::string &mmproj, int n_threads, std::string &err, ggml_backend_dev_t dev, int lanes, ggml_backend_dev_t hear, bool droppable) {
    auto a = std::make_unique<Asr>();
    a->mmproj_path = mmproj;
    a->n_threads = n_threads > 0 ? n_threads : 4;
    a->lanes = std::max(1, std::min(8, lanes));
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
    // several lanes (decision 472): each sequence its own 1536 (a piece is under 1,300), the memory kept apart per
    // sequence – they share nothing, and a unified buffer would be read whole for each
    cp.n_ctx = a->lanes > 1 ? 1536 * (uint32_t) a->lanes : 2048;
    cp.n_batch = cp.n_ubatch = a->n_batch;
    cp.n_seq_max = (uint32_t) a->lanes;
    cp.kv_unified = false;
    cp.n_threads = cp.n_threads_batch = n_threads > 0 ? n_threads : 4;
    cp.no_perf = true;
    a->ctx = llama_init_from_model(a->model, cp);
    if (!a->ctx) {
        err = "llama.cpp could not make a context for the speech model (too little memory free?)";
        return nullptr;
    }
    mtmd_context_params mcp = mtmd_context_params_default();
    if (droppable) {
        llama_set_abort_callback(a->ctx, read_step, a.get());
        mcp.cb_eval = hear_step;
        mcp.cb_eval_user_data = a.get();
    }
    // the audio encoder where the model is – or, decision 484, on a device of its own while the text is the CPU's
    ggml_backend_dev_t enc = hear ? hear : dev;
    mcp.use_gpu = enc != nullptr;
    mcp.device = enc;
    mcp.print_timings = false;
    mcp.n_threads = cp.n_threads;
    mcp.warmup = false;
    const bool npu = hear && std::string(ggml_backend_dev_name(hear)).rfind("HTP", 0) == 0;
    // decision 562: on the GPU without flash attention – its attention programs are what Adreno drivers refused before
    // (437: CL_INVALID_WORK_GROUP_SIZE; the backend itself lists compilers they crash). The same text either way
    if (hear && !npu) mcp.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_DISABLED;
    // decision 564: mtmd puts the weights on the device before it starts the device's backend, and the OpenCL backend reads
    // its memory alignment from what only that start makes: a null pointer, and the process ended (SIGSEGV in
    // buffer_type_get_alignment). A chat model on the GPU starts it itself; here the text is the CPU's, so it is started first
    if (hear && !npu) a->started = ggml_backend_dev_init(hear, nullptr);
    if (!hear || npu || a->started) a->mtmd = mtmd_init_from_file(mmproj.c_str(), a->model, mcp);
    if (hear) {
        if (a->mtmd) {
            a->hear = hear;
            const bool cpu = ggml_backend_dev_type(hear) == GGML_BACKEND_DEVICE_TYPE_CPU; // the host test's stand-in
            a->backend = std::string("cpu+") + (npu ? "npu" : cpu ? "cpu" : "gpu") + " (hearing on " + ggml_backend_dev_name(hear) + ")";
        } else {
            // that device would not take the audio part: the CPU does, and says why
            mcp.use_gpu = false;
            mcp.device = nullptr;
            mcp.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_AUTO;
            a->mtmd = mtmd_init_from_file(mmproj.c_str(), a->model, mcp);
            a->backend = std::string("cpu (the ") + (npu ? "NPU" : "GPU") + " could not take the audio part)";
        }
    }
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
void drop(Asr *a, bool on) {
    if (a) a->drop = on;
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

std::vector<size_t> hear_again(const float *pcm, size_t from, size_t to, const std::string &text, int level) {
    std::vector<size_t> ends;
    const double s = (double) (to - from) / RATE;
    if (level >= 2 || s < 6 || (text.empty() && level > 0)) return ends;
    size_t letters = 0; // the punctuation of a line like "あ。" is not what was said
    for (size_t i = 0; i < text.size(); i++) {
        const unsigned char ch = (unsigned char) text[i];
        if (ch < 0x80 ? std::isalnum(ch) != 0 : (ch & 0xC0) == 0x80 ? false : text.compare(i, 3, "。") != 0 && text.compare(i, 3, "、") != 0) letters++;
    }
    if ((double) letters >= s * 3 / 4) return ends; // slow speech is 2 letters a second and more
    for (size_t e : cut_points(pcm + from, to - from, s > 10 ? 8 : 4)) ends.push_back(from + e);
    if (ends.size() < 2) ends.clear();
    return ends;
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

size_t squeeze_pauses(const float *pcm, size_t n, float silence, std::vector<float> &out, int min_ms, int keep_ms) {
    const size_t frame = RATE / 50; // 20 ms
    const size_t frames = n / frame;
    const size_t min_f = (size_t) std::max(1, min_ms / 20), keep_f = (size_t) std::max(0, keep_ms / 20);
    if (min_f <= 2 * keep_f) return 0;
    std::vector<std::pair<size_t, size_t>> drop; // sample ranges [a, b) taken out
    size_t f = 0;
    while (f < frames) {
        if (rms(pcm + f * frame, frame) > silence) {
            f++;
            continue;
        }
        size_t g = f;
        while (g < frames && rms(pcm + g * frame, frame) <= silence) g++;
        if (g - f >= min_f) drop.emplace_back((f + keep_f) * frame, (g - keep_f) * frame);
        f = g;
    }
    if (drop.empty()) return 0;
    out.clear();
    out.reserve(n);
    size_t at = 0;
    for (auto &d : drop) {
        out.insert(out.end(), pcm + at, pcm + d.first);
        at = d.second;
    }
    out.insert(out.end(), pcm + at, pcm + n);
    return out.size();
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
        t.piece_s = 8;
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
    const auto r0 = std::chrono::steady_clock::now();
    a->nodes = 0;
    const bool unread = mtmd_helper_eval_chunks(a->mtmd, a->ctx, chunks.get(), 0, 0, a->n_batch, true, &n_past);
    if (a->stop || a->drop) return false; // (hear_step, read_step: it may have ended halfway)
    if (unread) {
        // decision 484: the device hearing it failed – once more with the audio part on the CPU
        bool again = hear_on_cpu(a);
        if (again) {
            llama_memory_seq_rm(llama_get_memory(a->ctx), 0, -1, -1);
            chunks.reset(mtmd_input_chunks_init());
            n_past = 0;
            again = !mtmd_tokenize(a->mtmd, chunks.get(), &txt, bitmaps, 1) && !mtmd_helper_eval_chunks(a->mtmd, a->ctx, chunks.get(), 0, 0, a->n_batch, true, &n_past);
        }
        if (!again) {
            err = "could not read the audio";
            return false;
        }
    }
    const auto w0 = std::chrono::steady_clock::now();
    a->read_ms += (long) std::chrono::duration_cast<std::chrono::milliseconds>(w0 - r0).count();
    // speech is ~3 words a second; a piece's text is never near this unless the model loops
    const int max_tokens = (int) (n / RATE) * 12 + 48;
    llama_batch batch = llama_batch_init(1, 0, 1);
    std::string pending;
    bool ok = true;
    for (int i = 0; i < max_tokens; i++) {
        if (a->stop || a->drop) {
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
            if (!a->stop && !a->drop) err = "the speech model stopped (decode)";
            ok = false;
            break;
        }
    }
    llama_batch_free(batch);
    a->write_ms += (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - w0).count();
    out = tidy(out, tu.repeats);
    if (!o.language.empty()) out = "language " + o.language + "<asr_text>" + out;
    return ok;
}

// the token with the highest score: what the greedy sampler takes, read from one row of a batch
static llama_token best_token(const float *logits, int n_vocab) {
    int best = 0;
    for (int v = 1; v < n_vocab; v++)
        if (logits[v] > logits[best]) best = v;
    return best;
}

/**
 * Decision 472: up to `lanes` pieces written at once. Each lane is a sequence of its own: it reads its piece (the
 * audio and the prompt, alone), then every step decodes one token of each lane in one batch, so the weights are read
 * once for all of them. Pieces go to lanes in order (a lane takes the next piece when its own is done), and are handed
 * on in order. A piece that came out next to empty is replaced by shorter ones (decision 563: hear_again).
 */
static std::string transcribe_lanes(Asr *a, const float *pcm, size_t n, const Opts &o, const std::function<void(const Piece &)> &on_piece) {
    auto t0 = std::chrono::steady_clock::now();
    std::vector<size_t> cuts = cut_points(pcm, n, std::min(o.piece_s, tuning(o.kind).piece_s));
    const Tuning tu = tuning(o.kind);
    const float gain = o.gain > 0 ? o.gain : level_gain(pcm, n, tu.max_gain);
    const int L = std::max(1, std::min(o.lanes, a->lanes));
    const int n_vocab = llama_vocab_n_tokens(a->vocab);
    llama_memory_t mem = llama_get_memory(a->ctx);
    struct Work {
        size_t from = 0, to = 0;
        int level = 0; // how often it was cut again
        char state = 0; // 0 waiting, 1 in a lane, 2 done
        Piece res;
    };
    std::vector<Work> work(cuts.size());
    for (size_t i = 0; i < cuts.size(); i++) work[i].from = i ? cuts[i - 1] : 0, work[i].to = cuts[i];
    size_t emitted = 0;
    auto emit = [&]() {
        while (emitted < work.size() && work[emitted].state == 2) on_piece(work[emitted++].res);
    };
    struct Lane {
        bool active = false;
        size_t piece = 0;
        llama_pos n_past = 0;
        llama_token next = 0;
        std::string out;
        int count = 0, max_tokens = 0;
    };
    std::vector<Lane> lanes((size_t) L);
    std::vector<float> loud, squeezed;
    bool cancelled = false;
    auto finish = [&](Lane &ln) {
        Work &w = work[ln.piece];
        Piece &p = w.res;
        std::string out = tidy(ln.out, tu.repeats);
        if (!o.language.empty()) out = "language " + o.language + "<asr_text>" + out;
        parse_output(out, p.language, p.text);
        w.state = 2;
        ln.active = false;
        const std::vector<size_t> ends = hear_again(pcm, w.from, w.to, p.text, w.level);
        if (!ends.empty()) {
            std::vector<Work> parts(ends.size());
            for (size_t k = 0; k < ends.size(); k++) parts[k].from = k ? ends[k - 1] : w.from, parts[k].to = ends[k], parts[k].level = w.level + 1;
            const size_t at = ln.piece;
            work.erase(work.begin() + (long) at);
            work.insert(work.begin() + (long) at, parts.begin(), parts.end());
            for (Lane &other : lanes)
                if (other.active && other.piece > at) other.piece += parts.size() - 1;
        }
        emit();
    };
    // a lane takes the next piece that is not silence, and reads it; "" or the error
    auto start = [&](int l) -> std::string {
        Lane &ln = lanes[(size_t) l];
        for (size_t i = emitted; i < work.size(); i++) {
            Work &w = work[i];
            if (w.state) continue;
            w.state = 1;
            Piece &p = w.res;
            p.start = (double) w.from / RATE;
            p.end = (double) w.to / RATE;
            p.language = o.language;
            const size_t len = w.to - w.from;
            const float *src = pcm + w.from;
            if (gain != 1.f) {
                loud.resize(len);
                for (size_t k = 0; k < len; k++) loud[k] = std::clamp(src[k] * gain, -1.f, 1.f);
                src = loud.data();
            }
            if (is_silent(src, len, tu.silence)) {
                w.state = 2;
                emit();
                continue;
            }
            size_t len_in = len;
            if (o.squeeze) {
                if (size_t m = squeeze_pauses(src, len, tu.silence, squeezed)) src = squeezed.data(), len_in = m;
            }
            std::string ctx;
            if (!o.words.empty()) ctx = "Words that may come up: " + o.words;
                        std::string prompt = "<|im_start|>system\n" + ctx + "<|im_end|>\n<|im_start|>user\n" + mtmd_get_marker(a->mtmd) + "<|im_end|>\n<|im_start|>assistant\n";
            if (!o.language.empty()) prompt += "language " + o.language + "<asr_text>";
            llama_memory_seq_rm(mem, l, -1, -1);
            std::unique_ptr<mtmd_bitmap, void (*)(mtmd_bitmap *)> bmp(mtmd_bitmap_init_from_audio(len_in, src), mtmd_bitmap_free);
            std::unique_ptr<mtmd_input_chunks, void (*)(mtmd_input_chunks *)> chunks(mtmd_input_chunks_init(), mtmd_input_chunks_free);
            mtmd_input_text txt{prompt.c_str(), prompt.size(), true, true};
            const mtmd_bitmap *bitmaps[1] = {bmp.get()};
            if (int r = mtmd_tokenize(a->mtmd, chunks.get(), &txt, bitmaps, 1)) return "could not prepare the audio (" + std::to_string(r) + ")";
            llama_pos n_past = 0;
            const auto r0 = std::chrono::steady_clock::now();
            if (mtmd_helper_eval_chunks(a->mtmd, a->ctx, chunks.get(), 0, l, a->n_batch, true, &n_past)) {
                // decision 484: the device hearing it failed – once more with the audio part on the CPU
                if (!hear_on_cpu(a)) return "could not read the audio";
                llama_memory_seq_rm(mem, l, -1, -1);
                chunks.reset(mtmd_input_chunks_init());
                n_past = 0;
                if (mtmd_tokenize(a->mtmd, chunks.get(), &txt, bitmaps, 1) || mtmd_helper_eval_chunks(a->mtmd, a->ctx, chunks.get(), 0, l, a->n_batch, true, &n_past)) return "could not read the audio";
            }
            a->read_ms += (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - r0).count();
            ln = Lane();
            ln.active = true;
            ln.piece = i;
            ln.n_past = n_past;
            ln.next = best_token(llama_get_logits_ith(a->ctx, -1), n_vocab);
            ln.max_tokens = (int) (len / RATE) * 12 + 48;
            return "";
        }
        return "";
    };
    llama_batch batch = llama_batch_init(L, 0, 1);
    std::vector<int> in_batch;
    std::string err;
    for (;;) {
        if (a->stop || a->drop) {
            cancelled = true;
            break;
        }
        for (int l = 0; l < L && err.empty(); l++)
            if (!lanes[(size_t) l].active) err = start(l);
        if (!err.empty()) break;
        // each lane's next token: the end, a loop, its most, or one more to decode with the others
        batch.n_tokens = 0;
        in_batch.clear();
        for (int l = 0; l < L; l++) {
            Lane &ln = lanes[(size_t) l];
            if (!ln.active) continue;
            const llama_token tok = ln.next;
            if (llama_vocab_is_eog(a->vocab, tok)) {
                finish(ln);
                continue;
            }
            char buf[256];
            int k = llama_token_to_piece(a->vocab, tok, buf, sizeof(buf), 0, true);
            if (k > 0) ln.out.append(buf, (size_t) k);
            ln.count++;
            if ((ln.count & 15) == 0) {
                size_t keep = loop_cut(ln.out, tu.repeats);
                if (keep < ln.out.size()) {
                    ln.out.resize(keep);
                    finish(ln);
                    continue;
                }
            }
            if (ln.count >= ln.max_tokens) {
                finish(ln);
                continue;
            }
            const int b = batch.n_tokens++;
            batch.token[b] = tok;
            batch.pos[b] = ln.n_past++;
            batch.n_seq_id[b] = 1;
            batch.seq_id[b][0] = l;
            batch.logits[b] = 1;
            in_batch.push_back(l);
        }
        if (batch.n_tokens == 0) {
            bool any = false;
            for (const Lane &ln : lanes) any = any || ln.active;
            if (!any && emitted >= work.size()) break;
            continue; // lanes finished this step: they take their next pieces first
        }
        const auto w0 = std::chrono::steady_clock::now();
        if (llama_decode(a->ctx, batch)) {
            err = "the speech model stopped (decode)";
            break;
        }
        a->write_ms += (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - w0).count();
        for (int b = 0; b < (int) in_batch.size(); b++) lanes[(size_t) in_batch[(size_t) b]].next = best_token(llama_get_logits_ith(a->ctx, b), n_vocab);
    }
    llama_batch_free(batch);
    if (!err.empty()) return "{\"error\":\"" + json_escape(err) + "\"}";
    long ms = (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    char f[200];
    snprintf(f, sizeof(f), "{\"pieces\":%d,\"seconds\":%.2f,\"ms\":%ld,\"audioMs\":%ld,\"textMs\":%ld,\"cancelled\":%s,\"lanes\":%d,\"backend\":\"", (int) emitted, (double) n / RATE, ms, a->read_ms, a->write_ms, cancelled ? "true" : "false", L);
    return f + json_escape(a->backend) + "\"}";
}

std::string transcribe(Asr *a, const float *pcm, size_t n, const Opts &o, const std::function<void(const Piece &)> &on_piece) {
    if (!a) return "{\"error\":\"no speech model\"}";
    if (o.from_s > 0) {
        Opts rest = o;
        rest.from_s = 0;
        rest.gain = level_gain(pcm, n, tuning(o.kind).max_gain);
        const size_t skip = std::min(n, (size_t) std::llround(o.from_s * RATE));
        const double from = (double) skip / RATE;
        return transcribe(a, pcm + skip, n - skip, rest, [&](const Piece &p) {
            Piece q = p;
            q.start += from;
            q.end += from;
            if (q.end > q.start) on_piece(q); // (nothing was left)
        });
    }
    a->read_ms = a->write_ms = 0; // (a->stop is not cleared: a Stop while the model loaded counts – decision 565)
    // several pieces at once on the CPU (decision 472)
    if (std::min(o.lanes, a->lanes) > 1) {
        return transcribe_lanes(a, pcm, n, o, on_piece);
    }
    auto t0 = std::chrono::steady_clock::now();
    std::vector<size_t> cuts = cut_points(pcm, n, std::min(o.piece_s, tuning(o.kind).piece_s));
    const Tuning tu = tuning(o.kind);
    const float gain = o.gain > 0 ? o.gain : level_gain(pcm, n, tu.max_gain); // a quiet recording is raised, or its pieces read as silence
    std::vector<float> loud, squeezed;
    size_t from = 0;
    int pieces = 0;
    bool cancelled = false;
    std::vector<std::pair<size_t, int>> left; // the pieces' ends and how often each was cut again, the next one last
    for (size_t i = cuts.size(); i-- > 0;) left.emplace_back(cuts[i], 0);
    while (!left.empty()) {
        const size_t c = left.back().first;
        const int level = left.back().second;
        left.pop_back();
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
                        size_t len = c - from;
            if (o.squeeze) {
                if (size_t m = squeeze_pauses(src, len, tu.silence, squeezed)) src = squeezed.data(), len = m;
            }
            if (!run_piece(a, src, len, o, tu, ctx, out, err)) {
                if (!err.empty()) return "{\"error\":\"" + json_escape(err) + "\"}";
                cancelled = true;
                break;
            }
            parse_output(out, p.language, p.text);
            const std::vector<size_t> ends = hear_again(pcm, from, c, p.text, level);
            if (!ends.empty()) {
                for (size_t i = ends.size(); i-- > 0;) left.emplace_back(ends[i], level + 1);
                continue;
            }
        }
        on_piece(p);
        pieces++;
        from = c;
    }
    long ms = (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    char f[200];
    snprintf(f, sizeof(f), "{\"pieces\":%d,\"seconds\":%.2f,\"ms\":%ld,\"audioMs\":%ld,\"textMs\":%ld,\"cancelled\":%s,\"backend\":\"", pieces, (double) n / RATE, ms, a->read_ms, a->write_ms, cancelled ? "true" : "false");
    return f + json_escape(a->backend) + "\"}";
}

} // namespace asr
} // namespace chronicle
