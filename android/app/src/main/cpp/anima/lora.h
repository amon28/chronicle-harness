// Decision 369: LoRAs for Anima Turbo through the slot graphs (decision 367). A build made with
// scripts/novaanime/build_lora_slots.sh holds, beside each size's plain graph s<W>x<H>, a graph l<W>x<H> with two
// extra inputs per layer a LoRA trains: a_<t> (blocks, in, R) and b_<t> (blocks, R, out); the layer's output gets
// (x · a[j]) · b[j]. This file reads LoRA files (.safetensors, kohya's or diffusion-pipe's names) and fills those
// inputs, as scripts/novaanime/export_lora_slots.py's lora_to_slots does:
//   a = downᵀ, b = (up · strength · alpha / r)ᵀ, divided by the build's residual scale s for the layers that write into
//   the residual (the attention outputs and the MLP's second layer), padded with zeros to R.
// Several LoRAs are put side by side (their ranks add up); above R the sum is reduced to its best rank-R form.
#pragma once
#include <atomic>
#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace anima {

/** A LoRA file a picture uses, and how strongly. */
struct LoraUse {
    std::string path;
    float strength = 1.f;
};

/** A tensor in a mapped .safetensors file (not copied). */
struct StTensor {
    enum Type { None, F32, F16, BF16, F64 };
    std::string dtype; // F32, F16, BF16 or F64 (others are refused when read)
    Type type = None;
    std::vector<int64_t> shape;
    const uint8_t *data = nullptr;
    size_t count = 0;
    float at(size_t i) const;
};

/** A .safetensors file: an 8-byte header length, a JSON header, the data. */
class SafeTensors {
  public:
    SafeTensors() = default;
    ~SafeTensors();
    SafeTensors(const SafeTensors &) = delete;
    SafeTensors &operator=(const SafeTensors &) = delete;
    bool open(const std::string &path, std::string *err);
    /** The same from bytes the caller keeps (the host test). */
    bool parse(const uint8_t *p, size_t n, std::string *err);
    const std::map<std::string, StTensor> &tensors() const { return t_; }

  private:
    void *map_ = nullptr;
    size_t n_ = 0;
    std::map<std::string, StTensor> t_;
};

/** Where a LoRA tensor's name points: a drawing block, the slot target (sa_q … mml2), and which tensor it is. */
struct LoraKey {
    enum Kind { Other, Down, Up, Alpha };
    int block = -1; // -1: not a layer of the drawing model's blocks (the text model's, the adapter's …)
    std::string target;
    Kind kind = Other;
};
LoraKey loraKey(const std::string &name);
/** The targets whose change is divided by the build's residual scale. */
bool slotWriter(const std::string &target);

/**
 * lora_slots.json beside the pieces (decision 554): the residual scale s (left as it is when absent) and, for a model
 * grown from Anima's 28 blocks (JANIMA 2.9B: 40), lora_block_map, where each of a 28-block LoRA's blocks is in the
 * model. False with err when the file says something this engine cannot use (a map past the model's blocks, a
 * different block count from the pieces'). blocks is the pieces' total.
 */
bool slotsConfig(const std::string &text, int blocks, float *s, std::vector<int> *map, std::string *err);

class LoraSet {
  public:
    /**
     * The model the LoRAs are for, before load (decision 554): its blocks (0: not known, nothing refused) and the
     * map a 28-block LoRA's blocks go by (empty: as they are). A LoRA whose highest block is below the map's size
     * goes by it; one with more blocks than the model is refused.
     */
    void setModel(int blocks, std::vector<int> map) {
        blocks_ = blocks;
        map_ = std::move(map);
    }
    /** Opens the files and finds their layers; false with err when one cannot be used. */
    bool load(const std::vector<LoraUse> &uses, std::string *err);
    /** LoRAs whose blocks went by the map. */
    int mapped = 0;
    /** One slot pair to fill: a target's blocks first … first+blocks−1 at the slot's sizes; a and b are filled. */
    struct Job {
        std::string target;
        int first = 0, blocks = 0, in = 0, out = 0, R = 0;
        std::vector<float> a, b;
    };
    /**
     * Several slot pairs at once (a piece's), as slots() each: their blocks are shared out among the phone's cores.
     * False with err as slots().
     */
    bool fill(std::vector<Job> &jobs, float s, std::string *err, const std::atomic<bool> *cancel = nullptr) const;
    /**
     * The slot inputs of one target for blocks first … first+blocks−1: a (blocks, in, R) and b (blocks, R, out).
     * Zeros where no LoRA has that layer. False with err when a LoRA's layer has another shape (a LoRA for another
     * model), or "cancelled" once cancel is set (checked between blocks, which are filled on several threads).
     */
    bool slots(const std::string &target, int first, int blocks, int in, int out, int R, float s, std::vector<float> *a, std::vector<float> *b,
               std::string *err, const std::atomic<bool> *cancel = nullptr) const;
    /** Layers (block × target) found; tensors that are not for the drawing model's blocks; layers reduced to R. */
    int layers() const { return (int)terms_.size(); }
    /** Layers the slot graph has no slot for: another target, or a block past the model's. */
    int unused(const std::vector<std::string> &targets, int blocks) const;
    int ignored = 0;
    mutable std::atomic<int> reduced{0};

  private:
    struct Term {
        const StTensor *down, *up;
        float scale;
    };
    std::vector<std::unique_ptr<SafeTensors>> files_;
    std::map<std::pair<int, std::string>, std::vector<Term>> terms_;
    int blocks_ = 0;
    std::vector<int> map_;
};

/**
 * The best rank-R form of up · down (up out × r row-major, down r × in row-major, r > R), in place: up becomes
 * out × R and down R × in. Through a QR of each side and an SVD of the small r × r middle (one-sided Jacobi).
 */
void reduceRank(std::vector<double> &up, std::vector<double> &down, int out, int in, int r, int R);

} // namespace anima
