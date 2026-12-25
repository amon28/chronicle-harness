package dev.chronicle.app;

import java.util.ArrayList;
import java.util.List;

/**
 * Live captions (decision 651): what the phone plays, as it comes in, cut into pieces a speech model can write – at a
 * pause when there is one, and after MAX seconds at the quietest moment near the end when there is none (somebody who
 * talks without a break, or music under the words). Sound that stands out of the background is what counts: the
 * background's level is followed, so a video with music does not read as one endless sentence.
 *
 * 16 kHz mono samples (−1…1). Not thread-safe: one thread feeds it.
 */
class CaptionCutter {
    static final int RATE = 16000;
    static final int FRAME = RATE / 50; // 20 ms
    /** A pause this long ends a piece that is long enough to be worth writing; a longer one ends any. */
    static final int PAUSE = 22; // frames: 0.44 s
    static final int LONG_PAUSE = 45; // 0.9 s
    static final int MIN = 60; // 1.2 s
    static final int MAX = 300; // 6 s
    static final int BEFORE = 12; // 0.24 s kept from before the first loud frame: a word's soft beginning
    static final int AFTER = 10; // 0.2 s kept after the last
    static final int LEAST = 8; // less loud sound than this in a piece is a click, not a word

    /** A piece: where it starts (samples since the start), its samples, and whether the talk went straight on after it. */
    static class Piece {
        final long start;
        final float[] pcm;
        final boolean goesOn;

        Piece(long start, float[] pcm, boolean goesOn) {
            this.start = start;
            this.pcm = pcm;
            this.goesOn = goesOn;
        }

        double seconds() {
            return pcm.length / (double) RATE;
        }
    }

    private final float[] frame = new float[FRAME];
    private int inFrame = 0;
    private long frames = 0; // whole frames seen
    private float floor = 0.002f; // the background's level
    private final List<float[]> cur = new ArrayList<>(); // the piece's frames, or the last few while nothing is said
    private final List<Boolean> loud = new ArrayList<>();
    private boolean open = false;
    private int quiet = 0; // quiet frames in a row
    private final List<Piece> out = new ArrayList<>();
    private Piece ending = null;

    static float rms(float[] p, int from, int to) {
        double s = 0;
        for (int i = from; i < to; i++) s += (double) p[i] * p[i];
        return to > from ? (float) Math.sqrt(s / (to - from)) : 0;
    }

    /** More sound → the pieces it finished (mostly none). */
    List<Piece> feed(float[] pcm, int n) {
        for (int i = 0; i < n; i++) {
            frame[inFrame++] = pcm[i];
            if (inFrame == FRAME) {
                inFrame = 0;
                take(frame.clone());
            }
        }
        List<Piece> done = new ArrayList<>(out);
        out.clear();
        return done;
    }

    /**
     * Once per pause, 0.2 s into it: the piece as it will be, to the sample, if nothing more is said before the pause
     * ends it (decision 653). null else.
     */
    Piece ending() {
        Piece p = ending;
        ending = null;
        return p;
    }

    /** Silent for a moment: a new look would show nothing that ending() did not. */
    boolean silent() {
        return quiet >= AFTER;
    }

    /** What is being said now, before its pause: a first draft of it can be shown. null while there is too little. */
    Piece draft() {
        return open && loudFrames() >= LEAST * 3 ? make(cur.size(), false) : null;
    }

    /** The sound stopped (paused, or the captions end): what is left, as a piece, or null. */
    Piece rest() {
        Piece p = open && loudFrames() >= LEAST ? make(cur.size(), false) : null;
        reset();
        return p;
    }

    private void reset() {
        cur.clear();
        loud.clear();
        open = false;
        quiet = 0;
        ending = null;
    }

    private int loudFrames() {
        int k = 0;
        for (boolean b : loud) if (b) k++;
        return k;
    }

    private void take(float[] f) {
        frames++;
        float lv = rms(f, 0, f.length);
        // down to a quieter moment at once, up only slowly (double in about 3 s): speech does not become the background
        if (lv < floor) floor = Math.max(0.0005f, 0.7f * floor + 0.3f * lv);
        else floor *= 1.005f;
        // never above 0.02 (−34 dBFS): that loud is sound to write, whatever plays under it
        floor = Math.min(floor, 0.01f);
        boolean on = lv > Math.max(0.003f, floor * 2);
        cur.add(f);
        loud.add(on);
        quiet = on ? 0 : quiet + 1;
        if (on) ending = null;
        if (!open) {
            int k = 0;
            for (int i = Math.max(0, loud.size() - 5); i < loud.size(); i++) if (loud.get(i)) k++;
            if (k >= 3) open = true;
            else while (cur.size() > BEFORE) {
                cur.remove(0);
                loud.remove(0);
            }
            return;
        }
        if (quiet == AFTER && loudFrames() >= LEAST) ending = make(cur.size(), false);
        if (quiet >= LONG_PAUSE || (quiet >= PAUSE && cur.size() - quiet >= MIN)) {
            if (loudFrames() >= LEAST) out.add(make(cur.size() - quiet + AFTER, false));
            keepFrom(cur.size() - BEFORE);
            open = false;
            return;
        }
        if (cur.size() >= MAX) {
            int at = quietest(MAX * 6 / 10, MAX - 4);
            if (loudFrames() >= LEAST) out.add(make(at, true));
            keepFrom(at); // the rest is the next piece's beginning
        }
    }

    /** The middle of the quietest 160 ms between two frames. */
    private int quietest(int from, int to) {
        int best = to;
        float least = Float.MAX_VALUE;
        for (int i = from; i + 8 <= to; i++) {
            float s = 0;
            for (int k = 0; k < 8; k++) s += rms(cur.get(i + k), 0, FRAME);
            if (s < least) {
                least = s;
                best = i + 4;
            }
        }
        return best;
    }

    private void keepFrom(int i) {
        i = Math.max(0, i);
        cur.subList(0, i).clear();
        loud.subList(0, i).clear();
        quiet = Math.min(quiet, cur.size());
    }

    private Piece make(int n, boolean goesOn) {
        n = Math.min(n, cur.size());
        float[] p = new float[n * FRAME];
        for (int i = 0; i < n; i++) System.arraycopy(cur.get(i), 0, p, i * FRAME, FRAME);
        return new Piece((frames - cur.size()) * FRAME, p, goesOn);
    }
}
