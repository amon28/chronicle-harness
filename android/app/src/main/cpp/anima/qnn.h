// Qualcomm's AI runtime (QNN, HTP backend) for Anima Turbo's context binaries (decision 324): the libraries are
// loaded at run time from the folder the app copied its runtime to (the same QAIRT 2.51 local-dream's NPU models use),
// a context binary is opened with only the graph wanted (one picture size), and a graph is run with float buffers
// that are converted to and from the tensors' own types (fp16, fp32 or fixed point).
#pragma once
#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace anima {

struct Port {
    std::string name;
    std::vector<uint32_t> dims;
    size_t count = 0; // elements
    int dataType = 0; // Qnn_DataType_t
    float scale = 1.f;
    int32_t offset = 0;
    uint32_t id = 0;
    bool unknownQuant = false; // a fixed-point encoding other than scale/offset
    bool fixed = false; // decision 369: set once with Graph::setFixed and kept for every run (a LoRA's slots)
    std::vector<uint8_t> raw; // the tensor's buffer, kept between runs
};

/**
 * Decision 372: a tensor already in a port's own type (fp16, fixed point …), so it is handed to the next graph as it is
 * instead of being turned to floats and back: the hidden state between the drawing pieces, and the prompt's context
 * packed once a picture.
 */
struct Bytes {
    std::vector<uint8_t> b;
    int dataType = 0;
    float scale = 1.f;
    int32_t offset = 0;
    size_t count = 0;
};

/** A graph input: floats (converted) or Bytes (used as they are when their type is the port's). */
struct In {
    const std::vector<float> *f = nullptr;
    const Bytes *b = nullptr;
    In(const std::vector<float> *v) : f(v) {}
    In(const Bytes *v) : b(v) {}
};
/** A graph output: floats (converted) or Bytes (the tensor as the graph wrote it). */
struct Out {
    std::vector<float> *f = nullptr;
    Bytes *b = nullptr;
    Out(std::vector<float> *v) : f(v) {}
    Out(Bytes *v) : b(v) {}
};

/** Decision 372: where the time of graph runs goes, summed since the last reset: the NPU call, and the rest (packing). */
struct RunStats {
    double execMs = 0, hostMs = 0;
    int runs = 0;
};
RunStats &runStats();

class Runtime {
  public:
    Runtime();
    ~Runtime();
    Runtime(const Runtime &) = delete;
    Runtime &operator=(const Runtime &) = delete;
    /** Loads libQnnHtp.so and libQnnSystem.so from dir; the backend and the device. */
    bool open(const std::string &dir, std::string *err);
    /** The neural unit at full clocks while a picture is made (qnn-net-run's "burst"), or back to normal. */
    void burst(bool on);
    struct Impl;
    Impl *impl() { return impl_.get(); }

  private:
    std::unique_ptr<Impl> impl_;
};

class Graph {
  public:
    ~Graph() { release(); }
    /** The graphs a context binary holds. */
    static std::vector<std::string> names(Runtime &rt, const std::string &path, std::string *err);
    /** Opens graph `graph` of the file (empty: its only one). */
    bool load(Runtime &rt, const std::string &path, const std::string &graph, std::string *err);
    bool loaded() const { return ctx_ != nullptr; }
    void release();
    const std::vector<Port> &inputs() const { return in_; }
    const std::vector<Port> &outputs() const { return out_; }
    /**
     * Runs with every input and output by name. A missing one, or one whose size is not its tensor's, is an error
     * (the files may be another version): nothing is read or written past a buffer.
     */
    bool run(const std::map<std::string, In> &in, const std::map<std::string, Out> &out, std::string *err);
    /** Decision 372: v in input `name`'s own type, to be given to run() as Bytes; false when the graph has no such input. */
    bool packInput(const std::string &name, const std::vector<float> &v, Bytes *out) const;
    /**
     * Decision 372: multiplies the fixed inputs whose names start with `prefix` by f (a LoRA's strength changed: its
     * slots' b). False, nothing changed, when one is in a fixed-point type (its range would not hold the new values).
     */
    bool scaleFixed(const std::string &prefix, float f);
    /**
     * Decision 369: an input given once and kept until the graph is let go (a LoRA's slot inputs, tens of MB a piece:
     * converted once, not every step). run() needs no value for it after this.
     */
    bool setFixed(const std::string &name, const std::vector<float> &v, std::string *err);
    /** Decision 372: the same from bytes in the input's own type (slots kept on disk); false when type or size differ. */
    bool setFixedBytes(const std::string &name, int dataType, float scale, int32_t offset, size_t count, std::vector<uint8_t> &&bytes);
    /** The fixed inputs, as they are packed (to keep them on disk). */
    std::vector<const Port *> fixedInputs() const;

  private:
    Runtime *rt_ = nullptr;
    void *ctx_ = nullptr;
    void *graph_ = nullptr;
    std::vector<Port> in_, out_;
};

/** float ↔ IEEE half, as the tensors hold them. */
uint16_t toHalf(float f);
float fromHalf(uint16_t h);

} // namespace anima
