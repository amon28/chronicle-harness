// Host probe (decision 324): a prompt through our tokenizers and word tables into text.bin on the SDK's x86 runtime
// (Qualcomm's simulator; slow): the context should be finite, with the rows past the prompt zero.
//   text_probe <runtime dir> <model dir> "<prompt>"
#include "../pipeline.h"
#include <cmath>
#include <cstdio>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
static const void *mapAll(const std::string &p) {
    int fd = open(p.c_str(), O_RDONLY); struct stat st{}; fstat(fd, &st);
    void *m = mmap(nullptr, st.st_size, PROT_READ, MAP_SHARED, fd, 0); close(fd); return m;
}
int main(int, char **argv) {
    std::string rt = argv[1], dir = argv[2], prompt = argv[3], err;
    anima::QwenTokenizer q; anima::T5Tokenizer t;
    if (!q.load(dir + "/qwen_tokenizer.json", &err) || !t.load(dir + "/t5_tokenizer.json", &err)) { printf("%s\n", err.c_str()); return 1; }
    auto qi = q.encode(prompt), tt = t.encode(prompt);
    printf("qwen %zu ids, t5 %zu ids\n", qi.size(), tt.size());
    anima::Tables tab;
    tab.qwenQ8 = (const int8_t *)mapAll(dir + "/qwen_embed_q8.raw");
    tab.qwenScale = (const float *)(tab.qwenQ8 + (size_t)151936 * 1024);
    tab.t5 = (const uint16_t *)mapAll(dir + "/t5_embed_f16.raw");
    anima::TextInputs ti;
    if (!anima::textInputs(qi, tt, tab, &ti, &err)) { printf("%s\n", err.c_str()); return 1; }
    anima::Runtime r; anima::Graph g;
    if (!r.open(rt, &err) || !g.load(r, dir + "/text.bin", "", &err)) { printf("%s\n", err.c_str()); return 1; }
    std::vector<float> ctx(256 * 1024);
    if (!g.run({{"qwen_emb", &ti.qwen}, {"t5_emb", &ti.t5}, {"src_bias", &ti.srcBias}, {"tgt_bias", &ti.tgtBias}, {"keep", &ti.keep}}, {{"ctx", &ctx}}, &err)) { printf("%s\n", err.c_str()); return 1; }
    size_t bad = 0; double inRows = 0, pastRows = 0;
    for (size_t r2 = 0; r2 < 256; r2++) for (size_t k = 0; k < 1024; k++) {
        float v = ctx[r2 * 1024 + k]; if (!std::isfinite(v)) bad++;
        (r2 < tt.size() ? inRows : pastRows) += std::fabs(v);
    }
    printf("non-finite %zu; mean |ctx| in the prompt rows %.4f, past them %.6f\n", bad, inRows / (tt.size() * 1024.0), pastRows / ((256 - tt.size()) * 1024.0));
    printf("row 0: %g %g %g %g\n", ctx[0], ctx[1], ctx[2], ctx[3]);
    return 0;
}
