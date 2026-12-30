#include "npu_standin.h"

#include <sys/stat.h>

#include <algorithm>
#include <cstring>

#include "../qnn.h"
#include "../tokenize.h"

Standin standin;
const std::vector<StandinTarget> standinTargets = {
    {"sa_q", 2048, 2048, "self_attn_q_proj"}, {"sa_o", 2048, 2048, "self_attn_output_proj"}, {"ca_k", 1024, 2048, "cross_attn_k_proj"},
    {"mlp1", 2048, 8192, "mlp_layer1"},       {"mlp2", 8192, 2048, "mlp_layer2"},
};

namespace anima {

namespace {

constexpr int FLOAT = 32, HALF = 16; // any two numbers: the pipeline only hands them on

struct Opened {
    std::string name;
    uint64_t bytes;
    int era;
};

std::string stemOf(const std::string &path) {
    const size_t at = path.rfind('/') + 1;
    return path.substr(at, path.rfind('.') - at);
}

Port port(const std::string &name, std::vector<uint32_t> dims, int type) {
    Port p;
    p.name = name;
    p.count = 1;
    for (uint32_t d : dims) p.count *= d;
    p.dims = std::move(dims);
    p.dataType = type;
    return p;
}

bool isSlot(const std::string &n) { return n.compare(0, 2, "a_") == 0 || n.compare(0, 2, "b_") == 0; }

bool played(const std::string &what, const std::string &name) {
    if (what != name || standin.times <= 0) return false;
    standin.times--;
    return true;
}

} // namespace

RunStats &runStats() {
    static RunStats s;
    return s;
}

uint16_t toHalf(float f) {
    _Float16 h = (_Float16)f;
    uint16_t u;
    memcpy(&u, &h, 2);
    return u;
}
float fromHalf(uint16_t u) {
    _Float16 h;
    memcpy(&h, &u, 2);
    return (float)h;
}

struct Runtime::Impl {};
Runtime::Runtime() {}
Runtime::~Runtime() {}
bool Runtime::open(const std::string &, std::string *) { return true; }
void Runtime::burst(bool) {}

std::vector<std::string> Graph::names(Runtime &, const std::string &, std::string *) { return {"s768x768", "l768x768", "s512x512", "l512x512"}; }

bool Graph::load(Runtime &rt, const std::string &path, const std::string &graph, std::string *err) {
    release();
    rt_ = &rt;
    const std::string f = stemOf(path);
    if (played(standin.stopAt, f)) *standin.stop = true;
    if (played(standin.failOpen, f)) {
        standin.opened.push_back(f + "!");
        *err = f + ": no room (played)";
        return false;
    }
    struct stat st {};
    if (stat(path.c_str(), &st) != 0) {
        *err = f + " is missing";
        return false;
    }
    standin.opened.push_back(f);
    standin.bytes += (uint64_t)st.st_size;
    standin.open += (uint64_t)st.st_size;
    standin.peak = std::max(standin.peak, standin.open);
    ctx_ = graph_ = new Opened{f, (uint64_t)st.st_size, standin.era};
    if (f == "text") {
        for (const char *n : {"qwen_emb", "t5_emb"}) in_.push_back(port(n, {256, 1024}, FLOAT));
        for (const char *n : {"src_bias", "tgt_bias", "keep"}) in_.push_back(port(n, {256}, FLOAT));
        out_ = {port("ctx", {256, 1024}, FLOAT)};
        return true;
    }
    uint32_t w = 0, h = 0;
    sscanf(graph.c_str() + 1, "%ux%u", &w, &h);
    if (f == "dec") {
        in_ = {port("lat", {1, 16, h / 8, w / 8}, FLOAT)};
        out_ = {port("rgb", {1, 3, h, w}, FLOAT)};
        return true;
    }
    const uint32_t L = (h / 16) * (w / 16);
    const bool first = f == "part0", last = f == "part3";
    in_ = {first ? port("x", {L, 68}, FLOAT) : port("x", {L, 2048}, HALF), port("emb", {2048}, first ? FLOAT : HALF)};
    if (!first) in_.push_back(port("lora", {6144}, HALF));
    in_.push_back(port("ctx", {256, 1024}, HALF));
    in_.push_back(port("cemb", {L, 32}, HALF));
    in_.push_back(port("st", {1}, FLOAT));
    out_ = {last ? port("out", {L, 64}, FLOAT) : port("x_out", {L, 2048}, HALF)};
    if (first) {
        out_.push_back(port("emb_out", {2048}, HALF));
        out_.push_back(port("lora_out", {6144}, HALF));
    }
    if (graph[0] == 'l')
        for (const auto &t : standinTargets) {
            in_.push_back(port(std::string("a_") + t.name, {(uint32_t)standin.blocks, t.in, (uint32_t)standin.rank}, HALF));
            in_.push_back(port(std::string("b_") + t.name, {(uint32_t)standin.blocks, (uint32_t)standin.rank, t.out}, HALF));
        }
    return true;
}

void Graph::release() {
    if (ctx_) {
        standin.open -= static_cast<Opened *>(ctx_)->bytes;
        delete static_cast<Opened *>(ctx_);
    }
    ctx_ = graph_ = nullptr;
    in_.clear();
    out_.clear();
}

bool Graph::run(const std::map<std::string, In> &in, const std::map<std::string, Out> &out, std::string *err) {
    if (!ctx_) {
        *err = "a run of what is not open";
        return false;
    }
    const std::string &f = static_cast<Opened *>(ctx_)->name;
    if (played(standin.failRun, f)) {
        *err = f + ": no room to run (played)";
        return false;
    }
    if (static_cast<Opened *>(ctx_)->era != standin.era) {
        *err = f + ": dead (played)";
        return false;
    }
    for (const auto &p : in_) {
        if (!p.fixed && !in.count(p.name)) {
            *err = "no input " + p.name; // as the real one: a slot that was not filled is an error
            return false;
        }
        if (!isSlot(p.name)) continue;
        for (uint8_t b : p.raw) standin.slots = (standin.slots ^ b) * 1099511628211ull;
    }
    for (const auto &o : out_) {
        const auto it = out.find(o.name);
        if (it == out.end()) continue;
        if (it->second.f) std::fill(it->second.f->begin(), it->second.f->end(), 0.1f);
        else {
            it->second.b->b.assign(o.count * 2, 0);
            it->second.b->count = o.count;
            it->second.b->dataType = o.dataType;
        }
    }
    standin.runs++;
    return true;
}

bool Graph::packInput(const std::string &name, const std::vector<float> &, Bytes *o) const {
    for (const auto &p : in_)
        if (p.name == name) {
            o->count = p.count;
            o->dataType = p.dataType;
            o->b.assign(p.count * 2, 0);
            return true;
        }
    return false;
}

bool Graph::setFixed(const std::string &name, const std::vector<float> &v, std::string *err) {
    for (auto &p : in_)
        if (p.name == name && p.count == v.size()) {
            p.raw.resize(p.count * 2);
            for (size_t i = 0; i < p.count; i++) {
                const uint16_t h = toHalf(v[i]);
                memcpy(p.raw.data() + 2 * i, &h, 2);
            }
            p.fixed = true;
            return true;
        }
    *err = "no input " + name + " of that size";
    return false;
}

bool Graph::setFixedBytes(const std::string &name, int type, float, int32_t, size_t count, std::vector<uint8_t> &&bytes) {
    for (auto &p : in_)
        if (p.name == name) {
            if (p.dataType != type || p.count != count || bytes.size() != count * 2) return false;
            p.raw = std::move(bytes);
            p.fixed = true;
            return true;
        }
    return false;
}

bool Graph::scaleFixed(const std::string &prefix, float f) {
    for (auto &p : in_)
        if (p.fixed && p.name.compare(0, prefix.size(), prefix) == 0)
            for (size_t i = 0; i < p.count; i++) {
                uint16_t h;
                memcpy(&h, p.raw.data() + 2 * i, 2);
                h = toHalf(fromHalf(h) * f);
                memcpy(p.raw.data() + 2 * i, &h, 2);
            }
    return true;
}

std::vector<const Port *> Graph::fixedInputs() const {
    std::vector<const Port *> v;
    for (const auto &p : in_)
        if (p.fixed) v.push_back(&p);
    return v;
}

// a token a byte: what the words are does not matter here
struct T5Tokenizer::Trie {};
bool QwenTokenizer::load(const std::string &, std::string *) { return true; }
std::vector<int32_t> QwenTokenizer::encode(const std::string &s) const { return std::vector<int32_t>(s.begin(), s.end()); }
bool T5Tokenizer::load(const std::string &, std::string *) { return true; }
std::vector<int32_t> T5Tokenizer::encode(const std::string &s) const {
    std::vector<int32_t> v(s.begin(), s.end());
    v.push_back(1);
    return v;
}

} // namespace anima
