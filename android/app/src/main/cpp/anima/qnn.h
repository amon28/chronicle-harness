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
    std::vector<uint8_t> raw; // the tensor's buffer, kept between runs
};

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
    bool run(const std::map<std::string, const std::vector<float> *> &in, const std::map<std::string, std::vector<float> *> &out, std::string *err);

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
