// Chronicle's speech-to-text engine (decision 421): Qwen3-ASR through llama.cpp's mtmd (its audio encoder) and the
// text model, free of JNI so the same code is tested on a computer (host-test/) and runs on the phone.
// The audio comes as 16 kHz mono float samples (the app decodes the file); a long recording is cut at its quiet
// moments into pieces of about half a minute, each transcribed on its own, the end of the last one given as context.
#pragma once

#include <functional>
#include <string>
#include <vector>

namespace chronicle {
namespace asr {

constexpr int RATE = 16000;

struct Asr;

/**
 * The model and its audio encoder (mmproj); nullptr on failure, with why in err. `device`: a ggml_backend_dev_t to run
 * them on (the NPU, decision 425) or nullptr for the CPU; when they cannot be loaded there, the CPU, and where() says so.
 */
Asr *load(const std::string &model, const std::string &mmproj, int n_threads, std::string &err, void *device = nullptr);
/** Where it runs: "cpu", "npu (HTP0)", or "cpu (the NPU could not load it: …)". */
std::string where(const Asr *a);
void set_where(Asr *a, const std::string &backend);
void free_asr(Asr *a);
/** From any thread: stops at the next token. */
void cancel(Asr *a);

struct Opts {
    std::string language; // "" = the model tells it from the audio; else its English name ("Japanese")
    int piece_s = 30; // about this long a piece (seconds)
    bool context = true; // the end of the piece before as context for the next
    std::string kind = "talk"; // what the recording is (decision 423): talk, soft, song – see tuning()
    std::string words; // names and terms to expect, given to the model as context (it spells them so)
};

/** What a kind of recording changes (decision 423). */
struct Tuning {
    float max_gain = 30.f; // how much a quiet recording may be raised (linear)
    float silence = 0.005f; // a 20 ms frame above this RMS is sound (after the gain)
    bool repeats = false; // real repeats are expected (a chorus, "shh shh shh"): only a runaway loop is cut
};
Tuning tuning(const std::string &kind);

struct Piece {
    double start = 0, end = 0; // seconds
    std::string language; // as the model named it ("English"), or the one asked for
    std::string text;
};

/**
 * Where a recording is cut (sample indices, the last one n): pieces of about piece_s seconds, each cut at the
 * quietest moment of its last third, so no word is split.
 */
std::vector<size_t> cut_points(const float *pcm, size_t n, int piece_s);

/**
 * How much to raise a quiet recording (soft-spoken, ASMR, a phone far away) so its speech reaches about -20 dBFS: from
 * the level of its louder moments (the 90th percentile of 20 ms frames). 1 for a normal recording, at most max_gain.
 */
float level_gain(const float *pcm, size_t n, float max_gain = 30.f);

/** Too quiet to hold speech (a piece of silence is not given to the model: it would make words up). */
bool is_silent(const float *pcm, size_t n, float silence = 0.005f);

/**
 * The recording → its text, piece by piece (on_piece with each one as it is done). Returns a JSON object of figures,
 * {"pieces","seconds","ms","cancelled"}, or {"error":…}.
 */
std::string transcribe(Asr *a, const float *pcm, size_t n, const Opts &o, const std::function<void(const Piece &)> &on_piece);

/** "language English<asr_text>Hello." → language and text (also a text the model wrote without the prefix). */
void parse_output(const std::string &out, std::string &language, std::string &text);

/** The end of a text that repeats itself (a model stuck in a loop): the length to keep, or out.size(). */
size_t loop_cut(const std::string &out, bool repeats = false);

/** The model's raw answer made whole: a runaway repeat cut (loop_cut) and no half character at its end. */
std::string tidy(const std::string &out, bool repeats = false);

} // namespace asr
} // namespace chronicle
