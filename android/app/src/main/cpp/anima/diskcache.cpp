// Decision 372: see diskcache.h.
#include "diskcache.h"

#include <dirent.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/time.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstring>
#include <ctime>

namespace anima {

uint64_t fnv64(const std::string &s, uint64_t h) {
    for (unsigned char c : s) {
        h ^= c;
        h *= 1099511628211ull;
    }
    return h;
}

std::string hex64(uint64_t v) {
    char b[17];
    snprintf(b, sizeof b, "%016llx", (unsigned long long)v);
    return b;
}

std::string fileStamp(const std::string &path) {
    struct stat st {};
    if (stat(path.c_str(), &st) != 0) return "";
    return std::to_string((long long)st.st_size) + ":" + std::to_string((long long)st.st_mtim.tv_sec) + "." + std::to_string((long long)st.st_mtim.tv_nsec) + ":" + std::to_string((unsigned long long)st.st_ino); // a retrained LoRA of the same size, saved the same second (review)
}

bool makeDirs(const std::string &dir) {
    std::string at;
    for (size_t i = 0; i <= dir.size(); i++) {
        if (i == dir.size() || dir[i] == '/') {
            if (!at.empty() && mkdir(at.c_str(), 0700) != 0 && errno != EEXIST) return false;
        }
        if (i < dir.size()) at += dir[i];
    }
    struct stat st {};
    return stat(dir.c_str(), &st) == 0 && S_ISDIR(st.st_mode);
}

void evictOld(const std::string &dir, const std::string &ext, size_t keep) {
    DIR *d = opendir(dir.c_str());
    if (!d) return;
    std::vector<std::pair<long long, std::string>> files;
    while (dirent *e = readdir(d)) {
        const std::string n = e->d_name;
        const std::string p = dir + "/" + n;
        struct stat st {};
        if (stat(p.c_str(), &st) != 0 || !S_ISREG(st.st_mode)) continue;
        // a temporary file of a write that did not finish (the engine was stopped): over an hour old
        if (n.size() > 4 && n.compare(n.size() - 4, 4, ".tmp") == 0) {
            if (time(nullptr) - st.st_mtime > 3600) unlink(p.c_str());
            continue;
        }
        if (n.size() > ext.size() && n.compare(n.size() - ext.size(), ext.size(), ext) == 0) files.push_back({(long long)st.st_mtime, p});
    }
    closedir(d);
    std::sort(files.begin(), files.end(), [](const auto &a, const auto &b) { return a.first > b.first; });
    for (size_t i = keep; i < files.size(); i++) unlink(files[i].second.c_str());
}

void touchFile(const std::string &path) { utimes(path.c_str(), nullptr); }

uint64_t freeBytes(const std::string &dir) {
    struct statvfs s {};
    if (statvfs(dir.c_str(), &s) != 0) return 0;
    return (uint64_t)s.f_bavail * s.f_frsize;
}

CacheWriter::CacheWriter(const std::string &path) : path_(path) {
    f_ = fopen((path + ".tmp").c_str(), "wb");
    ok_ = f_ != nullptr;
}

CacheWriter::~CacheWriter() {
    if (f_) {
        fclose(f_);
        unlink((path_ + ".tmp").c_str());
    }
}

void CacheWriter::put(const void *p, size_t n) {
    if (ok_ && n && fwrite(p, 1, n, f_) != n) ok_ = false;
}

bool CacheWriter::finish() {
    if (!f_) return false;
    // on the disk before the rename (review): a power loss never leaves a whole-length file with missing content
    const bool flushed = fflush(f_) == 0 && fsync(fileno(f_)) == 0;
    fclose(f_);
    f_ = nullptr;
    const std::string tmp = path_ + ".tmp";
    if (!ok_ || !flushed || rename(tmp.c_str(), path_.c_str()) != 0) {
        unlink(tmp.c_str());
        return false;
    }
    return true;
}

CacheReader::CacheReader(const std::string &path) {
    f_ = fopen(path.c_str(), "rb");
    struct stat st {};
    if (f_ && fstat(fileno(f_), &st) == 0) {
        left_ = (uint64_t)st.st_size;
        ok_ = true;
    }
}

CacheReader::~CacheReader() {
    if (f_) fclose(f_);
}

void CacheReader::get(void *p, size_t n) {
    if (!ok_ || n > left_ || fread(p, 1, n, f_) != n) {
        ok_ = false;
        memset(p, 0, n);
        return;
    }
    left_ -= n;
}

std::string CacheReader::str(size_t max) {
    const uint32_t n = u32();
    if (!ok_ || n > max || n > left_) {
        ok_ = false;
        return "";
    }
    std::string s(n, '\0');
    get(&s[0], n);
    return ok_ ? s : "";
}

bool CacheReader::bytes(size_t n, std::vector<uint8_t> *out) {
    if (!ok_ || n > left_) {
        ok_ = false;
        return false;
    }
    out->resize(n);
    get(out->data(), n);
    return ok_;
}

namespace {
const char PROMPT_MAGIC[8] = {'A', 'C', 'T', 'X', '0', '0', '0', '1'};
const char SLOTS_MAGIC[8] = {'A', 'S', 'L', 'T', '0', '0', '0', '2'}; // 2: a 40-block build's LoRAs placed otherwise (decision 566)
} // namespace

bool writePromptFile(const std::string &path, const std::string &stamp, const std::string &text, const std::vector<float> &ctx, bool cut) {
    if (text.size() > (1u << 20) || stamp.size() > (1u << 16)) return false;
    CacheWriter w(path);
    w.put(PROMPT_MAGIC, 8);
    w.str(stamp);
    w.str(text);
    w.u32(cut ? 1 : 0);
    w.u64(ctx.size());
    w.put(ctx.data(), ctx.size() * sizeof(float));
    return w.finish();
}

bool readPromptFile(const std::string &path, const std::string &stamp, const std::string &text, size_t count, std::vector<float> *ctx, bool *cut) {
    CacheReader r(path);
    if (!r.ok()) return false;
    char magic[8];
    r.get(magic, 8);
    if (!r.ok() || memcmp(magic, PROMPT_MAGIC, 8) != 0) return false;
    // the stamp and the whole text, not only their hash: another prompt or another model never matches
    if (r.str(1 << 16) != stamp || !r.ok() || r.str(1 << 20) != text || !r.ok()) return false;
    const uint32_t c = r.u32();
    const uint64_t n = r.u64();
    if (!r.ok() || n != count || r.left() != n * sizeof(float)) return false;
    std::vector<float> v((size_t)n);
    r.get(v.data(), (size_t)n * sizeof(float));
    if (!r.ok()) return false;
    for (float x : v)
        if (!std::isfinite(x)) return false;
    *ctx = std::move(v);
    *cut = c != 0;
    return true;
}

bool writeSlotsFile(const std::string &path, const std::string &key, float strength, const std::string &note, const std::vector<std::vector<const Port *>> &pieces) {
    CacheWriter w(path);
    w.put(SLOTS_MAGIC, 8);
    w.str(key);
    w.f32(strength);
    w.str(note);
    w.u32((uint32_t)pieces.size());
    for (const auto &piece : pieces) {
        w.u32((uint32_t)piece.size());
        for (const Port *p : piece) {
            w.str(p->name);
            w.i32(p->dataType);
            w.f32(p->scale);
            w.i32(p->offset);
            w.u64(p->count);
            w.u64(p->raw.size());
            w.put(p->raw.data(), p->raw.size());
        }
    }
    return w.finish();
}

bool readSlotsFile(const std::string &path, const std::string &key, float *strength, std::string *note, std::vector<std::vector<Port>> *pieces) {
    CacheReader r(path);
    if (!r.ok()) return false;
    char magic[8];
    r.get(magic, 8);
    if (!r.ok() || memcmp(magic, SLOTS_MAGIC, 8) != 0 || r.str(1 << 20) != key || !r.ok()) return false;
    const float was = r.f32();
    const std::string n = r.str(4096);
    const uint32_t count = r.u32();
    if (!r.ok() || count > 16 || !std::isfinite(was) || was == 0.f) return false; // 0: never written (it scales by new ÷ was)
    std::vector<std::vector<Port>> out(count);
    for (auto &piece : out) {
        const uint32_t ports = r.u32();
        if (!r.ok() || ports > 4096) return false;
        for (uint32_t i = 0; i < ports; i++) {
            Port p;
            p.name = r.str(256);
            p.dataType = r.i32();
            p.scale = r.f32();
            p.offset = r.i32();
            p.count = (size_t)r.u64();
            const uint64_t bytes = r.u64();
            if (!r.ok() || bytes > r.left() || !r.bytes((size_t)bytes, &p.raw)) return false;
            piece.push_back(std::move(p));
        }
    }
    if (r.left() != 0) return false; // more than was written: not this format
    *strength = was;
    *note = n;
    *pieces = std::move(out);
    return true;
}

} // namespace anima
