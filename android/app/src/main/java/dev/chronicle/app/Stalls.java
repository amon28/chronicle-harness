package dev.chronicle.app;

/**
 * Did the app stand still while a reply was running? (decision 579) A thread looks at the clock every second while the
 * keep-alive service runs. When it comes late, nothing of the app ran meanwhile: the phone slept (Android's uptime clock
 * stood still too), or the phone's own battery manager froze the app (that clock went on).
 */
final class Stalls {
    static final long LATE_MS = 8000;

    private long elapsed = -1, uptime;
    private long frozenMs, asleepMs, lastAt;

    /** elapsed: time since the phone started. uptime: the same without deep sleep. wall: the time of day. */
    synchronized void tick(long nowElapsed, long nowUptime, long wall) {
        if (elapsed >= 0 && nowElapsed - elapsed >= LATE_MS) {
            long slept = Math.max(0, (nowElapsed - elapsed) - (nowUptime - uptime));
            long frozen = nowElapsed - elapsed - slept;
            asleepMs += slept;
            if (frozen >= LATE_MS) frozenMs += frozen;
            lastAt = wall;
        }
        elapsed = nowElapsed;
        uptime = nowUptime;
    }

    /** A new run of the service: the time between two runs is no standstill. */
    synchronized void rest() {
        elapsed = -1;
    }

    synchronized long[] read() {
        return new long[] { frozenMs, asleepMs, lastAt };
    }
}
