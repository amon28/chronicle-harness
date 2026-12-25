// What scripts/neutts-tune.patch changed in the engine (decision 658), against the engine itself with a model of random
// numbers (toy_model.py). usage: tune_test TOY_FOLDER VOICES_FOLDER DATA_FOLDER
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

#include "neutts.h"

static int bad = 0;
static void check(bool ok, const char *what, double a = 0, double b = 0) {
    std::printf("%s %s (%.3f, %.3f)\n", ok ? "ok  " : "FAIL", what, a, b);
    if (!ok) bad++;
}
static neutts_model *m = nullptr;
static neutts_voice *v = nullptr;
struct Said {
    std::vector<float> pcm;
    double words = 0, pauses = 0;
    int n = 0;
};
static Said say(const char *text, uint64_t seed, neutts_tuning t) {
    Said s;
    neutts_audio *a = nullptr;
    if (neutts_model_tune(m, &t) != NEUTTS_OK || neutts_synthesize(m, v, text, "en", seed, &a) != NEUTTS_OK) {
        std::printf("FAIL %s\n", neutts_last_error());
        std::exit(1);
    }
    size_t n = 0;
    const float *p = neutts_audio_samples(a, &n);
    s.pcm.assign(p, p + n);
    s.n = (int) neutts_audio_word_count(a);
    double end = 0;
    for (int i = 0; i < s.n; i++) {
        double from = 0, to = 0;
        neutts_audio_word(a, i, nullptr, &from, &to);
        s.words += to - from;
        if (i) s.pauses += from - end;
        end = to;
    }
    neutts_audio_free(a);
    return s;
}
static double apart(const Said &a, const Said &b) {
    if (a.pcm.size() != b.pcm.size()) return 1;
    double d = 0;
    for (size_t i = 0; i < a.pcm.size(); i++) d += std::fabs(a.pcm[i] - b.pcm[i]);
    return a.pcm.empty() ? 0 : d / a.pcm.size();
}

int main(int argc, char **argv) {
    if (argc < 4) return 2;
    const std::string toy = argv[1], voices = argv[2], data = argv[3];
    neutts_options o = neutts_options_default();
    o.data_dir = data.c_str();
    o.telemetry = 0;
    if (neutts_model_open((toy + "/backbone.gguf").c_str(), (toy + "/decoder.gguf").c_str(), &o, &m) != NEUTTS_OK ||
        neutts_voice_open(m, (voices + "/amelia.mtv").c_str(), "It is part of the National Underground Railroad Network", "en", &v) != NEUTTS_OK) {
        std::printf("FAIL %s\n", neutts_last_error());
        return 1;
    }
    const char *text = "We walked along the river until the light was gone and nobody said very much about it";
    const neutts_tuning as_made = neutts_tuning_default();
    auto with = [&](double neutts_tuning::*what, double x) {
        neutts_tuning t = as_made;
        t.*what = x;
        return t;
    };
    const Said a = say(text, 5, as_made);
    check(a.n == 17 && a.words > 2, "every word is said", a.n, a.words);
    check(apart(a, say(text, 5, as_made)) == 0, "the same seed says it the same way");
    check(apart(a, say(text, 6, as_made)) > 0, "another seed says it another way");
    for (double p : {0.8, 1.25, 1.5}) {
        double w = 0, w1 = 0, g = 0, g1 = 0;
        for (int i = 0; i < 6; i++) {
            const Said x = say(text, 10 + i, as_made), y = say(text, 10 + i, with(&neutts_tuning::pace, p));
            w += x.words; w1 += y.words; g += x.pauses; g1 += y.pauses;
            if (y.n != x.n) check(false, "no word is lost", y.n, x.n);
        }
        check(std::fabs(w / w1 / p - 1) < 0.12, "the pace of the words", p, w / w1);
        check(std::fabs(g / g1 / p - 1) < 0.12, "the pace of the pauses", p, g / g1);
    }
    // where the words are, told while it speaks (decision 661): the same places as afterwards, inside the sound, at another pace too
    for (double p : {1.0, 1.25}) {
        struct Told {
            std::vector<std::string> text;
            std::vector<double> at;
            size_t n = 0;
        } k;
        const neutts_tuning t = with(&neutts_tuning::pace, p);
        neutts_audio *au = nullptr;
        neutts_model_tune(m, &t);
        const bool ok = neutts_synthesize_stream_words(m, v, "In broad daylight, they said. We don't know well-known 21 of them!", "en", 3,
            [](const float *, size_t n, void *u) { ((Told *) u)->n += n; return 1; },
            [](int, const char *s, double from, double to, void *u) {
                Told *k = (Told *) u;
                k->text.push_back(s);
                k->at.push_back(from);
                k->at.push_back(to);
            }, &k, &au) == NEUTTS_OK;
        bool rises = ok && !k.at.empty(), same = ok && neutts_audio_word_count(au) == (int) k.text.size();
        for (size_t i = 1; i < k.at.size(); i++) rises = rises && k.at[i] >= k.at[i - 1];
        for (size_t i = 0; same && i < k.text.size(); i++) {
            double from = 0, to = 0;
            neutts_audio_word(au, (int) i, nullptr, &from, &to);
            same = std::fabs(from - k.at[2 * i]) < 1e-6 && std::fabs(to - k.at[2 * i + 1]) < 1e-6;
        }
        std::string all;
        for (const auto &s : k.text) all += "[" + s + "]";
        check(rises && same && k.at.back() <= k.n / 24000.0 + 0.05, "the places of the words", p, k.at.empty() ? 0 : k.at.back());
        check(all.find("[daylight") != std::string::npos, all.c_str());
        if (au) neutts_audio_free(au);
    }
    double w = 0, w1 = 0, g = 0, g1 = 0;
    for (int i = 0; i < 6; i++) {
        const Said x = say(text, 30 + i, as_made), y = say(text, 30 + i, with(&neutts_tuning::pauses, 2));
        w += x.words; w1 += y.words; g += x.pauses; g1 += y.pauses;
    }
    check(std::fabs(g1 / g / 2 - 1) < 0.12, "longer pauses", g, g1);
    check(std::fabs(w1 / w - 1) < 0.12, "and words as long as before", w, w1);
    check(apart(a, say(text, 5, with(&neutts_tuning::liveliness, 2))) > 0, "liveliness changes it");
    const Said fine = say(text, 5, with(&neutts_tuning::detail, 2));
    check(fine.pcm.size() == say(text, 5, with(&neutts_tuning::detail, 2)).pcm.size() && apart(a, fine) > 0, "more steps change it");
    check(apart(a, say(text, 5, as_made)) == 0, "and all of it goes back to as it was made");
    neutts_tuning wild = as_made;
    wild.liveliness = 1e9; wild.rhythm = -3; wild.likeness = 0; wild.pace = 99; wild.pauses = -1; wild.detail = 1000;
    check(say("Hello there you.", 1, wild).n == 3, "values out of range are brought into it");
    wild.liveliness = wild.pace = wild.detail = NAN;
    check(say("Hello there you.", 1, wild).n == 3, "and what is no number is left alone");
    neutts_model_tune(m, nullptr);
    struct Heard { size_t n = 0; } h;
    neutts_status s = neutts_synthesize_stream(m, v, "One two. One two. One two.", "en", 3, [](const float *, size_t n, void *u) { ((Heard *) u)->n += n; return 1; }, &h, nullptr);
    check(s == NEUTTS_OK && h.n > 24000, "sentences, as they are made", h.n / 24000.0);
    // the recording as the engine has it (decision 659): all its frames, twice the same, and speaking goes on as before
    std::vector<float> rec[2];
    for (auto &r : rec)
        if (neutts_voice_sound(v, [](const float *p, size_t n, void *u) { ((std::vector<float> *) u)->assign(p, p + n); return 1; }, &r) != NEUTTS_OK) check(false, neutts_last_error());
    double loud = 0;
    for (float x : rec[0]) loud = std::fmax(loud, std::fabs(x));
    check(rec[0].size() > 24000 && rec[0].size() % 1920 == 0 && loud > 0 && rec[0] == rec[1], "the recording of the voice", rec[0].size() / 24000.0, loud);
    check(apart(a, say(text, 5, as_made)) == 0, "and it speaks as before");
    neutts_voice_close(v);
    neutts_model_close(m);
    std::puts(bad ? "FAILED" : "the engine's changes work");
    return bad ? 1 : 0;
}
