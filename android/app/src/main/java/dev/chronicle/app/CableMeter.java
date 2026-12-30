package dev.chronicle.app;

/**
 * The mobile data a computer on the cable used since sharing was switched on (decision 702): said once at 80 % of the
 * limit, and once at the limit – nothing passes from then on.
 */
final class CableMeter {
    interface Told {
        void data(boolean full, String session, long used, long limit);
    }

    /** The count on the phone's storage: the app can be ended without a word, and the page saves its own copy late. */
    interface Kept {
        long read(String session);

        void write(String session, long used);
    }

    private static final long EACH = 1000000;
    private final Told told;
    private final Kept kept;
    private long written = 0;
    private String session = "";
    private long used = 0, limit = 0; // bytes; limit 0 = none
    private boolean near = false, full = false;

    CableMeter(Told told, Kept kept) {
        this.told = told;
        this.kept = kept;
    }

    /** The page's word: which session, its limit, and what it had used before this relay (the app was started again). */
    void set(String session, long before, long limit) {
        long stored = kept.read(session);
        synchronized (this) {
            if (!session.equals(this.session)) {
                this.session = session;
                used = 0;
                written = 0;
            }
            used = Math.max(used, Math.max(stored, Math.max(0, before)));
            near = full = false; // said again: the page that heard it may be gone
            this.limit = Math.max(0, limit);
        }
        add(0);
    }

    /** → false: the limit is reached. */
    boolean add(long n) {
        boolean sayNear = false, sayFull = false;
        String s;
        long u, l;
        boolean save;
        synchronized (this) {
            used += n;
            if (limit > 0 && used >= limit) {
                sayFull = !full;
                near = full = true;
            } else if (limit > 0 && used * 10 >= limit * 8) {
                sayNear = !near;
                near = true;
            }
            s = session;
            u = used;
            l = limit;
            save = u - written >= EACH || sayFull;
            if (save) written = u;
        }
        if (save) kept.write(s, u);
        if (sayNear || sayFull) told.data(sayFull, s, u, l);
        return !sayFull && !full();
    }

    void save() {
        String s;
        long u;
        synchronized (this) {
            s = session;
            written = u = used;
        }
        if (u > 0) kept.write(s, u);
    }

    synchronized boolean full() {
        return full;
    }

    synchronized long used() {
        return used;
    }

    synchronized String session() {
        return session;
    }
}
