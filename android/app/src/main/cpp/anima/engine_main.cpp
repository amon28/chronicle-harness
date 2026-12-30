// libanima_engine.so: Anima Turbo as a program the app starts (decision 324), like local-dream's engine: a crash on
// the NPU ends this process, not the app, and stopping it gives all its memory back. One JSON object per line:
//   start:  libanima_engine.so --models <dir> --runtime <dir> [--keep-text] [--cache <dir>]   (decision 372: prompts and LoRA slots kept there)
//   ← {"ev":"ready","sizes":["512x512",…],"loraSizes":[…]} or {"ev":"error","message":…} (then it exits)
//   → {"op":"gen","id":…,"prompt":…,"width":512,"height":512,"steps":8,"seed":1,"sampler":"euler"|"euler_a",
//      "previewEvery":0,"out":<file>,"previewOut":<file>
//      [, "guide":<grey floats file>, "guideBin":<guide.bin>, "guideStrength":1, "guideEnd":0.5]   (decision 359)
//      [, "init":<RGB planes floats file>, "encBin":<enc.bin>, "change":0.6 [, "mask":<floats file, 1 = redraw>]]   (decision 493)
//      [, "loras":[{"path":<.safetensors>,"strength":1}, …]]   (decision 369: the size's slot graph)
//      [, "cfg":3, "negative":…, "cfgSteps":0]   (decisions 365, 372: CFG on the first cfgSteps steps only; 0: all)
//      [, "swapOne":true]}   (the speed switch swap-one-piece: a new prompt lets one drawing piece go, not all)
//   ← {"ev":"slots","id","done","total"} (decision 369: LoRA slots being filled) · {"ev":"progress","id","step","total"} · {"ev":"preview","id","step","w","h"} (RGBA in previewOut)
//   ← {"ev":"done","id","w","h","cut","msText","msLoad","msDraw","msNpu","msDecode"[,"lora"]} (RGBA in out) · {"ev":"error","id","message"}
//   → {"op":"cancel","id"} (that picture stops after its step, or never starts; no id: the one being made)
//   → {"op":"quit"} or the end of stdin
// Only these events go to stdout; the runtime's own messages go to stderr.
#include <algorithm>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>

#include "nlohmann/json.hpp"
#include "pipeline.h"

using json = nlohmann::json;

namespace {

std::mutex outLock;
void say(const json &j) {
    std::lock_guard<std::mutex> g(outLock);
    std::string s = j.dump(-1, ' ', false, json::error_handler_t::replace);
    fwrite(s.data(), 1, s.size(), stdout);
    fputc('\n', stdout);
    fflush(stdout);
}

// written whole or not at all: the app may read the previous preview while the next is written
bool writeFile(const std::string &path, const std::vector<uint8_t> &data) {
    std::string tmp = path + ".tmp";
    FILE *f = fopen(tmp.c_str(), "wb");
    if (!f) return false;
    bool ok = fwrite(data.data(), 1, data.size(), f) == data.size();
    ok = fclose(f) == 0 && ok;
    return ok && rename(tmp.c_str(), path.c_str()) == 0;
}

} // namespace

int main(int argc, char **argv) {
    std::string models, runtime, cache;
    bool keepText = false;
    for (int i = 1; i < argc; i++) {
        std::string a = argv[i];
        if (a == "--models" && i + 1 < argc) models = argv[++i];
        else if (a == "--runtime" && i + 1 < argc) runtime = argv[++i];
        else if (a == "--keep-text") keepText = true;
        else if (a == "--cache" && i + 1 < argc) cache = argv[++i];
    }
    anima::Pipeline pipe;
    std::string err;
    if (models.empty() || runtime.empty() || !pipe.init(models, runtime, keepText, &err, cache)) {
        say({{"ev", "error"}, {"message", err.empty() ? "usage: --models <dir> --runtime <dir>" : err}});
        return 1;
    }
    say({{"ev", "ready"}, {"sizes", pipe.sizes()}, {"loraSizes", pipe.loraSizes()}});

    std::atomic<bool> cancel{false};
    std::mutex m;
    std::condition_variable cv;
    std::deque<json> jobs;
    std::string current; // the id being made (under m, with cancel reset there too)
    bool ended = false;
    auto idOf = [](const json &j) {
        auto it = j.find("id");
        return it != j.end() && it->is_string() ? it->get<std::string>() : std::string();
    };
    std::thread reader([&] {
        std::string line;
        while (std::getline(std::cin, line)) {
            json j = json::parse(line, nullptr, false);
            if (!j.is_object()) continue;
            auto o = j.find("op");
            std::string op = o != j.end() && o->is_string() ? o->get<std::string>() : "";
            if (op == "cancel") {
                std::string id = idOf(j);
                std::lock_guard<std::mutex> g(m);
                if (id.empty() || id == current) cancel = true;
                // one not started yet never starts
                for (auto it = jobs.begin(); it != jobs.end(); ++it)
                    if (!id.empty() && idOf(*it) == id) {
                        jobs.erase(it);
                        say({{"ev", "error"}, {"id", id}, {"message", "cancelled"}});
                        break;
                    }
            } else if (op == "quit") break;
            else if (op == "gen" || op == "warm") { // decision 439: warm loads the drawing model for a size, in turn
                std::lock_guard<std::mutex> g(m);
                jobs.push_back(j);
                cv.notify_one();
            }
        }
        std::lock_guard<std::mutex> g(m);
        ended = true;
        cancel = true;
        cv.notify_one();
    });

    for (;;) {
        json job;
        {
            std::unique_lock<std::mutex> g(m);
            cv.wait(g, [&] { return ended || !jobs.empty(); });
            if (ended) break;
            job = jobs.front();
            jobs.pop_front();
            current = idOf(job);
            cancel = false;
        }
        const std::string id = idOf(job);
        if (job.value("op", "") == "warm") {
            std::string err;
            const int w = job.value("width", 512), h = job.value("height", 512);
            const bool ok = pipe.warm(w, h, job.value("slots", false), cancel, &err);
            fprintf(stderr, "anima: warmed up for %dx%d: %s\n", w, h, ok ? "ready" : err.c_str());
            fflush(stderr);
            say({{"ev", "warm"}, {"id", id}, {"ok", ok}, {"message", err}});
            continue;
        }
        anima::Request r;
        std::string out, previewOut;
        try {
            r.prompt = job.value("prompt", "");
            r.width = job.value("width", 512);
            r.height = job.value("height", 512);
            r.steps = job.value("steps", 8);
            r.seed = job.value("seed", (uint64_t)0);
            r.sampler = job.value("sampler", "euler");
            r.schedule = job.value("schedule", "simple"); // decision 541
            r.cfg = job.value("cfg", 1.0f); // decision 365
            r.negative = job.value("negative", "");
            r.cfgSteps = std::max(0, std::min(job.value("cfgSteps", 0), r.steps)); // decision 372
            r.previewEvery = job.value("previewEvery", 0);
            r.swapOne = job.value("swapOne", false);
            r.guidePath = job.value("guide", "");
            r.guideBin = job.value("guideBin", "");
            r.guideStrength = job.value("guideStrength", 1.0f);
            r.guideEnd = job.value("guideEnd", 0.5f);
            if (!r.guidePath.empty() && r.guideBin.empty()) throw std::runtime_error("a guide picture without its reader");
            // decision 493: a start picture, its encoder, how much changes, and where (a mask)
            r.initPath = job.value("init", "");
            r.encBin = job.value("encBin", "");
            r.maskPath = job.value("mask", "");
            r.change = job.value("change", 0.6f);
            if (!r.initPath.empty() && r.encBin.empty()) throw std::runtime_error("a start picture without the picture encoder");
            if (!r.maskPath.empty() && r.initPath.empty()) throw std::runtime_error("a mask without a start picture");
            if (!std::isfinite(r.change) || r.change < 0.05f || r.change > 1.f) throw std::runtime_error("change: 0.05 to 1");
            if (!r.initPath.empty() && !r.guidePath.empty()) throw std::runtime_error("a start picture and a guide picture at once");
            if (job.contains("loras")) {
                const json &ls = job["loras"];
                if (!ls.is_array() || ls.size() > 8) throw std::runtime_error("loras: a list of at most 8");
                for (const auto &l : ls) {
                    anima::LoraUse u;
                    u.path = l.at("path").get<std::string>();
                    u.strength = l.value("strength", 1.0f);
                    if (u.path.empty() || !std::isfinite(u.strength) || std::fabs(u.strength) > 4.f) throw std::runtime_error("a LoRA without a file, or a strength past ±4");
                    r.loras.push_back(u);
                }
            }
            out = job.value("out", "");
            previewOut = job.value("previewOut", "");
        } catch (const std::exception &e) {
            say({{"ev", "error"}, {"id", id}, {"message", std::string("a bad request: ") + e.what()}});
            continue;
        }
        auto progress = [&](int step, int total) { say({{"ev", "progress"}, {"id", id}, {"step", step}, {"total", total}}); };
        auto preview = [&](const std::vector<uint8_t> &px, int w, int h, int step) {
            if (!previewOut.empty() && writeFile(previewOut, px)) say({{"ev", "preview"}, {"id", id}, {"step", step}, {"w", w}, {"h", h}});
        };
        pipe.slotsProgress = [&](int done, int total) { say({{"ev", "slots"}, {"id", id}, {"done", done}, {"total", total}}); };
        anima::Result res = pipe.generate(r, progress, preview, cancel);
        pipe.slotsProgress = nullptr;
        if (res.error.empty() && cancel) res.error = "cancelled"; // Stop during the last step: no picture after a Stop
        if (!res.error.empty()) {
            say({{"ev", "error"}, {"id", id}, {"message", res.error}});
            continue;
        }
        fprintf(stderr, "anima: picture %dx%d made; saving it\n", res.width, res.height);
        fflush(stderr);
        if (out.empty() || !writeFile(out, res.rgba)) {
            say({{"ev", "error"}, {"id", id}, {"message", "the picture could not be saved"}});
            continue;
        }
        say({{"ev", "done"}, {"id", id}, {"w", res.width}, {"h", res.height}, {"cut", res.cut}, {"msText", (long)res.msText},
             {"msLoad", (long)res.msLoad}, {"msDraw", (long)res.msDraw}, {"msNpu", (long)res.msNpu}, {"msDecode", (long)res.msDecode}, {"lora", res.loraNote}});
        fprintf(stderr, "anima: picture handed to the app\n");
        fflush(stderr);
    }
    // the reader may still wait on stdin: this process ends here anyway
    reader.detach();
    pipe.release();
    std::_Exit(0);
}
