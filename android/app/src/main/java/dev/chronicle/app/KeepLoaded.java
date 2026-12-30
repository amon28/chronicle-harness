package dev.chronicle.app;

import java.util.Locale;

/**
 * How long a text model stays in memory after the app was left (decision 684; one of these for each text engine). Android
 * says "you are in the background" whenever the app joins its list of closed-up apps, short of memory or not; the model
 * went each time and was loaded again on the way back. Now it stays while memory is fine, and goes when memory is low or
 * after 10 minutes.
 *
 * About 10 seconds after that signal Android freezes the app: nothing of it runs then. So:
 * - from the signal to the freeze, more memory has to be free than while the app can go on looking (roomy). Android sends
 *   the signal again before each freeze, so a thaw – you come back, the alarm, a scheduled task – ends that;
 * - otherwise, while a notification of ours keeps the app running, it looks every 5 seconds;
 * - between the requests of one piece of work (a reply, its title, an agent's next step) the model is not let go for our
 *   own limits, only when Android itself calls the memory short, 5 seconds after a request;
 * - an alarm ends the 10 minutes: it thaws the app. In between a frozen app cannot let go of anything – when memory runs
 *   out then, Android closes the whole app.
 */
final class KeepLoaded {
    static final long MAX_MS = 10 * 60000L;
    static final long LOOK_MS = 5000;
    static final long FREEZE_MS = 10000; // from the signal to the freeze
    static final long WORK_MS = 30000; // so soon after a request the next one may follow
    private static final long MB = 1L << 20, GB = 1L << 30;
    // ComponentCallbacks2's levels
    private static final int RUNNING_LOW = 10, UI_HIDDEN = 20, BACKGROUND = 40;

    /** What ActivityManager says of the phone's memory, in bytes; low: it calls it short itself. */
    static final class Memory {
        final long free, threshold, total;
        final boolean low;

        Memory(long free, long threshold, long total, boolean low) {
            this.free = free;
            this.threshold = threshold;
            this.total = total;
            this.low = low;
        }
    }

    interface Phone {
        /** The switch; never touched: on. */
        boolean on();

        /** "Keep a model loaded after its reply", in minutes; 0: no limit of its own. */
        int minutes();

        int sdk();

        /** Milliseconds, the phone's sleep counted. */
        long now();

        Memory memory();

        /** tick() once, so long from now; the one asked for before is forgotten. Below 0: not at all. */
        void lookIn(long ms);

        /** look() at this time, also when frozen or asleep; the one asked for before is forgotten. 0: not at all. */
        void wakeAt(long at);
    }

    interface Engine {
        /** The bytes of the files of the model in memory, 0 for none. */
        long size();

        boolean busy();

        /** Let the model go when its turn comes – if due() still says so then. */
        void letGo();

        /** It stays although the app is about to be frozen. */
        void kept(long free);
    }

    private final Phone phone;
    private final Engine engine;
    private boolean away; // the app is not on the screen
    private boolean signalled; // Android gave its signal, at signalAt
    private boolean stays; // and that the model stays is not said yet
    private long leftAt, usedAt, signalAt, lookAt, alarm;

    KeepLoaded(Phone phone, Engine engine) {
        this.phone = phone;
        this.engine = engine;
    }

    synchronized void left() {
        if (away || !phone.on()) return;
        away = true;
        leftAt = phone.now();
        look();
    }

    synchronized void back() {
        away = signalled = stays = false;
        rest();
    }

    /** The model was loaded, or has answered. */
    synchronized void used() {
        usedAt = phone.now();
        signalled = stays = false; // it did not come to the freeze, or the app was thawed for this
        if (away && engine.size() > 0) {
            arm(); // now: it may be frozen before the look
            next(LOOK_MS);
        } else rest();
    }

    /** Android's onTrimMemory. → why the model has to go now, or null */
    synchronized String trim(int level) {
        String asked = "Android asked for memory while the app was in the background (level " + level + ")";
        if (!phone.on()) return level >= BACKGROUND ? asked : null; // as before
        // since Android 14 BACKGROUND says only where the app is; before, it and all above came when memory was short
        if (level > BACKGROUND || (level == BACKGROUND && phone.sdk() < 34)) return asked;
        // the phone is short (before Android 14), or this app is near its own limit (newer than 17)
        if (level >= RUNNING_LOW && level < UI_HIDDEN) return away ? asked : null;
        if (level < BACKGROUND) return null;
        left();
        signalled = stays = true;
        signalAt = phone.now();
        if (signalAt - usedAt < WORK_MS && engine.size() > 0 && !engine.busy()) next(LOOK_MS); // the title may be next
        else look();
        return null;
    }

    /** The time asked for with lookIn is over. */
    synchronized void tick() {
        // late: the app was frozen or the phone asleep. When you come back, back() is next, and the model is wanted
        if (away && phone.now() - lookAt > 2000) next(1000);
        else look();
    }

    /** Looks now, and says when to look next. */
    synchronized void look() {
        if (!away || engine.size() == 0 || engine.busy()) { // busy: used() comes after it
            rest();
            return;
        }
        if (due() != null) {
            rest();
            engine.letGo();
            return;
        }
        if (stays) {
            stays = false;
            engine.kept(phone.memory().free);
        }
        next(Math.max(1, Math.min(LOOK_MS, arm() - phone.now())));
    }

    /** Why the idle model has to go now, or null. */
    synchronized String due() {
        if (!away || !phone.on() || engine.size() == 0 || engine.busy()) return null;
        Memory m = phone.memory();
        long now = phone.now();
        boolean freezing = signalled && now - signalAt < FREEZE_MS;
        if (m.low || (now - usedAt >= WORK_MS && m.free < m.threshold + GB / 2))
            return String.format(Locale.ROOT, "memory was low in the background (%.1f GB free)", m.free / (double) GB);
        long room = m.threshold + roomy(engine.size());
        if (freezing && m.free < room)
            return String.format(Locale.ROOT, "too little room to stay loaded in the background (%.2f GB free, %.2f GB needed)", m.free / (double) GB, room / (double) GB);
        if (freezing && tooBig(m.total)) return "Android " + (phone.sdk() - 20) + " allows an app less memory in the background than this model needs";
        int minutes = phone.minutes();
        if (minutes > 0 && now >= usedAt + minutes * 60000L) return "not used for " + minutes + " min (Keep a model loaded after its reply)";
        return now >= end() ? "not used for 10 min in the background" : null;
    }

    /** Free beside a model that is about to be frozen: room for one more big app, more for a bigger model. */
    static long roomy(long size) {
        return Math.max(GB * 3 / 2, size / 2);
    }

    /**
     * Android 17 limits the memory of an app that is not on the screen (source.android.com, Memory Limiter: the "not
     * visible" column, by the phone's memory in MiB) and may close it above that. 1 GB of it is the rest of the app.
     */
    private boolean tooBig(long total) {
        if (phone.sdk() < 37) return false;
        long mb = total / MB;
        long limit = mb < 3200 || mb >= 18432 ? Long.MAX_VALUE : mb < 4800 ? GB : mb < 6800 ? 2 * GB : mb < 9216 ? 3 * GB : mb < 14336 ? 4 * GB : 5 * GB;
        return engine.size() > limit - GB;
    }

    private long end() {
        long end = Math.max(leftAt, usedAt) + MAX_MS;
        int minutes = phone.minutes();
        return minutes > 0 ? Math.min(end, usedAt + minutes * 60000L) : end;
    }

    /** The alarm for the end of its time. → when that is */
    private long arm() {
        long end = end();
        if (end != alarm) phone.wakeAt(alarm = end);
        return end;
    }

    private void next(long ms) {
        lookAt = phone.now() + ms;
        phone.lookIn(ms);
    }

    private void rest() {
        phone.lookIn(-1);
        if (alarm != 0) phone.wakeAt(alarm = 0);
    }
}
