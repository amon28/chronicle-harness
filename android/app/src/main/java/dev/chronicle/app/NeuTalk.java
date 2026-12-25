package dev.chronicle.app;

import java.util.ArrayDeque;
import java.util.List;

/**
 * Something said by the on-device voice (decision 655): the engine makes the sound piece by piece on one thread, and it is
 * played on another while the rest is made. Nothing of Android in here, so it is tested on a computer.
 */
final class NeuTalk {
    /** Words said in one go, in whose voice and how (decision 658). */
    static final class Piece {
        final String text, voice;
        final double[] how;
        /** Said so many times unheard, the best one is kept (decision 659). */
        final int takes;
        /** Its words that go up, once it is made (decision 661). */
        final List<NeuLift> lifts;
        Piece(String text, String voice, double[] how, int takes) { this(text, voice, how, takes, java.util.Collections.emptyList()); }
        Piece(String text, String voice, double[] how, int takes, List<NeuLift> lifts) {
            this.lifts = lifts;
            this.text = text;
            this.voice = voice;
            this.how = how;
            this.takes = takes;
        }
        /** It can be heard while it is made: nothing is picked or changed once it is whole. */
        boolean streams() { return takes == 1 && lifts.isEmpty(); }
        /** All that shapes its sound: a voice message is kept by it. */
        @Override public String toString() { return voice + java.util.Arrays.toString(how) + takes + (lifts.isEmpty() ? "" : lifts) + text; }
    }
    /** Makes the sound of one piece. */
    interface Maker { void make(Piece piece, NeuTts.Sink to) throws Exception; }
    /** Where it is heard. write() waits for room; stop() may come from any thread and ends a waiting write(). */
    interface Out {
        void write(float[] pcm) throws Exception;
        /** All of it is written: returns when the last of it was heard. */
        void drain() throws Exception;
        void stop();
    }

    /** Sound waiting to be heard, beyond which the next piece is not begun: an engine never waits in the middle of one. */
    static final int AHEAD = 12 * NeuTts.RATE;

    private final Maker maker;
    private final Out out;
    /** ms the first words may be waited for, to have more takes to pick from (decision 660); 0: they are heard as they are made. */
    final long patience;
    /** Run when all of it is made, while the rest is heard: the time to get ready what is said next. */
    Runnable meanwhile = null;
    private final ArrayDeque<float[]> queue = new ArrayDeque<>();
    private long queued = 0;
    private boolean made = false;
    private boolean stopped = false;
    private Throwable failed = null;
    private long began = System.nanoTime();

    /** The figures of the speed readout. firstMs: from the start to the first sound; -1 when there was none. */
    long firstMs = -1, makeMs = 0, samples = 0;

    NeuTalk(Maker maker, Out out) { this(maker, out, 0); }
    NeuTalk(Maker maker, Out out, long patience) {
        this.patience = patience;
        this.maker = maker;
        this.out = out;
    }

    void stop() {
        synchronized (queue) {
            stopped = true;
            queue.clear();
            queued = 0;
            queue.notifyAll();
        }
        out.stop();
    }

    /** ms left for making the next sound before it is waited for: some patience at the start, then what is still to be heard. */
    long room() {
        synchronized (queue) {
            return firstMs < 0 ? patience - (System.nanoTime() - began) / 1000000 : queued * 800 / NeuTts.RATE;
        }
    }

    boolean on() {
        synchronized (queue) {
            return !stopped && failed == null;
        }
    }

    /** Says the pieces, one after the other. → "done" or "stopped"; throws when it could not be made or played. */
    String run(List<Piece> pieces) throws Exception {
        final Thread player = new Thread(this::play, "neutts-play");
        player.start();
        Throwable why = null;
        final long t0 = began = System.nanoTime();
        try {
            for (Piece p : pieces) {
                synchronized (queue) {
                    while (queued > AHEAD && !stopped && failed == null) queue.wait();
                    if (stopped || failed != null) break;
                }
                if (!sayable(p.text)) continue;
                final long t = System.nanoTime();
                try {
                    maker.make(p, (pcm) -> {
                        if (firstMs < 0) firstMs = (System.nanoTime() - t0) / 1000000;
                        samples += pcm.length;
                        synchronized (queue) {
                            if (stopped || failed != null) return false;
                            queue.add(pcm);
                            queued += pcm.length;
                            queue.notifyAll();
                        }
                        return true;
                    });
                } finally {
                    makeMs += (System.nanoTime() - t) / 1000000;
                }
            }
        } catch (Throwable e) {
            why = e;
        }
        synchronized (queue) {
            made = true;
            queue.notifyAll();
        }
        if (why == null && meanwhile != null && on()) meanwhile.run();
        player.join(); // what was made before a failure is still heard
        synchronized (queue) {
            if (stopped) return "stopped";
            if (why == null) why = failed;
        }
        if (why != null) throw why instanceof Exception ? (Exception) why : new Exception(why);
        return "done";
    }

    interface Whole { /** Makes it unheard and keeps it. → its samples, 0: not wanted any more. */ int make(Piece p) throws Exception; }
    /**
     * The start of what is said next (decision 660): one piece, or some short ones. What can be heard while it is made is left
     * for its turn, and once this has been heard to its end nothing more is begun: it would be waited for (decision 662).
     */
    void ahead(List<Piece> next, Whole whole) {
        long ms = 0;
        for (Piece p : next) {
            if (!sayable(p.text)) continue;
            if (p.streams() || ms > 4000 || !on() || room() <= 0) return;
            try {
                final int n = whole.make(p);
                if (n == 0) return;
                ms += n * 1000L / NeuTts.RATE;
            } catch (Exception e) {
                return; // met when its turn comes
            }
        }
    }

    private void play() {
        try {
            for (;;) {
                float[] next;
                synchronized (queue) {
                    while (queue.isEmpty() && !made && !stopped) queue.wait();
                    if (stopped) return;
                    next = queue.poll();
                    if (next == null) break;
                    queued -= next.length;
                    queue.notifyAll();
                }
                out.write(next);
            }
            if (on() && samples > 0) out.drain();
        } catch (Throwable e) {
            synchronized (queue) {
                if (!stopped) failed = e;
                queue.notifyAll();
            }
        }
    }

    /** Is there a word in it? "…" or "***" alone is nothing to say, and the engine calls it a mistake. */
    static boolean sayable(String s) {
        return s != null && s.codePoints().anyMatch(Character::isLetterOrDigit);
    }

    /** 16-bit samples as they travel between the page and here → sound. */
    static float[] pcm16(byte[] b) {
        java.nio.ShortBuffer s = java.nio.ByteBuffer.wrap(b).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer();
        float[] out = new float[s.remaining()];
        for (int i = 0; i < out.length; i++) out[i] = s.get(i) / 32768f;
        return out;
    }

    /** One WAV file (16 bits, one channel) of bits of sound. */
    static byte[] wav(List<float[]> bits) { return wav(bits, NeuTts.RATE); }
    static byte[] wav(List<float[]> bits, int rate) {
        int n = 0;
        for (float[] b : bits) n += b.length;
        java.nio.ByteBuffer o = java.nio.ByteBuffer.allocate(44 + n * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        o.put("RIFF".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(36 + n * 2).put("WAVEfmt ".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        o.putInt(16).putShort((short) 1).putShort((short) 1).putInt(rate).putInt(rate * 2).putShort((short) 2).putShort((short) 16);
        o.put("data".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(n * 2);
        for (float[] b : bits) for (float x : b) o.putShort((short) Math.round(Math.max(-1f, Math.min(1f, x)) * 32767f));
        return o.array();
    }
}
