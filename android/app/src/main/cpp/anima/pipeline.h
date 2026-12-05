// Anima Turbo v1.1 on the Snapdragon 8 Elite's NPU (decision 324): CircleStone Labs' Anima (non-commercial licence),
// compiled for QNN by sebekblessing (huggingface.co/sebekblessing/anima-qnn-8elite). This engine is written for the
// app from the model card: the prompt in Qwen and T5 tokens → their word tables → text.bin (the context) → Euler steps
// through part0…part3 on 16×2×2 patches of the latent → dec.bin. Noise levels: ComfyUI's flow shift 3, "simple".
#pragma once
#include <atomic>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#include "qnn.h"
#include "tokenize.h"

namespace anima {

// ---- the arithmetic, tested on a computer (host-test/anima_test.cpp) ----

/** The noise levels of `steps` steps, then 0. */
std::vector<float> sigmas(int steps);
/** The timestep embedding the drawing model takes: cos | sin of sigma at 1024 frequencies. */
void timestepEmbedding(float sigma, float *out2048);
/** Latent (16, 2hp, 2wp) → patches (hp·wp, 68): 16 channels and an empty mask channel, 2×2 each. */
void patchify(const float *lat, float *x, int hp, int wp);
/** Model output (hp·wp, 64) → latent (16, 2hp, 2wp). */
void unpatchify(const float *o, float *lat, int hp, int wp);
/** A standard normal sample, the same on every phone for a seed (not the C++ library's, which differs by build). */
struct Noise {
    explicit Noise(uint64_t seed) : s(seed ? seed : 0x9E3779B97F4A7C15ull) {}
    float next();
    uint64_t s;
    bool has = false;
    float spare = 0;
};
/** One sampler step from sigma s to sn with the model's velocity v (x = latent). */
void eulerStep(std::vector<float> &x, const std::vector<float> &v, float s, float sn);
void eulerAncestralStep(std::vector<float> &x, const std::vector<float> &v, float s, float sn, Noise &n);
/** The picture the latent would be now (for previews): x − σ·v. */
void denoised(const std::vector<float> &x, const std::vector<float> &v, float s, std::vector<float> &out);
/**
 * Decision 362: the samplers, as ComfyUI runs its k-diffusion samplers on a flow model (x = (1−σ)·x0 + σ·ε, the
 * picture estimate x − σ·v). Written from the methods: DPM-Solver++(2M) (arXiv 2211.01095), the second-order
 * multistep exponential integrator ComfyUI calls res_multistep (arXiv 2308.02157), and ER-SDE-Solver-3 (arXiv
 * 2309.06169) with ComfyUI's noise scaler and 200-point integrals.
 */
enum class Sampler { Euler, EulerA, Dpm2m, ResMultistep, ErSde };
/** "euler_a", "dpm", "res_multistep", "er_sde"; anything else is Euler. */
Sampler samplerOf(const std::string &name);
struct Stepper {
    Stepper(Sampler kind, const std::vector<float> &schedule);
    /** The noise levels the model is run at: ER-SDE starts just under 1, where its log-SNR is finite. */
    const std::vector<float> &levels() const { return sig; }
    /** Step i: x from levels()[i] to levels()[i+1], with the model's velocity v there. */
    void step(std::vector<float> &x, const std::vector<float> &v, int i, Noise &n);
    Sampler kind;
    std::vector<float> sig;
    std::vector<double> lam; // ER-SDE: σ/(1−σ)
    std::vector<float> old, oldD; // the last picture estimate, and ER-SDE's last first difference
    bool hasOld = false, hasOldD = false;
    float noiseScale = 1.f; // ER-SDE's fresh noise (ComfyUI's s_noise): 0 only in the host test, to compare its numbers
};
/**
 * Decision 365: classifier-free guidance – the velocity with the prompt (v) pushed away from the one with what to leave
 * out (uncond): v = uncond + cfg·(v − uncond). cfg 1 leaves v as it is.
 */
void cfgMix(std::vector<float> &v, const std::vector<float> &uncond, float cfg);
/** What an empty "leave out" reads as when cfg is above 1: the model needs a second prompt to steer away from. */
extern const char *const DEFAULT_NEGATIVE;
/** Decision 365: the CFG the engine runs at – 1 to 12; above 1 each step runs the drawing model twice. */
float cleanCfg(float cfg);
/** The prompt as the text model's inputs: word-table rows, padding biases and row weights. */
/** Decision 359: a grey picture (h rows of w, 0..1) as the guide reader's input, (1, 3, h, w) or (1, h, w, 3). */
std::vector<float> guideInput(const std::vector<float> &grey, int w, int h, bool channelsLast);
/** The noise level the guide is followed down to: ComfyUI's percent_to_sigma for end_percent on shift 3. */
float guideEndSigma(float endPercent);
/** Whether the guide is followed at noise level s (from the start down to guideEndSigma, as ComfyUI's range). */
bool guideAt(float s, float endSigma);

struct TextInputs {
    std::vector<float> qwen, t5, srcBias, tgtBias, keep;
    bool cut = false; // the prompt was longer than the model reads
};
struct Tables {
    const int8_t *qwenQ8 = nullptr;
    const float *qwenScale = nullptr;
    const uint16_t *qwenF16 = nullptr;
    const uint16_t *t5 = nullptr;
};
bool textInputs(const std::vector<int32_t> &qwenIds, const std::vector<int32_t> &t5Ids, const Tables &tab, TextInputs *out, std::string *err);

// ---- the engine ----

struct Request {
    std::string prompt;
    int width = 512, height = 512, steps = 8;
    uint64_t seed = 0;
    std::string sampler = "euler"; // decision 362: euler, euler_a, dpm, res_multistep, er_sde
    // decision 365: guidance; above 1 the drawing model also runs with `negative` (DEFAULT_NEGATIVE when empty) each step
    float cfg = 1.f;
    std::string negative;
    int previewEvery = 0; // 0: none
    // decision 359: a guide picture (kohya's Anima-LLLite any-test-like-v2, built into the drawing model) – a file of
    // width × height grey floats 0..1, the guide reader's file, how strongly it is followed, and the share of the way
    // (ComfyUI's end_percent) it is followed for. No guidePath: none.
    std::string guidePath, guideBin;
    float guideStrength = 1.f, guideEnd = 0.5f;
};

struct Result {
    std::vector<uint8_t> rgba;
    int width = 0, height = 0;
    bool cut = false;
    double msText = 0, msLoad = 0, msDraw = 0, msDecode = 0;
    std::string error;
};

class Pipeline {
  public:
    ~Pipeline();
    /** The model folder (its files) and the runtime folder; keepText: the text model stays loaded between pictures. */
    bool init(const std::string &modelDir, const std::string &runtimeDir, bool keepText, std::string *err);
    const std::vector<std::string> &sizes() const { return sizes_; }
    Result generate(const Request &r, const std::function<void(int, int)> &progress,
                    const std::function<void(const std::vector<uint8_t> &, int, int, int)> &preview, const std::atomic<bool> &cancel);
    void release();

  private:
    std::string dir_;
    Runtime rt_;
    QwenTokenizer qwen_;
    T5Tokenizer t5_;
    Tables tab_;
    std::vector<std::pair<void *, size_t>> maps_;
    std::vector<std::string> sizes_;
    bool keepText_ = false;
    Graph text_, dec_, part_[4];
    int w_ = 0, h_ = 0;
    // the last prompt's context: the same prompt again (a new seed, another size) skips the text model
    std::string lastPrompt_;
    std::vector<float> ctx_;
    bool lastCut_ = false;
    // decision 365: the same for what to leave out (cfg above 1)
    std::string lastNeg_;
    std::vector<float> ctxNeg_;
    bool useSize(int w, int h, const std::atomic<bool> &cancel, std::string *err);
    /** The prompt's context (ctx_), and with a negative also its own (ctxNeg_), in one load of the text model. */
    bool encode(const std::string &prompt, const std::string *negative, Result *res);
    bool decode(const std::vector<float> &lat, std::vector<uint8_t> *rgba, std::string *err);
    bool readGuide(const Request &req, int L, std::vector<float> *cemb, std::string *err);
};

} // namespace anima
