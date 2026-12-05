// The Anima Turbo engine's parts that need no NPU, on a computer (decision 324): scripts/test-anima-host.sh
//   anima_test <qwen_tokenizer.json> <t5_tokenizer.json> <fixture.json>
// - both tokenizers give Hugging Face's ids for every prompt in fixture.json (make_fixture.py);
// - the noise levels, the patch layout, the samplers and the prompt rows behave as the model card says.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <sstream>

#include "../pipeline.h"
#include "nlohmann/json.hpp"

static int fails = 0;
#define CHECK(c, ...)                                                                                                                      \
    do {                                                                                                                                   \
        if (!(c)) {                                                                                                                        \
            fails++;                                                                                                                       \
            printf("FAIL %s:%d: ", __FILE__, __LINE__);                                                                                    \
            printf(__VA_ARGS__);                                                                                                           \
            printf("\n");                                                                                                                  \
        }                                                                                                                                  \
    } while (0)

static void tokenizers(const char *qp, const char *tp, const char *fp) {
    anima::QwenTokenizer q;
    anima::T5Tokenizer t;
    std::string err;
    CHECK(q.load(qp, &err), "qwen: %s", err.c_str());
    CHECK(t.load(tp, &err), "t5: %s", err.c_str());
    std::ifstream f(fp);
    std::stringstream ss;
    ss << f.rdbuf();
    auto fx = nlohmann::json::parse(ss.str());
    for (auto &c : fx) {
        std::string s = c["text"];
        std::vector<int32_t> qe = c["qwen"], te = c["t5"];
        CHECK(q.encode(s) == qe, "qwen ids differ for %s", nlohmann::json(s).dump().c_str());
        CHECK(t.encode(s) == te, "t5 ids differ for %s", nlohmann::json(s).dump().c_str());
    }
    printf("tokenizers: %zu prompts\n", fx.size());
}

static void arithmetic() {
    // noise levels: from 1 down, falling, ending at 0; 8 steps as ComfyUI's simple scheduler with shift 3
    auto s = anima::sigmas(8);
    CHECK(s.size() == 9 && std::fabs(s[0] - 1.f) < 1e-6 && s[8] == 0.f, "sigmas ends");
    for (size_t i = 1; i < s.size(); i++) CHECK(s[i] < s[i - 1], "sigmas fall at %zu", i);
    // t = (999 - 125·k + 1)/1000 → 3t / (1 + 2t)
    for (int k = 0; k < 8; k++) {
        double t = (999 - (int)(k * 125.0) + 1) / 1000.0;
        CHECK(std::fabs(s[(size_t)k] - 3 * t / (1 + 2 * t)) < 1e-6, "sigma %d", k);
    }
    // timestep embedding: cos | sin; at sigma 0 all cos 1 and sin 0
    std::vector<float> e(2048);
    anima::timestepEmbedding(0.f, e.data());
    CHECK(e[0] == 1.f && e[1023] == 1.f && e[1024] == 0.f && e[2047] == 0.f, "embedding at 0");
    anima::timestepEmbedding(0.5f, e.data());
    CHECK(std::fabs(e[0] - std::cos(0.5f)) < 1e-6 && std::fabs(e[1024] - std::sin(0.5f)) < 1e-6, "embedding at 0.5");
    // patches: the 2×2 block of channel c at patch (py, px) lands at row[c·4 + dy·2 + dx]; the mask channel is zero
    const int hp = 3, wp = 5, lh = 6, lw = 10;
    std::vector<float> lat(16 * lh * lw);
    for (size_t i = 0; i < lat.size(); i++) lat[i] = (float)i;
    std::vector<float> x(hp * wp * 68);
    anima::patchify(lat.data(), x.data(), hp, wp);
    CHECK(x[(1 * wp + 2) * 68 + 3 * 4 + 1 * 2 + 0] == lat[(3 * lh + 2 + 1) * lw + 4 + 0], "patchify place");
    CHECK(x[(2 * wp + 4) * 68 + 64] == 0.f && x[(2 * wp + 4) * 68 + 67] == 0.f, "patchify mask");
    // the model's output layout (dy, dx, c) back to the latent
    std::vector<float> o(hp * wp * 64), back(lat.size(), -1);
    for (int py = 0; py < hp; py++)
        for (int px = 0; px < wp; px++)
            for (int dy = 0; dy < 2; dy++)
                for (int dx = 0; dx < 2; dx++)
                    for (int c = 0; c < 16; c++) o[(py * wp + px) * 64 + dy * 32 + dx * 16 + c] = lat[(c * lh + 2 * py + dy) * lw + 2 * px + dx];
    anima::unpatchify(o.data(), back.data(), hp, wp);
    CHECK(back == lat, "unpatchify inverts the output layout");
    // noise: the same for a seed, about N(0, 1)
    anima::Noise a(42), b(42), c(43);
    double sum = 0, sq = 0;
    bool same = true, differ = false;
    for (int i = 0; i < 200000; i++) {
        float va = a.next(), vb = b.next(), vc = c.next();
        same &= va == vb;
        differ |= va != vc;
        sum += va;
        sq += (double)va * va;
    }
    CHECK(same && differ, "noise follows the seed");
    CHECK(std::fabs(sum / 200000) < 0.01 && std::fabs(sq / 200000 - 1) < 0.02, "noise is standard normal (mean %g var %g)", sum / 200000, sq / 200000);
    // Euler: with the true velocity (noise − picture) the picture comes out exactly at sigma 0
    std::vector<float> pic = {0.3f, -0.7f, 1.2f}, eps = {1.f, -0.5f, 0.25f}, lt(3), v(3);
    auto lv = anima::sigmas(4);
    for (int i = 0; i < 3; i++) lt[i] = (1 - lv[0]) * pic[i] + lv[0] * eps[i];
    for (int k = 0; k < 4; k++) {
        for (int i = 0; i < 3; i++) v[i] = eps[i] - pic[i];
        anima::eulerStep(lt, v, lv[(size_t)k], lv[(size_t)k + 1]);
    }
    for (int i = 0; i < 3; i++) CHECK(std::fabs(lt[i] - pic[i]) < 1e-5, "euler reaches the picture");
    // Euler a: the last step lands on the denoised picture
    std::vector<float> la = {0.5f, 0.5f, 0.5f}, va2 = {0.1f, 0.2f, 0.3f};
    anima::Noise n(1);
    anima::eulerAncestralStep(la, va2, 0.4f, 0.f, n);
    for (int i = 0; i < 3; i++) CHECK(std::fabs(la[i] - (0.5f - 0.4f * va2[i])) < 1e-6, "euler a last step");
    // decision 359: the guide picture's layout, and the part of the way it is followed
    {
        std::vector<float> grey = { 0.f, 0.25f, 0.5f, 1.5f, -1.f, 1.f }; // 3 wide, 2 high; out of range is clamped
        auto cf = anima::guideInput(grey, 3, 2, false), cl = anima::guideInput(grey, 3, 2, true);
        CHECK(cf.size() == 18 && cl.size() == 18, "guide input size");
        for (int p = 0; p < 6; p++)
            for (int c = 0; c < 3; c++) {
                const float g = std::min(1.f, std::max(0.f, grey[p]));
                CHECK(cf[c * 6 + p] == g, "guide channels first p%d c%d", p, c);
                CHECK(cl[p * 3 + c] == g, "guide channels last p%d c%d", p, c);
            }
        CHECK(std::fabs(anima::guideEndSigma(0.5f) - 0.75f) < 1e-6, "end_percent 0.5 is sigma 0.75 on shift 3");
        CHECK(anima::guideEndSigma(0.f) == 1.f && anima::guideEndSigma(1.f) == 0.f, "guide end at the ends");
        auto sig = anima::sigmas(8);
        int on = 0;
        for (int i = 0; i < 8; i++) on += anima::guideAt(sig[(size_t)i], anima::guideEndSigma(0.5f));
        CHECK(on == 5, "8 steps: the guide on for the steps down to sigma 0.75 (%d)", on);
        on = 0;
        for (int i = 0; i < 8; i++) on += anima::guideAt(sig[(size_t)i], anima::guideEndSigma(1.f));
        CHECK(on == 8, "end 1: every step");
    }
    // decision 362: the newer samplers against a plain transliteration of ComfyUI's (dpmpp_2m, res_multistep with eta
    // 0, er_sde with s_noise 0) on a toy denoiser D(x, σ) = 0.6·x·(1−σ) + 0.1·σ, 8 steps of the shift-3 schedule – all
    // the way, and stopped one step short (where the multistep parts still show)
    {
        auto run = [](anima::Sampler k, std::vector<float> sched) {
            anima::Stepper st(k, sched);
            st.noiseScale = 0.f;
            anima::Noise n(5);
            std::vector<float> x = {0.3f, -1.2f, 0.8f}, v(3);
            for (int i = 0; i + 1 < (int)sched.size(); i++) {
                const float s = st.levels()[(size_t)i];
                for (int j = 0; j < 3; j++) v[(size_t)j] = (x[(size_t)j] - (0.6f * x[(size_t)j] * (1 - s) + 0.1f * s)) / s;
                st.step(x, v, i, n);
            }
            return x;
        };
        auto full = anima::sigmas(8), short7 = full;
        short7.pop_back();
        struct Want { anima::Sampler k; const char *name; std::vector<float> sched; float x[3]; };
        const Want want[] = {
            {anima::Sampler::Dpm2m, "dpm++ 2m", full, {0.1004473f, -0.1618361f, 0.1878751f}},
            {anima::Sampler::ResMultistep, "res multistep", full, {0.1004228f, -0.1625630f, 0.1880847f}},
            {anima::Sampler::ErSde, "er-sde", full, {0.0489757f, 0.0489755f, 0.0489757f}},
            {anima::Sampler::Dpm2m, "dpm++ 2m, 7 of 8", short7, {0.1677316f, -0.4567527f, 0.3758930f}},
            {anima::Sampler::ResMultistep, "res multistep, 7 of 8", short7, {0.1676733f, -0.4584834f, 0.3763922f}},
            {anima::Sampler::ErSde, "er-sde, 7 of 8", short7, {0.0451802f, 0.0451798f, 0.0451803f}},
        };
        for (const auto &w : want) {
            auto x = run(w.k, w.sched);
            for (int j = 0; j < 3; j++) CHECK(std::fabs(x[(size_t)j] - w.x[j]) < 2e-5f, "%s x[%d] %.7f, want %.7f", w.name, j, x[(size_t)j], w.x[j]);
        }
        anima::Stepper er(anima::Sampler::ErSde, full);
        CHECK(std::fabs(er.levels()[0] - 0.99996666f) < 1e-7f && er.levels()[1] == full[1], "er-sde starts just under 1");
        CHECK(anima::Stepper(anima::Sampler::Dpm2m, full).levels()[0] == 1.f, "the others start at 1");
        CHECK(anima::samplerOf("er_sde") == anima::Sampler::ErSde && anima::samplerOf("res_multistep") == anima::Sampler::ResMultistep && anima::samplerOf("dpm") == anima::Sampler::Dpm2m, "sampler names");
        CHECK(anima::samplerOf("euler_a") == anima::Sampler::EulerA && anima::samplerOf("lcm") == anima::Sampler::Euler && anima::samplerOf("") == anima::Sampler::Euler, "others are Euler");
        // with its noise, ER-SDE stays finite and lands on the picture estimate at the end
        anima::Stepper en(anima::Sampler::ErSde, full);
        anima::Noise nn(9);
        std::vector<float> x = {0.3f, -1.2f, 0.8f}, v(3);
        for (int i = 0; i < 8; i++) {
            const float s = en.levels()[(size_t)i];
            for (int j = 0; j < 3; j++) v[(size_t)j] = (x[(size_t)j] - (0.6f * x[(size_t)j] * (1 - s) + 0.1f * s)) / s;
            if (i == 7) for (int j = 0; j < 3; j++) CHECK(std::isfinite(x[(size_t)j]), "er-sde with noise finite");
            en.step(x, v, i, nn);
        }
        for (int j = 0; j < 3; j++) CHECK(std::isfinite(x[(size_t)j]), "er-sde result finite");
    }
    printf("arithmetic checked\n");
}

static void prompts() {
    // rows: Qwen ids padded with its end token and masked; T5 rows past the prompt zero, masked, weight 0
    std::vector<int8_t> q8((size_t)151936 * 1024 + 151936 * 4, 0);
    float *scale = reinterpret_cast<float *>(q8.data() + (size_t)151936 * 1024);
    q8[(size_t)7 * 1024 + 3] = 5;
    scale[7] = 0.5f;
    std::vector<uint16_t> t5((size_t)32128 * 1024, 0);
    t5[(size_t)9 * 1024] = anima::toHalf(2.f);
    anima::Tables tab;
    tab.qwenQ8 = q8.data();
    tab.qwenScale = scale;
    tab.t5 = t5.data();
    anima::TextInputs ti;
    std::string err;
    CHECK(anima::textInputs({7, 7}, {9, 1}, tab, &ti, &err), "%s", err.c_str());
    CHECK(ti.qwen[3] == 2.5f && ti.qwen[1024 + 3] == 2.5f, "qwen rows from the 8-bit table");
    CHECK(ti.srcBias[1] == 0.f && ti.srcBias[2] == -30000.f, "qwen padding masked");
    CHECK(ti.t5[0] == 2.f && ti.t5[2 * 1024] == 0.f, "t5 rows");
    CHECK(ti.tgtBias[1] == 0.f && ti.tgtBias[2] == -30000.f && ti.keep[1] == 1.f && ti.keep[2] == 0.f, "t5 padding");
    CHECK(!ti.cut, "a short prompt is not cut");
    std::vector<int32_t> longQ(300, 7), longT(300, 9);
    longT.push_back(1);
    CHECK(anima::textInputs(longQ, longT, tab, &ti, &err) && ti.cut, "a long prompt is cut");
    CHECK(ti.tgtBias[254] == 0.f && ti.tgtBias[255] == -30000.f, "255 T5 rows at most");
    CHECK(!anima::textInputs({}, {1}, tab, &ti, &err), "an empty prompt is refused");
    printf("prompt rows checked\n");
}

// decision 365: classifier-free guidance
static void guidance() {
    std::vector<float> v = {1.f, 2.f, -1.f}, u = {0.5f, 2.f, 1.f};
    std::vector<float> same = v;
    anima::cfgMix(same, u, 1.f);
    CHECK(same == v, "CFG 1 leaves the velocity as it is");
    anima::cfgMix(v, u, 3.f);
    CHECK(std::fabs(v[0] - 2.f) < 1e-6f && std::fabs(v[1] - 2.f) < 1e-6f && std::fabs(v[2] + 5.f) < 1e-6f, "u + 3(v - u)");
    CHECK(anima::cleanCfg(0.f) == 1.f && anima::cleanCfg(40.f) == 12.f && anima::cleanCfg(4.5f) == 4.5f && anima::cleanCfg(NAN) == 1.f, "CFG kept to 1..12");
    printf("guidance checked\n");
}

int main(int argc, char **argv) {
    if (argc < 4) {
        printf("usage: anima_test <qwen_tokenizer.json> <t5_tokenizer.json> <fixture.json>\n");
        return 2;
    }
    tokenizers(argv[1], argv[2], argv[3]);
    arithmetic();
    prompts();
    guidance();
    printf(fails ? "%d FAILED\n" : "all passed\n", fails);
    return fails ? 1 : 0;
}
