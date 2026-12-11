// The NPU speech engine's own part (../asr_npu/front.cpp, decision 426) on a computer: no model needed. The log-mel is
// checked against numpy's Whisper features for the same tones (the reference that transcribed the model's test clip
// word for word); the whole engine was run on a computer's CPU against the model's i8 graph with LiteRT 2.4.1.
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

#include "asr_npu/front.h"

using namespace chronicle::asr_npu;

static int fails = 0;
#define CHECK(c)                                                       \
    do {                                                               \
        if (!(c)) {                                                    \
            fprintf(stderr, "FAIL %s:%d %s\n", __FILE__, __LINE__, #c); \
            fails++;                                                   \
        }                                                              \
    } while (0)

int main() {
    // 3 s of two tones, then silence to the graph's 5 s
    std::vector<float> pcm(48000);
    for (int i = 0; i < 48000; i++) {
        const double t = i / 16000.0;
        pcm[i] = float(0.5 * std::sin(2 * M_PI * 440 * t) + 0.1 * std::sin(2 * M_PI * 3000 * t));
    }
    const std::vector<float> mel = log_mel(pcm.data(), int(pcm.size()));
    CHECK(mel.size() == size_t(kMels) * kFrames);
    // numpy's values at [mel][frame]
    const struct { int m, f; double v; } ref[] = {
            {0, 0, 0.9129868745803833},    {5, 10, -0.5146458745002747},   {20, 100, 1.2873930931091309},
            {60, 250, -0.5146458745002747}, {127, 499, -0.5146458745002747}, {100, 400, -0.5146458745002747},
            {10, 300, 0.8391410708427429},
    };
    for (auto &r : ref) {
        const double got = mel[size_t(r.m) * kFrames + r.f];
        if (std::fabs(got - r.v) > 1e-4) fprintf(stderr, "mel[%d][%d] = %f, numpy %f\n", r.m, r.f, got, r.v);
        CHECK(std::fabs(got - r.v) <= 1e-4);
    }
    // more than 5 s is cut, fewer is silence after it
    std::vector<float> longer(100000, 0.25f);
    CHECK(log_mel(longer.data(), int(longer.size())).size() == mel.size());
    CHECK(log_mel(nullptr, 0).size() == mel.size());

    // the answer's start (decision 461, as LiteRT's sample): the line break after "assistant"; a language asked for is
    // written for it
    CHECK((prefix("") == std::vector<int32_t>{198}));
    CHECK((prefix("English") == std::vector<int32_t>{198, 11528, 6364, kAsrText}));
    CHECK(prefix("Macedonian").size() == size_t(kTurnStart) + 4);
    CHECK(prefix("Klingon").size() == size_t(kTurnStart));
    CHECK(is_end(kEndOfText) && is_end(kImEnd) && !is_end(kAsrText));

    // the causal mask over the 70 audio places and the 64 tokens, as LiteRT's sample writes it
    std::vector<float> m(size_t(kAll) * kAll);
    mask(m.data());
    auto at = [&](int i, int j) { return m[size_t(i) * kAll + j]; };
    CHECK(at(0, 0) == 0 && at(0, 1) == kMaskedOut && kMaskedOut < -1e38f && std::isfinite(kMaskedOut));
    CHECK(at(75, 75) == 0 && at(75, 0) == 0 && at(75, 76) == kMaskedOut);  // a token sees all before it
    CHECK(at(133, 0) == 0 && at(133, 133) == 0 && at(132, 133) == kMaskedOut);

    // the best token skips scores that are not finite, and counts them (an NPU's 16-bit sums that overflowed)
    {
        const float nan = std::nanf(""), inf = INFINITY;
        size_t bad = 0;
        const float row[] = {nan, 1.0f, inf, 3.0f, -inf, 2.0f};
        CHECK(best_token(row, 6, bad) == 3 && bad == 3);
        const float none[] = {nan, inf};
        bad = 0;
        CHECK(best_token(none, 2, bad) == -1 && bad == 2);
        const float ok[] = {0.5f, 0.25f};
        bad = 0;
        CHECK(best_token(ok, 2, bad) == 0 && bad == 0);
    }

    // byte-level tokens back to bytes: Ġ is a space, "Ã©" the two bytes of é, special tokens dropped but <asr_text>
    Detok d;
    d.load_map({{"language", 11528}, {"ĠEnglish", 6364}, {"Hello", 9707}, {"ĠWorld", 4337}, {"Ã©", 963}, {"<|im_end|>", 151645}});
    CHECK(d.bytes({11528, 6364, kAsrText, 9707, 4337, 963, kImEnd}) == "language English<asr_text>Hello World\xc3\xa9");
    CHECK(d.bytes({-1, 999999}).empty());
    CHECK(hex("a\xc3") == "61c3");
    std::string err;
    CHECK(!d.load("/nonexistent/vocab.json", err) && !err.empty());

    if (fails) {
        fprintf(stderr, "%d check(s) failed\n", fails);
        return 1;
    }
    printf("asr_npu: all checks passed\n");
    return 0;
}
