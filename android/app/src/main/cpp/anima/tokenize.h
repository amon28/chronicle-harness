// Anima Turbo's two tokenizers (decision 324), read from the model's own tokenizer.json files and written to give
// the ids Hugging Face's tokenizers library gives (host-test/fixture.json holds its answers for a set of prompts):
// - Qwen3's byte-level BPE (NFC, the Qwen2 split pattern, merges), no special tokens added;
// - T5's unigram model (sentencepiece's precompiled character map, Metaspace, Viterbi), with the end token </s>.
#pragma once
#include <cstdint>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace anima {

/** Literal tokens matched in the text before anything else (<|endoftext|>, </s>, …). */
struct AddedTokens {
    std::vector<std::pair<std::string, int32_t>> list; // longest first
    /** The text cut into pieces: { text, -1 } for ordinary text, { "", id } for an added token. */
    std::vector<std::pair<std::string, int32_t>> split(const std::string &s) const;
};

class QwenTokenizer {
  public:
    bool load(const std::string &path, std::string *err);
    std::vector<int32_t> encode(const std::string &text) const;

  private:
    std::unordered_map<std::string, int32_t> vocab_;
    std::unordered_map<std::string, int32_t> ranks_; // "a b" → merge rank
    AddedTokens added_;
    mutable std::unordered_map<std::string, std::vector<int32_t>> cache_;
    void word(const std::string &w, std::vector<int32_t> *out) const;
};

class T5Tokenizer {
  public:
    bool load(const std::string &path, std::string *err);
    /** The ids with the end token (1) last. */
    std::vector<int32_t> encode(const std::string &text) const;
    /** sentencepiece's precompiled normalization alone (for tests). */
    std::string normalizeChars(const std::string &s) const;

  private:
    struct Trie; // the pieces, for prefix matches
    std::vector<std::string> pieces_;
    std::vector<double> scores_;
    std::shared_ptr<Trie> trie_;
    double unkScore_ = 0;
    int32_t unk_ = 2, eos_ = 1;
    std::vector<uint32_t> darts_; // the character map's double-array trie
    std::string normalized_;      // its replacement strings, NUL-separated
    AddedTokens added_;
    const char *transform(const std::string &chunk) const;
    void piece(const std::string &p, std::vector<int32_t> *out) const;
};

} // namespace anima
