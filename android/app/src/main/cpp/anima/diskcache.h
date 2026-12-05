// Decision 372: small helpers for the engine's caches in the app's cache folder (prompts read by the text model, LoRA
// slots filled): names from a hash, stamps of the files a cached thing came from, at most so many kept, and files
// written whole (to a temporary name, then renamed) and read back with every length checked.
#pragma once
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

#include "qnn.h" // Port

namespace anima {

/**
 * Part of every cache key (decision 372 review): the folder outlives app updates, so a change to the tokenizers, the
 * text model's use or the slot fill bumps this and old files are never matched.
 */
constexpr const char *CACHE_VERSION = "372";
/** How many are kept, the most recently used: prompts (1 MB each) and LoRA slot sets (a few hundred MB each). */
constexpr size_t KEEP_PROMPTS = 32, KEEP_SLOTS = 3;

uint64_t fnv64(const std::string &s, uint64_t h = 1469598103934665603ull);
std::string hex64(uint64_t v);
/** "size:mtime" of a file, "" when there is none: a cached thing is used only while its sources are unchanged. */
std::string fileStamp(const std::string &path);
bool makeDirs(const std::string &dir);
/** Keeps the `keep` newest files ending in ext (by modification time), deleting the rest and stray temporary files. */
void evictOld(const std::string &dir, const std::string &ext, size_t keep);
/** Marks a file as just used (its modification time), so evictOld keeps it. */
void touchFile(const std::string &path);
/** Free bytes on the file system of dir (0 when unknown). */
uint64_t freeBytes(const std::string &dir);

/** Writes a cache file to path + ".tmp", renamed to path by finish() when everything was written. */
class CacheWriter {
  public:
    explicit CacheWriter(const std::string &path);
    ~CacheWriter();
    void u32(uint32_t v) { put(&v, 4); }
    void i32(int32_t v) { put(&v, 4); }
    void u64(uint64_t v) { put(&v, 8); }
    void f32(float v) { put(&v, 4); }
    void str(const std::string &s) {
        u32((uint32_t)s.size());
        put(s.data(), s.size());
    }
    void put(const void *p, size_t n);
    bool finish();

  private:
    std::string path_;
    FILE *f_ = nullptr;
    bool ok_ = false;
};

/** Reads a cache file; any read past its end (or a length over max) fails, and ok() stays false from then on. */
class CacheReader {
  public:
    explicit CacheReader(const std::string &path);
    ~CacheReader();
    bool ok() const { return ok_; }
    uint32_t u32() { uint32_t v = 0; get(&v, 4); return v; }
    int32_t i32() { int32_t v = 0; get(&v, 4); return v; }
    uint64_t u64() { uint64_t v = 0; get(&v, 8); return v; }
    float f32() { float v = 0; get(&v, 4); return v; }
    std::string str(size_t max = 1 << 16);
    /** n bytes into out (n checked against what is left in the file). */
    bool bytes(size_t n, std::vector<uint8_t> *out);
    void get(void *p, size_t n);
    uint64_t left() const { return left_; }

  private:
    FILE *f_ = nullptr;
    uint64_t left_ = 0;
    bool ok_ = false;
};

/**
 * A prompt's context as the text model made it, with the stamp of the files it came from and the whole text: read back
 * only when both are the same and it has `count` finite values.
 */
bool writePromptFile(const std::string &path, const std::string &stamp, const std::string &text, const std::vector<float> &ctx, bool cut);
bool readPromptFile(const std::string &path, const std::string &stamp, const std::string &text, size_t count, std::vector<float> *ctx, bool *cut);

/**
 * A LoRA set's filled slots: each piece's fixed inputs as they are packed, under the key they were made for, with the
 * strength they were made at (one LoRA alone) and the note said under the picture.
 */
bool writeSlotsFile(const std::string &path, const std::string &key, float strength, const std::string &note, const std::vector<std::vector<const Port *>> &pieces);
bool readSlotsFile(const std::string &path, const std::string &key, float *strength, std::string *note, std::vector<std::vector<Port>> *pieces);

} // namespace anima
