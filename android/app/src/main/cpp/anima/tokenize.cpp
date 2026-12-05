// Anima Turbo's tokenizers (decision 324): see tokenize.h. Written for this app from the tokenizer.json format and
// sentencepiece's documented double-array trie; llama.cpp's unicode helpers (MIT) do the NFC and the split pattern.
#include "tokenize.h"

#include <algorithm>
#include <climits>
#include <fstream>
#include <sstream>

#include "../llama.cpp/src/unicode.h"
#include "nlohmann/json.hpp"

using json = nlohmann::json;

namespace anima {

namespace {

bool readJson(const std::string &path, json *out, std::string *err) {
    std::ifstream f(path, std::ios::binary);
    if (!f) {
        *err = "cannot open " + path;
        return false;
    }
    std::stringstream ss;
    ss << f.rdbuf();
    *out = json::parse(ss.str(), nullptr, false);
    if (out->is_discarded()) {
        *err = "not a tokenizer: " + path;
        return false;
    }
    return true;
}

void loadAdded(const json &j, AddedTokens *a) {
    if (!j.contains("added_tokens") || !j["added_tokens"].is_array()) return;
    for (const auto &t : j["added_tokens"])
        if (t.contains("content") && t.contains("id") && t["content"].is_string() && !t["content"].get<std::string>().empty())
            a->list.emplace_back(t["content"].get<std::string>(), t["id"].get<int32_t>());
    std::stable_sort(a->list.begin(), a->list.end(), [](const auto &x, const auto &y) { return x.first.size() > y.first.size(); });
}

size_t utf8Len(unsigned char c) {
    if (c < 0x80) return 1;
    if ((c >> 5) == 6) return 2;
    if ((c >> 4) == 14) return 3;
    if ((c >> 3) == 30) return 4;
    return 1;
}

std::vector<std::string> utf8Chars(const std::string &s) {
    std::vector<std::string> out;
    for (size_t i = 0; i < s.size();) {
        size_t n = std::min(utf8Len((unsigned char)s[i]), s.size() - i);
        out.push_back(s.substr(i, n));
        i += n;
    }
    return out;
}

std::string base64Decode(const std::string &in) {
    static int8_t T[256];
    static bool ready = false;
    if (!ready) {
        std::fill(T, T + 256, -1);
        const char *a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for (int i = 0; i < 64; i++) T[(unsigned char)a[i]] = (int8_t)i;
        ready = true;
    }
    std::string out;
    uint32_t buf = 0;
    int bits = 0;
    for (unsigned char c : in) {
        if (T[c] < 0) continue;
        buf = (buf << 6) | (uint32_t)T[c];
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back((char)((buf >> bits) & 0xFF));
        }
    }
    return out;
}

// Unicode's White_Space, as Rust's char::is_whitespace (the Strip normalizer)
bool isWhite(uint32_t c) {
    return (c >= 9 && c <= 13) || c == 32 || c == 0x85 || c == 0xA0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A) ||
           c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000;
}

// Extended grapheme clusters, closely enough for the character map: a character with the marks, joiners, variation
// selectors and skin tones after it; CR LF; a pair of regional indicators.
bool extendsCluster(uint32_t c) {
    return unicode_cpt_flags_from_cpt(c).is_accent_mark || c == 0x200D || (c >= 0xFE00 && c <= 0xFE0F) ||
           (c >= 0xE0100 && c <= 0xE01EF) || (c >= 0x1F3FB && c <= 0x1F3FF) || (c >= 0xE0020 && c <= 0xE007F);
}
bool regional(uint32_t c) { return c >= 0x1F1E6 && c <= 0x1F1FF; }

std::vector<std::vector<uint32_t>> graphemes(const std::vector<uint32_t> &cp) {
    std::vector<std::vector<uint32_t>> out;
    for (size_t i = 0; i < cp.size(); i++) {
        bool join = false;
        if (!out.empty()) {
            const auto &g = out.back();
            uint32_t prev = g.back();
            if (prev == '\r' && cp[i] == '\n') join = true;
            else if (prev == '\r' || prev == '\n' || cp[i] == '\r' || cp[i] == '\n') join = false;
            else if (extendsCluster(cp[i])) join = true;
            else if (prev == 0x200D) join = true;
            else if (regional(cp[i]) && regional(prev)) {
                size_t n = 0;
                for (uint32_t x : g) n += regional(x);
                join = n % 2 == 1;
            }
        }
        if (join) out.back().push_back(cp[i]);
        else out.push_back({cp[i]});
    }
    return out;
}

std::string toUtf8(const std::vector<uint32_t> &cp) {
    std::string s;
    for (uint32_t c : cp) s += unicode_cpt_to_utf8(c);
    return s;
}

const std::string SPACE_MARK = "\xE2\x96\x81"; // ▁

std::string replaceAll(const std::string &s, const std::string &from, const std::string &to) {
    std::string out;
    for (size_t i = 0; i < s.size();) {
        if (s.compare(i, from.size(), from) == 0) {
            out += to;
            i += from.size();
        } else out.push_back(s[i++]);
    }
    return out;
}

} // namespace

std::vector<std::pair<std::string, int32_t>> AddedTokens::split(const std::string &s) const {
    std::vector<std::pair<std::string, int32_t>> out;
    std::string cur;
    for (size_t i = 0; i < s.size();) {
        int32_t hit = -1;
        size_t len = 0;
        for (const auto &t : list)
            if (s.compare(i, t.first.size(), t.first) == 0) {
                hit = t.second;
                len = t.first.size();
                break;
            }
        if (hit >= 0) {
            if (!cur.empty()) out.emplace_back(cur, -1);
            cur.clear();
            out.emplace_back("", hit);
            i += len;
        } else cur.push_back(s[i++]);
    }
    if (!cur.empty()) out.emplace_back(cur, -1);
    return out;
}

// ---------- Qwen ----------

bool QwenTokenizer::load(const std::string &path, std::string *err) {
    json j;
    if (!readJson(path, &j, err)) return false;
    const auto &m = j["model"];
    if (m.value("type", "") != "BPE" || !m["vocab"].is_object() || !m["merges"].is_array()) {
        *err = "not a BPE tokenizer: " + path;
        return false;
    }
    for (auto it = m["vocab"].begin(); it != m["vocab"].end(); ++it) vocab_[it.key()] = it.value().get<int32_t>();
    int32_t r = 0;
    for (const auto &mg : m["merges"]) {
        std::string k;
        if (mg.is_string()) k = mg.get<std::string>();
        else if (mg.is_array() && mg.size() == 2) k = mg[0].get<std::string>() + " " + mg[1].get<std::string>();
        else continue;
        ranks_.emplace(k, r++);
    }
    loadAdded(j, &added_);
    return true;
}

void QwenTokenizer::word(const std::string &w, std::vector<int32_t> *out) const {
    auto hit = cache_.find(w);
    if (hit != cache_.end()) {
        out->insert(out->end(), hit->second.begin(), hit->second.end());
        return;
    }
    std::vector<std::string> sym = utf8Chars(w);
    while (sym.size() > 1) {
        int best = INT_MAX;
        size_t at = 0;
        for (size_t i = 0; i + 1 < sym.size(); i++) {
            auto it = ranks_.find(sym[i] + " " + sym[i + 1]);
            if (it != ranks_.end() && it->second < best) {
                best = it->second;
                at = i;
            }
        }
        if (best == INT_MAX) break;
        sym[at] += sym[at + 1];
        sym.erase(sym.begin() + (long)at + 1);
    }
    std::vector<int32_t> ids;
    for (const auto &s : sym) {
        auto it = vocab_.find(s);
        if (it != vocab_.end()) ids.push_back(it->second);
    }
    if (cache_.size() < 20000) cache_[w] = ids;
    out->insert(out->end(), ids.begin(), ids.end());
}

std::vector<int32_t> QwenTokenizer::encode(const std::string &text) const {
    static const std::vector<std::string> SPLIT = {
        "(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])|[^\\r\\n\\p{L}\\p{N}]?\\p{L}+|\\p{N}| ?[^\\s\\p{L}\\p{N}]+[\\r\\n]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+",
    };
    std::vector<int32_t> out;
    for (const auto &p : added_.split(text)) {
        if (p.second >= 0) {
            out.push_back(p.second);
            continue;
        }
        std::string nfc = toUtf8(unicode_cpts_normalize_nfc(unicode_cpts_from_utf8(p.first)));
        for (const auto &w : unicode_regex_split(nfc, SPLIT, true)) word(w, &out);
    }
    return out;
}

// ---------- T5 ----------

struct T5Tokenizer::Trie {
    std::unordered_map<std::string, int32_t> ids;
    size_t maxLen = 0;
};

bool T5Tokenizer::load(const std::string &path, std::string *err) {
    json j;
    if (!readJson(path, &j, err)) return false;
    const auto &m = j["model"];
    if (m.value("type", "") != "Unigram" || !m["vocab"].is_array()) {
        *err = "not a unigram tokenizer: " + path;
        return false;
    }
    trie_ = std::make_shared<Trie>();
    double minScore = 0;
    for (const auto &v : m["vocab"]) {
        std::string p = v[0].get<std::string>();
        double s = v[1].get<double>();
        trie_->ids.emplace(p, (int32_t)pieces_.size());
        trie_->maxLen = std::max(trie_->maxLen, p.size());
        pieces_.push_back(p);
        scores_.push_back(s);
        minScore = std::min(minScore, s);
    }
    unkScore_ = minScore - 10.0;
    unk_ = m.value("unk_id", 2);
    // the end token, as the post-processor adds it
    for (const auto &t : j["added_tokens"])
        if (t.value("content", "") == "</s>") eos_ = t["id"].get<int32_t>();
    const json *pre = nullptr;
    const auto &n = j["normalizer"];
    if (n.value("type", "") == "Precompiled") pre = &n;
    else if (n.contains("normalizers"))
        for (const auto &x : n["normalizers"])
            if (x.value("type", "") == "Precompiled") pre = &x;
    if (!pre) {
        *err = "the T5 tokenizer has no character map";
        return false;
    }
    std::string blob = base64Decode((*pre)["precompiled_charsmap"].get<std::string>());
    if (blob.size() < 4) {
        *err = "the character map is empty";
        return false;
    }
    uint32_t trieBytes = (uint8_t)blob[0] | ((uint8_t)blob[1] << 8) | ((uint8_t)blob[2] << 16) | ((uint32_t)(uint8_t)blob[3] << 24);
    if (trieBytes % 4 || 4 + (size_t)trieBytes > blob.size()) {
        *err = "the character map is damaged";
        return false;
    }
    darts_.resize(trieBytes / 4);
    for (size_t i = 0; i < darts_.size(); i++) {
        const auto *b = reinterpret_cast<const uint8_t *>(blob.data() + 4 + i * 4);
        darts_[i] = b[0] | (b[1] << 8) | (b[2] << 16) | ((uint32_t)b[3] << 24);
    }
    normalized_ = blob.substr(4 + trieBytes);
    loadAdded(j, &added_);
    return true;
}

// The shortest prefix of chunk in the character map → its replacement (as Hugging Face's Precompiled normalizer does)
const char *T5Tokenizer::transform(const std::string &chunk) const {
    if (darts_.empty()) return nullptr;
    auto offset = [](uint32_t u) { return (u >> 10) << ((u & (1u << 9)) >> 6); };
    auto label = [](uint32_t u) { return u & ((1u << 31) | 0xFF); };
    size_t pos = offset(darts_[0]);
    for (unsigned char c : chunk) {
        pos ^= c;
        if (pos >= darts_.size()) return nullptr;
        uint32_t u = darts_[pos];
        if (label(u) != c) return nullptr;
        pos ^= offset(u);
        if (pos >= darts_.size()) return nullptr;
        if ((u >> 8) & 1) {
            uint32_t v = darts_[pos] & ((1u << 31) - 1);
            return v < normalized_.size() ? normalized_.c_str() + v : nullptr;
        }
    }
    return nullptr;
}

std::string T5Tokenizer::normalizeChars(const std::string &s) const {
    std::string out;
    for (const auto &g : graphemes(unicode_cpts_from_utf8(s))) {
        std::string gs = toUtf8(g);
        if (gs.size() < 6) {
            if (const char *r = transform(gs)) {
                out += r;
                continue;
            }
        }
        for (uint32_t c : g) {
            std::string cs = unicode_cpt_to_utf8(c);
            const char *r = transform(cs);
            out += r ? std::string(r) : cs;
        }
    }
    return out;
}

void T5Tokenizer::piece(const std::string &p, std::vector<int32_t> *out) const {
    // Viterbi over the character boundaries: the split with the highest sum of scores; a character no piece starts
    // with is <unk>, and unknown runs are one <unk>
    std::vector<size_t> bounds;
    for (size_t i = 0; i < p.size(); i += std::min(utf8Len((unsigned char)p[i]), p.size() - i)) bounds.push_back(i);
    bounds.push_back(p.size());
    const size_t N = bounds.size();
    std::vector<double> best(N, 0);
    std::vector<bool> reached(N, false);
    std::vector<size_t> from(N, 0);
    std::vector<int32_t> tok(N, -1);
    reached[0] = true;
    for (size_t a = 0; a + 1 < N; a++) {
        if (!reached[a]) continue;
        bool single = false;
        for (size_t b = a + 1; b < N && bounds[b] - bounds[a] <= trie_->maxLen; b++) {
            auto it = trie_->ids.find(p.substr(bounds[a], bounds[b] - bounds[a]));
            if (it == trie_->ids.end()) continue;
            if (b == a + 1) single = true;
            double s = best[a] + scores_[(size_t)it->second];
            if (!reached[b] || s > best[b]) {
                reached[b] = true;
                best[b] = s;
                from[b] = a;
                tok[b] = it->second;
            }
        }
        if (!single) {
            double s = best[a] + unkScore_;
            if (!reached[a + 1] || s > best[a + 1]) {
                reached[a + 1] = true;
                best[a + 1] = s;
                from[a + 1] = a;
                tok[a + 1] = unk_;
            }
        }
    }
    std::vector<int32_t> ids;
    for (size_t e = N - 1; e > 0; e = from[e]) ids.push_back(tok[e]);
    std::reverse(ids.begin(), ids.end());
    int32_t prev = -1;
    for (int32_t id : ids) {
        if (!(id == unk_ && prev == unk_)) out->push_back(id);
        prev = id;
    }
}

std::vector<int32_t> T5Tokenizer::encode(const std::string &text) const {
    std::vector<int32_t> out;
    for (const auto &seg : added_.split(text)) {
        if (seg.second >= 0) {
            out.push_back(seg.second);
            continue;
        }
        // Precompiled → strip on the right → runs of spaces → Metaspace (spaces as ▁, one ▁ in front)
        std::string s = normalizeChars(seg.first);
        auto cp = unicode_cpts_from_utf8(s);
        while (!cp.empty() && isWhite(cp.back())) cp.pop_back();
        if (cp.empty()) continue; // nothing left (a prompt of spaces): no tokens at all
        s = toUtf8(cp);
        std::string r;
        for (size_t i = 0; i < s.size();) {
            if (s[i] == ' ' && i + 1 < s.size() && s[i + 1] == ' ') {
                while (i < s.size() && s[i] == ' ') i++;
                r += SPACE_MARK;
            } else r.push_back(s[i++]);
        }
        s = replaceAll(r, " ", SPACE_MARK);
        if (s.compare(0, SPACE_MARK.size(), SPACE_MARK) != 0) s = SPACE_MARK + s;
        // split before every ▁ (each piece starts with one)
        size_t start = 0;
        for (size_t i = SPACE_MARK.size(); i <= s.size(); i++) {
            if (i == s.size() || s.compare(i, SPACE_MARK.size(), SPACE_MARK) == 0) {
                piece(s.substr(start, i - start), &out);
                start = i;
            }
        }
    }
    out.push_back(eos_);
    return out;
}

} // namespace anima
