// libasr_npu.so: Qwen3-ASR 0.6B on the Snapdragon 8 Elite's NPU (decision 426), from litert-community's standalone
// LiteRT graph built ahead of time for that chip. A program of its own, as libanima_engine.so is: a crash on the NPU
// ends it and not the app, and stopping it gives its memory back.
//
//   libasr_npu.so --model M.tflite --vocab vocab.json --lib_dir DIR --pcm audio.f32 [--accel npu|cpu|gpu] [--lang X]
//                 [--gain G]
//
// DIR holds libLiteRt.so and LiteRT's Qualcomm dispatch library (the app's native library folder); Qualcomm's own
// runtime is found on LD_LIBRARY_PATH and ADSP_LIBRARY_PATH, as the image engines find it. audio.f32 is the app's
// 16 kHz mono float samples, raised by G (clipped to ±1) as the app's volume rule says. Each stdin line "start end" (sample indices, at most 5 s apart) is one piece; stdout says,
// one JSON object a line:
//   {"ready":true,"ms":…,"accel":"npu","full":true}      once the model is loaded
//   {"piece":i,"hex":"…","tokens":n,"ms":…}               the model's answer for piece i, its bytes as hex
//   {"error":"…"}                                          and then it ends
// LiteRT is opened with dlopen, so this program needs no LiteRT at build time; only the C functions it calls are
// declared here, as LiteRT 2.4's litert/c headers declare them (Apache-2.0).
#include <dlfcn.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

#include "front.h"

using namespace chronicle::asr_npu;

namespace {

// ---- the LiteRT C API, as far as this program uses it (litert/c/*.h of LiteRT 2.4.1)
typedef int LiteRtStatus;  // kLiteRtStatusOk = 0
typedef struct LiteRtEnvironmentT *LiteRtEnvironment;
typedef struct LiteRtModelT *LiteRtModel;
typedef struct LiteRtSignatureT *LiteRtSignature;
typedef struct LiteRtTensorT *LiteRtTensor;
typedef struct LiteRtOptionsT *LiteRtOptions;
typedef struct LiteRtCompiledModelT *LiteRtCompiledModel;
typedef struct LiteRtTensorBufferT *LiteRtTensorBuffer;
typedef struct LiteRtTensorBufferRequirementsT *LiteRtTensorBufferRequirements;
typedef size_t LiteRtParamIndex;

struct LiteRtAny {
    int type;  // kLiteRtAnyTypeString = 8
    union {
        bool bool_value;
        int64_t int_value;
        double real_value;
        const char *str_value;
        const void *ptr_value;
    };
};
static_assert(sizeof(LiteRtAny) == 16, "LiteRtAny");
struct LiteRtEnvOption {
    int tag;  // kLiteRtEnvOptionTagDispatchLibraryDir = 1
    LiteRtAny value;
};
static_assert(sizeof(LiteRtEnvOption) == 24, "LiteRtEnvOption");
struct LiteRtLayout {
    unsigned int rank : 7;
    unsigned int has_strides : 1;
    int32_t dimensions[8];
    uint32_t strides[8];
};
struct LiteRtRankedTensorType {
    int element_type;
    LiteRtLayout layout;
};
static_assert(sizeof(LiteRtRankedTensorType) == 72, "LiteRtRankedTensorType");

constexpr int kAnyString = 8, kTagDispatchDir = 1, kTagCompilerPluginDir = 0;
constexpr int kAccelCpu = 1, kAccelGpu = 2, kAccelNpu = 4;
constexpr int kLockRead = 0, kLockWrite = 1;

struct Api {
    LiteRtStatus (*CreateEnvironment)(int, const LiteRtEnvOption *, LiteRtEnvironment *);
    void (*DestroyEnvironment)(LiteRtEnvironment);
    LiteRtStatus (*CreateModelFromFile)(LiteRtEnvironment, const char *, LiteRtModel *);
    void (*DestroyModel)(LiteRtModel);
    LiteRtStatus (*GetNumModelSignatures)(LiteRtModel, LiteRtParamIndex *);
    LiteRtStatus (*GetModelSignature)(LiteRtModel, LiteRtParamIndex, LiteRtSignature *);
    LiteRtStatus (*GetSignatureKey)(LiteRtSignature, const char **);
    LiteRtStatus (*GetNumSignatureInputs)(LiteRtSignature, LiteRtParamIndex *);
    LiteRtStatus (*GetSignatureInputName)(LiteRtSignature, LiteRtParamIndex, const char **);
    LiteRtStatus (*GetSignatureInputTensorByIndex)(LiteRtSignature, LiteRtParamIndex, LiteRtTensor *);
    LiteRtStatus (*GetNumSignatureOutputs)(LiteRtSignature, LiteRtParamIndex *);
    LiteRtStatus (*GetSignatureOutputTensorByIndex)(LiteRtSignature, LiteRtParamIndex, LiteRtTensor *);
    LiteRtStatus (*GetRankedTensorType)(LiteRtTensor, LiteRtRankedTensorType *);
    LiteRtStatus (*CreateOptions)(LiteRtOptions *);
    void (*DestroyOptions)(LiteRtOptions);
    LiteRtStatus (*SetOptionsHardwareAccelerators)(LiteRtOptions, int);
    LiteRtStatus (*CreateCompiledModel)(LiteRtEnvironment, LiteRtModel, LiteRtOptions, LiteRtCompiledModel *);
    void (*DestroyCompiledModel)(LiteRtCompiledModel);
    LiteRtStatus (*GetCompiledModelInputBufferRequirements)(LiteRtCompiledModel, LiteRtParamIndex, LiteRtParamIndex,
                                                            LiteRtTensorBufferRequirements *);
    LiteRtStatus (*GetCompiledModelOutputBufferRequirements)(LiteRtCompiledModel, LiteRtParamIndex, LiteRtParamIndex,
                                                             LiteRtTensorBufferRequirements *);
    LiteRtStatus (*CreateManagedTensorBufferFromRequirements)(LiteRtEnvironment, const LiteRtRankedTensorType *,
                                                              LiteRtTensorBufferRequirements, LiteRtTensorBuffer *);
    void (*DestroyTensorBuffer)(LiteRtTensorBuffer);
    LiteRtStatus (*LockTensorBuffer)(LiteRtTensorBuffer, void **, int);
    LiteRtStatus (*UnlockTensorBuffer)(LiteRtTensorBuffer);
    LiteRtStatus (*RunCompiledModel)(LiteRtCompiledModel, LiteRtParamIndex, size_t, LiteRtTensorBuffer *, size_t,
                                     LiteRtTensorBuffer *);
    LiteRtStatus (*CompiledModelIsFullyAccelerated)(LiteRtCompiledModel, bool *);  // optional
};

std::string json_str(const std::string &s) {
    std::string o = "\"";
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') o += '\\', o += char(c);
        else if (c == '\n') o += "\\n";
        else if (c < 0x20) {
            char b[8];
            snprintf(b, sizeof b, "\\u%04x", c);
            o += b;
        } else o += char(c);
    }
    return o + "\"";
}

// LiteRT's own messages (decision 455): kept by its sink logger, so an error can say what LiteRT said, not only which
// step failed. The Qualcomm dispatch logs to Android's log instead; the app adds those lines.
typedef struct LiteRtLoggerT *LiteRtLogger;
struct Sink {
    LiteRtLogger logger = nullptr;
    LiteRtStatus (*size)(LiteRtLogger, size_t *) = nullptr;
    LiteRtStatus (*message)(LiteRtLogger, size_t, const char **) = nullptr;
} g_sink;

/** The last few things LiteRT logged, one line each ("" when none). They also go to stderr whole. */
std::string litert_said() {
    if (!g_sink.logger || !g_sink.size || !g_sink.message) return "";
    size_t n = 0;
    if (g_sink.size(g_sink.logger, &n) || !n) return "";
    std::vector<std::string> lines;
    for (size_t i = 0; i < n; i++) {
        const char *m = nullptr;
        if (g_sink.message(g_sink.logger, i, &m) || !m || !*m) continue;
        std::string t = m;
        while (!t.empty() && (t.back() == '\n' || t.back() == ' ')) t.pop_back();
        fprintf(stderr, "litert: %s\n", t.c_str());
        if (t.size() > 240) t = t.substr(0, 240) + "…";
        lines.push_back(t);
    }
    std::string out;
    for (size_t i = lines.size() > 6 ? lines.size() - 6 : 0; i < lines.size(); i++) out += (out.empty() ? "" : " | ") + lines[i];
    return out;
}

// The engine's own lines go to the app through a copy of stdout made at start (decision 458); stdout itself is sent to
// stderr (the log), because Qualcomm's runtime prints there too ("0.0ms"), and the app read such a line as the
// engine's and stopped.
FILE *g_json = nullptr;
FILE *json_out() { return g_json ? g_json : stdout; }

[[noreturn]] void fail(const std::string &why) {
    const std::string said = litert_said();
    fprintf(json_out(), "{\"error\":%s}\n", json_str(said.empty() ? why : why + " – LiteRT: " + said).c_str());
    fflush(json_out());
    _exit(1);
}

#define LOAD(api, lib, name)                                                                    \
    do {                                                                                        \
        *(void **)&(api).name = dlsym(lib, "LiteRt" #name);                                     \
        if (!(api).name) fail("this LiteRT has no LiteRt" #name);                               \
    } while (0)

Api load_api(const std::string &dir) {
    const std::string path = dir + "/libLiteRt.so";
    void *lib = dlopen(path.c_str(), RTLD_NOW | RTLD_GLOBAL);
    if (!lib) fail(std::string("LiteRT did not load: ") + dlerror());
    Api a{};
    LOAD(a, lib, CreateEnvironment);
    LOAD(a, lib, DestroyEnvironment);
    LOAD(a, lib, CreateModelFromFile);
    LOAD(a, lib, DestroyModel);
    LOAD(a, lib, GetNumModelSignatures);
    LOAD(a, lib, GetModelSignature);
    LOAD(a, lib, GetSignatureKey);
    LOAD(a, lib, GetNumSignatureInputs);
    LOAD(a, lib, GetSignatureInputName);
    LOAD(a, lib, GetSignatureInputTensorByIndex);
    LOAD(a, lib, GetNumSignatureOutputs);
    LOAD(a, lib, GetSignatureOutputTensorByIndex);
    LOAD(a, lib, GetRankedTensorType);
    LOAD(a, lib, CreateOptions);
    LOAD(a, lib, DestroyOptions);
    LOAD(a, lib, SetOptionsHardwareAccelerators);
    LOAD(a, lib, CreateCompiledModel);
    LOAD(a, lib, DestroyCompiledModel);
    LOAD(a, lib, GetCompiledModelInputBufferRequirements);
    LOAD(a, lib, GetCompiledModelOutputBufferRequirements);
    LOAD(a, lib, CreateManagedTensorBufferFromRequirements);
    LOAD(a, lib, DestroyTensorBuffer);
    LOAD(a, lib, LockTensorBuffer);
    LOAD(a, lib, UnlockTensorBuffer);
    LOAD(a, lib, RunCompiledModel);
    *(void **)&a.CompiledModelIsFullyAccelerated = dlsym(lib, "LiteRtCompiledModelIsFullyAccelerated");
    // its log, kept (all optional: an older LiteRT just says less)
    LiteRtStatus (*use_sink)() = nullptr;
    LiteRtLogger (*get_default)() = nullptr;
    LiteRtStatus (*set_min)(LiteRtLogger, int8_t) = nullptr;
    *(void **)&use_sink = dlsym(lib, "LiteRtUseSinkLogger");
    *(void **)&get_default = dlsym(lib, "LiteRtGetDefaultLogger");
    *(void **)&set_min = dlsym(lib, "LiteRtSetMinLoggerSeverity");
    *(void **)&g_sink.size = dlsym(lib, "LiteRtGetSinkLoggerSize");
    *(void **)&g_sink.message = dlsym(lib, "LiteRtGetSinkLoggerMessage");
    if (use_sink && get_default && use_sink() == 0) {
        g_sink.logger = get_default();
        if (set_min && g_sink.logger) set_min(g_sink.logger, 1);  // kLiteRtLogSeverityInfo
    }
    return a;
}

long long now_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch())
            .count();
}

/** One signature of the compiled model: its index, and a buffer for each input and output, in the graph's order. */
struct Sig {
    LiteRtParamIndex index = 0;
    std::vector<std::string> in_names;
    std::vector<LiteRtTensorBuffer> in, out;
    std::vector<size_t> in_bytes, out_bytes;

    int input(const std::string &name) const {
        for (size_t i = 0; i < in_names.size(); i++)
            if (in_names[i] == name) return int(i);
        fail("the model's graph has no input " + name);
    }
};

size_t bytes_of(const LiteRtRankedTensorType &t) {
    size_t n = 4;  // float32 and int32 are what these graphs take and give
    for (unsigned i = 0; i < t.layout.rank; i++) n *= size_t(t.layout.dimensions[i] < 0 ? 1 : t.layout.dimensions[i]);
    return n;
}

Sig make_sig(const Api &a, LiteRtEnvironment env, LiteRtModel model, LiteRtCompiledModel cm, const char *key) {
    LiteRtParamIndex n = 0;
    a.GetNumModelSignatures(model, &n);
    for (LiteRtParamIndex s = 0; s < n; s++) {
        LiteRtSignature sig;
        const char *k = nullptr;
        if (a.GetModelSignature(model, s, &sig) || a.GetSignatureKey(sig, &k) || !k || strcmp(k, key) != 0) continue;
        Sig out;
        out.index = s;
        LiteRtParamIndex ni = 0, no = 0;
        a.GetNumSignatureInputs(sig, &ni);
        a.GetNumSignatureOutputs(sig, &no);
        for (LiteRtParamIndex i = 0; i < ni; i++) {
            const char *name = "";
            LiteRtTensor t;
            LiteRtRankedTensorType type;
            LiteRtTensorBufferRequirements req;
            LiteRtTensorBuffer buf;
            a.GetSignatureInputName(sig, i, &name);
            if (a.GetSignatureInputTensorByIndex(sig, i, &t) || a.GetRankedTensorType(t, &type) ||
                a.GetCompiledModelInputBufferRequirements(cm, s, i, &req) ||
                a.CreateManagedTensorBufferFromRequirements(env, &type, req, &buf))
                fail(std::string("no buffer for the ") + key + " graph's input " + name);
            out.in_names.push_back(name ? name : "");
            out.in.push_back(buf);
            out.in_bytes.push_back(bytes_of(type));
        }
        for (LiteRtParamIndex i = 0; i < no; i++) {
            LiteRtTensor t;
            LiteRtRankedTensorType type;
            LiteRtTensorBufferRequirements req;
            LiteRtTensorBuffer buf;
            if (a.GetSignatureOutputTensorByIndex(sig, i, &t) || a.GetRankedTensorType(t, &type) ||
                a.GetCompiledModelOutputBufferRequirements(cm, s, i, &req) ||
                a.CreateManagedTensorBufferFromRequirements(env, &type, req, &buf))
                fail(std::string("no buffer for the ") + key + " graph's output");
            out.out.push_back(buf);
            out.out_bytes.push_back(bytes_of(type));
        }
        return out;
    }
    fail(std::string("the model has no ") + key + " graph");
}

void write_in(const Api &a, const Sig &s, int i, const void *src, size_t n) {
    if (n != s.in_bytes[i]) fail("an input of the wrong size for " + s.in_names[i]);
    void *p = nullptr;
    if (a.LockTensorBuffer(s.in[i], &p, kLockWrite) || !p) fail("cannot write the input " + s.in_names[i]);
    memcpy(p, src, n);
    a.UnlockTensorBuffer(s.in[i]);
}

// LiteRT loads the NPU's part on the first run, so an NPU that cannot take the graph is found here
std::string g_accel = "npu";

void run(const Api &a, LiteRtCompiledModel cm, Sig &s, const char *what) {
    if (a.RunCompiledModel(cm, s.index, s.in.size(), s.in.data(), s.out.size(), s.out.data()))
        fail(g_accel == "npu" ? std::string("the NPU could not run the model's ") + what + " graph"
                              : std::string("the ") + what + " graph did not run");
}

}  // namespace

int main(int argc, char **argv) {
    // a stdout of the engine's own; anything else printed to stdout goes to the log (decision 458)
    const int json_fd = dup(STDOUT_FILENO);
    if (json_fd >= 0) {
        if (FILE *f = fdopen(json_fd, "w")) {
            g_json = f;
            dup2(STDERR_FILENO, STDOUT_FILENO);
        } else {
            close(json_fd);
        }
    }
    std::string model, vocab, lib_dir, pcm_path, accel = "npu", lang;
    float gain = 1.0f;
    for (int i = 1; i + 1 < argc; i += 2) {
        const std::string k = argv[i], v = argv[i + 1];
        if (k == "--model") model = v;
        else if (k == "--vocab") vocab = v;
        else if (k == "--lib_dir") lib_dir = v;
        else if (k == "--pcm") pcm_path = v;
        else if (k == "--accel") accel = v;
        else if (k == "--lang") lang = v;
        else if (k == "--gain") gain = std::max(0.0f, std::min(1000.0f, std::strtof(v.c_str(), nullptr)));
    }
    if (model.empty() || vocab.empty() || lib_dir.empty() || pcm_path.empty()) fail("missing arguments");
    g_accel = accel;

    // the recording, as the app decoded it
    const int fd = open(pcm_path.c_str(), O_RDONLY);
    struct stat st{};
    if (fd < 0 || fstat(fd, &st) != 0) fail("cannot read the audio");
    const long long n_samples = st.st_size / 4;
    const float *pcm = n_samples > 0 ? (const float *)mmap(nullptr, st.st_size, PROT_READ, MAP_PRIVATE, fd, 0) : nullptr;
    if (n_samples > 0 && pcm == MAP_FAILED) fail("cannot map the audio");

    Detok detok;
    std::string err;
    if (!detok.load(vocab, err)) fail(err);

    const long long t0 = now_ms();
    Api a = load_api(lib_dir);
    std::vector<LiteRtEnvOption> opts;
    LiteRtEnvOption o{};
    o.tag = kTagDispatchDir;
    o.value.type = kAnyString;
    o.value.str_value = lib_dir.c_str();
    opts.push_back(o);
    o.tag = kTagCompilerPluginDir;
    opts.push_back(o);
    LiteRtEnvironment env;
    if (a.CreateEnvironment(int(opts.size()), opts.data(), &env)) fail("LiteRT did not start");
    LiteRtModel m;
    if (a.CreateModelFromFile(env, model.c_str(), &m)) fail("LiteRT could not read the model");
    LiteRtOptions options;
    a.CreateOptions(&options);
    const int hw = accel == "cpu" ? kAccelCpu : accel == "gpu" ? (kAccelGpu | kAccelCpu) : (kAccelNpu | kAccelCpu);
    a.SetOptionsHardwareAccelerators(options, hw);
    LiteRtCompiledModel cm;
    if (a.CreateCompiledModel(env, m, options, &cm))
        fail(accel == "npu" ? "the NPU could not load the model (is this a Snapdragon 8 Elite?)" : "LiteRT could not load the model");
    bool full = true;
    if (a.CompiledModelIsFullyAccelerated) a.CompiledModelIsFullyAccelerated(cm, &full);

    Sig enc = make_sig(a, env, m, cm, "encode");
    Sig dec = make_sig(a, env, m, cm, "decode");
    const int d_audio = dec.input("args_0"), d_tok = dec.input("args_1"), d_mask = dec.input("args_2");
    if (enc.in.size() != 1 || enc.out.size() != 1 || dec.out.size() != 1) fail("the model's graphs are not Qwen3-ASR's");
    if (enc.in_bytes[0] != size_t(kMels) * kFrames * 4 || dec.in_bytes[d_tok] != size_t(kTokens) * 4 ||
        dec.in_bytes[d_mask] != size_t(kAll) * kAll * 4 || enc.out_bytes[0] != dec.in_bytes[d_audio])
        fail("the model's graphs are not the 5-second Qwen3-ASR ones");
    const size_t vocab_n = dec.out_bytes[0] / 4 / kTokens;
    fprintf(json_out(), "{\"ready\":true,\"ms\":%lld,\"accel\":%s,\"full\":%s}\n", now_ms() - t0, json_str(accel).c_str(),
           full ? "true" : "false");
    fflush(json_out());

    const std::vector<int32_t> start = prefix(lang);
    std::vector<float> embeds(enc.out_bytes[0] / 4), masks(size_t(kAll) * kAll);
    mask(masks.data());  // the same for every step, as LiteRT's sample (decision 461)
    std::string line;
    for (int piece = 0; std::getline(std::cin, line); piece++) {
        long long s = 0, e = 0;
        if (sscanf(line.c_str(), "%lld %lld", &s, &e) != 2) break;
        s = std::max(0LL, std::min(s, n_samples));
        e = std::max(s, std::min(e, std::min(n_samples, s + kSamples)));
        const long long t1 = now_ms();
        std::vector<float> piece_pcm(size_t(e - s));
        for (long long i = s; i < e; i++) piece_pcm[size_t(i - s)] = std::max(-1.0f, std::min(1.0f, pcm[i] * gain));
        std::vector<float> mel = log_mel(piece_pcm.data(), int(piece_pcm.size()));
        write_in(a, enc, 0, mel.data(), mel.size() * 4);
        run(a, cm, enc, "encode");
        void *p = nullptr;
        if (a.LockTensorBuffer(enc.out[0], &p, kLockRead) || !p) fail("cannot read the audio embeddings");
        memcpy(embeds.data(), p, embeds.size() * 4);
        a.UnlockTensorBuffer(enc.out[0]);
        // decision 461: the NPU works in 16-bit floats; a sum that overflowed comes back as inf or NaN, and the
        // decoder then writes nonsense ("!" is token 0, what a NaN row's search ended on)
        size_t enc_bad = 0;
        float enc_max = 0;
        for (float x : embeds)
            if (!std::isfinite(x)) enc_bad++;
            else enc_max = std::max(enc_max, std::fabs(x));
        fprintf(stderr, "piece %d: audio embeddings max |x| %.1f, %zu not finite\n", piece, enc_max, enc_bad);
        if (enc_bad)
            fail("the NPU's sums overflowed in the audio part (" + std::to_string(enc_bad) + " of " + std::to_string(embeds.size()) +
                 " values not a number) – this model's NPU build cannot read this recording; Qwen3-ASR 0.6B on the CPU reads it");
        write_in(a, dec, d_audio, embeds.data(), embeds.size() * 4);
        write_in(a, dec, d_mask, masks.data(), masks.size() * 4);

        // the graph keeps nothing between steps: each new token runs all of them again (64 at most)
        std::vector<int32_t> ids = start;
        size_t bad = 0, bad_steps = 0, steps = 0;
        while ((int)ids.size() < kTokens) {
            int32_t tok[kTokens] = {0};
            std::copy(ids.begin(), ids.end(), tok);
            write_in(a, dec, d_tok, tok, sizeof tok);
            run(a, cm, dec, "decode");
            if (a.LockTensorBuffer(dec.out[0], &p, kLockRead) || !p) fail("cannot read the model's answer");
            const float *row = (const float *)p + (ids.size() - 1) * vocab_n;
            size_t row_bad = 0;
            const int32_t best = best_token(row, vocab_n, row_bad);
            a.UnlockTensorBuffer(dec.out[0]);
            steps++;
            bad += row_bad;
            if (row_bad) bad_steps++;
            if (best < 0)
                fail("the NPU's sums overflowed (no score was a number) – this model's NPU build cannot read this recording; Qwen3-ASR 0.6B on the CPU reads it");
            if (is_end(best)) break;
            ids.push_back(best);
        }
        if (bad) fprintf(stderr, "piece %d: %zu scores not finite in %zu of %zu steps\n", piece, bad, bad_steps, steps);
        // most steps overflowed: what was written is not the recording's words
        if (bad_steps * 2 > steps)
            fail("the NPU's sums overflowed in " + std::to_string(bad_steps) + " of " + std::to_string(steps) + " steps of piece " +
                 std::to_string(piece + 1) + " – this model's NPU build gives wrong text here; Qwen3-ASR 0.6B on the CPU reads it");
        // after the assistant's turn starts: a forced "language X<asr_text>" is kept, as the app's parser reads it
        const std::string text = detok.bytes(std::vector<int32_t>(ids.begin() + kTurnStart, ids.end()));
        fprintf(json_out(), "{\"piece\":%d,\"hex\":\"%s\",\"tokens\":%zu,\"ms\":%lld,\"bad\":%zu}\n", piece, hex(text).c_str(),
               ids.size() - start.size(), now_ms() - t1, bad);
        fflush(json_out());
    }
    for (auto *b : enc.in) a.DestroyTensorBuffer(b);
    for (auto *b : enc.out) a.DestroyTensorBuffer(b);
    for (auto *b : dec.in) a.DestroyTensorBuffer(b);
    for (auto *b : dec.out) a.DestroyTensorBuffer(b);
    a.DestroyCompiledModel(cm);
    a.DestroyOptions(options);
    a.DestroyModel(m);
    a.DestroyEnvironment(env);
    return 0;
}
