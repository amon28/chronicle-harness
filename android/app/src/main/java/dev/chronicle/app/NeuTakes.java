package dev.chronicle.app;

import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;

/** The same words said several times, unheard, and the take whose melody is closest to the person's (decision 659). */
final class NeuTakes {
    interface Take { void make(int number, NeuTts.Sink to) throws Exception; }

    /** How many were made for the last one kept. */
    int made = 0;
    /** Where the words of the one kept are. */
    List<NeuLift.Word> words = new ArrayList<>();

    /**
     * sure: so many are made in any case. room: ms there are still for making it, asked again after each take. on: still wanted?
     * → its sound, or null when it is no longer wanted.
     */
    float[] best(int takes, int sure, Take take, NeuMelody person, double lively, String text, LongSupplier room, BooleanSupplier on) throws Exception {
        float[] kept = null;
        double least = Double.MAX_VALUE;
        long spent = 0;
        made = 0;
        for (int k = 0; k < takes && (k < sure || k == 0 || spent / k <= room.getAsLong()); k++) {
            final long t = System.nanoTime();
            final List<float[]> bits = new ArrayList<>();
            final List<NeuLift.Word> said = new ArrayList<>();
            take.make(k, new NeuTts.Sink() {
                @Override public boolean audio(float[] pcm) { return on.getAsBoolean() && bits.add(pcm); }
                @Override public void word(byte[] text, double from, double to) { said.add(new NeuLift.Word(new String(text, java.nio.charset.StandardCharsets.UTF_8), from, to)); }
            });
            if (!on.getAsBoolean()) return null;
            final float[] pcm = joined(bits);
            final double d = new NeuMelody(pcm).from(person, lively, text);
            if (kept == null || d < least) {
                least = d;
                kept = pcm;
                words = said;
            }
            spent += (System.nanoTime() - t) / 1000000;
            made++;
        }
        return kept;
    }

    static float[] joined(List<float[]> bits) {
        int n = 0;
        for (float[] b : bits) n += b.length;
        final float[] out = new float[n];
        n = 0;
        for (float[] b : bits) {
            System.arraycopy(b, 0, out, n, b.length);
            n += b.length;
        }
        return out;
    }

    /** Handed on in short bits, so that a stop is heard at once. */
    static void hand(float[] pcm, NeuTts.Sink to) {
        for (int i = 0; i < pcm.length; i += NeuTts.RATE / 5) if (!to.audio(java.util.Arrays.copyOfRange(pcm, i, Math.min(pcm.length, i + NeuTts.RATE / 5)))) return;
    }
}
