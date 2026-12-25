package dev.chronicle.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * How a voice goes up and down (decision 659): the pitch of some speech, and how far one melody is from another. The model
 * makes up another melody each time it says the same words; the one closest to how the person spoke is kept. Nothing of
 * Android in here, so it is tested on a computer.
 */
final class NeuMelody {
    private static final int RATE = NeuTts.RATE / 3; // 8000: enough for the pitch of a voice
    private static final int HOP = RATE / 50, WINDOW = RATE / 25;
    private static final int SHORT = RATE / 450, LONG = RATE / 65; // periods, in samples: 450 to 65 Hz

    /** Semitones (0 is 100 Hz), 50 a second; NaN where no voice is heard. */
    static float[] track(float[] pcm) {
        final int n = pcm.length / 3;
        final float[] x = new float[n];
        float top = 0;
        for (int i = 0; i < n; i++) {
            x[i] = (pcm[3 * i] + pcm[3 * i + 1] + pcm[3 * i + 2]) / 3;
            top = Math.max(top, Math.abs(x[i]));
        }
        final int frames = n < WINDOW + LONG ? 0 : (n - WINDOW - LONG) / HOP + 1; // Java rounds a small negative up to 0
        final float[] out = new float[frames];
        final double[] like = new double[LONG + 2];
        for (int f = 0; f < frames; f++) {
            out[f] = Float.NaN;
            final int at = f * HOP;
            double own = 0;
            for (int i = 0; i < WINDOW; i++) own += x[at + i] * x[at + i];
            if (own < WINDOW * 0.0009 * top * top) continue; // 30 dB under the loudest: a pause
            double other = 0, best = 0;
            for (int i = 0; i < WINDOW; i++) other += x[at + SHORT - 1 + i] * x[at + SHORT - 1 + i];
            for (int lag = SHORT - 1; lag <= LONG + 1 && at + lag + WINDOW <= n; lag++) {
                double both = 0;
                for (int i = 0; i < WINDOW; i++) both += x[at + i] * x[at + lag + i];
                like[lag] = both / Math.sqrt(own * other + 1e-12);
                if (lag >= SHORT && lag <= LONG) best = Math.max(best, like[lag]);
                if (at + lag + WINDOW < n) other += x[at + lag + WINDOW] * x[at + lag + WINDOW] - x[at + lag] * x[at + lag];
            }
            if (best < 0.6) continue;
            // the first period that fits nearly as well as the best: twice a period always fits too
            for (int lag = SHORT; lag <= LONG; lag++) {
                if (like[lag] < 0.88 * best || like[lag] < like[lag - 1] || like[lag] < like[lag + 1]) continue;
                final double a = like[lag - 1], b = like[lag], c = like[lag + 1], d = a - 2 * b + c;
                final double period = lag + (d < 0 ? 0.5 * (a - c) / d : 0);
                out[f] = (float) (12 * Math.log(RATE / period / 100) / Math.log(2));
                break;
            }
        }
        return out;
    }

    /** Semitones: where it lies, how far it goes up and down, how much it moves in a tenth of a second; its end against its middle. */
    final double middle, spread, moves, end;
    /** Of the steps from one moment to the next, the part no voice makes: a crack, or the pitch gone wrong. */
    final double breaks;
    /** Seconds with a voice in them. */
    final double voiced;

    NeuMelody(float[] pcm) { this(track(pcm), true); }
    private NeuMelody(float[] t, boolean tracked) {
        final List<Float> heard = new ArrayList<>();
        double sum = 0;
        int steps = 0, wild = 0;
        for (int i = 0; i < t.length; i++) {
            if (Float.isNaN(t[i])) continue;
            heard.add(t[i]);
            if (i > 0 && !Float.isNaN(t[i - 1])) {
                steps++;
                if (Math.abs(t[i] - t[i - 1]) > 5) wild++;
            }
            if (i >= 5 && !Float.isNaN(t[i - 5])) sum += Math.min(12, Math.abs(t[i] - t[i - 5]));
        }
        final float[] s = new float[heard.size()];
        for (int i = 0; i < s.length; i++) s[i] = heard.get(i);
        final float[] last = Arrays.copyOfRange(s, Math.max(0, s.length - 10), s.length);
        Arrays.sort(s);
        Arrays.sort(last);
        voiced = s.length / 50.0;
        middle = at(s, 0.5);
        spread = at(s, 0.9) - at(s, 0.1);
        moves = s.length == 0 ? 0 : sum / s.length;
        end = at(last, 0.5) - middle;
        breaks = steps == 0 ? 0 : (double) wild / steps;
    }
    private static double at(float[] sorted, double part) { return sorted.length == 0 ? 0 : sorted[(int) Math.round(part * (sorted.length - 1))]; }

    /**
     * How far this is from how the person speaks; 0 is the same. lively: how much livelier than the recording it was asked
     * to be. text: a plain sentence goes down at its end, whatever the recording did at its own.
     */
    double from(NeuMelody person, double lively, String text) {
        if (voiced < 0.2) return 100; // hardly a voice in it
        if (person.voiced < 1) return 5 * breaks;
        final double more = Math.sqrt(lively);
        double d = Math.abs(middle - person.middle) / 3;
        d += 2 * Math.abs(Math.log((spread + 0.5) / (person.spread * more + 0.5)));
        d += Math.abs(Math.log((moves + 0.1) / (person.moves * more + 0.1)));
        d += 5 * breaks;
        if (text.trim().matches("(?s).*[.。][\"'”’»)\\]」』*]*")) d += Math.max(0, end) / 2;
        return d;
    }
}
