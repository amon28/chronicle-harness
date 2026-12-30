package dev.chronicle.app;

import java.util.HashMap;
import java.util.Map;

/**
 * When a hidden page of the assistant's browser may rest. A WebView nobody paused counts as visible for Chromium, so its
 * timers went on at full speed until the browser was closed, 10 minutes after the last action. Resting = WebView.onPause:
 * the page stays as it is and its scripts still run, but timers are looked at about once a second.
 * One per browser (all its tabs rest and wake together: a sign-in popup and the page that opened it talk to each other).
 * No Android in here, so the rules are tested on their own. Everything runs on the UI thread.
 */
final class BrowserRest {
    /** What the rules need from the browser. */
    interface Page {
        long now();

        void later(Runnable r, long ms);

        /** The browser was closed: nothing to look after any more. */
        boolean gone();

        /** On the user's screen (watching, or handed over). */
        boolean shown();

        /** An open is waiting for its answer, or a tab still loads. */
        boolean loading();

        /** Something on this phone plays sound: it may be this page, which Android cannot tell. */
        boolean sound();

        /** Pause (true) or wake every tab. */
        void pause(boolean on);
    }

    /** Longer than any wait of the browser tool that does not touch the page (wait_ms: 15 s), and than most thinking between two actions. */
    static final long GRACE_MS = 30_000;
    /** A page that never finishes loading (an advert that hangs) is not waited for longer than this. */
    static final long LOADING_MS = 60_000;
    /** Sound stopped: the next song may be about to start. */
    static final long SOUND_MS = 60_000;
    /** A question the page never answers (it went on to another document) keeps it awake no longer than this. */
    static final long WORK_MS = 60_000;
    static final long LOOK_MS = 10_000;

    static final long FAST_MS = 1000;
    static final long FAST_FRAME = 32, SLOW_FRAME = 100;

    private final Page page;
    private boolean on;
    private boolean resting, looking;
    private long usedAt, soundAt = -1;
    private final Map<Object, Long> work = new HashMap<>(); // what the page is busy with for us → until when at most

    BrowserRest(Page page, boolean on) {
        this.page = page;
        this.on = on;
        usedAt = page.now();
    }

    boolean resting() {
        return resting;
    }

    /** The switch in Settings. Off: the page is awake and stays so, as before. */
    void set(boolean yes) {
        on = yes;
        if (on) used();
        else wake();
    }

    /** The page is about to be used or shown: awake now, and for a while after. */
    void used() {
        wake();
        usedAt = page.now();
        look(GRACE_MS);
    }

    /** The page works on something we wait for (a script's answer, a PDF). */
    void busy(Object what) {
        if (on) work.put(what, page.now() + WORK_MS);
    }

    void done(Object what) {
        if (work.remove(what) != null) usedAt = page.now();
    }

    /** How long until the hidden page is drawn again: often right after an action or a question, then less. */
    long frame() {
        return slow() ? SLOW_FRAME : FAST_FRAME;
    }

    boolean slow() {
        return on && page.now() - usedAt >= FAST_MS;
    }

    private void wake() {
        if (!resting) return;
        resting = false;
        page.pause(false);
    }

    private void look(long ms) {
        if (!on || looking) return;
        looking = true;
        page.later(this::check, ms);
    }

    private void check() {
        looking = false;
        if (!on || resting || page.gone()) return;
        long wait = left();
        if (wait > 0) {
            look(wait);
            return;
        }
        resting = true;
        page.pause(true);
    }

    /** How long to wait before looking again; 0 = it may rest now. */
    private long left() {
        long now = page.now(), idle = now - usedAt;
        if (page.shown()) return LOOK_MS;
        if (idle < GRACE_MS) return GRACE_MS - idle;
        work.values().removeIf(until -> until <= now);
        if (!work.isEmpty()) return LOOK_MS;
        if (idle < LOADING_MS && page.loading()) return LOOK_MS;
        if (page.sound()) soundAt = now;
        if (soundAt >= 0 && now - soundAt < SOUND_MS) return LOOK_MS;
        return 0;
    }
}
