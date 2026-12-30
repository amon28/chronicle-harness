// Chronicle's llama.cpp engine (decision 296): GGUF models on the phone's CPU.
//
// Each request brings the whole chat; the model's own template (Jinja, from the GGUF) turns it into a prompt, and
// only what differs from the tokens already in the model's memory is read – the longest shared start is kept, as
// llama-server's prompt cache does. So a new message reads only that message, and an edit or a retry reads from the
// first changed token on, with no matching rule on the app side.
//
// Models with layers whose memory cannot be cut at any point (Qwen 3.5's recurrent layers, Mamba…) keep a checkpoint
// of that memory at the end of the last user message; the next turn rolls back to it instead of reading the whole
// chat again. Sliding-window models (Gemma) get a full-size window cache, so any point can be cut.
//
// A GGUF that carries MTP layers (Qwen 3.5 from unsloth's -MTP builds, and others) drafts a few tokens ahead with
// them; the model checks the guesses in one pass. That is faster only where checking a few tokens costs about what
// one does – it depends on the chip and the model – so each request says whether to draft (the app measures it).
#include "llama_engine.h"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <mutex>
#include <cmath>
#include <cstring>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <dirent.h>
#include <fcntl.h>
#include <set>
#include <utime.h>
#include <unistd.h>
#include <cstdio>

#include "chat.h"
#include "common.h"
#include "ggml-backend.h"
#include "gguf.h"
#include "llama.h"
#include "mtmd-helper.h"
#include "mtmd.h"
#include "sampling.h"
#include "speculative.h"

#ifdef __ANDROID__
#include <android/log.h>
#include <android/set_abort_message.h>
#define ELOG(...) __android_log_print(ANDROID_LOG_WARN, "chronicle_llama", __VA_ARGS__)
#else
#define ELOG(...) (fprintf(stderr, "[engine] " __VA_ARGS__), fputc('\n', stderr))
#endif

namespace chronicle {

namespace {

constexpr int MAX_CKPTS = 4;
constexpr size_t SEEN_MAX = 12; // the pictures (or their parts) remembered: about 1–2 MB each
constexpr size_t STASH_MAX = (size_t) 192 << 20; // the most memory a side request sets aside (bytes)
constexpr size_t SYSTEM_CKPT_MIN = 256; // a system prompt (a character card…) at least this long gets its own checkpoint

std::string json_escape(const std::string &s) {
    std::string o;
    for (char c : s) {
        if (c == '"' || c == '\\') o += '\\', o += c;
        else if ((unsigned char) c < 0x20) o += ' ';
        else o += c;
    }
    return o;
}

// how many bytes at the end of s are an unfinished UTF-8 character (held back until the rest arrives)
size_t incomplete_utf8(const std::string &s) {
    for (size_t i = 1; i <= 4 && i <= s.size(); i++) {
        unsigned char c = (unsigned char) s[s.size() - i];
        if ((c & 0xC0) == 0x80) continue; // a continuation byte
        size_t need = (c & 0x80) == 0 ? 1 : (c & 0xE0) == 0xC0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : (c & 0xF8) == 0xF0 ? 4 : 1;
        return need > i ? i : 0;
    }
    return 0;
}

const char *memory_name(common_context_seq_rm_type t) {
    switch (t) {
        case COMMON_CONTEXT_SEQ_RM_TYPE_PART: return "any";
        case COMMON_CONTEXT_SEQ_RM_TYPE_FULL: return "checkpoints";
        case COMMON_CONTEXT_SEQ_RM_TYPE_RS: return "checkpoints";
        default: return "none";
    }
}

} // namespace

static size_t mem_available(); // what the phone has free now (below)

struct Engine {
    common_params params;
    llama_model *model = nullptr;
    llama_context *ctx = nullptr;
    const llama_vocab *vocab = nullptr;
    common_chat_templates_ptr tmpls;
    common_speculative_init_result_ptr spec_init; // the MTP context (shares the model's weights)
    llama_context *ctx_dft = nullptr;
    common_speculative *spec = nullptr;
    int spec_n = 0;    // how many tokens ahead the head is set up to guess now
    int spec_most = 0; // and the most its contexts were made for
    common_context_seq_rm_type rm = COMMON_CONTEXT_SEQ_RM_TYPE_PART;
    std::vector<llama_token> cached; // the tokens whose memory the model holds (sequence 0)
    std::vector<std::unique_ptr<common_prompt_checkpoint>> ckpts;
    std::atomic<bool> stop{false};
    // the chat's memory set aside while a side request runs
    struct Stash {
        std::vector<uint8_t> tgt, dft, spec;
        std::vector<llama_token> cached;
        std::vector<std::unique_ptr<common_prompt_checkpoint>> ckpts;
        bool held = false;
    } stash;
    bool side_left = false; // what is in memory now is what a side request read, not a chat: never kept
    int n_ctx = 4096;
    int n_batch = 512;
    std::string backend = "cpu"; // where it runs: "cpu", "gpu (<device>)", or the CPU with why the GPU was not used
    std::string kv = "f16"; // the context memory's type (decision 346)
    bool helper = false;    // guessing ahead with a separate helper model (decision 347)
    bool own_head = false;  // the file carries its own MTP head (347 review: a name that says MTP may not)
    int ngram = 0;          // the longest guess from the chat (decision 349), 0 when not set up
    std::string helper_why; // why a helper given was not used
    std::string fa = "";    // flash attention: "on", "off", or "off (…)" when the device did not take it
    std::string splits = ""; // how many pieces each step is split into (more than 1: some of it on the CPU)
    std::string cpu_parts = ""; // on the NPU (decision 429): what its CPU pieces take and give back, by tensor name
    std::string stream = ""; // run from storage (decision 436): why, "" when it is in memory
    bool table_in_file = false; // on the GPU or the NPU: Gemma 4's per-layer table is read from the file, not copied
    // run from storage (decision 440): each layer's expert weights, by layer, seen in the step before – when a layer's
    // router has picked its experts, the kernel is asked to read those experts' slices of them all at once
    std::vector<std::vector<const ggml_tensor *>> experts;
    long prefetched = 0; // the expert slices asked for
    // its vision file (decision 544): the path, the context once a picture came, and why it could not be used
    std::string mmproj;
    mtmd_context *mctx = nullptr;
    std::string vision_why;
    // pictures already read by the vision file (decision 562): what it made of each, for a chat read again
    struct Seen {
        std::string id;
        std::vector<float> embd;
    };
    std::vector<Seen> seen; // the newest last
    // the chat's memory kept on the phone (decision 562): the folder, what it was made with, and the chat last kept
    std::string keep_dir, keep_key;
    std::vector<llama_token> kept;

    ~Engine() {
        if (mctx) mtmd_free(mctx);
        if (spec) common_speculative_free(spec);
        spec_init.reset();
        tmpls.reset();
        if (ctx) llama_free(ctx);
        if (model) llama_model_free(model);
    }

    llama_memory_t mem() const { return llama_get_memory(ctx); }

    // llama.cpp's MTP loop guesses as many tokens as the head was set up for, whatever a request asks: asked for 2 of 4,
    // it ran the head 4 times and threw 2 guesses away. So the head is set up again when the count changes – the
    // contexts and the weights stay, and so does the row it goes on from. The n-gram map starts empty; generate() gives
    // it the chat (what it had learned of refused guesses is gone). The words are the same either way
    void guess_count(int n) {
        if (!spec || !ctx_dft || n <= 0) return; // 0: the head is not asked, so nothing is run for nothing
        n = std::min(n, spec_most);
        if (n == spec_n) return;
        std::vector<uint8_t> state;
        common_speculative_get_state(spec, 0, state);
        common_speculative_free(spec); // first: the next one hangs its sampler on the same context
        spec = nullptr;
        for (int want : {n, spec_n}) { // should it fail, once more as it was; then the replies come without guesses
            params.speculative.draft.n_max = want;
            try {
                spec = common_speculative_init(params.speculative, 1);
            } catch (const std::exception &x) {
                ELOG("MTP, %d ahead: %s", want, x.what());
            }
            if (!spec) continue;
            spec_n = want;
            common_speculative_set_state(spec, 0, state);
            return;
        }
        // as when it could not be set up at load: its memory would fall behind the chat's
        spec_init.reset();
        ctx_dft = nullptr;
        helper = false;
    }

    void forget() {
        llama_memory_clear(mem(), true);
        if (ctx_dft) llama_memory_clear(llama_get_memory(ctx_dft), true);
        cached.clear();
        ckpts.clear();
    }

    // decision 562: is what the word after n tokens looks back at still there? A sliding-window model (Gemma) keeps its
    // whole chat, but once its memory was put back after a side request llama.cpp writes over the oldest places first –
    // going far back then read a chat with its start missing, and said nothing. It keeps no gaps: what it holds runs from
    // seq_pos_min to the end, so that one number tells
    bool holds(size_t n) const {
        const int32_t w = llama_model_n_swa(model);
        if (w <= 0 || n == 0) return true;
        return llama_memory_seq_pos_min(mem(), 0) <= std::max<llama_pos>(0, (llama_pos) n - w);
    }

    // keep the first n tokens' memory, drop the rest (in the MTP context too); false when the model refuses
    bool cut(size_t n) {
        if (n >= cached.size()) return true;
        if (!holds(n)) return false;
        if (!llama_memory_seq_rm(mem(), 0, (llama_pos) n, -1)) return false;
        if (ctx_dft) llama_memory_seq_rm(llama_get_memory(ctx_dft), 0, (llama_pos) n, -1);
        cached.resize(n);
        return true;
    }

    // the memory back in line with `cached` after a stop or a failure part-way through a batch. A recurrent layer
    // that has read past `cached` cannot be cut back (llama.cpp leaves it as it is when a batch is stopped): the
    // newest checkpoint before that point is put back instead of reading the whole chat again
    void sync() {
        llama_pos last = llama_memory_seq_pos_max(mem(), 0);
        if ((size_t) (last + 1) == cached.size()) return;
        if ((size_t) (last + 1) < cached.size()) {
            cached.resize((size_t) std::max<llama_pos>(0, last + 1));
        } else if (!llama_memory_seq_rm(mem(), 0, (llama_pos) cached.size(), -1)) {
            if (from_checkpoint(cached.size()) == std::string::npos) forget();
            return;
        }
        if (ctx_dft) llama_memory_seq_rm(llama_get_memory(ctx_dft), 0, (llama_pos) cached.size(), -1);
    }

    // which memory a side request sets aside (decision 438): the chat's sequence – or, for a sliding-window model
    // (Gemma), the whole context. Saved by sequence, llama.cpp leaves out the cells outside the window, so it could not
    // be put back whole and the chat was read again after every title, memory or tracker request; the whole context
    // keeps them (with swa_full they are all still there). The app uses one sequence, so the two hold the same chat
    llama_seq_id stash_seq(llama_context *c) const { return llama_model_n_swa(llama_get_model(c)) > 0 ? -1 : 0; }

    /** false: the chat is not set aside, so the side request writes over it. */
    bool set_aside() {
        stash = {};
        if (cached.empty()) return true;
        // the most it may copy (decision 438): 192 MB, or a quarter of what the phone has free when that is more – at
        // 16 bits an 8B model's chat passes 192 MB at about 1.5K tokens
        const size_t cap = std::max(STASH_MAX, mem_available() / 4);
        size_t n = llama_state_seq_get_size_ext(ctx, stash_seq(ctx), 0);
        // a big model's long chat: copying its memory aside could cost more RAM than the phone has spare – generate()
        // then keeps it in the storage, as for another chat (decision 562)
        if (n == 0 || n > cap) return false;
        stash.tgt.resize(n);
        if (llama_state_seq_get_data_ext(ctx, stash.tgt.data(), n, stash_seq(ctx), 0) != n) return false;
        if (ctx_dft) {
            size_t m = llama_state_seq_get_size_ext(ctx_dft, stash_seq(ctx_dft), 0);
            if (n + m > cap) {
                stash = {};
                return false;
            }
            stash.dft.resize(m);
            if (llama_state_seq_get_data_ext(ctx_dft, stash.dft.data(), m, stash_seq(ctx_dft), 0) != m) return false;
        }
        if (spec) common_speculative_get_state(spec, 0, stash.spec);
        stash.cached = cached;
        stash.ckpts = std::move(ckpts);
        ckpts.clear();
        return stash.held = true;
    }

    void put_back() {
        if (!stash.held) {
            stash = {};
            return;
        }
        llama_memory_clear(mem(), true);
        if (ctx_dft) llama_memory_clear(llama_get_memory(ctx_dft), true);
        bool ok = llama_state_seq_set_data_ext(ctx, stash.tgt.data(), stash.tgt.size(), stash_seq(ctx), 0) == stash.tgt.size();
        if (ok && ctx_dft) ok = llama_state_seq_set_data_ext(ctx_dft, stash.dft.data(), stash.dft.size(), stash_seq(ctx_dft), 0) == stash.dft.size();
        if (ok) {
            cached = std::move(stash.cached);
            ckpts = std::move(stash.ckpts);
            if (spec) common_speculative_set_state(spec, 0, stash.spec);
        } else {
            forget();
        }
        stash = {};
    }

    void checkpoint() {
        if (rm == COMMON_CONTEXT_SEQ_RM_TYPE_PART || cached.empty()) return;
        for (auto &c : ckpts)
            if (c->n_tokens == (int64_t) cached.size()) return;
        auto c = std::make_unique<common_prompt_checkpoint>();
        c->update_pos((int64_t) cached.size(), llama_memory_seq_pos_min(mem(), 0), llama_memory_seq_pos_max(mem(), 0));
        c->update_tgt(ctx, 0, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY);
        c->update_dft(ctx_dft, 0, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY);
        if (spec) common_speculative_get_state(spec, 0, c->data_spec);
        ckpts.push_back(std::move(c));
        std::sort(ckpts.begin(), ckpts.end(), [](auto &a, auto &b) { return a->n_tokens < b->n_tokens; });
        // the earliest (after the instructions) stays: an edit far back still starts from there
        if ((int) ckpts.size() > MAX_CKPTS) ckpts.erase(ckpts.begin() + 1);
    }

    // the memory back to the newest checkpoint at or before n tokens; how many tokens are kept (npos: none fits)
    size_t from_checkpoint(size_t n) {
        common_prompt_checkpoint *best = nullptr;
        for (auto &c : ckpts)
            if (c->n_tokens <= (int64_t) n && (!best || c->n_tokens > best->n_tokens)) best = c.get();
        if (best && best->load_tgt(ctx, 0, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY) && best->load_dft(ctx_dft, 0, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY)) {
            size_t k = (size_t) best->n_tokens;
            // the attention layers are cut as usual; the recurrent ones now stand where the checkpoint was taken
            llama_memory_seq_rm(mem(), 0, (llama_pos) k, -1);
            if (ctx_dft) llama_memory_seq_rm(llama_get_memory(ctx_dft), 0, (llama_pos) k, -1);
            if (spec) common_speculative_set_state(spec, 0, best->data_spec);
            cached.resize(k);
            return k;
        }
        return std::string::npos;
    }

    // the memory cut back to n tokens, or to the newest checkpoint before that; how many tokens are kept
    size_t roll_back(size_t n) {
        if (cut(n)) return n;
        size_t k = from_checkpoint(n);
        if (k != std::string::npos) return k;
        forget();
        return 0;
    }
};

static std::string g_lib_dir; // the app's native libraries, where the GPU backend is loaded from when it is asked for
static std::string g_state_dir; // where llama.cpp's last words are written (decision 345)

// what llama.cpp says while a model's context is made (decision 347): whether flash attention stayed on, and how
// many pieces the work is split into between the GPU and the CPU – said in its info lines, which are not kept otherwise
static std::mutex g_cap_lock;
static std::string *g_cap = nullptr;
// the scheduler's own account of the pieces (decision 429, GGML_SCHED_DEBUG=1 while an NPU model's context is made):
// "## SPLIT #3: CPU # 2 inputs: [name (size)] …", one line in several log calls
static std::string *g_split_cap = nullptr;
static bool g_in_split = false;
static std::atomic<bool> g_table_in_file{false}; // llama.cpp said it leaves the per-layer table in the file
static void capture(const char *text) {
    if (!text) return;
    if (strstr(text, "lazy read enabled")) g_table_in_file = true;
    std::lock_guard<std::mutex> l(g_cap_lock);
    if (g_cap && (strstr(text, "Flash Attention") || strstr(text, "splits =")) && g_cap->size() < 4096) *g_cap += text;
    if (!g_split_cap) return;
    if (strstr(text, "## SPLIT #")) g_in_split = true;
    if (g_in_split && g_split_cap->size() < 65536) *g_split_cap += text;
    if (g_in_split && strcmp(text, "\n") == 0) g_in_split = false;
}
struct Capture {
    std::string text, splits;
    Capture() {
        std::lock_guard<std::mutex> l(g_cap_lock);
        g_cap = &text;
        g_split_cap = &splits;
        g_in_split = false;
    }
    ~Capture() {
        std::lock_guard<std::mutex> l(g_cap_lock);
        g_cap = nullptr;
        g_split_cap = nullptr;
    }
};

std::string split_summary(const std::string &log) {
    // each piece: where it runs and the tensors it takes from another piece
    struct Piece {
        std::string where;
        std::vector<std::string> inputs;
    };
    std::vector<Piece> pieces;
    size_t at = 0;
    while ((at = log.find("## SPLIT #", at)) != std::string::npos) {
        size_t colon = log.find(": ", at), end = log.find("\n", at + 1);
        if (colon == std::string::npos || (end != std::string::npos && colon > end)) break;
        size_t hash = log.find(" #", colon);
        Piece p;
        p.where = log.substr(colon + 2, hash == std::string::npos || (end != std::string::npos && hash > end) ? 0 : hash - colon - 2);
        for (size_t b = log.find('[', colon); b != std::string::npos && (end == std::string::npos || b < end); b = log.find('[', b + 1)) {
            size_t sp = log.find(" (", b);
            if (sp == std::string::npos || (end != std::string::npos && sp > end)) break;
            std::string n = log.substr(b + 1, sp - b - 1);
            // one name for every layer's copy: "ffn_inp-12" → "ffn_inp"
            size_t dash = n.find_last_of('-');
            if (dash != std::string::npos && dash + 1 < n.size() && n.find_first_not_of("0123456789", dash + 1) == std::string::npos) n.resize(dash);
            p.inputs.push_back(n);
        }
        pieces.push_back(p);
        at = end == std::string::npos ? log.size() : end;
    }
    std::vector<std::string> takes, gives;
    auto add = [](std::vector<std::string> &v, const std::string &n) {
        if (!n.empty() && std::find(v.begin(), v.end(), n) == v.end() && v.size() < 6) v.push_back(n);
    };
    int on_cpu = 0;
    for (size_t i = 0; i < pieces.size(); i++) {
        if (pieces[i].where.rfind("CPU", 0) != 0) continue;
        on_cpu++;
        for (auto &n : pieces[i].inputs) add(takes, n);
        if (i + 1 < pieces.size())
            for (auto &n : pieces[i + 1].inputs) add(gives, n);
    }
    if (!on_cpu) return "";
    std::string s;
    for (auto &n : takes) s += (s.empty() ? "takes " : ", ") + n;
    std::string g;
    for (auto &n : gives) g += (g.empty() ? "gives back " : ", ") + n;
    if (!g.empty()) s += (s.empty() ? "" : "; ") + g;
    return s.size() > 220 ? s.substr(0, 220) : s;
}

/** A short note to a file in the state folder, replacing what was there (plain POSIX: also on the way to abort()). */
static void last_words(const char *name, const char *text) {
    if (g_state_dir.empty() || !text) return;
    std::string path = g_state_dir + "/" + name;
    FILE *f = fopen(path.c_str(), "w");
    if (!f) return;
    size_t n = strnlen(text, 600);
    while (n > 0 && (text[n - 1] == '\n' || text[n - 1] == ' ')) n--;
    fwrite(text, 1, n, f);
    fclose(f);
}

void init_backends(const std::string &lib_dir, const std::string &state_dir) {
    static std::atomic<bool> done{false};
    if (done.exchange(true)) return;
    g_lib_dir = lib_dir;
    g_state_dir = state_dir;
    // an abort (GGML_ASSERT, GGML_ABORT – the OpenCL backend's way out) says why where the next start can read it, and
    // in Android's crash record; without this its message went to stderr, which an app does not keep
    ggml_set_abort_callback([](const char *msg) {
        last_words("llama-abort", msg);
#ifdef __ANDROID__
        android_set_abort_message(msg);
#endif
    });
    // llama.cpp's warnings and errors to logcat (its info lines would flood it); the last error also to a file: the
    // OpenCL backend ends the app with exit(1) after one when the driver refuses a kernel. The lines a load is
    // measured by are kept for its info (decision 347).
    llama_log_set([](ggml_log_level level, const char *text, void *) {
        capture(text);
#ifdef __ANDROID__
        if (level >= GGML_LOG_LEVEL_WARN) __android_log_print(level == GGML_LOG_LEVEL_ERROR ? ANDROID_LOG_ERROR : ANDROID_LOG_WARN, "llama.cpp", "%s", text);
        if (level == GGML_LOG_LEVEL_ERROR) last_words("llama-last-error", text);
#else
        (void) level;
        fputs(text, stderr);
#endif
    }, nullptr);
    llama_backend_init();
    // the CPU backend in the variant this chip runs best (dotprod, i8mm, SVE…), from the app's own lib folder
    if (!lib_dir.empty()) ggml_backend_load_all_from_path(lib_dir.c_str());
    else ggml_backend_load_all();
}

/** One of the Hexagon backend's NPU sessions ("HTP0"…). */
static bool is_npu(ggml_backend_dev_t d) {
    ggml_backend_reg_t r = ggml_backend_dev_backend_reg(d);
    const char *n = r ? ggml_backend_reg_name(r) : "";
    return n && std::string(n) == "HTP";
}

static bool g_gpu_lib = false; // the GPU backend's library loaded (else: this build or this phone has none)

/** The phone's GPU as llama.cpp sees it (the OpenCL backend's Adreno), or nullptr: none, or its library did not load. */
static ggml_backend_dev_t gpu_device() {
    // the OpenCL backend is a library of its own name (CMakeLists.txt), so the CPU-only start does not load it: it is
    // loaded the first time a model asks for the GPU – a phone whose driver misbehaves is not touched otherwise
    static std::once_flag once;
    std::call_once(once, [] {
        if (g_lib_dir.empty()) return;
        std::string lib = g_lib_dir + "/libchronicle_gpu_opencl.so";
        // decision 437: the attention kernel for 512-wide heads (Gemma 4) that reads a step of about 5–31 tokens at
        // once is launched 512 threads to a work-group – the one attention kernel the backend does not check against
        // what the GPU allows, and the likely source of its CL_INVALID_WORK_GROUP_SIZE (-54) crash. Its plain form
        // (work-groups of 8) is used instead; the other step sizes take other kernels. Read when the backend starts
        setenv("GGML_OPENCL_FA_TUNE", "512:512:8:16:1:0", 0);
        g_gpu_lib = ggml_backend_load(lib.c_str()) != nullptr;
        if (!g_gpu_lib) ELOG("no GPU backend: %s did not load", lib.c_str());
    });
    for (size_t i = 0; i < ggml_backend_dev_count(); i++) {
        ggml_backend_dev_t d = ggml_backend_dev_get(i);
        auto t = ggml_backend_dev_type(d);
        if (is_npu(d)) continue; // the NPU calls itself a GPU too (decision 425): a chat set to the GPU gets the Adreno
        if (t == GGML_BACKEND_DEVICE_TYPE_GPU || t == GGML_BACKEND_DEVICE_TYPE_IGPU) return d;
    }
    return nullptr;
}

void *gpu_device_any() { return gpu_device(); }

static std::string g_npu_why;
static const int NPU_SESSIONS = 4;
// the weights one NPU session is given (decision 428): its window is about 3.5 GB, less room for the context's memory
// and the work buffers
static const double NPU_SESSION_BYTES = 2.5 * 1073741824.0;

/** The NPU sessions a model of this file's size is split across (decision 428): 1 up to 2.5 GB, then one per 2.5 GB. */
int npu_sessions_for(size_t bytes, int have) {
    const int n = (int) std::ceil((double) bytes / NPU_SESSION_BYTES);
    return std::max(1, std::min(n, have));
}

void *npu_device(std::string &why) {
    // a library of its own name (CMakeLists.txt), loaded only when a speech model is set to run on the NPU
    static std::once_flag once;
    std::call_once(once, [] {
        if (g_lib_dir.empty()) {
            g_npu_why = "no app library folder";
            return;
        }
        std::string lib = g_lib_dir + "/libchronicle_npu_hexagon.so";
        if (access(lib.c_str(), R_OK) != 0) {
            g_npu_why = "this build has no NPU part";
            return;
        }
        // decision 428: room for NPU_SESSIONS sessions on the one NPU (each maps about 3.5 GB of weights). A session
        // opens only when a model is put on it, so a small model still uses one; a big one is split by layers across
        // several, so its weights are not mapped and unmapped while it runs. Read once, when the backend loads
        // (ggml-hexagon.cpp); a value set from outside is kept
        setenv("GGML_HEXAGON_DEVICES", std::to_string(NPU_SESSIONS).c_str(), 0);
        ggml_backend_reg_t r = nullptr;
        try {
            r = ggml_backend_load(lib.c_str());
        } catch (const std::exception &x) {
            g_npu_why = std::string("the NPU did not start: ") + x.what();
            return;
        }
        if (!r) g_npu_why = "the NPU did not answer (not a Snapdragon with one llama.cpp knows, or its driver refused)";
    });
    for (size_t i = 0; i < ggml_backend_dev_count(); i++) {
        ggml_backend_dev_t d = ggml_backend_dev_get(i);
        if (is_npu(d)) return d;
    }
    why = g_npu_why.empty() ? "the NPU has no device llama.cpp can use" : g_npu_why;
    return nullptr;
}

/** What the phone has free now (MemAvailable), in bytes, or 0 when it cannot be read. */
size_t mem_available_said = 0;
static size_t mem_available() {
    if (mem_available_said) return mem_available_said; // the checks (host-test)
    FILE *f = fopen("/proc/meminfo", "r");
    if (!f) return 0;
    char line[256];
    size_t kb = 0;
    while (fgets(line, sizeof(line), f))
        if (sscanf(line, "MemAvailable: %zu kB", &kb) == 1) break;
    fclose(f);
    return kb * 1024;
}

// what of a model stays on the CPU: all of it, and Gemma 4's per-layer table alone
struct OnCpu {
    size_t all = 0, layers = 0;
};
static OnCpu tables_on_cpu(const std::string &path) {
    size_t n = 0, table = 0;
    bool output = false;
    for (const std::string &file : model_files(path)) { // a split model's tables can be in any of its parts (decision 612)
        gguf_init_params gp = {/*.no_alloc =*/ true, /*.ctx =*/ nullptr};
        gguf_context *g = gguf_init_from_file(file.c_str(), gp);
        if (!g) return {};
        const int64_t ple = gguf_find_tensor(g, "per_layer_token_embd.weight");
        if (ple >= 0) n += gguf_get_tensor_size(g, ple);
        const int64_t te = gguf_find_tensor(g, "token_embd.weight");
        if (te >= 0) table = gguf_get_tensor_size(g, te);
        output = output || gguf_find_tensor(g, "output.weight") >= 0;
        gguf_free(g);
    }
    // the token table too when the model has its own output table – else that is a copy of it, on the device
    return {output ? n + table : n, n};
}

/**
 * Why the GPU should not be tried for this file, or "" (decision 309 review): llama.cpp's OpenCL backend ends the app
 * (an assert, not an error) when the GPU runs out of memory part way through a load, so a model that will not fit is
 * kept on the CPU up front. The GPU shares the phone's memory: the weights plus room for the context and the copies
 * made while loading must fit in both what the GPU reports and what the phone has free. Not counted (decision 434): the
 * tables llama.cpp keeps on the CPU and reads from the file as needed – Gemma 4's per-layer embeddings are 1.8 of the
 * 3.2 GB of a Q4_K E2B. That is so only when it is asked for (LoadOpts.lazy_table): else that table is copied into the
 * phone's memory, so it is counted there (phone_need_bytes).
 */
size_t cpu_kept_bytes(const std::string &path) { return tables_on_cpu(path).all; }

std::vector<std::string> model_files(const std::string &path) {
    int no = 0, count = 0;
    const size_t tail = sizeof("-00001-of-00002.gguf") - 1;
    if (path.size() <= tail || sscanf(path.c_str() + path.size() - tail, "-%5d-of-%5d.gguf", &no, &count) != 2 || no != 1 || count < 2) return {path};
    const std::string base = path.substr(0, path.size() - tail);
    std::vector<std::string> out;
    for (int i = 0; i < count; i++) {
        std::vector<char> name(path.size() + 32);
        llama_split_path(name.data(), name.size(), base.c_str(), i, count);
        out.emplace_back(name.data());
    }
    return out;
}

uint64_t model_bytes(const std::string &path) {
    uint64_t n = 0;
    for (const std::string &file : model_files(path)) {
        struct stat st {};
        if (stat(file.c_str(), &st) != 0) return 0;
        n += (uint64_t) st.st_size;
    }
    return n;
}

bool runs_from_storage(uint64_t file_bytes, uint64_t ram_bytes) {
    const double gb = 1024.0 * 1024.0 * 1024.0;
    return ram_bytes > 0 && file_bytes * 1.2 + 1.2 * gb > (double) ram_bytes;
}

/*
 * Decision 460: the GPU's sum let a 4.9 GB Gemma 4 E4B (Q4_K, about 2.7 GB of it on the NPU) through on a 12 GB phone,
 * and Android closed the app for memory while it loaded there – twice. The 3.2 GB E2B (about 1.4 GB there) runs. The
 * NPU takes more than its weights: they are laid out again for it in memory shared with the NPU while the file is read
 * through the app's own mapping, with up to four sessions and their work buffers beside. Twice what goes there and
 * 1 GB keeps the one that ran and stops the one that did not – measured on that one phone only.
 */
double device_need_bytes(size_t on_dev, bool npu) {
    const double gb = 1024.0 * 1024.0 * 1024.0;
    return npu ? (double) on_dev * 2.0 + gb : (double) on_dev * 1.15 + gb / 2;
}

double phone_need_bytes(size_t on_dev, size_t copied, bool npu, size_t left) {
    if (!npu) return device_need_bytes(on_dev, false) + (double) copied;
    // the NPU's sum was measured with the table copied (decision 460), so most of it is in there already
    const double with_copy = device_need_bytes(on_dev, true);
    // left in the file, it is not: on the owner's phone (26 December 2026) an E2B then left 1.9 GB more free, and its table
    // is 1.8. Half a GB is kept back, as only that one model was measured
    if (left) return std::min(with_copy, std::max(with_copy - (double) left, device_need_bytes(on_dev, false)) + 0.5 * 1024 * 1024 * 1024);
    return std::max(with_copy, device_need_bytes(on_dev, false) + (double) copied);
}

/**
 * in_file: the per-layer table is not counted; else it is copied into the phone's memory, and counted there.
 * asked: it was asked for in the file, so the NPU's sum, which has the copy in it, goes down by it.
 */
static std::string gpu_wont_fit(const std::string &path, ggml_backend_dev_t gpu, const OnCpu &kept, bool in_file, bool asked = false) {
    const size_t all = (size_t) model_bytes(path);
    if (!all) return "";
    // what stays on the CPU, read from the file as it is needed (decision 434): not on the GPU or the NPU
    const size_t on_dev = all > kept.all ? all - kept.all : all;
    size_t dev_free = 0, dev_total = 0;
    ggml_backend_dev_memory(gpu, &dev_free, &dev_total);
    size_t avail = mem_available();
    // the device's own memory holds only what goes there; the phone's also the table, when it is copied
    const double on_it = device_need_bytes(on_dev, is_npu(gpu));
    const double in_all = phone_need_bytes(on_dev, in_file ? 0 : kept.layers, is_npu(gpu), in_file && asked ? kept.layers : 0);
    const bool phone_short = avail && in_all > (double) avail;
    const bool dev_short = dev_free && on_it > (double) dev_free;
    if (!phone_short && !dev_short) return "";
    char why[200];
    // the phone's free memory or the device's own, whichever was less (434: the NPU's said "the GPU")
    const bool phone = phone_short && (!dev_short || avail <= dev_free);
    const double need = phone ? in_all : on_it;
    const size_t room = phone ? avail : dev_free;
    snprintf(why, sizeof(why), "it needs about %.1f GB and %s has about %.1f GB free now – closing other apps or an image model frees some", need / 1073741824.0,
             phone ? "the phone" : is_npu(gpu) ? "the NPU" : "the GPU", room / 1073741824.0);
    return why;
}

/** An Adreno before the 8xx: its OpenCL attention does not take a Q8 memory, so the memory stays F16 there. */
static bool gpu_takes_q8_kv(ggml_backend_dev_t gpu) {
    const char *d = ggml_backend_dev_description(gpu);
    return d && (strstr(d, "810") || strstr(d, "830") || strstr(d, "840") || strstr(d, "850") || strstr(d, "X2"));
}

// the recurrent states a hybrid model without an MTP head keeps for n-gram guesses (decision 350): the longest guess
static const int NGRAM_RS = 4;

static Engine *load_on(const std::string &path, const LoadOpts &o, ggml_backend_dev_t gpu, std::string &err, int sessions = 1);

/**
 * Whether this helper file can guess for this model (decision 347): a Gemma 4 assistant made for this model's width
 * and vocabulary, read from the file's header before llama.cpp loads it – one made for another size would fail deep
 * in llama.cpp. "" when it fits, else why not.
 */
static std::string helper_misfit(const std::string &path, const llama_model *target) {
    char arch[64] = {0};
    llama_model_meta_val_str(target, "general.architecture", arch, sizeof(arch));
    if (std::string(arch) != "gemma4") return std::string("a helper is for Gemma 4 – this model is ") + (arch[0] ? arch : "another kind");
    gguf_init_params gp = {/*.no_alloc =*/ true, /*.ctx =*/ nullptr};
    gguf_context *g = gguf_init_from_file(path.c_str(), gp);
    if (!g) return "the helper file could not be read";
    std::string why;
    int64_t k = gguf_find_key(g, "general.architecture");
    std::string harch = k >= 0 && gguf_get_kv_type(g, k) == GGUF_TYPE_STRING ? gguf_get_val_str(g, k) : "";
    if (harch != "gemma4-assistant") why = "the helper file is not a Gemma 4 assistant (" + harch + ")";
    if (why.empty()) {
        int64_t ko = gguf_find_key(g, (harch + ".embedding_length_out").c_str());
        uint32_t out = ko >= 0 && gguf_get_kv_type(g, ko) == GGUF_TYPE_UINT32 ? gguf_get_val_u32(g, ko) : 0;
        // the width llama.cpp asserts on (an abort, not an exception – 347 review): the target's output width
        const int32_t want = llama_model_n_embd_out(target);
        if ((int32_t) out != want) why = "the helper is made for another size of Gemma 4 (width " + std::to_string(out) + ", this model " + std::to_string(want) + ")";
    }
    if (why.empty()) {
        int64_t kt = gguf_find_key(g, "tokenizer.ggml.tokens");
        size_t n = kt >= 0 && gguf_get_kv_type(g, kt) == GGUF_TYPE_ARRAY ? gguf_get_arr_n(g, kt) : 0;
        if ((int32_t) n != llama_vocab_n_tokens(llama_model_get_vocab(target))) why = "the helper has another vocabulary than this model";
    }
    gguf_free(g);
    return why;
}

/** The flash attention and the splits llama.cpp said while the context was made (decision 347). */
static void read_capture(Engine *e, const std::string &t) {
    if (t.find("Flash Attention not supported") != std::string::npos) e->fa = e->backend.rfind("npu", 0) == 0 ? "off (the NPU does not take it for this model)" : "off (the GPU does not take it for this model)";
    else if (t.find("Flash Attention enabled") != std::string::npos) e->fa = "on";
    else e->fa = "off";
    size_t at = t.find("splits = ");
    if (at != std::string::npos) {
        at += 9;
        size_t end = t.find(',', at);
        e->splits = t.substr(at, end == std::string::npos ? std::string::npos : end - at);
    }
}

/**
 * A load on the GPU or the NPU: with the per-layer table left in the file when asked, and if that fails, once more with
 * it copied, as before – when there is room for the copy.
 */
static Engine *load_dev(const std::string &path, LoadOpts o, ggml_backend_dev_t dev, const OnCpu &kept, std::string &err, int sessions = 1) {
    o.lazy_table = o.lazy_table && kept.layers;
    Engine *e = load_on(path, o, dev, err, sessions);
    if (e || !o.lazy_table) return e;
    ELOG("load with the per-layer table in the file failed (%s), copying it", err.c_str());
    const std::string skip = gpu_wont_fit(path, dev, kept, false);
    if (!skip.empty()) {
        err += "; with its table copied " + skip;
        return nullptr;
    }
    o.lazy_table = false;
    return load_on(path, o, dev, err, sessions);
}

Engine *load(const std::string &path, const LoadOpts &o, std::string &err) {
    // the NPU (decision 427): as the GPU, with its own words – too big, would not take it, or none here
    if (o.npu) {
        std::string why;
        auto npu = (ggml_backend_dev_t) npu_device(why);
        if (!npu) {
            Engine *e = load_on(path, o, nullptr, err);
            if (e) e->backend = "cpu (" + why + ")";
            return e;
        }
        const OnCpu kept = tables_on_cpu(path);
        // (switched off, the check is as it was: it leaves the copied table out)
        std::string skip = gpu_wont_fit(path, npu, kept, true, o.lazy_table);
        if (!skip.empty()) {
            Engine *e = load_on(path, o, nullptr, err);
            if (e) e->backend = "cpu (too big for the NPU: " + skip + ")";
            return e;
        }
        // a big model split across sessions (decision 428): the ones after npu, in the order the backend made them
        int have = 0;
        for (size_t i = 0; i < ggml_backend_dev_count(); i++) have += is_npu(ggml_backend_dev_get(i)) ? 1 : 0;
        // what stays on the CPU (Gemma 4's per-layer table, decision 434) is not on the NPU: not counted (decision 437)
        const size_t all = (size_t) model_bytes(path);
        const size_t on_npu = all - std::min(all, kept.all);
        const int sessions = on_npu ? npu_sessions_for(on_npu, have) : 1;
        Engine *e = load_dev(path, o, npu, kept, err, sessions);
        // a phone whose NPU will not open more than one session: one, the backend mapping the weights as it goes
        if (!e && sessions > 1) {
            ELOG("NPU load across %d sessions failed (%s), trying one", sessions, err.c_str());
            e = load_dev(path, o, npu, kept, err, 1);
        }
        if (e) return e;
        why = err;
        ELOG("NPU load failed, using the CPU: %s", why.c_str());
        e = load_on(path, o, nullptr, err);
        if (e) e->backend = "cpu (the NPU could not load it: " + why + ")";
        return e;
    }
    ggml_backend_dev_t gpu = o.gpu ? gpu_device() : nullptr;
    if (gpu) {
        const OnCpu kept = tables_on_cpu(path);
        std::string skip = gpu_wont_fit(path, gpu, kept, true);
        if (!skip.empty()) {
            ELOG("not on the GPU: %s", skip.c_str());
            Engine *e = load_on(path, o, nullptr, err);
            if (e) e->backend = "cpu (too big for the GPU: " + skip + ")";
            return e;
        }
        Engine *e = load_dev(path, o, gpu, kept, err);
        if (e) return e;
        // the GPU could not take it (an unsupported type, a buffer it refused): the CPU, saying why
        std::string why = err;
        ELOG("GPU load failed, using the CPU: %s", why.c_str());
        e = load_on(path, o, nullptr, err);
        if (e) e->backend = "cpu (the GPU could not load it: " + why + ")";
        return e;
    }
    Engine *e = load_on(path, o, nullptr, err);
    if (e && o.gpu) e->backend = g_gpu_lib ? "cpu (no GPU llama.cpp can use on this phone)" : "cpu (the GPU part of the engine did not load on this phone)";
    return e;
}

// decision 440: a model run from storage reads each token's experts from the file. The router picks them a layer at a
// time, and the threads then fault their weights in one page-sized read after another; asked for all at once
// (MADV_WILLNEED), the storage reads them in parallel. The scheduler stops after each layer's choice ("ffn_moe_topk")
// to show it; the weights are the expert matrices (MUL_MAT_ID) seen while it walks the graph, by their "blk.N." name
static int blk_of(const char *name) {
    if (strncmp(name, "blk.", 4) != 0) return -1;
    return atoi(name + 4);
}

static bool prefetch_experts(ggml_tensor *t, bool ask, void *d) {
    Engine *e = static_cast<Engine *>(d);
    const bool topk = strncmp(t->name, "ffn_moe_topk-", 13) == 0;
    if (ask) {
        if (t->op == GGML_OP_MUL_MAT_ID && t->src[0] && t->src[0]->data) {
            const int il = blk_of(t->src[0]->name);
            if (il >= 0 && il < 4096) {
                if ((int) e->experts.size() <= il) e->experts.resize(il + 1);
                auto &v = e->experts[il];
                if (std::find(v.begin(), v.end(), t->src[0]) == v.end()) v.push_back(t->src[0]);
            }
        }
        return topk && t->type == GGML_TYPE_I32;
    }
    const int il = atoi(t->name + 13);
    if (il < 0 || il >= (int) e->experts.size() || !t->data) return true;
    static const size_t page = (size_t) sysconf(_SC_PAGE_SIZE);
    std::vector<bool> picked;
    for (int64_t r = 0; r < t->ne[1]; r++)
        for (int64_t k = 0; k < t->ne[0]; k++) {
            const int32_t x = *(const int32_t *) ((const char *) t->data + r * t->nb[1] + k * t->nb[0]);
            if (x < 0) continue;
            if ((size_t) x >= picked.size()) picked.resize(x + 1, false);
            picked[x] = true;
        }
    for (const ggml_tensor *w : e->experts[il])
        for (size_t x = 0; x < picked.size(); x++) {
            if (!picked[x] || (int64_t) x >= w->ne[2]) continue;
            const uintptr_t a = (uintptr_t) w->data + x * w->nb[2], from = a & ~(uintptr_t) (page - 1);
            madvise((void *) from, a + w->nb[2] - from, MADV_WILLNEED);
            e->prefetched++;
        }
    return true;
}

static Engine *load_on(const std::string &path, const LoadOpts &o, ggml_backend_dev_t gpu, std::string &err, int sessions) {
    auto e = std::make_unique<Engine>();
    common_params &p = e->params;
    p.model.path = path;
    p.n_ctx = o.n_ctx > 0 ? o.n_ctx : 4096;
    p.n_batch = p.n_ubatch = o.n_batch;
    p.n_parallel = 1;
    p.cpuparams.n_threads = o.n_threads;
    // on the NPU the chat is read with the reply's count (decision 428): the NPU reads it, and the CPU's few parts in
    // between are small – eight threads woken for each only spin. On the CPU (also after the NPU fell back) every fast core
    p.cpuparams_batch.n_threads = gpu && is_npu(gpu) ? o.n_threads : o.n_threads_batch > 0 ? o.n_threads_batch : o.n_threads;
    p.n_gpu_layers = gpu ? 999 : 0; // all of it on the GPU, or none
    p.flash_attn_type = gpu && !is_npu(gpu) && o.no_fa ? LLAMA_FLASH_ATTN_TYPE_DISABLED : LLAMA_FLASH_ATTN_TYPE_AUTO; // decision 434
    p.swa_full = true; // a sliding-window model's memory can be cut anywhere, so an earlier turn is kept
    p.load_mtp = true; // read only when the file has MTP layers

    llama_model_params mp = common_model_params_to_llama(p);
    // only the device asked for: on the CPU nothing is offloaded, not even a large batch's work
    // the NPU (decision 428): as many of its sessions as asked, from the first; llama.cpp splits the layers evenly
    // between them (they report no memory of their own, so each counts the same)
    std::vector<ggml_backend_dev_t> devs = {gpu};
    if (gpu && is_npu(gpu))
        for (size_t i = 0; i < ggml_backend_dev_count() && (int) devs.size() < sessions; i++) {
            ggml_backend_dev_t d = ggml_backend_dev_get(i);
            if (d != gpu && is_npu(d)) devs.push_back(d);
        }
    devs.push_back(nullptr);
    mp.devices = devs.data();
    // a file bigger than the RAM holds (decision 436), on the CPU: a mixture of experts uses only part of its weights
    // for each token, so the kernel reads them from the mapped file as they are needed. llama.cpp's repacking for the
    // ARM CPU's faster sums copies every weight it can into memory – also the experts – so it is left off
    if (!gpu) {
        const uint64_t all = model_bytes(path);
        const long pages = sysconf(_SC_PHYS_PAGES), page = sysconf(_SC_PAGE_SIZE);
        const uint64_t ram = o.ram ? o.ram : pages > 0 && page > 0 ? (uint64_t) pages * (uint64_t) page : 0;
        if (all && runs_from_storage(all, ram)) {
            mp.use_extra_bufts = false;
            char d[200];
            snprintf(d, sizeof(d), "the %.1f GB file is more than the %.1f GB of RAM holds – read from storage as needed, without llama.cpp's faster CPU layout", all / 1073741824.0, ram / 1073741824.0);
            e->stream = d;
            ELOG("runs from storage: %s", d);
            if (!getenv("CHRONICLE_NO_PREFETCH")) {
                p.cb_eval = prefetch_experts;
                p.cb_eval_user_data = e.get();
            }
        }
    }
    // Gemma 4's per-layer table (1.8 of the 3.2 GB of an E2B) stays on the CPU. Left to itself, llama.cpp copies it into
    // memory here: neither the GPU nor the NPU takes a mapped file, which turns mapping off for the whole file. ON maps
    // the table alone, and each step asks the kernel for its tokens' rows; Android can drop those pages at any time
    if (gpu && o.lazy_table) mp.lazy_mode = LLAMA_LAZY_MODE_ON;
    g_table_in_file = false;
    e->model = llama_model_load_from_file(path.c_str(), mp);
    if (gpu) {
        e->table_in_file = g_table_in_file; // as llama.cpp said, not as asked
        const std::string more = (devs.size() > 2 ? ", " + std::to_string(devs.size() - 1) + " sessions" : "") + (e->table_in_file ? ", its word table read from the file" : "");
        e->backend = std::string(is_npu(gpu) ? "npu" : "gpu") + " (" + ggml_backend_dev_description(gpu) + more + ")";
    }
    if (!e->model) {
        err = "llama.cpp could not load this file (not a GGUF it knows, or too big for the memory free now)";
        return nullptr;
    }
    e->vocab = llama_model_get_vocab(e->model);
    int train = llama_model_n_ctx_train(e->model);
    if (train > 0 && p.n_ctx > train) p.n_ctx = train;
    e->n_ctx = p.n_ctx;
    // the context's memory (decision 346): 16 bits up to kv_q8_above tokens, 8 bits for a longer one – where the GPU
    // takes 8 bits (an Adreno before the 8xx does not). On the GPU 16 bits only up to 4096: gpu_wont_fit allows for
    // the model and 512 MB, and the OpenCL backend ends the app when its memory runs out (346 review)
    // the NPU (decision 427): what it cannot do with an 8-bit memory, the CPU does
    const bool q8_ok = !gpu || is_npu(gpu) || (gpu_takes_q8_kv(gpu) && !o.no_fa); // 8 bits need flash attention (434)
    // on the NPU 8 bits always (decision 428): its fast attention (8-bit HMX, htp-kparams.cpp) takes only an 8-bit
    // memory, and the memory is half the size; a model that will not take it gets 16 bits below, as anywhere
    const int q8_above = gpu && is_npu(gpu) ? 0 : gpu ? std::min(o.kv_q8_above, 4096) : o.kv_q8_above;
    p.cache_type_k = p.cache_type_v = q8_ok && p.n_ctx > q8_above ? GGML_TYPE_Q8_0 : GGML_TYPE_F16;

    // guessing ahead: the model's own MTP head, else a helper model that fits it (decision 347)
    const bool own_head = llama_model_n_layer_nextn(e->model) > 0;
    e->own_head = own_head;
    bool helper = false;
    if (o.draft > 0 && !own_head && !o.draft_path.empty()) {
        e->helper_why = helper_misfit(o.draft_path, e->model);
        helper = e->helper_why.empty();
        if (!helper) ELOG("helper not used: %s", e->helper_why.c_str());
    }
    const bool mtp = o.draft > 0 && (own_head || helper);
    if (helper) {
        // on the same device as the model: all of it on the GPU, or none
        p.speculative.draft.mparams.path = o.draft_path;
        p.speculative.draft.n_gpu_layers = gpu ? 999 : 0;
        p.speculative.draft.devices = {gpu, nullptr};
    }
    // guesses from the chat itself (decision 349): llama.cpp's n-gram map – the last 8 tokens looked up in the chat, and
    // what followed them there guessed. A wrong guess is taken back from the memory. A recurrent or hybrid model's
    // memory can go back only as far as the states it keeps (decision 350): with its MTP head, as many as the head
    // guesses (an n-gram guess is then no longer than the head's – the room is the head's count); without one, it is
    // made to keep NGRAM_RS of them, and a guess is at most that long
    const bool cuttable = !llama_model_is_recurrent(e->model) && !llama_model_is_hybrid(e->model);
    const int ngram = o.ngram <= 0 ? 0 : cuttable || mtp ? std::min(o.ngram, 32) : std::min(o.ngram, NGRAM_RS);
    if (mtp || ngram) {
        p.speculative.types.clear();
        // llama.cpp asks them in its own order: an n-gram guess when the chat has one, else the head's
        if (ngram) {
            p.speculative.types.push_back(COMMON_SPECULATIVE_TYPE_NGRAM_MAP_K);
            p.speculative.ngram_map_k.size_n = 8;
            p.speculative.ngram_map_k.size_m = (uint16_t) ngram;
        }
        if (mtp) p.speculative.types.push_back(COMMON_SPECULATIVE_TYPE_DRAFT_MTP);
        p.speculative.draft.n_max = mtp ? o.draft : ngram;
        auto lim = common_speculative_get_output_limits(p.n_batch, 1, std::max(mtp ? o.draft : 0, ngram));
        p.n_outputs_max = lim.total;
        p.n_outputs_max_per_seq = lim.per_seq;
    }
    Capture cap;
    for (int attempt = 0; attempt < 2 && !e->ctx; attempt++) {
        {
            std::lock_guard<std::mutex> l(g_cap_lock);
            cap.text.clear();
        }
        llama_context_params cp = common_context_params_to_llama(p);
        if (ngram && !cuttable && !mtp) cp.n_rs_seq = (uint32_t) ngram; // the states a wrong n-gram guess goes back over
        cp.abort_callback = [](void *d) { return static_cast<Engine *>(d)->stop.load(); };
        cp.abort_callback_data = e.get();
        // on the NPU the scheduler says what it puts on the CPU (decision 429): read once, when the context is made
        const bool tell = gpu && is_npu(gpu) && !getenv("GGML_SCHED_DEBUG");
        if (tell) setenv("GGML_SCHED_DEBUG", "1", 1);
        e->ctx = llama_init_from_model(e->model, cp);
        if (tell) unsetenv("GGML_SCHED_DEBUG");
        if (e->ctx) break;
        // the other kind once: a model that refuses the 8-bit memory gets 16 bits; 16 bits that did not fit, half of it
        if (p.cache_type_k == GGML_TYPE_Q8_0) p.cache_type_k = p.cache_type_v = GGML_TYPE_F16;
        else if (q8_ok) p.cache_type_k = p.cache_type_v = GGML_TYPE_Q8_0;
        else break;
    }
    if (!e->ctx) {
        err = "not enough memory for this model's context – try a shorter context or a smaller model";
        return nullptr;
    }
    e->n_batch = (int) llama_n_batch(e->ctx); // llama.cpp makes it no bigger than the context
    e->kv = ggml_type_name(p.cache_type_k);
    {
        std::lock_guard<std::mutex> l(g_cap_lock);
        read_capture(e.get(), cap.text);
        if (gpu && !is_npu(gpu) && o.no_fa) e->fa = "off (the app closed the last time this model ran on the GPU with it)";
        if (gpu && is_npu(gpu)) e->cpu_parts = split_summary(cap.splits);
        cap.text.clear();
    }
    if (mtp) {
        try {
            common_params pd = common_base_params_to_speculative(p);
            e->spec_init = common_speculative_init_from_params(pd, e->model, e->ctx);
            p.speculative.draft.ctx_tgt = e->ctx;
            p.speculative.draft.ctx_dft = e->spec_init->context();
            e->ctx_dft = p.speculative.draft.ctx_dft;
            if (e->ctx_dft) e->spec = common_speculative_init(p.speculative, 1);
            e->spec_n = e->spec_most = p.speculative.draft.n_max;
        } catch (const std::exception &x) {
            ELOG("MTP: %s", x.what());
        }
        if (!e->spec) {
            // replies without the draft head: still right, only slower
            e->spec_init.reset();
            e->ctx_dft = nullptr;
            if (helper) e->helper_why = "llama.cpp could not load the helper";
        }
        e->helper = helper && e->spec;
    }
    if (ngram && !e->spec) {
        // no head: the n-gram guesses alone (with a head they are part of its set-up above). After a head that could not
        // be set up, nothing of it is kept (its context may be freed, 349 review)
        p.speculative.types = {COMMON_SPECULATIVE_TYPE_NGRAM_MAP_K};
        p.speculative.draft.ctx_dft = p.speculative.draft.ctx_tgt = nullptr;
        try {
            e->spec = common_speculative_init(p.speculative, 1);
        } catch (const std::exception &x) {
            ELOG("n-gram guesses: %s", x.what());
        }
    }
    if (ngram && e->spec) e->ngram = ngram;
    // (decision 428: no warm-up of its own for the NPU – the check below runs two tokens through the model at load, which
    // sets up the NPU's graph; the backend lays the weights out for it already when the context is made)
    e->rm = common_context_can_seq_rm(e->ctx); // (clears the memory: nothing is in it yet)
    // the n-gram guesses need a memory a wrong guess can be cut from anywhere (349 review: by what the context can do,
    // not only by the kind of model)
    // a memory that keeps states can take back only as many as it keeps (350 review: a guess is then no longer than
    // that, also when the head was meant to set the count but could not be set up)
    if (e->ngram && e->rm != COMMON_CONTEXT_SEQ_RM_TYPE_PART) {
        const int kept = e->rm == COMMON_CONTEXT_SEQ_RM_TYPE_RS ? (int) llama_n_rs_seq(e->ctx) : 0;
        if (kept > 0) {
            e->ngram = std::min(e->ngram, kept);
        } else if (!e->ctx_dft) {
            common_speculative_free(e->spec);
            e->spec = nullptr;
            e->ngram = 0;
        } else {
            e->ngram = 0; // (not reached: a head needs a memory that keeps states)
        }
    }
    try {
        e->tmpls = common_chat_templates_init(e->model, "");
    } catch (const std::exception &x) {
        ELOG("chat template: %s", x.what());
    }
    return e.release();
}

// ---------- the chat's memory kept on the phone (decision 562) ----------
// Letting the model go (Android wants the memory, it was idle, another model) or answering another chat threw away what
// the model had read, and the chat was read from its first word again – minutes for a long roleplay on the CPU. It is kept
// in the app's cache folder instead: "<n>.chat" (what it was made with, the tokens, the checkpoints, the head's memory)
// and "<n>.mem" (llama.cpp's own file of the memory). The chat file is written last, under another name first, so a pair
// that was cut short is never read. Both are forced to the storage before the copy they replace goes, and the chat file
// ends with a checksum of both: a phone that lost its power can leave a file of the right size with holes in it (690).

static const char KEEP_MAGIC[8] = {'C', 'H', 'K', 'E', 'E', 'P', '0', '1'};
static const int KEEP_FILES = 4;
static const uint64_t KEEP_BYTES = (uint64_t) 1 << 30;       // all of them together
static const uint64_t KEEP_FREE = (uint64_t) 2 << 30;        // what the phone's storage keeps free beside them
static const size_t KEEP_MIN = 512;                          // a chat shorter than this is read again soon enough

static const std::string KEEP_BUILD = "|" __DATE__ " " __TIME__;

// The kept chats' folder is one engine's at a time (decision 690): Android can make the screen anew, and the app then has
// two for a while – each took the other's half written files for leftovers. Taken on the plugins' workers only (keep,
// swap_chats, keep_in, forget_kept), never by a Stop, and nothing in it waits for another lock of the app.
static std::recursive_mutex g_keep_lock;

/** A checksum (four sums side by side, as fast as the memory is read): against holes and lost pages, not against people. */
static uint64_t sum_of(const void *data, size_t n, uint64_t h) {
    const uint64_t A = 0x9E3779B185EBCA87ull, B = 0xC2B2AE3D27D4EB4Full;
    const uint8_t *p = (const uint8_t *) data;
    const auto mix = [&](uint64_t v, uint64_t w) { return v += w * B, v = v << 31 | v >> 33, v * A; };
    uint64_t v[4] = {h ^ A, h ^ B, h + n, h}, w[4];
    size_t i = 0;
    for (; i + 32 <= n; i += 32) {
        memcpy(w, p + i, 32);
        for (int k = 0; k < 4; k++) v[k] = mix(v[k], w[k]);
    }
    memset(w, 0, 32);
    if (i < n) memcpy(w, p + i, n - i);
    for (int k = 0; k < 4; k++) h = mix(h, mix(v[k], w[k]));
    return h;
}

struct File {
    FILE *f;
    uint64_t left = 0; // what is still unread: no length in the file is believed beyond it
    bool ok = true;
    uint64_t sum = 0; // of all that was written or read, piece by piece: they are the same pieces both ways
    File(const std::string &p, const char *mode) : f(fopen(p.c_str(), mode)) {
        struct stat st;
        if (f && fstat(fileno(f), &st) == 0) left = (uint64_t) st.st_size;
        ok = f != nullptr;
    }
    ~File() {
        if (f) fclose(f);
    }
    void put(const void *p, size_t n) {
        ok = ok && (n == 0 || fwrite(p, 1, n, f) == n);
        if (ok && n) sum = sum_of(p, n, sum);
    }
    void get(void *p, size_t n) {
        ok = ok && n <= left && (n == 0 || fread(p, 1, n, f) == n);
        if (ok) left -= n;
        if (ok && n) sum = sum_of(p, n, sum);
    }
    /** It could not be opened or read just now (too many files open, …): that says nothing about what is in it. */
    bool unread() const { return !f || ferror(f); }
    template <class T> void put(const T &v) { put(&v, sizeof(T)); }
    template <class T> T get() {
        T v{};
        get(&v, sizeof(T));
        return v;
    }
    template <class T> void put_list(const T &v) {
        put((uint64_t) v.size());
        put(v.data(), v.size() * sizeof(v[0]));
    }
    template <class T> void get_list(T &v) {
        const uint64_t n = get<uint64_t>();
        ok = ok && n <= left / sizeof(v[0]);
        if (!ok) return;
        v.resize((size_t) n);
        get(v.data(), (size_t) n * sizeof(v[0]));
    }
};

struct Kept {
    std::string base; // its path without the ending
    std::string key, vision;
    std::vector<llama_token> toks;
    std::vector<int64_t> ckpts; // where its checkpoints are
    int32_t pos_min = 0;
    uint64_t mem_bytes = 0, bytes = 0;
    time_t at = 0;
};

static void drop_kept(const std::string &base) {
    unlink((base + ".chat").c_str());
    unlink((base + ".mem").c_str());
}

/** A whole file's checksum. Just written or about to be read, it is in the phone's file cache: read from storage once. */
static bool file_sum(const std::string &path, uint64_t &sum) {
    const int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) return false;
    std::vector<uint8_t> buf(1 << 20);
    sum = 0;
    size_t have = 0;
    for (ssize_t n = 1; n > 0;) {
        n = read(fd, buf.data() + have, buf.size() - have);
        if (n < 0) return close(fd), false;
        have += (size_t) n;
        if (have == buf.size() || n == 0) sum = sum_of(buf.data(), have, sum), have = 0; // the same pieces however it was read
    }
    close(fd);
    return true;
}

/** What was written to this file, or a folder's names, are on the storage when this returns. */
static bool to_storage(const std::string &path) {
    const int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (fd < 0) return false;
    const bool ok = fsync(fd) == 0;
    close(fd);
    return ok;
}

/** What comes first in a chat file: enough to tell whether it helps. */
static bool read_head(File &f, Kept &k) {
    char magic[8] = {0};
    f.get(magic, 8);
    if (!f.ok || memcmp(magic, KEEP_MAGIC, 8) != 0) return false;
    f.get_list(k.key);
    f.get_list(k.vision);
    f.get_list(k.toks);
    f.get_list(k.ckpts);
    k.pos_min = f.get<int32_t>();
    k.mem_bytes = f.get<uint64_t>();
    return f.ok;
}

/** Surely not there, not only out of reach just now. */
static bool is_gone(const std::string &path, struct stat &st) { return stat(path.c_str(), &st) != 0 && errno == ENOENT; }

/** The chats kept, the newest first; what was read and is broken, or is half written, goes. */
static std::vector<Kept> kept_chats(const std::string &dir) {
    std::vector<Kept> out;
    DIR *d = opendir(dir.c_str());
    if (!d) return out;
    std::vector<std::string> names;
    while (dirent *x = readdir(d)) names.push_back(x->d_name);
    closedir(d);
    for (auto &n : names) {
        const size_t dot = n.find('.');
        if (dot == std::string::npos || dot == 0) continue;
        const std::string base = dir + "/" + n.substr(0, dot), end = n.substr(dot);
        struct stat a = {}, b = {};
        if (end == ".part" || (end == ".mem" && is_gone(base + ".chat", a))) unlink((dir + "/" + n).c_str());
        if (end != ".chat") continue;
        Kept k;
        k.base = base;
        bool ok = !is_gone(base + ".mem", b);
        if (ok) {
            if (stat((base + ".chat").c_str(), &a) != 0 || b.st_ino == 0) continue; // out of reach just now
            File f(base + ".chat", "rb");
            ok = read_head(f, k) && k.mem_bytes == (uint64_t) b.st_size;
            if (!ok && f.unread()) continue;
            k.bytes = (uint64_t) a.st_size + (uint64_t) b.st_size;
            k.at = a.st_mtime;
        }
        if (ok) out.push_back(std::move(k));
        else drop_kept(base);
    }
    std::sort(out.begin(), out.end(), [](const Kept &a, const Kept &b) { return a.at != b.at ? a.at > b.at : a.base > b.base; });
    return out;
}

/** Of no use to any chat any more: its model was deleted, or an app before this one kept it. */
static bool of_no_use(const Kept &k) {
    return access(k.key.substr(0, k.key.find(':')).c_str(), F_OK) != 0 || k.key.size() < KEEP_BUILD.size() || k.key.compare(k.key.size() - KEEP_BUILD.size(), std::string::npos, KEEP_BUILD) != 0;
}

static size_t same_start(const std::vector<llama_token> &a, const std::vector<llama_token> &b) {
    size_t n = 0;
    while (n < a.size() && n < b.size() && a[n] == b[n]) n++;
    return n;
}

/**
 * A chat longer than its room whose oldest messages were left out (decision 565): past the instructions nothing is at the
 * same place any more, but what was read last is still in it. Its older memory is of no use to any chat.
 */
static bool moved_on(const std::vector<llama_token> &old, const std::vector<llama_token> &now) {
    const size_t run = 32, from = same_start(old, now);
    if (old.size() < from + 4 * run) return false;
    for (double part : {0.6, 0.75, 0.9}) {
        const size_t at = from + (size_t) ((double) (old.size() - from) * part);
        if (at + run > old.size()) continue;
        if (std::search(now.begin() + (long) from, now.end(), old.begin() + (long) at, old.begin() + (long) (at + run)) != now.end()) return true;
    }
    return false;
}

static bool has_pictures(const std::vector<llama_token> &t) {
    return std::any_of(t.begin(), t.end(), [](llama_token x) { return x < 0; });
}

/** A file by its name, size and time: another file under the same name is another model. */
static std::string file_mark(const std::string &path) {
    struct stat st;
    if (path.empty() || stat(path.c_str(), &st) != 0) return "";
    return path + ":" + std::to_string((long long) model_bytes(path)) + ":" + std::to_string((long long) st.st_mtime);
}

void keep_in(Engine *e, const std::string &dir) {
    if (!e || !e->ctx) return;
    e->keep_dir = dir;
    if (dir.empty()) return;
    // everything the memory's bytes depend on; the build's own time stands for the version of llama.cpp in it
    e->keep_key = file_mark(e->params.model.path) + "|" + (e->helper ? file_mark(e->params.speculative.draft.mparams.path) : "") + "|" + std::to_string(e->n_ctx) + "|" + e->kv + "|" + e->fa + "|" +
                  e->backend.substr(0, 3) + "|" + (e->ctx_dft ? "head" : "") + "|" + std::to_string(e->ngram) + "|" + llama_print_system_info() + KEEP_BUILD;
    // what an app that ended in the middle of a save left there, and the chats of deleted models: they stayed until the
    // next long chat (decision 690). Once, at the first model that loads: then its folder, and so the others', is there
    std::lock_guard<std::recursive_mutex> l(g_keep_lock);
    static std::set<std::string> cleaned;
    if (!cleaned.insert(dir).second) return;
    for (auto &k : kept_chats(dir)) if (of_no_use(k)) drop_kept(k.base);
}

void forget_kept(const std::string &dir) {
    std::lock_guard<std::recursive_mutex> l(g_keep_lock);
    std::vector<std::string> names;
    if (DIR *d = opendir(dir.c_str())) {
        while (dirent *x = readdir(d)) if (x->d_name[0] != '.') names.push_back(x->d_name);
        closedir(d);
    }
    for (auto &n : names) unlink((dir + "/" + n).c_str());
}

static double ms_since(std::chrono::steady_clock::time_point t) {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count();
}

/** A save between its two halves: no other engine is in the folder, and what it wrote goes with it unless it was finished. */
struct Keeping {
    std::unique_lock<std::recursive_mutex> lock{g_keep_lock};
    std::string dir, base;
    std::vector<std::string> old; // what goes once this one is on the storage
    std::unique_ptr<File> chat;   // its ".part", still open: the checksums come last
    size_t wrote = 0, tokens = 0;
    double ms = 0;
    bool done = false;
    ~Keeping() {
        if (done || base.empty()) return;
        chat.reset();
        unlink((base + ".part").c_str());
        drop_kept(base);
        ELOG("the chat's memory was not kept: it could not be written");
    }
    bool whole() const { // (llama.cpp does not look at the file's close: with the storage full in its last bytes it says all was written)
        struct stat mem;
        return wrote > 0 && stat((base + ".mem").c_str(), &mem) == 0 && (uint64_t) mem.st_size == wrote;
    }
};

Keeping *keep_begin(Engine *e) {
    if (!e || !e->ctx || e->side_left || e->keep_dir.empty() || e->cached.size() < KEEP_MIN || e->cached == e->kept) return nullptr;
    try {
        auto w = std::make_unique<Keeping>();
        mkdir(e->keep_dir.c_str(), 0700);
        const size_t n = llama_state_seq_get_size_ext(e->ctx, e->stash_seq(e->ctx), 0);
        const size_t m = e->ctx_dft ? llama_state_seq_get_size_ext(e->ctx_dft, e->stash_seq(e->ctx_dft), 0) : 0;
        size_t c = 0;
        for (auto &k : e->ckpts) c += k->size();
        const uint64_t need = (uint64_t) n + m + c + e->cached.size() * sizeof(llama_token) * 2;
        struct statvfs v;
        if (n == 0 || need > KEEP_BYTES || statvfs(e->keep_dir.c_str(), &v) != 0 || (uint64_t) v.f_bavail * v.f_frsize < need + KEEP_FREE) return nullptr;
        // the same chat kept earlier goes (this one went on from it), then the oldest until this one fits – but only once
        // this one is written: a save cut short (the app closed, the storage full) left the chat with no copy at all
        const auto t0 = std::chrono::steady_clock::now();
        uint64_t sum = need;
        int count = 1;
        for (auto &k : kept_chats(e->keep_dir)) {
            const bool same = k.key == e->keep_key && (same_start(k.toks, e->cached) * 10 >= k.toks.size() * 9 || moved_on(k.toks, e->cached));
            if (of_no_use(k)) {
                drop_kept(k.base);
                continue;
            }
            if (same || count >= KEEP_FILES || sum + k.bytes > KEEP_BYTES) {
                w->old.push_back(k.base);
                continue;
            }
            sum += k.bytes;
            count++;
        }
        const auto now = std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
        w->dir = e->keep_dir;
        w->base = e->keep_dir + "/" + std::to_string((long long) now);
        w->tokens = e->cached.size();
        w->wrote = llama_state_seq_save_file(e->ctx, (w->base + ".mem").c_str(), e->stash_seq(e->ctx), e->cached.data(), e->cached.size());
        if (!w->whole()) return nullptr;
        w->chat = std::make_unique<File>(w->base + ".part", "wb");
        File &f = *w->chat;
        if (!f.ok) return nullptr;
        f.put(KEEP_MAGIC, 8);
        f.put_list(e->keep_key);
        f.put_list(file_mark(e->mmproj));
        f.put_list(e->cached);
        std::vector<int64_t> at;
        for (auto &k : e->ckpts) at.push_back(k->n_tokens);
        f.put_list(at);
        f.put((int32_t) llama_memory_seq_pos_min(e->mem(), 0));
        f.put((uint64_t) w->wrote);
        std::vector<uint8_t> dft(m), spec;
        if (m && llama_state_seq_get_data_ext(e->ctx_dft, dft.data(), m, e->stash_seq(e->ctx_dft), 0) != m) f.ok = false;
        if (e->spec) common_speculative_get_state(e->spec, 0, spec);
        f.put_list(dft);
        f.put_list(spec);
        for (auto &k : e->ckpts) {
            f.put((int32_t) k->pos_min);
            f.put((int32_t) k->pos_max);
            f.put_list(k->data_tgt);
            f.put_list(k->data_dft);
            f.put_list(k->data_spec);
        }
        if (!f.ok || fflush(f.f) != 0) return nullptr;
        w->ms = ms_since(t0);
        return w.release();
    } catch (const std::exception &x) {
        ELOG("the chat's memory was not kept: %s", x.what());
        return nullptr;
    }
}

bool keep_end(Keeping *k) {
    std::unique_ptr<Keeping> w(k);
    if (!w) return false;
    try {
        const auto t0 = std::chrono::steady_clock::now();
        const std::string mem = w->base + ".mem", part = w->base + ".part", chat = w->base + ".chat";
        uint64_t sum = 0;
        if (!file_sum(mem, sum) || !to_storage(mem)) return false;
        File &f = *w->chat;
        f.put(sum);
        f.put(uint64_t(f.sum));
        if (!f.ok || fflush(f.f) != 0) return false;
        w->chat.reset();
        // on the storage, whole, under its name, and the name too (a power cut keeps none of this order by itself): only
        // then the copy from before may go
        if (!to_storage(part) || rename(part.c_str(), chat.c_str()) != 0 || !to_storage(w->dir) || !w->whole()) return false;
        w->done = true;
        for (auto &b : w->old) drop_kept(b);
        ELOG("a chat's memory kept: %zu tokens, %.1f MB, %.0f ms, then %.0f ms until it was on the storage", w->tokens, (double) w->wrote / 1048576, w->ms, ms_since(t0));
        return true;
    } catch (const std::exception &x) {
        ELOG("the chat's memory was not kept: %s", x.what());
        return false;
    }
}

bool keep(Engine *e) {
    if (!keep_end(keep_begin(e))) return false;
    e->kept = e->cached;
    return true;
}

void keep_not(Engine *e) {
    if (e) e->kept = e->cached;
}

/** The kept chat into the model's memory, in place of what is there. broken: its files were read and are not what was written. */
static bool bring_back(Engine *e, const Kept &k, bool &broken) {
    File f(k.base + ".chat", "rb");
    Kept h;
    read_head(f, h);
    std::vector<uint8_t> dft, spec;
    f.get_list(dft);
    f.get_list(spec);
    std::vector<std::unique_ptr<common_prompt_checkpoint>> ck;
    for (size_t i = 0; i < h.ckpts.size() && f.ok; i++) {
        auto c = std::make_unique<common_prompt_checkpoint>();
        const auto lo = f.get<int32_t>(), hi = f.get<int32_t>();
        c->update_pos(h.ckpts[i], lo, hi);
        f.get_list(c->data_tgt);
        f.get_list(c->data_dft);
        f.get_list(c->data_spec);
        ck.push_back(std::move(c));
    }
    // (one without checksums was cut off: the key holds the build's time, so none from before them is ever taken)
    const auto mem = f.get<uint64_t>(), read = f.sum, chat = f.get<uint64_t>();
    uint64_t sum = 0;
    if (f.unread()) return false;
    broken = !f.ok || f.left || chat != read;
    if (broken || !file_sum(k.base + ".mem", sum)) return false;
    broken = sum != mem;
    if (broken || (int) h.toks.size() > e->n_ctx) return false;
    e->forget();
    std::vector<llama_token> t(h.toks.size());
    size_t nt = 0;
    bool ok = llama_state_seq_load_file(e->ctx, (k.base + ".mem").c_str(), e->stash_seq(e->ctx), t.data(), t.size(), &nt) > 0 && nt == h.toks.size() && t == h.toks;
    if (ok && e->ctx_dft && !dft.empty()) ok = llama_state_seq_set_data_ext(e->ctx_dft, dft.data(), dft.size(), e->stash_seq(e->ctx_dft), 0) == dft.size();
    ok = ok && llama_memory_seq_pos_max(e->mem(), 0) + 1 == (llama_pos) h.toks.size();
    if (!ok) {
        e->forget();
        return false;
    }
    e->cached = std::move(h.toks);
    e->ckpts = std::move(ck);
    e->kept = e->cached;
    if (e->spec) common_speculative_set_state(e->spec, 0, spec);
    utime((k.base + ".chat").c_str(), nullptr); // used now: the last to go
    return true;
}

/** How many of these tokens a kept chat would save reading, as the engine can cut it. */
static size_t worth(const Engine *e, const Kept &k, const std::vector<llama_token> &toks) {
    const size_t n = same_start(k.toks, toks);
    if (n == k.toks.size()) return n;
    if (e->rm == COMMON_CONTEXT_SEQ_RM_TYPE_PART) {
        const int32_t w = llama_model_n_swa(e->model);
        return w > 0 && k.pos_min > std::max<int32_t>(0, (int32_t) n - w) ? 0 : n;
    }
    size_t best = 0;
    for (int64_t c : k.ckpts)
        if (c >= 0 && (size_t) c <= n) best = std::max(best, (size_t) c);
    return best;
}

/** Before a chat is read: another chat's memory is kept, and this one's brought back when it was. true: brought back. */
static bool swap_chats(Engine *e, const std::vector<llama_token> &toks) {
    if (e->keep_dir.empty()) return false;
    std::lock_guard<std::recursive_mutex> l(g_keep_lock);
    const size_t have = same_start(e->cached, toks);
    // mostly another chat (an edit or a new version of a reply keeps most of it)
    if (have * 2 < e->cached.size() && !moved_on(e->cached, toks)) keep(e);
    if (have + KEEP_MIN / 2 >= toks.size()) return false;
    const std::string vision = file_mark(e->mmproj);
    auto all = kept_chats(e->keep_dir);
    for (;;) {
        const Kept *best = nullptr;
        size_t most = have + KEEP_MIN / 2;
        for (auto &k : all) {
            if (k.key != e->keep_key || (has_pictures(k.toks) && k.vision != vision)) continue;
            const size_t w = worth(e, k, toks);
            if (w > most) most = w, best = &k;
        }
        if (!best) return false;
        const auto t0 = std::chrono::steady_clock::now();
        bool broken = false;
        if (bring_back(e, *best, broken)) {
            ELOG("a chat's memory brought back: %zu tokens, %.1f MB, %.0f ms", e->cached.size(), (double) best->bytes / 1048576, ms_since(t0));
            return true;
        }
        // whole files that could not be taken now (no memory, too many files open) are not at fault, nor would another do better
        ELOG("a kept chat could not be read%s", broken ? ": thrown away" : "");
        if (!broken) return false;
        drop_kept(best->base);
        all.erase(all.begin() + (best - all.data())); // an older one of the same chat may still be whole
    }
}

void free_engine(Engine *e) { delete e; }

void cancel(Engine *e) {
    if (e) e->stop = true;
}

void arm(Engine *e) {
    if (e) e->stop = false;
}

/**
 * The threads for what comes next (decision 344): reading the chat with every fast core, or writing the reply with the
 * reply's count. llama.cpp takes the batch count for any step of more than one token – and a reply step with the MTP
 * head's guesses is one – so while writing, both counts are the reply's.
 */
static void use_threads(Engine *e, bool reading) {
    const int write = e->params.cpuparams.n_threads;
    const int n = reading ? e->params.cpuparams_batch.n_threads : write;
    llama_set_n_threads(e->ctx, write, n);
    if (e->spec_init && e->spec_init->context()) llama_set_n_threads(e->spec_init->context(), write, n);
}

void set_threads(Engine *e, int n_threads, int n_threads_batch) {
    if (!e || !e->ctx || n_threads < 1) return;
    e->params.cpuparams.n_threads = n_threads; // the next reply is written with it (generate sets the counts)
    if (n_threads_batch > 0) {
        const int read = e->backend.rfind("npu", 0) == 0 ? n_threads : n_threads_batch; // as load_on
        // the vision file has its count from when it was loaded: it loads again with the next picture
        if (read != e->params.cpuparams_batch.n_threads && e->mctx) mtmd_free(e->mctx), e->mctx = nullptr;
        e->params.cpuparams_batch.n_threads = read;
    }
    use_threads(e, false);
}

static std::string render(Engine *e, const std::vector<ChatMsg> &chat, bool gen, bool thinking, std::vector<std::string> *stops) {
    std::vector<common_chat_msg> msgs;
    for (auto &m : chat) {
        common_chat_msg c;
        c.role = m.role;
        c.content = m.content;
        // its pictures (decision 544): a marker each before its text, where the vision file's tokens go
        if (!m.images.empty()) {
            std::string marks;
            for (size_t k = 0; k < m.images.size(); k++) marks += std::string(mtmd_default_marker()) + "\n";
            c.content = marks + c.content;
        }
        msgs.push_back(std::move(c));
    }
    if (e->tmpls) {
        common_chat_templates_inputs in;
        in.messages = msgs;
        // a reply already begun (continue, or a prefill): the model goes on inside that message
        const bool cont = gen && !msgs.empty() && msgs.back().role == "assistant";
        in.add_generation_prompt = gen && !cont;
        in.continue_final_message = cont ? COMMON_CHAT_CONTINUATION_AUTO : COMMON_CHAT_CONTINUATION_NONE;
        in.enable_thinking = thinking;
        for (bool jinja : {true, false}) {
            try {
                in.use_jinja = jinja;
                auto r = common_chat_templates_apply(e->tmpls.get(), in);
                if (stops) *stops = r.additional_stops;
                return r.prompt.str();
            } catch (const std::exception &x) {
                ELOG("template (jinja=%d): %s", jinja ? 1 : 0, x.what());
            }
        }
    }
    // no usable template: a plain transcript
    std::string s;
    for (auto &m : msgs) s += m.role + ": " + m.content + "\n";
    return gen ? s + "assistant:" : s;
}

static std::vector<llama_token> tokens_of(Engine *e, const std::string &text) {
    auto t = common_tokenize(e->vocab, text, false, true);
    if (llama_vocab_get_add_bos(e->vocab) && (t.empty() || t[0] != llama_vocab_bos(e->vocab))) t.insert(t.begin(), llama_vocab_bos(e->vocab));
    return t;
}

// ---------- pictures (decision 544) ----------
// A chat with pictures is read through the vision file: the prompt becomes text pieces and picture pieces. Each picture
// takes as many places in the model's memory as it has tokens; in the list of tokens the engine keeps (to reuse what the
// model already read) those places hold ids that no text token has, made from the picture's own SHA-256 – so the same
// picture in the next turn matches, and the model reads only what changed, as with text. Models that place pictures in
// two dimensions (M-RoPE: Qwen-VL and others) are not taken: their places do not run one after another.

static bool vision_ready(Engine *e) {
    if (e->mctx) return true;
    if (e->mmproj.empty()) {
        if (e->vision_why.empty()) e->vision_why = "this model has no vision file on the phone";
        return false;
    }
    if (!e->vision_why.empty()) return false; // tried: it did not load
    mtmd_context_params mp = mtmd_context_params_default();
    // the GPU when the model runs there; the CPU beside the NPU or the CPU
    mp.use_gpu = e->backend.rfind("gpu", 0) == 0;
    // only when it fits beside the model: OpenCL out of memory closes the app instead of failing (as for the model itself)
    if (mp.use_gpu) {
        ggml_backend_dev_t gpu = gpu_device();
        if (gpu && !gpu_wont_fit(e->mmproj, gpu, tables_on_cpu(e->mmproj), false).empty()) mp.use_gpu = false;
        mp.device = gpu; // decision 565: else the first that calls itself a GPU, which is the NPU once that was used
    }
    mp.n_threads = std::max(1, (int) e->params.cpuparams_batch.n_threads);
    mp.print_timings = false;
    mp.warmup = false;
    // a chat model kept from flash attention after it closed the app (434): its pictures are read without it too (562)
    if (e->params.flash_attn_type == LLAMA_FLASH_ATTN_TYPE_DISABLED) mp.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_DISABLED;
    e->mctx = mtmd_init_from_file(e->mmproj.c_str(), e->model, mp);
    if (!e->mctx && mp.use_gpu) {
        mp.use_gpu = false;
        e->mctx = mtmd_init_from_file(e->mmproj.c_str(), e->model, mp);
    }
    if (!e->mctx) {
        e->vision_why = "the vision file did not load with this model (made for another model?)";
        return false;
    }
    if (!mtmd_support_vision(e->mctx)) e->vision_why = "the vision file reads no pictures (audio only)";
    else if (mtmd_decode_use_mrope(e->mctx)) e->vision_why = "this model places pictures in two dimensions (M-RoPE) – not supported yet";
    if (!e->vision_why.empty()) {
        mtmd_free(e->mctx);
        e->mctx = nullptr;
        return false;
    }
    return true;
}

void set_vision(Engine *e, const std::string &mmproj_path) {
    if (!e || e->mmproj == mmproj_path) return;
    if (e->mctx) mtmd_free(e->mctx);
    e->mctx = nullptr;
    e->seen.clear();
    if (has_pictures(e->cached)) e->forget(); // read by another vision file (decision 562)
    e->mmproj = mmproj_path;
    e->vision_why.clear();
}

// the place-holding id of a picture's k-th token: below zero, never a text token's
static llama_token media_id(const char *id, size_t k) {
    uint32_t h = 2166136261u;
    for (const char *p = id ? id : ""; *p; p++) h = (h ^ (uint8_t) *p) * 16777619u;
    return -1 - (llama_token) ((h + (uint32_t) k * 2654435761u) & 0x3fffffff);
}

struct Media {
    size_t at; // where it starts among the tokens
    size_t n;
    const mtmd_input_chunk *chunk;
};
struct Tokens {
    std::vector<llama_token> toks;
    std::vector<Media> media;
    std::unique_ptr<mtmd_input_chunks, void (*)(mtmd_input_chunks *)> chunks{nullptr, mtmd_input_chunks_free};
};
struct Pictures {
    std::vector<mtmd_bitmap *> bmps;
    ~Pictures() {
        for (auto *b : bmps) mtmd_bitmap_free(b);
    }
};

// a prompt's tokens; with pictures, read through the vision file (false: they could not be)
static bool tokens_with(Engine *e, const std::string &text, const Pictures &pics, Tokens &out) {
    out.toks.clear();
    out.media.clear();
    if (pics.bmps.empty()) {
        out.toks = tokens_of(e, text);
        return true;
    }
    out.chunks.reset(mtmd_input_chunks_init());
    mtmd_input_text in{text.c_str(), text.size(), false, true};
    std::vector<const mtmd_bitmap *> b(pics.bmps.begin(), pics.bmps.end());
    if (mtmd_tokenize(e->mctx, out.chunks.get(), &in, b.data(), b.size()) != 0) return false;
    if (llama_vocab_get_add_bos(e->vocab)) out.toks.push_back(llama_vocab_bos(e->vocab));
    for (size_t i = 0; i < mtmd_input_chunks_size(out.chunks.get()); i++) {
        const mtmd_input_chunk *c = mtmd_input_chunks_get(out.chunks.get(), i);
        if (mtmd_input_chunk_get_type(c) == MTMD_INPUT_CHUNK_TYPE_TEXT) {
            size_t n = 0;
            const llama_token *t = mtmd_input_chunk_get_tokens_text(c, &n);
            for (size_t k = 0; k < n; k++) {
                // the template's own BOS, when it writes one: kept once
                if (out.toks.size() == 1 && k == 0 && t[0] == out.toks[0] && llama_vocab_get_add_bos(e->vocab)) continue;
                out.toks.push_back(t[k]);
            }
        } else {
            const size_t n = mtmd_input_chunk_get_n_tokens(c);
            if ((size_t) mtmd_input_chunk_get_n_pos(c) != n) return false;
            out.media.push_back({out.toks.size(), n, c});
            const char *id = mtmd_input_chunk_get_id(c);
            for (size_t k = 0; k < n; k++) out.toks.push_back(media_id(id, k));
        }
    }
    return true;
}

static std::string generate_inner(Engine *e, const std::vector<ChatMsg> &chat, const GenOpts &g, const std::function<void(const std::string &)> &on_text);

// what is written for a model whose thought reached its budget (decision 348), in its own voice so it goes on to answer;
// the mark finds it in the reply (the thought was cut)
static const char *THINK_ENOUGH = "\n\nI have thought about this long enough; time to answer.\n";
static const char *THINK_ENOUGH_MARK = "thought about this long enough; time to answer";

std::string generate(Engine *e, const std::vector<ChatMsg> &chat, const GenOpts &g, const std::function<void(const std::string &)> &on_text) {
    if (!e || !e->ctx) return "{\"error\":\"no model loaded\"}";
    // a Stop that came before this started (after arm()) counts: the flag is cleared when the request is over
    std::string out;
    try {
        if (g.side && !e->set_aside()) keep(e);
        out = generate_inner(e, chat, g, on_text);
        if (g.side) e->put_back();
    } catch (const std::exception &x) {
        // (out of memory, a template that throws…) the memory may be anything now: start clean
        e->stash = {};
        e->forget();
        out = std::string("{\"error\":\"") + json_escape(x.what()) + "\"}";
    }
    e->stop = false;
    return out;
}

static std::string generate_inner(Engine *e, const std::vector<ChatMsg> &chat_in, const GenOpts &g, const std::function<void(const std::string &)> &on_text) {
    // the chat's pictures (decision 544): read through the vision file; without one (or one that cannot read them) they
    // are left out, and the message says so, so the model does not answer as if it saw them
    std::vector<ChatMsg> chat = chat_in;
    Pictures pics;
    size_t n_pics = 0;
    for (auto &m : chat) n_pics += m.images.size();
    std::string vision_note;
    if (n_pics && vision_ready(e)) {
        for (auto &m : chat) {
            std::vector<std::string> kept;
            for (auto &img : m.images) {
                auto w = mtmd_helper_bitmap_init_from_buf(e->mctx, (const unsigned char *) img.data(), img.size(), false, mtmd_helper_init_opt_default());
                if (w.video_ctx) mtmd_helper_video_free(w.video_ctx);
                if (!w.bitmap || mtmd_bitmap_is_audio(w.bitmap)) {
                    if (w.bitmap) mtmd_bitmap_free(w.bitmap);
                    m.content = "[A picture that could not be opened was left out.]\n" + m.content;
                    continue;
                }
                pics.bmps.push_back(w.bitmap);
                kept.push_back(img);
            }
            m.images = std::move(kept);
        }
    } else if (n_pics) {
        vision_note = e->vision_why;
        for (auto &m : chat) {
            if (m.images.empty()) continue;
            m.content = "[" + std::to_string(m.images.size()) + (m.images.size() == 1 ? " picture" : " pictures") + " here that you cannot see.]\n" + m.content;
            m.images.clear();
        }
    }
    std::vector<std::string> stops;
    const std::string prompt = render(e, chat, true, g.thinking, &stops);
    Tokens tk;
    if (!tokens_with(e, prompt, pics, tk)) return "{\"error\":\"the pictures could not be read with this model's vision file\"}";
    std::vector<llama_token> &toks = tk.toks;
    // the tokens of another rendering of the chat, only to compare with these (empty when it could not be read)
    auto toks_of = [&](const std::string &text) {
        Tokens t;
        return tokens_with(e, text, pics, t) ? t.toks : std::vector<llama_token>();
    };
    // thinking (decision 300): a template that opens the thought itself ("…assistant\n<think>\n") leaves the reply
    // without its opening tag – it is said first, so the app can tell the thought from the answer
    std::string opened;
    if (g.thinking) {
        size_t end = prompt.find_last_not_of(" \n\r\t");
        if (end != std::string::npos && end + 1 >= 7 && prompt.compare(end + 1 - 7, 7, "<think>") == 0) opened = "<think>";
        // Gemma 4's (decision 341 review): "<|channel>thought" – the reply is then the thought until "<channel|>"
        else if (end != std::string::npos && end + 1 >= 17 && prompt.compare(end + 1 - 17, 17, "<|channel>thought") == 0) opened = "<|channel>thought";
        if (!opened.empty()) on_text(opened);
    }
    // where the chat itself ends (before "assistant:"): the next turn shares at least this much
    // and where the instructions end, when they are long: an edit further back starts from there, not from nothing
    size_t chat_end = 0, sys_end = 0;
    auto shared = [&](const std::vector<llama_token> &a) {
        size_t n = 0;
        while (n < a.size() && n < toks.size() && a[n] == toks[n]) n++;
        return n;
    };
    if (e->rm != COMMON_CONTEXT_SEQ_RM_TYPE_PART) {
        chat_end = shared(toks_of(render(e, chat, false, g.thinking, nullptr)));
        if (chat.size() >= 2 && chat[0].role == "system") {
            // the chat with its first message after the instructions blanked parts from the real one right where
            // that message starts (a template may refuse the instructions alone, so they are not rendered alone)
            auto blank = chat;
            blank[1].content = chat[1].content.empty() ? "x" : "";
            sys_end = shared(toks_of(render(e, blank, true, g.thinking, nullptr)));
            if (sys_end < SYSTEM_CKPT_MIN || sys_end >= chat_end) sys_end = 0;
        }
    }
    const int max_out = std::max(1, std::min(g.max_out, e->n_ctx - 16));
    if (toks.size() < 2) return "{\"error\":\"nothing to answer\"}";
    if ((int) toks.size() + max_out > e->n_ctx) {
        return "{\"error\":\"the chat is " + std::to_string(toks.size()) + " tokens and the reply up to " + std::to_string(max_out) +
               " – too long for this model's " + std::to_string(e->n_ctx) + "\",\"tooLong\":true}";
    }

    e->guess_count(g.draft_exact ? g.draft : e->spec_most);
    const bool brought = !g.side && swap_chats(e, toks); // decision 562

    // the model reads everything but the last token now; that one starts the reply loop
    const size_t n_pre = toks.size() - 1;
    size_t lcp = 0;
    const size_t was = e->cached.size();
    while (lcp < e->cached.size() && lcp < n_pre && e->cached[lcp] == toks[lcp]) lcp++;
    // a picture is read whole (decision 544): kept only when all of it is
    for (auto &m : tk.media)
        if (lcp > m.at && lcp < m.at + m.n) lcp = m.at;
    // the last token starts the reply: a picture never ends the prompt (the template's turn markers follow it)
    for (auto &m : tk.media)
        if (m.at + m.n > n_pre) return "{\"error\":\"a picture ended the chat\"}";
    if (!e->stash.held) e->side_left = g.side; // from here on the memory is this request's (held: what was in it comes back)
    const size_t reused = lcp < e->cached.size() ? e->roll_back(lcp) : lcp;
    for (size_t i = e->ckpts.size(); i-- > 0;)
        if (e->ckpts[i]->n_tokens > (int64_t) reused) e->ckpts.erase(e->ckpts.begin() + (long) i);

    use_threads(e, true);
    auto t0 = std::chrono::steady_clock::now();
    common_batch batch(e->ctx);
    auto fail = [&](const char *why) {
        e->sync(); // what was read before the failure stays usable
        return std::string("{\"error\":\"") + why + "\"}";
    };
    int remembered = 0; // pictures not worked out again
    size_t next_media = 0; // the first picture not yet passed
    for (size_t i = e->cached.size(); i < n_pre;) {
        if (e->stop) break;
        while (next_media < tk.media.size() && tk.media[next_media].at + tk.media[next_media].n <= i) next_media++;
        if (next_media < tk.media.size() && tk.media[next_media].at == i) {
            // a picture (decision 544): its tokens from the vision file, then into the model at these places – and into
            // the MTP head or helper as well, which guesses from what the model read
            const Media &md = tk.media[next_media];
            if (mtmd_decode_use_non_causal(e->mctx, md.chunk) && md.n > (size_t) e->n_batch)
                return fail("this picture takes more tokens than the model reads at once");
            // decision 562: a picture this vision file has read (the chat read again, another version of the message) is
            // not worked out twice – that is most of a picture's time. A picture cut into parts: each part its own
            size_t part = 0;
            const char *pid = mtmd_input_chunk_get_id(md.chunk);
            for (size_t k = 0; k < next_media; k++) {
                const char *o = mtmd_input_chunk_get_id(tk.media[k].chunk);
                part += pid && o && strcmp(pid, o) == 0 ? 1 : 0;
            }
            const std::string sid = pid && *pid ? std::string(pid) + "#" + std::to_string(part) : "";
            const size_t floats = md.n * (size_t) llama_model_n_embd_inp(e->model);
            float *embd = nullptr;
            for (size_t k = 0; k < e->seen.size() && !sid.empty(); k++)
                if (e->seen[k].id == sid && e->seen[k].embd.size() == floats) {
                    std::rotate(e->seen.begin() + (long) k, e->seen.begin() + (long) k + 1, e->seen.end());
                    embd = e->seen.back().embd.data();
                    remembered++;
                    break;
                }
            if (!embd) {
                if (mtmd_encode_chunk(e->mctx, md.chunk) != 0) return fail("the vision file could not read a picture");
                embd = mtmd_get_output_embd(e->mctx);
                if (!sid.empty() && embd) {
                    if (e->seen.size() >= SEEN_MAX) e->seen.erase(e->seen.begin());
                    e->seen.push_back({sid, std::vector<float>(embd, embd + floats)});
                }
            }
            struct Cb {
                common_speculative *spec;
                llama_context *ctx;
            } cb{e->spec, e->ctx};
            auto feed = [](const mtmd_helper_embd_batch *b, void *u) -> int32_t {
                auto *d = static_cast<Cb *>(u);
                common_batch sb(d->ctx);
                for (int32_t k = 0; k < b->n_tokens; ++k) {
                    llama_pos pos[GGML_MROPE_SECTIONS] = {0, 0, 0, 0};
                    for (int32_t j = 0; j < b->n_pos; ++j) pos[j] = b->pos[j * b->n_tokens + k];
                    sb.add_embd({b->embd + (size_t) k * b->n_embd, 1, (size_t) b->n_embd}, pos, b->seq_id, false);
                }
                return common_speculative_process(d->spec, sb) ? 0 : 1;
            };
            llama_pos np = 0;
            int32_t rc = mtmd_helper_decode_image_chunk(e->mctx, e->ctx, md.chunk, embd, (llama_pos) i, 0, e->n_batch, &np, e->spec ? +feed : nullptr, &cb);
            if (rc == 2) break; // stopped
            if (rc != 0) return fail("the model could not read a picture (out of memory?)");
            e->cached.insert(e->cached.end(), toks.begin() + (long) i, toks.begin() + (long) (i + md.n));
            i += md.n;
            if (i == chat_end || i == sys_end) e->checkpoint();
            continue;
        }
        size_t end = std::min(n_pre, i + (size_t) e->n_batch);
        if (next_media < tk.media.size() && tk.media[next_media].at < end) end = tk.media[next_media].at; // text up to the picture
        if (chat_end > i && chat_end < end) end = chat_end; // stop at the chat's end for a checkpoint there
        if (sys_end > i && sys_end < end) end = sys_end;
        batch.clear();
        for (size_t k = i; k < end; k++) batch.add(toks[k], (llama_pos) k, 0, false);
        int rc = llama_process(e->ctx, LLAMA_PROCESS_TYPE_DECODE, batch.get());
        if (rc == 2) break; // stopped
        if (rc != 0) return fail("the model could not read the chat (out of memory?)");
        if (e->spec && !common_speculative_process(e->spec, batch)) return fail("the MTP head could not read the chat");
        e->cached.insert(e->cached.end(), toks.begin() + (long) i, toks.begin() + (long) end);
        i = end;
        if (i == chat_end || i == sys_end) e->checkpoint();
    }
    auto t1 = std::chrono::steady_clock::now();
    use_threads(e, false);
    if (e->stop) {
        e->sync();
        return "{\"stopped\":\"cancelled\",\"prompt\":" + std::to_string(toks.size()) + ",\"reused\":" + std::to_string(reused) + "}";
    }

    common_params_sampling sp;
    sp.temp = g.temp;
    sp.top_k = g.top_k;
    sp.top_p = g.top_p;
    sp.min_p = g.min_p;
    sp.penalty_repeat = g.repeat_penalty;
    sp.seed = g.seed;
    // decision 612: DRY and XTC are in llama.cpp's own chain (doing nothing until set), in its own order
    const bool dry = g.dry_multiplier > 0 && g.dry_base >= 1;
    if (dry) {
        sp.dry_multiplier = g.dry_multiplier;
        sp.dry_base = g.dry_base;
        sp.dry_allowed_length = std::max(0, g.dry_allowed);
        // it looks back over the whole chat in memory, up to 4096 tokens: a phrase that comes back every reply is far
        // outside llama.cpp's default of 64
        sp.dry_penalty_last_n = std::min(e->n_ctx, 4096);
    }
    if (g.xtc_p > 0) {
        sp.xtc_probability = std::min(1.0f, g.xtc_p);
        sp.xtc_threshold = g.xtc_t;
    }
    // Adaptive-P picks the word itself, so it stands in for the draw at the chain's end; at temperature 0 only the most
    // likely word is left to pick from, so it is not added there
    if (g.adaptive_target >= 0 && g.temp > 0) {
        sp.adaptive_target = std::min(1.0f, g.adaptive_target);
        sp.adaptive_decay = g.adaptive_decay;
        sp.samplers.push_back(COMMON_SAMPLER_TYPE_ADAPTIVE_P);
    }
    // a thinking budget (decision 348): llama.cpp's budget sampler counts the thought's tokens from its opening tag –
    // the one the template wrote (then it counts from the start), else the one the model writes – and when the budget
    // is spent writes THINK_ENOUGH and the closing tag for the model, which then answers
    std::string budget_close; // the closing tag the budget forces ("" without a budget)
    if (g.thinking && g.think_budget >= 0) {
        // a reply continued in the middle of its thought (Continue after the length ran out, 348 review): what was thought
        // so far comes off the budget, and the sampler is given the opening tag, so it counts on instead of waiting for a
        // tag already written (given the whole thought, a budget spent within it would eat the closing line)
        std::string so_far;
        if (opened.empty() && !chat.empty() && chat.back().role == "assistant") {
            const std::string &c = chat.back().content;
            size_t best = std::string::npos;
            for (auto tags : {std::pair<const char *, const char *>{"<think>", "</think>"}, {"<|channel>thought", "<channel|>"}}) {
                size_t at = c.rfind(tags.first);
                if (at != std::string::npos && c.find(tags.second, at) == std::string::npos && (best == std::string::npos || at > best)) {
                    best = at;
                    opened = tags.first;
                }
            }
            if (best != std::string::npos) so_far = c.substr(best);
        }
        const bool gemma = opened == "<|channel>thought" || (opened.empty() && common_tokenize(e->vocab, "<channel|>", false, true).size() == 1);
        const std::string open = gemma ? "<|channel>thought" : "<think>", close = gemma ? "<channel|>" : "</think>";
        budget_close = close;
        sp.reasoning_budget_tokens = g.think_budget;
        if (!so_far.empty()) {
            const long n = (long) common_tokenize(e->vocab, so_far.substr(open.size()), false, true).size();
            sp.reasoning_budget_tokens = (int) std::max(0L, (long) g.think_budget - n);
        }
        sp.reasoning_budget_start = common_tokenize(e->vocab, open, false, true);
        // a tokenizer that puts a space before the first piece ("▁<", "think", ">" – a tag that is plain text): the
        // sampler drops that piece from the prompt's end it is given, so it is dropped here too, or the two never match
        if (sp.reasoning_budget_start.size() > 1) {
            const std::string piece = common_token_to_piece(e->vocab, sp.reasoning_budget_start[0], true);
            if (!piece.empty() && std::isspace((unsigned char) piece[0])) sp.reasoning_budget_start.erase(sp.reasoning_budget_start.begin());
        }
        sp.reasoning_budget_end = {common_tokenize(e->vocab, close, false, true)};
        sp.reasoning_budget_forced = common_tokenize(e->vocab, THINK_ENOUGH, false, true);
        sp.reasoning_budget_forced.insert(sp.reasoning_budget_forced.end(), sp.reasoning_budget_end[0].begin(), sp.reasoning_budget_end[0].end());
        // read by the budget sampler: it starts counting at once
        if (!opened.empty()) sp.generation_prompt = opened;
    }
    common_sampler_ptr smpl(common_sampler_init(e->model, sp));
    if (!smpl) return "{\"error\":\"the sampler could not start\"}";
    // the end of the chat counts for the repeat penalty, and as much of it as DRY looks at (decision 612)
    const size_t look = dry ? (size_t) sp.dry_penalty_last_n : 64;
    for (size_t i = n_pre > look ? n_pre - look : 0; i < n_pre; i++)
        if (toks[i] >= 0) common_sampler_accept(smpl.get(), toks[i], false); // not a picture's place (decision 544)

    llama_tokens prompt_tgt(e->cached.begin(), e->cached.end());
    if (e->spec) {
        // another chat, or one changed further back: the n-gram map forgets what came after the shared start first
        // (it only starts over by itself when the chat got shorter – 349 review: a longer one kept a stale map)
        if (e->ngram && lcp < was) common_speculative_begin(e->spec, 0, llama_tokens(toks.begin(), toks.begin() + (long) lcp));
        common_speculative_begin(e->spec, 0, prompt_tgt);
    }
    llama_token id_last = toks.back();
    llama_tokens draft;
    std::string text, pending, held, stopped;
    int generated = 0, drafted = 0, accepted = 0;
    double ttft = -1;
    bool end = false;
    while (!end) {
        if (e->stop) {
            stopped = "cancelled";
            break;
        }
        const int n_past = (int) prompt_tgt.size();
        draft.clear();
        bool asked = false; // a guess was asked for this step
        if (e->spec) {
            // with a head (or helper) loaded, every guess is up to the count the speed test chose for it (an n-gram
            // guess first when the chat has one) – the room is the head's limit too; without one, an n-gram guess up
            // to g.ngram (decision 349)
            const int ng = e->ngram > 0 ? std::min(g.ngram, e->ngram) : 0;
            int room = std::min({e->n_ctx - n_past - 2, max_out - generated - 1, e->ctx_dft ? g.draft : ng});
            // never more than the memory can take back (350 review: whatever count is asked for)
            if (e->rm == COMMON_CONTEXT_SEQ_RM_TYPE_RS) room = std::min(room, (int) llama_n_rs_seq(e->ctx));
            if (room > 0) {
                asked = true;
                common_speculative_get_draft_params(e->spec, 0) = {true, room, n_past, id_last, &prompt_tgt, &draft};
                common_speculative_draft(e->spec);
                // a guess from the chat that runs into a picture's places (decision 544): only what comes before them
                for (size_t k = 0; k < draft.size(); k++)
                    if (draft[k] < 0) {
                        draft.resize(k);
                        break;
                    }
            }
            if (e->ctx_dft) llama_memory_seq_rm(llama_get_memory(e->ctx_dft), 0, n_past, -1);
        }
        batch.clear();
        batch.add(id_last, n_past, 0, true);
        for (size_t i = 0; i < draft.size(); i++) batch.add(draft[i], n_past + 1 + (llama_pos) i, 0, true);
        int rc = llama_process(e->ctx, LLAMA_PROCESS_TYPE_DECODE, batch.get());
        if (rc == 2) {
            stopped = "cancelled";
            break;
        }
        if (rc != 0) {
            // 1: no room in its memory; anything else (decision 437): the device failed the step – said as such, not
            // as "out of room" (a GPU or NPU that cannot run a step looked like a full memory)
            const std::string dev = e->backend.rfind("gpu", 0) == 0 ? "GPU" : e->backend.rfind("npu", 0) == 0 ? "NPU" : "CPU";
            stopped = rc == 1 ? "the model ran out of room" : "the " + dev + " could not work out the next word (llama.cpp error " + std::to_string(rc) + ")";
            break;
        }
        if (e->spec && !common_speculative_process(e->spec, batch)) {
            stopped = "the MTP head failed";
            break;
        }
        auto ids = common_sampler_sample_and_accept_n(smpl.get(), e->ctx, draft);
        drafted += (int) draft.size();
        accepted += (int) ids.size() - 1;
        if (ttft < 0) ttft = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
        for (size_t i = 0; i < ids.size() && !end; i++) {
            prompt_tgt.push_back(id_last);
            id_last = ids[i];
            if (llama_vocab_is_eog(e->vocab, id_last)) {
                end = true;
                break;
            }
            generated++;
            pending += common_token_to_piece(e->ctx, id_last, false);
            size_t hold = incomplete_utf8(pending);
            held += pending.substr(0, pending.size() - hold);
            pending = pending.substr(pending.size() - hold);
            // a stop text of the template (some models end their turn with text, not a token): what could be its
            // start is held back until it is clear, so no part of it is ever shown
            size_t cut_at = std::string::npos, keep = 0;
            for (auto &s : stops) {
                if (s.empty()) continue;
                size_t at = held.find(s);
                if (at != std::string::npos) cut_at = std::min(cut_at, at);
                for (size_t k = std::min(s.size() - 1, held.size()); k > keep; k--)
                    if (held.compare(held.size() - k, k, s, 0, k) == 0) {
                        keep = k;
                        break;
                    }
            }
            std::string ready;
            if (cut_at != std::string::npos) {
                ready = held.substr(0, cut_at);
                held.clear();
                end = true;
            } else {
                ready = held.substr(0, held.size() - keep);
                held.erase(0, held.size() - keep);
            }
            if (!ready.empty()) {
                text += ready;
                on_text(ready);
            }
            if (!end && generated >= max_out) {
                stopped = "length";
                end = true;
            }
            if (!end && (int) prompt_tgt.size() + 2 >= e->n_ctx) {
                stopped = "length";
                end = true;
            }
        }
        // the MTP head goes on from the last guess kept (fewer than were taken when the reply ended among them)
        // only after a step that asked for a guess (the n-gram map would mark the last guess of an earlier reply), or
        // with a head, which needs it every step (349 review)
        if (e->spec && (asked || e->ctx_dft)) common_speculative_accept(e->spec, 0, (uint16_t) (prompt_tgt.size() - (size_t) n_past - 1));
        // the memory holds exactly the tokens before id_last (a refused draft's tail goes)
        if (!llama_memory_seq_rm(e->mem(), 0, (llama_pos) prompt_tgt.size(), -1)) {
            // (350 review) it could not: the reply stops here, and sync() below puts back a checkpoint or reads the
            // chat again, rather than going on from a memory that still holds the wrong guess
            ELOG("the memory could not take back a wrong guess");
            stopped = "the model's memory could not take back a guess";
            break;
        }
        if (e->ctx_dft) llama_memory_seq_rm(llama_get_memory(e->ctx_dft), 0, (llama_pos) prompt_tgt.size(), -1);
    }
    // the end of the reply held back for a stop text that never came
    if (!held.empty()) {
        text += held;
        on_text(held);
    }
    // what the model holds now, for the next turn (a stop part-way through a step: back in line, or to a checkpoint)
    e->cached = std::move(prompt_tgt);
    e->sync();

    // the line the budget wrote, then its closing tag (348 review: not the same words quoted in a reply without a budget)
    const size_t mark = budget_close.empty() ? std::string::npos : text.find(THINK_ENOUGH_MARK);
    const bool thought_cut = mark != std::string::npos && text.find(budget_close, mark) != std::string::npos;
    auto t2 = std::chrono::steady_clock::now();
    double prefill_s = std::chrono::duration<double>(t1 - t0).count();
    double decode_s = std::chrono::duration<double>(t2 - t1).count();
    size_t read = n_pre - std::min(n_pre, reused);
    std::string out = "{\"prompt\":" + std::to_string(toks.size()) + ",\"reused\":" + std::to_string(reused) + ",\"generated\":" + std::to_string(generated) +
                      ",\"prefillTps\":" + std::to_string(prefill_s > 0 ? read / prefill_s : 0) + ",\"decodeTps\":" + std::to_string(decode_s > 0 ? generated / decode_s : 0) +
                      ",\"ttft\":" + std::to_string(ttft < 0 ? prefill_s : ttft) + ",\"drafted\":" + std::to_string(drafted) + ",\"accepted\":" + std::to_string(accepted) +
                      (thought_cut ? ",\"thoughtCut\":true" : "") + (tk.media.empty() ? "" : ",\"pictures\":" + std::to_string(pics.bmps.size())) + (remembered ? ",\"picturesRemembered\":" + std::to_string(remembered) : "") + (brought ? ",\"broughtBack\":true" : "") +
                      (vision_note.empty() ? "" : ",\"visionWhy\":\"" + json_escape(vision_note) + "\"") +
                      (stopped.empty() ? "" : ",\"stopped\":\"" + json_escape(stopped) + "\"") + "}";
    return out;
}

std::string info(Engine *e) {
    if (!e || !e->model) return "{}";
    char desc[256] = {0}, arch[64] = {0};
    llama_model_desc(e->model, desc, sizeof(desc));
    llama_model_meta_val_str(e->model, "general.architecture", arch, sizeof(arch));
    return "{\"desc\":\"" + json_escape(desc) + "\",\"ctxTrain\":" + std::to_string(llama_model_n_ctx_train(e->model)) + ",\"ctx\":" + std::to_string(e->n_ctx) +
           ",\"params\":" + std::to_string(llama_model_n_params(e->model)) + ",\"template\":" + (e->tmpls && common_chat_templates_was_explicit(e->tmpls.get()) ? "true" : "false") +
           ",\"mtp\":" + (e->ctx_dft ? "true" : "false") + ",\"ngram\":" + std::to_string(e->ngram) + ",\"swa\":" + (llama_model_n_swa(e->model) > 0 ? "true" : "false") + ",\"memory\":\"" + memory_name(e->rm) + "\",\"kv\":\"" + e->kv + "\",\"fa\":\"" + json_escape(e->fa) + "\",\"splits\":\"" + json_escape(e->splits) + "\",\"cpuParts\":\"" + json_escape(e->cpu_parts) + "\",\"stream\":\"" + json_escape(e->stream) + "\",\"tableInFile\":" + (e->table_in_file ? "true" : "false") + ",\"prefetched\":" + std::to_string(e->prefetched) + ",\"helper\":" + (e->helper ? "true" : "false") + ",\"ownHead\":" + (e->own_head ? "true" : "false") + ",\"helperWhy\":\"" + json_escape(e->helper_why) + "\",\"vision\":" + (e->mctx ? "true" : "false") + ",\"visionWhy\":\"" + json_escape(e->vision_why) + "\",\"arch\":\"" + json_escape(arch) + "\",\"nEmbd\":" + std::to_string(llama_model_n_embd(e->model)) + ",\"backend\":\"" + json_escape(e->backend) + "\"}";
}

} // namespace chronicle
