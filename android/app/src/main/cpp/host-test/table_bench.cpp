// research/bench/gemma-table: where Gemma 4's per-layer table is kept on a device that takes no mapped files, and what
// that costs. One load in one process, so that nothing of the last one is counted:
//   table_bench make <file> [words]     a made-up Gemma 4 with an E2B's row size, 7,350 bytes a word (7 × 1,280 numbers in
//                                       place of its 35 × 256, for a fifth of the sums around it)
//   table_bench run <file> old|new cold|warm    → one line of JSON. cold: the file's pages are dropped from memory first
#include "gemma_table.h"
#include "llama_engine.h"

#include <chrono>
#include <fcntl.h>
#include <unistd.h>

using namespace chronicle;

static void drop(const char *path) {
    int fd = open(path, O_RDONLY);
    if (fd < 0) return;
    fsync(fd);
    posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED);
    close(fd);
}

static double num(const std::string &j, const char *k) {
    auto at = j.find(std::string("\"") + k + "\":");
    return at == std::string::npos ? -1 : atof(j.c_str() + at + strlen(k) + 3);
}

int main(int argc, char **argv) {
    if (argc > 2 && !strcmp(argv[1], "make")) return fake::write_gemma(argv[2], argc > 3 ? atoi(argv[3]) : 65536, 7, 1280) ? 0 : 1;
    if (argc < 5) return 2;
    const char *path = argv[2];
    const bool cold = !strcmp(argv[4], "cold");
    init_backends("");
    fake::add("Fake", "FakeGPU");
    LoadOpts o;
    o.gpu = true;
    o.lazy_table = !strcmp(argv[3], "new");
    o.draft = 0;
    o.n_threads = o.n_threads_batch = 1; // more only wait for each other when the machine has other work
    if (cold) drop(path);
    const double before = fake::rss_mb("RssAnon");
    auto t0 = std::chrono::steady_clock::now();
    std::string err;
    Engine *e = load(path, o, err);
    if (!e) { fprintf(stderr, "%s\n", err.c_str()); return 1; }
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    const double anon = fake::rss_mb("RssAnon") - before, file = fake::rss_mb("RssFile");
    if (cold) drop(path); // the pages of the table the load's read-ahead left
    // a chat of about 1,000 different words from all over the table
    std::mt19937 rnd(11);
    std::string chat;
    for (int i = 0; i < 1000; i++) {
        for (int k = 0; k < 3; k++) chat += (char) ('a' + rnd() % 26);
        chat += ' ';
    }
    GenOpts g;
    g.temp = 0;
    g.max_out = 32;
    g.draft = 0;
    std::string text;
    const std::string f = generate(e, {{"user", chat}}, g, [&](const std::string &s) { text += s; });
    printf("{\"loadMs\":%.1f,\"anonMB\":%.1f,\"fileMB\":%.1f,\"fileAfterMB\":%.1f,\"prompt\":%.0f,\"readTps\":%.1f,\"writeTps\":%.1f,\"inFile\":%s,\"reply\":\"%zx\"}\n", ms, anon, file,
           fake::rss_mb("RssFile"), num(f, "prompt"), num(f, "prefillTps"), num(f, "decodeTps"), info(e).find("\"tableInFile\":true") != std::string::npos ? "true" : "false", std::hash<std::string>{}(text));
    free_engine(e);
    return 0;
}
