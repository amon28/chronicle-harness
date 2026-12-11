// Qwen3-ASR 0.6B as litert-community's standalone LiteRT graphs (decision 426): everything around the two graphs that
// is not LiteRT – the log-mel the `encode` graph takes, the tokens and mask the `decode` graph takes, and its output
// tokens back to bytes. No LiteRT here, so host-test/asr_npu_test.cpp checks it on a computer.
#pragma once

#include <cstdint>
#include <string>
#include <unordered_map>
#include <vector>

namespace chronicle::asr_npu {

// The graphs' fixed shapes: 5 s of 16 kHz audio → 128 × 500 log-mel → 70 audio embeddings; 64 tokens after them.
constexpr int kRate = 16000;
constexpr int kSamples = 5 * kRate;
constexpr int kMels = 128;
constexpr int kFrames = 500;
constexpr int kAudio = 70;
constexpr int kTokens = 64;
constexpr int kAll = kAudio + kTokens;

// Qwen3's special tokens the graphs use.
constexpr int32_t kEndOfText = 151643, kImStart = 151644, kImEnd = 151645, kAudioEnd = 151670, kAsrText = 151704;

/** Whisper's log-mel of exactly kSamples samples (fewer are padded with silence, more are cut): [kMels][kFrames]. */
std::vector<float> log_mel(const float *pcm, int n);

/** How many of prefix()'s tokens come before the model's own words (or the forced language). */
constexpr int kTurnStart = 1;

/** The tokens the answer starts with (decision 461, as LiteRT's own speech sample feeds these graphs): the line break
 *  after "assistant" – the encode graph's 70 places already hold the chat around the audio – and "language
 *  X<asr_text>" when the language is one of the app's (empty or unknown: the model says which it hears). */
std::vector<int32_t> prefix(const std::string &language);

/** The value of a place not seen, as LiteRT's sample writes it: -0.7 × the largest float. */
constexpr float kMaskedOut = -0.7f * 3.402823466e+38f;

/** The decode graph's causal mask over all kAll places: [kAll][kAll], 0 seen, kMaskedOut not (as LiteRT's sample). */
void mask(float *out);

/** The best token of one row of scores, skipping any that are not finite; `bad` counts those (decision 461: the NPU
 *  works in 16-bit floats, and a sum that overflows there comes back as inf or NaN). -1 when none is finite. */
int32_t best_token(const float *row, size_t n, size_t &bad);

/** Whether a token ends the answer. */
inline bool is_end(int32_t t) { return t == kEndOfText || t == kImEnd; }

/** Tokens back to text bytes (Qwen's byte-level BPE): from vocab.json's token → id. */
class Detok {
public:
    bool load(const std::string &vocab_path, std::string &err);
    void load_map(const std::unordered_map<std::string, int32_t> &vocab);
    /** The bytes of these tokens; <asr_text> is kept as its text, other special tokens are dropped. */
    std::string bytes(const std::vector<int32_t> &ids) const;

private:
    std::vector<std::string> pieces_;  // id → its bytes
};

/** Lowercase hex of bytes (the engine's answers go to the app as hex, so a cut UTF-8 character reaches it unchanged). */
std::string hex(const std::string &bytes);

}  // namespace chronicle::asr_npu
