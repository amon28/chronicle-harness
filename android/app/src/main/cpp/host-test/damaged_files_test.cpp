// Files the image and speech engines read that may be cut or damaged (a stopped download, a full disk, a LoRA somebody
// made by hand): thousands of broken ones, each to be refused or read, never read past its end. Built with the
// address and undefined-behaviour checkers, so such a read ends the test (scripts/test-damaged-files.sh).
#include <unistd.h>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <functional>
#include <memory>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#include "../anima/diskcache.h"
#include "../anima/lora.h"
#include "../asr_npu/front.h"

static int fails = 0;
#define CHECK(ok, ...)                                                                                                 \
    do {                                                                                                               \
        if (!(ok)) {                                                                                                   \
            if (fails++ < 20) fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__), fprintf(stderr, __VA_ARGS__), fprintf(stderr, "\n"); \
        }                                                                                                              \
    } while (0)

static std::mt19937 rnd(372); // the same broken files each time
static size_t upTo(size_t n) { return n ? rnd() % n : 0; }

static std::string slurp(const std::string &p) {
    std::ifstream f(p, std::ios::binary);
    std::stringstream s;
    s << f.rdbuf();
    return s.str();
}
static void spit(const std::string &p, const std::string &s) { std::ofstream(p, std::ios::binary | std::ios::trunc) << s; }

/** A few bytes changed, lost, doubled or made into another number, anywhere before `until`. */
static std::string broken(std::string s, size_t until) {
    static const char *const words[] = {"-1", "0", "9999999999999999999", "2147483648", "1e9", "null", "[]", "{}", "\"\"", "[1,2]", "true"};
    for (size_t k = 1 + upTo(3); k-- && until > 1;) {
        const size_t at = upTo(std::min(until, s.size()));
        switch (upTo(6)) {
        case 0: s[at] = (char)rnd(); break;
        case 1: s[at] ^= (char)(1 << upTo(8)); break;
        case 2: s.erase(at, 1 + upTo(8)); break;
        case 3: s.insert(at, s.substr(at, 1 + upTo(16))); break;
        case 4: { // the next number in the text
            size_t a = s.find_first_of("0123456789", at), b = a == std::string::npos ? a : s.find_first_not_of("0123456789", a);
            if (b != std::string::npos && a < until) s.replace(a, b - a, words[upTo(11)]);
            break;
        }
        default: s.resize(at); break;
        }
        if (s.empty()) break;
    }
    return s;
}

// ---------- a LoRA ----------

struct T {
    std::string name, dtype;
    std::vector<int> shape;
};
static std::string safetensors(const std::vector<T> &ts, std::string *header) {
    std::string h = "{\"__metadata__\":{\"ss_network_dim\":\"2\"}", data;
    for (const T &t : ts) {
        size_t n = 1;
        std::string sh;
        for (int d : t.shape) n *= (size_t)d, sh += (sh.empty() ? "" : ",") + std::to_string(d);
        const size_t from = data.size();
        for (size_t i = 0; i < n; i++) {
            const float v = (float)(i % 7) - 3.f;
            const uint16_t half = (uint16_t)(0x3c00 + i);
            if (t.dtype == "F32") data.append((const char *)&v, 4);
            else data.append((const char *)&half, 2);
        }
        h += ",\"" + t.name + "\":{\"dtype\":\"" + t.dtype + "\",\"shape\":[" + sh + "],\"data_offsets\":[" + std::to_string(from) + "," + std::to_string(data.size()) + "]}";
    }
    h += "}";
    *header = h;
    return data;
}
static std::string packed(const std::string &header, const std::string &data) {
    std::string s(8, '\0');
    for (int i = 0; i < 8; i++) s[(size_t)i] = (char)((uint64_t)header.size() >> (8 * i));
    return s + header + data;
}

static bool useLora(const std::string &path, std::string *err) {
    anima::LoraSet set;
    set.setModel(28, {});
    if (!set.load({{path, 0.8f}}, err)) return false;
    std::vector<anima::LoraSet::Job> jobs(2);
    for (size_t k = 0; k < 2; k++) {
        jobs[k].target = k ? "mlp1" : "sa_q";
        jobs[k].blocks = 28, jobs[k].in = 6, jobs[k].out = 5, jobs[k].R = 2; // the second has rank 3: made smaller
    }
    return set.fill(jobs, 1.f, err);
}

static void loras(const std::string &dir) {
    const std::string p = dir + "/x.safetensors", q = "lora_unet_blocks_0_self_attn_q_proj", m = "diffusion_model.blocks.27.mlp.layer1";
    std::string header;
    const std::string data = safetensors({{q + ".lora_down.weight", "F32", {2, 6}}, {q + ".lora_up.weight", "F16", {5, 2}}, {q + ".alpha", "F32", {}},
                                          {m + ".lora_A.weight", "BF16", {3, 6}}, {m + ".lora_B.weight", "F32", {5, 3}}}, &header);
    std::string err;
    const std::string good = packed(header, data);
    spit(p, good);
    CHECK(useLora(p, &err), "the whole one: %s", err.c_str());
    for (size_t n = 0; n < good.size(); n++) {
        spit(p, good.substr(0, n));
        CHECK(!useLora(p, &err), "cut at %zu of %zu and used", n, good.size());
    }
    // whole files, made for another model: a layer of another size
    const std::vector<std::pair<std::vector<int>, std::vector<int>>> other = {{{2, 6}, {4, 2}}, {{2, 6}, {2, 5}}, {{2, 6}, {5, 1}}, {{2, 5}, {5, 2}}, {{6, 2}, {5, 2}}, {{12}, {5, 2}}, {{2, 6}, {10}}, {{2, 6}, {5, 2, 3, 3}}};
    for (const auto &o : other) {
        std::string h;
        const std::string d = safetensors({{q + ".lora_down.weight", "F32", o.first}, {q + ".lora_up.weight", "F32", o.second}}, &h);
        spit(p, packed(h, d));
        err.clear();
        CHECK(!useLora(p, &err) && !err.empty(), "a layer of another size was used: %s", h.c_str());
    }
    int used = 0;
    const int N = 6000;
    for (int k = 0; k < N; k++) {
        // half with the header's length put right, so that the damage is met further in
        std::string h = broken(header, header.size());
        spit(p, k % 2 ? packed(h, data) : broken(good, 8 + header.size()));
        err.clear();
        if (useLora(p, &err)) used++;
        else CHECK(!err.empty(), "refused without a word");
    }
    CHECK(used > 0 && used < N, "%d of %d used: the damage does not reach the reader", used, N);
    printf("LoRAs: %d broken ones, %d still usable\n", N, used);
}

static void slotConfigs() {
    const std::string good = "{\"s\":0.5,\"nblocks\":40,\"lora_block_map\":[0,1,3,4,6,7,9,39]}";
    float s = 1;
    std::vector<int> map;
    std::string err;
    CHECK(anima::slotsConfig(good, 40, &s, &map, &err) && map.size() == 8 && s == 0.5f, "the whole one: %s", err.c_str());
    for (int k = 0; k < 6000; k++) {
        const std::string b = broken(good, good.size());
        if (!anima::slotsConfig(b, 40, &s, &map, &err)) continue;
        for (int x : map) CHECK(x >= 0 && x < 40, "block %d of 40 from %s", x, b.c_str());
    }
}

// ---------- the engine's own caches ----------

static void caches(const std::string &dir) {
    const std::string p = dir + "/prompt.ctx", stamp = "123:4.5:6", text = "a cat, größer";
    std::vector<float> ctx(48), back;
    for (size_t i = 0; i < ctx.size(); i++) ctx[i] = (float)i / 7;
    bool cut = false;
    CHECK(anima::writePromptFile(p, stamp, text, ctx, true), "written");
    const std::string good = slurp(p);
    CHECK(anima::readPromptFile(p, stamp, text, ctx.size(), &back, &cut) && back == ctx && cut, "read back");
    const size_t head = good.size() - ctx.size() * 4;
    for (size_t n = 0; n < good.size(); n++) {
        spit(p, good.substr(0, n));
        CHECK(!anima::readPromptFile(p, stamp, text, ctx.size(), &back, &cut), "a prompt cut at %zu was used", n);
    }
    spit(p, good + "x");
    CHECK(!anima::readPromptFile(p, stamp, text, ctx.size(), &back, &cut), "a prompt with more behind it");
    for (int k = 0; k < 6000; k++) {
        const std::string b = broken(good, head);
        spit(p, b);
        // a prompt read back is this text's and this model's: only the "cut" mark may be another
        if (anima::readPromptFile(p, stamp, text, ctx.size(), &back, &cut)) CHECK(back == ctx, "another prompt's numbers were used");
    }

    const std::string sp = dir + "/x.slots";
    std::vector<anima::Port> ports(3);
    std::vector<std::vector<const anima::Port *>> pieces(2);
    for (size_t i = 0; i < ports.size(); i++) {
        ports[i].name = (i ? "b_sa_q" : "a_sa_q") + std::to_string(i);
        ports[i].count = 4 * (i + 1);
        ports[i].raw.assign(8 * (i + 1), (uint8_t)i);
        pieces[i % 2].push_back(&ports[i]);
    }
    CHECK(anima::writeSlotsFile(sp, "key", 0.8f, "note", pieces), "written");
    const std::string sg = slurp(sp);
    float was = 0;
    std::string note;
    std::vector<std::vector<anima::Port>> got;
    CHECK(anima::readSlotsFile(sp, "key", &was, &note, &got) && got.size() == 2 && got[0].size() == 2 && got[0][1].raw == ports[2].raw, "slots read back");
    for (size_t n = 0; n < sg.size(); n++) {
        spit(sp, sg.substr(0, n));
        CHECK(!anima::readSlotsFile(sp, "key", &was, &note, &got), "slots cut at %zu were used", n);
    }
    for (int k = 0; k < 6000; k++) {
        spit(sp, broken(sg, sg.size()));
        if (!anima::readSlotsFile(sp, "key", &was, &note, &got)) continue;
        size_t bytes = 0;
        for (const auto &x : got)
            for (const auto &y : x) bytes += y.raw.size();
        CHECK(bytes <= sg.size() + 64 && was != 0.f, "more slots than the file holds");
    }

    // a disk that is full: no half file under the real name, no temporary one left
    if (FILE *full = fopen("/dev/full", "wb")) {
        fclose(full);
        const std::string fp = dir + "/full.ctx", tmp = fp + ".tmp";
        CHECK(symlink("/dev/full", tmp.c_str()) == 0, "link");
        CHECK(!anima::writePromptFile(fp, stamp, text, ctx, true), "said to be written on a full disk");
        CHECK(access(fp.c_str(), F_OK) != 0 && access(tmp.c_str(), F_OK) != 0, "left behind on a full disk");
    }
}

// ---------- the speech engine's vocabulary ----------

static void vocabulary(const std::string &dir) {
    const std::string p = dir + "/vocab.json";
    std::string good = "{\"\\u0120hello\":0";
    for (int i = 1; i < 1500; i++) good += ",\"w" + std::to_string(i) + "\":" + std::to_string(i);
    good += "}";
    std::string err;
    spit(p, good);
    {
        chronicle::asr_npu::Detok d;
        CHECK(d.load(p, err) && d.bytes({0, 7}) == " hellow7", "the whole one: %s", err.c_str());
        CHECK(d.bytes({-1, 1 << 30, 7}) == "w7", "a token that is not in it");
    }
    {
        // one number too big, and one below nothing: a table as long as the biggest would be 32 GB
        spit(p, good.substr(0, good.size() - 1) + ",\"far\":1000000000,\"below\":-3}");
        chronicle::asr_npu::Detok d;
        CHECK(d.load(p, err) && d.bytes({7, 1000000000, -3}) == "w7", "a far number: %s", err.c_str());
    }
    for (int k = 0; k < 300; k++) {
        spit(p, broken(good, k % 2 ? 60 : good.size()));
        chronicle::asr_npu::Detok d;
        err.clear();
        if (d.load(p, err)) d.bytes({0, 1, 1499, 151704, -5});
        else CHECK(!err.empty(), "refused without a word");
    }
}

int main() {
    char dir[] = "/tmp/damagedXXXXXX";
    if (!mkdtemp(dir)) return 1;
    loras(dir);
    slotConfigs();
    caches(dir);
    vocabulary(dir);
    std::string rm = std::string("rm -rf ") + dir;
    if (system(rm.c_str()) != 0) return 1;
    if (fails) fprintf(stderr, "%d check(s) failed\n", fails);
    else printf("damaged files: all refused or read inside their bounds\n");
    return fails ? 1 : 0;
}
