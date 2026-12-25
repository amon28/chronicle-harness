package dev.chronicle.app;

import java.io.IOException;

/** NeuTTS Mini 1's engine (decision 655), as neutts_jni.cpp hands it on. One call at a time on a model. */
final class NeuTts {
    private NeuTts() {}

    /** Sound as it is made: 24,000 samples a second, one channel. false stops it. */
    interface Sink {
        boolean audio(float[] pcm);
        /** Where a word is, in seconds; it may come before its sound (decision 661). */
        default void word(byte[] text, double from, double to) {}
    }

    static final int RATE = 24000;
    private static Boolean there = null;

    /** Is the engine in this build (scripts/fetch-neutts.sh was run)? */
    static synchronized boolean available() {
        if (there == null) {
            try {
                System.loadLibrary("neutts");
                System.loadLibrary("chronicle_neutts");
                there = true;
            } catch (Throwable e) {
                there = false;
            }
        }
        return there;
    }

    static native String version();
    static native long open(byte[] backbone, byte[] decoder, byte[] data, int threads) throws IOException;
    static native void close(long model);
    /** How the next words are spoken, as factors of the model's own settings, 1 is as it was made: { liveliness, rhythm, likeness, pace, pauses, detail }. */
    static native void tune(long model, double[] how) throws IOException;
    static native long voice(long model, byte[] file, byte[] said, byte[] lang) throws IOException;
    /** → what the library has to say about the recording: NEUTTS_VOICE_WARN_* bits. */
    static native int create(long model, byte[] encoder, float[] pcm, int rate, byte[] said, byte[] lang, byte[] out) throws IOException;
    /** The recording a voice was made from, as the engine has it. */
    static native float[] sound(long voice) throws IOException;
    static native void closeVoice(long voice);
    static native void speak(long model, long voice, byte[] words, byte[] lang, long seed, Sink to) throws IOException;
}
