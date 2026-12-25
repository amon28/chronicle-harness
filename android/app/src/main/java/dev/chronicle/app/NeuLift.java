package dev.chronicle.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Words that go up (decision 661): the pitch of one syllable raised in speech that was made, as the person says it – the
 * model has nothing to be told that with. The periods of the voice are put closer together there (PSOLA), so the length
 * and the timbre stay. Nothing of Android in here, so it is tested on a computer.
 */
final class NeuLift {
    /** A word as the engine placed it, in seconds. */
    static final class Word {
        final String text;
        final double from, to;
        Word(String text, double from, double to) {
            this.text = text;
            this.from = from;
            this.to = to;
        }
    }
    final String word;
    final int nth, of;
    final double at, wide, up, near;
    /**
     * word: its letters and digits in small letters; nth: which one of them in the text, from 0. at: where in it the
     * syllable is, 0 to 1, or -1: where it is loudest. wide: how much of the word that syllable is. up: semitones.
     * of: how often the word is in the text as written, near: where in its letters this one is, 0 to 1 (decision 662).
     */
    NeuLift(String word, int nth, double at, double wide, double up) { this(word, nth, at, wide, up, 0, 0); }
    NeuLift(String word, int nth, double at, double wide, double up, int of, double near) {
        this.word = word;
        this.nth = nth;
        this.at = at;
        this.wide = wide;
        this.of = of;
        this.near = near;
        this.up = Math.max(0, Math.min(12, up));
    }
    @Override public String toString() { return word + nth + "/" + of + "/" + near + "/" + at + "/" + wide + "/" + up; }

    static String plain(String s) {
        return java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFKC).toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{M}\\p{N}]+", "");
    }
    /** The engine's words in their parts: "broad-daylight" is two, each with its share of the time. */
    private static List<Word> parts(List<Word> said) {
        final List<Word> out = new ArrayList<>();
        for (Word w : said) {
            final List<String> bits = new ArrayList<>();
            int all = 0;
            for (String s : w.text.split("[^\\p{L}\\p{M}\\p{N}'’]+")) {
                final String p = plain(s);
                if (p.isEmpty()) continue;
                bits.add(p);
                all += p.length();
            }
            double at = w.from;
            for (String p : bits) {
                final double to = at + (w.to - w.from) * p.length() / all;
                out.add(new Word(p, at, to));
                at = to;
            }
        }
        return out;
    }
    /**
     * Where the word is, or null. Said as a word of its own it is that one ("everyday", not "every day"); else the engine may
     * have it in up to three ("do" "n't"). What is said can have it more often than what is written ("$5" is "five dollars"):
     * then it is the one closest to where it stands in the text. The last word ("2026") may be said in other words: the last of them.
     */
    Word find(List<Word> said) {
        final List<Word> all = parts(said);
        int letters = 0;
        final int[] before = new int[all.size() + 1];
        for (int i = 0; i < all.size(); i++) before[i + 1] = letters += all.get(i).text.length();
        final List<int[]> hits = new ArrayList<>();
        for (int long_ = 1; long_ <= 3 && hits.isEmpty(); long_++) {
            for (int i = 0; i + long_ <= all.size(); i++) {
                String s = "";
                for (int k = i; k < i + long_; k++) s += all.get(k).text;
                if (s.equals(word)) hits.add(new int[] { i, i + long_ - 1 });
            }
        }
        int[] it = null;
        if (of <= 0 || hits.size() == of) it = nth < hits.size() ? hits.get(nth) : null;
        else {
            double least = hits.size() > of ? 2 : 0.2;
            for (int[] h : hits) {
                final double far = Math.abs((before[h[0]] + before[h[1] + 1]) / 2.0 / letters - near);
                if (far >= least) continue;
                least = far;
                it = h;
            }
            if (hits.isEmpty() && at < 0 && word.matches(".*\\d.*")) {
                for (int i = 0; i < all.size() && before[i] < near * letters; i++) it = new int[] { i, i };
            }
        }
        return it == null ? null : new Word(word, all.get(it[0]).from, all.get(it[1]).to);
    }

    private static final int RATE = NeuTts.RATE, HOP = RATE / 50;
    private static double smooth(double x) { return x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x); }

    /** Raises them in pcm. → how many were raised: a word that was not found, or has no voice there (a whisper), is left as it is. */
    static int apply(float[] pcm, List<Word> said, List<NeuLift> lifts) {
        if (lifts.isEmpty() || pcm.length < RATE / 10) return 0;
        final float[] t = NeuMelody.track(pcm);
        final double[] f0 = new double[pcm.length / HOP + 1]; // Hz at every 20 ms, 0: no voice
        for (int i = 0; i < f0.length; i++) {
            // the tracker compares two stretches of 40 ms, one period apart: what it hears lies in their middle
            final int f = Math.min(t.length - 1, i - 1);
            if (f >= 0 && !Float.isNaN(t[f])) f0[i] = 100 * Math.pow(2, t[f] / 12);
        }
        for (int i = 1; i + 1 < f0.length; i++) {
            if (f0[i] > 0) continue;
            int k = i;
            while (k < f0.length && f0[k] == 0) k++;
            if (k < f0.length && f0[i - 1] > 0 && k - i <= 2) for (int j = i; j < k; j++) f0[j] = f0[i - 1] + (f0[k] - f0[i - 1]) * (j - i + 1) / (k - i + 1);
            i = k - 1;
        }
        final float[] up = new float[pcm.length];
        int done = 0;
        for (NeuLift l : lifts) {
            final Word w = l.find(said);
            if (w == null || !(l.up > 0)) continue;
            final double long_ = w.to - w.from;
            final double half = l.at < 0 ? Math.min(0.08, long_ / 2) : Math.max(0.05, l.wide * long_ / 2);
            final double guess = l.at < 0 ? w.from + long_ / 2 : w.from + l.at * long_;
            final double far = l.at < 0 ? long_ / 2 : half;
            // the letters only say about where it is: the loudest voice near there is its middle
            int best = -1;
            double most = 0;
            for (int i = (int) Math.ceil((guess - far) * 50); i <= (guess + far) * 50; i++) {
                if (i < 0 || i >= f0.length || f0[i] == 0) continue;
                double e = 0;
                for (int k = Math.max(0, (i - 1) * HOP); k < Math.min(pcm.length, (i + 1) * HOP); k++) e += pcm[k] * pcm[k];
                e *= 1 - 0.5 * Math.abs(i / 50.0 - guess) / Math.max(far, 0.02);
                if (e > most) {
                    most = e;
                    best = i;
                }
            }
            if (best < 0) continue;
            final double c = best / 50.0;
            final double a = Math.max(w.from - 0.02, c - half - 0.05), b = Math.min(w.to + 0.02, c + half + 0.07);
            final double a1 = Math.max(a + 0.03, c - 0.6 * half), b1 = Math.min(b - 0.03, c + 0.6 * half);
            for (int i = Math.max(0, (int) (a * RATE)); i < Math.min(pcm.length, b * RATE); i++) {
                final double x = i / (double) RATE;
                up[i] = Math.max(up[i], (float) (l.up * Math.min(smooth((x - a) / (a1 - a)), smooth((b - x) / (b - b1)))));
            }
            done++;
        }
        if (done == 0) return 0;
        final float[] was = pcm.clone();
        for (int i = 0; i < f0.length; i++) {
            if (f0[i] == 0) continue;
            int k = i;
            while (k < f0.length && f0[k] > 0) k++;
            final int from = Math.max(0, i * HOP - HOP / 2), to = Math.min(pcm.length, (k - 1) * HOP + HOP / 2);
            int first = from;
            while (first < to && up[first] < 0.02f) first++;
            if (first < to) raise(was, pcm, Math.max(from, first - RATE / 50), to, f0, up);
            i = k;
        }
        return done;
    }
    private static double period(double[] f0, int i) {
        final double x = Math.min(f0.length - 1, Math.max(0, i / (double) HOP));
        final int k = (int) x;
        final double a = f0[k], b = k + 1 < f0.length ? f0[k + 1] : a;
        final double hz = a == 0 ? b : b == 0 ? a : a + (b - a) * (x - k);
        return RATE / (hz == 0 ? 150 : hz);
    }
    /** One stretch with a voice in it, to its end: there it is quiet enough to go back to what was. */
    private static void raise(float[] x, float[] out, int from, int to, double[] f0, float[] up) {
        // one mark in each period of the voice, at the same place in each
        final int[] mark = new int[(to - from) / (RATE / 700) + 2];
        int n = 0, m = from;
        final int p0 = (int) period(f0, from);
        for (int i = from; i < Math.min(to, from + p0); i++) if (Math.abs(x[i]) > Math.abs(x[m])) m = i;
        while (m < to && n < mark.length) {
            mark[n++] = m;
            final int p = (int) Math.round(period(f0, m)), half = p / 2;
            int best = m + p;
            double most = -2;
            for (int c = m + p - p / 5; c <= m + p + p / 5; c++) {
                if (m - half < 0 || c + half >= x.length) break;
                double ab = 0, aa = 1e-9, bb = 1e-9;
                for (int i = -half; i <= half; i++) {
                    ab += x[m + i] * x[c + i];
                    aa += x[m + i] * x[m + i];
                    bb += x[c + i] * x[c + i];
                }
                final double r = ab / Math.sqrt(aa * bb);
                if (r > most) {
                    most = r;
                    best = c;
                }
            }
            m = best;
        }
        if (n < 4) return;
        final int a = mark[0], b = mark[n - 1];
        final float[] sum = new float[b - a + 1], weight = new float[b - a + 1];
        int k = 0;
        for (double at = a; at <= b + 1; ) {
            final int here = (int) Math.round(at);
            while (k + 1 < n && Math.abs(mark[k + 1] - here) <= Math.abs(mark[k] - here)) k++;
            final int left = k > 0 ? mark[k] - mark[k - 1] : mark[1] - mark[0], right = k + 1 < n ? mark[k + 1] - mark[k] : left;
            for (int i = -left; i <= right; i++) {
                final int o = here + i - a, s = mark[k] + i;
                if (o < 0 || o >= sum.length || s < 0 || s >= x.length) continue;
                final float w = (float) (0.5 + 0.5 * Math.cos(Math.PI * i / (i < 0 ? left : right)));
                sum[o] += w * x[s];
                weight[o] += w;
            }
            final double p = k + 1 < n ? right : left;
            at += p / Math.pow(2, up[Math.min(up.length - 1, here)] / 12);
        }
        final int fade = Math.min(sum.length / 3, RATE / 200);
        for (int i = 0; i < sum.length; i++) {
            if (weight[i] < 0.05f) continue;
            final float mix = Math.min(1, Math.min(i, sum.length - 1 - i) / (float) fade);
            // what is raised comes out a little quieter, where a person gets louder
            final float loud = 1 + Math.min(0.18f, 0.045f * up[a + i]);
            out[a + i] = Math.max(-1, Math.min(1, x[a + i] * (1 - mix) + loud * sum[i] / weight[i] * mix));
        }
    }
}
