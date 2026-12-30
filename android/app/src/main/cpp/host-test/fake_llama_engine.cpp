// A stand-in for llama_engine.cpp, to test the bridge to it alone (chronicle_llama.cpp, scripts/test-llama-bridge.sh):
// it says back what reached it, each figure under its own name.
#include "llama_engine.h"

#include <stdexcept>
#include <unistd.h>

namespace chronicle {

struct Engine {
    std::string path, vision, kept_in;
    LoadOpts o;
    int threads = 0, threads_batch = 0, armed = 0, cancels = 0;
    bool not_kept = false;
};

namespace {
int open_engines = 0, forgot = 0;
std::string let_go; // how the last model went

std::string quoted(const std::string &s) {
    std::string o = "\"";
    for (char c : s) {
        if (c == '"' || c == '\\') o += '\\';
        o += c;
    }
    return o + "\"";
}

struct Json {
    std::string s = "{";
    void raw(const char *k, const std::string &v) { s += (s.size() > 1 ? ",\"" : "\"") + std::string(k) + "\":" + v; }
    void n(const char *k, double v) { raw(k, std::to_string(v)); }
    void t(const char *k, const std::string &v) { raw(k, quoted(v)); }
    std::string end() { return s + "}"; }
};
} // namespace

Engine *load(const std::string &path, const LoadOpts &o, std::string &err) {
    if (path == "throws") throw std::runtime_error("bad \"magic\" größer 😀");
    if (path == "refused") {
        err = "größer 😀 than the phone";
        return nullptr;
    }
    if (path.find("waits") != std::string::npos) { // loads until there is a file "<path>.go"; "<path>.on" says it began
        if (FILE *f = fopen((path + ".on").c_str(), "w")) fclose(f);
        for (int i = 0; i < 2000 && access((path + ".go").c_str(), F_OK) != 0; i++) usleep(5000);
    }
    auto *e = new Engine;
    e->path = path;
    e->o = o;
    open_engines++;
    return e;
}

void free_engine(Engine *e) {
    if (e) open_engines--, let_go += "free ";
    delete e;
}

void cancel(Engine *e) { e->cancels++; }
void arm(Engine *e) { e->armed++; }
void set_threads(Engine *e, int n, int batch) { e->threads = n, e->threads_batch = batch; }
void set_vision(Engine *e, const std::string &p) { e->vision = p; }
void keep_in(Engine *e, const std::string &dir) { e->kept_in = dir; }
bool keep(Engine *e) { return !e->not_kept; }
struct Keeping {};
Keeping *keep_begin(Engine *e) { return let_go = "begin ", e->not_kept ? nullptr : new Keeping; }
bool keep_end(Keeping *k) { return let_go += "end", delete k, true; }
void keep_not(Engine *e) { e->not_kept = true; }
void forget_kept(const std::string &dir) { if (dir != "/kept/größer") throw std::runtime_error("forget: " + dir); forgot++; }
void init_backends(const std::string &lib, const std::string &state) {
    if (lib != "lib" || state != "state") throw std::runtime_error("init: " + lib + ", " + state);
}

std::string info(Engine *e) {
    Json j;
    j.t("path", e->path);
    j.t("helper", e->o.draft_path);
    j.t("vision", e->vision);
    j.t("keptIn", e->kept_in);
    j.n("ctx", e->o.n_ctx);
    j.n("threads", e->o.n_threads);
    j.n("loadThreads", e->o.n_threads); // (the plugin writes its own "threads" over this)
    j.n("threadsBatch", e->o.n_threads_batch);
    j.n("draft", e->o.draft);
    j.n("ngram", e->o.ngram);
    j.n("gpu", e->o.gpu);
    j.n("npu", e->o.npu);
    j.t("backend", e->o.npu ? "npu (made up)" : e->o.gpu ? "gpu (made up)" : "cpu");
    j.n("noFa", e->o.no_fa);
    j.n("setThreads", e->threads);
    j.n("setThreadsBatch", e->threads_batch);
    j.n("armed", e->armed);
    j.n("cancels", e->cancels);
    j.n("open", open_engines);
    j.n("forgot", forgot);
    j.t("letGo", let_go);
    return j.end();
}

std::string generate(Engine *e, const std::vector<ChatMsg> &chat, const GenOpts &g, const std::function<void(const std::string &)> &on_text) {
    const std::string first = chat.empty() ? "" : chat[0].content;
    if (first == "throws") throw std::runtime_error("[json.exception] last read: '\"a\\b'\n\ttry again 😀");
    if (first.rfind("pieces ", 0) == 0) { // "pieces 5": so many, until it is cancelled
        const int n = std::stoi(first.substr(7));
        int i = 0;
        const int was = e->cancels;
        for (; i < n && e->cancels == was; i++) on_text(std::string(1000, 'p'));
        Json j;
        j.n("pieces", i);
        return j.end();
    }
    Json j;
    std::string msgs = "[";
    for (const auto &m : chat) {
        on_text(m.content);
        Json k;
        k.t("role", m.role);
        k.n("bytes", (double) m.content.size());
        std::string sizes = "[";
        for (const auto &i : m.images) sizes += (sizes.size() > 1 ? "," : "") + std::to_string(i.size() * 1000 + (unsigned char) i[0]);
        k.raw("images", sizes + "]");
        msgs += (msgs.size() > 1 ? "," : "") + k.end();
    }
    j.raw("chat", msgs + "]");
    j.t("first", first);
    j.n("temp", g.temp);
    j.n("topK", g.top_k);
    j.n("topP", g.top_p);
    j.n("minP", g.min_p);
    j.n("repeat", g.repeat_penalty);
    j.n("dry", g.dry_multiplier);
    j.n("dryBase", g.dry_base);
    j.n("dryAllowed", g.dry_allowed);
    j.n("xtcP", g.xtc_p);
    j.n("xtcT", g.xtc_t);
    j.n("adaptive", g.adaptive_target);
    j.n("adaptiveDecay", g.adaptive_decay);
    j.n("seed", g.seed);
    j.n("maxOut", g.max_out);
    j.n("thinking", g.thinking);
    j.n("thinkBudget", g.think_budget);
    j.n("draft", g.draft);
    j.n("draftExact", g.draft_exact);
    j.n("ngram", g.ngram);
    j.n("side", g.side);
    return j.end();
}

} // namespace chronicle
