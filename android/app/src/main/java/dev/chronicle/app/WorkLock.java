package dev.chronicle.app;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.PowerManager;
import android.os.SystemClock;

/**
 * Keeps the processor awake while an agent works with the screen off (decision 666). GenerationService keeps Android from
 * closing the app; the phone may sleep all the same, and the work with it. The page says what is work (src/awake.js), once
 * a minute. The lock ends by itself soon after the last time, so a page that is gone cannot hold it.
 */
final class WorkLock {
    static final long HOLD_MS = 4 * 60_000L;
    static final int LOW = 15; // percent; plugged in it does not matter

    private static final HeldTime time = new HeldTime();
    private static PowerManager.WakeLock lock;
    static volatile boolean low = false;

    static boolean tooLow(int level, int scale, boolean plugged) {
        return !plugged && level >= 0 && scale > 0 && level * 100 / scale <= LOW;
    }

    private static boolean tooLow(Context ctx) {
        try {
            Intent b = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            return b != null && tooLow(b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), b.getIntExtra(BatteryManager.EXTRA_SCALE, 100), b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0);
        } catch (Exception e) {
            return false;
        }
    }

    /** → is it held now? */
    static synchronized boolean set(Context ctx, boolean on) {
        low = on && tooLow(ctx);
        long now = SystemClock.elapsedRealtime();
        try {
            if (on && !low) {
                if (lock == null) {
                    PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                    lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "chronicle:work");
                    lock.setReferenceCounted(false);
                }
                lock.acquire(HOLD_MS);
                time.held(now, now + HOLD_MS);
                return true;
            }
            if (lock != null && lock.isHeld()) lock.release();
        } catch (Exception e) {
            // no lock then: the work goes on as it did without
        }
        time.let(now);
        return false;
    }

    static boolean on() {
        return time.on(SystemClock.elapsedRealtime());
    }

    static long heldMs() {
        return time.total(SystemClock.elapsedRealtime());
    }
}
