// asr_omni (shipped in the app as libasr_omni.so): Qwen3-ASR 0.6B run by LiteRT-LM's Omni engine (decision 463), from
// litert-community's qwen3_asr_0.6b_5s_i8.litertlm. A program of its own, as libasr_npu.so is, and it speaks the same
// lines to the app:
//
//   asr_omni --model M.litertlm --pcm audio.f32 [--threads N] [--cache_dir DIR] [--backend cpu|gpu] [--gain G]
//
// audio.f32 is the app's 16 kHz mono float samples, raised by G (clipped to ±1). Each stdin line "start end" (sample
// indices) is one piece; stdout says, one JSON object a line:
//   {"ready":true,"ms":…,"accel":"cpu"}                  once the model is loaded
//   {"piece":i,"hex":"…","ms":…}                         the text of piece i, its bytes as hex
//   {"error":"…"}                                        and then it ends
// Omni reads a piece in overlapping 5-second windows and joins them itself, so a piece can be longer than 5 s. Its
// own log goes to stderr; the JSON goes to a copy of stdout made at start, as libasr_npu.so does (decision 458).
//
// Built inside a LiteRT-LM checkout (scripts/omni/build-omni.sh): it uses Omni's C++ API (Apache-2.0).
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <memory>
#include <string>
#include <variant>
#include <vector>

#include "absl/status/status.h"
#include "absl/status/statusor.h"
#include "omni/base/io_types.h"
#include "omni/omni_engine.h"
#include "omni/omni_session.h"
#include "runtime/proto/speech2text_session_config.pb.h"

namespace {

using ::litert::omni::AudioInput;
using ::litert::omni::AudioInputMetadata;
using ::litert::omni::OmniEngine;
using ::litert::omni::PushInputSource;
using ::litert::omni::TextOutput;

constexpr int kRate = 16000;

FILE *g_json = nullptr;
FILE *json_out() { return g_json ? g_json : stdout; }

std::string json_str(const std::string &s) {
  std::string o = "\"";
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') {
      o += '\\';
      o += char(c);
    } else if (c == '\n') {
      o += "\\n";
    } else if (c < 0x20) {
      char b[8];
      snprintf(b, sizeof b, "\\u%04x", c);
      o += b;
    } else {
      o += char(c);
    }
  }
  return o + "\"";
}

std::string hex(const std::string &bytes) {
  static const char *d = "0123456789abcdef";
  std::string o;
  o.reserve(bytes.size() * 2);
  for (unsigned char c : bytes) {
    o += d[c >> 4];
    o += d[c & 15];
  }
  return o;
}

[[noreturn]] void fail(const std::string &why) {
  fprintf(json_out(), "{\"error\":%s}\n", json_str(why).c_str());
  fflush(json_out());
  _exit(1);
}

long long now_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

// Omni hands the text over in confirmed pieces; between two words of a language written with spaces, one is put
// back (Omni's runner puts one between every piece, which Japanese and Chinese do not want)
void append(std::string &text, const std::string &add) {
  if (add.empty()) return;
  if (!text.empty() && std::isalnum((unsigned char)text.back()) && std::isalnum((unsigned char)add.front())) text += ' ';
  text += add;
}

void take(std::string &text, const ::litert::omni::Output &out) {
  if (const auto *t = std::get_if<TextOutput>(&out)) append(text, t->confirmed_text);
}

// One piece: a session of its own on the loaded engine, the audio pushed in 1-second chunks (as Omni's runner streams
// it), read until the session has no more.
absl::StatusOr<std::string> transcribe(OmniEngine &engine, const float *pcm, size_t n) {
  auto src = std::make_unique<PushInputSource>();
  PushInputSource *in = src.get();
  absl::StatusOr<std::unique_ptr<::litert::omni::OmniSession>> made = engine.CreateSession(std::move(src));
  if (!made.ok()) return made.status();
  std::unique_ptr<::litert::omni::OmniSession> session = std::move(*made);
  absl::Status st = in->PushInput(AudioInputMetadata{kRate, 1});
  if (!st.ok()) return st;
  for (size_t off = 0; off < n; off += kRate) {
    const size_t end = std::min(n, off + kRate);
    st = in->PushInput(AudioInput{std::vector<float>(pcm + off, pcm + end)});
    if (!st.ok()) return st;
  }
  in->Finish();
  std::string text;
  while (true) {
    absl::StatusOr<::litert::omni::Output> next = session->ProcessNext();
    if (!next.ok()) {
      if (absl::IsOutOfRange(next.status()) || absl::IsNotFound(next.status())) {
        absl::StatusOr<::litert::omni::Output> flushed = session->Flush();
        if (!flushed.ok()) return flushed.status();
        take(text, *flushed);
        return text;
      }
      return next.status();
    }
    take(text, *next);
  }
}

}  // namespace

int main(int argc, char **argv) {
  // a stdout of the engine's own; anything else printed to stdout goes to the log
  const int json_fd = dup(STDOUT_FILENO);
  if (json_fd >= 0) {
    if (FILE *f = fdopen(json_fd, "w")) {
      g_json = f;
      dup2(STDERR_FILENO, STDOUT_FILENO);
    } else {
      close(json_fd);
    }
  }
  std::string model, pcm_path, cache_dir, backend = "cpu";
  int threads = 4;
  float gain = 1.0f;
  for (int i = 1; i + 1 < argc; i += 2) {
    const std::string k = argv[i], v = argv[i + 1];
    if (k == "--model") model = v;
    else if (k == "--pcm") pcm_path = v;
    else if (k == "--cache_dir") cache_dir = v;
    else if (k == "--backend") backend = v;
    else if (k == "--threads") threads = std::max(1, std::min(8, atoi(v.c_str())));
    else if (k == "--gain") gain = std::max(0.0f, std::min(1000.0f, strtof(v.c_str(), nullptr)));
    // --lang and others the app may pass are taken and not used: Qwen3-ASR in Omni says the language it hears
  }
  if (model.empty() || pcm_path.empty()) fail("missing arguments");

  const int fd = open(pcm_path.c_str(), O_RDONLY);
  struct stat sb {};
  if (fd < 0 || fstat(fd, &sb) != 0) fail("cannot read the audio");
  const long long n_samples = sb.st_size / 4;
  const float *pcm = n_samples > 0 ? (const float *)mmap(nullptr, sb.st_size, PROT_READ, MAP_PRIVATE, fd, 0) : nullptr;
  if (n_samples > 0 && pcm == MAP_FAILED) fail("cannot map the audio");

  const long long t0 = now_ms();
  OmniEngine::Settings settings;
  settings.backend = backend == "gpu" ? OmniEngine::Settings::Backend::kGpu : OmniEngine::Settings::Backend::kCpu;
  settings.model_path = model;
  settings.cache_dir = cache_dir;  // packed weights kept there, so the next start is faster
  settings.num_threads = threads;
  litert::lm::proto::Speech2TextSessionConfig config;
  config.set_overlap_ratio(0.4f);
  config.set_text_merger_type(litert::lm::proto::Speech2TextSessionConfig::TEXT_MERGER_TYPE_TIMESTAMP);
  absl::StatusOr<std::unique_ptr<OmniEngine>> made = OmniEngine::Create("qwen3-asr-0.6b", settings, &config);
  if (!made.ok()) fail("LiteRT-LM could not load the model: " + made.status().ToString());
  std::unique_ptr<OmniEngine> engine = std::move(*made);
  fprintf(json_out(), "{\"ready\":true,\"ms\":%lld,\"accel\":%s}\n", now_ms() - t0, json_str(backend).c_str());
  fflush(json_out());

  std::string line;
  for (int piece = 0; std::getline(std::cin, line); piece++) {
    long long s = 0, e = 0;
    if (sscanf(line.c_str(), "%lld %lld", &s, &e) != 2) break;
    s = std::max(0LL, std::min(s, n_samples));
    e = std::max(s, std::min(e, n_samples));
    const long long t1 = now_ms();
    std::vector<float> piece_pcm(size_t(e - s));
    for (long long i = s; i < e; i++) piece_pcm[size_t(i - s)] = std::max(-1.0f, std::min(1.0f, pcm[i] * gain));
    absl::StatusOr<std::string> text = transcribe(*engine, piece_pcm.data(), piece_pcm.size());
    if (!text.ok()) fail("the model could not read piece " + std::to_string(piece + 1) + ": " + text.status().ToString());
    fprintf(json_out(), "{\"piece\":%d,\"hex\":\"%s\",\"ms\":%lld}\n", piece, hex(*text).c_str(), now_ms() - t1);
    fflush(json_out());
  }
  return 0;
}
