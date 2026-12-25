// JNI for NeuTts.java → libneutts.so (decision 655): NeuTTS Mini 1, an on-device voice. The library is Neuphonic's own
// runtime, built from its pinned source by scripts/fetch-neutts.sh with its usage reports compiled out; everything in it
// but its C API is hidden, so its ggml does not meet llama.cpp's. Words go in and out as UTF-8 bytes: Java's own
// "modified UTF-8" writes an emoji in a way that is not UTF-8.
#include <jni.h>

#include <cstring>
#include <string>
#include <vector>

#include "neutts.h"

namespace {

std::string text(JNIEnv *env, jbyteArray a) {
    if (!a) return "";
    std::string s((size_t) env->GetArrayLength(a), '\0');
    if (!s.empty()) env->GetByteArrayRegion(a, 0, (jsize) s.size(), reinterpret_cast<jbyte *>(&s[0]));
    return s;
}

/** The library's own words for what went wrong, as an exception. */
void fail(JNIEnv *env) {
    const char *why = neutts_last_error();
    jclass c = env->FindClass("java/io/IOException");
    std::string s;
    // NewStringUTF wants modified UTF-8: plain ASCII is that, anything else in a message is not worth a crash
    for (const char *p = why ? why : ""; *p; p++) s += (unsigned char) *p < 0x80 ? *p : '?';
    if (c) env->ThrowNew(c, s.empty() ? "the voice engine failed" : s.c_str());
}

struct Heard {
    JNIEnv *env;
    jobject to;
    jmethodID audio, word;
};

/** One bit of sound, on the thread that asked for it. 0 stops the engine. */
int on_audio(const float *pcm, size_t n, void *user) {
    auto *h = static_cast<Heard *>(user);
    if (h->env->ExceptionCheck()) return 0;
    jfloatArray a = h->env->NewFloatArray((jsize) n);
    if (!a) return 0;
    h->env->SetFloatArrayRegion(a, 0, (jsize) n, pcm);
    const jboolean go = h->env->CallBooleanMethod(h->to, h->audio, a);
    h->env->DeleteLocalRef(a);
    return !h->env->ExceptionCheck() && go ? 1 : 0;
}
/** Where a word is (decision 661). What Java throws here ends the speech at its next bit of sound. */
void on_word(int, const char *said, double from, double to, void *user) {
    auto *h = static_cast<Heard *>(user);
    if (h->env->ExceptionCheck()) return;
    const jsize n = (jsize) strlen(said);
    jbyteArray a = h->env->NewByteArray(n);
    if (!a) return;
    h->env->SetByteArrayRegion(a, 0, n, (const jbyte *) said);
    h->env->CallVoidMethod(h->to, h->word, a, (jdouble) from, (jdouble) to);
    if (!h->env->ExceptionCheck()) h->env->DeleteLocalRef(a);
}

} // namespace

extern "C" {

JNIEXPORT jstring JNICALL Java_dev_chronicle_app_NeuTts_version(JNIEnv *env, jclass) { return env->NewStringUTF(neutts_version()); }

JNIEXPORT jlong JNICALL Java_dev_chronicle_app_NeuTts_open(JNIEnv *env, jclass, jbyteArray backbone, jbyteArray decoder, jbyteArray data, jint threads) {
    const std::string b = text(env, backbone), d = text(env, decoder), t = text(env, data);
    neutts_options o = neutts_options_default();
    o.n_threads = threads;
    o.data_dir = t.c_str();
    o.telemetry = 0; // it is not in the build either
    neutts_model *m = nullptr;
    if (neutts_model_open(b.c_str(), d.c_str(), &o, &m) != NEUTTS_OK) {
        fail(env);
        return 0;
    }
    return (jlong) m;
}

/** How it is spoken (decisions 657, 658, scripts/neutts-tune.patch): six factors, 1 is the model's own. */
JNIEXPORT void JNICALL Java_dev_chronicle_app_NeuTts_tune(JNIEnv *env, jclass, jlong m, jdoubleArray how) {
    neutts_tuning t = neutts_tuning_default();
    double f[6];
    env->GetDoubleArrayRegion(how, 0, 6, f);
    if (env->ExceptionCheck()) return;
    t.liveliness = f[0], t.rhythm = f[1], t.likeness = f[2], t.pace = f[3], t.pauses = f[4], t.detail = f[5];
    if (neutts_model_tune((neutts_model *) m, &t) != NEUTTS_OK) fail(env);
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_NeuTts_close(JNIEnv *, jclass, jlong m) { neutts_model_close((neutts_model *) m); }

JNIEXPORT jlong JNICALL Java_dev_chronicle_app_NeuTts_voice(JNIEnv *env, jclass, jlong m, jbyteArray file, jbyteArray said, jbyteArray lang) {
    const std::string f = text(env, file), s = text(env, said), l = text(env, lang);
    neutts_voice *v = nullptr;
    if (neutts_voice_open((neutts_model *) m, f.c_str(), s.c_str(), l.c_str(), &v) != NEUTTS_OK) {
        fail(env);
        return 0;
    }
    return (jlong) v;
}

/** A voice from a recording (decision 656): writes its .mtv file. → NEUTTS_VOICE_WARN_* bits. */
JNIEXPORT jint JNICALL Java_dev_chronicle_app_NeuTts_create(JNIEnv *env, jclass, jlong m, jbyteArray encoder, jfloatArray pcm, jint rate, jbyteArray said, jbyteArray lang, jbyteArray out) {
    const std::string e = text(env, encoder), s = text(env, said), l = text(env, lang), o = text(env, out);
    std::vector<float> x(pcm ? (size_t) env->GetArrayLength(pcm) : 0);
    if (!x.empty()) env->GetFloatArrayRegion(pcm, 0, (jsize) x.size(), x.data());
    uint32_t warn = 0;
    if (neutts_voice_create_ex((neutts_model *) m, e.c_str(), x.data(), x.size(), rate, s.c_str(), l.c_str(), o.c_str(), &warn) != NEUTTS_OK) {
        fail(env);
        return 0;
    }
    return (jint) warn;
}

/** The recording a voice was made from, as the engine has it (decision 659). */
JNIEXPORT jfloatArray JNICALL Java_dev_chronicle_app_NeuTts_sound(JNIEnv *env, jclass, jlong v) {
    struct Kept {
        JNIEnv *env;
        jfloatArray pcm;
    } k{env, nullptr};
    const neutts_status s = neutts_voice_sound((const neutts_voice *) v, [](const float *p, size_t n, void *u) {
        Kept *k = (Kept *) u;
        k->pcm = k->env->NewFloatArray((jsize) n);
        if (k->pcm) k->env->SetFloatArrayRegion(k->pcm, 0, (jsize) n, p);
        return 1;
    }, &k);
    if (s != NEUTTS_OK && !env->ExceptionCheck()) fail(env);
    return k.pcm;
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_NeuTts_closeVoice(JNIEnv *, jclass, jlong v) { neutts_voice_close((neutts_voice *) v); }

JNIEXPORT void JNICALL Java_dev_chronicle_app_NeuTts_speak(JNIEnv *env, jclass, jlong m, jlong v, jbyteArray words, jbyteArray lang, jlong seed, jobject to) {
    const std::string w = text(env, words), l = text(env, lang);
    const jclass c = env->GetObjectClass(to);
    Heard h{env, to, env->GetMethodID(c, "audio", "([F)Z"), nullptr};
    if (!h.audio) return;
    h.word = env->GetMethodID(c, "word", "([BDD)V");
    if (!h.word) return;
    const neutts_status s = neutts_synthesize_stream_words((neutts_model *) m, (const neutts_voice *) v, w.c_str(), l.c_str(), (uint64_t) seed, on_audio, on_word, &h, nullptr);
    if (s != NEUTTS_OK && !env->ExceptionCheck()) fail(env);
}

} // extern "C"
