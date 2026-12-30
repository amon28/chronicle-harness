// A stand-in for the NPU runtime and the tokenizers, so the engine's own pipeline.cpp runs on a computer: opening a
// graph reads nothing and draws nothing, it only counts – which file, how many bytes, what is open at the same time –
// and can be told to fail or to press Stop at a given file. Written for swap_test.cpp from qnn.h alone.
#pragma once
#include <atomic>
#include <cstdint>
#include <string>
#include <vector>

struct Standin {
    // counted since clear()
    std::vector<std::string> opened;   // "part3", in turn; "part3!" when it failed
    uint64_t bytes = 0;                // of the files opened
    uint64_t peak = 0;                 // most open at once
    uint64_t slots = 0;                // a hash of every byte in the LoRA slots the pieces were run with
    int runs = 0;
    // now
    uint64_t open = 0;
    // to be played: at this file ("text", "part3" …), this many times
    std::string failOpen, failRun, stopAt;
    int times = 0;
    std::atomic<bool> *stop = nullptr;
    int era = 0; // one more: everything open now fails each time it is run, until it is opened again
    // the slot graphs: how many blocks a piece has, and its rank
    int blocks = 2, rank = 4;

    void clear() {
        opened.clear();
        bytes = 0;
        peak = open;
        slots = 0;
        runs = 0;
    }
};
extern Standin standin;

/** The LoRA slot targets the stand-in's pieces have: name, inputs, outputs, and its layer's name in a LoRA file. */
struct StandinTarget {
    const char *name;
    uint32_t in, out;
    const char *layer;
};
extern const std::vector<StandinTarget> standinTargets;
