package dev.chronicle.app;

/**
 * What the quick-settings tile "Share internet over the cable" (decision 701) shows, and a tap that waits for the app. Kept in
 * this process only: a tap must not come in as a link or an Intent, which any other app or web page could send.
 */
final class CableTile {
    enum Look { ON, OFF, NOBODY, STARTING }

    static final long WAIT_MS = 60000;

    /** What the page said last: is it shared, and does a computer answer on the cable? told: a page is there that says so. */
    static volatile boolean told = false, on = false, computer = false;
    /** The page did not answer the last question: it may be asleep, so what it said is old. */
    static volatile boolean silent = false;
    /** A tap waits for Android's protection. */
    static volatile boolean starting = false;
    /** Counts what the page says, so that a tap can see whether it was answered. */
    static volatile int words = 0;
    private static long wantedAt = 0;
    private static boolean wanted = false;

    private CableTile() {}

    static void say(boolean isOn, boolean hasComputer) {
        on = isOn;
        computer = hasComputer;
        told = true;
        silent = false;
        words++;
    }

    /** The page is gone, and its relay with it. */
    static void gone() {
        told = on = computer = silent = false;
    }

    /** cable: Android says a computer is on the cable. Without a page nobody knows whether pc-files answers there: a tap opens the app, which looks. */
    static Look look(boolean cable) {
        if (!cable) return Look.NOBODY;
        if (told && on) return Look.ON;
        if (starting) return Look.STARTING;
        return !told || silent || computer ? Look.OFF : Look.NOBODY;
    }

    /** A tap that switches on, for a page that is not there yet. */
    static synchronized void want(long now) {
        wanted = true;
        wantedAt = now;
    }

    /** Once, and not when it is long ago. */
    static synchronized boolean take(long now) {
        boolean w = wanted && now - wantedAt >= 0 && now - wantedAt < WAIT_MS;
        wanted = false;
        return w;
    }
}
