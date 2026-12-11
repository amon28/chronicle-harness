#include "front.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <fstream>

#include "nlohmann/json.hpp"

namespace chronicle::asr_npu {

namespace {

constexpr int kFft = 400, kHop = 160, kBins = kFft / 2 + 1;

// Slaney's mel scale, as Whisper's feature extractor (and librosa) has it
double hz_to_mel(double f) {
    const double fsp = 200.0 / 3, min_log_hz = 1000.0, min_log_mel = min_log_hz / fsp, logstep = std::log(6.4) / 27.0;
    return f >= min_log_hz ? min_log_mel + std::log(f / min_log_hz) / logstep : f / fsp;
}

double mel_to_hz(double m) {
    const double fsp = 200.0 / 3, min_log_hz = 1000.0, min_log_mel = min_log_hz / fsp, logstep = std::log(6.4) / 27.0;
    return m >= min_log_mel ? min_log_hz * std::exp(logstep * (m - min_log_mel)) : fsp * m;
}

struct Tables {
    std::vector<double> filters;  // [kMels][kBins]
    std::vector<double> cosv, sinv, window;  // [kBins][kFft], [kFft]
    Tables() : filters(kMels * kBins), cosv(kBins * kFft), sinv(kBins * kFft), window(kFft) {
        std::vector<double> mel_f(kMels + 2);
        const double lo = hz_to_mel(0), hi = hz_to_mel(kRate / 2.0);
        for (int i = 0; i < kMels + 2; i++) mel_f[i] = mel_to_hz(lo + (hi - lo) * i / (kMels + 1));
        for (int m = 0; m < kMels; m++) {
            const double enorm = 2.0 / (mel_f[m + 2] - mel_f[m]);
            for (int b = 0; b < kBins; b++) {
                const double f = (kRate / 2.0) * b / (kBins - 1);
                const double lower = (f - mel_f[m]) / (mel_f[m + 1] - mel_f[m]);
                const double upper = (mel_f[m + 2] - f) / (mel_f[m + 2] - mel_f[m + 1]);
                filters[m * kBins + b] = std::max(0.0, std::min(lower, upper)) * enorm;
            }
        }
        for (int i = 0; i < kFft; i++) window[i] = 0.5 - 0.5 * std::cos(2 * M_PI * i / kFft);
        for (int b = 0; b < kBins; b++)
            for (int i = 0; i < kFft; i++) {
                const double a = 2 * M_PI * double((long long)b * i % kFft) / kFft;
                cosv[b * kFft + i] = std::cos(a);
                sinv[b * kFft + i] = std::sin(a);
            }
    }
};

const Tables &tables() {
    static const Tables t;
    return t;
}

}  // namespace

std::vector<float> log_mel(const float *pcm, int n) {
    const Tables &t = tables();
    // the 5 s, then reflected by half a window at both ends (as numpy's centred STFT)
    std::vector<double> x(kSamples + kFft, 0.0);
    const int pad = kFft / 2;
    for (int i = 0; i < kSamples; i++) x[pad + i] = i < n ? pcm[i] : 0.0;
    for (int i = 0; i < pad; i++) {
        x[pad - 1 - i] = x[pad + 1 + i];
        x[pad + kSamples + i] = x[pad + kSamples - 2 - i];
    }
    std::vector<double> mel(kMels * kFrames);
    std::vector<double> frame(kFft), power(kBins);
    // 501 frames; Whisper drops the last
    for (int f = 0; f < kFrames; f++) {
        for (int i = 0; i < kFft; i++) frame[i] = x[f * kHop + i] * t.window[i];
        for (int b = 0; b < kBins; b++) {
            const double *c = &t.cosv[b * kFft], *s = &t.sinv[b * kFft];
            double re = 0, im = 0;
            for (int i = 0; i < kFft; i++) {
                re += frame[i] * c[i];
                im -= frame[i] * s[i];
            }
            power[b] = re * re + im * im;
        }
        for (int m = 0; m < kMels; m++) {
            const double *w = &t.filters[m * kBins];
            double v = 0;
            for (int b = 0; b < kBins; b++) v += w[b] * power[b];
            mel[m * kFrames + f] = std::log10(std::max(v, 1e-10));
        }
    }
    const double top = *std::max_element(mel.begin(), mel.end());
    std::vector<float> out(kMels * kFrames);
    for (size_t i = 0; i < mel.size(); i++) out[i] = float((std::max(mel[i], top - 8.0) + 4.0) / 4.0);
    return out;
}

std::vector<int32_t> prefix(const std::string &language) {
    // "\n": the encode graph's places end "<|audio_end|><|im_end|><|im_start|>assistant" (LiteRT's sample starts here)
    std::vector<int32_t> ids = {198};
    // "language X" in Qwen's tokens (worked out with its tokenizer for the app's languages – src/asr.js ASR_LANGUAGES)
    static const std::unordered_map<std::string, std::vector<int32_t>> kLang = {
            {"Arabic", {34117}},     {"Cantonese", {72366, 2367}}, {"Chinese", {8453}},       {"Czech", {33150}},
            {"Danish", {43680}},     {"Dutch", {23234}},           {"English", {6364}},       {"Filipino", {62417}},
            {"Finnish", {57853}},    {"French", {8585}},           {"German", {5938}},        {"Greek", {17860}},
            {"Hindi", {43980}},      {"Hungarian", {56769}},       {"Indonesian", {58829}},   {"Italian", {14811}},
            {"Japanese", {10769}},   {"Korean", {16134}},          {"Macedonian", {56452, 75491}}, {"Malay", {79140}},
            {"Persian", {49861}},    {"Polish", {31984}},          {"Portuguese", {42188}},   {"Romanian", {73597}},
            {"Russian", {8522}},     {"Spanish", {15154}},         {"Swedish", {30109}},      {"Thai", {26392}},
            {"Turkish", {23734}},    {"Vietnamese", {48477}},
    };
    auto it = kLang.find(language);
    if (it != kLang.end()) {
        ids.push_back(11528);  // "language"
        ids.insert(ids.end(), it->second.begin(), it->second.end());
        ids.push_back(kAsrText);
    }
    return ids;
}

void mask(float *out) {
    for (int i = 0; i < kAll; i++)
        for (int j = 0; j < kAll; j++) out[i * kAll + j] = j <= i ? 0.0f : kMaskedOut;
}

int32_t best_token(const float *row, size_t n, size_t &bad) {
    int32_t best = -1;
    for (size_t v = 0; v < n; v++) {
        if (!std::isfinite(row[v])) {
            bad++;
            continue;
        }
        if (best < 0 || row[v] > row[best]) best = int32_t(v);
    }
    return best;
}

namespace {

// GPT-2's byte ↔ printable character table, as byte-level BPE spells bytes
std::vector<int> unicode_to_byte() {
    std::vector<int> inv(512, -1), bs;
    for (int b = 33; b <= 126; b++) bs.push_back(b);
    for (int b = 161; b <= 172; b++) bs.push_back(b);
    for (int b = 174; b <= 255; b++) bs.push_back(b);
    std::vector<int> cs = bs;
    int n = 0;
    for (int b = 0; b < 256; b++)
        if (std::find(bs.begin(), bs.end(), b) == bs.end()) {
            bs.push_back(b);
            cs.push_back(256 + n++);
        }
    for (size_t i = 0; i < bs.size(); i++) inv[cs[i]] = bs[i];
    return inv;
}

// a token's spelling back to its bytes; false when it is not byte-level (a special token)
bool to_bytes(const std::string &s, const std::vector<int> &inv, std::string &out) {
    out.clear();
    for (size_t i = 0; i < s.size();) {
        const unsigned char c = s[i];
        int cp, len;
        if (c < 0x80) cp = c, len = 1;
        else if ((c & 0xE0) == 0xC0 && i + 1 < s.size()) cp = ((c & 0x1F) << 6) | (s[i + 1] & 0x3F), len = 2;
        else return false;
        if (cp >= (int)inv.size() || inv[cp] < 0) return false;
        out += char(inv[cp]);
        i += len;
    }
    return true;
}

}  // namespace

void Detok::load_map(const std::unordered_map<std::string, int32_t> &vocab) {
    static const std::vector<int> inv = unicode_to_byte();
    int32_t top = 0;
    for (auto &kv : vocab) top = std::max(top, kv.second);
    pieces_.assign(std::max<int32_t>(top + 1, kAsrText + 1), std::string());
    std::string b;
    for (auto &kv : vocab)
        // Qwen's special tokens start at <|endoftext|>: none is text but <asr_text>, which the app's parser reads
        if (kv.second >= 0 && kv.second < kEndOfText && to_bytes(kv.first, inv, b)) pieces_[kv.second] = b;
    pieces_[kAsrText] = "<asr_text>";
}

bool Detok::load(const std::string &vocab_path, std::string &err) {
    std::ifstream f(vocab_path);
    if (!f) {
        err = "cannot read " + vocab_path;
        return false;
    }
    try {
        nlohmann::json j = nlohmann::json::parse(f);
        std::unordered_map<std::string, int32_t> m;
        m.reserve(j.size());
        for (auto it = j.begin(); it != j.end(); ++it) m[it.key()] = it.value().get<int32_t>();
        if (m.size() < 1000) {
            err = "the vocabulary has only " + std::to_string(m.size()) + " tokens";
            return false;
        }
        load_map(m);
        return true;
    } catch (const std::exception &e) {
        err = std::string("the vocabulary is not readable: ") + e.what();
        return false;
    }
}

std::string Detok::bytes(const std::vector<int32_t> &ids) const {
    std::string out;
    for (int32_t id : ids)
        if (id >= 0 && id < (int32_t)pieces_.size()) out += pieces_[id];
    return out;
}

std::string hex(const std::string &bytes) {
    static const char *d = "0123456789abcdef";
    std::string out;
    out.reserve(bytes.size() * 2);
    for (unsigned char c : bytes) {
        out += d[c >> 4];
        out += d[c & 15];
    }
    return out;
}

}  // namespace chronicle::asr_npu
