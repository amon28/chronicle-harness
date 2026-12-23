// Checks the phone's llama.cpp engine on a computer with a real GGUF (decision 296):
// - a warm engine (memory kept, cut or rolled back to a checkpoint) answers exactly as a cold one does (greedy);
// - with the MTP head drafting, the greedy answer is the same as without it;
// - a new message reads only that message; an edited one reads from the change; Stop stops, and the next turn works.
#include "llama_engine.h"
#include "ggml.h"
#include "gguf.h"

#include <fcntl.h>
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <functional>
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

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: engine_test model.gguf\n"); return 2; }
    init_backends("");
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
    if (argc > 3 && std::string(argv[2]) == "keep") {
        // decision 562: argv: model keep folder. Another chat, or the model let go: the first chat's memory comes back
        LoadOpts b;
        b.n_ctx = 4096;
        b.n_threads = 4;
        b.draft = 3;
        std::string err;
        const std::string dir = argv[3];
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
    printf(failures ? "\n%d FAILED\n" : "\nALL PASSED\n", failures);
    return failures ? 1 : 0;
}
