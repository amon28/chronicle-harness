package dev.chronicle.app;

/**
 * When Chronicle is locked (decision 610): the deciding part of the app lock, without any Android in it.
 *
 * It locks when the app starts, and again when it was away (none of its screens visible) for the chosen time. A locked
 * chat on the screen locks the app the same way, also with the app lock off: whoever picks the phone up later must not
 * find the chat still open. Times are the phone's running clock (elapsedRealtime), which nobody can set back.
 */
final class LockRule {
    /** The times offered: at once, 1, 5 and 15 minutes. */
    static final long[] AFTER = { 0, 60_000, 300_000, 900_000 };
    static final long AFTER_DEFAULT = 60_000;

    private boolean on; // the app lock is switched on
    private long afterMs = AFTER_DEFAULT;
    private boolean chatOpen; // a locked chat is on the screen
    private boolean locked;
    private long awaySince = -1;
    private long passedAt = -1;

    static long after(long ms) {
        for (long a : AFTER) if (a == ms) return ms;
        return AFTER_DEFAULT;
    }

    /** The app starts: locked from the first moment when the lock is on. */
    synchronized void start(boolean on, long afterMs) {
        this.on = on;
        this.afterMs = after(afterMs);
        locked = on;
    }

    /** Changed in Settings, by someone who has just passed the prompt: it does not lock under their hands. */
    synchronized void set(boolean on, long afterMs) {
        this.on = on;
        this.afterMs = after(afterMs);
    }

    synchronized boolean on() {
        return on;
    }

    synchronized long afterMs() {
        return afterMs;
    }

    /** A locked chat came on the screen, or left it. */
    synchronized void chat(boolean open) {
        chatOpen = open;
        if (!open && !on) locked = false; // what it protected is no longer there
    }

    synchronized boolean chatOpen() {
        return chatOpen;
    }

    /** The last of the app's screens is gone. */
    synchronized void away(long now) {
        if (awaySince < 0) awaySince = now;
        if (due(now)) locked = true;
    }

    /** One of its screens comes back: decided before anything is drawn. */
    synchronized void back(long now) {
        if (due(now)) locked = true;
        awaySince = -1;
    }

    // Android's own PIN screen covers the app and so counts as being away: passing it there must not lock again at once
    private static final long RETURNING = 5000;

    private boolean due(long now) {
        if (!(on || chatOpen) || awaySince < 0) return false;
        return now - awaySince >= afterMs && !(passedAt >= awaySince && now - passedAt < RETURNING);
    }

    synchronized boolean locked(long now) {
        return locked || due(now);
    }

    /** The prompt was passed. */
    synchronized void passed(long now) {
        locked = false;
        passedAt = now;
    }

    /** The phone no longer has a screen lock: there is nothing to ask for, and nobody is kept out of their own chats. */
    synchronized void open() {
        locked = false;
    }

    /** Was the prompt passed within this time? One tap that needs it twice (the app, then a locked chat) asks once. */
    synchronized boolean justPassed(long now, long within) {
        return passedAt >= 0 && now - passedAt <= within;
    }
}
