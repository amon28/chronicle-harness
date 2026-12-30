// What the engine asks of llama.cpp, counted – and made to fail – without changing llama.cpp: these stand in front of its
// own functions, which the host build has in shared libraries (the call goes on to the real one).
#pragma once

#include "common.h"
#include "llama.h"
#include "speculative.h"

#include <dlfcn.h>
#include <sys/statvfs.h>
#include <unistd.h>
#include <cstdio>
#include <cstdlib>
#include <cerrno>
#include <ctime>
#include <functional>
#include <mutex>
#include <string>
#include <set>
#include <vector>

namespace watch {
inline long head_runs = 0;    // the head's runs while it guesses (its reading along is not counted)
inline long set_ups = 0;      // how often guessing was set up
inline int fail_set_ups = 0;  // this many of the next set-ups fail
inline int fail_saves = 0;    // this many of the next saves of a chat's memory are cut short
inline size_t saved = 0;      // the bytes the last save said it wrote
inline double guess_ms = 0;   // the processor's time spent guessing (the head's runs, and reading what they gave)
inline long long room = -1;   // the bytes the storage says are free; -1: what it really says
inline bool guessing = false;
// the troubles (engine_test trouble): asked before each run of the model (head: of its guessing head), with what to give
// back instead of running it, 0 to run it; and called while a chat's memory is being saved
inline std::function<int(bool head)> on_run;
inline std::function<int(bool head)> on_ran; // the same after it ran: the memory already holds that step
inline std::function<void()> on_save;
inline long long disk_left = -1;     // the bytes that still fit on the disk, -1: no end; a file that meets it is cut there
inline long long after_memory = -1;  // the same, counted from where the chat's memory is written (its .chat file)
inline int fail_flushes = 0;         // this many of the next writes stay in the buffer, and the disk is full
// what is done to files, in its order: "write a.mem", "sync a.mem", "name a.chat", "drop a.mem"
inline std::vector<std::string> steps;
inline std::string fail_open; // a file whose path ends so cannot be opened: too many are
inline int fail_loads = 0, loads = 0; // this many of the next kept memories cannot be read into the model; how many were tried
inline int fail_sync = 0;                                // the how-many-th fsync from now fails (0: none)
inline std::function<void(const std::string &)> on_step; // called after each
inline void step(const char *what, const char *path) {
    const std::string p = path, s = std::string(what) + " " + p.substr(p.rfind('/') + 1);
    static std::recursive_mutex one; // (two engines at work: "lasting")
    std::unique_lock<std::recursive_mutex> l(one);
    steps.push_back(s);
    const auto f = on_step; // (it may take itself away)
    l.unlock();
    if (f) f(s);
}
inline bool reading_along = false;
inline std::set<std::vector<int>> threads; // of every run: {the head's?, its threads for one token, for more}
inline double cpu_ms() { // the time this program's threads ran; waiting for other programs is not in it
    timespec t;
    clock_gettime(CLOCK_PROCESS_CPUTIME_ID, &t);
    return (double) t.tv_sec * 1e3 + (double) t.tv_nsec / 1e6;
}
template <class F> F real(F, const char *name) {
    F f = (F) dlsym(RTLD_NEXT, name);
    if (!f) fprintf(stderr, "%s is not in a shared library\n", name), abort();
    return f;
}
} // namespace watch

__attribute__((visibility("default"))) void common_speculative_draft(common_speculative *s) {
    static const auto f = watch::real(&common_speculative_draft, "_Z24common_speculative_draftP18common_speculative");
    const double t0 = watch::cpu_ms();
    watch::guessing = true;
    f(s);
    watch::guessing = false;
    watch::guess_ms += watch::cpu_ms() - t0;
}
__attribute__((visibility("default"))) common_speculative *common_speculative_init(common_params_speculative &p, uint32_t n) {
    static const auto f = watch::real(&common_speculative_init, "_Z23common_speculative_initR25common_params_speculativej");
    watch::set_ups++;
    if (watch::fail_set_ups > 0) return watch::fail_set_ups--, nullptr;
    return f(p, n);
}
extern "C" __attribute__((visibility("default"))) int32_t llama_process(llama_context *c, llama_process_type t, llama_batch_ext *b) {
    static const auto f = watch::real(&llama_process, "llama_process");
    if (watch::guessing) watch::head_runs++;
    watch::threads.insert({watch::guessing || watch::reading_along, llama_n_threads(c), llama_n_threads_batch(c)});
    if (watch::on_run)
        if (const int rc = watch::on_run(watch::guessing || watch::reading_along)) return rc;
    const int32_t did = f(c, t, b);
    if (did == 0 && watch::on_ran) return watch::on_ran(watch::guessing || watch::reading_along);
    return did;
}
__attribute__((visibility("default"))) bool common_speculative_process(common_speculative *s, const common_batch &b) {
    static const auto f = watch::real(&common_speculative_process, "_Z26common_speculative_processP18common_speculativeRK12common_batch");
    watch::reading_along = true;
    const bool ok = f(s, b);
    watch::reading_along = false;
    return ok;
}
extern "C" __attribute__((visibility("default"))) size_t fwrite(const void *p, size_t size, size_t n, FILE *to) {
    static const auto f = (size_t (*)(const void *, size_t, size_t, FILE *)) dlsym(RTLD_NEXT, "fwrite");
    if (watch::disk_left < 0) return f(p, size, n, to);
    const size_t fits = std::min(size * n, (size_t) watch::disk_left);
    f(p, 1, fits, to);
    watch::disk_left -= (long long) fits;
    if (fits < size * n) errno = ENOSPC;
    return size ? fits / size : 0;
}
extern "C" __attribute__((visibility("default"))) int fflush(FILE *to) {
    static const auto f = (int (*)(FILE *)) dlsym(RTLD_NEXT, "fflush");
    if (watch::fail_flushes > 0 && to) return watch::fail_flushes--, errno = ENOSPC, EOF;
    return f(to);
}
extern "C" __attribute__((visibility("default"))) size_t llama_state_seq_save_file(llama_context *c, const char *path, llama_seq_id s, const llama_token *t, size_t n) {
    static const auto f = watch::real(&llama_state_seq_save_file, "llama_state_seq_save_file");
    if (watch::on_save) watch::on_save();
    const size_t wrote = f(c, path, s, t, n);
    if (wrote > 0) watch::saved = wrote;
    watch::step("write", path);
    if (watch::after_memory >= 0) watch::disk_left = watch::after_memory;
    if (watch::fail_saves > 0) return watch::fail_saves--, truncate(path, (off_t) (wrote / 2)), (size_t) 0;
    return wrote;
}
extern "C" __attribute__((visibility("default"))) size_t llama_state_seq_load_file(llama_context *c, const char *path, llama_seq_id s, llama_token *t, size_t room, size_t *n) {
    static const auto f = watch::real(&llama_state_seq_load_file, "llama_state_seq_load_file");
    watch::loads++;
    return watch::fail_loads > 0 ? watch::fail_loads--, (size_t) 0 : f(c, path, s, t, room, n);
}
extern "C" __attribute__((visibility("default"))) FILE *fopen(const char *path, const char *mode) {
    static const auto f = (FILE * (*)(const char *, const char *)) dlsym(RTLD_NEXT, "fopen");
    const std::string p = path, &no = watch::fail_open;
    if (!no.empty() && p.size() >= no.size() && p.compare(p.size() - no.size(), no.size(), no) == 0) return errno = EMFILE, nullptr;
    return f(path, mode);
}
extern "C" __attribute__((visibility("default"))) int fsync(int fd) {
    static const auto f = (int (*)(int)) dlsym(RTLD_NEXT, "fsync");
    char path[4096] = {0};
    if (readlink(("/proc/self/fd/" + std::to_string(fd)).c_str(), path, sizeof path - 1) < 0) path[0] = 0;
    const int rc = watch::fail_sync > 0 && --watch::fail_sync == 0 ? (errno = EIO, -1) : f(fd);
    watch::step(rc == 0 ? "sync" : "no sync", path);
    return rc;
}
extern "C" __attribute__((visibility("default"))) int rename(const char *a, const char *b) noexcept {
    static const auto f = (int (*)(const char *, const char *)) dlsym(RTLD_NEXT, "rename");
    const int rc = f(a, b);
    watch::step("name", b);
    return rc;
}
extern "C" __attribute__((visibility("default"))) int unlink(const char *path) noexcept {
    static const auto f = (int (*)(const char *)) dlsym(RTLD_NEXT, "unlink");
    const int rc = f(path);
    if (rc == 0) watch::step("drop", path);
    return rc;
}
extern "C" __attribute__((visibility("default"))) int statvfs(const char *path, struct statvfs *v) noexcept {
    static const auto f = (int (*)(const char *, struct statvfs *)) dlsym(RTLD_NEXT, "statvfs");
    const int rc = f(path, v);
    if (rc == 0 && watch::room >= 0) v->f_bavail = (fsblkcnt_t) ((unsigned long long) watch::room / v->f_frsize);
    return rc;
}
