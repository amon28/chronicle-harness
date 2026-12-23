// The phone's speech-to-text engine (../asr_engine.cpp) on a computer (decision 421):
//   scripts/test-asr-host.sh <model.gguf> <mmproj.gguf> <audio.f32> [language]
// audio.f32: 16 kHz mono float samples (ffmpeg -i x.mp3 -ac 1 -ar 16000 -f f32le x.f32) – what the app's decoder makes.
#include "ggml-backend.h"
#include <cmath>
#include <cstdio>
#include <cstring>
#include <algorithm>
#include <cstdlib>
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

    {
        // decision 474: a pause of 3 s inside a piece is cut to 0.6 s; one of 0.8 s, and the sound, are kept
        std::vector<float> sp(10 * RATE, 0.f), sq;
        auto loud = [&](size_t a, size_t b) {
            for (size_t i = a; i < b; i++) sp[i] = 0.2f * std::sin((float) i * 0.05f);
        };
        loud(0, 2 * RATE);                     // 2 s of sound
        loud(5 * RATE, 7 * RATE);              // 3 s of quiet, then 2 s of sound
        loud(7 * RATE + RATE * 4 / 5, 10 * RATE); // 0.8 s of quiet, then the rest
        size_t m = squeeze_pauses(sp.data(), sp.size(), 0.005f, sq);
        CHECK(m == sq.size());
        CHECK(m == sp.size() - (3 * RATE - RATE * 3 / 5)); // only the long pause lost 2.4 s
        CHECK(sq[0] == sp[0] && sq[m - 1] == sp.back());
        CHECK(is_silent(sq.data() + 2 * RATE, RATE * 3 / 5)); // what is left of it is still quiet
        CHECK(!is_silent(sq.data() + 2 * RATE + RATE * 3 / 5, RATE / 2)); // and the sound follows it
        std::vector<float> none;
        CHECK(squeeze_pauses(sp.data(), 2 * RATE, 0.005f, none) == 0 && none.empty()); // no pause: untouched
    }

    {
        // decision 563: next to no text for a long piece – heard again in pieces of about 8 s, then 4; never for good text
        CHECK(tuning("soft").piece_s == 8 && tuning("talk").piece_s == 30);
        const size_t a = 10 * RATE, b = 40 * RATE;
        auto e = hear_again(pcm.data(), a, b, "あ。", 0);
        CHECK(e.size() >= 3 && e.back() == b && e[0] > a);
        size_t prev = a;
        for (size_t x : e) {
            CHECK(x > prev && x - prev <= (size_t) 10 * RATE);
            prev = x;
        }
        CHECK(hear_again(pcm.data(), a, a + 8 * RATE, "あ", 1).size() == 2);
        CHECK(hear_again(pcm.data(), a, a + 8 * RATE, "あ", 2).empty()); // cut twice already
        CHECK(hear_again(pcm.data(), a, a + 5 * RATE, "あ", 0).empty()); // short
        CHECK(hear_again(pcm.data(), a, b, "Good evening everyone and welcome.", 0).empty());
        CHECK(!hear_again(pcm.data(), a, b, "", 0).empty() && hear_again(pcm.data(), a, a + 8 * RATE, "", 1).empty());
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
    // decision 472: lanes (pieces written at once) and the piece length can be given, to compare against one lane
    const int lanes = argc > 7 ? std::max(1, atoi(argv[7])) : 1;
    // decision 484: argv[10] "cpu" puts the audio part on a device of its own – the CPU here (no GPU on this machine),
    // which goes through the same path the phone's GPU does
    void *hear = argc > 10 && std::string(argv[10]) == "cpu" ? (void *) ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_CPU) : nullptr;
    Asr *a = load(argv[1], argv[2], 4, err, nullptr, lanes, hear);
    if (!a) {
        fprintf(stderr, "load failed: %s\n", err.c_str());
        return 1;
    }
    Opts o;
    if (argc > 4) o.language = argv[4]; // "" = found from the audio
    if (argc > 5) o.kind = argv[5];
    if (argc > 6) o.words = argv[6];
    o.lanes = lanes;
    if (const char *f = getenv("ASR_FROM")) o.from_s = atof(f); // decision 565: begin there
    if (getenv("ASR_STOPPED")) cancel(a); // … or be stopped before it began
    if (argc > 8) o.piece_s = std::max(2, atoi(argv[8]));
    if (argc > 9) o.squeeze = atoi(argv[9]) != 0; // decision 474: 0 reads the long pauses too

    int n = 0;
    std::string figures = transcribe(a, pcm.data(), pcm.size(), o, [&](const Piece &p) {
        printf("[%6.2f-%6.2f] (%s) %s\n", p.start, p.end, p.language.c_str(), p.text.c_str());
        fflush(stdout);
        n++;
    });
    printf("%s\n", figures.c_str());
    if (hear) printf("ran: %s\n", where(a).c_str());
    CHECK(figures.find("error") == std::string::npos);
    CHECK(n > 0);
    free_asr(a);
    fprintf(stderr, fails ? "%d checks failed\n" : "all checks passed\n", fails);
    return fails ? 1 : 0;
}
