// See pipeline.h (decision 324).
#include <cstdio>
#include "pipeline.h"
#include "schedule.h"

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <set>
#include <cstring>

#include "diskcache.h"
#include "nlohmann/json.hpp"

namespace anima {

namespace {

constexpr int ROWS = 256, WIDTH = 1024, DRAW = 2048, GUIDE = 32;
constexpr int32_t QWEN_ROWS = 151936, QWEN_PAD = 151643, T5_ROWS = 32128, T5_END = 1;
constexpr float MASKED = -30000.f; // a padding row's attention bias

double now() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

uint64_t splitmix(uint64_t &s) {
    uint64_t z = (s += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}

} // namespace

// ---------- the arithmetic ----------

std::vector<float> guideInput(const std::vector<float> &grey, int w, int h, bool channelsLast) {
    const size_t N = (size_t)w * h;
    std::vector<float> img(3 * N);
    for (size_t p = 0; p < N && p < grey.size(); p++) {
        const float g = std::min(1.f, std::max(0.f, grey[p]));
        if (channelsLast)
            for (int c = 0; c < 3; c++) img[3 * p + c] = g;
        else
            for (int c = 0; c < 3; c++) img[c * N + p] = g;
    }
    return img;
}

float guideEndSigma(float endPercent) {
    if (endPercent <= 0.f) return 1.f;
    if (endPercent >= 1.f) return 0.f;
    const double shift = 3.0, t = 1.0 - endPercent;
    return (float)(shift * t / (1.0 + (shift - 1.0) * t));
}

bool guideAt(float s, float endSigma) {
    return s >= endSigma - 1e-5f;
}

std::vector<float> sigmas(int steps) {
    // ComfyUI's ModelSamplingDiscreteFlow (shift 3): 1000 levels; its "simple" scheduler takes every 1000/steps-th
    // from the top
    const double shift = 3.0;
    std::vector<float> table(1000);
    for (int i = 0; i < 1000; i++) {
        double t = (i + 1) / 1000.0;
        table[(size_t)i] = (float)(shift * t / (1.0 + (shift - 1.0) * t));
    }
    std::vector<float> out;
    const double every = 1000.0 / steps;
    for (int k = 0; k < steps; k++) out.push_back(table[(size_t)(999 - (int)(k * every))]);
    out.push_back(0.f);
    return out;
}

// decision 493: the way down from the point `change` of the way (t = change), in `steps` even steps of t, on the same
// shift-3 curve as sigmas(). ComfyUI's KSampler cuts a longer schedule instead (int(steps / denoise) steps), which at 8
// steps moves in jumps: denoise 0.9 there is the whole schedule. change 1 is sigmas(steps) exactly.
std::vector<float> startSchedule(int steps, float change) {
    if (!(change < 1.f)) return sigmas(steps);
    const double c = std::max(change, 0.01f), shift = 3.0;
    std::vector<float> out;
    for (int k = 0; k < steps; k++) {
        const double t = c * (1.0 - (double)k / steps);
        out.push_back((float)(shift * t / (1.0 + (shift - 1.0) * t)));
    }
    out.push_back(0.f);
    return out;
}

std::vector<float> encoderInput(const std::vector<float> &rgb, int w, int h, bool channelsLast) {
    const size_t N = (size_t)w * h;
    std::vector<float> img(3 * N);
    for (size_t p = 0; p < N; p++)
        for (int c = 0; c < 3; c++) {
            const float v = std::min(1.f, std::max(0.f, rgb[c * N + p]));
            if (channelsLast) img[3 * p + c] = v;
            else img[c * N + p] = v;
        }
    return img;
}

std::vector<float> latentFromChannelsLast(const std::vector<float> &out, int lw, int lh) {
    const size_t P = (size_t)lw * lh;
    std::vector<float> lat(16 * P);
    for (size_t p = 0; p < P; p++)
        for (int c = 0; c < 16; c++) lat[c * P + p] = out[p * 16 + c];
    return lat;
}

std::vector<float> latentMask(const std::vector<float> &mask, int w, int h) {
    const int lw = w / 8, lh = h / 8;
    std::vector<float> m((size_t)lw * lh);
    for (int y = 0; y < lh; y++)
        for (int x = 0; x < lw; x++) {
            double sum = 0;
            for (int dy = 0; dy < 8; dy++)
                for (int dx = 0; dx < 8; dx++) sum += std::min(1.f, std::max(0.f, mask[(size_t)(8 * y + dy) * w + 8 * x + dx]));
            m[(size_t)y * lw + x] = (float)(sum / 64.0);
        }
    return m;
}

void noised(const std::vector<float> &x0, const std::vector<float> &eps, float s, std::vector<float> &x) {
    x.resize(x0.size());
    for (size_t i = 0; i < x0.size(); i++) x[i] = (1.f - s) * x0[i] + s * eps[i];
}

void keepOutside(std::vector<float> &x, const std::vector<float> &x0, const std::vector<float> &eps, const std::vector<float> &m, float s) {
    const size_t P = m.size();
    for (size_t i = 0; i < x.size(); i++) {
        const float k = m[i % P];
        x[i] = k * x[i] + (1.f - k) * ((1.f - s) * x0[i] + s * eps[i]);
    }
}

void keepOutsideVelocity(std::vector<float> &v, const std::vector<float> &x, const std::vector<float> &x0, const std::vector<float> &m, float s) {
    if (s <= 0.f) return;
    const size_t P = m.size();
    for (size_t i = 0; i < v.size(); i++) {
        const float k = m[i % P];
        v[i] = k * v[i] + (1.f - k) * (x[i] - x0[i]) / s;
    }
}

void keepOutsideEnd(std::vector<float> &x, const std::vector<float> &x0, const std::vector<float> &m) {
    const size_t P = m.size();
    for (size_t i = 0; i < x.size(); i++) {
        const float k = m[i % P];
        x[i] = k * x[i] + (1.f - k) * x0[i];
    }
}

void pasteBack(std::vector<uint8_t> &rgba, const std::vector<float> &rgb, const std::vector<float> &mask, int w, int h) {
    const size_t N = (size_t)w * h;
    for (size_t p = 0; p < N; p++) {
        const float k = std::min(1.f, std::max(0.f, mask[p]));
        if (k >= 1.f) continue;
        for (int c = 0; c < 3; c++) {
            const float o = std::min(1.f, std::max(0.f, rgb[c * N + p])) * 255.f;
            rgba[4 * p + c] = (uint8_t)std::lround(k * rgba[4 * p + c] + (1.f - k) * o);
        }
    }
}

std::vector<float> featherMask(const std::vector<float> &mask, int w, int h, int r) {
    // a box blur of radius r (rows, then columns), doubled and cut at 1: inside stays 1, outside ramps down over r
    std::vector<float> a(mask.size()), b(mask.size());
    for (size_t i = 0; i < mask.size(); i++) a[i] = std::min(1.f, std::max(0.f, mask[i]));
    if (r < 1) return a;
    const float n = 2.f * r + 1.f;
    for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
            float sum = 0;
            for (int k = -r; k <= r; k++) sum += a[(size_t)y * w + std::min(w - 1, std::max(0, x + k))];
            b[(size_t)y * w + x] = sum / n;
        }
    for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
            float sum = 0;
            for (int k = -r; k <= r; k++) sum += b[(size_t)std::min(h - 1, std::max(0, y + k)) * w + x];
            a[(size_t)y * w + x] = std::min(1.f, 2.f * sum / n);
        }
    return a;
}

void timestepEmbedding(float sigma, float *out) {
    const int half = DRAW / 2;
    for (int i = 0; i < half; i++) {
        float a = sigma * std::exp(-std::log(10000.f) * (float)i / (float)half);
        out[i] = std::cos(a);
        out[half + i] = std::sin(a);
    }
}

void patchify(const float *lat, float *x, int hp, int wp) {
    const int lh = 2 * hp, lw = 2 * wp;
    for (int py = 0; py < hp; py++)
        for (int px = 0; px < wp; px++) {
            float *row = x + (size_t)(py * wp + px) * 68;
            for (int c = 0; c < 17; c++)
                for (int dy = 0; dy < 2; dy++)
                    for (int dx = 0; dx < 2; dx++)
                        row[c * 4 + dy * 2 + dx] = c < 16 ? lat[((size_t)c * lh + 2 * py + dy) * lw + 2 * px + dx] : 0.f;
        }
}

void unpatchify(const float *o, float *lat, int hp, int wp) {
    const int lh = 2 * hp, lw = 2 * wp;
    for (int py = 0; py < hp; py++)
        for (int px = 0; px < wp; px++) {
            const float *row = o + (size_t)(py * wp + px) * 64;
            for (int dy = 0; dy < 2; dy++)
                for (int dx = 0; dx < 2; dx++)
                    for (int c = 0; c < 16; c++) lat[((size_t)c * lh + 2 * py + dy) * lw + 2 * px + dx] = row[dy * 32 + dx * 16 + c];
        }
}

float Noise::next() {
    if (has) {
        has = false;
        return spare;
    }
    // Box–Muller on two uniforms in (0, 1]
    double u1 = ((splitmix(s) >> 11) + 1) * (1.0 / 9007199254740992.0);
    double u2 = (splitmix(s) >> 11) * (1.0 / 9007199254740992.0);
    double r = std::sqrt(-2.0 * std::log(u1));
    spare = (float)(r * std::sin(2 * M_PI * u2));
    has = true;
    return (float)(r * std::cos(2 * M_PI * u2));
}

void eulerStep(std::vector<float> &x, const std::vector<float> &v, float s, float sn) {
    const float dt = sn - s;
    for (size_t i = 0; i < x.size(); i++) x[i] += dt * v[i];
}

void denoised(const std::vector<float> &x, const std::vector<float> &v, float s, std::vector<float> &out) {
    out.resize(x.size());
    for (size_t i = 0; i < x.size(); i++) out[i] = x[i] - s * v[i];
}

void eulerAncestralStep(std::vector<float> &x, const std::vector<float> &v, float s, float sn, Noise &n) {
    // ComfyUI's sample_euler_ancestral_RF with eta 1: down to sn²/s, then noise back up to sn
    std::vector<float> d;
    denoised(x, v, s, d);
    if (sn <= 0.f) {
        x = d;
        return;
    }
    const double down = (double)sn * sn / s, aNext = 1.0 - sn, aDown = 1.0 - down;
    const double renoise = std::sqrt(std::max(0.0, (double)sn * sn - down * down * aNext * aNext / (aDown * aDown)));
    const float r = (float)(down / s), keep = (float)(aNext / aDown);
    for (size_t i = 0; i < x.size(); i++) x[i] = keep * (r * x[i] + (1 - r) * d[i]) + (float)renoise * n.next();
}

Sampler samplerOf(const std::string &name) {
    if (name == "euler_a") return Sampler::EulerA;
    if (name == "dpm") return Sampler::Dpm2m;
    if (name == "res_multistep") return Sampler::ResMultistep;
    if (name == "er_sde") return Sampler::ErSde;
    return Sampler::Euler;
}

namespace {
// ER-SDE's noise scaler, as ComfyUI's default: λ·(e^(λ^0.3) + 10)
double erScale(double l) { return l * (std::exp(std::pow(l, 0.3)) + 10.0); }
} // namespace

Stepper::Stepper(Sampler k, const std::vector<float> &schedule) : kind(k), sig(schedule) {
    if (kind != Sampler::ErSde) return;
    // σ = 1 has no log-SNR: start a hair below, where ComfyUI's percent_to_sigma(1e-4) puts it on shift 3
    if (sig.size() > 1 && sig[0] >= 1.f) {
        const double t = 1.0 - 1e-4;
        sig[0] = (float)(3.0 * t / (1.0 + 2.0 * t));
    }
    lam.resize(sig.size());
    for (size_t i = 0; i < sig.size(); i++) lam[i] = sig[i] <= 0.f ? 0.0 : (double)sig[i] / (1.0 - (double)sig[i]);
}

void Stepper::step(std::vector<float> &x, const std::vector<float> &v, int i, Noise &n) {
    const float s = sig[(size_t)i], sn = sig[(size_t)i + 1];
    if (kind == Sampler::Euler) return eulerStep(x, v, s, sn);
    if (kind == Sampler::EulerA) return eulerAncestralStep(x, v, s, sn, n);
    std::vector<float> d;
    denoised(x, v, s, d);
    const size_t N = x.size();
    if (sn <= 0.f) {
        x = d; // the last step lands on the picture
    } else if (kind == Sampler::Dpm2m) {
        const double t = -std::log((double)s), tn = -std::log((double)sn), h = tn - t;
        const double keep = (double)sn / s, em = std::expm1(-h);
        if (!hasOld) {
            for (size_t k = 0; k < N; k++) x[k] = (float)(keep * x[k] - em * d[k]);
        } else {
            const double r = (t + std::log((double)sig[(size_t)i - 1])) / h; // the last step's size over this one's
            const double a = 1.0 + 1.0 / (2.0 * r), b = 1.0 / (2.0 * r);
            for (size_t k = 0; k < N; k++) x[k] = (float)(keep * x[k] - em * (a * d[k] - b * old[k]));
        }
    } else if (kind == Sampler::ResMultistep) {
        if (!hasOld) {
            eulerStep(x, v, s, sn); // the first step has nothing to look back on
        } else {
            const double t = -std::log((double)s), tn = -std::log((double)sn), tp = -std::log((double)sig[(size_t)i - 1]);
            const double h = tn - t, c2 = (tp - t) / h, z = -h;
            const double phi1 = std::expm1(z) / z, phi2 = (phi1 - 1.0) / z;
            double b1 = phi1 - phi2 / c2, b2 = phi2 / c2;
            if (!std::isfinite(b1)) b1 = 0;
            if (!std::isfinite(b2)) b2 = 0;
            const double e = std::exp(-h);
            for (size_t k = 0; k < N; k++) x[k] = (float)(e * x[k] + h * (b1 * d[k] + b2 * old[k]));
        }
    } else { // ER-SDE-Solver-3
        const double ls = lam[(size_t)i], lt = lam[(size_t)i + 1];
        const double as = s / ls, at = sn / lt; // 1 − σ
        const double r = erScale(lt) / erScale(ls), ra = at / as;
        for (size_t k = 0; k < N; k++) x[k] = (float)(ra * r * x[k] + at * (1.0 - r) * d[k]);
        if (hasOld) {
            const double dt = lt - ls, stepL = -dt / 200.0;
            double S = 0, Su = 0;
            for (int k = 0; k < 200; k++) {
                const double pos = lt + k * stepL, sc = erScale(pos);
                S += 1.0 / sc;
                Su += (pos - ls) / sc;
            }
            S *= stepL;
            Su *= stepL;
            const double c2 = at * (dt + S * erScale(lt)), dl = ls - lam[(size_t)i - 1];
            std::vector<float> dd(N);
            for (size_t k = 0; k < N; k++) dd[k] = (float)((d[k] - old[k]) / dl);
            for (size_t k = 0; k < N; k++) x[k] += (float)(c2 * dd[k]);
            if (hasOldD) {
                const double c3 = at * (dt * dt / 2.0 + Su * erScale(lt)), du = (ls - lam[(size_t)i - 2]) / 2.0;
                for (size_t k = 0; k < N; k++) x[k] += (float)(c3 * (dd[k] - oldD[k]) / du);
            }
            oldD = std::move(dd);
            hasOldD = true;
        }
        const double q = lt * lt - ls * ls * r * r, amp = q > 0 ? at * std::sqrt(q) * noiseScale : 0.0;
        if (amp > 0)
            for (size_t k = 0; k < N; k++) x[k] += (float)(amp * n.next());
    }
    old = std::move(d);
    hasOld = true;
}

const char *const DEFAULT_NEGATIVE = "worst quality, low quality";

float cleanCfg(float cfg) { return std::isfinite(cfg) ? std::max(1.f, std::min(12.f, cfg)) : 1.f; }

void cfgMix(std::vector<float> &v, const std::vector<float> &uncond, float cfg) {
    if (cfg == 1.f || uncond.size() != v.size()) return;
    for (size_t i = 0; i < v.size(); i++) v[i] = uncond[i] + cfg * (v[i] - uncond[i]);
}

bool textInputs(const std::vector<int32_t> &qwenIds, const std::vector<int32_t> &t5Ids, const Tables &tab, TextInputs *o, std::string *err) {
    std::vector<int32_t> q = qwenIds, t = t5Ids;
    if (q.empty() || t.size() < 2) {
        *err = "the prompt is empty";
        return false;
    }
    // what the model reads: 256 Qwen tokens; 255 T5 tokens with the end token last
    if (q.size() > (size_t)ROWS) q.resize(ROWS), o->cut = true;
    if (t.size() > (size_t)ROWS - 1) {
        t.resize(ROWS - 2);
        t.push_back(T5_END);
        o->cut = true;
    }
    o->qwen.assign((size_t)ROWS * WIDTH, 0.f);
    o->t5.assign((size_t)ROWS * WIDTH, 0.f);
    o->srcBias.assign(ROWS, 0.f);
    o->tgtBias.assign(ROWS, 0.f);
    o->keep.assign(ROWS, 0.f);
    for (int r = 0; r < ROWS; r++) {
        int32_t id = r < (int)q.size() ? q[(size_t)r] : QWEN_PAD;
        if (id < 0 || id >= QWEN_ROWS) {
            *err = "a prompt token out of range";
            return false;
        }
        float *row = &o->qwen[(size_t)r * WIDTH];
        if (tab.qwenQ8) {
            const int8_t *src = tab.qwenQ8 + (size_t)id * WIDTH;
            const float sc = tab.qwenScale[id];
            for (int k = 0; k < WIDTH; k++) row[k] = (float)src[k] * sc;
        } else
            for (int k = 0; k < WIDTH; k++) row[k] = fromHalf(tab.qwenF16[(size_t)id * WIDTH + k]);
        o->srcBias[(size_t)r] = r < (int)q.size() ? 0.f : MASKED;
    }
    for (int r = 0; r < ROWS; r++) {
        if (r < (int)t.size()) {
            int32_t id = t[(size_t)r];
            if (id < 0 || id >= T5_ROWS) {
                *err = "a prompt token out of range";
                return false;
            }
            for (int k = 0; k < WIDTH; k++) o->t5[(size_t)r * WIDTH + k] = fromHalf(tab.t5[(size_t)id * WIDTH + k]);
        }
        o->tgtBias[(size_t)r] = r < (int)t.size() ? 0.f : MASKED;
        o->keep[(size_t)r] = r < (int)t.size() ? 1.f : 0.f; // rows past the prompt come out as zero
    }
    return true;
}

// ---------- the engine ----------

Pipeline::~Pipeline() {
    release();
    for (auto &m : maps_) munmap(m.first, m.second);
}

bool Pipeline::init(const std::string &dir, const std::string &runtimeDir, bool keepText, std::string *err, const std::string &cacheDir) {
    dir_ = dir;
    keepText_ = keepText;
    // decision 372: the caches, when there is a folder for them (none is fine: everything is made each time)
    if (!cacheDir.empty() && makeDirs(cacheDir + "/prompts") && makeDirs(cacheDir + "/slots")) {
        cache_ = cacheDir;
        // what an engine stopped mid-write left (review): a slots .tmp can be hundreds of MB
        evictOld(cache_ + "/slots", ".slots", KEEP_SLOTS);
        evictOld(cache_ + "/prompts", ".ctx", KEEP_PROMPTS);
    }
    textStamp_ = std::string("p1|") + CACHE_VERSION + "|" + dir;
    for (const char *f : {"text.bin", "qwen_embed_q8.raw", "qwen_embed_f16.raw", "t5_embed_f16.raw", "qwen_tokenizer.json", "t5_tokenizer.json"})
        textStamp_ += std::string("|") + f + "=" + fileStamp(dir + "/" + f);
    if (!rt_.open(runtimeDir, err)) return false;
    try {
        if (!qwen_.load(dir + "/qwen_tokenizer.json", err) || !t5_.load(dir + "/t5_tokenizer.json", err)) return false;
    } catch (const std::exception &e) {
        // a file that is JSON but not the tokenizer it should be (types where others are expected)
        *err = std::string("a tokenizer file is damaged: ") + e.what();
        return false;
    }
    auto map = [&](const std::string &name, size_t want) -> const void * {
        int fd = open((dir + "/" + name).c_str(), O_RDONLY | O_CLOEXEC);
        if (fd < 0) return nullptr;
        struct stat st {};
        void *p = MAP_FAILED;
        if (fstat(fd, &st) == 0 && (size_t)st.st_size == want) p = mmap(nullptr, want, PROT_READ, MAP_SHARED, fd, 0);
        close(fd);
        if (p == MAP_FAILED) return nullptr;
        maps_.emplace_back(p, want);
        return p;
    };
    const size_t q8 = (size_t)QWEN_ROWS * WIDTH + (size_t)QWEN_ROWS * 4;
    if (const void *p = map("qwen_embed_q8.raw", q8)) {
        tab_.qwenQ8 = static_cast<const int8_t *>(p);
        tab_.qwenScale = reinterpret_cast<const float *>(tab_.qwenQ8 + (size_t)QWEN_ROWS * WIDTH);
    } else if (const void *f = map("qwen_embed_f16.raw", (size_t)QWEN_ROWS * WIDTH * 2)) {
        tab_.qwenF16 = static_cast<const uint16_t *>(f);
    } else {
        *err = "the Qwen word table is missing or damaged";
        return false;
    }
    tab_.t5 = static_cast<const uint16_t *>(map("t5_embed_f16.raw", (size_t)T5_ROWS * WIDTH * 2));
    if (!tab_.t5) {
        *err = "the T5 word table is missing or damaged";
        return false;
    }
    for (const auto &n : Graph::names(rt_, dir + "/part0.bin", err))
        if (n.size() > 1 && (n[0] == 's' || n[0] == 'l') && n.find('x') != std::string::npos) (n[0] == 's' ? sizes_ : loraSizes_).push_back(n.substr(1));
    // decision 369: a slot graph counts only beside its plain one (the decoder is the plain size's)
    loraSizes_.erase(std::remove_if(loraSizes_.begin(), loraSizes_.end(), [&](const std::string &k) { return std::find(sizes_.begin(), sizes_.end(), k) == sizes_.end(); }),
                     loraSizes_.end());
    if (sizes_.empty()) {
        if (err->empty()) *err = "the drawing model has no picture sizes";
        return false;
    }
    err->clear();
    return true;
}

void Pipeline::release() {
    waitSaver();
    text_.release();
    dropDrawing();
    slotted_ = false;
    loraKey_.clear();
}

void Pipeline::dropDrawing() {
    for (auto &p : part_) p.release();
    for (auto &a : aside_) a.clear();
    dec_.release();
    w_ = h_ = 0;
    swapped_ = false;
}

bool Pipeline::openFile(Graph &g, const std::string &what, const std::string &graph, std::string *err) {
    const double t = now();
    const bool ok = g.load(rt_, dir_ + "/" + what + ".bin", graph, err);
    char ms[64];
    snprintf(ms, sizeof ms, " %s %.0f ms", ok ? "in" : "FAILED after", now() - t);
    opened_ += (opened_.empty() ? "" : ", ") + what + ms;
    return ok;
}

// one line in the engine log for what was opened and what was open already: how long a prompt's loading takes, and
// whether one piece or all of them came back, can be read on the phone
void Pipeline::sayOpened() {
    if (opened_.empty()) return;
    std::string open;
    const auto add = [&](const Graph &g, const std::string &name) {
        if (g.loaded() && opened_.find(name + " in ") == std::string::npos) open += (open.empty() ? "" : ", ") + name;
    };
    add(text_, "text");
    add(dec_, "dec");
    for (int k = 0; k < 4; k++) add(part_[k], "part" + std::to_string(k));
    fprintf(stderr, "anima: opened %s; open already: %s\n", opened_.c_str(), open.empty() ? "nothing" : open.c_str());
    fflush(stderr);
    opened_.clear();
}

void Pipeline::makeRoom(uint64_t need) {
    uint64_t room = 0;
    for (int k = 3; k >= 0 && room < need; k--) {
        struct stat st {};
        if (stat((dir_ + "/part" + std::to_string(k) + ".bin").c_str(), &st) == 0) room += (uint64_t)st.st_size;
        if (!part_[k].loaded()) continue; // gone already (a Stop while the reader opened): its room is free
        aside_[k].clear();
        for (const Port *p : part_[k].fixedInputs()) aside_[k].push_back(*p); // 35-45 MB
        part_[k].release();
    }
    if (room < need || need == 0) dropDrawing();
}

bool Pipeline::canMake(int w, int h, bool slots, std::string *err) const {
    const std::string key = std::to_string(w) + "x" + std::to_string(h);
    if (std::find(sizes_.begin(), sizes_.end(), key) == sizes_.end()) {
        *err = "this model makes no " + key + " pictures";
        return false;
    }
    if (slots && std::find(loraSizes_.begin(), loraSizes_.end(), key) == loraSizes_.end()) {
        *err = loraSizes_.empty() ? "this model was built without LoRA slots" : "this model takes LoRAs only at another size";
        return false;
    }
    return true;
}

bool Pipeline::useSize(int w, int h, bool slots, const std::atomic<bool> &cancel, std::string *err) {
    const bool sameSize = w == w_ && h == h_ && dec_.loaded();
    const bool sameGraphs = sameSize && slots == slotted_;
    if (sameGraphs && part_[0].loaded() && part_[1].loaded() && part_[2].loaded() && part_[3].loaded()) return true;
    if (!canMake(w, h, slots, err)) return false;
    const std::string key = std::to_string(w) + "x" + std::to_string(h);
    struct Say {
        Pipeline &p;
        ~Say() { p.sayOpened(); }
    } say{*this}; // also when it is stopped or fails between the pieces
    if (sameGraphs) {
        // swap-one-piece: only what went for the prompt reader comes back, with its LoRA slots
        bool ok = true;
        for (int k = 0; k < 4 && ok; k++) {
            if (part_[k].loaded()) continue;
            if (cancel) {
                *err = "cancelled"; // the others stay open: the next picture opens the rest
                return false;
            }
            ok = openFile(part_[k], "part" + std::to_string(k), (slots ? "l" : "s") + key, err);
            if (!ok) break;
            if (slots && aside_[k].empty()) loraKey_.clear(); // none were in it: all are filled below, as for a new LoRA
            for (Port &p : aside_[k])
                if (!part_[k].setFixedBytes(p.name, p.dataType, p.scale, p.offset, p.count, std::move(p.raw))) loraKey_.clear();
            aside_[k].clear();
        }
        if (ok) return true;
        swapFailed_ = true;
        fprintf(stderr, "anima: a piece did not open again beside the others (%s): all are opened again, from now on after each new prompt\n", err->c_str());
        err->clear();
    }
    for (auto &a : aside_) a.clear();
    // decision 369: the same size with or without LoRAs keeps its decoder; only the drawing pieces change graph
    for (auto &p : part_) p.release();
    loraKey_.clear();
    if (!sameSize) {
        swapped_ = false;
        dec_.release();
        w_ = h_ = 0;
    }
    if (!sameSize) {
        if (!openFile(dec_, "dec", "s" + key, err)) return false;
        // the layout this engine writes and reads: lat (1, 16, h/8, w/8) in, rgb (1, 3, h, w) out
        const auto &li = dec_.inputs(), &lo = dec_.outputs();
        auto is = [](const Port &p, std::vector<uint32_t> d) { return p.dims == d; };
        if (li.size() != 1 || lo.size() != 1 || !is(li[0], {1, 16, (uint32_t)h / 8, (uint32_t)w / 8}) || !is(lo[0], {1, 3, (uint32_t)h, (uint32_t)w})) {
            *err = "the picture decoder is laid out differently from what this engine knows";
            dropDrawing();
            return false;
        }
    }
    for (int k = 0; k < 4; k++) {
        // Stop between the parts: each is close to a gigabyte to open
        if (cancel) {
            *err = "cancelled";
            dropDrawing();
            return false;
        }
        if (!openFile(part_[k], "part" + std::to_string(k), (slots ? "l" : "s") + key, err)) {
            dropDrawing();
            return false;
        }
    }
    w_ = w;
    h_ = h;
    slotted_ = slots;
    return true;
}

bool Pipeline::fillSlots(const std::vector<LoraUse> &loras, const std::atomic<bool> &cancel, std::string *note, std::string *err) {
    // the model's blocks: each piece's slots hold its blocks (checked below as they are filled)
    int modelBlocks = 0;
    for (int k = 0; k < 4; k++)
        for (const Port &a : part_[k].inputs())
            if (a.name.compare(0, 2, "a_") == 0 && !a.dims.empty()) {
                modelBlocks += (int)a.dims[0];
                break;
            }
    // the residual scale the build divided its writers' weights by: lora_slots.json beside the pieces, else the build's
    // 256; and, for a model grown from Anima's 28 blocks, where a 28-block LoRA's blocks go (decision 554)
    float s = 256.f;
    std::vector<int> map;
    std::string text;
    if (FILE *f = fopen((dir_ + "/lora_slots.json").c_str(), "rb")) {
        char buf[4096];
        size_t n;
        while ((n = fread(buf, 1, sizeof buf, f)) > 0 && text.size() < (1u << 20)) text.append(buf, n);
        fclose(f);
    }
    if (!slotsConfig(text, modelBlocks, &s, &map, err)) return false;
    LoraSet set;
    set.setModel(modelBlocks, map);
    if (!set.load(loras, err)) return false;
    std::vector<std::string> targets;
    int first = 0, rank = 0, done = 0, total = 0;
    for (int k = 0; k < 4; k++)
        for (const Port &a : part_[k].inputs()) total += a.name.compare(0, 2, "a_") == 0;
    for (int k = 0; k < 4; k++) {
        int blocks = -1;
        const std::vector<Port> &ins = part_[k].inputs();
        // the piece's slot pairs, filled together (their layers shared out among the cores), then handed to the graph
        std::vector<LoraSet::Job> jobs;
        std::vector<std::pair<std::string, std::string>> names; // the a and b input of each job
        for (const Port &a : ins) {
            if (a.name.compare(0, 2, "a_") != 0) continue;
            const std::string t = a.name.substr(2);
            const Port *b = nullptr;
            for (const Port &p : ins)
                if (p.name == "b_" + t) b = &p;
            if (!b || a.dims.size() != 3 || b->dims.size() != 3 || a.dims[0] != b->dims[0] || a.dims[2] != b->dims[1] || (blocks >= 0 && (int)a.dims[0] != blocks)) {
                *err = "the LoRA graph's slots for " + t + " are laid out differently from what this engine knows";
                return false;
            }
            blocks = (int)a.dims[0];
            rank = (int)a.dims[2];
            LoraSet::Job J;
            J.target = t;
            J.first = first;
            J.blocks = blocks;
            J.in = (int)a.dims[1];
            J.out = (int)b->dims[2];
            J.R = (int)a.dims[2];
            jobs.push_back(std::move(J));
            names.push_back({a.name, b->name});
            if (std::find(targets.begin(), targets.end(), t) == targets.end()) targets.push_back(t);
        }
        if (blocks < 0) {
            *err = "piece " + std::to_string(k) + " of the LoRA graph has no slots";
            return false;
        }
        if (!set.fill(jobs, s, err, &cancel)) return false;
        for (size_t i = 0; i < jobs.size(); i++) {
            if (!part_[k].setFixed(names[i].first, jobs[i].a, err) || !part_[k].setFixed(names[i].second, jobs[i].b, err)) return false;
            std::vector<float>().swap(jobs[i].a); // given back as each is packed
            std::vector<float>().swap(jobs[i].b);
            // said as it goes (the app hears the engine is alive while a fill with ranks above the slots' takes a while)
            if (slotsProgress) slotsProgress(++done, total);
        }
        first += blocks;
    }
    const int unused = set.unused(targets, first);
    *note = std::to_string(set.layers() - unused) + " layers";
    if (unused) *note += ", " + std::to_string(unused) + " with no slot in this build";
    if (set.mapped) *note += ", " + std::to_string(set.mapped) + " made for 28 blocks, placed on this model's " + std::to_string(first);
    if (set.reduced) *note += ", " + std::to_string(set.reduced) + " reduced to rank " + std::to_string(rank);
    if (set.ignored) *note += ", " + std::to_string(set.ignored) + " tensors for other parts skipped";
    if (set.layers() == unused) {
        *err = "none of the LoRA's layers has a slot in this model";
        return false;
    }
    return true;
}

// the prompt → the context (ctx_), through the text model; kept for the same prompt
bool Pipeline::encode(const std::string &prompt, const std::string *negative, bool swapOne, Result *res) {
    std::string &err = res->error;
    bool needPos = ctx_.empty() || prompt != lastPrompt_;
    bool needNeg = negative && (ctxNeg_.empty() || *negative != lastNeg_);
    // decision 372: a prompt read before (since the app started, or the default of what to leave out) from the cache
    // folder, without the text model: on a phone that cannot keep it, also without dropping the drawing model
    if (needPos && !cache_.empty()) {
        std::vector<float> c;
        bool cut = false;
        if (loadPrompt(prompt, &c, &cut)) {
            ctx_ = std::move(c);
            lastPrompt_ = prompt;
            lastCut_ = cut;
            needPos = false;
            fprintf(stderr, "anima: the prompt was read before: from the cache\n");
        }
    }
    if (needNeg && !cache_.empty()) {
        std::vector<float> c;
        bool cut = false;
        if (loadPrompt(*negative, &c, &cut)) {
            ctxNeg_ = std::move(c);
            lastNeg_ = *negative;
            needNeg = false;
            fprintf(stderr, "anima: what to leave out was read before: from the cache\n");
        }
    }
    if (!needPos) res->cut = lastCut_;
    if (!needPos && !needNeg) return true;
    TextInputs ti, tn;
    if (needPos) {
        lastPrompt_.clear();
        ctx_.clear();
        if (!textInputs(qwen_.encode(prompt), t5_.encode(prompt), tab_, &ti, &err)) return false;
    }
    if (needNeg) {
        lastNeg_.clear();
        ctxNeg_.clear();
        if (!textInputs(qwen_.encode(*negative), t5_.encode(*negative), tab_, &tn, &err)) {
            err = "what to leave out: " + err;
            return false;
        }
    }
    // the text model is not kept with the drawing model unless the phone has room for both
    // (swap-one-piece: only as much of the drawing model goes as the text model's file is big, so one piece is opened
    // again after it instead of all of them)
    bool beside = false;
    if (!keepText_ && dec_.loaded()) {
        struct stat st {};
        if (swapOne && !swapFailed_) makeRoom(stat((dir_ + "/text.bin").c_str(), &st) == 0 ? (uint64_t)st.st_size : 0);
        else dropDrawing();
        beside = dec_.loaded();
        if (beside) swapped_ = true;
    }
    // whatever goes wrong beside a part of the drawing model: as without the switch, now and from now on
    const auto asBefore = [&](const char *what) {
        swapFailed_ = true;
        fprintf(stderr, "anima: the prompt reader %s beside a part of the drawing model (%s): all of it goes for each new prompt from now on\n", what, err.c_str());
    };
    struct Say {
        Pipeline &p;
        ~Say() { p.sayOpened(); }
    } say{*this};
    if (!text_.loaded() && !openFile(text_, "text", "", &err)) {
        if (!dec_.loaded()) return false;
        // no room beside the drawing model: it goes, and the text model is let go after each use from now on
        if (beside) asBefore("did not open");
        beside = false;
        dropDrawing();
        keepText_ = false;
        err.clear();
        if (!openFile(text_, "text", "", &err)) return false;
    }
    auto run = [&](TextInputs &in, std::vector<float> *out) {
        out->assign((size_t)ROWS * WIDTH, 0.f);
        return text_.run({{"qwen_emb", &in.qwen}, {"t5_emb", &in.t5}, {"src_bias", &in.srcBias}, {"tgt_bias", &in.tgtBias}, {"keep", &in.keep}}, {{"ctx", out}}, &err);
    };
    std::vector<float> ctx, ctxN;
    const auto read = [&] { return (!needPos || run(ti, &ctx)) && (!needNeg || run(tn, &ctxN)); };
    if (!read()) {
        if (!beside) return false;
        // it opened, but had no room to work in
        asBefore("did not run");
        dropDrawing();
        text_.release();
        err.clear();
        if (!openFile(text_, "text", "", &err) || !read()) return false;
    }
    if (!keepText_) text_.release();
    if (needPos) {
        ctx_ = std::move(ctx);
        lastPrompt_ = prompt;
        lastCut_ = ti.cut;
        res->cut = ti.cut;
        if (!cache_.empty()) savePrompt(prompt, ctx_, ti.cut);
    }
    if (needNeg) {
        ctxNeg_ = std::move(ctxN);
        lastNeg_ = *negative;
        if (!cache_.empty()) savePrompt(*negative, ctxNeg_, tn.cut);
    }
    return true;
}

// decision 359: the guide picture → the guide embedding every drawing piece reads, through the guide reader for this size
bool Pipeline::readGuide(const Request &req, int L, std::vector<float> *cemb, std::string *err) {
    const std::string key = std::to_string(w_) + "x" + std::to_string(h_);
    const size_t N = (size_t)w_ * h_;
    std::vector<float> grey(N);
    FILE *f = fopen(req.guidePath.c_str(), "rb");
    const size_t got = f ? fread(grey.data(), sizeof(float), N, f) : 0;
    if (f) fclose(f);
    if (got != N) {
        *err = "the guide picture could not be read";
        return false;
    }
    Graph g;
    if (!g.load(rt_, req.guideBin, "s" + key, err)) {
        *err = "the guide reader has nothing for " + key + " pictures (" + *err + ")";
        return false;
    }
    const auto &gi = g.inputs(), &go = g.outputs();
    const std::vector<uint32_t> first = { 1, 3, (uint32_t)h_, (uint32_t)w_ }, last = { 1, (uint32_t)h_, (uint32_t)w_, 3 };
    if (gi.size() != 1 || go.size() != 1 || (gi[0].dims != first && gi[0].dims != last) || go[0].dims != std::vector<uint32_t>{ 1, (uint32_t)L, (uint32_t)GUIDE }) {
        *err = "the guide reader is laid out differently from what this engine knows";
        return false;
    }
    std::vector<float> img = guideInput(grey, w_, h_, gi[0].dims == last);
    std::vector<float> out((size_t)L * GUIDE);
    if (!g.run({{gi[0].name, &img}}, {{go[0].name, &out}}, err)) return false;
    *cemb = std::move(out);
    return true;
}

// decision 493: the start picture → the latent it is, through the picture encoder for this size (loaded, run, let go)
bool Pipeline::readStart(const Request &req, std::vector<float> *x0, std::vector<float> *rgb, std::string *err) {
    const std::string key = std::to_string(w_) + "x" + std::to_string(h_);
    const size_t N = (size_t)w_ * h_;
    rgb->assign(3 * N, 0.f);
    FILE *f = fopen(req.initPath.c_str(), "rb");
    const size_t got = f ? fread(rgb->data(), sizeof(float), 3 * N, f) : 0;
    if (f) fclose(f);
    if (got != 3 * N) {
        *err = "the start picture could not be read";
        return false;
    }
    Graph g;
    if (!g.load(rt_, req.encBin, "s" + key, err)) {
        *err = "the picture encoder has nothing for " + key + " pictures (" + *err + ")";
        return false;
    }
    const auto &gi = g.inputs(), &go = g.outputs();
    const uint32_t lw = (uint32_t)w_ / 8, lh = (uint32_t)h_ / 8;
    const std::vector<uint32_t> first = { 1, 3, (uint32_t)h_, (uint32_t)w_ }, last = { 1, (uint32_t)h_, (uint32_t)w_, 3 };
    const std::vector<uint32_t> latFirst = { 1, 16, lh, lw }, latLast = { 1, lh, lw, 16 };
    if (gi.size() != 1 || go.size() != 1 || (gi[0].dims != first && gi[0].dims != last) || (go[0].dims != latFirst && go[0].dims != latLast)) {
        *err = "the picture encoder is laid out differently from what this engine knows";
        return false;
    }
    std::vector<float> img = encoderInput(*rgb, w_, h_, gi[0].dims == last);
    std::vector<float> out((size_t)16 * lw * lh);
    if (!g.run({{gi[0].name, &img}}, {{go[0].name, &out}}, err)) return false;
    *x0 = go[0].dims == latLast ? latentFromChannelsLast(out, (int)lw, (int)lh) : std::move(out);
    return true;
}

bool Pipeline::decode(const std::vector<float> &lat, std::vector<uint8_t> *rgba, std::string *err) {
    const size_t N = (size_t)w_ * h_;
    std::vector<float> rgb(3 * N);
    if (!dec_.run({{"lat", &lat}}, {{"rgb", &rgb}}, err)) return false;
    rgba->resize(4 * N);
    auto byte = [](float v) { return (uint8_t)std::lround(std::fmin(std::fmax(v, 0.f), 1.f) * 255.f); };
    for (size_t p = 0; p < N; p++) {
        (*rgba)[4 * p] = byte(rgb[p]);
        (*rgba)[4 * p + 1] = byte(rgb[N + p]);
        (*rgba)[4 * p + 2] = byte(rgb[2 * N + p]);
        (*rgba)[4 * p + 3] = 255;
    }
    return true;
}

bool Pipeline::warm(int w, int h, bool slots, const std::atomic<bool> &cancel, std::string *err) {
    if (!canMake(w, h, slots, err)) return false;
    waitSaver();
    // the prompt reader first where both are kept (a 16 GB phone): the first picture then reads its prompt at once
    if (keepText_ && !text_.loaded() && !openFile(text_, "text", "", err)) {
        keepText_ = false;
        err->clear();
    }
    if (useSize(w, h, slots, cancel, err)) return true;
    // as a picture does: both did not fit, so the reader goes and is let go after each use from now on
    if (*err == "cancelled" || !text_.loaded()) return false;
    text_.release();
    keepText_ = false;
    err->clear();
    return useSize(w, h, slots, cancel, err);
}

Result Pipeline::generate(const Request &req, const std::function<void(int, int)> &progress,
                          const std::function<void(const std::vector<uint8_t> &, int, int, int)> &preview, const std::atomic<bool> &cancel) {
    Result res;
    std::string &err = res.error;
    if (req.steps < 1 || req.steps > 50) {
        err = "steps must be 1 to 50";
        return res;
    }
    waitSaver(); // the last picture's slots are written before the pieces may change
    struct Burst {
        Runtime &rt;
        explicit Burst(Runtime &r) : rt(r) { rt.burst(true); }
        ~Burst() {
            // each stage after the last step says how long it took (decision 332): a picture that stops at "8 of 8" shows where
            double t = now();
            rt.burst(false);
            fprintf(stderr, "anima: NPU back to normal power in %.0f ms\n", now() - t);
            fflush(stderr);
        }
    } burst(rt_);

    double t0 = now();
    // decision 365: above CFG 1, the drawing model also runs with what to leave out, each step
    const float cfg = cleanCfg(req.cfg);
    const bool guidedByCfg = cfg > 1.f;
    std::string neg = req.negative;
    if (neg.find_first_not_of(" \t\r\n") == std::string::npos) neg = DEFAULT_NEGATIVE;
    if (!encode(req.prompt, guidedByCfg ? &neg : nullptr, req.swapOne, &res)) return res;
    const std::vector<float> &ctx = ctx_;
    const std::vector<float> &ctxN = ctxNeg_;
    double t1 = now();
    res.msText = t1 - t0;
    if (cancel) {
        err = "cancelled";
        return res;
    }
    const bool slots = !req.loras.empty();
    // a size or LoRAs this model cannot take is said as it is, not taken for a lack of memory below
    if (!canMake(req.width, req.height, slots, &err)) {
        if (slots && err.find("LoRA") != std::string::npos) err = "LoRA: " + err;
        return res;
    }
    if (!useSize(req.width, req.height, slots, cancel, &err)) {
        // both models at once did not fit: the text model goes, and is let go after each use from now on
        if (err == "cancelled" || !text_.loaded()) return res;
        text_.release();
        keepText_ = false;
        err.clear();
        if (!useSize(req.width, req.height, slots, cancel, &err)) return res;
    }
    if (slots) {
        // decision 369: the slots are filled when the LoRAs (or their strengths, or the files) change; in one order
        // whatever order they were picked in (decision 373: the same set is the same slots, kept and cached as one)
        std::vector<LoraUse> loras = req.loras;
        std::sort(loras.begin(), loras.end(), [](const LoraUse &x, const LoraUse &y) { return x.path != y.path ? x.path < y.path : x.strength < y.strength; });
        std::string key;
        for (const auto &l : loras) {
            // the file's full stamp, as the disk cache keys it (decision 437: size and whole seconds kept a LoRA replaced
            // within the same second at the same size)
            char buf[32];
            snprintf(buf, sizeof buf, "|%.4f|", (double)l.strength);
            key += l.path + buf + fileStamp(l.path) + "\n";
        }
        if (key != loraKey_) {
            const double tl = now();
            loraKey_.clear();
            // decision 372: slots filled before for these LoRAs come from the cache folder; one LoRA alone is kept
            // whatever its strength, and only its b side is scaled when the strength changes
            const bool single = loras.size() == 1;
            const std::string ck = cache_.empty() ? "" : slotKey(loras, single);
            float was = 0;
            bool hit = !ck.empty() && loadSlots(ck, &was, &loraNote_);
            if (hit && single && was != loras[0].strength) {
                // scaled down only (or its sign turned): the stored fp16 values scaled up would carry the rounding of a
                // weaker fill, so a stronger one is filled again and kept instead; strength 0 is the fill's (an error)
                const float s1 = loras[0].strength;
                if (s1 == 0.f || std::fabs(s1) > std::fabs(was)) hit = false;
                for (auto &p : part_) {
                    if (!hit) break;
                    if (!p.scaleFixed("b_", s1 / was)) hit = false;
                }
            }
            if (hit) fprintf(stderr, "anima: LoRA slots from the cache in %.0f ms (%s)\n", now() - tl, loraNote_.c_str());
            else {
                if (!fillSlots(loras, cancel, &loraNote_, &err)) {
                    if (err != "cancelled") err = "LoRA: " + err;
                    return res;
                }
                fprintf(stderr, "anima: LoRA slots filled in %.0f ms (%s)\n", now() - tl, loraNote_.c_str());
                if (!ck.empty()) saveSlots(ck, single ? loras[0].strength : 0.f, loraNote_); // written while drawing
            }
            loraKey_ = key;
            fflush(stderr);
        }
        res.loraNote = loraNote_;
    }
    double t2 = now();
    res.msLoad = t2 - t1;
    // swap-one-piece: a new prompt no longer opens every piece again, so one that stopped working would fail for each
    // of them: with the switch on, a failed picture lets all of it go, and the next one opens it afresh
    const auto drawingFailed = [&] {
        if (!req.swapOne || keepText_) return;
        waitSaver(); // it may still read the pieces' slots
        if (swapped_) swapFailed_ = true;
        fprintf(stderr, "anima: the drawing failed (%s): all of the drawing model is opened again for the next picture%s\n", err.c_str(), swapped_ ? ", and from now on for each new prompt" : "");
        fflush(stderr);
        dropDrawing();
    };

    const int hp = h_ / 16, wp = w_ / 16, L = hp * wp;
    // decision 493: a start picture starts part of the way down (how much: `change`); a mask keeps the rest
    const bool started = !req.initPath.empty();
    const bool masked = started && !req.maskPath.empty();
    // decision 541: the schedule asked for; "simple" keeps the engine's own (and its even way down from a picture, 493)
    const bool simple = req.schedule == "simple" || !knownSchedule(req.schedule);
    std::vector<float> sig = simple ? (started ? startSchedule(req.steps, req.change) : sigmas(req.steps)) : started ? scheduleFrom(req.schedule, req.steps, req.change) : scheduleSigmas(req.schedule, req.steps);
    std::vector<float> lat((size_t)16 * (h_ / 8) * (w_ / 8)), v(lat.size()), vU(guidedByCfg ? lat.size() : 0), d;
    Noise noise(req.seed), fresh(req.seed ^ 0xA5A5A5A5DEADBEEFull);
    std::vector<float> x0, eps, startRgb, pixMask, mLat;
    if (started) {
        const double te = now();
        if (!readStart(req, &x0, &startRgb, &err)) {
            drawingFailed();
            return res;
        }
        if (masked) {
            pixMask.assign((size_t)w_ * h_, 0.f);
            FILE *f = fopen(req.maskPath.c_str(), "rb");
            const size_t got = f ? fread(pixMask.data(), sizeof(float), pixMask.size(), f) : 0;
            if (f) fclose(f);
            if (got != pixMask.size()) {
                err = "the mask could not be read";
                return res;
            }
            mLat = latentMask(pixMask, w_, h_);
        }
        fprintf(stderr, "anima: start picture encoded in %.0f ms (change %.2f%s)\n", now() - te, (double)req.change, masked ? ", masked" : "");
        fflush(stderr);
        eps.resize(lat.size());
        for (auto &e : eps) e = noise.next();
    } else {
        for (auto &x : lat) x = noise.next() * sig[0];
    }
    std::vector<float> x((size_t)L * 68), emb(DRAW), out((size_t)L * 64), cemb((size_t)L * GUIDE, 0.f), st(1, 0.f);
    // decision 359: a guide picture is read once, then followed for the first part of the way (st 0 after: no guide)
    const bool guided = !req.guidePath.empty();
    if (guided) {
        if (!readGuide(req, L, &cemb, &err)) {
            drawingFailed();
            return res;
        }
        fprintf(stderr, "anima: guide picture read in %.0f ms\n", now() - t2);
        fflush(stderr);
    }
    const float endSigma = guideEndSigma(req.guideEnd);
    Stepper stepper(samplerOf(req.sampler), sig); // decision 362
    const std::vector<float> &lv = stepper.levels();
    if (started) noised(x0, eps, lv[0], lat); // decision 493: the start picture at the first level
    // decision 372: what every run of a piece reads unchanged (the contexts, the guide embedding) is put in its own type
    // once a picture, and the hidden state goes from piece to piece as the pieces write it
    Bytes ctxB[4], ctxNB[4], cembB[4], hA, hB, embB, loraB;
    for (int k = 0; k < 4; k++) {
        part_[k].packInput("ctx", ctx, &ctxB[k]);
        if (guidedByCfg) part_[k].packInput("ctx", ctxN, &ctxNB[k]);
        part_[k].packInput("cemb", cemb, &cembB[k]);
    }
    const int guidedSteps = !guidedByCfg ? 0 : req.cfgSteps > 0 && req.cfgSteps < req.steps ? req.cfgSteps : req.steps;
    runStats() = RunStats();
    for (int i = 0; i < req.steps; i++) {
        const float s = lv[(size_t)i];
        st[0] = guided && guideAt(s, endSigma) ? req.guideStrength : 0.f;
        if (masked) keepOutside(lat, x0, eps, mLat, s); // decision 493: outside the mask, the start picture at this level
        timestepEmbedding(s, emb.data());
        patchify(lat.data(), x.data(), hp, wp);
        // the drawing model's velocity with a context (the prompt's, or what to leave out)
        auto model = [&](bool neg, std::vector<float> *vel) {
            const Bytes *c[4];
            for (int k = 0; k < 4; k++) c[k] = neg ? &ctxNB[k] : &ctxB[k];
            if (!part_[0].run({{"x", &x}, {"emb", &emb}, {"ctx", c[0]}, {"cemb", &cembB[0]}, {"st", &st}}, {{"x_out", &hA}, {"emb_out", &embB}, {"lora_out", &loraB}}, &err))
                return false;
            for (int k = 1; k <= 2; k++) {
                if (!part_[k].run({{"x", &hA}, {"emb", &embB}, {"lora", &loraB}, {"ctx", c[k]}, {"cemb", &cembB[k]}, {"st", &st}}, {{"x_out", &hB}}, &err))
                    return false;
                std::swap(hA, hB);
            }
            if (!part_[3].run({{"x", &hA}, {"emb", &embB}, {"lora", &loraB}, {"ctx", c[3]}, {"cemb", &cembB[3]}, {"st", &st}}, {{"out", &out}}, &err))
                return false;
            unpatchify(out.data(), vel->data(), hp, wp);
            return true;
        };
        // decision 372: guidance on the first steps only when asked (the late steps add detail, not layout); where it
        // stops, the multistep samplers start afresh (review)
        if (i == guidedSteps && i > 0 && guidedByCfg) stepper.restart();
        if (!model(false, &v)) {
            drawingFailed();
            return res;
        }
        if (i < guidedSteps) {
            if (cancel) {
                err = "cancelled";
                return res;
            }
            if (!model(true, &vU)) {
                drawingFailed();
                return res;
            }
            cfgMix(v, vU, cfg);
        }
        if (masked) keepOutsideVelocity(v, lat, x0, mLat, s);
        if (cancel) {
            err = "cancelled";
            return res;
        }
        if (preview && req.previewEvery > 0 && (i + 1) % req.previewEvery == 0 && i + 1 < req.steps) {
            denoised(lat, v, s, d);
            std::vector<uint8_t> px;
            const RunStats before = runStats(); // the preview's decoder is not the drawing's NPU time (review)
            if (decode(d, &px, &err)) preview(px, w_, h_, i + 1);
            err.clear();
            runStats() = before;
        }
        stepper.step(lat, v, i, fresh);
        if (progress) progress(i + 1, req.steps);
    }
    double t3 = now();
    res.msDraw = t3 - t2;
    const RunStats rs = runStats();
    res.msNpu = rs.execMs;
    fprintf(stderr, "anima: %d steps in %.0f ms (%d piece runs: in the NPU %.0f ms, this engine's packing %.0f ms)%s; decoding the picture\n", req.steps, res.msDraw, rs.runs, rs.execMs, rs.hostMs,
            guidedByCfg && guidedSteps < req.steps ? (", guided " + std::to_string(guidedSteps) + " of " + std::to_string(req.steps) + " steps").c_str() : "");
    fflush(stderr);
    if (masked) keepOutsideEnd(lat, x0, mLat);
    if (!decode(lat, &res.rgba, &err)) {
        drawingFailed();
        return res;
    }
    // decision 493: the unpainted part is the start picture's own pixels (the tiny encoder and decoder soften it a little),
    // blended over a few pixels outside the painted edge so no seam shows
    if (masked) pasteBack(res.rgba, startRgb, featherMask(pixMask, w_, h_, 6), w_, h_);
    fprintf(stderr, "anima: decoded in %.0f ms\n", now() - t3);
    fflush(stderr);
    res.width = w_;
    res.height = h_;
    res.msDecode = now() - t3;
    return res;
}

// ---------- decision 372: the caches ----------

std::string Pipeline::promptFile(const std::string &text) const { return cache_ + "/prompts/" + hex64(fnv64(text, fnv64(textStamp_))) + ".ctx"; }

bool Pipeline::loadPrompt(const std::string &text, std::vector<float> *ctx, bool *cut) const {
    const std::string path = promptFile(text);
    if (!readPromptFile(path, textStamp_, text, (size_t)ROWS * WIDTH, ctx, cut)) return false;
    touchFile(path);
    return true;
}

void Pipeline::savePrompt(const std::string &text, const std::vector<float> &ctx, bool cut) const {
    if (writePromptFile(promptFile(text), textStamp_, text, ctx, cut)) evictOld(cache_ + "/prompts", ".ctx", KEEP_PROMPTS);
}

std::string Pipeline::slotKey(const std::vector<LoraUse> &loras, bool single) const {
    // the pieces (their files and the size open), the build's residual scale, and each LoRA file as it is now; the
    // strengths too, unless one LoRA alone (then the slots are scaled to its strength when read)
    std::string k = std::string("slots1|") + CACHE_VERSION + "|" + dir_ + "|" + std::to_string(w_) + "x" + std::to_string(h_);
    for (int i = 0; i < 4; i++) k += "|" + fileStamp(dir_ + "/part" + std::to_string(i) + ".bin");
    k += "|" + fileStamp(dir_ + "/lora_slots.json");
    for (const auto &l : loras) {
        k += "|" + l.path + "=" + fileStamp(l.path);
        if (!single) {
            char b[32];
            snprintf(b, sizeof b, "@%.4f", (double)l.strength);
            k += b;
        }
    }
    return k;
}

bool Pipeline::loadSlots(const std::string &key, float *strength, std::string *note) {
    const std::string path = cache_ + "/slots/" + hex64(fnv64(key)) + ".slots";
    float was = 0;
    std::string n;
    std::vector<std::vector<Port>> pieces;
    if (!readSlotsFile(path, key, &was, &n, &pieces) || pieces.size() != 4) return false;
    const auto isSlot = [](const std::string &n) { return n.compare(0, 2, "a_") == 0 || n.compare(0, 2, "b_") == 0; };
    for (int k = 0; k < 4; k++) {
        // every slot input of the piece once, and nothing else (review: a damaged file never pins another input)
        std::set<std::string> want, got;
        for (const Port &p : part_[k].inputs())
            if (isSlot(p.name)) want.insert(p.name);
        for (const Port &p : pieces[(size_t)k]) got.insert(p.name);
        if (want.empty() || got != want || pieces[(size_t)k].size() != want.size()) return false;
    }
    for (int k = 0; k < 4; k++) {
        // each in its type and size, or none of this is used (the caller fills them all again)
        for (Port &p : pieces[(size_t)k])
            if (!part_[k].setFixedBytes(p.name, p.dataType, p.scale, p.offset, p.count, std::move(p.raw))) return false;
    }
    *strength = was;
    *note = n;
    touchFile(path);
    return true;
}

void Pipeline::saveSlots(const std::string &key, float strength, const std::string &note) {
    waitSaver();
    std::vector<std::vector<const Port *>> ports(4);
    uint64_t total = 0;
    for (int k = 0; k < 4; k++) {
        ports[(size_t)k] = part_[k].fixedInputs();
        for (const Port *p : ports[(size_t)k]) total += p->raw.size();
    }
    const std::string dir = cache_ + "/slots";
    if (total == 0 || freeBytes(dir) < total + (512ull << 20)) return; // room for it and then some, or not kept
    const std::string path = dir + "/" + hex64(fnv64(key)) + ".slots";
    // written beside the drawing (it only reads these buffers); waited for before anything changes them
    saver_ = std::thread([path, dir, key, strength, note, ports] {
        if (writeSlotsFile(path, key, strength, note, ports)) evictOld(dir, ".slots", KEEP_SLOTS);
    });
}

void Pipeline::waitSaver() {
    if (saver_.joinable()) saver_.join();
}

} // namespace anima
