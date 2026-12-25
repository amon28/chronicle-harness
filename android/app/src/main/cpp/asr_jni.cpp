// JNI for AsrPlugin.java → asr_engine.cpp (decision 421). The decoded audio (16 kHz mono float samples) is a file in the
// app's cache, mapped rather than copied: an hour of it is 230 MB.
#include <jni.h>

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <mutex>
#include <string>
#include <vector>

#include "asr_engine.h"
#include "llama_engine.h"
#include "mtmd-helper.h"

// decision 472: pieces written at once on the CPU – the weights are read once per step for all of them
static const int ASR_LANES = 4;

namespace {

std::mutex cur_lock;
chronicle::asr::Asr *cur = nullptr;
bool stop_asked = false; // a Stop since nativeBegin, under cur_lock (decision 565)

std::string jstr(JNIEnv *env, jstring s) {
    if (!s) return "";
    const char *c = env->GetStringUTFChars(s, nullptr);
    std::string out(c ? c : "");
    if (c) env->ReleaseStringUTFChars(s, c);
    return out;
}

jbyteArray bytes(JNIEnv *env, const std::string &s) {
    jbyteArray a = env->NewByteArray((jsize) s.size());
    if (!a) return nullptr;
    env->SetByteArrayRegion(a, 0, (jsize) s.size(), reinterpret_cast<const jbyte *>(s.data()));
    return a;
}

std::string err_json(const std::string &why) {
    std::string o = "{\"error\":\"";
    for (char c : why) {
        if (c == '"' || c == '\\') o += '\\';
        if ((unsigned char) c >= 0x20) o += c;
    }
    return o + "\"}";
}

} // namespace

extern "C" {

// a resampler for the decoded audio: the file's own rate → 16 kHz, kept between calls (one per file)
JNIEXPORT jlong JNICALL Java_dev_chronicle_app_AsrPlugin_nativeResamplerInit(JNIEnv *, jclass, jint rateIn) {
    return (jlong) mtmd_helper_resampler_init(rateIn, chronicle::asr::RATE);
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_AsrPlugin_nativeResamplerFree(JNIEnv *, jclass, jlong h) {
    if (h) mtmd_helper_resampler_free(reinterpret_cast<mtmd_helper_resampler *>(h));
}

JNIEXPORT jfloatArray JNICALL Java_dev_chronicle_app_AsrPlugin_nativeResample(JNIEnv *env, jclass, jlong h, jfloatArray in, jint n) {
    if (!h || n <= 0) return env->NewFloatArray(0);
    std::vector<float> buf((size_t) n);
    env->GetFloatArrayRegion(in, 0, n, buf.data());
    const float *out = nullptr;
    int64_t m = mtmd_helper_resampler_process(reinterpret_cast<mtmd_helper_resampler *>(h), buf.data(), buf.size(), &out);
    if (m < 0) return nullptr;
    jfloatArray r = env->NewFloatArray((jsize) m);
    if (r && m) env->SetFloatArrayRegion(r, 0, (jsize) m, out);
    return r;
}

/** Loads the model, transcribes the file piece by piece (callback.onPiece(start, end, language, text)), frees it. */
JNIEXPORT jstring JNICALL Java_dev_chronicle_app_AsrPlugin_nativeTranscribe(JNIEnv *env, jclass, jstring model, jstring mmproj, jstring pcmPath,
                                                                        jstring language, jstring kind, jstring words, jint threads,
                                                                        jint where, jdouble fromS, jobject callback) {
    chronicle::asr::Asr *a = nullptr;
    int fd = -1;
    void *map = MAP_FAILED;
    size_t len = 0;
    std::string out;
    try {
        std::string err;
        // where (decision 484): 0 the CPU · 1 all of it on the Snapdragon NPU (decision 425) · 2 the text on the CPU and
        // the audio heard on the GPU · 3 the same with the audio heard on the NPU. A device not there: the CPU, said why
        const bool npu = where == 1, hear_gpu = where == 2, hear_npu = where == 3;
        std::string no_npu;
        void *dev = npu ? chronicle::npu_device(no_npu) : nullptr;
        void *hear = hear_gpu ? chronicle::gpu_device_any() : hear_npu ? chronicle::npu_device(no_npu) : nullptr;
        // decision 472: four pieces at a time on the CPU (the NPU keeps one: its own path is untried with several)
        a = chronicle::asr::load(jstr(env, model), jstr(env, mmproj), threads, err, dev, ASR_LANES, hear);
        if (a && npu && !dev) chronicle::asr::set_where(a, "cpu (" + no_npu + ")");
        if (a && hear_gpu && !hear) chronicle::asr::set_where(a, "cpu (this phone's GPU did not start for llama.cpp)");
        if (a && hear_npu && !hear) chronicle::asr::set_where(a, "cpu (" + no_npu + ")");
        if (!a) {
            out = err_json(err);
        } else {
            {
                std::lock_guard<std::mutex> g(cur_lock);
                cur = a;
                if (stop_asked) chronicle::asr::cancel(a);
            }
            std::string path = jstr(env, pcmPath);
            fd = open(path.c_str(), O_RDONLY);
            struct stat st {};
            if (fd < 0 || fstat(fd, &st) != 0) {
                out = err_json("could not open the decoded audio");
            } else {
                len = (size_t) st.st_size;
                if (len >= sizeof(float)) map = mmap(nullptr, len, PROT_READ, MAP_PRIVATE, fd, 0);
                if (map == MAP_FAILED) {
                    out = err_json(len < sizeof(float) ? "the file has no sound in it" : "could not read the decoded audio");
                } else {
                    chronicle::asr::Opts o;
                    o.language = jstr(env, language);
                    o.kind = jstr(env, kind); // decision 423
                    o.words = jstr(env, words);
                    o.lanes = ASR_LANES;
                    o.from_s = fromS;
                    jclass cbClass = env->GetObjectClass(callback);
                    jmethodID onPiece = env->GetMethodID(cbClass, "onPiece", "(DD[B[B)V");
                    out = chronicle::asr::transcribe(a, static_cast<const float *>(map), len / sizeof(float), o, [&](const chronicle::asr::Piece &p) {
                        jbyteArray l = bytes(env, p.language), t = bytes(env, p.text);
                        if (l && t) env->CallVoidMethod(callback, onPiece, p.start, p.end, l, t);
                        if (l) env->DeleteLocalRef(l);
                        if (t) env->DeleteLocalRef(t);
                        if (env->ExceptionCheck()) {
                            env->ExceptionClear();
                            chronicle::asr::cancel(a);
                        }
                    });
                    env->DeleteLocalRef(cbClass);
                }
            }
        }
    } catch (const std::exception &x) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        out = err_json(std::string("the speech engine failed: ") + x.what());
    }
    {
        std::lock_guard<std::mutex> g(cur_lock);
        cur = nullptr;
    }
    if (map != MAP_FAILED) munmap(map, len);
    if (fd >= 0) close(fd);
    chronicle::asr::free_asr(a);
    return env->NewStringUTF(out.c_str()); // ASCII only: the figures, or an error in English
}

// ---- for the LiteRT-LM engine (decision 424): the same cutting, volume, silence and repeat rules as llama.cpp's ----

// how the decoded recording is cut and raised: { gain, cut 1, cut 2, …, n } (sample indices), or null when unreadable
JNIEXPORT jdoubleArray JNICALL Java_dev_chronicle_app_AsrPlugin_nativePlan(JNIEnv *env, jclass, jstring pcmPath, jint pieceS, jstring kind) {
    std::string path = jstr(env, pcmPath);
    int fd = open(path.c_str(), O_RDONLY);
    if (fd < 0) return nullptr;
    struct stat st {};
    jdoubleArray r = nullptr;
    if (fstat(fd, &st) == 0 && (size_t) st.st_size >= sizeof(float)) {
        size_t len = (size_t) st.st_size;
        void *map = mmap(nullptr, len, PROT_READ, MAP_PRIVATE, fd, 0);
        if (map != MAP_FAILED) {
            const float *pcm = static_cast<const float *>(map);
            size_t n = len / sizeof(float);
            const chronicle::asr::Tuning tu = chronicle::asr::tuning(jstr(env, kind));
            std::vector<size_t> cuts = chronicle::asr::cut_points(pcm, n, std::min((int) pieceS, tu.piece_s));
            std::vector<double> out{(double) chronicle::asr::level_gain(pcm, n, tu.max_gain)};
            for (size_t c : cuts) out.push_back((double) c);
            munmap(map, len);
            r = env->NewDoubleArray((jsize) out.size());
            if (r) env->SetDoubleArrayRegion(r, 0, (jsize) out.size(), out.data());
        }
    }
    close(fd);
    return r;
}

// a piece (already raised) too quiet to hold speech for this kind of recording
JNIEXPORT jboolean JNICALL Java_dev_chronicle_app_AsrPlugin_nativeSilent(JNIEnv *env, jclass, jfloatArray pcm, jstring kind) {
    jsize n = env->GetArrayLength(pcm);
    std::vector<float> buf((size_t) n);
    if (n) env->GetFloatArrayRegion(pcm, 0, n, buf.data());
    return chronicle::asr::is_silent(buf.data(), buf.size(), chronicle::asr::tuning(jstr(env, kind)).silence) ? JNI_TRUE : JNI_FALSE;
}

// the model's raw answer (UTF-8) → { language, text } (UTF-8), a runaway repeat cut; `language`: the one asked for, or ""
JNIEXPORT jobjectArray JNICALL Java_dev_chronicle_app_AsrPlugin_nativeAnswer(JNIEnv *env, jclass, jbyteArray raw, jstring kind, jstring language) {
    jsize n = env->GetArrayLength(raw);
    std::string out((size_t) n, '\0');
    if (n) env->GetByteArrayRegion(raw, 0, n, reinterpret_cast<jbyte *>(&out[0]));
    out = chronicle::asr::tidy(out, chronicle::asr::tuning(jstr(env, kind)).repeats);
    std::string lang = jstr(env, language), text;
    chronicle::asr::parse_output(out, lang, text);
    jobjectArray r = env->NewObjectArray(2, env->FindClass("[B"), nullptr);
    if (!r) return nullptr;
    env->SetObjectArrayElement(r, 0, bytes(env, lang));
    env->SetObjectArrayElement(r, 1, bytes(env, text));
    return r;
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_AsrPlugin_nativeBegin(JNIEnv *, jclass) {
    std::lock_guard<std::mutex> g(cur_lock);
    stop_asked = false;
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_AsrPlugin_nativeCancel(JNIEnv *, jclass) {
    std::lock_guard<std::mutex> g(cur_lock);
    stop_asked = true; // the model may still be loading (decision 565)
    if (cur) chronicle::asr::cancel(cur);
}

// ---- live captions (decision 651): the model stays loaded, and each piece of what the phone plays is written as it comes ----

JNIEXPORT jlong JNICALL Java_dev_chronicle_app_CaptionService_nativeOpen(JNIEnv *env, jclass, jstring model, jstring mmproj, jint threads, jobjectArray why) {
    std::string err;
    chronicle::asr::Asr *a = nullptr;
    try {
        a = chronicle::asr::load(jstr(env, model), jstr(env, mmproj), threads, err, nullptr, 1, nullptr, true); // one lane: one thing is said at a time
    } catch (const std::exception &x) {
        err = x.what();
    }
    if (!a && why) {
        jstring s = env->NewStringUTF(err_json(err).c_str());
        if (s) env->SetObjectArrayElement(why, 0, s);
    }
    return (jlong) a;
}

// a piece of at most some seconds → { language, text, the error or nothing } (UTF-8); null when it was stopped
JNIEXPORT jobjectArray JNICALL Java_dev_chronicle_app_CaptionService_nativeHear(JNIEnv *env, jclass, jlong h, jfloatArray pcm, jstring language, jstring words) {
    auto *a = reinterpret_cast<chronicle::asr::Asr *>(h);
    if (!a) return nullptr;
    chronicle::asr::drop(a, false);
    jsize n = env->GetArrayLength(pcm);
    std::vector<float> buf((size_t) n);
    if (n) env->GetFloatArrayRegion(pcm, 0, n, buf.data());
    std::string lang, text, out;
    try {
        chronicle::asr::Opts o;
        o.language = jstr(env, language);
        o.words = jstr(env, words);
        // a few seconds alone say little about how loud the talk is: raised less than a recording, or a breath becomes a word
        o.gain = chronicle::asr::level_gain(buf.data(), buf.size(), 8.f);
        out = chronicle::asr::transcribe(a, buf.data(), buf.size(), o, [&](const chronicle::asr::Piece &p) {
            if (!p.language.empty()) lang = p.language;
            if (!p.text.empty()) text += (text.empty() ? "" : " ") + p.text;
        });
    } catch (const std::exception &x) {
        out = err_json(x.what());
    }
    if (out.find("\"cancelled\":true") != std::string::npos) return nullptr;
    jobjectArray r = env->NewObjectArray(3, env->FindClass("[B"), nullptr);
    if (!r) return nullptr;
    env->SetObjectArrayElement(r, 0, bytes(env, lang));
    env->SetObjectArrayElement(r, 1, bytes(env, text));
    env->SetObjectArrayElement(r, 2, bytes(env, out.rfind("{\"error\"", 0) == 0 ? out : ""));
    return r;
}

/** From any thread: the draft being written ends at its next token, the next piece is written as always. */
JNIEXPORT void JNICALL Java_dev_chronicle_app_CaptionService_nativeDrop(JNIEnv *, jclass, jlong h) {
    chronicle::asr::drop(reinterpret_cast<chronicle::asr::Asr *>(h), true);
}

/** From any thread: the piece being written ends at its next token, and no other is written. */
JNIEXPORT void JNICALL Java_dev_chronicle_app_CaptionService_nativeStop(JNIEnv *, jclass, jlong h) {
    chronicle::asr::cancel(reinterpret_cast<chronicle::asr::Asr *>(h));
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_CaptionService_nativeClose(JNIEnv *, jclass, jlong h) {
    chronicle::asr::free_asr(reinterpret_cast<chronicle::asr::Asr *>(h));
}

} // extern "C"
