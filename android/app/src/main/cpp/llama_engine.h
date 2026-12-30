// Chronicle's llama.cpp engine (decision 296), free of JNI so the same code is tested on a computer
// (host-test/) and runs on the phone (chronicle_llama.cpp).
#pragma once

#include <atomic>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace chronicle {

struct ChatMsg {
    std::string role;
    std::string content;
    // pictures with this message (decision 544): each a whole image file (JPEG, PNG…), read by the model's vision file
    // (its mmproj) and put before the message's text. Without a vision file they are left out, and a note says so.
    std::vector<std::string> images = {};
};

struct LoadOpts {
    int n_ctx = 4096;
    int n_threads = 4; // writing the reply, one token at a time: memory-bound, more threads soon stop helping
    // reading the chat (the prompt, in batches): compute-bound, so every fast core helps (decision 344); 0 = n_threads
    int n_threads_batch = 0;
    int n_batch = 512;
    // the most tokens the model's own MTP head may guess ahead (Qwen 3.5 and other GGUFs that carry one); 0 = do not
    // load it. Each request says how many it wants (GenOpts.draft).
    int draft = 3;
    // a separate helper model that guesses ahead for a model without its own MTP head (decision 347): Gemma 4's
    // "assistant" GGUF, checked against the model before it is used; empty = none
    std::string draft_path;
    // guesses taken from the chat itself (decision 349): when the last tokens written already appeared earlier, what
    // followed them there is guessed – up to this many at once. Only for models whose memory can take back a wrong
    // guess (not recurrent or hybrid ones). 0 = off
    int ngram = 0;
    // the context's memory in 8 bits only for a context longer than this (a longer chat in the same RAM); up to it in
    // 16 bits, which llama.cpp's faster attention paths need – 8 bits also adds a rotation per layer (decision 346).
    // 0: always 8 bits.
    int kv_q8_above = 8192;
    // every layer on the phone's GPU (llama.cpp's OpenCL backend, made for Adreno – decision 309) when there is one;
    // when it cannot load the model there, the CPU. false: the CPU only, nothing offloaded.
    bool gpu = false;
    // every layer on the Snapdragon's NPU (llama.cpp's Hexagon backend, experimental – decision 427) when there is one
    // and it takes the model; else the CPU, with why. Not with gpu.
    bool npu = false;
    // on the GPU without flash attention (decision 434): after the GPU closed the app with it on (an OpenCL attention
    // job the driver refused, Gemma 4's 512-wide heads), the next try there goes without it – and with a 16-bit memory,
    // which attention without it needs
    bool no_fa = false;
    // on the GPU or the NPU: Gemma 4's per-layer table is read from the file as needed, not copied into memory. Off until
    // it was tried on a phone; a model without such a table loads the same either way
    bool lazy_table = false;
    uint64_t ram = 0; // the phone's RAM in bytes, for runs_from_storage (decision 436); 0: read from the system
};

struct GenOpts {
    float temp = 0.8f;
    int top_k = 40;
    float top_p = 0.95f;
    float min_p = 0.05f;
    float repeat_penalty = 1.0f;
    // for roleplays (decision 612), all three off unless asked for; llama.cpp's own samplers do the work.
    // DRY: a word that would go on repeating a run of words already in the chat gets less likely, more so the longer the
    // run – unlike the repeat penalty it leaves single words alone. 0 = off
    float dry_multiplier = 0.0f;
    float dry_base = 1.75f; // how fast it grows with the run's length
    int dry_allowed = 2;    // runs up to this many tokens are free
    // XTC: with this chance, the most likely words are left out for one step, as long as one that is likely enough stays
    // (clichés are the most likely words). 0 = off; a threshold over 0.5 can never apply
    float xtc_p = 0.0f;
    float xtc_t = 0.1f;
    // Adaptive-P: words near this likelihood are picked, on average over the last ones; it takes the place of the plain
    // draw. Below 0 = off
    float adaptive_target = -1.0f;
    float adaptive_decay = 0.9f; // how much of the last words' average is kept (0.9: about ten words)
    unsigned seed = 0;
    int max_out = 1024;
    bool thinking = false; // a model that thinks first: off, the reply is shown as it comes
    // the longest thought in tokens (decision 348): then a short closing line and the end-of-thought tag are written for
    // the model, which answers. -1: no limit
    int think_budget = -1;
    // tokens the MTP head guesses ahead this time (up to LoadOpts.draft): 0 = off. Whether it is faster depends on
    // the phone, so the app measures it (the Models sheet's speed test) and passes what won.
    int draft = 0;
    // the head runs only as often as that. false: as often as LoadOpts.draft and the rest thrown away, as it did before.
    // Only the checks set it: the app has no switch for it until research/bench/guess-count/switch.patch is applied
    bool draft_exact = true;
    // tokens a guess from the chat may give this time (decision 349; up to LoadOpts.ngram): 0 = off
    int ngram = 0;
    // a one-off request beside the chat (a title, a memory note…): the chat's memory is set aside and put back after,
    // so the next turn of the chat does not read it all again
    bool side = false;
};

struct Engine;

/** nullptr on failure, with why in err. */
Engine *load(const std::string &path, const LoadOpts &o, std::string &err);
void free_engine(Engine *e);
/** From any thread: stops the reply (or the reading of the chat) at the next step – also one that has not begun yet. */
void cancel(Engine *e);
/** Clears an earlier Stop before a request: called when the request is taken up, so a Stop after it is not lost. */
void arm(Engine *e);
/**
 * The threads that write the reply, without loading the model again (the speed test tries a few – decision 344).
 * n_threads_batch: also those that read the chat, as load() takes them (another count in the model's settings, decision
 * 685); 0 leaves them. Between two replies only.
 */
void set_threads(Engine *e, int n_threads, int n_threads_batch = 0);
/**
 * The chat → a reply, streamed in whole UTF-8 characters; returns a JSON object of figures (or {"error":…}).
 * A chat that ends on the model's own message continues that message (the template's continuation), not a new one.
 */
std::string generate(Engine *e, const std::vector<ChatMsg> &chat, const GenOpts &g, const std::function<void(const std::string &)> &on_text);
/**
 * The model's vision file (its mmproj GGUF, decision 544), or "" for none. Only remembered here: it is loaded the first
 * time a chat brings a picture, so a model whose chats have none never spends its memory.
 */
void set_vision(Engine *e, const std::string &mmproj_path);
/**
 * Decision 562: the chat's memory kept in this folder ("" none) – when another chat takes its place, and by keep() before
 * the model is let go – and brought back when that chat goes on, so it is not read from its first word again.
 */
void keep_in(Engine *e, const std::string &dir);
/** Keeps the chat in memory now; false: nothing worth keeping, no room, or it is kept already. */
bool keep(Engine *e);
/**
 * The same in two halves (decision 690), to let the model go between them: the first writes the files and needs the
 * engine, the second checks them, waits until they are on the storage and only then lets the copy from before go. Until
 * then no other engine gets at the folder, so the second has to follow, on the same thread; ended in between, the copy
 * from before is still there. null: as keep()'s false.
 */
struct Keeping;
Keeping *keep_begin(Engine *e);
bool keep_end(Keeping *k);
/** Every chat kept in this folder goes; a save under way in this process is waited for. Not for the main thread. */
void forget_kept(const std::string &dir);
/** The chat in memory is not to be kept (it may be one just deleted). */
void keep_not(Engine *e);
/** {"desc","ctxTrain","params","template","mtp","memory","backend"} */
std::string info(Engine *e);
/**
 * Once per process: the CPU backends from a folder (the phone's lib folder), or the built-in ones (""). With a state
 * folder, llama.cpp's last words go there (decision 345): an abort's message to llama-abort, its last error line to
 * llama-last-error – read at the next start when the app ended with a model on the GPU.
 */
void init_backends(const std::string &lib_dir, const std::string &state_dir = "");
/**
 * The Snapdragon NPU as llama.cpp sees it (its Hexagon backend, decision 425), loaded the first time it is asked for; an
 * opaque ggml_backend_dev_t, or nullptr with why: this build has none, or this phone's NPU did not answer.
 */
void *npu_device(std::string &why);
/** The phone's GPU (the OpenCL backend's Adreno), or nullptr (decision 484: the speech engine's audio part may run there). */
void *gpu_device_any();
/** What the CPU's pieces take and give back, from the scheduler's GGML_SCHED_DEBUG lines (decision 429); "" for none. */
std::string split_summary(const std::string &log);
/** The NPU sessions a model file of this size is split across, of the `have` there are (decision 428). */
int npu_sessions_for(size_t bytes, int have);
/** The bytes of a GGUF's tables llama.cpp keeps on the CPU, read from the file as needed (decision 434): Gemma's
 * per-layer embeddings, and the token table when the model has its own output table. 0 when the file cannot be read. */
size_t cpu_kept_bytes(const std::string &path);
/** Every file of a model by its first one (decision 612): "x-00001-of-00003.gguf" and the others beside it. */
std::vector<std::string> model_files(const std::string &path);
/** The size of a model: of all its parts. 0: a file is missing. */
uint64_t model_bytes(const std::string &path);
/** Whether a model file this size runs from storage on a phone with this much RAM (decision 436): more than the RAM
 * holds with a 4K-token chat (the app's own measure: 1.2 times the file and 1.2 GB). llama.cpp's CPU repacking, which
 * copies the weights into memory, is then left off: the file stays mapped, and what a token needs is read from it. */
bool runs_from_storage(uint64_t file_bytes, uint64_t ram_bytes);
/**
 * The memory a model needs free before it loads on the GPU or the NPU (decision 460), from what of it goes there: on the
 * GPU 1.15 times that and 512 MB; on the NPU twice that and 1 GB (see llama_engine.cpp).
 */
double device_need_bytes(size_t on_dev, bool npu);
/**
 * What the phone must have free for that, with the bytes of tables copied into its memory beside (0: read from the file).
 * left: the bytes of a table asked for in the file; the NPU's sum was measured with it copied, and goes down by it.
 */
double phone_need_bytes(size_t on_dev, size_t copied, bool npu, size_t left = 0);
/** For the checks: what the phone says it has free, in bytes (0: it is asked). */
extern size_t mem_available_said;

} // namespace chronicle
