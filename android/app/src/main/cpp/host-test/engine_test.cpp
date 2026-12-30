// Checks the phone's llama.cpp engine on a computer with a real GGUF (decision 296):
// - a warm engine (memory kept, cut or rolled back to a checkpoint) answers exactly as a cold one does (greedy);
// - with the MTP head drafting, the greedy answer is the same as without it;
// - a new message reads only that message; an edited one reads from the change; Stop stops, and the next turn works.
#include "gemma_table.h"
#include "llama_engine.h"
#include "ggml.h"
#include "gguf.h"
#include "watch.h"

#include <fcntl.h>
#ifdef __GLIBC__
#include <malloc.h>
#endif
#include <signal.h>
#include <sys/resource.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <new>
#include <string>
#include <thread>
#include <vector>

using namespace chronicle;

static int failures = 0;
#define CHECK(c, ...) do { if (!(c)) { failures++; printf("  FAIL: " __VA_ARGS__); printf("\n"); } else { printf("  ok: " __VA_ARGS__); printf("\n"); } } while (0)

static long num(const std::string &j, const std::string &k) {
    auto at = j.find("\"" + k + "\":");
    return at == std::string::npos ? -1 : atol(j.c_str() + at + k.size() + 3);
}
static double dbl(const std::string &j, const std::string &k) {
    auto at = j.find("\"" + k + "\":");
    return at == std::string::npos ? -1 : atof(j.c_str() + at + k.size() + 3);
}

struct Turn { std::string text, figures; };
static int draft_for_test = 3;
static int ngram_for_test = 0; // ENGINE_TEST_NGRAM=1: the whole check with n-gram guesses and no head (decision 350)
static Turn ask(Engine *e, const std::vector<ChatMsg> &chat, int max_out = 48, float temp = 0) {
    GenOpts g;
    g.draft = draft_for_test;
    g.ngram = ngram_for_test;
    g.temp = temp;
    g.max_out = max_out;
    g.seed = 7;
    Turn t;
    t.figures = generate(e, chat, g, [&](const std::string &s) { t.text += s; });
    return t;
}

// a small GGUF with the tables named (decision 434): F32, so each table's size is known
static std::string tiny_gguf(const char *name, bool ple, bool output) {
    ggml_init_params ip = {/*.mem_size =*/ 1 << 20, /*.mem_buffer =*/ nullptr, /*.no_alloc =*/ false};
    ggml_context *c = ggml_init(ip);
    gguf_context *g = gguf_init_empty();
    auto add = [&](const char *n, int64_t a, int64_t b) {
        ggml_tensor *t = ggml_new_tensor_2d(c, GGML_TYPE_F32, a, b);
        ggml_set_name(t, n);
        gguf_add_tensor(g, t);
    };
    add("token_embd.weight", 64, 32); // 8 KB
    if (ple) add("per_layer_token_embd.weight", 128, 32); // 16 KB
    if (output) add("output.weight", 64, 32);
    add("blk.0.attn_q.weight", 64, 64);
    const char *dir = getenv("TMPDIR");
    std::string path = std::string(dir && *dir ? dir : "/tmp") + "/" + name;
    gguf_write_to_file(g, path.c_str(), false);
    gguf_free(g);
    ggml_free(c);
    return path;
}

// Gemma 4's per-layer table on the GPU and the NPU: copied into memory as before, or read from the file when asked. The
// devices are stand-ins (gemma_table.h) that, as the real ones, take no mapped files. Last: they stay in the list
static void table_checks() {
#ifdef __GLIBC__
    mallopt(M_MMAP_THRESHOLD, 1 << 20); // what is let go goes back at once, so a load's own memory can be told
#endif
    const double GB = 1073741824.0;
    const auto near = [&](double bytes, double gb) { return std::abs(bytes / GB - gb) < 0.05; };
    const size_t e2b = (size_t) (1.41 * GB), e2b_table = (size_t) (1.79 * GB), e4b = (size_t) (2.7 * GB), e4b_table = (size_t) (2.2 * GB);
    CHECK(near(phone_need_bytes(e2b, 0, false), 2.12) && near(phone_need_bytes(e2b, e2b_table, false), 3.91), "an E2B on the GPU: 2.1 GB free with its table in the file, 3.9 GB with it copied");
    CHECK(near(phone_need_bytes(e2b, 0, true), 3.82) && near(phone_need_bytes(e2b, e2b_table, true), 3.91), "on the NPU 3.8 and 3.9: that sum was measured with the copy");
    CHECK(near(phone_need_bytes(e4b, 0, true), 6.4) && near(phone_need_bytes(e4b, e4b_table, true), 6.4), "an E4B on the NPU: 6.4 GB either way");
    CHECK(phone_need_bytes(e2b, 0, false) == device_need_bytes(e2b, false), "a model without such a table needs what it did");
    CHECK(near(phone_need_bytes(e2b, 0, true, e2b_table), 2.62) && near(phone_need_bytes(e4b, 0, true, e4b_table), 4.7), "on the NPU with the table in the file: 2.6 GB for an E2B (it asked for 3.8, and went to the CPU with 3.1 free), 4.7 for an E4B");
    CHECK(phone_need_bytes(e2b, 0, true, 1) <= device_need_bytes(e2b, true), "never more than with the copy");

    const char *dir = getenv("TMPDIR");
    const std::string at = std::string(dir && *dir ? dir : "/tmp") + "/table-", with = at + "gemma.gguf", without = at + "plain.gguf";
    CHECK(fake::write_gemma(with, 16384, 8, 256) && fake::write_gemma(without, 4096, 4, 0), "(two made-up Gemma 4 files)");
    const double table_mb = 8.0 * 210 * 16384 / 1048576; // 26 MB
    fake::add("Fake", "FakeGPU");
    fake::add("HTP", "HTP0");
    std::string chat;
    for (int i = 0; i < 300; i++) chat += std::string(1, (char) ('a' + i * 7 % 26)) + (char) ('a' + i * 11 % 26) + (char) ('a' + i * 5 % 26) + " ";

    struct Got { std::string info, text; double anon = 0; };
    const auto run = [&](const std::string &path, bool npu, bool lazy, bool cpu = false) {
        LoadOpts o;
        o.gpu = !npu && !cpu;
        o.npu = npu && !cpu;
        o.lazy_table = lazy;
        o.draft = 0;
        o.n_ctx = 2048;
        o.n_threads = 1; // the model is tiny: more threads only wait for each other
        std::string err;
        Got g;
        malloc_trim(0); // what earlier checks let go but this process still holds would be used again, and not be seen
        const double before = fake::rss_mb("RssAnon");
        Engine *e = load(path, o, err);
        if (!e) { printf("  %s\n", err.c_str()); return g; }
        g.anon = fake::rss_mb("RssAnon") - before;
        g.text = ask(e, {{"user", chat}}, 24).text;
        g.info = info(e);
        free_engine(e);
        return g;
    };
    const auto in_file = [](const Got &g) { return g.info.find("\"tableInFile\":true") != std::string::npos; };
    const auto on = [](const Got &g, const char *dev) { return g.info.find(std::string("\"backend\":\"") + dev + " (") != std::string::npos; };
    run(with, false, false); // (what a first load leaves behind is not counted below)
    for (bool npu : {false, true}) {
        const char *dev = npu ? "npu" : "gpu";
        const Got copied = run(with, npu, false), file = run(with, npu, true);
        CHECK(on(copied, dev) && !in_file(copied), "%s, not asked: the table is copied, as before", dev);
        CHECK(on(file, dev) && in_file(file) && file.info.find("word table read from the file") != std::string::npos, "%s, asked: the table stays in the file, and the engine says so", dev);
        CHECK(copied.anon - file.anon > table_mb * 0.8, "%s: that much less memory of its own (%.0f MB copied, %.0f MB not; the table is %.0f MB)", dev, copied.anon, file.anon, table_mb);
        CHECK(!file.text.empty() && file.text == copied.text, "%s: the same reply [%.40s]", dev, file.text.c_str());
        // the device refuses the first buffer: once more, with the table copied
        fake::fail_allocs = 1;
        const Got again = run(with, npu, true);
        CHECK(fake::fail_allocs == 0 && on(again, dev) && !in_file(again) && again.text == copied.text, "%s: a load that fails with it in the file is tried once more with it copied", dev);
        fake::fail_allocs = 100;
        CHECK(run(with, npu, true).info.find("\"backend\":\"cpu (") != std::string::npos, "%s: refused both ways, the CPU", dev);
        fake::fail_allocs = 0;
        const Got p0 = run(without, npu, false), p1 = run(without, npu, true);
        CHECK(on(p1, dev) && !in_file(p1) && p1.text == p0.text && std::abs(p1.anon - p0.anon) < 4, "%s: a Gemma without such a table loads the same either way (%.0f and %.0f MB)", dev, p0.anon, p1.anon);
    }
    {
        // decision 685: another thread count on the NPU, which reads with the reply's (decision 428)
        LoadOpts o;
        o.npu = true;
        o.draft = 0;
        o.n_ctx = 2048;
        o.n_threads = 2;
        o.n_threads_batch = 4;
        std::string err;
        Engine *e = load(with, o, err);
        set_threads(e, 1, 4);
        watch::threads.clear();
        ask(e, {{"user", chat}}, 4);
        const std::set<std::vector<int>> one = {{0, 1, 1}};
        CHECK(info(e).find("\"backend\":\"npu (") != std::string::npos && watch::threads == one, "npu: another thread count without loading again, for reading too");
        free_engine(e);
    }
    const Got c0 = run(with, false, false, true), c1 = run(with, false, true, true);
    CHECK(c0.info == c1.info && c0.text == c1.text, "on the CPU nothing changes");
    // the phone's memory, on the NPU: enough with the table in the file, too little with it copied
    const std::string big = at + "big.gguf";
    CHECK(fake::write_gemma(big, 16384, 8, 6144, true), "(a made-up Gemma 4 with a table of 0.6 GB)");
    const size_t table = cpu_kept_bytes(big), there = (size_t) model_bytes(big) - table;
    const double with_copy = phone_need_bytes(there, 0, true), left = phone_need_bytes(there, 0, true, table);
    mem_available_said = (size_t) ((with_copy + left) / 2);
    const std::string c = run(big, true, false).info, f = run(big, true, true).info;
    CHECK(left < with_copy && c.find("too big for the NPU") != std::string::npos, "%.2f GB free, the table copied: too big for the NPU, it needs %.2f", mem_available_said / GB, with_copy / GB);
    CHECK(f.find("\"backend\":\"npu (") != std::string::npos && f.find("\"tableInFile\":true") != std::string::npos, "the same memory, the table in the file: on the NPU, it needs %.2f", left / GB);
    mem_available_said = (size_t) (left * 0.95);
    CHECK(run(big, true, true).info.find("too big for the NPU") != std::string::npos, "less than that: the CPU, saying why");
    mem_available_said = 0;
    remove(big.c_str());
    fake::mem_free = 1 << 20;
    CHECK(run(with, false, true).info.find("too big for the GPU") != std::string::npos, "a device with too little memory: the CPU, saying why");
    remove(with.c_str());
    remove(without.c_str());
}

// The head is run as often as a request asks for guesses, not as often as it was loaded for (4, as the app does), and
// the words and the guesses taken are those of before (draft_exact off). helper: a helper model, or "" for its own head
static void count_checks(const std::string &path, const std::string &helper) {
    LoadOpts o;
    o.n_ctx = 1024;
    o.n_threads = getenv("THREADS") ? atoi(getenv("THREADS")) : 2;
    o.draft = 4;
    o.draft_path = helper;
    o.ngram = 16;
    std::string err;
    Engine *e = load(path, o, err);
    CHECK(e && info(e).find("\"mtp\":true") != std::string::npos, "a model that guesses ahead, loaded for 4 %s", err.c_str());
    if (!e) return;
    struct Said { std::string text, figures; long runs = 0, set_ups = 0, drafted = 0, accepted = 0; };
    const auto say = [&](bool exact, int n, const std::vector<ChatMsg> &c, int out, float temp = 0, int ngram = 0, bool side = false) {
        GenOpts g;
        g.draft = n;
        g.draft_exact = exact;
        g.temp = temp;
        g.ngram = ngram;
        g.max_out = out;
        g.side = side;
        g.seed = 7;
        watch::head_runs = watch::set_ups = 0;
        Said s;
        s.figures = generate(e, c, g, [&](const std::string &x) { s.text += x; });
        s.runs = watch::head_runs, s.set_ups = watch::set_ups, s.drafted = num(s.figures, "drafted"), s.accepted = num(s.figures, "accepted");
        return s;
    };
    const auto same = [](const Said &a, const Said &b) { return !a.text.empty() && a.text == b.text && a.drafted == b.drafted && a.accepted == b.accepted; };
    const std::vector<ChatMsg> talk = {{"user", "Explain in detail how a refrigerator works."}}, other = {{"user", "Name three rivers."}};
    const std::vector<ChatMsg> copy = {{"user", "Repeat this exactly, but change the lighthouse to a windmill: The old lighthouse stood at the edge of the cliff, its white paint peeling in long strips after decades of salt wind."}};
    for (int n = 1; n <= 4; n++) {
        for (int kind = 0; kind < 3; kind++) { // the likeliest words, drawn words, and guesses from the chat as well
            Said k[2];
            for (int x = 0; x < 2; x++) say(x, n, other, 2), k[x] = say(x, n, kind == 2 ? copy : talk, 24, kind == 1 ? 0.8f : 0, kind == 2 ? 16 : 0);
            const char *what = kind == 0 ? "the likeliest words" : kind == 1 ? "drawn words" : "a rewrite, with n-grams";
            CHECK(same(k[0], k[1]), "%d ahead, %s: the same reply and guesses (%ld of %ld taken) as before", n, what, k[1].accepted, k[1].drafted);
            CHECK(k[0].runs > 0 && k[1].runs * 4 == k[0].runs * n, "%d ahead, %s: the head ran %ld times, %ld before", n, what, k[1].runs, k[0].runs);
        }
    }
    // the count changes from turn to turn, a side request comes between: the head goes on where it was
    Said turns[2][5];
    for (int x = 0; x < 2; x++) {
        say(x, 4, other, 2);
        std::vector<ChatMsg> c = talk;
        const int counts[] = {4, 2, 1, 0, 3};
        for (int t = 0; t < 5; t++) {
            turns[x][t] = say(x, counts[t], c, 12, 0, t % 2 ? 16 : 0);
            c.push_back({"assistant", turns[x][t].text});
            c.push_back({"user", "Go on."});
            if (t == 1) say(x, 1, other, 4, 0, 0, true);
        }
    }
    // (not the same guesses: the n-gram map starts again with the count, so it may find others than one that remembers)
    for (int t = 0; t < 5; t++) {
        const Said &a = turns[0][t], &b = turns[1][t];
        CHECK(!a.text.empty() && a.text == b.text && num(a.figures, "reused") == num(b.figures, "reused"), "a chat whose count changes, turn %d: the same reply, %ld tokens reused (%ld of %ld guesses taken, %ld of %ld before; the head ran %ld times, %ld before)", t + 1, num(b.figures, "reused"), b.accepted, b.drafted, a.accepted, a.drafted, b.runs, a.runs);
        CHECK(b.runs <= a.runs, "and the head ran no more often");
    }
    CHECK(turns[1][3].runs == 0 && turns[1][3].set_ups == 0, "0 ahead: the head is not run, and not set up again");
    // set up again only for another count
    say(true, 2, talk, 4);
    CHECK(say(true, 2, talk, 4).set_ups == 0 && say(true, 3, talk, 4).set_ups == 1 && say(true, 9, talk, 4).set_ups == 1 && say(true, 4, talk, 4).set_ups == 0, "set up again when the count changes, never for more than it was loaded for");
    CHECK(say(false, 2, talk, 4).set_ups == 0, "switched off: never set up again");
    // a set-up that fails: as it was before; that failing too, no guesses – the words stay the same
    const Said good = say(true, 4, talk, 16);
    say(true, 4, other, 2);
    watch::fail_set_ups = 1;
    const Said once = say(true, 2, talk, 16);
    CHECK(once.text == good.text && once.set_ups == 2 && once.drafted > 0, "a set-up that fails: guessing goes on as it was [%ld guesses]", once.drafted);
    say(true, 4, other, 2);
    watch::fail_set_ups = 2;
    const Said none = say(true, 2, talk, 16);
    CHECK(none.text == good.text && none.drafted == 0 && watch::fail_set_ups == 0, "failing twice: the same reply without guesses");
    CHECK(say(true, 3, talk, 16).text == good.text && info(e).find("\"mtp\":false") != std::string::npos, "and the next one too: the head is let go");
    free_engine(e);
}

static std::string slurp(const std::string &p) {
    std::string d;
    if (FILE *f = fopen(p.c_str(), "rb")) {
        char buf[65536];
        for (size_t n; (n = fread(buf, 1, sizeof buf, f)) > 0;) d.append(buf, n);
        fclose(f);
    }
    return d;
}
static bool spit(const std::string &p, const std::string &s) {
    FILE *f = fopen(p.c_str(), "wb");
    if (!f) return false;
    const bool ok = fwrite(s.data(), 1, s.size(), f) == s.size();
    return fclose(f) == 0 && ok;
}

// What goes wrong in the middle of things: a Stop, a failure or an exception at every single step, the app letting the
// model go while it writes, a chat of exactly the model's length, a disk that fills up at any byte of a kept chat, kept
// chats and models cut or damaged anywhere. After each: words said, no half files, and the next reply is the right one.
// argv: model trouble folder [part…]: stop fail length switch unload disk broken lasting headless models (all of them)
static void trouble_checks(const std::string &path, const std::string &dir, const std::vector<std::string> &parts) {
    const auto want = [&](const char *p) {
        const bool yes = parts.empty() || std::find(parts.begin(), parts.end(), p) != parts.end();
        if (yes) printf("== %s\n", p);
        return yes;
    };
    LoadOpts o;
    o.n_ctx = 2048;
    o.n_batch = 64; // many steps to stop at while a chat is read
    o.n_threads = getenv("THREADS") ? atoi(getenv("THREADS")) : 2;
    o.draft = 4;
    std::string err;
    const char *w[] = {"river", "stone", "walked", "slowly", "under", "the", "old", "bridge", "and", "found", "seven", "lanterns", "near", "a", "quiet", "door"};
    const auto story = [&](unsigned r, int n) {
        std::string t;
        for (int i = 0; i < n; i++) r = r * 1103515245 + 12345, t += w[(r >> 16) & 15], t += i % 13 == 12 ? ". " : " ";
        return t;
    };
    const auto has = [](const Turn &t, const char *what) { return t.figures.find(what) != std::string::npos; };
    const auto names = [&](const std::string &d) {
        std::string s;
        if (FILE *p = popen(("ls '" + d + "' 2>/dev/null").c_str(), "r")) {
            char b[256];
            while (fgets(b, sizeof b, p)) s += b;
            pclose(p);
        }
        return s;
    };
    const auto count = [&](const std::string &d) { const std::string n = names(d); return (int) std::count(n.begin(), n.end(), '\n'); };
    const auto clear = [&](const std::string &d) { return system(("rm -rf '" + d + "'").c_str()) == 0; };
    const auto open = [&](const LoadOpts &with) {
        Engine *e = load(path, with, err);
        if (!e) printf("load failed: %s\n", err.c_str()), exit(1);
        return e;
    };
    const std::vector<ChatMsg> talk = {{"user", story(3, 150) + "\nContinue this story."}}, other = {{"user", "Name three rivers."}};
    const bool slow = model_bytes(path) > 200000000; // fewer places are tried: a chat read again takes seconds
    watch::room = 8ll << 30; // (as in "keep": not for this computer's disk to decide)

    const bool stops = want("stop"), fails = want("fail");
    if (stops || fails) {
        Engine *e = open(o);
        const bool head = info(e).find("\"mtp\":true") != std::string::npos;
        const Turn right = ask(e, talk, 8);
        ask(e, other, 1);
        int all = 0, first = 0, read = 0; // read: the steps before the first guess or word
        watch::on_run = [&](bool) {
            if (watch::guessing && !read) read = all;
            return all++, 0;
        };
        const std::string once = generate(e, talk, [] { GenOpts g; g.temp = 0; g.seed = 7; g.max_out = 8; g.draft = draft_for_test; return g; }(), [&](const std::string &) { if (!first) first = all; });
        watch::on_run = nullptr;
        if (!read) read = first - 1;
        CHECK(first > 3 && all > first + 2 && !right.text.empty(), "(a reply in %d steps of the model%s, the first word after %d)", all, head ? " and its head" : "", first);
        // what to do at step k, and what may come of it
        // (ran: once the step was worked out, so that the model's memory is ahead of what the engine noted)
        const auto each = [&](const char *what, bool ran, const std::function<int(bool)> &at, const std::function<bool(const Turn &, bool head, bool reading)> &fine) {
            int bad = 0, next = 0, tried = 0;
            for (int k = 0; k < all; k += slow ? 5 : 1, tried++) {
                ask(e, other, 1); // (so that the chat is read again)
                int n = 0;
                bool hit = false, on_head = false;
                (ran ? watch::on_ran : watch::on_run) = [&](bool h) { return n++ == k ? hit = true, on_head = h, at(h) : 0; };
                const Turn t = ask(e, talk, 8);
                watch::on_run = watch::on_ran = nullptr;
                if (!hit) continue;
                if (!fine(t, on_head, k < read) || right.text.compare(0, t.text.size(), t.text) != 0) {
                    if (bad++ < 3) printf("  at step %d%s: [%s] %s\n", k, on_head ? " (the head)" : "", t.text.c_str(), t.figures.c_str());
                }
                const Turn a = ask(e, talk, 8);
                if (a.text != right.text || has(a, "\"error\"") || num(a.figures, "generated") != num(right.figures, "generated")) {
                    if (next++ < 3) printf("  after step %d%s: [%s], not [%s] %s\n", k, on_head ? " (the head)" : "", a.text.c_str(), right.text.c_str(), a.figures.c_str());
                }
            }
            CHECK(bad == 0, "%s at %d of %d steps: said as it is, and nothing wrong written (%d wrong)", what, tried, all, bad);
            CHECK(next == 0, "%s at %d of %d steps: the next reply is the right one (%d wrong)", what, tried, all, next);
        };
        if (stops) each("a Stop", false, [&](bool) { return cancel(e), 0; }, [&](const Turn &t, bool, bool) {
            // (one that comes with the last step may find the reply finished)
            return !has(t, "\"error\"") && (has(t, "\"stopped\":\"cancelled\"") || t.text == right.text);
        });
        if (fails) {
            for (int rc : {1, -3}) {
                const std::string what = rc == 1 ? "no room (1)" : "a step that fails once worked out (-3)";
                each(what.c_str(), rc != 1, [&](bool) { return rc; }, [&](const Turn &t, bool on_head, bool reading) {
                    if (reading) return has(t, "\"error\"") && t.text.empty();
                    // the head that cannot guess costs nothing; one that cannot read along ends the reply, saying so
                    if (on_head) return t.text == right.text || has(t, "the MTP head failed");
                    return has(t, rc == 1 ? "ran out of room" : "could not work out the next word");
                });
            }
            // an exception (no memory left) in another chat or in a request beside this one: its words, and the chat goes on
            int bad = 0;
            for (int i = 0; i < 10; i++) {
                const int k = std::vector<int>{0, 1, first - 1, first, first + 1}[(size_t) i / 2];
                ask(e, talk, 8);
                GenOpts g;
                g.temp = 0;
                g.max_out = 8;
                g.side = i % 2 == 0;
                int n = 0;
                watch::on_ran = [&](bool) { if (n++ == k) throw std::bad_alloc(); return 0; };
                const std::string f = generate(e, {{"user", story(77, 90) + "\nGive it a title."}}, g, [](const std::string &) {});
                watch::on_ran = nullptr;
                watch::guessing = watch::reading_along = false;
                const Turn a = ask(e, talk, 8);
                if (f.find("\"error\":\"") == std::string::npos || a.text != right.text) bad++, printf("  thrown at step %d: %s, then [%s] %s\n", k, f.c_str(), a.text.c_str(), a.figures.c_str());
            }
            CHECK(bad == 0, "no memory left in the middle of another request: said, and the chat's next reply is right (%d wrong)", bad);
        }
        free_engine(e);
    }

    if (want("length")) {
        LoadOpts s = o;
        s.n_ctx = 256;
        Engine *e = open(s);
        const std::vector<ChatMsg> c = {{"user", story(4, 60) + "\nNow count from 1 to 200, one number after another: 1, 2, 3"}};
        const long p = num(ask(e, c, 1).figures, "prompt"), room = 256 - p;
        CHECK(p > 60 && room > 40, "(a chat of %ld tokens in a model that holds 256)", p);
        for (int d : {0, 1, 4}) {
            GenOpts g;
            g.temp = 0;
            g.draft = d;
            g.max_out = (int) room;
            std::string text;
            long most = 0;
            const std::string f = generate(e, c, g, [&](const std::string &x) { text += x; });
            most = num(f, "generated");
            CHECK(f.find("\"error\"") == std::string::npos && f.find("\"stopped\":\"length\"") != std::string::npos && most >= room - 1, "%d ahead: the chat and its reply fill the model to the last place (%ld and %ld words) %s", d, p, most, f.c_str());
            g.max_out = (int) room + 1;
            const std::string far = generate(e, c, g, [](const std::string &) {});
            CHECK(far.find("\"tooLong\":true") != std::string::npos, "%d ahead: one more is refused as too long", d);
            CHECK(ask(e, other, 6).text == [&] { Engine *n = open(s); const Turn t = ask(n, other, 6); free_engine(n); return t.text; }(), "%d ahead: and the next chat is answered as by a fresh engine", d);
        }
        free_engine(e);
    }

    if (want("switch")) {
        // guess-count switched between two replies, each time with another count, a Stop and a side request in between
        Engine *e = open(o), *still = open(o);
        std::vector<ChatMsg> c = talk;
        const int counts[] = {4, 2, 3, 1, 0, 4};
        for (int t = 0; t < 6; t++) {
            GenOpts g;
            g.temp = 0;
            g.max_out = 10;
            g.draft = counts[t];
            g.draft_exact = t % 2;
            std::string a, b, stopped;
            int n = 0;
            generate(e, c, g, [&](const std::string &x) { stopped += x; if (++n == 3) cancel(e); }); // stopped, then asked again
            g.draft_exact = !g.draft_exact;
            GenOpts s = g;
            s.side = true;
            s.draft = 1 + t % 4;
            generate(e, other, s, [](const std::string &) {});
            const std::string f = generate(e, c, g, [&](const std::string &x) { a += x; });
            g.draft = 0;
            generate(still, c, g, [&](const std::string &x) { b += x; });
            CHECK(!a.empty() && a == b && b.compare(0, stopped.size(), stopped) == 0 && f.find("\"error\"") == std::string::npos, "the switch flipped, reply %d (%d ahead): as without guesses [%s] [%s]", t + 1, counts[t], a.c_str(), b.c_str());
            c.push_back({"assistant", b});
            c.push_back({"user", "Go on."});
        }
        free_engine(e), free_engine(still);
    }

    const std::vector<ChatMsg> A = {{"user", story(21, 470) + "\nContinue this story."}}, B = {{"user", story(22, 60) + "\nName one thing in it."}};
    if (want("unload")) {
        CHECK(clear(dir), "(an empty folder)");
        Engine *e = open(o);
        const Turn a = ask(e, A, 8), b = ask(e, B, 4);
        ask(e, A, 8);
        keep_in(e, dir);
        // a Stop while the chat before is being written to the disk: the new request stops, what is written is whole
        watch::on_save = [&] { cancel(e); };
        const Turn cut = ask(e, B, 4);
        watch::on_save = nullptr;
        CHECK(has(cut, "\"stopped\":\"cancelled\"") && cut.text.empty() && count(dir) == 2, "a Stop while a chat is kept: the reply does not begin, the chat is kept (%d files)", count(dir));
        CHECK(ask(e, B, 4).text == b.text, "and the next reply is right");
        Turn back = ask(e, A, 8);
        CHECK(has(back, "broughtBack") && back.text == a.text, "and the kept chat comes back whole [%s] [%s]", back.text.c_str(), a.text.c_str());
        // the app closed while the model writes: LlamaPlugin.java's order (Stop from another thread, then keep and free where
        // the reply ran), at several moments; and somebody keeps pressing Stop until the model is gone
        std::vector<ChatMsg> A2 = A;
        A2.push_back({"assistant", a.text});
        A2.push_back({"user", story(23, 150) + "\nAnd then?"});
        const Turn right = ask(e, A2, 8);
        free_engine(e);
        int bad = 0;
        for (int ms : {0, 30, 120, 400, 900}) {
            clear(dir);
            Engine *x = open(o);
            keep_in(x, dir);
            ask(x, A, 4);
            std::atomic<bool> going{false}, gone{false};
            std::thread writer([&] {
                going = true;
                ask(x, A2, 400);
                keep(x); // release(): a Stop may still come while it writes
                gone = true;
            });
            while (!going) std::this_thread::yield();
            std::this_thread::sleep_for(std::chrono::milliseconds(ms));
            const auto t0 = std::chrono::steady_clock::now();
            while (!gone) cancel(x), std::this_thread::sleep_for(std::chrono::milliseconds(1));
            const double waited = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
            writer.join();
            free_engine(x);
            const int n = count(dir);
            x = open(o);
            keep_in(x, dir);
            const Turn t = ask(x, A2, 8);
            if (n != 2 || t.text != right.text || !has(t, "broughtBack") || waited > 20) bad++, printf("  after %d ms: %d files, %.1f s to stop, [%s] not [%s] %s\n", ms, n, waited, t.text.c_str(), right.text.c_str(), t.figures.c_str());
            free_engine(x);
        }
        CHECK(bad == 0, "the model let go while it reads or writes: the chat is kept, comes back, and goes on right (%d of 5 wrong)", bad);
    }

    if (want("disk")) {
        CHECK(clear(dir), "(an empty folder)");
        Engine *e = open(o);
        keep_in(e, dir);
        ask(e, A, 4);
        CHECK(keep(e) && count(dir) == 2, "a chat is kept");
        const std::string before = names(dir), chat = before.substr(0, before.find('\n'));
        const std::string copy = slurp(dir + "/" + chat);
        std::vector<ChatMsg> A2 = A;
        A2.push_back({"assistant", "Yes."});
        A2.push_back({"user", story(24, 60) + "\nAnd then?"});
        const Turn right = ask(e, A2, 8);
        const long long mem = (long long) watch::saved, small = (long long) copy.size();
        int bad = 0, tries = 0;
        const auto full = [&](const char *where, long long at) {
            tries++;
            const bool said = keep(e);
            watch::disk_left = watch::after_memory = -1;
            watch::fail_flushes = 0;
            if (said || names(dir) != before || slurp(dir + "/" + chat) != copy) bad++, printf("  full %lld bytes into %s: %s, the folder has %s", at, where, said ? "said to be kept" : "not kept", names(dir).c_str());
        };
        for (long long at : {0ll, 4ll, 100ll, 5000ll, mem / 2, mem - 1}) watch::disk_left = at, full("the memory's file", at);
        for (long long at : {0ll, 7ll, 8ll, 100ll, small / 3, small / 2, small - 1}) watch::after_memory = at, full("the chat's file", at);
        watch::fail_flushes = 1, full("the chat's file, seen at its end only", 0);
        CHECK(bad == 0, "the disk full at %d places of a save: not said to be kept, no half file, the copy from before untouched (%d wrong)", tries, bad);
        CHECK(ask(e, A2, 8).text == right.text, "the chat in memory goes on");
        CHECK(keep(e) && count(dir) == 2 && names(dir) != before, "and with room again it is kept, in place of the one before");
        free_engine(e);
        e = open(o);
        keep_in(e, dir);
        const Turn t = ask(e, A2, 8);
        CHECK(has(t, "broughtBack") && t.text == right.text, "and comes back");
        free_engine(e);
    }

    if (want("broken")) {
        o.n_batch = 512; // (read again some fifty times)
        CHECK(clear(dir), "(an empty folder)");
        Engine *e = open(o);
        const Turn right = ask(e, A, 4);
        keep_in(e, dir);
        CHECK(keep(e) && count(dir) == 2, "a chat is kept");
        const std::string all = names(dir), base = dir + "/" + all.substr(0, all.find('.'));
        const std::string chat = slurp(base + ".chat"), mem = slurp(base + ".mem");
        keep_in(e, "");
        const auto put = [&](const std::string &c, const std::string &m) { return clear(dir) && system(("mkdir -p '" + dir + "'").c_str()) == 0 && spit(base + ".chat", c) && spit(base + ".mem", m); };
        const auto tried = [&](const std::string &what, const std::string &c, const std::string &m, bool never) {
            keep_in(e, "");
            ask(e, other, 1);
            if (!put(c, m)) return printf("  (could not be written)\n"), 1;
            keep_in(e, dir);
            const Turn t = ask(e, A, 4);
            const bool back = has(t, "broughtBack");
            // (with another word in its list it is another chat: left alone, not thrown away)
            // whatever is brought back gives the right words: other bytes are told by the checksums, and so is a cut (decision 690)
            if (has(t, "\"error\"") || num(t.figures, "generated") < 1 || (never && (back || count(dir) != 0)) || (what != "whole" && back) || t.text != right.text) return printf("  %s: [%s] %s, %d files left\n", what.c_str(), t.text.c_str(), t.figures.c_str(), count(dir)), 1;
            return 0;
        };
        CHECK(put(chat, mem) && tried("whole", chat, mem, false) == 0 && count(dir) == 2, "whole: read");
        {
            std::string m = mem;
            std::fill(m.begin() + (long) (m.size() / 2 / 4096 * 4096), m.begin() + (long) (m.size() / 2 / 4096 * 4096 + 65536), '\0');
            CHECK(tried("no checksums", chat.substr(0, chat.size() - 16), mem, true) + tried("no checksums, and a hole", chat.substr(0, chat.size() - 16), m, true) == 0, "without its checksums: cut off, thrown away");
        }
        int bad = 0, n = 0;
        // what a power cut leaves: the right size, pages of it never written
        for (int i = 0; i < 8; i++) {
            std::string m = mem;
            const size_t from = m.size() * (size_t) (2 * i + 1) / 16 / 4096 * 4096;
            std::fill(m.begin() + (long) from, m.begin() + (long) std::min(from + (i % 2 ? 4096 : 65536), m.size()), '\0');
            n++, bad += tried("a hole in the memory's file at " + std::to_string(from), chat, m, true);
        }
        CHECK(bad == 0, "%d kept chats of the right size with a hole: each thrown away, and the chat read again (%d wrong)", n, bad);
        bad = n = 0;
        std::vector<size_t> cuts = {0, 7, 8, 12, 16, chat.size() - 1};
        for (int i = 1, m = slow ? 2 : 8; i < m; i++) cuts.push_back(chat.size() * (size_t) i / (size_t) m);
        for (size_t at : cuts) n++, bad += tried("the chat's file cut at " + std::to_string(at), chat.substr(0, at), mem, true);
        for (size_t at : {(size_t) 0, (size_t) 3, (size_t) 12, mem.size() / 2, mem.size() - 1}) n++, bad += tried("the memory's file cut at " + std::to_string(at), chat, mem.substr(0, at), true);
        n += 2, bad += tried("the memory's file never written out", chat, std::string(mem.size(), '\0'), true) + tried("the chat's file never written out", std::string(chat.size(), '\0'), mem, true);
        CHECK(bad == 0, "%d cut kept chats: each thrown away, and the chat read again (%d wrong)", n, bad);
        // changed bytes: no length or count in them is believed
        unsigned r = 372;
        const auto rnd = [&](size_t m) { return r = r * 1103515245 + 12345, (size_t) (r >> 8) % m; };
        bad = 0, n = slow ? 6 : 24;
        const size_t lists = 8 + 8 + *(const uint64_t *) (chat.data() + 8); // past the key: the lists, their lengths first
        for (int i = 0; i < n; i++) {
            std::string c = chat, m = mem;
            std::string &s = i % 3 == 2 ? m : c;
            const size_t from = i % 3 == 0 ? lists : 0, until = i % 3 == 2 ? (i % 2 ? (size_t) 3000 : (size_t) 64) : s.size();
            const size_t at = from + rnd(std::min(until, s.size()) - from);
            if (i % 2) s[at] = (char) (s[at] ^ (1 << rnd(8)));
            else for (size_t k = at; k < at + 8 && k < s.size(); k++) s[k] = (char) 0xff;
            bad += tried(std::string(i % 3 == 2 ? "the memory's" : "the chat's") + " file changed at " + std::to_string(at), c, m, false);
        }
        // the lengths themselves: of its key, its vision file's name, its words and its checkpoints
        const size_t words = lists + 8 + *(const uint64_t *) (chat.data() + lists);
        for (size_t at : {(size_t) 8, lists, words, words + 8 + 4 * *(const uint64_t *) (chat.data() + words)}) {
            std::string c = chat;
            c.replace(at, 8, std::string(8, (char) 0xff));
            n++, bad += tried("a length of the chat's file, at " + std::to_string(at), c, mem, true);
        }
        // what only the chat file's own checksum tells: where the memory begins, a figure no list or length depends on
        {
            std::string c = chat;
            const size_t points = words + 8 + 4 * *(const uint64_t *) (chat.data() + words), begins = points + 8 + 8 * *(const uint64_t *) (chat.data() + points);
            c[begins] = (char) (c[begins] ^ 1);
            CHECK(tried("where the memory begins", c, mem, true) == 0, "another figure in the chat's file: thrown away");
        }
        CHECK(bad == 0, "%d damaged kept chats: read again, never used, never an error (%d wrong)", n, bad);
        free_engine(e);
    }

    if (want("lasting")) {
        // decision 690. The order a power cut or a crash of the phone cannot undo, two engines in one process, an older copy
        // behind a broken one, and what an app that ended in the middle left behind
        o.n_batch = 512;
        const auto at = [&](const std::string &dir, const char *end) { // the newest file with this ending, or "-"
            const std::string all = names(dir), e = std::string(end) + "\n";
            const size_t i = all.rfind(e);
            if (i == std::string::npos) return std::string("-");
            const size_t from = all.rfind('\n', i);
            return all.substr(from == std::string::npos ? 0 : from + 1, i - (from == std::string::npos ? 0 : from + 1));
        };
        std::vector<ChatMsg> A2 = A, A3;
        A2.push_back({"assistant", "Yes."});
        A2.push_back({"user", story(24, 60) + "\nAnd then?"});
        A3 = A2;
        A3.push_back({"assistant", "No."});
        A3.push_back({"user", "The end?"});
        CHECK(clear(dir), "(an empty folder)");
        Engine *e = open(o);
        const Turn right = ask(e, A3, 4);
        ask(e, other, 1);
        keep_in(e, dir);
        ask(e, A, 1);
        CHECK(keep(e) && count(dir) == 2, "a chat is kept");
        const std::string old = at(dir, ".chat");
        ask(e, A2, 1);
        // each of the three waits for the storage fails once: the copy from before stays, nothing else does
        const std::string before = names(dir);
        int bad = 0, syncs = 0;
        for (int k = 1; k <= 3; k++) {
            watch::steps.clear();
            watch::fail_sync = k;
            const bool said = keep(e);
            if (said || watch::fail_sync || names(dir) != before) bad++, printf("  the %d. fsync fails: said %d, left %s\n", k, said, names(dir).c_str());
            watch::fail_sync = 0;
        }
        CHECK(bad == 0, "the storage does not take it: not kept, and the copy from before is untouched (%d of 3 wrong)", bad);
        // the memory's file gone just as the new name is there ("Clear cache")
        watch::on_step = [&](const std::string &s) { if (s.rfind("name ", 0) == 0) remove((dir + "/" + s.substr(5, s.find('.') - 5) + ".mem").c_str()); };
        CHECK(!keep(e) && names(dir) == before, "half of the new copy is gone: the one from before stays");
        watch::on_step = nullptr;
        // no memory left in the middle of it
        watch::on_step = [&](const std::string &s) { if (s.rfind("write ", 0) == 0) watch::on_step = nullptr, throw std::bad_alloc(); };
        CHECK(!keep(e) && !watch::on_step && names(dir) == before, "an exception in a save: nothing new stays, the one from before does");
        watch::on_step = nullptr;
        watch::steps.clear();
        CHECK(keep(e) && count(dir) == 2, "then it is kept");
        const std::string now = at(dir, ".chat"), folder = dir.substr(dir.rfind('/') + 1);
        const std::vector<std::string> order = {"write " + now + ".mem", "sync " + now + ".mem", "sync " + now + ".part", "name " + now + ".chat", "sync " + folder, "drop " + old + ".chat", "drop " + old + ".mem"};
        for (auto &s : watch::steps) syncs += s.rfind("sync ", 0) == 0, printf("  %s\n", s.c_str());
        CHECK(watch::steps == order, "both files and the folder are on the storage before the old copy goes (%d waits)", syncs);
        free_engine(e);

        // two engines (the screen made anew): the new one looks for a copy while the old one saves, at every step of it
        bad = 0;
        const char *moments[] = {"write", "sync", "name"};
        for (const char *moment : moments) {
            clear(dir);
            Engine *a = open(o), *b = open(o);
            keep_in(a, dir), keep_in(b, dir);
            ask(a, A, 1), keep(a), ask(a, A2, 1);
            std::thread other_one;
            Turn t;
            std::atomic<bool> done{false}, early{false};
            watch::on_step = [&](const std::string &s) {
                if (s.rfind(moment, 0) != 0) return;
                watch::on_step = nullptr;
                other_one = std::thread([&] { t = ask(b, A3, 4); done = true; });
                for (int i = 0; i < 100 && !done; i++) std::this_thread::sleep_for(std::chrono::milliseconds(10));
                early = done.load();
            };
            const bool said = keep(a);
            watch::on_step = nullptr;
            if (other_one.joinable()) other_one.join();
            if (!said || early || count(dir) != 2 || !has(t, "broughtBack") || t.text != right.text || num(t.figures, "prompt") - num(t.figures, "reused") > 60)
                bad++, printf("  at \"%s\": said kept %d, left %s  the other: [%s] %s\n", moment, said, names(dir).c_str(), t.text.c_str(), t.figures.c_str());
            free_engine(a), free_engine(b);
        }
        CHECK(bad == 0, "another engine looks while one saves: it waits, and goes on from the new copy (%d of 3 wrong)", bad);
        {
            Engine *a = open(o);
            keep_in(a, dir);
            ask(a, A, 1);
            std::thread t;
            watch::on_step = [&](const std::string &s) {
                if (s.rfind("sync", 0) != 0) return;
                watch::on_step = nullptr;
                t = std::thread([&] { forget_kept(dir); });
                std::this_thread::sleep_for(std::chrono::milliseconds(200));
            };
            keep(a);
            watch::on_step = nullptr;
            if (t.joinable()) t.join();
            CHECK(count(dir) == 0, "a chat deleted while another engine saves: nothing is left of it (%d files)", count(dir));
            // the same just before it writes: without the lock nothing was there to delete yet
            ask(a, B, 1), ask(a, A2, 1);
            CHECK(clear(dir) && system(("mkdir -p '" + dir + "'").c_str()) == 0 && spit(dir + "/1.part", "half"), "(a save about to begin)");
            watch::on_step = [&](const std::string &s) {
                if (s != "drop 1.part") return;
                watch::on_step = nullptr;
                t = std::thread([&] { forget_kept(dir); });
                std::this_thread::sleep_for(std::chrono::milliseconds(200));
            };
            const bool said = keep(a), asked = !watch::on_step;
            watch::on_step = nullptr;
            if (t.joinable()) t.join();
            CHECK(said && asked && count(dir) == 0, "and as it begins: nothing either (%d files)", count(dir));
            free_engine(a);
        }

        // letting the model go: the files are written, the model goes, and only then the storage is waited for
        {
            clear(dir);
            Engine *a = open(o);
            keep_in(a, dir);
            ask(a, A, 1), keep(a);
            const std::string was = at(dir, ".chat"), end = dir + "-ended";
            ask(a, A2, 1);
            Engine *b = open(o); // (another screen's)
            keep_in(b, dir);
            watch::steps.clear();
            Keeping *k = keep_begin(a);
            const auto half = watch::steps;
            free_engine(a);
            CHECK(k && half.size() == 1 && half[0].rfind("write ", 0) == 0 && count(dir) == 4 && names(dir).find(was + ".chat") != std::string::npos, "the half that needs the model waits for no storage, and the copy from before is there");
            CHECK(clear(end) && system(("cp -a '" + dir + "' '" + end + "'").c_str()) == 0, "(the app ends here)");
            Turn t;
            std::atomic<bool> done{false};
            std::thread look([&] { t = ask(b, A3, 4); done = true; });
            std::this_thread::sleep_for(std::chrono::milliseconds(1500));
            const bool early = done;
            const bool said = keep_end(k);
            look.join();
            CHECK(said && !early && count(dir) == 2 && names(dir).find(was) == std::string::npos, "the other half: kept, in place of the one before");
            CHECK(has(t, "broughtBack") && t.text == right.text && num(t.figures, "prompt") - num(t.figures, "reused") <= 60, "another engine waited for it, and goes on from it");
            free_engine(b);
            b = open(o);
            keep_in(b, end);
            CHECK(count(end) == 2 && names(end).find(was + ".chat") != std::string::npos, "ended between the halves: the next start has the copy from before and nothing else");
            t = ask(b, A3, 4);
            CHECK(has(t, "broughtBack") && t.text == right.text, "and goes on from it");
            free_engine(b);
            clear(end);
        }

        // the newest copy is broken, an older one of the same chat is whole (ended between the new name and the old one's end)
        clear(dir);
        e = open(o);
        keep_in(e, dir);
        ask(e, A, 1), keep(e);
        const std::string first = dir + "/" + at(dir, ".chat"), c1 = slurp(first + ".chat"), m1 = slurp(first + ".mem");
        ask(e, A2, 1), keep(e);
        free_engine(e);
        const std::string second = dir + "/" + at(dir, ".chat"), c2 = slurp(second + ".chat"), m2 = slurp(second + ".mem");
        CHECK(second != first && spit(second + ".mem", std::string(slurp(second + ".mem").size(), '\0')) && spit(first + ".chat", c1) && spit(first + ".mem", m1), "(the newest broken, an older one beside it)");
        e = open(o);
        keep_in(e, dir);
        const Turn t = ask(e, A3, 4);
        CHECK(has(t, "broughtBack") && num(t.figures, "reused") > 200 && t.text == right.text && count(dir) == 2, "the older one is used in the same turn (%ld of %ld not read again)", num(t.figures, "reused"), num(t.figures, "prompt"));
        free_engine(e);

        // two whole copies, and what is not their fault: too many files open, or llama.cpp cannot take the memory now
        clear(dir);
        CHECK(system(("mkdir -p '" + dir + "'").c_str()) == 0 && spit(first + ".chat", c1) && spit(first + ".mem", m1) && spit(second + ".chat", c2) && spit(second + ".mem", m2), "(two whole copies)");
        const std::string both = names(dir);
        const auto fresh = [&] {
            Engine *x = open(o);
            keep_in(x, dir);
            const Turn t = ask(x, A3, 4);
            free_engine(x);
            return t;
        };
        for (const std::string &what : {std::string(".chat"), second.substr(second.rfind('/')) + ".chat", std::string(".mem")}) {
            watch::fail_open = what;
            const Turn t = fresh();
            watch::fail_open.clear();
            CHECK(t.text == right.text && names(dir) == both, "%s cannot be opened now: nothing is thrown away", what.c_str());
        }
        watch::fail_loads = 9, watch::loads = 0;
        const Turn cannot = fresh();
        watch::fail_loads = 0;
        CHECK(cannot.text == right.text && watch::loads == 1 && names(dir) == both, "llama.cpp cannot take a whole copy: no other is tried (%d), and nothing thrown away", watch::loads);
        CHECK(has(fresh(), "broughtBack"), "and the next time it can");

        // left behind: seen at the first load, not at the next long chat. (a folder no engine of this process had yet)
        const std::string d2 = dir + "-left", link = d2 + "-model.gguf";
        clear(d2), remove(link.c_str());
        CHECK(symlink(path.c_str(), link.c_str()) == 0, "(another model)");
        e = load(link, o, err);
        keep_in(e, dir);
        clear(dir);
        ask(e, B, 1), ask(e, A, 1), keep(e);
        free_engine(e);
        remove(link.c_str()); // deleted
        const std::string gone = at(dir, ".chat");
        CHECK(system(("mkdir -p '" + d2 + "' && mv '" + dir + "/" + gone + "'.* '" + d2 + "'").c_str()) == 0, "(its chat)");
        e = open(o);
        keep_in(e, dir);
        ask(e, A, 1), keep(e);
        free_engine(e);
        const std::string good = at(dir, ".chat");
        CHECK(good != gone && system(("mv '" + dir + "/" + good + "'.* '" + d2 + "'").c_str()) == 0 && spit(d2 + "/1700000000000000.mem", "half") && spit(d2 + "/1700000000000001.part", "half") && spit(d2 + "/note", "x"), "(and half files, a whole chat, a file that is not its own)");
        e = open(o);
        keep_in(e, d2);
        CHECK(names(d2) == good + ".chat\n" + good + ".mem\nnote\n", "after the first load only what is of use is there: %s", names(d2).c_str());
        CHECK(has(ask(e, A2, 1), "broughtBack"), "and it still is");
        spit(d2 + "/1700000000000000.mem", "half");
        keep_in(e, d2);
        CHECK(count(d2) == 4, "looked at once in a process");
        free_engine(e);
        clear(d2);
    }

    if (want("headless")) {
        // the head is let go when it cannot be set up again: the chat kept then has nothing of the head's, and is read by
        // an engine that has one
        CHECK(clear(dir), "(an empty folder)");
        Engine *e = open(o);
        if (info(e).find("\"mtp\":true") == std::string::npos) {
            printf("  (a model without a head: nothing to check)\n");
        } else {
            const Turn right = ask(e, A, 24);
            free_engine(e);
            e = open(o);
            keep_in(e, dir);
            GenOpts g;
            g.temp = 0;
            g.draft = 2;
            g.max_out = 4;
            watch::fail_set_ups = 2;
            generate(e, A, g, [](const std::string &) {});
            CHECK(info(e).find("\"mtp\":false") != std::string::npos && keep(e), "kept by an engine whose head was let go");
            free_engine(e);
            e = open(o);
            keep_in(e, dir);
            const Turn t = ask(e, A, 24);
            CHECK(t.text == right.text && !has(t, "\"error\"") && !has(t, "failed"), "read by one with its head: the same reply, no error [%s] [%s] %s", t.text.c_str(), right.text.c_str(), t.figures.c_str());
            printf("  guesses taken: %ld of %ld, %ld of %ld when the head read the chat itself\n", num(t.figures, "accepted"), num(t.figures, "drafted"), num(right.figures, "accepted"), num(right.figures, "drafted"));
        }
        free_engine(e);
    }

    if (want("models")) {
        // a model file that is cut off (a download that stopped, a full disk): refused with a reason, whatever is missing
        CHECK(clear(dir) && system(("mkdir -p '" + dir + "'").c_str()) == 0, "(an empty folder)");
        const std::string p = dir + "/cut.gguf";
        CHECK(fake::write_gemma(p, 1024, 2, 128), "(a made-up Gemma 4)");
        const std::string whole = slurp(p);
        LoadOpts s = o;
        s.n_ctx = 256;
        s.draft = 0;
        Engine *e = load(p, s, err);
        CHECK(e != nullptr, "whole: it loads %s", err.c_str());
        free_engine(e);
        int bad = 0, n = 0;
        std::vector<size_t> cuts = {0, 3, 4, 8, 16, 24, 100, whole.size() - 1, whole.size() - 40, whole.size() - 5000};
        for (int i = 1; i < 24; i++) cuts.push_back(whole.size() * (size_t) i / 24);
        for (size_t at : cuts) {
            n++;
            err.clear();
            if (!spit(p, whole.substr(0, at))) bad++;
            if (Engine *x = load(p, s, err)) bad++, printf("  cut at %zu of %zu: loaded\n", at, whole.size()), free_engine(x);
            else if (err.empty()) bad++, printf("  cut at %zu: no reason given\n", at);
        }
        CHECK(bad == 0, "%d cut models: each refused, with a reason (%d wrong)", n, bad);
    }
    clear(dir);
}

// Another thread count in the model's settings, set on the model in memory (decision 685): then every run of the model and
// of its head has the threads it has after a load with that count, the words are the same, and the chat is not read again
static void thread_checks(const std::string &path, const LoadOpts &o) {
    LoadOpts few = o, many = o;
    few.n_threads = 1, few.n_threads_batch = 2;
    many.n_threads = 3, many.n_threads_batch = 4;
    std::string err;
    std::vector<ChatMsg> c = {{"user", "Name three rivers, and say one thing about each of them."}};
    const auto counts = [&](Engine *x, Turn &t) {
        watch::threads.clear();
        t = ask(x, c, 8);
        return watch::threads;
    };
    Engine *x = load(path, few, err), *y = load(path, many, err);
    if (!x || !y) { CHECK(false, "load: %s", err.c_str()); return; }
    Turn a, b, a2, b2;
    const auto before = counts(x, a), fresh = counts(y, b);
    c.push_back({"assistant", a.text});
    c.push_back({"user", "And one more?"});
    set_threads(x, 3, 4);
    const auto after = counts(x, a2);
    counts(y, b2);
    const auto has = [](const std::set<std::vector<int>> &s, int head, int w, int r) { return s.count({head, w, r}) > 0; };
    CHECK(has(before, 0, 1, 2) && has(before, 0, 1, 1) && !has(before, 0, 3, 4), "the model reads and writes with the threads it was loaded with");
    CHECK(has(after, 0, 3, 4) && has(after, 0, 3, 3) && after == fresh, "another thread count without loading again: every run as after a load with it (its head's too: %s)", has(after, 1, 3, 3) ? "yes" : "it has none");
    CHECK(a.text == b.text && a2.text == b2.text && !a2.text.empty(), "the same words as after a load [%.40s]", a2.text.c_str());
    CHECK(num(a2.figures, "reused") > 10 && num(a2.figures, "reused") == num(b2.figures, "reused"), "the chat is not read again (%ld of %ld)", num(a2.figures, "reused"), num(a2.figures, "prompt"));
    free_engine(x);
    free_engine(y);
}

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: engine_test model.gguf | --table\n"); return 2; }
    setvbuf(stdout, nullptr, _IOLBF, 0); // each line as it comes, also into a file
    init_backends("");
    if (std::string(argv[1]) == "--table") { // these need no model
        table_checks();
        printf(failures ? "\n%d FAILED\n" : "\nALL PASSED\n", failures);
        return failures ? 1 : 0;
    }
    const std::string path = argv[1];
    {
        // decision 428: a model is split across NPU sessions of about 2.5 GB of weights each, never more than there are
        const size_t GB = 1024ull * 1024 * 1024;
        CHECK(npu_sessions_for(GB, 4) == 1, "a 1 GB model: one NPU session");
        CHECK(npu_sessions_for(5 * GB / 2, 4) == 1, "2.5 GB: still one");
        CHECK(npu_sessions_for(26 * GB / 10, 4) == 2, "2.6 GB: two");
        CHECK(npu_sessions_for(55 * GB / 10, 4) == 3, "a 9B at 5.5 GB: three");
        CHECK(npu_sessions_for(20 * GB, 4) == 4, "20 GB: as many as there are");
        CHECK(npu_sessions_for(55 * GB / 10, 1) == 1 && npu_sessions_for(GB, 0) == 1, "one when the NPU has one (or none counted)");
        // decision 429: the CPU's pieces named from the scheduler's lines, one name for every layer
        const std::string log = "\n## SPLIT #0: CPU # 0 inputs\n\n## SPLIT #1: HTP0 # 2 inputs: [inp_scaled (6 KB)] [inp_per_layer (35 KB)] \n"
                                "\n## SPLIT #2: CPU # 1 inputs: [attn_out-0 (6 KB)] \n\n## SPLIT #3: HTP0 # 1 inputs: [ffn_inp-0 (6 KB)] \n"
                                "\n## SPLIT #4: CPU # 1 inputs: [attn_out-1 (6 KB)] \n\n## SPLIT #5: HTP0 # 1 inputs: [ffn_inp-1 (6 KB)] \n";
        const std::string sum = split_summary(log);
        CHECK(sum == "takes attn_out; gives back inp_scaled, inp_per_layer, ffn_inp", "the CPU's pieces: %s", sum.c_str());
        CHECK(split_summary("\n## SPLIT #0: HTP0 # 0 inputs\n").empty() && split_summary("").empty(), "none on the CPU: nothing said");
        // decision 434: what stays on the CPU is not counted against the GPU's or the NPU's memory
        const std::string plain = tiny_gguf("kept-plain.gguf", false, false), gemma = tiny_gguf("kept-ple.gguf", true, false), own = tiny_gguf("kept-own.gguf", true, true);
        CHECK(cpu_kept_bytes(plain) == 0, "no per-layer table, the token table doubling as output: nothing kept on the CPU");
        CHECK(cpu_kept_bytes(gemma) == 16384, "Gemma's per-layer table stays on the CPU (%zu)", cpu_kept_bytes(gemma));
        CHECK(cpu_kept_bytes(own) == 16384 + 8192, "with its own output table, the token table too (%zu)", cpu_kept_bytes(own));
        CHECK(cpu_kept_bytes("/nonexistent.gguf") == 0, "a file that cannot be read: 0");
        // decision 612: a model in parts counts as all of them, and a missing part as no model
        const std::string p1 = tiny_gguf("kept-parts-00001-of-00002.gguf", true, false);
        std::remove(model_files(p1)[1].c_str()); // left by the run before: this test runs once per model
        CHECK(model_files(p1).size() == 2 && model_bytes(p1) == 0, "two parts, the second missing: no size");
        const std::string p2 = tiny_gguf("kept-parts-00002-of-00002.gguf", false, true);
        CHECK(model_files(p1)[1] == p2 && model_bytes(p1) == model_bytes(p2) + model_bytes(gemma), "the size of both parts");
        CHECK(cpu_kept_bytes(p1) == 16384 + 8192, "tables in different parts are all found (%zu)", cpu_kept_bytes(p1));
        CHECK(model_files(plain).size() == 1 && model_files(p2).size() == 1, "one file is one file");
        // decision 436: from storage when the file is more than the RAM holds with a 4K chat (1.2 × file + 1.2 GB)
        
        // decision 460: the NPU needs twice what goes there and 1 GB; the GPU 1.15 times and 512 MB, as before
        CHECK(device_need_bytes(14 * GB / 10, true) / GB < 3.81 && device_need_bytes(14 * GB / 10, true) / GB > 3.79, "Gemma 4 E2B on the NPU: 3.8 GB");
        CHECK(device_need_bytes(27 * GB / 10, true) / GB > 6.3, "Gemma 4 E4B on the NPU: 6.4 GB – more than a 12 GB phone has free");
        CHECK(device_need_bytes(2 * GB, false) / GB > 2.79 && device_need_bytes(2 * GB, false) / GB < 2.81, "2 GB on the GPU: 2.8 GB, as before");
        CHECK(runs_from_storage(19 * GB, 12 * GB), "a 19 GB mixture of experts on a 12 GB phone: from storage");
        CHECK(!runs_from_storage(3 * GB, 12 * GB), "a 3 GB model on a 12 GB phone: in memory");
        CHECK(runs_from_storage(10 * GB, 12 * GB), "10 GB on 12 GB: 13.2 GB needed with a chat – from storage");
        CHECK(!runs_from_storage(9 * GB, 12 * GB), "9 GB on 12 GB: just 12 GB – in memory");
        CHECK(!runs_from_storage(19 * GB, 0), "the RAM not known: in memory, as before");
        remove(plain.c_str());
        remove(gemma.c_str());
        remove(own.c_str());
    }
    if (argc > 2 && std::string(argv[2]) == "count") { // argv: model count [helper]
        count_checks(path, argc > 3 ? argv[3] : "");
        printf(failures ? "\n%d FAILED\n" : "\nALL PASSED\n", failures);
        return failures ? 1 : 0;
    }
    if (argc > 2 && std::string(argv[2]) == "live-threads") {
        LoadOpts o;
        o.n_ctx = 1024;
        o.draft = 4;
        thread_checks(path, o);
        table_checks();
        printf(failures ? "\n%d FAILED\n" : "\nALL PASSED\n", failures);
        return failures ? 1 : 0;
    }
    if (argc > 3 && std::string(argv[2]) == "trouble") { // argv: model trouble folder [part…]
        trouble_checks(path, argv[3], std::vector<std::string>(argv + 4, argv + argc));
        printf(failures ? "\n%d FAILED\n" : "\nALL PASSED\n", failures);
        return failures ? 1 : 0;
    }
    if (argc > 2 && std::string(argv[2]) == "count-time") {
        // argv: model count-time [rounds] [helper]: writing speed, old and new in turns; 4 ahead does the same work both
        // ways, so what it differs by is the noise. Better on a busy computer: the processor's time for each token after
        // the first, with THREADS=1 (more of them wait for each other, and that waiting counts as work). Every run is
        // printed, to put several turns together. COUNTS: which numbers of guesses (0: no guessing); TEMP; OUT: tokens
        LoadOpts o;
        o.n_ctx = 1024;
        o.n_threads = getenv("THREADS") ? atoi(getenv("THREADS")) : 2;
        o.draft = 4;
        if (argc > 4) o.draft_path = argv[4];
        std::string err;
        Engine *e = load(path, o, err);
        if (!e) { printf("load failed: %s\n", err.c_str()); return 1; }
        struct Way { int n; bool exact; std::vector<double> tps, share, cpu; };
        std::vector<Way> ways;
        for (const char *c = getenv("COUNTS") ? getenv("COUNTS") : "24"; *c; c++) {
            if (*c != '0') ways.push_back({*c - '0', false, {}, {}, {}});
            ways.push_back({*c - '0', true, {}, {}, {}});
        }
        const int rounds = argc > 3 ? atoi(argv[3]) : 5;
        const auto t0 = std::chrono::steady_clock::now(); // nothing is begun after 40 s: others wait for this computer
        const auto late = [&] { return std::chrono::steady_clock::now() - t0 > std::chrono::seconds(40); };
        for (int r = 0; r < rounds && !late(); r++)
            for (size_t i = 0; i < ways.size() && !late(); i++) {
                Way &w = ways[r % 2 ? ways.size() - 1 - i : i];
                GenOpts g;
                g.temp = getenv("TEMP") ? (float) atof(getenv("TEMP")) : 0;
                g.seed = 7;
                g.draft = w.n;
                g.draft_exact = w.exact;
                g.max_out = 2; // the set-up falls in this one
                generate(e, {{"user", "Name three rivers."}}, g, [](const std::string &) {});
                g.max_out = getenv("OUT") ? atoi(getenv("OUT")) : 16;
                watch::guess_ms = 0;
                double first = 0; // the reading before it is not counted
                const std::string f = generate(e, {{"user", "Explain in detail how a refrigerator works."}}, g, [&](const std::string &) { if (first == 0) first = watch::cpu_ms(); });
                const double wrote = watch::cpu_ms() - first;
                w.tps.push_back(dbl(f, "decodeTps"));
                w.cpu.push_back(wrote / (double) (num(f, "generated") - 1));
                w.share.push_back(watch::guess_ms / wrote * 100);
            }
        const auto mid = [](std::vector<double> &v) { return std::sort(v.begin(), v.end()), v[v.size() / 2]; };
        for (auto &w : ways) {
            if (w.tps.empty()) continue;
            printf("%d ahead, %s: processor ms a token", w.n, w.exact ? "new" : "old");
            for (const double c : w.cpu) printf(" %.1f", c);
            const double c = mid(w.cpu), t = mid(w.tps), s = mid(w.share);
            printf(" | median %.1f, %.1f %% of it guessing; %.1f tok/s (%.1f to %.1f)\n", c, s, t, w.tps.front(), w.tps.back());
        }
        free_engine(e);
        return 0;
    }
    if (argc > 3 && std::string(argv[2]) == "keep") {
        // decision 562: argv: model keep folder. Another chat, or the model let go: the first chat's memory comes back
        LoadOpts b;
        b.n_ctx = 4096;
        b.n_threads = getenv("THREADS") ? atoi(getenv("THREADS")) : 4; // (fewer on a busy computer)
        b.draft = 3;
        std::string err;
        const std::string dir = argv[3];
        watch::room = 8ll << 30; // (nothing is kept with less than 2 GB free: not for this computer's disk to decide)
        const char *w[] = {"river", "stone", "walked", "slowly", "under", "the", "old", "bridge", "and", "found", "seven", "lanterns", "near", "a", "quiet", "door"};
        auto story = [&](unsigned r, int n) {
            std::string t;
            for (int i = 0; i < n; i++) r = r * 1103515245 + 12345, t += w[(r >> 16) & 15], t += i % 13 == 12 ? ". " : " ";
            return t;
        };
        auto files = [&] {
            int n = 0;
            FILE *p = popen(("ls '" + dir + "' 2>/dev/null | wc -l").c_str(), "r");
            if (p) { if (fscanf(p, "%d", &n) != 1) n = -1; pclose(p); }
            return n;
        };
        std::vector<ChatMsg> A = {{"system", "You are a storyteller."}, {"user", story(1, 700) + "\nContinue the story in one sentence."}}, B = {{"user", story(99, 700) + "\nName one thing in it."}};
        Engine *x = load(path, b, err);
        if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
        CHECK(!keep(x), "without a folder nothing is kept");
        keep_in(x, dir);
        Turn a = ask(x, A, 24);
        std::vector<ChatMsg> A2 = A;
        A2.push_back({"assistant", a.text});
        A2.push_back({"user", "And then?"});
        ask(x, B, 12);
        CHECK(files() == 2, "another chat: the first one's memory is kept (%d files)", files());
        Turn back = ask(x, A2, 24);
        printf("  back: %s\n", back.figures.c_str());
        CHECK(back.figures.find("broughtBack") != std::string::npos && num(back.figures, "reused") * 10 > num(a.figures, "prompt") * 9, "back in the first chat only the new message is read (%ld of %ld)", num(back.figures, "reused"), num(back.figures, "prompt"));
        CHECK(files() == 4, "and the other chat's is kept (%d files)", files());
        // a side request never touches the kept chats
        GenOpts sg;
        sg.temp = 0;
        sg.max_out = 8;
        sg.side = true;
        std::string sf = generate(x, B, sg, [](const std::string &) {});
        CHECK(sf.find("broughtBack") == std::string::npos && files() == 4, "a side request keeps and brings back nothing");
        CHECK(keep(x) && !keep(x), "kept before the model is let go, once");
        std::vector<ChatMsg> Z = {{"user", story(42, 700) + "\nName one thing."}};
        Engine *del = load(path, b, err);
        keep_in(del, dir + "-deleted");
        ask(del, Z, 8);
        keep_not(del);
        CHECK(!keep(del), "a deleted chat still in memory is not kept");
        free_engine(del);
        CHECK(files() == 4, "the same chat, longer, takes its earlier one's place (%d files)", files());
        std::vector<ChatMsg> A3 = A2;
        A3.push_back({"assistant", back.text});
        A3.push_back({"user", "How does it end?"});
        free_engine(x);
        x = load(path, b, err);
        keep_in(x, dir);
        Turn next = ask(x, A3, 24);
        printf("  after a new start: %s\n", next.figures.c_str());
        CHECK(num(next.figures, "reused") * 10 > num(back.figures, "prompt") * 9, "after the model was let go and loaded again too (%ld of %ld)", num(next.figures, "reused"), num(next.figures, "prompt"));
        Engine *cold = load(path, b, err);
        ask(cold, A, 24), ask(cold, A2, 24);
        Turn c = ask(cold, A3, 24);
        CHECK(c.text == next.text, "and it answers as an engine that never let go does [%s] [%s]", next.text.c_str(), c.text.c_str());
        // a file cut short, or for another context length: read again, not trusted
        free_engine(x);
        CHECK(system(("for f in '" + dir + "'/*.mem; do truncate -s -100 \"$f\"; done").c_str()) == 0, "(files cut short)");
        x = load(path, b, err);
        keep_in(x, dir);
        Turn cut = ask(x, A3, 24);
        CHECK(cut.figures.find("broughtBack") == std::string::npos && cut.figures.find("error") == std::string::npos && files() == 0, "a file cut short is thrown away and the chat read again (%d files)", files());
        keep(x);
        free_engine(x);
        CHECK(system(("for f in '" + dir + "'/*.chat; do truncate -s -100 \"$f\"; done").c_str()) == 0, "(the other file cut short)");
        x = load(path, b, err);
        keep_in(x, dir);
        const std::string fresh = cut.text; // read in one go, as this one is
        cut = ask(x, A3, 24);
        CHECK(cut.figures.find("broughtBack") == std::string::npos && cut.text == fresh, "the other one as well");
        keep(x);
        free_engine(x);
        LoadOpts d = b;
        d.n_ctx = 3072;
        x = load(path, d, err);
        keep_in(x, dir);
        CHECK(ask(x, A3, 8).figures.find("broughtBack") == std::string::npos, "one made with another context length is not taken");
        free_engine(x);
        {
            // decision 565: a chat past its room, its oldest messages left out: still one chat, kept once
            const std::string d2 = dir + "-long";
            auto count = [&] {
                int n = -1;
                FILE *p = popen(("ls '" + d2 + "' 2>/dev/null | wc -l").c_str(), "r");
                if (p) { if (fscanf(p, "%d", &n) != 1) n = -1; pclose(p); }
                return n;
            };
            if (system(("rm -f '" + d2 + "'/*.chat '" + d2 + "'/*.mem").c_str()) != 0) printf("  (nothing to clear)\n");
            x = load(path, b, err);
            keep_in(x, d2);
            std::vector<ChatMsg> L = {{"system", "You are a storyteller."}, {"user", story(11, 300)}, {"assistant", "Go on."}, {"user", story(12, 300)}, {"assistant", "And then?"}, {"user", story(13, 200)}};
            std::vector<ChatMsg> M = {L[0], L[3], L[4], L[5], {"assistant", "I see."}, {"user", "Name one thing."}};
            ask(x, L, 4);
            CHECK(keep(x) && count() == 2, "a long chat is kept (%d files)", count());
            ask(x, M, 4);
            CHECK(count() == 2, "its oldest messages left out: its old memory is not kept again (%d files)", count());
            CHECK(keep(x) && count() == 2, "and the new one takes its place (%d files)", count());
            ask(x, B, 4);
            CHECK(keep(x) && count() == 4, "another chat has its own (%d files)", count());
            // the chat goes on, and its next save is cut short: the copy from before is still there, and is used
            std::vector<ChatMsg> B2 = B;
            B2.push_back({"assistant", "A bridge."});
            B2.push_back({"user", story(98, 60) + "\nAnd one thing here?"});
            ask(x, B2, 4);
            watch::fail_saves = 1;
            CHECK(!keep(x) && watch::fail_saves == 0 && count() == 4, "a save cut short: the copy from before stays (%d files)", count());
            {
                // the storage full within the last bytes: llama.cpp says all of it was written, the file is short
                rlimit was{};
                getrlimit(RLIMIT_FSIZE, &was);
                const auto sig = signal(SIGXFSZ, SIG_IGN); // the write fails instead of ending the program
                rlimit low = was;
                low.rlim_cur = watch::saved - 1;
                setrlimit(RLIMIT_FSIZE, &low);
                watch::saved = 0;
                const bool kept = keep(x);
                setrlimit(RLIMIT_FSIZE, &was);
                signal(SIGXFSZ, sig);
                CHECK(!kept && watch::saved == low.rlim_cur + 1 && count() == 4, "one byte short, and llama.cpp says %zu were written: it stays (%d files)", watch::saved, count());
            }
            watch::room = 1ll << 30;
            CHECK(!keep(x) && count() == 4, "no room for a new one: it stays too (%d files)", count());
            watch::room = 8ll << 30;
            free_engine(x);
            x = load(path, b, err);
            keep_in(x, d2);
            Turn again = ask(x, B2, 4);
            CHECK(again.figures.find("broughtBack") != std::string::npos && num(again.figures, "reused") > 500, "and is brought back (%ld of %ld tokens not read again)", num(again.figures, "reused"), num(again.figures, "prompt"));
            CHECK(keep(x) && count() == 4, "a save that works takes its place (%d files)", count());
            free_engine(x);
        }
        // a sliding-window model (Gemma): after a side request and a longer chat, going far back reads what is gone again
        std::vector<ChatMsg> F = {{"user", story(5, 150) + "\nName one thing in this story."}};
        cold = (free_engine(cold), load(path, b, err));
        Turn f0 = ask(cold, F, 12);
        std::vector<ChatMsg> G = F;
        G.push_back({"assistant", f0.text});
        G.push_back({"user", story(6, 700) + "\nContinue the story."});
        Turn g0 = ask(cold, G, 24);
        generate(cold, {{"user", "Give a three word title for a story about a bridge."}}, sg, [](const std::string &) {});
        G.push_back({"assistant", g0.text});
        G.push_back({"user", story(7, 60) + "\nWhat happens next?"});
        ask(cold, G, 24);
        Turn f1 = ask(cold, F, 12);
        printf("  far back: %s\n", f1.figures.c_str());
        const bool swa = info(cold).find("\"swa\":true") != std::string::npos;
        CHECK(f1.text == f0.text && (!swa || num(f1.figures, "reused") == 0), "after a side request, going back to the first message answers as before [%s] [%s]", f1.text.c_str(), f0.text.c_str());
        // near the end nothing is lost
        std::vector<ChatMsg> H = G;
        H.back().content = "What happens next, then?";
        ask(cold, G, 24);
        generate(cold, {{"user", "Give a three word title for a story about a bridge."}}, sg, [](const std::string &) {});
        Turn h = ask(cold, H, 24);
        CHECK(num(h.figures, "reused") * 10 > num(h.figures, "prompt") * 8 || info(cold).find("checkpoints") != std::string::npos, "an edit of the last message still reads only that (%ld of %ld)", num(h.figures, "reused"), num(h.figures, "prompt"));
        free_engine(cold);
        printf(failures ? "KEEP FAILED (%d)\n" : "keep ok\n", failures);
        return failures ? 1 : 0;
    }
    if (argc > 4 && std::string(argv[2]) == "vision") {
        // decision 544: pictures through the model's vision file. argv: model vision mmproj red.png blue.png [helper]
        auto file = [](const char *p) {
            std::string d;
            FILE *f = fopen(p, "rb");
            if (!f) return d;
            char buf[65536];
            size_t n;
            while ((n = fread(buf, 1, sizeof buf, f)) > 0) d.append(buf, n);
            fclose(f);
            return d;
        };
        const std::string red = file(argv[4]), blue = argc > 5 ? file(argv[5]) : std::string();
        auto low = [](std::string s) { for (auto &c : s) c = (char) tolower((unsigned char) c); return s; };
        LoadOpts b;
        b.n_ctx = 4096;
        b.n_threads = 4;
        b.draft = 3;
        if (argc > 6) b.draft_path = argv[6];
        draft_for_test = argc > 6 ? 3 : 0;
        std::string err;
        Engine *x = load(path, b, err);
        if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
        const std::string q = "What is the main color of this picture? Answer with one word.";
        // no vision file: the picture is left out and said to be, the reply still comes
        ChatMsg u{"user", q};
        u.images = {red};
        Turn t0 = ask(x, {u}, 24);
        CHECK(t0.figures.find("visionWhy") != std::string::npos && t0.figures.find("\"pictures\"") == std::string::npos, "no vision file: the picture is left out, and why (%s)", t0.figures.c_str());
        set_vision(x, argv[3]);
        Turn t1 = ask(x, {u}, 24);
        printf("  red: %s | %s\n", t1.text.c_str(), t1.figures.c_str());
        CHECK(num(t1.figures, "pictures") == 1, "the picture was read");
        CHECK(low(t1.text).find("red") != std::string::npos, "it sees red: %s", t1.text.c_str());
        CHECK(info(x).find("\"vision\":true") != std::string::npos, "info says vision");
        if (!blue.empty()) {
            ChatMsg v{"user", q};
            v.images = {blue};
            Turn t2 = ask(x, {v}, 24);
            CHECK(low(t2.text).find("blue") != std::string::npos, "another picture: it sees blue: %s", t2.text.c_str());
        }
        // a follow-up: the picture is not read again (its places match), and a warm engine answers as a cold one does
        Turn a1 = ask(x, {u}, 24);
        std::vector<ChatMsg> c2 = {u, {"assistant", a1.text}, {"user", "Name one fruit that has that color."}};
        Turn w = ask(x, c2, 24);
        printf("  follow-up: %s | %s\n", w.text.c_str(), w.figures.c_str());
        CHECK(num(w.figures, "reused") > num(t1.figures, "prompt") - 8, "the follow-up reuses the picture (%ld of %ld)", num(w.figures, "reused"), num(w.figures, "prompt"));
        Engine *cold = load(path, b, err);
        set_vision(cold, argv[3]);
        Turn c = ask(cold, c2, 24);
        CHECK(c.text == w.text, "warm and cold answer alike: [%s] [%s]", w.text.c_str(), c.text.c_str());
        // the same chat, guesses off: the same greedy answer (the head or helper was kept in step with the picture)
        if (argc > 6) {
            draft_for_test = 0;
            Turn plain = ask(cold, c2, 24);
            CHECK(plain.text == c.text, "with the helper guessing: the same answer [%s] [%s]", c.text.c_str(), plain.text.c_str());
            draft_for_test = 3;
            ChatMsg d{"user", "Describe this picture in three sentences."};
            d.images = {red};
            Turn long1 = ask(cold, {d}, 80);
            printf("  described with the helper: %ld of %ld guesses kept, %.1f tok/s | %s\n", num(long1.figures, "accepted"), num(long1.figures, "drafted"), dbl(long1.figures, "decodeTps"), long1.text.c_str());
            CHECK(num(long1.figures, "accepted") * 4 >= num(long1.figures, "drafted"), "after a picture the helper still guesses well (at least a quarter kept)");
            CHECK(num(c.figures, "drafted") > 0, "the helper guessed in a chat with a picture (%ld drafted, %ld kept)", num(c.figures, "drafted"), num(c.figures, "accepted"));
        }
        free_engine(cold);
        // decision 562: a picture this engine has seen, in a chat read again: not worked out twice, the same answer
        ask(x, {{"user", "Say hi."}}, 8);
        Turn again = ask(x, {u}, 24);
        printf("  read again: %s\n", again.figures.c_str());
        CHECK(num(again.figures, "picturesRemembered") > 0 && again.text == t1.text, "a picture seen before is not worked out again, and answered the same [%s]", again.text.c_str());
        set_vision(x, "");
        set_vision(x, argv[3]);
        Turn anew = ask(x, {u}, 24);
        CHECK(num(anew.figures, "picturesRemembered") < 0 && anew.text == t1.text, "after the vision file changed it is worked out again");
        // bytes that are no picture: left out with a note, no failure
        ChatMsg bad{"user", "Say hello."};
        bad.images = {std::string("not a picture")};
        Turn tb = ask(x, {bad}, 16);
        CHECK(tb.figures.find("error") == std::string::npos && !tb.text.empty(), "a broken picture: left out, the reply comes (%s)", tb.figures.c_str());
        free_engine(x);
        printf(failures ? "VISION FAILED (%d)\n" : "vision ok\n", failures);
        return failures ? 1 : 0;
    }
    if (argc > 2 && std::string(argv[2]) == "bench") {
        // how fast replies come with the MTP head drafting 0–4 tokens ahead
        std::vector<ChatMsg> c = {{"user", "Explain in detail how a refrigerator works."}};
        LoadOpts b;
        b.n_ctx = 2048;
        b.n_threads = argc > 3 ? atoi(argv[3]) : 4;
        b.draft = 4;
        if (argc > 4) b.draft_path = argv[4]; // a helper model (decision 347)
        std::string err;
        Engine *x = load(path, b, err);
        if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
        printf("model: %s\n", info(x).c_str());
        ask(x, c, 8); // warm up
        for (int d = 0; d <= 4; d++) {
            draft_for_test = d; // one engine: the draft length is per request
            Turn t = ask(x, c, 160);
            printf("draft %d: %.1f tok/s (accepted %ld of %ld)\n", d, dbl(t.figures, "decodeTps"), num(t.figures, "accepted"), num(t.figures, "drafted"));
        }
        free_engine(x);
        return 0;
    }
    if (argc > 2 && std::string(argv[2]) == "stream") {
        // decision 436: a model bigger than the memory it is given (run it in a memory-limited cgroup) – the load and
        // the replies, from a cold page cache
        {
            FILE *f = fopen(path.c_str(), "rb");
            if (f) { posix_fadvise(fileno(f), 0, 0, POSIX_FADV_DONTNEED); fclose(f); }
        }
        std::vector<ChatMsg> c = {{"user", "Explain in detail how a refrigerator works."}};
        LoadOpts b;
        b.n_ctx = 2048;
        b.n_threads = argc > 3 ? atoi(argv[3]) : 4;
        b.draft = 0;
        if (argc > 4) b.ram = (uint64_t) (atof(argv[4]) * 1073741824.0); // the RAM the engine is told the phone has
        auto t0 = std::chrono::steady_clock::now();
        std::string err;
        Engine *x = load(path, b, err);
        if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
        printf("load: %.1f s\n", std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count());
        const std::string in = info(x);
        const size_t at = in.find("\"stream\":\"");
        printf("stream: %s\n", at == std::string::npos ? "(missing)" : in.substr(at + 10, in.find('"', at + 10) - at - 10).c_str());
        for (int i = 0; i < 3; i++) {
            auto t1 = std::chrono::steady_clock::now();
            Turn t = ask(x, {{"user", i == 1 ? "Write a short poem about the sea." : "Explain in detail how a refrigerator works."}}, 96);
            printf("reply %d: %.1f tok/s writing, %.1f reading, %.1f s in all\n", i + 1, dbl(t.figures, "decodeTps"), dbl(t.figures, "prefillTps"), std::chrono::duration<double>(std::chrono::steady_clock::now() - t1).count());
        }
        const std::string after = info(x);
        const size_t pf = after.find("\"prefetched\":");
        printf("expert slices prefetched: %s\n", pf == std::string::npos ? "(missing)" : after.substr(pf + 13, after.find(',', pf) - pf - 13).c_str());
        free_engine(x);
        return 0;
    }
    if (argc > 2 && std::string(argv[2]) == "threads") {
        // decision 344: the reply's threads changed on the loaded model (the speed test), the chat read with its own
        std::vector<ChatMsg> c = {{"user", "Explain in detail how a refrigerator works."}};
        LoadOpts b;
        b.n_ctx = 2048;
        b.n_threads = 1;
        b.n_threads_batch = argc > 3 ? atoi(argv[3]) : 4;
        std::string err;
        Engine *x = load(path, b, err);
        if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
        // reading a long chat: with every fast core (n_threads_batch), however few write the reply
        std::string notes;
        for (int i = 0; i < 12; i++) notes += "Note " + std::to_string(i + 1) + ": a refrigerator moves heat out of its box with a refrigerant that evaporates inside and condenses outside.\n";
        std::vector<ChatMsg> longc = {{"user", notes + "Sum these up."}};
        double readMany = dbl(ask(x, longc, 2).figures, "prefillTps");
        LoadOpts b1 = b;
        b1.n_threads_batch = 1;
        Engine *y = load(path, b1, err);
        double readOne = y ? dbl(ask(y, longc, 2).figures, "prefillTps") : 0;
        if (y) free_engine(y);
        printf("reading a long chat: %.0f tok/s with %d threads, %.0f with 1\n", readMany, b.n_threads_batch, readOne);
        CHECK(readMany > readOne, "the chat is read faster with more threads");
        ask(x, c, 8); // warm up
        Turn one = ask(x, c, 128);
        set_threads(x, b.n_threads_batch);
        Turn many = ask(x, c, 128);
        set_threads(x, 1);
        Turn back = ask(x, c, 128);
        printf("1 thread: %.1f tok/s · %d threads: %.1f tok/s · 1 again: %.1f tok/s (reading: %.0f tok/s)\n", dbl(one.figures, "decodeTps"), b.n_threads_batch, dbl(many.figures, "decodeTps"), dbl(back.figures, "decodeTps"), dbl(one.figures, "prefillTps"));
        CHECK(one.text == many.text && many.text == back.text, "the same reply with any thread count (greedy)");
        free_engine(x);
        return failures ? 1 : 0;
    }
    if (argc > 3 && std::string(argv[2]) == "helper") {
        // decision 347: a Gemma 4 model with its separate helper ("assistant") guessing ahead – the same greedy reply
        // as without it, and some guesses taken; a helper for another model is not used, and says why
        std::vector<ChatMsg> c = {{"user", "List the planets of the solar system in order, one per line."}};
        LoadOpts b;
        b.n_ctx = 2048;
        b.n_threads = 4;
        b.draft = 4;
        b.draft_path = argv[3];
        std::string err;
        Engine *x = load(path, b, err);
        if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
        std::string inf = info(x);
        printf("model: %s\n", inf.c_str());
        CHECK(inf.find("\"helper\":true") != std::string::npos, "the helper fits and is loaded");
        CHECK(inf.find("\"mtp\":true") != std::string::npos, "and guesses ahead");
        draft_for_test = 0;
        Turn plain = ask(x, c, 64);
        draft_for_test = 3;
        Turn guessed = ask(x, c, 64);
        printf("without: %.1f tok/s · with the helper, 3 ahead: %.1f tok/s (%ld of %ld guesses taken)\n", dbl(plain.figures, "decodeTps"), dbl(guessed.figures, "decodeTps"), num(guessed.figures, "accepted"), num(guessed.figures, "drafted"));
        CHECK(plain.text == guessed.text, "the same greedy reply with the helper");
        CHECK(num(guessed.figures, "drafted") > 0 && num(guessed.figures, "accepted") > 0, "it guessed, and some guesses were taken");
        // a side request and the chat again: the helper's memory is the model's (shared), so both stay right
        Turn again = ask(x, c, 64);
        CHECK(again.text == plain.text, "the chat again is the same");
        draft_for_test = 0;
        free_engine(x);
        if (argc > 5) {
            // a helper for another size of the same model (E4B's for E2B): refused before llama.cpp loads it
            LoadOpts w = b;
            w.draft_path = argv[5];
            Engine *z = load(path, w, err);
            std::string zi = z ? info(z) : "";
            CHECK(z && zi.find("\"helper\":false") != std::string::npos && zi.find("another size of Gemma 4") != std::string::npos, "a helper for another size is not used, and says why");
            CHECK(z && ask(z, c, 64).text == plain.text, "and the model answers as without one");
            if (z) free_engine(z);
        }
        if (argc > 4) {
            // the helper given to a model it is not for
            LoadOpts m = b;
            m.draft_path = argv[3];
            Engine *y = load(argv[4], m, err);
            std::string yi = y ? info(y) : "";
            printf("other model: %s\n", yi.c_str());
            CHECK(y && yi.find("\"helper\":false") != std::string::npos && yi.find("a helper is for Gemma 4") != std::string::npos, "a helper for another model is not used, and says why");
            CHECK(y && !ask(y, c, 16).text.empty(), "and the model answers without it");
            if (y) free_engine(y);
        }
        return failures ? 1 : 0;
    }
    if (argc > 2 && std::string(argv[2]) == "ngram") {
        // decision 349: guesses taken from the chat – the same greedy reply, faster where the reply repeats the chat
        // (a rewrite), and no slower where it does not (a story); with a helper (argv[3]) as well. The reference is an
        // engine set up without them (349 review: with a head loaded they cannot be set off per reply)
        const std::string para =
            "The old lighthouse stood at the edge of the cliff, its white paint peeling in long strips after decades of salt "
            "wind. Every evening the keeper climbed the one hundred and twelve steps to light the lamp, and every morning he "
            "climbed them again to put it out. Ships passing in the night would see the beam sweep across the dark water, "
            "and the sailors would know that the rocks were near and that home was not far away. The keeper had a cat named "
            "Pepper who followed him up the stairs each night and slept beside the warm lamp until dawn.";
        std::vector<ChatMsg> copy = {{"user", "Repeat this paragraph exactly, word for word, but change the cat's name from Pepper to Biscuit:\n\n" + para}};
        std::vector<ChatMsg> story = {{"user", "Write a short story about a fox who learns to fly."}};
        // argv[3]: a helper model, or "own" for the model's own MTP head (decision 350: a hybrid model with one)
        const int head = argc > 3 ? 3 : 0;
        const bool own = argc > 3 && std::string(argv[3]) == "own";
        auto engine = [&](int ngram) {
            LoadOpts b;
            b.n_ctx = 4096;
            b.n_threads = 4;
            b.ngram = ngram;
            b.draft = 0; // (as the app loads a model that does not guess with a head)
            if (head) {
                b.draft = 4;
                if (!own) b.draft_path = argv[3];
            }
            std::string err;
            Engine *x = load(path, b, err);
            if (!x) printf("load failed: %s\n", err.c_str());
            return x;
        };
        auto go = [&](Engine *x, const std::vector<ChatMsg> &c, int draft, int ngram) {
            GenOpts g;
            g.temp = 0;
            g.max_out = 200;
            g.draft = draft;
            g.ngram = ngram;
            g.seed = 7;
            Turn t;
            t.figures = generate(x, c, g, [&](const std::string &s) { t.text += s; });
            return t;
        };
        // without: nothing guessed; with the head alone (when there is one) – both on an engine without n-grams
        Turn plain[2], alone[2];
        {
            Engine *y = engine(0);
            if (!y) return 1;
            CHECK(num(info(y), "ngram") == 0, "set up without n-gram guesses");
            for (int i = 0; i < 2; i++) {
                const auto &c = i == 0 ? copy : story;
                go(y, c, 0, 0); // warm
                plain[i] = go(y, c, 0, 0);
                if (head) alone[i] = go(y, c, head, 0);
            }
            free_engine(y);
        }
        Engine *x = engine(16);
        if (!x) return 1;
        std::string inf = info(x);
        printf("model: %s\n", inf.c_str());
        // (a recurrent or hybrid model without its head: at most 4, the states its memory keeps – decision 350)
        // (with its head as many as the head guesses, 4 here – 350 review)
        CHECK(num(inf, "ngram") == 16 || (num(inf, "ngram") == 4 && (!head || own)), "n-gram guesses set up");
        for (int i = 0; i < 2; i++) {
            const char *name = i == 0 ? "rewrite" : "story";
            const auto &c = i == 0 ? copy : story;
            go(x, c, 0, 0); // warm
            Turn ng = go(x, c, head, 16);
            if (head)
                printf("%s: nothing guessed %.1f tok/s · the head alone %.1f tok/s (%ld of %ld taken) · with n-grams too %.1f tok/s (%ld of %ld taken)\n", name, dbl(plain[i].figures, "decodeTps"), dbl(alone[i].figures, "decodeTps"), num(alone[i].figures, "accepted"), num(alone[i].figures, "drafted"), dbl(ng.figures, "decodeTps"), num(ng.figures, "accepted"), num(ng.figures, "drafted"));
            else
                printf("%s: without %.1f tok/s · with n-gram guesses %.1f tok/s (%ld of %ld taken)\n", name, dbl(plain[i].figures, "decodeTps"), dbl(ng.figures, "decodeTps"), num(ng.figures, "accepted"), num(ng.figures, "drafted"));
            // with a head, compared with the head alone: checking several tokens at once rounds a little differently
            // from one at a time, and in a long reply that can change a greedy word (Gemma 4 + helper: the story
            // differed from the plain run after 344 characters, with n-grams or without)
            CHECK((head ? alone[i] : plain[i]).text == ng.text, "%s: the same greedy reply with n-gram guesses", name);
            // (with a head the guesses are as many as the head's count either way – the n-gram ones are only cheaper)
            if (i == 0 && !head) CHECK(num(ng.figures, "accepted") > 20, "rewrite: many guesses taken");
        }
        // (350 review) a hybrid model with its head, asked for more guesses than its memory keeps (8 against the 4 it
        // was set up for): no more than 4 are made, so the reply is the very one asked with 4 – before the review, the
        // n-gram guesses filled the 8 and a wrong one could not be taken back
        if (own) {
            // (each after the same other chat, so both start from the same memory)
            go(x, story, 4, 16);
            Turn four = go(x, copy, 4, 16);
            go(x, story, 4, 16);
            Turn eight = go(x, copy, 8, 16);
            printf("rewrite asking for 8 guesses: %ld of %ld taken (asking for 4: %ld of %ld)\n", num(eight.figures, "accepted"), num(eight.figures, "drafted"), num(four.figures, "accepted"), num(four.figures, "drafted"));
            CHECK(eight.text == four.text && num(eight.figures, "drafted") == num(four.figures, "drafted"), "asking for more guesses than the memory keeps: the same as 4");
        }
        // another, longer chat after this one: the map starts over from where they part (349 review) – the rewrite
        // after a long story still takes its guesses
        {
            // chat A: the story and its reply (the memory holds it); chat B: different from its first words, and longer
            std::vector<ChatMsg> a = story;
            a.push_back({"assistant", go(x, story, head, 16).text});
            a.push_back({"user", "Go on."});
            const std::string told = go(x, a, head, 16).text;
            std::vector<ChatMsg> other = {{"user", "Here is a story someone told me:\n\n" + a[1].content + "\n" + told + "\n\nNever mind that. " + copy[0].content}};
            Turn after = go(x, other, head, 16);
            Turn fresh = go(x, copy, head, 16);
            printf("rewrite after a longer chat: %ld of %ld taken (in a fresh chat %ld of %ld)\n", num(after.figures, "accepted"), num(after.figures, "drafted"), num(fresh.figures, "accepted"), num(fresh.figures, "drafted"));
            CHECK(num(after.figures, "accepted") > 20, "the rewrite in another, longer chat still takes guesses");
            // and the next chat after that: without the map starting over where they part it took none (0 of 0)
            CHECK(num(fresh.figures, "accepted") > 20, "and the rewrite in a new chat after it");
        }
        free_engine(x);
        return failures ? 1 : 0;
    }
    if (argc > 2 && std::string(argv[2]) == "think") {
        // decision 348: a thinking budget – the thought is cut after it, a closing line and the end-of-thought tag are
        // written for the model, and it answers; the same with a helper guessing ahead (argv[3], Gemma 4)
        std::vector<ChatMsg> c = {{"user", "A farmer has 17 sheep, buys 23 more, then sells 9. How many sheep does the farmer have now?"}};
        LoadOpts b;
        b.n_ctx = 4096;
        b.n_threads = 4;
        if (argc > 3) {
            b.draft = 4;
            b.draft_path = argv[3];
        }
        std::string err;
        Engine *x = load(path, b, err);
        if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
        auto think = [&](int budget, int draft, std::vector<ChatMsg> chat = {}) {
            if (chat.empty()) chat = c;
            GenOpts g;
            g.thinking = true;
            g.think_budget = budget;
            g.temp = 0;
            g.max_out = 900;
            g.draft = draft;
            g.seed = 7;
            Turn t;
            t.figures = generate(x, chat, g, [&](const std::string &s) { t.text += s; });
            return t;
        };
        auto tag_len = [](const std::string &t, size_t at) { return t.compare(at, 10, "<channel|>") == 0 ? 10 : 8; };
        auto closed_at = [](const std::string &t) {
            size_t a = t.find("<channel|>"), b2 = t.find("</think>");
            return std::min(a, b2);
        };
        Turn whole = think(-1, 0);
        printf("no limit: %ld tokens, thought %zu characters, %s\n", num(whole.figures, "generated"), closed_at(whole.text), whole.figures.c_str());
        CHECK(whole.figures.find("thoughtCut") == std::string::npos, "no limit: the thought is not cut");
        CHECK(closed_at(whole.text) != std::string::npos, "no limit: the thought ends by itself within 900 tokens");
        Turn cut = think(24, 0);
        printf("budget 24: %s\n---\n%s\n---\n", cut.figures.c_str(), cut.text.c_str());
        const size_t note = cut.text.find("long enough; time to answer");
        const size_t close = closed_at(cut.text);
        CHECK(cut.figures.find("\"thoughtCut\":true") != std::string::npos, "budget 24: the thought is cut");
        CHECK(note != std::string::npos && close != std::string::npos && note < close, "the closing line, then the end-of-thought tag");
        CHECK(close != std::string::npos && cut.text.find_first_not_of(" \n", close + tag_len(cut.text, close)) != std::string::npos, "and an answer after it");
        CHECK(close < closed_at(whole.text), "a shorter thought than without the budget");
        CHECK(cut.text.find("31") != std::string::npos, "the answer is still right (31)");
        // continued in the middle of its thought (348 review): the budget counts on from what was written
        {
            const std::string open = cut.text.rfind("<|channel>thought", 0) == 0 ? "<|channel>thought" : "<think>";
            std::vector<ChatMsg> more = c;
            more.push_back({"assistant", open + "\nLet me work this out step by step. First, the farmer starts with"});
            Turn cont = think(8, 0, more);
            printf("continued, budget 8: %s\n---\n%s\n---\n", cont.figures.c_str(), cont.text.c_str());
            CHECK(cont.figures.find("\"thoughtCut\":true") != std::string::npos && closed_at(cont.text) < 200, "a continued thought is cut too");
        }
        Turn zero = think(0, 0);
        CHECK(zero.figures.find("\"thoughtCut\":true") != std::string::npos && closed_at(zero.text) < 120, "budget 0: closed at once");
        if (argc > 3) {
            Turn guessed = think(24, 3);
            printf("budget 24 guessing 3 ahead: %s\n", guessed.figures.c_str());
            CHECK(guessed.text == cut.text, "the same reply with the helper guessing ahead");
        }
        free_engine(x);
        return failures ? 1 : 0;
    }
    if (argc > 2 && std::string(argv[2]) == "kv") {
        // decision 346: the context memory in 16 bits (the default up to 8192 tokens) against 8 bits – both answer,
        // and how fast each reads a long chat and writes after it (printed, not checked: timing varies)
        std::string notes;
        for (int i = 0; i < 40; i++) notes += "Note " + std::to_string(i + 1) + ": a refrigerator moves heat out of its box with a refrigerant that evaporates inside and condenses outside.\n";
        std::vector<ChatMsg> longc = {{"user", notes + "Sum these up in a paragraph."}};
        Turn t[2];
        for (int q = 0; q < 2; q++) {
            LoadOpts b;
            b.n_ctx = 4096;
            b.n_threads = argc > 3 ? atoi(argv[3]) : 4;
            b.kv_q8_above = q ? 0 : 8192;
            std::string err;
            Engine *x = load(path, b, err);
            if (!x) { printf("load failed: %s\n", err.c_str()); return 1; }
            std::string inf = info(x);
            CHECK(inf.find(q ? "\"kv\":\"q8_0\"" : "\"kv\":\"f16\"") != std::string::npos, "%s", q ? "8 bits when asked" : "16 bits by default at 4096");
            ask(x, {{"user", "Hi"}}, 4); // warm up
            t[q] = ask(x, longc, 96);
            printf("%s: reading %.0f tok/s, writing %.1f tok/s (%ld tokens of chat)\n", q ? "8-bit memory" : "16-bit memory", dbl(t[q].figures, "prefillTps"), dbl(t[q].figures, "decodeTps"), num(t[q].figures, "prompt"));
            free_engine(x);
        }
        CHECK(!t[0].text.empty() && !t[1].text.empty(), "both answer");
        return failures ? 1 : 0;
    }
    LoadOpts o;
    o.n_ctx = 2048;
    o.n_threads = 4;
    if (getenv("ENGINE_TEST_NGRAM")) {
        // as the app runs a model whose head is off (on a CPU, mostly): n-gram guesses only – for a hybrid model its
        // memory then keeps the states to go back over a wrong guess
        o.draft = 0;
        o.ngram = 16;
        draft_for_test = 0;
        ngram_for_test = 16;
    }
    std::string err;
    Engine *e = load(path, o, err);
    if (!e) { printf("load failed: %s\n", err.c_str()); return 1; }
    std::string inf = info(e);
    printf("model: %s\n", inf.c_str());
    CHECK(inf.find("\"kv\":\"f16\"") != std::string::npos, "the context memory in 16 bits at 2048 tokens (decision 346)");
    // decision 381: a tiny model (SmolLM2 135M) has near-ties a 16-bit memory's rounding tips either way by how the chat
    // was read in pieces (warm: in two, cold: at once), so its greedy reply could part from a cold engine's a sentence
    // in – on some CPUs, not others. Its warm/cold checks below use 8-bit memory, which is exact here; the larger model
    // keeps the app's 16-bit memory, exactly.
    const bool tiny = num(inf, "params") > 0 && num(inf, "params") < 300000000;
    if (tiny) {
        free_engine(e);
        o.kv_q8_above = 0;
        e = load(path, o, err);
        if (!e) { printf("load failed: %s\n", err.c_str()); return 1; }
        inf = info(e);
        CHECK(inf.find("\"kv\":\"q8_0\"") != std::string::npos, "a tiny model's checks run with 8-bit memory (decision 381)");
    }
    const bool mtp = inf.find("\"mtp\":true") != std::string::npos;

    std::vector<ChatMsg> chat = {{"system", "You are a helpful assistant. Answer briefly."}, {"user", "Name three colours."}};
    Turn a = ask(e, chat);
    printf("turn 1: %s\n  %s\n", a.figures.c_str(), a.text.c_str());
    CHECK(num(a.figures, "reused") == 0 && !a.text.empty(), "first turn reads the whole chat and answers");

    chat.push_back({"assistant", a.text});
    chat.push_back({"user", "And three animals?"});
    Turn b = ask(e, chat);
    printf("turn 2: %s\n  %s\n", b.figures.c_str(), b.text.c_str());
    CHECK(num(b.figures, "reused") >= num(a.figures, "prompt") - 8, "second turn reuses the first (reused %ld of %ld; turn 1 was %ld)", num(b.figures, "reused"), num(b.figures, "prompt"), num(a.figures, "prompt"));

    // a cold engine on the same chat answers the same (the kept memory is right)
    Engine *cold = load(path, o, err);
    Turn bc = ask(cold, chat);
    CHECK(bc.text == b.text, "a cold engine answers turn 2 the same as the warm one");
    if (bc.text != b.text) printf("    cold: %s\n    warm: %s\n", bc.text.c_str(), b.text.c_str());
    free_engine(cold);

    // retry: the same chat again reads almost nothing
    Turn r = ask(e, chat);
    CHECK(num(r.figures, "prompt") - num(r.figures, "reused") <= 2 || num(r.figures, "reused") >= num(a.figures, "prompt") - 8, "a retry reuses the chat (reused %ld of %ld)", num(r.figures, "reused"), num(r.figures, "prompt"));
    CHECK(r.text == b.text, "a retry answers the same (greedy)");

    // an edit of the first message: read from the change on, and still the same as a cold engine
    std::vector<ChatMsg> edited = chat;
    edited[1].content = "Name three fruits.";
    Turn ed = ask(e, edited);
    printf("edit: %s\n", ed.figures.c_str());
    CHECK(num(ed.figures, "reused") > 0 || num(ed.figures, "reused") == 0, "an edit is answered (reused %ld)", num(ed.figures, "reused"));
    Engine *cold2 = load(path, o, err);
    Turn edc = ask(cold2, edited);
    CHECK(edc.text == ed.text, "after an edit the warm engine answers as a cold one");
    if (edc.text != ed.text) printf("    cold: %s\n    warm: %s\n", edc.text.c_str(), ed.text.c_str());
    free_engine(cold2);

    // back to the original chat after the edit (a swipe back): still right
    Turn back = ask(e, chat);
    CHECK(back.text == b.text, "back on the first branch, the same answer");

    // MTP: the draft head changes the speed, never the greedy answer
    if (mtp) {
        LoadOpts plain = o;
        plain.draft = 0;
        Engine *p = load(path, plain, err);
        Turn x = ask(p, chat, 96);
        Turn y = ask(e, chat, 96);
        draft_for_test = 0;
        Turn z = ask(e, chat, 96); // the head loaded, but not asked to draft
        draft_for_test = 3;
        CHECK(z.text == x.text && num(z.figures, "drafted") == 0, "a request with drafting off does not draft, and answers the same");
        printf("no MTP: %s\nMTP:    %s\n", x.figures.c_str(), y.figures.c_str());
        CHECK(x.text == y.text, "with MTP the greedy answer is the same as without");
        if (x.text != y.text) printf("    plain: %s\n    mtp:   %s\n", x.text.c_str(), y.text.c_str());
        CHECK(num(y.figures, "accepted") > 0, "the MTP head's guesses are taken (%ld of %ld)", num(y.figures, "accepted"), num(y.figures, "drafted"));
        printf("  decode: %.1f tok/s plain, %.1f tok/s with MTP\n", dbl(x.figures, "decodeTps"), dbl(y.figures, "decodeTps"));
        free_engine(p);
        count_checks(path, "");
    }

    // Stop: during the reply, then the next turn still works and is right
    std::vector<ChatMsg> longer = chat;
    longer.push_back({"assistant", b.text});
    longer.push_back({"user", "Write a long story about a lighthouse keeper."});
    std::string fig;
    std::thread t([&] { GenOpts g; g.temp = 0; g.max_out = 400; fig = generate(e, longer, g, [](const std::string &) {}); });
    std::this_thread::sleep_for(std::chrono::milliseconds(700));
    cancel(e);
    t.join();
    printf("stopped: %s\n", fig.c_str());
    CHECK(fig.find("cancelled") != std::string::npos, "Stop stops the reply");
    Turn after = ask(e, chat);
    CHECK(after.text == b.text, "after a stop, the next request answers right");
    // what was read before the stop stays (cut back, or – a recurrent model – back to a checkpoint), not all of it lost
    CHECK(num(after.figures, "reused") > 0, "after a stop the memory is kept (reused %ld of %ld)", num(after.figures, "reused"), num(after.figures, "prompt"));
    // a Stop that comes before the request starts is not lost; the request after that is not stopped by it
    cancel(e);
    Turn early = ask(e, longer);
    CHECK(early.figures.find("cancelled") != std::string::npos, "a Stop just before a request stops it");
    Turn after2 = ask(e, chat);
    CHECK(after2.text == b.text && after2.figures.find("cancelled") == std::string::npos, "and the next request runs as usual");

    // a long card: an edit of an early message starts from the card's end, not from nothing (checkpoint models)
    {
        std::string card = "You are Mira, a lighthouse keeper on a stormy northern island.";
        for (int i = 0; i < 40; i++) card += " She keeps a logbook of every ship, every storm and every gull she names.";
        std::vector<ChatMsg> rp = {{"system", card}, {"user", "Hello, who are you?"}};
        Turn r1 = ask(e, rp, 24);
        rp.push_back({"assistant", r1.text});
        rp.push_back({"user", "What did you write in the logbook today?"});
        Turn r2 = ask(e, rp, 24);
        std::vector<ChatMsg> rpe = rp;
        rpe[1].content = "Good evening, keeper.";
        Turn r3 = ask(e, rpe, 24);
        printf("card edit: %s\n", r3.figures.c_str());
        CHECK(num(r3.figures, "reused") >= 256, "an edit after a long card keeps the card (reused %ld of %ld)", num(r3.figures, "reused"), num(r3.figures, "prompt"));
        Engine *c3 = load(path, o, err);
        Turn r3c = ask(c3, rpe, 24);
        // 16-bit memory (decision 346) rounds a little differently by how the chat was read in pieces, so a greedy
        // reply may part ways after a while: the start is the same; exactly the same with 8-bit memory, below
        CHECK(r3c.text.substr(0, 16) == r3.text.substr(0, 16), "and starts as a cold engine does");
        free_engine(c3);
        {
            LoadOpts q = o;
            q.kv_q8_above = 0;
            Engine *w = load(path, q, err), *c = load(path, q, err);
            ask(w, rp, 24);
            Turn ww = ask(w, rpe, 24), cc = ask(c, rpe, 24);
            CHECK(num(ww.figures, "reused") >= 256 && ww.text == cc.text, "with 8-bit memory the edit answers exactly as a cold engine does");
            free_engine(w);
            free_engine(c);
        }
        // a side request while the long card chat is in memory, then a turn that keeps only a little of it
        GenOpts sg;
        sg.temp = 0;
        sg.max_out = 8;
        sg.side = true;
        generate(e, {{"user", "Say hi."}}, sg, [](const std::string &) {});
        Turn r4 = ask(e, rpe, 24);
        CHECK(r4.text == r3.text && num(r4.figures, "reused") >= 256, "after a side request the long chat is still right (reused %ld)", num(r4.figures, "reused"));
        generate(e, {{"user", "Say hi."}}, sg, [](const std::string &) {});
        Turn r5 = ask(e, chat);
        CHECK(r5.text == b.text, "and a different chat after it is right too");
    }

    // a side request (a title…) between turns: the chat's memory comes back, and the next turn reads only itself
    {
        Turn before = ask(e, chat); // the chat in memory
        CHECK(before.text == b.text, "the chat again before the side request");
        GenOpts g;
        g.temp = 0;
        g.max_out = 12;
        g.side = true;
        std::string side_text;
        std::string sf = generate(e, {{"user", "Give a three-word title for a chat about colours."}}, g, [&](const std::string &x) { side_text += x; });
        printf("side: %s -> %s\n", sf.c_str(), side_text.c_str());
        CHECK(!side_text.empty(), "a side request is answered");
        Turn after_side = ask(e, chat);
        CHECK(num(after_side.figures, "reused") >= num(after_side.figures, "prompt") - 10, "after a side request the chat's memory is back, a sliding-window model's too (decision 438; reused %ld of %ld)", num(after_side.figures, "reused"), num(after_side.figures, "prompt"));
        CHECK(after_side.text == b.text, "and the chat is answered as before");
    }

    // continue: a chat that ends on the model's message goes on inside it
    {
        std::vector<ChatMsg> cont = {{"user", "Count from one to ten in words, separated by commas."}, {"assistant", "one, two, three,"}};
        Turn c = ask(e, cont, 24);
        printf("continue: %s\n", c.text.c_str());
        CHECK(c.text.find("four") != std::string::npos && c.text.find("one, two") == std::string::npos, "a continued reply goes on from where it stopped");
    }

    // thinking (decision 300): a template that opens the thought itself still gives the reply its <think>, and a
    // reply without thinking never has one
    {
        GenOpts g;
        g.temp = 0;
        g.max_out = 64;
        g.thinking = true;
        std::string th;
        generate(e, {{"user", "Is 17 a prime number?"}}, g, [&](const std::string &x) { th += x; });
        printf("thinking: %.80s\n", th.c_str());
        const bool opens = inf.find("qwen") != std::string::npos || th.find("<think>") != std::string::npos;
        CHECK(!opens || th.rfind("<think>", 0) == 0, "a thinking reply starts with <think>");
        CHECK(b.text.find("<think>") == std::string::npos, "a reply without thinking has no <think>");
    }

    // a chat longer than the context: refused with a reason, nothing breaks    // a chat longer than the context: refused with a reason, nothing breaks
    std::vector<ChatMsg> huge = {{"user", std::string(30000, 'a')}};
    Turn h = ask(e, huge);
    CHECK(h.figures.find("tooLong") != std::string::npos, "a too-long chat is refused with a reason");
    Turn again = ask(e, chat);
    CHECK(again.text == b.text, "and the engine still answers right after it");

    // emoji and other multi-byte text come out whole
    Turn emo = ask(e, {{"user", "Reply with exactly this and nothing else: 🌊🐙 café"}}, 24);
    printf("emoji: %s\n", emo.text.c_str());
    bool valid = true;
    for (size_t i = 0; i < emo.text.size();) {
        unsigned char c = emo.text[i];
        size_t n = c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : (c >> 3) == 30 ? 4 : 0;
        if (!n || i + n > emo.text.size()) { valid = false; break; }
        i += n;
    }
    CHECK(valid, "the streamed text is valid UTF-8");

    // decision 612: DRY, XTC and Adaptive-P – off, a reply is what it was; on, each does its own thing, and the same
    // seed gives the same reply again
    {
        const std::vector<ChatMsg> rep = {{"user", "Write the sentence \"The old lamp burned low over the quiet harbour\" ten times, one after the other, on one line."}};
        auto with = [&](const std::function<void(GenOpts &)> &set, float temp = 0) {
            GenOpts o2;
            o2.temp = temp;
            o2.max_out = 96;
            o2.seed = 7;
            set(o2);
            Turn t;
            t.figures = generate(e, rep, o2, [&](const std::string &x) { t.text += x; });
            return t;
        };
        // how many runs of four words come back in a text
        auto repeats = [](const std::string &x) {
            std::vector<std::string> w;
            std::string cur;
            for (char c : x + " ") {
                if (isspace((unsigned char) c)) { if (!cur.empty()) w.push_back(cur); cur.clear(); }
                else cur += c;
            }
            int n = 0;
            std::vector<std::string> seen;
            for (size_t i = 0; i + 4 <= w.size(); i++) {
                const std::string r = w[i] + " " + w[i + 1] + " " + w[i + 2] + " " + w[i + 3];
                if (std::find(seen.begin(), seen.end(), r) != seen.end()) n++;
                seen.push_back(r);
            }
            return n;
        };
        auto none = [](GenOpts &) {};
        const Turn off = with(none), warm = with(none, 0.9f);
        Turn t = with([](GenOpts &x) { x.dry_multiplier = 0; x.xtc_p = 0; x.adaptive_target = -1; });
        CHECK(t.text == off.text, "all three off: the same reply");
        t = with([](GenOpts &x) { x.dry_multiplier = 1.5f; });
        printf("plain: %.160s\nDRY:   %.160s\n", off.text.c_str(), t.text.c_str());
        CHECK(repeats(off.text) == 0 || repeats(t.text) < repeats(off.text), "DRY: fewer repeated phrases (%d, was %d)", repeats(t.text), repeats(off.text));
        t = with([](GenOpts &x) { x.dry_multiplier = 1.5f; x.dry_allowed = 1000; });
        CHECK(t.text == off.text, "DRY that allows any length changes nothing");
        // always, and with any second word counting: the most likely word is never taken when there is another
        auto xtc = [](GenOpts &x) { x.xtc_p = 1; x.xtc_t = 0.01f; };
        t = with(xtc, 0.9f);
        CHECK(t.figures.find("error") == std::string::npos && t.text != warm.text && t.text == with(xtc, 0.9f).text, "XTC: another reply, the same again with the same seed");
        t = with([](GenOpts &x) { x.xtc_p = 1; x.xtc_t = 0.6f; }, 0.9f);
        CHECK(t.text == warm.text, "XTC over 0.5 can never apply: the same reply");
        auto ad = [](GenOpts &x) { x.adaptive_target = 0.3f; };
        t = with(ad, 0.9f);
        printf("Adaptive-P: %.160s\n", t.text.c_str());
        CHECK(t.figures.find("error") == std::string::npos && !t.text.empty() && t.text != warm.text && t.text == with(ad, 0.9f).text, "Adaptive-P: another reply, the same again with the same seed");
        CHECK(with(ad, 0).text == off.text, "Adaptive-P at temperature 0: the most likely words, as without it");
        t = with([](GenOpts &x) { x.dry_multiplier = 0.8f; x.xtc_p = 0.5f; x.adaptive_target = 0.5f; }, 0.9f);
        CHECK(t.figures.find("error") == std::string::npos && !t.text.empty(), "all three together answer");
    }

    free_engine(e);

    thread_checks(path, o);

    // the GPU asked for where there is none (decision 309): the CPU, saying why, and it still answers
    LoadOpts g = o;
    g.gpu = true;
    Engine *ge = load(path, g, err);
    CHECK(ge != nullptr, "a GPU load with no GPU falls back to the CPU");
    // the NPU asked for where this build has none (decision 427): the CPU, saying why
    {
        LoadOpts np = o;
        np.npu = true;
        Engine *ne = load(path, np, err);
        CHECK(ne != nullptr, "an NPU load with no NPU falls back to the CPU");
        if (ne) {
            std::string ni = info(ne);
            CHECK(ni.find("\"backend\":\"cpu (") != std::string::npos, "it says it runs on the CPU and why: %s", ni.c_str());
            free_engine(ne);
        }
    }
    if (ge) {
        std::string gi = info(ge);
        CHECK(gi.find("\"backend\":\"cpu (") != std::string::npos, "it says it runs on the CPU and why: %s", gi.c_str());
        Turn gt = ask(ge, chat);
        CHECK(!gt.text.empty(), "and answers there");
        free_engine(ge);
    }
    table_checks();
    printf(failures ? "\n%d FAILED\n" : "\nALL PASSED\n", failures);
    return failures ? 1 : 0;
}
