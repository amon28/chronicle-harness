package dev.chronicle.app;

import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * KeepLoaded on the phone: its memory, clock and alarm, and what the page chose (the speed switch "keep-in-background" and
 * "Keep a model loaded after its reply"), kept here for a start of the app. The alarm comes to a receiver of the
 * manifest: Android thaws a frozen app for that at once – a listener's alarm is dropped with the freeze.
 */
public class KeepLoadedReceiver extends BroadcastReceiver {
    private static final Map<KeepLoaded, Executor> all = new ConcurrentHashMap<>(); // and the thread its engine works on

    static KeepLoaded.Phone onPc; // for tests: there is no Android under them

    /** id: another one for each engine. */
    static KeepLoaded watch(Context any, int id, KeepLoaded.Engine engine, Executor worker) {
        KeepLoaded[] k = new KeepLoaded[1];
        k[0] = new KeepLoaded(onPc != null ? onPc : new OnPhone(any.getApplicationContext(), id, () -> k[0].tick()), engine);
        all.put(k[0], worker);
        return k[0];
    }

    static void end(KeepLoaded k) {
        k.back();
        all.remove(k);
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("keep-loaded", Context.MODE_PRIVATE);
    }

    /** What the page says; null: not said, as it was. */
    static void choose(Context c, Boolean on, Integer minutes) {
        SharedPreferences.Editor e = prefs(c).edit();
        if (on != null) e.putString("on", on ? "1" : "0");
        if (minutes != null) e.putString("minutes", String.valueOf(minutes));
        e.apply();
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        if (all.isEmpty()) return; // Android closed the app meanwhile: started only for this, there is no model
        for (KeepLoaded k : all.keySet()) k.look();
        // frozen again a few seconds after this broadcast: it stays open until the memory is given back (as WakeReceiver)
        final PendingResult pending = goAsync();
        final AtomicBoolean over = new AtomicBoolean(false);
        final Runnable done = () -> {
            if (over.compareAndSet(false, true)) pending.finish();
        };
        new Handler(Looper.getMainLooper()).postDelayed(done, 8000);
        final AtomicInteger left = new AtomicInteger(all.size());
        for (Executor w : all.values()) {
            try {
                w.execute(() -> {
                    if (left.decrementAndGet() == 0) done.run();
                });
            } catch (RejectedExecutionException ignored) {
                // the page is closing: the 8 seconds end it
            }
        }
    }

    private static KeepLoaded.Memory memory(Context c) {
        ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return new KeepLoaded.Memory(0, 0, 0, true); // not known: as if short
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        return new KeepLoaded.Memory(mi.availMem, mi.threshold, mi.totalMem, mi.lowMemory);
    }

    private static final class OnPhone implements KeepLoaded.Phone {
        private final Context c;
        private final int id;
        private final Runnable look;
        private final Handler main = new Handler(Looper.getMainLooper());

        OnPhone(Context c, int id, Runnable look) {
            this.c = c;
            this.id = id;
            this.look = look;
        }

        @Override
        public boolean on() {
            return !"0".equals(prefs(c).getString("on", null)); // never touched: on, as in src/keeploaded.js
        }

        @Override
        public int minutes() {
            try {
                return Integer.parseInt(prefs(c).getString("minutes", "0"));
            } catch (NumberFormatException e) {
                return 0;
            }
        }

        @Override
        public int sdk() {
            return Build.VERSION.SDK_INT;
        }

        @Override
        public long now() {
            return SystemClock.elapsedRealtime();
        }

        @Override
        public KeepLoaded.Memory memory() {
            return KeepLoadedReceiver.memory(c);
        }

        @Override
        public void lookIn(long ms) {
            main.removeCallbacks(look);
            if (ms >= 0) main.postDelayed(look, ms);
        }

        @Override
        public void wakeAt(long at) {
            AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = PendingIntent.getBroadcast(c, 4720 + id, new Intent(c, KeepLoadedReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            am.cancel(pi);
            if (at == 0) return;
            try {
                if (SchedulerPlugin.canExact(c)) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi);
                else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi);
            } catch (RuntimeException ignored) {
                // no alarm from this phone: the look that comes when the app is thawed ends it
            }
        }
    }
}
