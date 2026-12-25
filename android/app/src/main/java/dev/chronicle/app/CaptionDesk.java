package dev.chronicle.app;

import java.util.ArrayDeque;

/**
 * Live captions (decision 653): what the writer does next. One piece is written at a time, and a phone needs about a
 * second for it, so the order decides how late a line is. A finished piece goes before any draft, and a draft that is
 * being written then is dropped. When somebody falls silent, the sound so far is what the finished piece will be, to the
 * sample (CaptionCutter.ending): it is written at once, and the line is there when the pause has proved long enough.
 *
 * No thread of its own and no lock: the service calls it under its own.
 */
class CaptionDesk {
    /** Something to write. said: it was written already, as a draft of the same sound. */
    static class Job {
        final CaptionCutter.Piece piece;
        final boolean whole;
        final String[] said;

        Job(CaptionCutter.Piece piece, boolean whole, String[] said) {
            this.piece = piece;
            this.whole = whole;
            this.said = said;
        }
    }

    private final double mostBehind;
    private final ArrayDeque<CaptionCutter.Piece> queue = new ArrayDeque<>();
    private CaptionCutter.Piece draft = null; // waits
    private CaptionCutter.Piece writing = null; // a draft, being written now
    private CaptionCutter.Piece done = null; // the last draft that was written, and its words
    private String[] doneSaid = null;
    int skipped = 0;

    CaptionDesk(double mostBehind) {
        this.mostBehind = mostBehind;
    }

    static boolean same(CaptionCutter.Piece a, CaptionCutter.Piece b) {
        return a != null && b != null && a.start == b.start && a.pcm.length == b.pcm.length;
    }

    /** A finished piece. → is the draft being written in its way */
    boolean whole(CaptionCutter.Piece p) {
        queue.add(p);
        draft = null; // an older look at the same words
        double s = 0;
        for (CaptionCutter.Piece q : queue) s += q.seconds();
        while (s > mostBehind && queue.size() > 1) {
            s -= queue.poll().seconds();
            skipped++;
        }
        return writing != null && !same(writing, p);
    }

    /** Somebody fell silent: probably the finished piece. → is the draft being written in its way */
    boolean ending(CaptionCutter.Piece p) {
        if (!queue.isEmpty()) return false;
        draft = p;
        return writing != null;
    }

    /** A look at what is being said now. */
    void look(CaptionCutter.Piece p) {
        draft = queue.isEmpty() ? p : null;
    }

    /** What to write now, or null. */
    Job next() {
        CaptionCutter.Piece p = queue.poll();
        if (p != null) return new Job(p, true, same(p, done) ? doneSaid : null);
        p = draft;
        draft = null;
        writing = p;
        return p == null ? null : new Job(p, false, null);
    }

    /** The draft from next() was written; said: null when it was dropped. → is it still news */
    boolean drafted(CaptionCutter.Piece p, String[] said) {
        writing = null;
        if (said == null) return false;
        done = p;
        doneSaid = said;
        return queue.isEmpty();
    }

    boolean empty() {
        return queue.isEmpty() && draft == null;
    }

    void clear() {
        queue.clear();
        draft = done = null;
        doneSaid = null;
    }
}
