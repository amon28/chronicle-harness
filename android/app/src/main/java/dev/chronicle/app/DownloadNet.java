package dev.chronicle.app;

import android.app.AlarmManager;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.PowerManager;
import android.os.SystemClock;

import java.util.function.IntConsumer;

/**
 * The network of one model download. One that began on an unmetered network goes on over such a network only: over
 * mobile data, or a Wi-Fi marked as metered (a phone's hotspot), it goes on after a tap. One begun on a metered network
 * goes on over any.
 *
 * What is open when Android changes the network stays on the old one until Android closes it ("at some point later"); only
 * new connections use the new network. A VPN's connections stay open and go on over what is under it now, and a Wi-Fi
 * can be marked as metered while it is used: so Android says every change here, and the next read ends the connection.
 *
 * While it waits, the processor is held awake for the first minutes only. After that a network that comes, or an
 * alarm at the end of the wait, wakes it.
 */
class DownloadNet extends SplitDownload.Net {
    static final int NONE = 0, FREE = 1, METERED = 2;
    /** A router that starts again takes a minute or two. */
    static final long HOLD_MS = 2 * 60_000L;
    static final long AWAKE_MS = 6 * 3600_000L;

    private final Context ctx;
    private final IntConsumer tell;
    private volatile Boolean free; // began on an unmetered network; null: no network was there yet
    private volatile int kind = NONE;
    private volatile int waits = NOTHING;
    private String sig = "";
    private PowerManager.WakeLock wake;
    private ConnectivityManager.NetworkCallback cb;
    private AlarmManager.OnAlarmListener end;

    DownloadNet(Context ctx, IntConsumer tell) {
        this.ctx = ctx;
        this.tell = tell;
    }

    /** given: as a download it belongs to began; null: as the network is now. */
    DownloadNet begin(Boolean given) {
        free = given;
        seen(look());
        return this;
    }

    /** Asked for again by you (given: as in begin). */
    void tapped(Boolean given) {
        begin(given);
        changed();
        if (waits != NOTHING) tell.accept(waits); // the new screen does not know
    }

    Boolean unmetered() {
        return free;
    }

    private void seen(int k) {
        if (free == null && k != NONE) free = k == FREE;
        kind = k;
    }

    private boolean fits(int k) {
        return k != METERED || !Boolean.TRUE.equals(free);
    }

    @Override
    boolean allowed() {
        return fits(kind);
    }

    @Override
    boolean mayConnect() {
        int k = look();
        if (cb == null || free == null) seen(k);
        return allowed() && fits(k);
    }

    @Override
    long now() {
        return SystemClock.elapsedRealtime();
    }

    /** Its turn: listens to Android, and holds lock (null: none) while bytes come in. */
    void open(PowerManager.WakeLock lock) {
        synchronized (this) {
            wake = lock;
        }
        ConnectivityManager.NetworkCallback c = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onCapabilitiesChanged(Network n, NetworkCapabilities c) {
                news(kindOf(c), n + (c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? " ok" : ""));
            }

            @Override
            public void onLost(Network n) {
                news(NONE, "");
            }
        };
        try {
            manager().registerDefaultNetworkCallback(c);
            cb = c;
        } catch (RuntimeException e) {
            // not told of changes then: asked before each connection only
        }
    }

    void close() {
        try {
            if (cb != null) manager().unregisterNetworkCallback(cb);
        } catch (RuntimeException ignored) {
        }
        alarm(false);
        synchronized (this) {
            if (wake != null && wake.isHeld()) wake.release();
            wake = null;
        }
    }

    /** Android says what the network is now (it repeats itself: the signal, the speed). */
    void news(int k, String what) {
        synchronized (this) {
            String s = k + " " + what;
            if (s.equals(sig)) return;
            sig = s;
            seen(k);
        }
        if (k == NONE || !allowed()) return;
        if (waits != NOTHING) hold(HOLD_MS);
        changed();
    }

    @Override
    void waiting(int what) {
        int was = waits;
        if (what == was) return;
        waits = what;
        if (was == NOTHING) {
            hold(HOLD_MS);
            alarm(true);
        } else if (what == NOTHING) {
            hold(AWAKE_MS);
            alarm(false);
        }
        tell.accept(what);
    }

    /** The processor stays awake so long from now, not longer. */
    synchronized void hold(long ms) {
        if (wake != null) wake.acquire(ms);
    }

    /** Wakes the phone when the wait is over: without a sleeping phone it would end, and be said, only much later. */
    void alarm(boolean on) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (end != null) am.cancel(end);
            end = null;
            if (!on) return;
            end = () -> {
                hold(HOLD_MS);
                changed();
            };
            am.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, now() + SplitDownload.WAIT_MS + 1000, "chronicle:download-wait", end, null);
        } catch (RuntimeException ignored) {
        }
    }

    private ConnectivityManager manager() {
        return (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    int look() {
        try {
            ConnectivityManager cm = manager();
            Network n = cm.getActiveNetwork();
            return kindOf(n == null ? null : cm.getNetworkCapabilities(n));
        } catch (RuntimeException e) {
            return NONE;
        }
    }

    private int kindOf(NetworkCapabilities c) {
        if (c == null) return NONE;
        boolean vpn = c.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
        boolean notMetered = c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
        return kind(notMetered, vpn, c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR), vpn && !notMetered && freeUnder(c));
    }

    /**
     * Many VPNs are marked as metered whatever they run over (Android's default since 10). Then it counts by what is
     * under it: an unmetered Wi-Fi or cable, and no mobile data.
     */
    static int kind(boolean notMetered, boolean vpn, boolean mobile, boolean freeUnder) {
        return notMetered || (vpn && !mobile && freeUnder) ? FREE : METERED;
    }

    private boolean freeUnder(NetworkCapabilities v) {
        ConnectivityManager cm = manager();
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities c = cm.getNetworkCapabilities(n);
            if (c == null || c.hasTransport(NetworkCapabilities.TRANSPORT_VPN) || !c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) || !c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) continue;
            for (int t : new int[] { NetworkCapabilities.TRANSPORT_WIFI, NetworkCapabilities.TRANSPORT_ETHERNET }) {
                if (v.hasTransport(t) && c.hasTransport(t)) return true;
            }
        }
        return false;
    }
}
