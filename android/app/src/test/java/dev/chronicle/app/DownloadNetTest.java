package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.FakeAlarms;
import android.content.Context;
import android.content.ContextWrapper;
import android.net.FakeNetworks;
import android.net.NetworkCapabilities;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

/** Which network a model download goes on over, and how long the phone is held awake while it waits. */
public class DownloadNetTest {
    private static final int NONE = DownloadNet.NONE, FREE = DownloadNet.FREE, METERED = DownloadNet.METERED;
    private final List<String> did = new ArrayList<>();
    private int now = FREE;

    /** Android's side pretended: the network is "now", the lock and the alarm are written down. */
    private DownloadNet net() {
        return new DownloadNet(null, (what) -> did.add("says " + what)) {
            @Override
            int look() {
                return now;
            }

            @Override
            void hold(long ms) {
                did.add("awake " + ms / 60_000 + " min");
            }

            @Override
            void alarm(boolean on) {
                did.add(on ? "alarm" : "no alarm");
            }
        };
    }

    private void change(DownloadNet n, int to, String name) {
        now = to;
        n.news(to, name);
    }

    @Test
    public void begunOnWifiItDoesNotGoOnOverMobileData() {
        DownloadNet n = net().begin(null);
        assertTrue(n.allowed() && n.mayConnect());
        change(n, METERED, "mobile");
        assertFalse(n.allowed());
        assertFalse(n.mayConnect());
        change(n, NONE, "");
        assertTrue("with no network a try costs nothing", n.mayConnect());
        change(n, FREE, "wifi");
        assertTrue(n.allowed() && n.mayConnect());
        assertEquals(true, n.unmetered());
    }

    @Test
    public void askedAnewBeforeEachConnection() {
        DownloadNet n = net().begin(null);
        n.news(FREE, "wifi");
        now = METERED; // Android has not said it yet
        assertFalse(n.mayConnect());
    }

    @Test
    public void begunOnMobileDataItGoesOnThere() {
        now = METERED;
        DownloadNet n = net().begin(null);
        assertTrue(n.mayConnect());
        change(n, FREE, "wifi");
        change(n, METERED, "mobile");
        assertTrue(n.allowed() && n.mayConnect());
        assertEquals(false, n.unmetered());
    }

    @Test
    public void withNoNetworkAtTheTapTheFirstOneCounts() {
        now = NONE;
        DownloadNet n = net().begin(null);
        assertNull(n.unmetered());
        change(n, METERED, "mobile");
        assertTrue(n.mayConnect());
        now = NONE;
        n = net().begin(null);
        change(n, FREE, "wifi");
        change(n, METERED, "mobile");
        assertFalse(n.mayConnect());
    }

    @Test
    public void aModelsNextFileGoesByItsFirst() {
        now = METERED;
        assertFalse("begun on Wi-Fi, now on mobile data", net().begin(true).mayConnect());
        assertTrue(net().begin(false).mayConnect());
    }

    @Test
    public void aTapOnResumeInANewScreenTakesTheNetworkOfNow() {
        DownloadNet n = net().begin(null);
        change(n, METERED, "mobile");
        n.waiting(DownloadNet.UNMETERED);
        assertFalse(n.mayConnect());
        int seen = n.changes();
        did.clear();
        n.tapped(null);
        assertTrue(n.mayConnect());
        assertTrue("the wait ends", n.changes() > seen);
        assertEquals("the new screen is told", Arrays.asList("says 2"), did);
    }

    @Test
    public void theLockIsLetGoInALongWaitAndTakenWhenANetworkComes() {
        DownloadNet n = net().begin(null);
        n.waiting(DownloadNet.NOTHING);
        assertTrue(did.isEmpty());
        change(n, NONE, "");
        n.waiting(DownloadNet.NETWORK);
        n.waiting(DownloadNet.NETWORK); // said a few times a second
        assertEquals(Arrays.asList("awake 2 min", "alarm", "says 1"), did);
        did.clear();
        int seen = n.changes();
        change(n, METERED, "mobile"); // of no use to it: the phone may go on sleeping
        assertEquals(seen, n.changes());
        n.waiting(DownloadNet.UNMETERED);
        assertEquals(Arrays.asList("says 2"), did);
        did.clear();
        change(n, FREE, "wifi");
        assertEquals(seen + 1, n.changes());
        change(n, FREE, "wifi"); // Android repeats itself: the signal, the speed
        assertEquals(seen + 1, n.changes());
        assertEquals(Arrays.asList("awake 2 min"), did);
        did.clear();
        n.waiting(DownloadNet.NOTHING);
        assertEquals(Arrays.asList("awake 360 min", "no alarm", "says 0"), did);
    }

    @Test
    public void whatCountsAsMetered() {
        assertEquals(FREE, DownloadNet.kind(true, false, false, false)); // Wi-Fi
        assertEquals("a phone's hotspot", METERED, DownloadNet.kind(false, false, false, false));
        assertEquals(METERED, DownloadNet.kind(false, false, true, false)); // mobile data
        assertEquals("mobile data the operator does not count", FREE, DownloadNet.kind(true, false, true, false));
        assertEquals("a VPN marked as metered over Wi-Fi", FREE, DownloadNet.kind(false, true, false, true));
        assertEquals("the same over mobile data", METERED, DownloadNet.kind(false, true, true, true));
        assertEquals("the same over a hotspot", METERED, DownloadNet.kind(false, true, false, false));
    }

    // ---- the real calls to Android, with Android's side pretended (FakeNetworks, FakeAlarms)

    private final FakeNetworks android = new FakeNetworks();
    private final FakeAlarms alarms = new FakeAlarms();

    private DownloadNet onAndroid() {
        ContextWrapper ctx = new ContextWrapper(null) {
            @Override
            public Object getSystemService(String name) {
                return Context.CONNECTIVITY_SERVICE.equals(name) ? android : Context.ALARM_SERVICE.equals(name) ? alarms : null;
            }
        };
        return new DownloadNet(ctx, (what) -> did.add("says " + what)) {
            @Override
            long now() {
                return 5000;
            }

            @Override
            synchronized void hold(long ms) {
                did.add("awake " + ms / 60_000 + " min");
            }
        };
    }

    @Test
    public void whatAndroidSaysReachesARunningDownload() {
        android.set(true, FakeNetworks.wifi(false));
        DownloadNet n = onAndroid().begin(null);
        n.open(null);
        assertTrue(n.allowed() && n.mayConnect());
        android.set(true, FakeNetworks.mobile());
        assertFalse("an open connection ends", n.allowed());
        assertFalse(n.mayConnect());
        n.waiting(DownloadNet.UNMETERED);
        int seen = n.changes();
        android.set(true, FakeNetworks.wifi(true)); // someone's hotspot
        assertFalse(n.mayConnect());
        android.set(true);
        assertTrue("no network: a try costs nothing", n.mayConnect());
        assertEquals("nothing it may use has come", seen, n.changes());
        android.set(true, FakeNetworks.wifi(false));
        assertTrue(n.mayConnect());
        assertEquals("the wait ends", seen + 1, n.changes());
        android.set(false, FakeNetworks.mobile());
        assertTrue(n.allowed());
        assertFalse("not said yet, but asked", n.mayConnect());
        n.close();
        assertNull("it no longer listens", android.listener);
        assertNull(alarms.set);
    }

    @Test
    public void begunOnMobileDataAndroidsChangesDoNotStopIt() {
        android.set(true, FakeNetworks.mobile());
        DownloadNet n = onAndroid().begin(null);
        n.open(null);
        android.set(true, FakeNetworks.wifi(false));
        android.set(true, FakeNetworks.mobile());
        assertTrue(n.allowed() && n.mayConnect());
    }

    @Test
    public void aVpnCountsByWhatIsUnderIt() {
        NetworkCapabilities wifi = FakeNetworks.wifi(false), hotspot = FakeNetworks.wifi(true), mobile = FakeNetworks.mobile();
        NetworkCapabilities overWifi = FakeNetworks.vpn(NetworkCapabilities.TRANSPORT_WIFI), overMobile = FakeNetworks.vpn(NetworkCapabilities.TRANSPORT_CELLULAR);
        android.set(true, overWifi, wifi, mobile);
        DownloadNet n = onAndroid().begin(null);
        n.open(null);
        assertTrue(n.allowed() && n.mayConnect());
        assertEquals(true, n.unmetered());
        android.set(true, overMobile, mobile); // the tunnel stays, and its connections with it
        assertFalse(n.allowed());
        android.set(true, overWifi, hotspot);
        assertFalse(n.allowed());
        android.set(true, FakeNetworks.vpn(), wifi);
        assertFalse("it does not say what it runs over", n.allowed());
        android.set(true, overWifi, mobile, wifi);
        assertTrue(n.allowed() && n.mayConnect());
    }

    @Test
    public void oneAlarmWakesThePhoneAtTheEndOfAWait() {
        android.set(true, FakeNetworks.wifi(false));
        DownloadNet n = onAndroid().begin(null);
        n.open(null);
        android.set(true);
        n.waiting(DownloadNet.NETWORK);
        assertEquals(5000 + SplitDownload.WAIT_MS + 1000, alarms.at);
        did.clear();
        int seen = n.changes();
        alarms.set.onAlarm();
        assertEquals("tries once more", seen + 1, n.changes());
        assertEquals(Arrays.asList("awake 2 min"), did);
        n.waiting(DownloadNet.NOTHING);
        assertNull(alarms.set);
    }
}
