// The phone's speech-to-text engine (../asr_engine.cpp) on a computer (decision 421):
//   scripts/test-asr-host.sh <model.gguf> <mmproj.gguf> <audio.f32> [language]
// audio.f32: 16 kHz mono float samples (ffmpeg -i x.mp3 -ac 1 -ar 16000 -f f32le x.f32) – what the app's decoder makes.
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

#include "asr_engine.h"
#include "llama.h"

using namespace chronicle::asr;

static int fails = 0;
#define CHECK(c)                                                       \
    do {                                                               \
        if (!(c)) {                                                    \
            fprintf(stderr, "FAIL %s:%d %s\n", __FILE__, __LINE__, #c); \
            fails++;                                                   \
        }                                                              \
    } while (0)

static void pure_checks() {
    std::string lang, text;
    parse_output("language English<asr_text>Hello there.", lang, text);
    CHECK(lang == "English" && text == "Hello there.");
    lang = "Japanese";
    parse_output("language None<asr_text>", lang, text);
    CHECK(lang == "Japanese" && text.empty());
    lang.clear();
    parse_output(" plain text ", lang, text);
    CHECK(lang.empty() && text == "plain text");

    CHECK(loop_cut("ha ha ha") == 8);
    std::string loop = "I said that";
    for (int i = 0; i < 6; i++) loop += " and then we went home";
    CHECK(loop_cut(loop) == std::string("I said that and then we went home").size());
    std::string aaa = "Well" + std::string(100, 'a');
    CHECK(loop_cut(aaa) == 5);
    CHECK(loop_cut("The end.") == 8);
    // a phrase said eight times (a chant, a chorus, an ASMR word): cut to one copy for talk, kept for soft and song
    std::string eight;
    for (int i = 0; i < 8; i++) eight += "The New York Times from July twenty. ";
    CHECK(loop_cut(eight) < eight.size() / 4);
    CHECK(loop_cut(eight, true) == eight.size());
    std::string shh;
    for (int i = 0; i < 12; i++) shh += "shh ";
    CHECK(loop_cut(shh, true) == shh.size());
    std::string runaway; // a model stuck on one word: cut even when repeats are real
    for (int i = 0; i < 60; i++) runaway += "tingles ";
    CHECK(loop_cut(runaway, true) == 8);
    // tidy (decision 424, LiteRT-LM's answers): the repeat cut and no half character left at the end
    CHECK(tidy(eight).size() < eight.size() / 4);
    CHECK(tidy(eight, true) == eight);
    CHECK(tidy("caf\xc3") == "caf");
    CHECK(tidy("caf\xc3\xa9") == "caf\xc3\xa9");
    // what each kind of recording changes (decision 423)
    CHECK(tuning("talk").max_gain == 30.f && !tuning("talk").repeats && tuning("talk").silence == 0.005f);
    CHECK(tuning("soft").max_gain == 100.f && tuning("soft").repeats && tuning("soft").silence < 0.005f);
    CHECK(tuning("song").repeats && tuning("song").max_gain == 30.f);
    CHECK(!tuning("anything else").repeats);

    // a minute and a half: a quiet gap at 25 s and 52 s; pieces cut there, none longer than 30 s
    std::vector<float> pcm(90 * RATE);
    for (size_t i = 0; i < pcm.size(); i++) pcm[i] = 0.2f * (float) ((i * 7919) % 200 - 100) / 100.f;
    for (int gap : {25, 52})
        for (size_t i = (size_t) gap * RATE; i < (size_t) gap * RATE + RATE / 2; i++) pcm[i] = 0;
    auto cuts = cut_points(pcm.data(), pcm.size(), 30);
    CHECK(cuts.size() == 3 || cuts.size() == 4);
    CHECK(cuts.back() == pcm.size());
    CHECK(cuts[0] > (size_t) 25 * RATE && cuts[0] < (size_t) 25 * RATE + RATE / 2);
    CHECK(cuts[1] > (size_t) 52 * RATE && cuts[1] < (size_t) 52 * RATE + RATE / 2);
    size_t prev = 0;
    for (size_t c : cuts) {
        CHECK(c - prev <= (size_t) 30 * RATE * 5 / 4);
        prev = c;
    }
    CHECK(cut_points(pcm.data(), 20 * RATE, 30).size() == 1);
    {
        // decision 437: the NPU's pieces of about 4 s – none longer than its 5-second window
        auto c4 = cut_points(pcm.data(), pcm.size(), 4);
        size_t prev = 0, longest = 0;
        for (size_t c : c4) longest = std::max(longest, c - prev), prev = c;
        CHECK(c4.size() > 2 && longest <= (size_t) 5 * RATE);
    }

    std::vector<float> quiet(RATE * 3, 0.001f);
    CHECK(is_silent(quiet.data(), quiet.size()));
    CHECK(!is_silent(pcm.data(), RATE * 3));

    // a normal recording is left as it is; a soft one is raised to about -20 dBFS, at most +30 dB
    std::vector<float> tone(RATE * 3);
    for (size_t i = 0; i < tone.size(); i++) tone[i] = 0.3f * std::sin((float) i * 0.1f); // about -13 dBFS
    CHECK(level_gain(tone.data(), tone.size()) == 1.f);
    for (float &x : tone) x *= 0.03f; // -30 dB: about -43 dBFS, raised by about +23 dB
    float g = level_gain(tone.data(), tone.size());
    CHECK(g > 10.f && g < 16.f);
    for (float &x : tone) x *= 0.1f; // -20 dB more: the most it raises is +30 dB
    CHECK(level_gain(tone.data(), tone.size()) == 30.f);
    std::vector<float> zero(RATE * 3, 0.f);
    CHECK(level_gain(zero.data(), zero.size()) == 30.f);
    CHECK(level_gain(zero.data(), 10) == 1.f); // shorter than a frame
}

int main(int argc, char **argv) {
    pure_checks();
    if (argc < 4) {
        fprintf(stderr, fails ? "pure checks: %d failed\n" : "pure checks passed (no model given)\n", fails);
        return fails ? 1 : 0;
    }
    llama_log_set([](ggml_log_level l, const char *t, void *) { if (l >= GGML_LOG_LEVEL_ERROR) fputs(t, stderr); }, nullptr);
    llama_backend_init();
    ggml_backend_load_all();
    std::ifstream f(argv[3], std::ios::binary | std::ios::ate);
    size_t bytes = (size_t) f.tellg();
    std::vector<float> pcm(bytes / sizeof(float));
    f.seekg(0);
    f.read(reinterpret_cast<char *>(pcm.data()), (std::streamsize) (pcm.size() * sizeof(float)));
    std::string err;
    Asr *a = load(argv[1], argv[2], 4, err);
    if (!a) {
        fprintf(stderr, "load failed: %s\n", err.c_str());
        return 1;
    }
    Opts o;
    if (argc > 4) o.language = argv[4]; // "" = found from the audio
    if (argc > 5) o.kind = argv[5];
    if (argc > 6) o.words = argv[6];

    int n = 0;
    std::string figures = transcribe(a, pcm.data(), pcm.size(), o, [&](const Piece &p) {
        printf("[%6.2f-%6.2f] (%s) %s\n", p.start, p.end, p.language.c_str(), p.text.c_str());
        fflush(stdout);
        n++;
    });
    printf("%s\n", figures.c_str());
    CHECK(figures.find("error") == std::string::npos);
    CHECK(n > 0);
    free_asr(a);
    fprintf(stderr, fails ? "%d checks failed\n" : "all checks passed\n", fails);
    return fails ? 1 : 0;
}
