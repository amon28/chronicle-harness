package dev.chronicle.app;

/**
 * Decision 354: where a local-dream picture's time went, from when its step events arrived. That engine says only its
 * whole time; the app sees when it started the engine, sent the request, heard each step and got the picture.
 *
 * Decision 355: local-dream's pipeline (every model but the DiT ones; Pipeline::generate in local-dream v3.0.0-alpha.8)
 * numbers its events 1…T with T = steps + 2 (+1 with a start picture): one after the prompt is read (and one after a
 * start picture is encoded), then one on entering each step – the first repeating the last number – then T−1 after the
 * last step and T after the decoder. So 10 steps showed as "Step 1 of 12". {@link Track} follows that.
 */
final class StepTimes {
    private StepTimes() {}

    /**
     * {msStart, msReady, msDraw, msDecode}, or null with fewer than two steps heard. For engines without the pattern
     * above (the DiT models).
     * - msStart: starting the engine (0 when it was already running);
     * - msReady: from the request to the first step's start – reading the prompt and, with Low RAM, loading parts;
     * - msDraw: the steps, the first one counted at the pace of the others;
     * - msDecode: from the last step to the picture – the decoder, and the picture's way to the app.
     */
    static long[] split(long t0, long up, long sent, long tFirst, int firstStep, long tLast, int lastStep, long done) {
        if (firstStep < 1 || lastStep <= firstStep || tLast < tFirst || sent < up || up < t0 || tFirst < sent || done < tLast) return null;
        double perStep = (double) (tLast - tFirst) / (lastStep - firstStep);
        // the steps up to the first one heard – never more than the time before it: a picture started from another
        // may run only its last steps, numbered from where it starts (354 review)
        long before = Math.min(Math.round(perStep * firstStep), tFirst - sent);
        long draw = tLast - tFirst + before;
        long ready = Math.max(0, tFirst - sent - before);
        return new long[] { up - t0, ready, draw, done - tLast };
    }

    /** local-dream's pipeline events, as they come (decision 355). */
    static final class Track {
        private int last = 0, base = -1, total = 0;
        private long tPrepLast = -1, tLoopFirst = -1, tLoopEnd = -1, tDecoded = -1;
        private boolean firstLook = false;

        /** When the decoder's event came (-1 before). */
        long decodedAt() {
            return tDecoded;
        }

        /** The steps the loop runs, once it has started (0 before). */
        int steps() {
            return base > 0 ? Math.max(1, total - 1 - base) : 0;
        }

        /**
         * An event heard at `now` (with a look at the picture or not) → {step, total, entering} to show: {0, 0, 0} while
         * getting ready, then the step being drawn of the steps drawn ({k, n, 1}: entered, not done – 355 review), and
         * {n, n, 0} once they are done.
         */
        int[] heard(int step, int t, long now, boolean look) {
            total = t;
            if (base < 0) {
                if (step > 0 && step == last && t - 1 - step >= 1) {
                    base = step;
                    tLoopFirst = now;
                    firstLook = look;
                    return new int[] { 1, steps(), 1 };
                }
                last = step;
                tPrepLast = now;
                return new int[] { 0, 0, 0 };
            }
            int n = steps();
            if (step >= t) {
                if (tLoopEnd < 0) tLoopEnd = now;
                if (tDecoded < 0) tDecoded = now;
                return new int[] { n, n, 0 };
            }
            if (step == t - 1) {
                if (tLoopEnd < 0) tLoopEnd = now;
                return new int[] { n, n, 0 };
            }
            return new int[] { Math.max(1, Math.min(n, step - base + 1)), n, 1 };
        }

        /**
         * {msStart, msReady, msLoad, msDraw, msDecode}, or null when the events did not follow the pattern.
         * - msReady: the request to the prompt read (and a start picture encoded);
         * - msLoad: from then to the first step – loading the drawing model with Low RAM (0 when that first step came
         *   with a look at the picture: the engine decodes it before saying so, and with a look nothing was loaded –
         *   Low RAM has none – so that time is drawing, 355 review);
         * - msDraw: the steps, with the looks at the picture asked for;
         * - msDecode: the decoder.
         */
        long[] split(long t0, long up, long sent) {
            if (base < 0 || tLoopEnd < 0 || tDecoded < 0 || tPrepLast < sent || up < t0 || sent < up) return null;
            long load = firstLook ? 0 : tLoopFirst - tPrepLast;
            return new long[] { up - t0, tPrepLast - sent, load, tLoopEnd - tPrepLast - load, tDecoded - tLoopEnd };
        }
    }
}
