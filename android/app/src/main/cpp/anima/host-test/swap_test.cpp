// The speed switch swap-one-piece on a computer: the engine's own pipeline.cpp with a stand-in for the NPU
// (npu_standin.cpp), which counts what is opened. host-test/swap_test.sh builds and runs it.
//   swap_test test    a new prompt opens one piece again, and every picture has the same LoRA slots as without the switch
//   swap_test bench   what is opened for the warm-up and six pictures; built with -DBASE against a pipeline.cpp from
//                     before the switch, the same for that one
// The model's files are empty ones of NovaAnime's sizes (they take no room on the disk).
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>

#include "../pipeline.h"
#include "nlohmann/json.hpp"
#include "npu_standin.h"

static int fails = 0;
#define CHECK(c, ...)                                                                                                                      \
    do {                                                                                                                                   \
        if (!(c)) {                                                                                                                        \
            fails++;                                                                                                                       \
            printf("FAIL %s:%d: ", __FILE__, __LINE__);                                                                                    \
            printf(__VA_ARGS__);                                                                                                           \
            printf("\n");                                                                                                                  \
        }                                                                                                                                  \
    } while (0)

static std::string root;

static void empty(const std::string &path, uint64_t bytes) {
    const int fd = open(path.c_str(), O_CREAT | O_WRONLY | O_TRUNC, 0644);
    if (fd < 0 || ftruncate(fd, (off_t)bytes) != 0) {
        perror(path.c_str());
        exit(1);
    }
    close(fd);
}

/** A model folder; the sizes are NovaAnime's (src/ondevice.js), or the pieces' as given. */
static std::string model(const std::string &name, uint64_t piece = 0) {
    const std::string d = root + "/" + name;
    mkdir(d.c_str(), 0755);
    empty(d + "/text.bin", 585802136);
    const uint64_t parts[4] = {1036279808, 1020862464, 1020825600, 1026936832};
    for (int k = 0; k < 4; k++) empty(d + "/part" + std::to_string(k) + ".bin", piece ? piece : parts[k]);
    empty(d + "/dec.bin", 32165888);
    empty(d + "/qwen_embed_q8.raw", 151936ull * 1024 + 151936 * 4);
    empty(d + "/t5_embed_f16.raw", 32128ull * 1024 * 2);
    return d;
}

/** A LoRA file for every slot the stand-in's pieces have, its values from `seed`. */
static std::string lora(const std::string &name, uint32_t seed) {
    const std::string path = root + "/" + name;
    const int blocks = 4 * standin.blocks, r = standin.rank;
    nlohmann::json head;
    std::vector<uint16_t> data;
    for (int b = 0; b < blocks; b++)
        for (const auto &t : standinTargets) {
            const std::string layer = "lora_unet_blocks_" + std::to_string(b) + "_" + t.layer;
            const auto add = [&](const char *end, int rows, int cols) {
                const size_t from = data.size() * 2;
                for (int i = 0; i < rows * cols; i++) data.push_back((uint16_t)(0x2000 + (seed = seed * 1664525u + 1013904223u) % 0x1000)); // 0.008 to 0.03
                head[layer + end] = {{"dtype", "F16"}, {"shape", {rows, cols}}, {"data_offsets", {from, data.size() * 2}}};
            };
            add(".lora_down.weight", r, (int)t.in);
            add(".lora_up.weight", (int)t.out, r);
        }
    const std::string h = head.dump();
    const uint64_t n = h.size();
    std::ofstream f(path, std::ios::binary);
    f.write((const char *)&n, 8);
    f << h;
    f.write((const char *)data.data(), (std::streamsize)(data.size() * 2));
    return path;
}

struct Shot {
    std::string note, opened, err;
    double gb = 0, peak = 0;
    uint64_t slots = 0;
    int runs = 0;
};

struct Engine {
    anima::Pipeline p;
    std::atomic<bool> stop{false};
    bool swap;
    Engine(const std::string &dir, bool swapOne, const std::string &cache = "") : swap(swapOne) {
        std::string err;
        CHECK(p.init(dir, "none", false, &err, cache), "init: %s", err.c_str());
    }
    Shot shot(const std::string &note, const std::string &err) {
        Shot s;
        s.note = note;
        s.err = err;
        for (const auto &o : standin.opened) s.opened += (s.opened.empty() ? "" : " ") + o;
        s.gb = (double)standin.bytes / 1e9;
        s.peak = (double)standin.peak / 1e9;
        s.slots = standin.slots;
        s.runs = standin.runs;
        return s;
    }
    Shot warm(bool slots) {
        standin.clear();
        standin.stop = &stop;
        std::string err;
        stop = false;
        p.warm(768, 768, slots, stop, &err);
        return shot("warm-up", err);
    }
    Shot picture(const std::string &note, const std::string &prompt, const std::vector<anima::LoraUse> &loras = {}, float cfg = 1, int size = 768) {
        anima::Request r;
        r.prompt = prompt;
        r.width = r.height = size;
        r.steps = 1;
        r.cfg = cfg;
        r.loras = loras;
#ifndef BASE
        r.swapOne = swap;
#endif
        standin.clear();
        standin.stop = &stop;
        stop = false;
        return shot(note, p.generate(r, nullptr, nullptr, stop).error);
    }
};

static void play(std::string Standin::*what, const std::string &file) {
    standin.failOpen = standin.failRun = standin.stopAt = "";
    standin.*what = file;
    standin.times = 1;
}

static const char *ALL = "text dec part0 part1 part2 part3";

#ifndef BASE

/** Everything that can happen between new prompts, in one engine. */
static std::vector<Shot> story(const std::string &dir, bool swap, const std::vector<anima::LoraUse> &L, const std::vector<anima::LoraUse> &other) {
    Engine e(dir, swap);
    std::vector<Shot> v;
    v.push_back(e.warm(!L.empty()));
    v.push_back(e.picture("the first prompt", "p1", L));
    v.push_back(e.picture("a new prompt", "p2", L));
    v.push_back(e.picture("the same prompt", "p2", L));
    play(&Standin::stopAt, "text");
    v.push_back(e.picture("Stop while the reader opens", "p3", L));
    v.push_back(e.picture("the same prompt after the Stop", "p3", L));
    play(&Standin::stopAt, "text");
    v.push_back(e.picture("Stop while the reader opens", "p4", L));
    v.push_back(e.picture("another prompt after the Stop", "p5", L));
    v.push_back(e.picture("what to leave out, for the first time", "p5", L, 2));
    v.push_back(e.picture("a new prompt with CFG", "p6", L, 2));
    v.push_back(e.picture("a new prompt, other LoRAs", "p7", other));
    v.push_back(e.picture("a new prompt, without LoRAs", "p8"));
    v.push_back(e.picture("a new prompt, with LoRAs again", "p9", L));
    v.push_back(e.picture("a new prompt at 512", "p10", L, 1, 512));
    v.push_back(e.picture("a new prompt at 768", "p11", L));
    return v;
}

static void same(const std::vector<Shot> &a, const std::vector<Shot> &b, const char *what) {
    CHECK(a.size() == b.size(), "%s: %zu and %zu pictures", what, a.size(), b.size());
    for (size_t i = 0; i < a.size() && i < b.size(); i++) {
        CHECK(a[i].err == b[i].err, "%s, %s: '%s' and '%s'", what, a[i].note.c_str(), a[i].err.c_str(), b[i].err.c_str());
        CHECK(a[i].slots == b[i].slots, "%s, %s: other LoRA slots", what, a[i].note.c_str());
        CHECK(a[i].runs == b[i].runs, "%s, %s: %d and %d runs", what, a[i].note.c_str(), a[i].runs, b[i].runs);
        CHECK(a[i].peak <= b[i].peak + 0.001, "%s, %s: %.2f GB open at once, %.2f without", what, a[i].note.c_str(), a[i].peak, b[i].peak);
    }
}

#define OPENS(shot, want)                                                                                                                  \
    do {                                                                                                                                   \
        const Shot s_ = (shot);                                                                                                            \
        CHECK(s_.opened == (want), "%s: opened '%s', not '%s'", s_.note.c_str(), s_.opened.c_str(), want);                                 \
    } while (0)

static void tests() {
    const std::string dir = model("nova");
    const std::vector<anima::LoraUse> A = {{lora("a.safetensors", 1), 1.f}}, B = {{lora("b.safetensors", 2), 0.7f}};
    for (const auto &L : {std::vector<anima::LoraUse>{}, A}) {
        const std::vector<Shot> on = story(dir, true, L, B), off = story(dir, false, L, B);
        same(on, off, L.empty() ? "no LoRA" : "a LoRA");
        for (const Shot &s : on) CHECK(s.err.empty() || s.err == "cancelled", "%s: %s", s.note.c_str(), s.err.c_str());
        for (const Shot &s : on) CHECK(s.peak < 4.2, "%s: %.2f GB open at once", s.note.c_str(), s.peak);
        // off: as it always was
        const char *was[] = {"dec part0 part1 part2 part3", ALL, ALL, "", "text", "dec part0 part1 part2 part3", "text", ALL, ALL, ALL, ALL, ALL, ALL, ALL, ALL};
        for (size_t i = 0; i < off.size(); i++) OPENS(off[i], was[i]);
        // on: one piece; all of them only for another size, or LoRAs instead of none
        const char *one = "text part3", *graphs = "text part0 part1 part2 part3"; // the decoder stays for the same size
        const char *now[] = {was[0], one, one, "", "text", "part3", "text", one, one, one, L.empty() ? graphs : one, graphs, L.empty() ? one : graphs, ALL, ALL};
        for (size_t i = 0; i < on.size(); i++) OPENS(on[i], now[i]);
    }

    // the reader does not open beside three pieces: everything goes, the picture is made, and it is not tried again
    {
        Engine e(dir, true), o(dir, false);
        const uint64_t want = o.picture("", "p1", A).slots;
        e.picture("", "p1", A);
        play(&Standin::failOpen, "text");
        const Shot s = e.picture("the reader does not open", "p2", A);
        OPENS(s, "text! text dec part0 part1 part2 part3");
        CHECK(s.err.empty() && s.slots == want, "the picture after it: '%s'", s.err.c_str());
        OPENS(e.picture("from then on", "p3", A), ALL);
    }
    // it opens, but has no room to run
    {
        Engine e(dir, true), o(dir, false);
        const uint64_t want = o.picture("", "p1", A).slots;
        e.picture("", "p1", A);
        play(&Standin::failRun, "text");
        const Shot s = e.picture("the reader does not run", "p2", A);
        OPENS(s, "text text dec part0 part1 part2 part3");
        CHECK(s.err.empty() && s.slots == want, "the picture after it: '%s'", s.err.c_str());
        OPENS(e.picture("from then on", "p3", A), ALL);
        // without the switch it is an error, as it was: nothing else could be let go
        o.picture("", "p1", A);
        play(&Standin::failRun, "text");
        CHECK(o.picture("", "p2", A).err == "text: no room to run (played)", "an error of the reader alone");
    }
    // the piece does not come back beside the others
    {
        Engine e(dir, true), o(dir, false);
        const uint64_t want = o.picture("", "p1", A).slots;
        e.picture("", "p1", A);
        play(&Standin::failOpen, "part3");
        const Shot s = e.picture("the piece does not open again", "p2", A);
        OPENS(s, "text part3! part0 part1 part2 part3");
        CHECK(s.err.empty() && s.slots == want, "the picture after it: '%s'", s.err.c_str());
        OPENS(e.picture("from then on", "p3", A), ALL);
    }
    // what stayed open stops working: one picture fails, not one for each new prompt from then on
    {
        Engine e(dir, true), o(dir, false);
        const uint64_t want = o.picture("", "p1", A).slots;
        e.picture("", "p1", A);
        OPENS(e.picture("before it", "p2", A), "text part3");
        standin.era++;
        const Shot s = e.picture("the open pieces are dead", "p3", A);
        OPENS(s, "text part3");
        CHECK(s.err == "part0: dead (played)", "dead pieces: '%s'", s.err.c_str());
        const Shot t = e.picture("the next new prompt", "p4", A);
        OPENS(t, ALL);
        CHECK(t.err.empty() && t.slots == want, "after dead pieces: '%s'", t.err.c_str());
        OPENS(e.picture("from then on", "p5", A), ALL);
    }
    // the same for the decoder, which stays open the longest, and for the run with what to leave out
    for (const char *file : {"dec", "part2"}) {
        Engine e(dir, true);
        e.picture("", "p1");
        e.picture("", "p2");
        play(&Standin::failRun, file);
        CHECK(!e.picture("", "p3", {}, 2).err.empty(), "%s did not fail", file);
        const Shot s = e.picture("the same prompt after the drawing failed", "p3", {}, 2);
        OPENS(s, "dec part0 part1 part2 part3");
        CHECK(s.err.empty(), "after %s failed: '%s'", file, s.err.c_str());
        OPENS(e.picture("from then on", "p4"), ALL);
    }
    // it fails before any swap: all is opened again too, but the swap is not to blame and still tried
    {
        Engine e(dir, true, root + "/cache-failed");
        play(&Standin::failRun, "part0");
        CHECK(!e.picture("", "p1", A).err.empty(), "part0 did not fail");
        OPENS(e.picture("a new prompt after it", "p2", A), ALL);
        OPENS(e.picture("a new prompt again", "p3", A), "text part3");
    }
    // switched off, or stopped, or a LoRA that cannot be read: nothing more goes than before
    {
        Engine e(dir, true), o(dir, false);
        o.picture("", "p1");
        play(&Standin::failRun, "part0");
        CHECK(!o.picture("", "p1").err.empty(), "part0 did not fail");
        OPENS(o.picture("switched off, the same prompt", "p1"), "");
        e.picture("", "p1", A);
        CHECK(!e.picture("", "p1", {{root + "/none.safetensors", 1.f}}).err.empty(), "a LoRA that is not there");
        OPENS(e.picture("a new prompt after a missing LoRA", "p2", A), "text part3");
    }
    // pieces smaller than the reader: two go; Stop between them keeps the one that is back
    {
        Engine e(model("small", 300000000), true), o(root + "/small", false);
        const uint64_t want = o.picture("", "p1", A).slots;
        e.picture("", "p1", A);
        OPENS(e.picture("two pieces", "p2", A), "text part2 part3");
        play(&Standin::stopAt, "part2");
        const Shot s = e.picture("Stop between two pieces", "p3", A);
        OPENS(s, "text part2");
        CHECK(s.err == "cancelled", "Stop between two pieces: '%s'", s.err.c_str());
        const Shot t = e.picture("the rest of them", "p3", A);
        OPENS(t, "part3");
        CHECK(t.err.empty() && t.slots == want, "after the Stop between two pieces: '%s'", t.err.c_str());
    }
    // all four are not enough: the decoder goes too, as without the switch
    {
        Engine e(model("tiny", 100000000), true);
        e.picture("", "p1");
        OPENS(e.picture("not enough room", "p2"), ALL);
    }
    // switched on and off between two pictures
    {
        Engine e(dir, true);
        e.picture("", "p1", A);
        OPENS(e.picture("on", "p2", A), "text part3");
        e.swap = false;
        OPENS(e.picture("off", "p3", A), ALL);
        e.swap = true;
        OPENS(e.picture("on again", "p4", A), "text part3");
    }
    // with the cache folder: a prompt read before opens nothing
    {
        Engine e(dir, true, root + "/cache");
        e.picture("", "p1", A);
        OPENS(e.picture("new", "p2", A), "text part3");
        OPENS(e.picture("read before", "p1", A), "");
    }
    // the engine log says what was opened, how long each took, and what stayed open
    {
        const std::string log = root + "/log";
        fflush(stderr);
        const int keep = dup(2), fd = open(log.c_str(), O_CREAT | O_WRONLY | O_TRUNC, 0644);
        dup2(fd, 2);
        close(fd);
        {
            Engine e(dir, true);
            e.picture("", "p1");
            e.picture("", "p2");
            play(&Standin::failOpen, "text");
            e.picture("", "p3");
        }
        {
            Engine e(dir, true);
            e.picture("", "p1");
            play(&Standin::failRun, "part1");
            e.picture("", "p2");
        }
        fflush(stderr);
        dup2(keep, 2);
        close(keep);
        std::ifstream f(log);
        const std::string s((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
        for (const char *want : {"anima: opened dec in ", "; open already: nothing\n", "anima: opened text in ", " ms; open already: dec, part0, part1, part2\n",
                                 "anima: opened part3 in ", "the prompt reader did not open beside a part of the drawing model (text: no room (played))", "anima: opened text FAILED after ",
                                 "anima: the drawing failed (part1: no room to run (played)): all of the drawing model is opened again for the next picture, and from now on for each new prompt\n"})
            CHECK(s.find(want) != std::string::npos, "the log has no '%s':\n%s", want, s.c_str());
    }
    if (fails) printf("swap-one-piece: %d FAILED\n", fails);
    else printf("swap-one-piece: all checks passed\n");
}
#endif

static void bench() {
    const std::string dir = model("nova");
    const std::vector<anima::LoraUse> A = {{lora("a.safetensors", 1), 1.f}};
#ifdef BASE
    const std::vector<std::pair<bool, const char *>> ways = {{false, "before the switch was built"}};
#else
    const std::vector<std::pair<bool, const char *>> ways = {{false, "switch off"}, {true, "switch on"}};
#endif
    for (const auto &w : ways)
        for (const bool withLora : {false, true}) {
            printf("\n%s, %s\n", w.second, withLora ? "a LoRA" : "no LoRA");
            const std::string cache = root + "/cache-" + std::to_string(w.first) + std::to_string(withLora);
            mkdir(cache.c_str(), 0755);
            Engine e(dir, w.first, cache);
            double all = 0, peak = 0;
            size_t files = 0;
            const auto line = [&](const Shot &s) {
                all += s.gb;
                peak = std::max(peak, s.peak);
                files += standin.opened.size();
                printf("  %-34s %5.2f GB  %-34s slots %016llx%s%s\n", s.note.c_str(), s.gb, s.opened.empty() ? "-" : s.opened.c_str(), (unsigned long long)s.slots, s.err.empty() ? "" : "  ", s.err.c_str());
            };
            const std::vector<anima::LoraUse> L = withLora ? A : std::vector<anima::LoraUse>{};
            line(e.warm(withLora));
            line(e.picture("new prompt", "a red bicycle", L));
            line(e.picture("new prompt", "a blue bicycle", L));
            line(e.picture("new prompt", "a green bicycle", L));
            line(e.picture("the same prompt", "a green bicycle", L));
            line(e.picture("a prompt read before", "a red bicycle", L));
            line(e.picture("new prompt", "a yellow bicycle", L));
            printf("  %-34s %5.2f GB in %zu files, most open at once %.2f GB\n", "all", all, files, peak);
        }
}

int main(int argc, char **argv) {
    const std::string what = argc > 1 ? argv[1] : "";
    char tmp[] = "/tmp/swap_test_XXXXXX";
    if ((what != "test" && what != "bench") || !mkdtemp(tmp)) {
        fprintf(stderr, "usage: swap_test test|bench\n");
        return 2;
    }
    root = tmp;
#ifndef BASE
    if (what == "test") tests();
#endif
    if (what == "bench") bench();
    if (system(("rm -rf '" + root + "'").c_str()) != 0) fprintf(stderr, "%s is left\n", tmp);
    return fails ? 1 : 0;
}
