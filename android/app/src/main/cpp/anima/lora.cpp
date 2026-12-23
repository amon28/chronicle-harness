// See lora.h (decision 369).
#include "lora.h"

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <mutex>
#include <thread>

#include "nlohmann/json.hpp"
#include "qnn.h" // fromHalf

namespace anima {

// ---------- .safetensors ----------

float StTensor::at(size_t i) const {
    switch (type) {
    case F32: {
        float v;
        memcpy(&v, data + 4 * i, 4);
        return v;
    }
    case F16: {
        uint16_t h;
        memcpy(&h, data + 2 * i, 2);
        return fromHalf(h);
    }
    case BF16: {
        uint16_t h;
        memcpy(&h, data + 2 * i, 2);
        uint32_t u = (uint32_t)h << 16;
        float v;
        memcpy(&v, &u, 4);
        return v;
    }
    case F64: {
        double v;
        memcpy(&v, data + 8 * i, 8);
        return (float)v;
    }
    default:
        return 0.f;
    }
}

namespace {
size_t sizeOf(const std::string &dtype) {
    if (dtype == "F32") return 4;
    if (dtype == "F16" || dtype == "BF16") return 2;
    if (dtype == "F64") return 8;
    return 0;
}
std::string baseName(const std::string &p) { return p.substr(p.rfind('/') + 1); }
} // namespace

SafeTensors::~SafeTensors() {
    if (map_) munmap(map_, n_);
}

bool SafeTensors::open(const std::string &path, std::string *err) {
    int fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        *err = baseName(path) + " cannot be read";
        return false;
    }
    struct stat st {};
    void *m = MAP_FAILED;
    if (fstat(fd, &st) == 0 && st.st_size > 8) m = mmap(nullptr, (size_t)st.st_size, PROT_READ, MAP_PRIVATE, fd, 0);
    close(fd);
    if (m == MAP_FAILED) {
        *err = baseName(path) + " cannot be read";
        return false;
    }
    map_ = m;
    n_ = (size_t)st.st_size;
    if (!parse(static_cast<const uint8_t *>(m), n_, err)) {
        *err = baseName(path) + ": " + *err;
        return false;
    }
    return true;
}

bool SafeTensors::parse(const uint8_t *p, size_t n, std::string *err) {
    t_.clear();
    uint64_t hl = 0;
    if (n < 8) {
        *err = "not a .safetensors file";
        return false;
    }
    for (int i = 7; i >= 0; i--) hl = (hl << 8) | p[i];
    if (hl < 2 || hl > n - 8 || hl > (100u << 20)) {
        *err = "not a .safetensors file";
        return false;
    }
    nlohmann::json h = nlohmann::json::parse(p + 8, p + 8 + hl, nullptr, false);
    if (!h.is_object()) {
        *err = "not a .safetensors file (its header is not JSON)";
        return false;
    }
    const uint8_t *data = p + 8 + hl;
    const size_t avail = n - 8 - (size_t)hl;
    for (auto it = h.begin(); it != h.end(); ++it) {
        if (it.key() == "__metadata__") continue;
        const auto &v = it.value();
        if (!v.is_object() || !v.contains("dtype") || !v.contains("shape") || !v.contains("data_offsets") || !v["dtype"].is_string() ||
            !v["shape"].is_array() || !v["data_offsets"].is_array() || v["data_offsets"].size() != 2) {
            *err = "a damaged header (" + it.key() + ")";
            return false;
        }
        StTensor t;
        t.dtype = v["dtype"].get<std::string>();
        size_t count = 1;
        for (const auto &d : v["shape"]) {
            if (!d.is_number_integer() || d.get<int64_t>() < 0 || d.get<int64_t>() > (1ll << 31)) {
                *err = "a damaged header (" + it.key() + ")";
                return false;
            }
            t.shape.push_back(d.get<int64_t>());
            if (__builtin_mul_overflow(count, (size_t)d.get<int64_t>(), &count) || count > avail) {
                *err = "a damaged header (" + it.key() + ")";
                return false;
            }
        }
        const auto &o = v["data_offsets"];
        if (!o[0].is_number_unsigned() || !o[1].is_number_unsigned()) {
            *err = "a damaged header (" + it.key() + ")";
            return false;
        }
        const uint64_t b = o[0].get<uint64_t>(), e = o[1].get<uint64_t>();
        const size_t es = sizeOf(t.dtype);
        if (e < b || e > avail || (es && (count > avail / es || (e - b) != count * es))) {
            *err = "a damaged file (" + it.key() + " is not where its header says)";
            return false;
        }
        t.data = data + b;
        t.count = es ? count : 0; // a type this engine does not read: refused if a layer needs it
        t.type = t.dtype == "F32" ? StTensor::F32 : t.dtype == "F16" ? StTensor::F16 : t.dtype == "BF16" ? StTensor::BF16 : t.dtype == "F64" ? StTensor::F64 : StTensor::None;
        t_[it.key()] = std::move(t);
    }
    return true;
}

// ---------- LoRA names ----------

namespace {
// a layer's name in a block, with '.' as '_': kohya (lora_unet_blocks_N_<name>) and diffusion-pipe / PEFT
// (diffusion_model.blocks.N.<path>) both come out the same
const std::map<std::string, std::string> &targetsByName() {
    static const std::map<std::string, std::string> m = {
        {"self_attn_q_proj", "sa_q"}, {"self_attn_k_proj", "sa_k"}, {"self_attn_v_proj", "sa_v"}, {"self_attn_output_proj", "sa_o"},
        {"cross_attn_q_proj", "ca_q"}, {"cross_attn_k_proj", "ca_k"}, {"cross_attn_v_proj", "ca_v"}, {"cross_attn_output_proj", "ca_o"},
        {"mlp_layer1", "mlp1"}, {"mlp_layer2", "mlp2"},
        {"adaln_modulation_self_attn_1", "msa1"}, {"adaln_modulation_self_attn_2", "msa2"},
        {"adaln_modulation_cross_attn_1", "mca1"}, {"adaln_modulation_cross_attn_2", "mca2"},
        {"adaln_modulation_mlp_1", "mml1"}, {"adaln_modulation_mlp_2", "mml2"},
    };
    return m;
}
bool endsWith(const std::string &s, const std::string &e) { return s.size() >= e.size() && s.compare(s.size() - e.size(), e.size(), e) == 0; }
bool startsWith(const std::string &s, const std::string &p) { return s.compare(0, p.size(), p) == 0; }
} // namespace

LoraKey loraKey(const std::string &name) {
    LoraKey k;
    static const std::pair<const char *, LoraKey::Kind> suffixes[] = {
        {".lora_down.weight", LoraKey::Down}, {".lora_up.weight", LoraKey::Up}, {".lora_A.weight", LoraKey::Down},
        {".lora_B.weight", LoraKey::Up}, {".alpha", LoraKey::Alpha},
    };
    std::string stem;
    for (const auto &s : suffixes)
        if (endsWith(name, s.first)) {
            stem = name.substr(0, name.size() - strlen(s.first));
            k.kind = s.second;
            break;
        }
    if (k.kind == LoraKey::Other) return k;
    std::string rest;
    if (startsWith(stem, "lora_unet_")) rest = stem.substr(10);
    else {
        // the drawing model's own prefixes; anything else (the text model's, the prompt adapter's blocks) is not ours
        static const char *prefixes[] = {"base_model.model.", "model.", "diffusion_model.", "transformer.", "net."};
        bool more = true;
        rest = stem;
        while (more) {
            more = false;
            for (const char *p : prefixes)
                if (startsWith(rest, p)) {
                    rest = rest.substr(strlen(p));
                    more = true;
                }
        }
    }
    if (!startsWith(rest, "blocks") || rest.size() < 8 || (rest[6] != '.' && rest[6] != '_')) return LoraKey{};
    size_t i = 7, digits = 0;
    int block = 0;
    while (i < rest.size() && rest[i] >= '0' && rest[i] <= '9' && digits < 4) block = block * 10 + (rest[i++] - '0'), digits++;
    if (!digits || i >= rest.size() || (rest[i] != '.' && rest[i] != '_')) return LoraKey{};
    std::string layer = rest.substr(i + 1);
    std::replace(layer.begin(), layer.end(), '.', '_');
    auto t = targetsByName().find(layer);
    if (t == targetsByName().end()) return LoraKey{};
    k.block = block;
    k.target = t->second;
    return k;
}

bool slotWriter(const std::string &t) { return t == "sa_o" || t == "ca_o" || t == "mlp2"; }

// ---------- the set ----------

bool LoraSet::load(const std::vector<LoraUse> &uses, std::string *err) {
    for (const auto &u : uses) {
        auto f = std::make_unique<SafeTensors>();
        if (!f->open(u.path, err)) return false;
        const std::string name = baseName(u.path);
        struct Parts {
            const StTensor *down = nullptr, *up = nullptr, *alpha = nullptr;
        };
        std::map<std::pair<int, std::string>, Parts> found;
        for (const auto &kv : f->tensors()) {
            const std::string &n = kv.first;
            if (n.find("dora_scale") != std::string::npos) {
                *err = name + " is a DoRA, which this engine cannot use yet";
                return false;
            }
            if (n.find("hada_w") != std::string::npos || n.find("lokr_w") != std::string::npos) {
                *err = name + " is a LoHa or LoKr (LyCORIS), which this engine cannot use; a plain LoRA or LoCon works";
                return false;
            }
            LoraKey k = loraKey(n);
            if (k.block < 0) {
                ignored++;
                continue;
            }
            Parts &p = found[{k.block, k.target}];
            (k.kind == LoraKey::Down ? p.down : k.kind == LoraKey::Up ? p.up : p.alpha) = &kv.second;
        }
        // decision 554: a 28-block LoRA on a model grown to more blocks goes by the build's map; one made for more
        // blocks than the model has is refused (its blocks would land on the wrong layers)
        int top = -1;
        for (const auto &kv : found)
            if (kv.second.down && kv.second.up) top = std::max(top, kv.first.first);
        const bool remap = !map_.empty() && top >= 0 && top < (int)map_.size();
        if (!remap && blocks_ > 0 && top >= blocks_) {
            *err = name + " is for a model with " + std::to_string(top + 1) + "+ blocks; this model has " + std::to_string(blocks_) +
                   (blocks_ == 28 ? " (a LoRA for Anima 2.9B / JANIMA needs that model)" : "");
            return false;
        }
        mapped += remap;
        int used = 0;
        for (const auto &kv : found) {
            const Parts &p = kv.second;
            if (!p.down || !p.up) {
                ignored += (p.down ? 1 : 0) + (p.up ? 1 : 0) + (p.alpha ? 1 : 0);
                continue;
            }
            if (!p.down->count || !p.up->count || (p.alpha && !p.alpha->count)) {
                *err = name + " holds numbers in a type this engine cannot read (" + p.down->dtype + ")";
                return false;
            }
            if (p.down->shape.empty() || p.down->shape[0] < 1) {
                *err = name + " has an empty layer";
                return false;
            }
            const float r = (float)p.down->shape[0];
            const float alpha = p.alpha ? p.alpha->at(0) : r;
            used++;
            if (u.strength == 0.f) continue;
            const int block = remap ? map_[(size_t)kv.first.first] : kv.first.first;
            terms_[{block, kv.first.second}].push_back({p.down, p.up, u.strength * alpha / r});
        }
        if (!used) {
            *err = name + " has nothing for this model's drawing layers (a LoRA for another model?)";
            return false;
        }
        files_.push_back(std::move(f));
    }
    return true;
}

bool slotsConfig(const std::string &text, int blocks, float *s, std::vector<int> *map, std::string *err) {
    map->clear();
    // decision 566: 40 blocks is Anima 2.9B, and the first build of it came before its file said where Anima's 28 went:
    // every block but the 12 new ones (the owner's handoff, checked there on the weights)
    static const std::vector<int> OLD2NEW = {0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 19, 20, 22, 23, 25, 26, 28, 29, 31, 32, 34, 35, 37, 38, 39};
    if (blocks == 40) *map = OLD2NEW;
    nlohmann::json j = nlohmann::json::parse(text, nullptr, false);
    if (!j.is_object()) return true; // no file, or an unreadable one: the build's defaults, as before
    if (j.contains("s") && j["s"].is_number() && j["s"].get<double>() > 0) *s = j["s"].get<float>();
    if (j.contains("nblocks") && j["nblocks"].is_number_integer() && blocks > 0 && j["nblocks"].get<int>() != blocks) {
        map->clear();
        *err = "lora_slots.json is for a model with " + std::to_string(j["nblocks"].get<int>()) + " blocks, the pieces have " + std::to_string(blocks);
        return false;
    }
    if (!j.contains("lora_block_map")) {
        if (j.contains("nblocks")) map->clear(); // exported since 554, and without a map on purpose
        return true;
    }
    map->clear();
    const auto &m = j["lora_block_map"];
    bool ok = m.is_array() && !m.empty();
    for (size_t i = 0; ok && i < m.size(); i++) {
        ok = m[i].is_number_integer() && m[i].get<int>() >= 0 && (blocks <= 0 || m[i].get<int>() < blocks);
        if (ok) map->push_back(m[i].get<int>());
    }
    if (!ok) {
        map->clear();
        *err = "lora_slots.json's lora_block_map does not fit this model's " + std::to_string(blocks) + " blocks";
        return false;
    }
    return true;
}

int LoraSet::unused(const std::vector<std::string> &targets, int blocks) const {
    int n = 0;
    for (const auto &kv : terms_)
        if (kv.first.first >= blocks || std::find(targets.begin(), targets.end(), kv.first.second) == targets.end()) n++;
    return n;
}

namespace {
// (r, in) or (r, in, 1, 1); (out, r) or (out, r, 1, 1)
bool is2d(const std::vector<int64_t> &s, int64_t a, int64_t b) {
    if (s.size() == 2) return s[0] == a && s[1] == b;
    return s.size() == 4 && s[0] == a && s[1] == b && s[2] == 1 && s[3] == 1;
}
std::string shapeText(const std::vector<int64_t> &s) {
    std::string t;
    for (size_t i = 0; i < s.size(); i++) t += (i ? "×" : "") + std::to_string(s[i]);
    return t;
}
} // namespace

bool LoraSet::slots(const std::string &target, int first, int blocks, int in, int out, int R, float s, std::vector<float> *a, std::vector<float> *b,
                    std::string *err, const std::atomic<bool> *cancel) const {
    std::vector<Job> jobs(1);
    jobs[0].target = target;
    jobs[0].first = first;
    jobs[0].blocks = blocks;
    jobs[0].in = in;
    jobs[0].out = out;
    jobs[0].R = R;
    if (!fill(jobs, s, err, cancel)) return false;
    *a = std::move(jobs[0].a);
    *b = std::move(jobs[0].b);
    return true;
}

bool LoraSet::fill(std::vector<Job> &jobs, float s, std::string *err, const std::atomic<bool> *cancel) const {
    std::vector<std::pair<size_t, int>> work; // (job, block), the biggest layers first so the cores finish together
    for (size_t k = 0; k < jobs.size(); k++) {
        Job &J = jobs[k];
        J.a.assign((size_t)J.blocks * J.in * J.R, 0.f);
        J.b.assign((size_t)J.blocks * J.R * J.out, 0.f);
        for (int j = 0; j < J.blocks; j++)
            if (terms_.count({J.first + j, J.target})) work.push_back({k, j});
    }
    std::stable_sort(work.begin(), work.end(), [&](const std::pair<size_t, int> &x, const std::pair<size_t, int> &y) {
        return (int64_t)jobs[x.first].in * jobs[x.first].out > (int64_t)jobs[y.first].in * jobs[y.first].out;
    });
    // one block's slot; false with *why when its shapes are not the model's
    auto block = [&](Job &J, int j, std::string *why) {
        const std::string &target = J.target;
        const int first = J.first, in = J.in, out = J.out, R = J.R;
        const float div = slotWriter(target) ? s : 1.f;
        auto it = terms_.find({first + j, target});
        if (it == terms_.end()) return true;
        int total = 0;
        for (const Term &t : it->second) {
            const int64_t r = t.down->shape[0];
            if (!is2d(t.down->shape, r, in) || !is2d(t.up->shape, out, r)) {
                *why = "a LoRA's " + target + " layer of block " + std::to_string(first + j) + " is " + shapeText(t.up->shape) + " · " +
                       shapeText(t.down->shape) + ", not " + std::to_string(out) + "×r · r×" + std::to_string(in) + " (a LoRA for another model?)";
                return false;
            }
            total += (int)r;
        }
        float *A = J.a.data() + (size_t)j * in * R, *B = J.b.data() + (size_t)j * R * out;
        if (total <= R) {
            int c0 = 0;
            for (const Term &t : it->second) {
                const int r = (int)t.down->shape[0];
                const float sc = t.scale / div;
                for (int c = 0; c < r; c++) {
                    for (int i = 0; i < in; i++) A[(size_t)i * R + c0 + c] = t.down->at((size_t)c * in + i);
                    for (int o = 0; o < out; o++) B[(size_t)(c0 + c) * out + o] = t.up->at((size_t)o * r + c) * sc;
                }
                c0 += r;
            }
            return true;
        }
        // more than the slot holds: side by side, then the best rank-R form of the sum
        std::vector<double> U((size_t)out * total), D((size_t)total * in);
        int c0 = 0;
        for (const Term &t : it->second) {
            const int r = (int)t.down->shape[0];
            const double sc = (double)t.scale / div;
            for (int c = 0; c < r; c++) {
                for (int i = 0; i < in; i++) D[(size_t)(c0 + c) * in + i] = t.down->at((size_t)c * in + i);
                for (int o = 0; o < out; o++) U[(size_t)o * total + c0 + c] = t.up->at((size_t)o * r + c) * sc;
            }
            c0 += r;
        }
        reduceRank(U, D, out, in, total, R);
        for (int c = 0; c < R; c++) {
            for (int i = 0; i < in; i++) A[(size_t)i * R + c] = (float)D[(size_t)c * in + i];
            for (int o = 0; o < out; o++) B[(size_t)c * out + o] = (float)U[(size_t)o * R + c];
        }
        reduced++;
        return true;
    };
    // the layers are independent: a reduction to R is tens of ms a layer, so they share all the phone's cores
    std::atomic<size_t> next{0};
    std::atomic<bool> failed{false};
    std::mutex m;
    std::string why;
    auto worker = [&] {
        for (size_t w; !failed && (w = next++) < work.size();) {
            std::string e;
            if (cancel && *cancel) e = "cancelled";
            else if (block(jobs[work[w].first], work[w].second, &e)) continue;
            std::lock_guard<std::mutex> g(m);
            if (!failed.exchange(true)) why = e;
        }
    };
    const unsigned hw = std::thread::hardware_concurrency();
    const int n = (int)std::max<size_t>(1, std::min<size_t>({work.size(), 8, hw ? hw : 1}));
    std::vector<std::thread> pool;
    for (int k = 1; k < n; k++) pool.emplace_back(worker);
    worker();
    for (auto &t : pool) t.join();
    if (failed) {
        *err = why;
        return false;
    }
    return true;
}

// ---------- rank reduction ----------
//
// The best rank-R form of up · down (out × r · r × in) comes from the SVD of the product. Neither side is ever made
// orthonormal at full length: each is summed into its small Gram matrix (upᵀ·up and down·downᵀ, r × r), a pivoted
// Cholesky of which gives the same r × r triangle a QR would (up = Qu·Ru with Qu = up·Ru⁻¹ on the pivots), the r × r
// middle Ru·Rdᵀ is split by a one-sided Jacobi SVD, and the R strongest parts are rebuilt as up·Tu and Td·down. Each
// pass over the long sides runs along their rows in memory order: about a third of the work of Gram–Schmidt twice.
// Directions a side does not really have (a Gram pivot below 1e-12 of its largest: under 1e-6 in size) are dropped;
// they add nothing a slot in fp16 could hold.

namespace {
// Π·G·Πᵀ ≈ L·Lᵀ for a symmetric positive semi-definite G (n × n, row-major, taken by value); L is n × k row-major
// (rows in pivot order), piv[t] the row of G of the t-th pivot. → k, the pivots above the tolerance.
int pivotedCholesky(std::vector<double> G, int n, std::vector<int> &piv, std::vector<double> &L) {
    piv.resize((size_t)n);
    for (int i = 0; i < n; i++) piv[(size_t)i] = i;
    L.assign((size_t)n * n, 0.0);
    double top = 0;
    for (int i = 0; i < n; i++) top = std::max(top, G[(size_t)i * n + i]);
    const double tol = 1e-12 * top;
    int k = 0;
    for (; k < n; k++) {
        int p = k;
        for (int i = k + 1; i < n; i++)
            if (G[(size_t)i * n + i] > G[(size_t)p * n + p]) p = i;
        if (!(G[(size_t)p * n + p] > tol)) break;
        if (p != k) {
            for (int j = 0; j < n; j++) std::swap(G[(size_t)k * n + j], G[(size_t)p * n + j]);
            for (int i = 0; i < n; i++) std::swap(G[(size_t)i * n + k], G[(size_t)i * n + p]);
            for (int j = 0; j < k; j++) std::swap(L[(size_t)k * n + j], L[(size_t)p * n + j]);
            std::swap(piv[(size_t)k], piv[(size_t)p]);
        }
        const double d = std::sqrt(G[(size_t)k * n + k]);
        L[(size_t)k * n + k] = d;
        for (int i = k + 1; i < n; i++) L[(size_t)i * n + k] = G[(size_t)i * n + k] / d;
        for (int i = k + 1; i < n; i++) {
            const double li = L[(size_t)i * n + k];
            if (li == 0.0) continue;
            for (int j = k + 1; j <= i; j++) G[(size_t)i * n + j] -= li * L[(size_t)j * n + k];
            for (int j = k + 1; j < i; j++) G[(size_t)j * n + i] = G[(size_t)i * n + j];
        }
    }
    return k;
}

// x = L11⁻ᵀ · y for the leading k × k (lower) triangle of L (n × n storage): back substitution with L11ᵀ.
void solveUpper(const std::vector<double> &L, int n, int k, const double *y, double *x) {
    for (int t = k - 1; t >= 0; t--) {
        double v = y[t];
        for (int u = t + 1; u < k; u++) v -= L[(size_t)u * n + t] * x[u];
        x[t] = v / L[(size_t)t * n + t];
    }
}
} // namespace

void reduceRank(std::vector<double> &up, std::vector<double> &down, int out, int in, int r, int R) {
    if (r <= R) return;
    const size_t n = (size_t)r;
    // the Gram matrices, along the rows of each side
    std::vector<double> gu(n * n, 0.0), gd(n * n, 0.0);
    for (int o = 0; o < out; o++) {
        const double *row = up.data() + (size_t)o * n;
        for (size_t i = 0; i < n; i++) {
            const double x = row[i];
            if (x == 0.0) continue;
            double *g = gu.data() + i * n;
            for (size_t j = i; j < n; j++) g[j] += x * row[j];
        }
    }
    for (size_t i = 0; i < n; i++) {
        const double *di = down.data() + i * (size_t)in;
        for (size_t j = i; j < n; j++) {
            const double *dj = down.data() + j * (size_t)in;
            double s = 0;
            for (int x = 0; x < in; x++) s += di[x] * dj[x];
            gd[i * n + j] = s;
        }
    }
    for (size_t i = 0; i < n; i++)
        for (size_t j = 0; j < i; j++) gu[i * n + j] = gu[j * n + i], gd[i * n + j] = gd[j * n + i];
    std::vector<int> pu, pd;
    std::vector<double> lu, ld;
    const int ku = pivotedCholesky(gu, r, pu, lu), kd = pivotedCholesky(gd, r, pd, ld);
    std::vector<double> nu((size_t)out * R, 0.0), nd((size_t)R * in, 0.0);
    if (ku == 0 || kd == 0) {
        up = std::move(nu);
        down = std::move(nd);
        return;
    }
    // Ru (ku × r) column c = row pos_u[c] of Lu; the middle M = Ru·Rdᵀ (ku × kd), kept as its kd columns
    std::vector<int> posU(n), posD(n);
    for (int t = 0; t < r; t++) posU[(size_t)pu[(size_t)t]] = t, posD[(size_t)pd[(size_t)t]] = t;
    std::vector<double> A((size_t)kd * ku, 0.0), V((size_t)kd * kd, 0.0); // A[j] = column j of M; V kd × kd by rows
    for (int c = 0; c < r; c++) {
        const double *ru = lu.data() + (size_t)posU[(size_t)c] * n, *rd = ld.data() + (size_t)posD[(size_t)c] * n;
        for (int j = 0; j < kd; j++) {
            const double y = rd[j];
            if (y == 0.0) continue;
            double *col = A.data() + (size_t)j * ku;
            for (int a = 0; a < ku; a++) col[a] += ru[a] * y;
        }
    }
    for (int j = 0; j < kd; j++) V[(size_t)j * kd + j] = 1.0;
    // one-sided Jacobi: M·V = A with orthogonal columns, so M = Σ a_j v_jᵀ (column norms kept up to date)
    std::vector<double> nrm((size_t)kd);
    auto dotk = [](const double *x, const double *y, int m) {
        double s = 0;
        for (int i = 0; i < m; i++) s += x[i] * y[i];
        return s;
    };
    for (int j = 0; j < kd; j++) nrm[(size_t)j] = dotk(A.data() + (size_t)j * ku, A.data() + (size_t)j * ku, ku);
    for (int sweep = 0; sweep < 60; sweep++) {
        bool moved = false;
        for (int p = 0; p < kd - 1; p++)
            for (int q = p + 1; q < kd; q++) {
                double *ap = A.data() + (size_t)p * ku, *aq = A.data() + (size_t)q * ku;
                const double al = nrm[(size_t)p], be = nrm[(size_t)q], ga = dotk(ap, aq, ku);
                if (ga == 0.0 || std::fabs(ga) <= 1e-15 * std::sqrt(al * be)) continue;
                moved = true;
                const double zeta = (be - al) / (2.0 * ga);
                const double t = (zeta >= 0 ? 1.0 : -1.0) / (std::fabs(zeta) + std::sqrt(1.0 + zeta * zeta));
                const double c = 1.0 / std::sqrt(1.0 + t * t), s = c * t;
                for (int k = 0; k < ku; k++) {
                    const double x = ap[k], y = aq[k];
                    ap[k] = c * x - s * y;
                    aq[k] = s * x + c * y;
                }
                double *vp = V.data() + (size_t)p * kd, *vq = V.data() + (size_t)q * kd;
                for (int k = 0; k < kd; k++) {
                    const double x = vp[k], y = vq[k];
                    vp[k] = c * x - s * y;
                    vq[k] = s * x + c * y;
                }
                nrm[(size_t)p] = al - t * ga;
                nrm[(size_t)q] = be + t * ga;
            }
        if (!moved) break;
    }
    // exact norms for the order (the kept-up-to-date ones drift a little)
    std::vector<int> order((size_t)kd);
    for (int j = 0; j < kd; j++) order[(size_t)j] = j, nrm[(size_t)j] = dotk(A.data() + (size_t)j * ku, A.data() + (size_t)j * ku, ku);
    std::stable_sort(order.begin(), order.end(), [&](int x, int y) { return nrm[(size_t)x] > nrm[(size_t)y]; });
    // the R strongest: up·Tu and Td·down, Tu (r × R) and Td (R × r) on the pivots
    const int keep = std::min(R, kd);
    std::vector<double> tu(n * R, 0.0), td((size_t)R * n, 0.0), x((size_t)std::max(ku, kd));
    for (int c = 0; c < keep; c++) {
        const int j = order[(size_t)c];
        solveUpper(lu, r, ku, A.data() + (size_t)j * ku, x.data()); // Qu·a_j = up_pivots · Lu11⁻ᵀ · a_j
        for (int t = 0; t < ku; t++) tu[(size_t)pu[(size_t)t] * R + c] = x[(size_t)t];
        solveUpper(ld, r, kd, V.data() + (size_t)j * kd, x.data()); // (Qd·v_j)ᵀ = (down_pivotsᵀ · Ld11⁻ᵀ · v_j)ᵀ
        for (int t = 0; t < kd; t++) td[(size_t)c * n + pd[(size_t)t]] = x[(size_t)t];
    }
    for (int o = 0; o < out; o++) {
        const double *row = up.data() + (size_t)o * n;
        double *dst = nu.data() + (size_t)o * R;
        for (size_t i = 0; i < n; i++) {
            const double v = row[i];
            if (v == 0.0) continue;
            const double *ti = tu.data() + i * R;
            for (int c = 0; c < R; c++) dst[c] += v * ti[c];
        }
    }
    for (int c = 0; c < R; c++) {
        double *dst = nd.data() + (size_t)c * in;
        for (size_t i = 0; i < n; i++) {
            const double w = td[(size_t)c * n + i];
            if (w == 0.0) continue;
            const double *src = down.data() + i * (size_t)in;
            for (int xx = 0; xx < in; xx++) dst[xx] += w * src[xx];
        }
    }
    up = std::move(nu);
    down = std::move(nd);
}

} // namespace anima
