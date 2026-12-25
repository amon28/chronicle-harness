// A stand-in for libneutts.so (decision 655): the same C API, whose "sound" is the bytes of the text. The model files are
// given out only to people who accept Neuphonic's terms, so the bridge (neutts_jni.cpp) is tested against this.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "neutts.h"

static _Thread_local char err[200];
struct neutts_model { int x; };
struct neutts_voice { char lang[8]; };

const char *neutts_version(void) { return "fake"; }
const char *neutts_last_error(void) { return err; }
neutts_options neutts_options_default(void) {
    neutts_options o = {0};
    o.telemetry = 1; // as the real library's default: the bridge has to turn it off
    return o;
}
static neutts_status fail(const char *why, neutts_status s) {
    strcpy(err, why);
    return s;
}
neutts_status neutts_model_open(const char *b, const char *d, const neutts_options *o, neutts_model **m) {
    (void) d;
    if (o->telemetry) return fail("telemetry on", NEUTTS_ERR_INVALID_ARG);
    if (strstr(b, "bad")) return fail("bad file \xe2\x80\x93 no", NEUTTS_ERR_INVALID_MODEL);
    *m = calloc(1, sizeof **m);
    return NEUTTS_OK;
}
static double live = 1;
neutts_tuning neutts_tuning_default(void) { return (neutts_tuning){1, 1, 1, 1, 1, 1, {0}}; }
neutts_status neutts_model_tune(neutts_model *m, const neutts_tuning *t) {
    (void) m;
    live = t->liveliness + 10 * t->rhythm + 100 * t->likeness + 1000 * t->pace + 10000 * t->pauses + 100000 * t->detail;
    return NEUTTS_OK;
}
void neutts_model_close(neutts_model *m) { free(m); }
neutts_status neutts_voice_open(neutts_model *m, const char *p, const char *t, const char *l, neutts_voice **v) {
    (void) m, (void) p, (void) t;
    *v = calloc(1, sizeof **v);
    strncpy((*v)->lang, l, 7);
    return NEUTTS_OK;
}
neutts_status neutts_voice_create_ex(neutts_model *m, const char *e, const float *x, size_t n, int rate, const char *t, const char *l, const char *out, uint32_t *warn) {
    (void) m, (void) e;
    if (n < 3) return fail("the recording is too short", NEUTTS_ERR_INVALID_ARG);
    FILE *f = fopen(out, "wb");
    if (!f) return fail("cannot write", NEUTTS_ERR_INVALID_ARG);
    fprintf(f, "%s|%s|%d|%zu|%.2f", t, l, rate, n, x[n - 1]);
    fclose(f);
    *warn = NEUTTS_VOICE_WARN_NOISY;
    return NEUTTS_OK;
}
neutts_status neutts_voice_sound(const neutts_voice *v, neutts_audio_callback cb, void *u) {
    if (!strcmp(v->lang, "no")) return fail("no sound", NEUTTS_ERR_INVALID_ARG);
    const float pcm[3] = {0.5f, -0.5f, 0.25f};
    cb(pcm, 3, u);
    return NEUTTS_OK;
}
void neutts_voice_close(neutts_voice *v) { free(v); }
neutts_status neutts_synthesize_stream_words(neutts_model *m, const neutts_voice *v, const char *t, const char *l, uint64_t s, neutts_audio_callback cb, neutts_word_callback word, void *u, neutts_audio **a) {
    (void) m, (void) v, (void) l, (void) a;
    char w[64];
    int k = 0;
    for (const char *p = t; *p; k++) {
        size_t n = strcspn(p, " ");
        if (n > 63) n = 63;
        memcpy(w, p, n);
        w[n] = 0;
        word(k, w, k, k + 0.5, u);
        p += n + (p[n] == ' ');
    }
    if (!strcmp(t, "tuned")) {
        const float how[2] = {(float) live, (float) s};
        cb(how, 2, u);
        return NEUTTS_OK;
    }
    if (!strcmp(t, "fail")) return fail("nothing to say in the text", NEUTTS_ERR_INVALID_ARG);
    for (size_t i = 0; i < strlen(t); i++) {
        const float pcm[2] = {(unsigned char) t[i], (float) i};
        if (!cb(pcm, 2, u)) return NEUTTS_OK;
    }
    return NEUTTS_OK;
}
