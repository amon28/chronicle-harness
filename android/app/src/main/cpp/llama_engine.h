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
};

struct GenOpts {
    float temp = 0.8f;
    int top_k = 40;
    float top_p = 0.95f;
    float min_p = 0.05f;
    float repeat_penalty = 1.0f;
    unsigned seed = 0;
    int max_out = 1024;
    bool thinking = false; // a model that thinks first: off, the reply is shown as it comes
    // the longest thought in tokens (decision 348): then a short closing line and the end-of-thought tag are written for
    // the model, which answers. -1: no limit
    int think_budget = -1;
    // tokens the MTP head guesses ahead this time (up to LoadOpts.draft): 0 = off. Whether it is faster depends on
    // the phone, so the app measures it (the Models sheet's speed test) and passes what won.
    int draft = 0;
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
/** The threads that write the reply, without loading the model again (the speed test tries a few – decision 344). */
void set_threads(Engine *e, int n_threads);
/**
 * The chat → a reply, streamed in whole UTF-8 characters; returns a JSON object of figures (or {"error":…}).
 * A chat that ends on the model's own message continues that message (the template's continuation), not a new one.
 */
std::string generate(Engine *e, const std::vector<ChatMsg> &chat, const GenOpts &g, const std::function<void(const std::string &)> &on_text);
/** {"desc","ctxTrain","params","template","mtp","memory","backend"} */
std::string info(Engine *e);
/**
 * Once per process: the CPU backends from a folder (the phone's lib folder), or the built-in ones (""). With a state
 * folder, llama.cpp's last words go there (decision 345): an abort's message to llama-abort, its last error line to
 * llama-last-error – read at the next start when the app ended with a model on the GPU.
 */
void init_backends(const std::string &lib_dir, const std::string &state_dir = "");

} // namespace chronicle
