// Host probe: the QNN wrapper against the SDK's x86 runtime (simulation), on a small model file.
#include "../qnn.h"
#include <chrono>
#include <cstdio>
#include <vector>
int main(int argc, char **argv) {
    anima::Runtime rt; std::string err;
    if (!rt.open(argv[1], &err)) { printf("open: %s\n", err.c_str()); return 1; }
    auto names = anima::Graph::names(rt, argv[2], &err);
    printf("graphs:"); for (auto &n : names) printf(" %s", n.c_str()); printf("  %s\n", err.c_str());
    anima::Graph g;
    auto t0 = std::chrono::steady_clock::now();
    if (!g.load(rt, argv[2], argc > 3 ? argv[3] : "", &err)) { printf("load: %s\n", err.c_str()); return 1; }
    printf("loaded in %.1fs\n", std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count());
    std::map<std::string, const std::vector<float> *> in; std::map<std::string, std::vector<float> *> out;
    std::vector<std::vector<float>> bufs; bufs.reserve(64);
    for (auto &p : g.inputs()) { bufs.emplace_back(p.count, 0.25f); in[p.name] = &bufs.back(); printf(" in %s n=%zu type=%x\n", p.name.c_str(), p.count, p.dataType); }
    for (auto &p : g.outputs()) { bufs.emplace_back(p.count, 0.f); out[p.name] = &bufs.back(); printf(" out %s n=%zu type=%x\n", p.name.c_str(), p.count, p.dataType); }
    // pointers stay valid: reserve
    t0 = std::chrono::steady_clock::now();
    if (!g.run(in, out, &err)) { printf("run: %s\n", err.c_str()); return 1; }
    printf("ran in %.1fs; first outputs:", std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count());
    for (auto &kv : out) for (int i = 0; i < 4; i++) printf(" %g", (*kv.second)[i]);
    printf("\n");
}
