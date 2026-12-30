package dev.chronicle.app;

/** How long the phone was kept awake for work (decision 666). The lock ends by itself: only the time up to there counts. */
final class HeldTime {
    private long from = -1, until, total;

    /** The lock was taken, or taken again: it now lasts until `end`. */
    synchronized void held(long now, long end) {
        close(now);
        from = now;
        until = end;
    }

    synchronized void let(long now) {
        close(now);
    }

    synchronized boolean on(long now) {
        return from >= 0 && now < until;
    }

    synchronized long total(long now) {
        return total + (from < 0 ? 0 : Math.max(0, Math.min(now, until) - from));
    }

    private void close(long now) {
        if (from >= 0) total += Math.max(0, Math.min(now, until) - from);
        from = -1;
    }
}
