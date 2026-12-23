// The Anima Turbo engine's parts that need no NPU, on a computer (decision 324): scripts/test-anima-host.sh
//   anima_test <qwen_tokenizer.json> <t5_tokenizer.json> <fixture.json>
// - both tokenizers give Hugging Face's ids for every prompt in fixture.json (make_fixture.py);
// - the noise levels, the patch layout, the samplers and the prompt rows behave as the model card says.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <sstream>

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cstring>
#include <map>

#include "../diskcache.h"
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

// ---- decision 369: LoRA files → slot inputs ----

namespace {
struct Ten {
    std::string dtype;
    std::vector<int64_t> shape;
    std::vector<float> v;
};
// a .safetensors file of these tensors (F32, F16 or BF16)
std::vector<uint8_t> stFile(const std::map<std::string, Ten> &ts) {
    nlohmann::json h = nlohmann::json::object();
    std::vector<uint8_t> data;
    for (const auto &kv : ts) {
        const Ten &t = kv.second;
        size_t b = data.size();
        for (float f : t.v) {
            if (t.dtype == "F32") {
                uint8_t x[4];
                memcpy(x, &f, 4);
                data.insert(data.end(), x, x + 4);
            } else if (t.dtype == "F16") {
                uint16_t u = anima::toHalf(f);
                data.push_back(u & 0xff), data.push_back(u >> 8);
            } else {
                uint32_t u;
                memcpy(&u, &f, 4);
                u >>= 16;
                data.push_back(u & 0xff), data.push_back((u >> 8) & 0xff);
            }
        }
        h[kv.first] = {{"dtype", t.dtype}, {"shape", t.shape}, {"data_offsets", {b, data.size()}}};
    }
    h["__metadata__"] = {{"ss_network_module", "networks.lora_anima"}};
    std::string hs = h.dump();
    std::vector<uint8_t> out(8);
    uint64_t n = hs.size();
    for (int i = 0; i < 8; i++) out[(size_t)i] = (uint8_t)(n >> (8 * i));
    out.insert(out.end(), hs.begin(), hs.end());
    out.insert(out.end(), data.begin(), data.end());
    return out;
}
std::string writeSt(const std::string &name, const std::map<std::string, Ten> &ts) {
    std::string path = "/tmp/anima_test_" + std::to_string(getpid()) + "_" + name;
    std::vector<uint8_t> b = stFile(ts);
    FILE *f = fopen(path.c_str(), "wb");
    fwrite(b.data(), 1, b.size(), f);
    fclose(f);
    return path;
}
std::vector<float> rnd(size_t n, uint64_t seed, float scale = 1.f) {
    anima::Noise z(seed);
    std::vector<float> v(n);
    for (auto &x : v) x = z.next() * scale;
    return v;
}
// what a slot adds for block j: Σ_c a[i][c] · b[c][o], as out × in
std::vector<double> slotDelta(const std::vector<float> &a, const std::vector<float> &b, int j, int in, int out, int R) {
    std::vector<double> d((size_t)out * in, 0.0);
    for (int o = 0; o < out; o++)
        for (int i = 0; i < in; i++)
            for (int c = 0; c < R; c++) d[(size_t)o * in + i] += (double)a[((size_t)j * in + i) * R + c] * b[((size_t)j * R + c) * out + o];
    return d;
}
// scale · up (out × r) · down (r × in)
std::vector<double> loraDelta(const std::vector<float> &up, const std::vector<float> &down, int out, int in, int r, double scale) {
    std::vector<double> d((size_t)out * in, 0.0);
    for (int o = 0; o < out; o++)
        for (int i = 0; i < in; i++)
            for (int c = 0; c < r; c++) d[(size_t)o * in + i] += scale * up[(size_t)o * r + c] * down[(size_t)c * in + i];
    return d;
}
double maxDiff(const std::vector<double> &x, const std::vector<double> &y) {
    double m = 0;
    for (size_t i = 0; i < x.size(); i++) m = std::max(m, std::fabs(x[i] - y[i]));
    return m;
}
} // namespace

static void loras() {
    using anima::loraKey;
    using K = anima::LoraKey;
    // names: kohya and diffusion-pipe / PEFT come out the same; other parts of the model are not ours
    auto k = loraKey("lora_unet_blocks_12_self_attn_q_proj.lora_down.weight");
    CHECK(k.block == 12 && k.target == "sa_q" && k.kind == K::Down, "kohya q down: %d %s", k.block, k.target.c_str());
    k = loraKey("lora_unet_blocks_0_mlp_layer2.lora_up.weight");
    CHECK(k.block == 0 && k.target == "mlp2" && k.kind == K::Up, "kohya mlp2 up");
    k = loraKey("lora_unet_blocks_27_cross_attn_output_proj.alpha");
    CHECK(k.block == 27 && k.target == "ca_o" && k.kind == K::Alpha, "kohya alpha");
    k = loraKey("diffusion_model.blocks.3.cross_attn.k_proj.lora_A.weight");
    CHECK(k.block == 3 && k.target == "ca_k" && k.kind == K::Down, "peft A");
    k = loraKey("diffusion_model.blocks.3.adaln_modulation_mlp.2.lora_B.weight");
    CHECK(k.block == 3 && k.target == "mml2" && k.kind == K::Up, "peft modulation B");
    k = loraKey("base_model.model.net.blocks.5.mlp.layer1.lora_A.weight");
    CHECK(k.block == 5 && k.target == "mlp1", "prefixed peft");
    CHECK(loraKey("diffusion_model.llm_adapter.blocks.0.self_attn.q_proj.lora_A.weight").block < 0, "the prompt adapter's blocks are not the drawing model's");
    CHECK(loraKey("lora_unet_llm_adapter_blocks_0_self_attn_q_proj.lora_down.weight").block < 0, "kohya adapter");
    CHECK(loraKey("lora_te_layers_0_self_attn_q_proj.lora_down.weight").block < 0, "text model");
    CHECK(loraKey("lora_unet_blocks_0_self_attn_q_norm.lora_down.weight").block < 0, "a layer with no slot");
    CHECK(loraKey("lora_unet_blocks_0_self_attn_q_proj.weight").block < 0, "not a LoRA tensor");
    CHECK(anima::slotWriter("sa_o") && anima::slotWriter("ca_o") && anima::slotWriter("mlp2") && !anima::slotWriter("sa_q") && !anima::slotWriter("mlp1"), "writers");

    // a file in each type reads back its numbers
    {
        auto v = rnd(6, 11);
        for (const char *dt : {"F32", "F16", "BF16"}) {
            std::string p = writeSt(std::string("t") + dt, {{"x", {dt, {2, 3}, v}}});
            anima::SafeTensors st;
            std::string err;
            CHECK(st.open(p, &err), "%s: %s", dt, err.c_str());
            const auto &x = st.tensors().at("x");
            CHECK(x.count == 6 && x.shape == std::vector<int64_t>({2, 3}), "%s shape", dt);
            const float tol = std::string(dt) == "F32" ? 0.f : std::string(dt) == "F16" ? 2e-3f : 2e-2f;
            for (int i = 0; i < 6; i++) CHECK(std::fabs(x.at((size_t)i) - v[(size_t)i]) <= tol * std::max(1.f, std::fabs(v[(size_t)i])), "%s value %d", dt, i);
            remove(p.c_str());
        }
        anima::SafeTensors bad;
        std::string err;
        std::vector<uint8_t> junk = {200, 0, 0, 0, 0, 0, 0, 0, '{', '}'};
        CHECK(!bad.parse(junk.data(), junk.size(), &err), "a header longer than the file");
        auto b = stFile({{"x", {"F32", {4}, {1, 2, 3, 4}}}});
        b.resize(b.size() - 4);
        CHECK(!bad.parse(b.data(), b.size(), &err) && err.find("damaged") != std::string::npos, "data past the end: %s", err.c_str());
        // a shape whose element count overflows (2^31 · 2^31 · 2 · 8 bytes wraps to 0) is a damaged header, not a read past the file
        std::string h = R"({"x":{"dtype":"F64","shape":[2147483648,2147483648,2],"data_offsets":[0,0]}})";
        std::vector<uint8_t> ov(8 + h.size());
        for (int i = 0; i < 8; i++) ov[(size_t)i] = (uint8_t)((uint64_t)h.size() >> (8 * i));
        memcpy(ov.data() + 8, h.data(), h.size());
        CHECK(!bad.parse(ov.data(), ov.size(), &err) && err.find("damaged") != std::string::npos, "an overflowing shape: %s", err.c_str());
    }

    const int in = 6, out = 5, R = 8;
    const float s = 256.f;
    // kohya: blocks 1 and 2 of q (not a writer) and o (a writer), rank 3, alpha 1.5, strength 0.8
    auto dq1 = rnd(3 * in, 1), uq1 = rnd(out * 3, 2), do2 = rnd(3 * in, 3), uo2 = rnd(out * 3, 4);
    std::string kp = writeSt("kohya.safetensors", {
        {"lora_unet_blocks_1_self_attn_q_proj.lora_down.weight", {"F32", {3, in}, dq1}},
        {"lora_unet_blocks_1_self_attn_q_proj.lora_up.weight", {"F32", {out, 3}, uq1}},
        {"lora_unet_blocks_1_self_attn_q_proj.alpha", {"F32", {}, {1.5f}}},
        {"lora_unet_blocks_2_self_attn_output_proj.lora_down.weight", {"F32", {3, in}, do2}},
        {"lora_unet_blocks_2_self_attn_output_proj.lora_up.weight", {"F32", {out, 3}, uo2}},
        {"lora_unet_blocks_2_self_attn_output_proj.alpha", {"F32", {}, {1.5f}}},
        {"lora_te_layers_0_mlp.lora_down.weight", {"F32", {1, 2}, {1, 2}}},
    });
    {
        anima::LoraSet set;
        std::string err;
        CHECK(set.load({{kp, 0.8f}}, &err), "kohya load: %s", err.c_str());
        CHECK(set.layers() == 2 && set.ignored == 1, "layers %d ignored %d", set.layers(), set.ignored);
        std::vector<float> a, b;
        // a piece holding blocks 1..2 (first 1)
        CHECK(set.slots("sa_q", 1, 2, in, out, R, s, &a, &b, &err), "q slots: %s", err.c_str());
        CHECK(a.size() == (size_t)2 * in * R && b.size() == (size_t)2 * R * out, "slot sizes");
        CHECK(maxDiff(slotDelta(a, b, 0, in, out, R), loraDelta(uq1, dq1, out, in, 3, 0.8 * 1.5 / 3)) < 1e-6, "q: up·down·strength·alpha/r");
        CHECK(maxDiff(slotDelta(a, b, 1, in, out, R), std::vector<double>((size_t)out * in, 0.0)) == 0, "q of block 2: empty");
        CHECK(a[(size_t)in * R - 1] == 0.f && a[3] == 0.f, "padded with zeros past rank 3");
        CHECK(set.slots("sa_o", 1, 2, in, out, R, s, &a, &b, &err), "o slots: %s", err.c_str());
        CHECK(maxDiff(slotDelta(a, b, 1, in, out, R), loraDelta(uo2, do2, out, in, 3, 0.8 * 1.5 / 3 / s)) < 1e-8, "a writer is divided by s");
        CHECK(set.slots("mlp1", 0, 7, 4, 4, R, s, &a, &b, &err), "a target the LoRA lacks");
        CHECK(*std::max_element(a.begin(), a.end()) == 0.f && *std::max_element(b.begin(), b.end()) == 0.f, "all zeros");
        CHECK(!set.slots("sa_q", 1, 1, in + 1, out, R, s, &a, &b, &err) && err.find("another model") != std::string::npos, "another shape: %s", err.c_str());
        std::vector<std::string> only = {"sa_q"};
        CHECK(set.unused(only, 28) == 1 && set.unused(only, 1) == 2, "unused layers");
    }
    // diffusion-pipe / PEFT in bf16, no alpha (alpha = r), beside the kohya one: their changes add up
    auto dq1b = rnd(2 * in, 5), uq1b = rnd(out * 2, 6);
    std::string pp = writeSt("peft.safetensors", {
        {"diffusion_model.blocks.1.self_attn.q_proj.lora_A.weight", {"BF16", {2, in}, dq1b}},
        {"diffusion_model.blocks.1.self_attn.q_proj.lora_B.weight", {"BF16", {out, 2}, uq1b}},
    });
    {
        anima::LoraSet set;
        std::string err;
        CHECK(set.load({{kp, 1.f}, {pp, -0.5f}}, &err), "two: %s", err.c_str());
        std::vector<float> a, b;
        CHECK(set.slots("sa_q", 1, 1, in, out, R, s, &a, &b, &err), "two slots: %s", err.c_str());
        // the bf16 numbers as the file holds them
        anima::SafeTensors st;
        st.open(pp, &err);
        std::vector<float> dq(dq1b.size()), uq(uq1b.size());
        for (size_t i = 0; i < dq.size(); i++) dq[i] = st.tensors().at("diffusion_model.blocks.1.self_attn.q_proj.lora_A.weight").at(i);
        for (size_t i = 0; i < uq.size(); i++) uq[i] = st.tensors().at("diffusion_model.blocks.1.self_attn.q_proj.lora_B.weight").at(i);
        auto want = loraDelta(uq1, dq1, out, in, 3, 1.5 / 3);
        auto second = loraDelta(uq, dq, out, in, 2, -0.5);
        for (size_t i = 0; i < want.size(); i++) want[i] += second[i];
        CHECK(maxDiff(slotDelta(a, b, 0, in, out, R), want) < 1e-6, "ranks 3 + 2 side by side");
        CHECK(set.reduced == 0, "nothing reduced");
        // rank 5 into a slot of 4: reduced
        set.reduced = 0;
        CHECK(set.slots("sa_q", 1, 1, in, out, 4, s, &a, &b, &err) && set.reduced == 1, "reduced to 4");
    }
    // many blocks reduced at once (on several threads) come out as each block reduced alone; a Stop is heard between blocks
    {
        const int nb = 9;
        std::map<std::string, Ten> spec;
        for (int j = 0; j < nb; j++) {
            spec["lora_unet_blocks_" + std::to_string(j) + "_mlp_layer1.lora_down.weight"] = {"F32", {6, in}, rnd(6 * in, 100 + (uint64_t)j)};
            spec["lora_unet_blocks_" + std::to_string(j) + "_mlp_layer1.lora_up.weight"] = {"F32", {out, 6}, rnd(out * 6, 200 + (uint64_t)j)};
        }
        std::string mp = writeSt("many.safetensors", spec);
        anima::LoraSet set;
        std::string err;
        CHECK(set.load({{mp, 1.f}}, &err), "many: %s", err.c_str());
        std::vector<float> a, b, a1, b1;
        CHECK(set.slots("mlp1", 0, nb, in, out, 4, s, &a, &b, &err) && set.reduced == nb, "%d blocks reduced: %d", nb, set.reduced.load());
        for (int j = 0; j < nb; j++) {
            CHECK(set.slots("mlp1", j, 1, in, out, 4, s, &a1, &b1, &err), "block %d alone", j);
            CHECK(maxDiff(slotDelta(a, b, j, in, out, 4), slotDelta(a1, b1, 0, in, out, 4)) < 1e-6, "block %d the same on threads", j);
        }
        // a piece's slot pairs at once (fill): each the same as filled alone
        std::vector<anima::LoraSet::Job> jobs(2);
        jobs[0].target = "mlp1", jobs[0].first = 2, jobs[0].blocks = 5, jobs[0].in = in, jobs[0].out = out, jobs[0].R = 4;
        jobs[1].target = "sa_q", jobs[1].first = 2, jobs[1].blocks = 5, jobs[1].in = in, jobs[1].out = out, jobs[1].R = 4;
        CHECK(set.fill(jobs, s, &err), "fill: %s", err.c_str());
        CHECK(set.slots("mlp1", 2, 5, in, out, 4, s, &a1, &b1, &err), "mlp1 alone");
        CHECK(jobs[0].a == a1 && jobs[0].b == b1, "a job filled with others is the same as alone");
        CHECK(*std::max_element(jobs[1].a.begin(), jobs[1].a.end()) == 0.f && jobs[1].b.size() == (size_t)5 * 4 * out, "a target the LoRA lacks: zeros");
        std::atomic<bool> stop{true};
        CHECK(!set.slots("mlp1", 0, nb, in, out, 4, s, &a, &b, &err, &stop) && err == "cancelled", "a Stop: %s", err.c_str());
        remove(mp.c_str());
    }
    // refused: another model's LoRA, a DoRA, a LoHa, a missing file
    {
        std::string err;
        anima::LoraSet set;
        std::string sd = writeSt("sdxl.safetensors", {{"lora_unet_down_blocks_0_attentions_0_proj_in.lora_down.weight", {"F32", {1, 2}, {1, 2}}}});
        CHECK(!set.load({{sd, 1.f}}, &err) && err.find("another model") != std::string::npos, "sdxl: %s", err.c_str());
        std::string dora = writeSt("dora.safetensors", {{"lora_unet_blocks_0_mlp_layer1.dora_scale", {"F32", {1, 2}, {1, 2}}}});
        CHECK(!anima::LoraSet().load({{dora, 1.f}}, &err) && err.find("DoRA") != std::string::npos, "dora: %s", err.c_str());
        std::string loha = writeSt("loha.safetensors", {{"lora_unet_blocks_0_mlp_layer1.hada_w1_a", {"F32", {1, 2}, {1, 2}}}});
        CHECK(!anima::LoraSet().load({{loha, 1.f}}, &err) && err.find("LoHa") != std::string::npos, "loha: %s", err.c_str());
        CHECK(!anima::LoraSet().load({{"/nonexistent/x.safetensors", 1.f}}, &err), "missing file");
        remove(sd.c_str()), remove(dora.c_str()), remove(loha.c_str());
    }
    // decision 554: JANIMA 2.9B (40 blocks): a 28-block LoRA's blocks go by the build's map, a 40-block one's stay
    {
        const std::vector<int> old2new = {0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 19, 20, 22, 23, 25, 26, 28, 29, 31, 32, 34, 35, 37, 38, 39};
        auto q = [&](int blk, uint64_t seed) {
            const std::string k = "lora_unet_blocks_" + std::to_string(blk) + "_self_attn_q_proj";
            return std::vector<std::pair<std::string, Ten>>{{k + ".lora_down.weight", {"F32", {2, in}, rnd(2 * in, seed)}},
                                                             {k + ".lora_up.weight", {"F32", {out, 2}, rnd(out * 2, seed + 1)}}};
        };
        auto file = [&](const char *n, std::vector<int> blks) {
            std::map<std::string, Ten> spec;
            for (int b : blks)
                for (auto &kv : q(b, 700 + (uint64_t)b)) spec[kv.first] = kv.second;
            return writeSt(n, spec);
        };
        std::string old28 = file("old28.safetensors", {2, 27}), new40 = file("new40.safetensors", {2, 39});
        auto nonzero = [&](const anima::LoraSet &set, int blk) {
            std::vector<float> a, b;
            std::string e;
            set.slots("sa_q", blk, 1, in, out, R, s, &a, &b, &e);
            return *std::max_element(a.begin(), a.end()) != 0.f || *std::min_element(a.begin(), a.end()) != 0.f;
        };
        std::string err;
        {
            anima::LoraSet set;
            set.setModel(40, old2new);
            CHECK(set.load({{old28, 1.f}}, &err) && set.mapped == 1, "28 on 40: %s", err.c_str());
            CHECK(nonzero(set, 3) && nonzero(set, 39) && !nonzero(set, 2) && !nonzero(set, 27), "28-block LoRA: block 2 → 3, 27 → 39");
            CHECK(set.unused({"sa_q"}, 40) == 0, "all on the model");
        }
        {
            anima::LoraSet set;
            set.setModel(40, old2new);
            CHECK(set.load({{new40, 1.f}}, &err) && set.mapped == 0, "40 on 40: %s", err.c_str());
            CHECK(nonzero(set, 2) && nonzero(set, 39) && !nonzero(set, 3), "40-block LoRA: block 2 stays on 2");
        }
        {
            anima::LoraSet set; // a 28-block build: no map
            set.setModel(28, {});
            CHECK(set.load({{old28, 1.f}}, &err) && nonzero(set, 2) && nonzero(set, 27) && set.mapped == 0, "28 on 28 as before: %s", err.c_str());
            anima::LoraSet set2;
            set2.setModel(28, {});
            CHECK(!set2.load({{new40, 1.f}}, &err) && err.find("2.9B") != std::string::npos, "40 on 28 refused: %s", err.c_str());
        }
        // lora_slots.json
        float sc = 256.f;
        std::vector<int> m;
        CHECK(anima::slotsConfig(R"({"s":128})", 28, &sc, &m, &err) && sc == 128.f && m.empty(), "a 28-block build's json");
        std::string j40 = R"({"s":256,"nblocks":40,"lora_block_map":[)";
        for (size_t i = 0; i < old2new.size(); i++) j40 += (i ? "," : "") + std::to_string(old2new[i]);
        j40 += "]}";
        CHECK(anima::slotsConfig(j40, 40, &sc, &m, &err) && m == old2new, "the 2.9B build's map: %s", err.c_str());
        CHECK(!anima::slotsConfig(j40, 28, &sc, &m, &err) && err.find("40 blocks") != std::string::npos && m.empty(), "a 40-block json on 28 pieces: %s", err.c_str());
        CHECK(!anima::slotsConfig(R"({"lora_block_map":[0,40]})", 40, &sc, &m, &err), "a map past the blocks");
        CHECK(anima::slotsConfig("not json", 28, &sc, &m, &err) && m.empty(), "an unreadable file: the defaults");
        // decision 566: a 2.9B build from before its file had the map
        CHECK(anima::slotsConfig(R"({"s":256,"parts":[{"blocks":[0,10]}]})", 40, &sc, &m, &err) && m == old2new, "40 blocks and no map: Anima 2.9B's");
        CHECK(anima::slotsConfig("", 40, &sc, &m, &err) && m == old2new, "40 blocks and no file: the same");
        CHECK(anima::slotsConfig(R"({"s":256,"nblocks":40})", 40, &sc, &m, &err) && m.empty(), "exported without a map on purpose: none");
        remove(old28.c_str()), remove(new40.c_str());
    }
    remove(kp.c_str());
    remove(pp.c_str());

    // the rank reduction: a change with known singular values 40 … 1 (orthonormal sides), rank 40 → 32 keeps the
    // largest 32 exactly and loses the rest: the error is √(Σ of the 8 smallest σ²)
    {
        const int o = 70, i = 50, r = 40, Rk = 32;
        auto orth = [](int m, int n, uint64_t seed) { // n orthonormal columns of length m
            std::vector<std::vector<double>> c((size_t)n, std::vector<double>((size_t)m));
            auto v = rnd((size_t)m * n, seed);
            for (int j = 0; j < n; j++) {
                for (int k2 = 0; k2 < m; k2++) c[(size_t)j][(size_t)k2] = v[(size_t)j * m + k2];
                for (int p2 = 0; p2 < j; p2++) {
                    double d = 0;
                    for (int k2 = 0; k2 < m; k2++) d += c[(size_t)p2][(size_t)k2] * c[(size_t)j][(size_t)k2];
                    for (int k2 = 0; k2 < m; k2++) c[(size_t)j][(size_t)k2] -= d * c[(size_t)p2][(size_t)k2];
                }
                double n2 = 0;
                for (double x : c[(size_t)j]) n2 += x * x;
                for (double &x : c[(size_t)j]) x /= std::sqrt(n2);
            }
            return c;
        };
        auto Uc = orth(o, r, 21), Vc = orth(i, r, 22);
        // up = U · diag(σ) shuffled into a non-diagonal form: up = U·Σ·Q, down = Qᵀ·Vᵀ for an orthogonal Q
        auto Q = orth(r, r, 23);
        std::vector<double> up((size_t)o * r, 0.0), down((size_t)r * i, 0.0), full((size_t)o * i, 0.0);
        for (int a2 = 0; a2 < o; a2++)
            for (int c = 0; c < r; c++)
                for (int j = 0; j < r; j++) up[(size_t)a2 * r + c] += Uc[(size_t)j][(size_t)a2] * (double)(r - j) * Q[(size_t)c][(size_t)j];
        for (int c = 0; c < r; c++)
            for (int x = 0; x < i; x++)
                for (int j = 0; j < r; j++) down[(size_t)c * i + x] += Q[(size_t)c][(size_t)j] * Vc[(size_t)j][(size_t)x];
        for (int a2 = 0; a2 < o; a2++)
            for (int x = 0; x < i; x++)
                for (int c = 0; c < r; c++) full[(size_t)a2 * i + x] += up[(size_t)a2 * r + c] * down[(size_t)c * i + x];
        anima::reduceRank(up, down, o, i, r, Rk);
        CHECK(up.size() == (size_t)o * Rk && down.size() == (size_t)Rk * i, "reduced sizes");
        double e2 = 0;
        for (int a2 = 0; a2 < o; a2++)
            for (int x = 0; x < i; x++) {
                double d = 0;
                for (int c = 0; c < Rk; c++) d += up[(size_t)a2 * Rk + c] * down[(size_t)c * i + x];
                e2 += (d - full[(size_t)a2 * i + x]) * (d - full[(size_t)a2 * i + x]);
            }
        double want = 0;
        for (int j = Rk; j < r; j++) want += (double)(r - j) * (r - j);
        CHECK(std::fabs(std::sqrt(e2) - std::sqrt(want)) < 1e-6 * std::sqrt(want), "best rank 32: error %.9f, best %.9f", std::sqrt(e2), std::sqrt(want));
        // a change whose true rank fits: two copies of one rank-20 LoRA side by side (rank 40, really 20) → exact
        std::vector<double> u2((size_t)o * 40), d2((size_t)40 * i), f2((size_t)o * i, 0.0);
        auto ur = rnd((size_t)o * 20, 31), dr = rnd((size_t)20 * i, 32);
        for (int a2 = 0; a2 < o; a2++)
            for (int c = 0; c < 40; c++) u2[(size_t)a2 * 40 + c] = ur[(size_t)a2 * 20 + c % 20] * (c < 20 ? 0.25 : 0.75);
        for (int c = 0; c < 40; c++)
            for (int x = 0; x < i; x++) d2[(size_t)c * i + x] = dr[(size_t)(c % 20) * i + x];
        for (int a2 = 0; a2 < o; a2++)
            for (int x = 0; x < i; x++)
                for (int c = 0; c < 40; c++) f2[(size_t)a2 * i + x] += u2[(size_t)a2 * 40 + c] * d2[(size_t)c * i + x];
        anima::reduceRank(u2, d2, o, i, 40, Rk);
        double m2 = 0, big = 0;
        for (int a2 = 0; a2 < o; a2++)
            for (int x = 0; x < i; x++) {
                double d = 0;
                for (int c = 0; c < Rk; c++) d += u2[(size_t)a2 * Rk + c] * d2[(size_t)c * i + x];
                m2 = std::max(m2, std::fabs(d - f2[(size_t)a2 * i + x]));
                big = std::max(big, std::fabs(f2[(size_t)a2 * i + x]));
            }
        CHECK(m2 < 1e-9 * big, "a rank that fits comes through whole: %.3g of %.3g", m2, big);
    }
}

// decision 372: the cache files read back what was written, and nothing else
static void caches() {
    char tmpl[] = "/tmp/anima_cacheXXXXXX";
    const std::string dir = mkdtemp(tmpl);
    const std::string pp = dir + "/p.ctx";
    std::vector<float> ctx(1000);
    for (size_t i = 0; i < ctx.size(); i++) ctx[i] = (float)i * 0.25f - 7.f;
    CHECK(anima::writePromptFile(pp, "stamp1", "a cat, sitting", ctx, true), "prompt write");
    std::vector<float> back;
    bool cut = false;
    CHECK(anima::readPromptFile(pp, "stamp1", "a cat, sitting", ctx.size(), &back, &cut) && back == ctx && cut, "prompt read back");
    CHECK(!anima::readPromptFile(pp, "stamp2", "a cat, sitting", ctx.size(), &back, &cut), "another model's prompt");
    CHECK(!anima::readPromptFile(pp, "stamp1", "a cat, standing", ctx.size(), &back, &cut), "another prompt");
    CHECK(!anima::readPromptFile(pp, "stamp1", "a cat, sitting", ctx.size() + 1, &back, &cut), "another size");
    // cut short: refused
    { std::ifstream f(pp, std::ios::binary); std::string all((std::istreambuf_iterator<char>(f)), {}); std::ofstream(pp, std::ios::binary).write(all.data(), (std::streamsize)all.size() - 3); }
    CHECK(!anima::readPromptFile(pp, "stamp1", "a cat, sitting", ctx.size(), &back, &cut), "a cut-short file");
    ctx[5] = NAN;
    CHECK(anima::writePromptFile(pp, "stamp1", "x", ctx, false), "prompt write 2");
    CHECK(!anima::readPromptFile(pp, "stamp1", "x", ctx.size(), &back, &cut), "a file with NaN");

    const std::string sp = dir + "/s.slots";
    anima::Port a, b;
    a.name = "a_x"; a.dataType = 0x0216; a.count = 6; a.raw = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12};
    b.name = "b_x"; b.dataType = 0x0408; b.scale = 0.5f; b.offset = -128; b.count = 3; b.raw = {9, 8, 7};
    std::vector<std::vector<const anima::Port *>> pieces = {{&a, &b}, {}, {&b}, {&a}};
    CHECK(anima::writeSlotsFile(sp, "key1", 0.75f, "LoRA one", pieces), "slots write");
    float was = 0;
    std::string note;
    std::vector<std::vector<anima::Port>> got;
    CHECK(anima::readSlotsFile(sp, "key1", &was, &note, &got), "slots read back");
    CHECK(was == 0.75f && note == "LoRA one" && got.size() == 4 && got[0].size() == 2 && got[1].empty(), "slots shape");
    if (got.size() == 4 && got[0].size() == 2)
        CHECK(got[0][1].name == "b_x" && got[0][1].raw == b.raw && got[0][1].scale == 0.5f && got[0][1].offset == -128 && got[0][1].count == 3 &&
                  got[3][0].raw == a.raw && got[3][0].dataType == 0x0216, "slots ports");
    CHECK(!anima::readSlotsFile(sp, "key2", &was, &note, &got), "another key");
    CHECK(anima::writeSlotsFile(dir + "/z.slots", "key1", 0.f, "", pieces) && !anima::readSlotsFile(dir + "/z.slots", "key1", &was, &note, &got), "strength 0 refused");
    unlink((dir + "/z.slots").c_str());
    // the newest kept, the rest gone
    for (int i = 0; i < 4; i++) {
        CHECK(anima::writeSlotsFile(dir + "/e" + std::to_string(i) + ".slots", "k", 1, "", pieces), "write %d", i);
        struct timespec ts[2] = {{1000000 + i, 0}, {1000000 + i, 0}};
        utimensat(AT_FDCWD, (dir + "/e" + std::to_string(i) + ".slots").c_str(), ts, 0);
    }
    anima::evictOld(dir, ".slots", 2); // s.slots is newest (now), then e3
    CHECK(access(sp.c_str(), F_OK) == 0 && access((dir + "/e3.slots").c_str(), F_OK) == 0 && access((dir + "/e2.slots").c_str(), F_OK) != 0 &&
              access((dir + "/e0.slots").c_str(), F_OK) != 0 && access(pp.c_str(), F_OK) == 0, "evictOld keeps the newest");
    for (const char *n : {"/p.ctx", "/s.slots", "/e3.slots"}) unlink((dir + n).c_str());
    rmdir(dir.c_str());
}

// decision 493: starting from a picture, and keeping all but a painted part
static void startPicture() {
    // the schedule: from t = change down in even steps of t, on the shift-3 curve
    CHECK(anima::startSchedule(8, 1.f) == anima::sigmas(8), "change 1 is the whole schedule");
    for (float c : { 0.6f, 0.5f, 0.35f, 0.9f, 0.05f }) {
        auto got = anima::startSchedule(8, c);
        CHECK(got.size() == 9 && got.back() == 0.f && got[0] < 1.f, "change %.2f starts below 1 and ends at 0", c);
        for (int k = 0; k < 8; k++) {
            const double t = c * (1.0 - k / 8.0);
            CHECK(std::fabs(got[(size_t)k] - 3 * t / (1 + 2 * t)) < 1e-6, "change %.2f level %d", c, k);
        }
        for (size_t k = 1; k < got.size(); k++) CHECK(got[k] < got[k - 1], "change %.2f falls at %zu", c, k);
    }
    CHECK(std::fabs(anima::startSchedule(8, 0.5f)[0] - 0.75f) < 1e-6, "change 0.5 starts at sigma 0.75 (t 0.5 on shift 3)");
    CHECK(anima::startSchedule(8, 0.6f)[0] < anima::startSchedule(8, 0.9f)[0], "less change starts at less noise");
    // the encoder's input and output layouts
    {
        std::vector<float> rgb(3 * 6);
        for (size_t i = 0; i < rgb.size(); i++) rgb[i] = (float)i / 20.f;
        rgb[0] = -1.f;
        rgb[1] = 2.f;
        auto cf = anima::encoderInput(rgb, 3, 2, false), cl = anima::encoderInput(rgb, 3, 2, true);
        for (int p = 0; p < 6; p++)
            for (int c = 0; c < 3; c++) {
                const float v = std::min(1.f, std::max(0.f, rgb[(size_t)(c * 6 + p)]));
                CHECK(cf[(size_t)(c * 6 + p)] == v && cl[(size_t)(p * 3 + c)] == v, "encoder input p%d c%d", p, c);
            }
        std::vector<float> last(16 * 6), want(16 * 6);
        for (int p = 0; p < 6; p++)
            for (int c = 0; c < 16; c++) last[(size_t)(p * 16 + c)] = want[(size_t)(c * 6 + p)] = (float)(p * 100 + c);
        CHECK(anima::latentFromChannelsLast(last, 3, 2) == want, "the encoder's channels-last output as the latent");
    }
    // the mask at the latent's size: the mean of each 8 × 8 block
    {
        const int w = 24, h = 16;
        std::vector<float> mask((size_t)w * h, 0.f);
        for (int y = 0; y < h; y++)
            for (int x = 0; x < 8; x++) mask[(size_t)y * w + x] = 1.f; // the first column of blocks
        for (int y = 0; y < 8; y++)
            for (int x = 8; x < 12; x++) mask[(size_t)y * w + x] = 1.f; // half of the block at (1, 0)
        mask[(size_t)8 * w + 16] = 3.f; // out of range counts as 1
        auto m = anima::latentMask(mask, w, h);
        CHECK(m.size() == 6, "latent mask size");
        CHECK(m[0] == 1.f && m[3] == 1.f && m[1] == 0.5f && m[2] == 0.f && m[4] == 0.f && std::fabs(m[5] - 1.f / 64) < 1e-7, "latent mask means");
    }
    // a toy run: kept everywhere, the steps end on the start picture whatever the model says; painted, the model's
    const int P = 6, C = 16;
    std::vector<float> x0((size_t)P * C), eps(x0.size()), lat, v(x0.size());
    anima::Noise n(7);
    for (auto &e : x0) e = n.next() * 0.8f;
    for (auto &e : eps) e = n.next();
    auto run = [&](const std::vector<float> &m, float change, std::vector<float> *out) {
        auto sig = anima::startSchedule(8, change);
        anima::noised(x0, eps, sig[0], lat);
        for (int i = 0; i < 8; i++) {
            const float s = sig[(size_t)i], sn = sig[(size_t)i + 1];
            anima::keepOutside(lat, x0, eps, m, s);
            // the toy model: a velocity that points at a picture of all 0.25
            for (size_t k = 0; k < v.size(); k++) v[k] = (lat[k] - 0.25f) / s;
            anima::keepOutsideVelocity(v, lat, x0, m, s);
            anima::eulerStep(lat, v, s, sn);
            // kept: exactly the start picture noised to the next level
            for (size_t k = 0; k < lat.size() && sn > 0; k++)
                if (m[k % P] == 0.f) CHECK(std::fabs(lat[k] - ((1 - sn) * x0[k] + sn * eps[k])) < 1e-5, "kept part on its path at step %d", i);
        }
        anima::keepOutsideEnd(lat, x0, m);
        *out = lat;
    };
    std::vector<float> out;
    run(std::vector<float>(P, 0.f), 0.6f, &out);
    for (size_t k = 0; k < out.size(); k++) CHECK(std::fabs(out[k] - x0[k]) < 1e-5, "all kept: the start picture at %zu", k);
    std::vector<float> half = { 1.f, 1.f, 1.f, 0.f, 0.f, 0.f };
    run(half, 1.f, &out);
    for (size_t k = 0; k < out.size(); k++) {
        if (half[k % P] == 1.f) CHECK(std::fabs(out[k] - 0.25f) < 1e-4, "painted: the model's picture at %zu (%g)", k, out[k]);
        else CHECK(out[k] == x0[k], "unpainted: the start picture at %zu", k);
    }
    // the paste-back's mask: all of the painted part, ramping down outside it over r pixels
    {
        const int w = 40, h = 3;
        std::vector<float> mask((size_t)w * h, 0.f);
        for (int y = 0; y < h; y++)
            for (int x = 10; x < 20; x++) mask[(size_t)y * w + x] = 1.f;
        auto f = anima::featherMask(mask, w, h, 4);
        for (int x = 10; x < 20; x++) CHECK(f[(size_t)w + x] == 1.f, "painted stays 1 at %d (%g)", x, f[(size_t)w + x]);
        CHECK(f[(size_t)w + 20] > 0.f && f[(size_t)w + 20] < 1.f && f[(size_t)w + 23] < f[(size_t)w + 20], "ramps down outside");
        CHECK(f[(size_t)w + 25] == 0.f && f[(size_t)w + 4] == 0.f, "far outside stays 0");
        CHECK(anima::featherMask(mask, w, h, 0) == mask, "radius 0 leaves it");
    }
    // pixels: the drawn picture onto the start picture outside the mask, softly in between
    {
        std::vector<uint8_t> rgba = { 200, 200, 200, 255, 200, 200, 200, 255, 200, 200, 200, 255 };
        std::vector<float> rgb = { 0.f, 0.f, 0.f, 1.f, 1.f, 1.f, 0.f, 0.f, 0.f }; // R, G, B planes of 3 pixels
        rgb[3] = 0.f; // G of pixel 0
        std::vector<float> mask = { 0.f, 1.f, 0.5f };
        anima::pasteBack(rgba, rgb, mask, 3, 1);
        CHECK(rgba[0] == 0 && rgba[1] == 0 && rgba[2] == 0 && rgba[3] == 255, "unpainted pixel is the start picture's");
        CHECK(rgba[4] == 200 && rgba[5] == 200 && rgba[6] == 200, "painted pixel is the drawn one");
        CHECK(rgba[8] == 100 && rgba[9] == 228 && rgba[10] == 100, "half painted: between (%d %d %d)", rgba[8], rgba[9], rgba[10]);
    }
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
    loras();
    caches();
    startPicture();
    printf(fails ? "%d FAILED\n" : "all passed\n", fails);
    return fails ? 1 : 0;
}
