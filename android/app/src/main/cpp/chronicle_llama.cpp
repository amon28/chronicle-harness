// JNI for LlamaPlugin.java → llama_engine.cpp (decision 296). Text crosses as UTF-8 bytes: Java's modified UTF-8
// cannot carry emoji.
#include <jni.h>

#include <mutex>
#include <string>
#include <vector>

#include "llama_engine.h"

namespace {

std::mutex err_lock;
std::string last_error;

std::string jstr(JNIEnv *env, jstring s) {
    if (!s) return "";
    const char *c = env->GetStringUTFChars(s, nullptr);
    std::string out(c ? c : "");
    if (c) env->ReleaseStringUTFChars(s, c);
    return out;
}

std::string jbytes(JNIEnv *env, jbyteArray a) {
    if (!a) return "";
    jsize n = env->GetArrayLength(a);
    std::string s((size_t) n, '\0');
    if (n) env->GetByteArrayRegion(a, 0, n, reinterpret_cast<jbyte *>(&s[0]));
    return s;
}

jbyteArray bytes(JNIEnv *env, const std::string &s) {
    jbyteArray a = env->NewByteArray((jsize) s.size());
    if (!a) return nullptr; // out of memory: Java has an OutOfMemoryError waiting
    env->SetByteArrayRegion(a, 0, (jsize) s.size(), reinterpret_cast<const jbyte *>(s.data()));
    return a;
}

// a Java String from UTF-8 bytes (NewStringUTF wants modified UTF-8, which emoji are not)
jstring utf(JNIEnv *env, const std::string &s) {
    jbyteArray b = bytes(env, s);
    if (!b) return nullptr;
    jclass str = env->FindClass("java/lang/String");
    jmethodID ctor = env->GetMethodID(str, "<init>", "([BLjava/lang/String;)V");
    jstring cs = env->NewStringUTF("UTF-8");
    auto out = (jstring) env->NewObject(str, ctor, b, cs);
    env->DeleteLocalRef(b);
    env->DeleteLocalRef(cs);
    env->DeleteLocalRef(str);
    return out;
}

void fail(const std::string &why) {
    std::lock_guard<std::mutex> g(err_lock);
    last_error = why;
}

// {"error": …} for the app to read as JSON: an exception's words may hold quotes, backslashes and line breaks
std::string error_json(const std::string &why) {
    std::string o = "{\"error\":\"";
    for (char c : why) {
        if (c == '"' || c == '\\') o += '\\';
        if (c == '\n' || c == '\t') o += c == '\n' ? "\\n" : "\\t";
        else if ((unsigned char) c >= 0x20) o += c;
    }
    return o + "\"}";
}

} // namespace

// No C++ exception may cross into Java (it would end the app): each entry point catches them.
extern "C" {

JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeInit(JNIEnv *env, jclass, jstring libDir, jstring stateDir) {
    try {
        chronicle::init_backends(jstr(env, libDir), jstr(env, stateDir));
    } catch (const std::exception &x) {
        fail(x.what());
    }
}

JNIEXPORT jlong JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeLoad(JNIEnv *env, jclass, jstring path, jint nCtx, jint nThreads, jint nThreadsBatch, jint draft, jint accel, jstring draftPath, jint ngram, jboolean lazyTable) {
    chronicle::LoadOpts o;
    // 0 the CPU, 1 the GPU, 2 the NPU (decision 427), 3 the GPU without flash attention (decision 434)
    o.gpu = accel == 1 || accel == 3;
    o.no_fa = accel == 3;
    o.npu = accel == 2;
    o.n_ctx = nCtx;
    o.n_threads = nThreads;
    o.n_threads_batch = nThreadsBatch;
    o.draft = draft;
    if (draftPath) o.draft_path = jstr(env, draftPath);
    o.ngram = ngram; // decision 349
    o.lazy_table = lazyTable;
    std::string err;
    chronicle::Engine *e = nullptr;
    try {
        e = chronicle::load(jstr(env, path), o, err);
    } catch (const std::exception &x) {
        err = std::string("llama.cpp could not load it: ") + x.what();
    }
    if (!e) fail(err);
    return reinterpret_cast<jlong>(e);
}

JNIEXPORT jstring JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeLastError(JNIEnv *env, jclass) {
    std::lock_guard<std::mutex> g(err_lock);
    return utf(env, last_error);
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeFree(JNIEnv *, jclass, jlong h) {
    chronicle::free_engine(reinterpret_cast<chronicle::Engine *>(h));
}

// decision 562: the chat's memory kept in this folder, and kept now (before the model is let go)
JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeKeepIn(JNIEnv *env, jclass, jlong h, jstring dir) {
    try {
        chronicle::keep_in(reinterpret_cast<chronicle::Engine *>(h), jstr(env, dir));
    } catch (const std::exception &) {
    }
}

JNIEXPORT jboolean JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeKeep(JNIEnv *, jclass, jlong h) {
    return chronicle::keep(reinterpret_cast<chronicle::Engine *>(h)) ? JNI_TRUE : JNI_FALSE;
}

// the same in two halves, the model let go between them (decision 690)
JNIEXPORT jlong JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeKeepBegin(JNIEnv *, jclass, jlong h) {
    return reinterpret_cast<jlong>(chronicle::keep_begin(reinterpret_cast<chronicle::Engine *>(h)));
}

JNIEXPORT jboolean JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeKeepEnd(JNIEnv *, jclass, jlong k) {
    return chronicle::keep_end(reinterpret_cast<chronicle::Keeping *>(k)) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeKeepNot(JNIEnv *, jclass, jlong h) {
    chronicle::keep_not(reinterpret_cast<chronicle::Engine *>(h));
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeForgetKept(JNIEnv *env, jclass, jstring dir) {
    try {
        chronicle::forget_kept(jstr(env, dir));
    } catch (const std::exception &) {
    }
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeCancel(JNIEnv *, jclass, jlong h) {
    chronicle::cancel(reinterpret_cast<chronicle::Engine *>(h));
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeArm(JNIEnv *, jclass, jlong h) {
    chronicle::arm(reinterpret_cast<chronicle::Engine *>(h));
}

// callback: an object with void onToken(byte[]). → a JSON object of figures, or {"error":…}
JNIEXPORT jstring JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeGenerate(JNIEnv *env, jclass, jlong h, jobjectArray roles, jobjectArray contents, jfloat temp,
                                                                         jint topK, jfloat topP, jfloat minP, jfloat repeatPenalty,
                                                                         jfloat dryMultiplier, jfloat dryBase, jint dryAllowed, jfloat xtcChance, jfloat xtcThreshold, jfloat adaptiveTarget, jfloat adaptiveDecay,
                                                                         jint seed, jint maxOut,
                                                                         jboolean thinking, jint thinkBudget, jint draft, jboolean draftExact, jint ngram, jboolean side, jobjectArray images, jintArray owners, jobject callback) {
    auto *e = reinterpret_cast<chronicle::Engine *>(h);
    try {
    std::vector<chronicle::ChatMsg> chat;
    jsize n = env->GetArrayLength(roles);
    for (jsize i = 0; i < n; i++) {
        auto r = (jstring) env->GetObjectArrayElement(roles, i);
        auto c = (jbyteArray) env->GetObjectArrayElement(contents, i);
        chat.push_back({jstr(env, r), jbytes(env, c)});
        env->DeleteLocalRef(r);
        env->DeleteLocalRef(c);
    }
    // the pictures (decision 544): each a whole file, with the message it belongs to
    if (images && owners) {
        jsize ni = env->GetArrayLength(images);
        std::vector<jint> own((size_t) env->GetArrayLength(owners));
        if (!own.empty()) env->GetIntArrayRegion(owners, 0, (jsize) own.size(), own.data());
        for (jsize i = 0; i < ni && (size_t) i < own.size(); i++) {
            auto b = (jbyteArray) env->GetObjectArrayElement(images, i);
            if (own[i] >= 0 && own[i] < n && b) chat[(size_t) own[i]].images.push_back(jbytes(env, b));
            if (b) env->DeleteLocalRef(b);
        }
    }
    chronicle::GenOpts g;
    g.temp = temp;
    g.top_k = topK;
    g.top_p = topP;
    g.min_p = minP;
    g.repeat_penalty = repeatPenalty;
    g.dry_multiplier = dryMultiplier; // decision 612: DRY, XTC and Adaptive-P, off unless a roleplay set them
    g.dry_base = dryBase;
    g.dry_allowed = dryAllowed;
    g.xtc_p = xtcChance;
    g.xtc_t = xtcThreshold;
    g.adaptive_target = adaptiveTarget;
    g.adaptive_decay = adaptiveDecay;
    g.seed = (unsigned) seed;
    g.max_out = maxOut;
    g.thinking = thinking;
    g.think_budget = thinkBudget; // decision 348: -1, no limit
    g.draft = draft;
    g.draft_exact = draftExact;
    g.ngram = ngram; // decision 349: 0, off
    g.side = side;
    jclass cbClass = env->GetObjectClass(callback);
    jmethodID onToken = env->GetMethodID(cbClass, "onToken", "([B)V");
    std::string out = chronicle::generate(e, chat, g, [&](const std::string &piece) {
        jbyteArray b = bytes(env, piece);
        if (b) env->CallVoidMethod(callback, onToken, b);
        if (b) env->DeleteLocalRef(b);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            chronicle::cancel(e);
        }
    });
    env->DeleteLocalRef(cbClass);
    return utf(env, out);
    } catch (const std::exception &x) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        return utf(env, error_json(std::string("the engine failed: ") + x.what()));
    }
}

// decision 544: the model's vision file ("" none), loaded with the first picture
JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeSetVision(JNIEnv *env, jclass, jlong h, jstring path) {
    try {
        chronicle::set_vision(reinterpret_cast<chronicle::Engine *>(h), path ? jstr(env, path) : std::string());
    } catch (const std::exception &x) {
        fail(x.what());
    }
}

JNIEXPORT void JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeSetThreads(JNIEnv *, jclass, jlong h, jint n, jint batch) {
    try {
        chronicle::set_threads(reinterpret_cast<chronicle::Engine *>(h), n, batch);
    } catch (const std::exception &x) {
        fail(x.what());
    }
}

JNIEXPORT jstring JNICALL Java_dev_chronicle_app_LlamaPlugin_nativeInfo(JNIEnv *env, jclass, jlong h) {
    try {
        return utf(env, chronicle::info(reinterpret_cast<chronicle::Engine *>(h)));
    } catch (const std::exception &) {
        return utf(env, "{}");
    }
}

} // extern "C"
