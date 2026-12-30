package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.net.FakeNetworks;
import android.net.NetworkCapabilities;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;
import org.junit.After;
import org.junit.Test;

/** Decisions 701 and 702: the mobile data a computer on the cable uses, its limit, and what the quick-settings tile shows. */
public class CableDataTest {
    private static final String KEY = "a-secret-of-24-letters-x";
    private final List<String> said = new CopyOnWriteArrayList<>();
    private volatile ServerSocket site;
    private final CableRelay relay = new CableRelay(new CableRelay.Page() {
        @Override
        public void ended(String why) {
            said.add("ended");
        }

        @Override
        public void data(boolean full, String session, long used, long limit) {
            said.add((full ? "full " : "near ") + session);
        }
    }, (h) -> new InetAddress[] { InetAddress.getByName("93.184.216.34") }, (to, port, ms) -> new Socket(InetAddress.getByName("127.0.0.1"), site.getLocalPort()), 5000);

    @After
    public void off() throws IOException {
        relay.stop();
        if (site != null) site.close();
        CableTile.gone();
    }

    private static final class Kept implements CableMeter.Kept {
        String session = "";
        long used = 0;

        @Override
        public long read(String s) {
            return s.equals(session) ? used : 0;
        }

        @Override
        public void write(String s, long u) {
            session = s;
            used = u;
        }
    }

    // ---- the count

    @Test
    public void theCountIsOnThePhoneWhenTheAppIsEndedWithoutAWord() {
        Kept k = new Kept();
        CableMeter m = new CableMeter((full, s, used, limit) -> {}, k);
        m.set("a", 0, 500000000);
        for (int i = 0; i < 80; i++) m.add(999999);
        assertTrue("kept " + k.used, k.used > 78000000);
        CableMeter next = new CableMeter((full, s, used, limit) -> {}, k); // the page knew only 37 MB of it
        next.set("a", 37000000, 500000000);
        assertEquals(k.used, next.used());
        next.set("b", 0, 500000000); // switched on again
        assertEquals(0, next.used());
    }

    @Test
    public void saidOnceAt80PercentAndOnceAtTheLimit() {
        List<String> told = new ArrayList<>();
        CableMeter m = new CableMeter((full, s, used, limit) -> told.add((full ? "full " : "near ") + used + "/" + limit), new Kept());
        m.set("a", 0, 1000);
        assertTrue(m.add(799));
        assertEquals(Collections.emptyList(), told);
        assertTrue(m.add(1));
        assertTrue(m.add(100));
        assertEquals(Collections.singletonList("near 800/1000"), told);
        assertFalse(m.add(100));
        assertFalse(m.add(5));
        assertEquals(java.util.Arrays.asList("near 800/1000", "full 1000/1000"), told);
    }

    @Test
    public void noLimitNeverEnds() {
        CableMeter m = new CableMeter((full, s, used, limit) -> { throw new AssertionError(); }, new Kept());
        m.set("a", 0, 0);
        assertTrue(m.add(1L << 40));
        assertEquals(1L << 40, m.used());
    }

    @Test
    public void anotherLimitIsLookedAtAnewAndAnotherSessionStartsAtNothing() {
        List<String> told = new ArrayList<>();
        CableMeter m = new CableMeter((full, s, used, limit) -> told.add((full ? "full " : "near ") + s + " " + used), new Kept());
        m.set("a", 900, 1000); // the app was started again: what it had used counts
        assertEquals(Collections.singletonList("near a 900"), told);
        m.set("a", 0, 1000); // the page's older number does not take away
        assertEquals(900, m.used());
        assertEquals("another page: it may not have heard it", 2, told.size());
        m.set("a", 0, 2000);
        assertFalse(m.full());
        assertEquals(2, told.size());
        m.set("a", 0, 500); // lower than what is used: at once
        assertTrue(m.full());
        assertEquals("full a 900", told.get(2));
        m.set("a", 0, 500);
        assertEquals("full a 900", told.get(3));
        m.set("b", 0, 500);
        assertFalse(m.full());
        assertEquals(0, m.used());
    }

    // ---- which network

    @Test
    public void onlyMobileDataCounts() {
        FakeNetworks n = new FakeNetworks();
        n.set(false, FakeNetworks.mobile());
        assertTrue(CableWay.of(n, null).getAsBoolean());
        n.set(false, FakeNetworks.wifi(true)); // another phone's hotspot is Wi-Fi too
        assertFalse(CableWay.of(n, null).getAsBoolean());
        n.set(false);
        assertFalse(CableWay.of(n, null).getAsBoolean());
        n.set(false, FakeNetworks.vpn(NetworkCapabilities.TRANSPORT_CELLULAR));
        assertTrue(CableWay.of(n, null).getAsBoolean());
        n.set(false, FakeNetworks.vpn(NetworkCapabilities.TRANSPORT_WIFI));
        assertFalse(CableWay.of(n, null).getAsBoolean());
        // a VPN that does not say what it runs over
        n.set(false, FakeNetworks.vpn(), FakeNetworks.mobile());
        assertTrue(CableWay.of(n, null).getAsBoolean());
        n.set(false, FakeNetworks.vpn(), FakeNetworks.mobile(), FakeNetworks.wifi(false));
        assertFalse(CableWay.of(n, null).getAsBoolean());
    }

    @Test
    public void theConnectionsOwnAddressSaysItsNetwork() throws Exception {
        // a VPN that takes only its own addresses (Tailscale): the site is reached over mobile data, though the VPN is the default
        FakeNetworks n = new FakeNetworks();
        InetAddress cell = InetAddress.getByName("10.9.8.7");
        n.set(false, FakeNetworks.vpn(NetworkCapabilities.TRANSPORT_WIFI), FakeNetworks.mobile());
        n.address(1, cell);
        BooleanSupplier w = CableWay.of(n, cell);
        assertTrue(w.getAsBoolean());
        n.set(false, FakeNetworks.wifi(false));
        Thread.sleep(2100);
        assertTrue("it stays on the network it was made on", w.getAsBoolean());
    }

    @Test
    public void aConnectionStaysWhatItWasMadeOnButOneInAVpnMoves() throws Exception {
        FakeNetworks n = new FakeNetworks();
        n.set(false, FakeNetworks.wifi(false));
        BooleanSupplier wifi = CableWay.of(n, null);
        n.set(false, FakeNetworks.vpn(NetworkCapabilities.TRANSPORT_WIFI));
        BooleanSupplier vpn = CableWay.of(n, null);
        n.set(false, FakeNetworks.vpn(NetworkCapabilities.TRANSPORT_CELLULAR));
        Thread.sleep(2100);
        assertFalse(wifi.getAsBoolean());
        assertTrue(vpn.getAsBoolean());
    }

    // ---- the relay at the limit

    /** A site that sends without an end. */
    private void endless() throws IOException {
        site = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
        ServerSocket s = site;
        Thread t = new Thread(() -> {
            while (!s.isClosed()) {
                try (Socket c = s.accept()) {
                    byte[] b = new byte[8192];
                    for (;;) c.getOutputStream().write(b);
                } catch (IOException ignored) {
                }
            }
        });
        t.setDaemon(true);
        t.start();
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int x; (x = in.read()) >= 0 && x != '\n'; ) b.write(x);
        return b.toString("ISO-8859-1");
    }

    private Socket ask(String request) throws Exception {
        Socket s = new Socket(InetAddress.getByName("127.0.0.1"), relay.start(Collections.singletonList(KEY)));
        s.setSoTimeout(8000);
        String theirs = line(s.getInputStream()).substring(18), mine = CableRelay.nonce();
        s.getOutputStream().write((mine + " " + CableRelay.mac(KEY, "relay computer 1", theirs, mine, String.valueOf(s.getPort())) + "\n" + request).getBytes(StandardCharsets.ISO_8859_1));
        s.getOutputStream().flush();
        assertTrue(line(s.getInputStream()).startsWith("OK "));
        return s;
    }

    /** → how much came, until the end, or `most`. */
    private static long read(Socket s, long most) {
        long got = 0;
        byte[] b = new byte[8192];
        try {
            for (int n; got < most && (n = s.getInputStream().read(b)) >= 0; ) got += n;
        } catch (IOException ignored) {
        }
        return got;
    }

    @Test
    public void atTheLimitNothingPassesAndTheComputerStillFindsTheRelay() throws Exception {
        endless();
        relay.way = (s) -> () -> true;
        relay.meter.set("s1", 0, 1000000);
        try (Socket a = ask("CONNECT big.example:443 HTTP/1.1\r\n\r\n"); Socket b = ask("CONNECT other.example:443 HTTP/1.1\r\n\r\n")) {
            read(b, 1000);
            long got = read(a, 50000000);
            assertTrue("came: " + got, got < 1100000);
            read(b, 50000000); // the other connection ends too
        }
        assertEquals(java.util.Arrays.asList("near s1", "full s1"), said);
        assertTrue("used " + relay.meter.used(), relay.meter.used() < 1000000 + 4 * 32768);
        assertTrue(relay.running()); // the page tells the computer first
        try (Socket s = ask("CONNECT more.example:443 HTTP/1.1\r\n\r\n")) {
            assertTrue(line(s.getInputStream()).startsWith("HTTP/1.1 503"));
        }
        relay.meter.set("s2", 0, 1000000); // switched on again: a new count
        try (Socket s = ask("CONNECT more.example:443 HTTP/1.1\r\n\r\n")) {
            assertTrue(line(s.getInputStream()).startsWith("HTTP/1.1 200"));
        }
    }

    @Test
    public void wifiIsNotCountedAndNotStopped() throws Exception {
        endless();
        relay.way = (s) -> () -> false;
        relay.meter.set("s1", 0, 100000);
        try (Socket a = ask("CONNECT big.example:443 HTTP/1.1\r\n\r\n")) {
            assertTrue(read(a, 3000000) >= 3000000);
        }
        assertEquals(0, relay.meter.used());
        assertTrue(relay.bytes.get() >= 3000000);
        assertEquals(Collections.emptyList(), said);
    }

    // ---- the tile

    @Test
    public void theTileShowsWhatThePageSays() {
        assertEquals(CableTile.Look.NOBODY, CableTile.look(false));
        assertEquals("no page: only Android's word about the cable", CableTile.Look.OFF, CableTile.look(true));
        CableTile.say(false, false);
        assertEquals("a charger, or a computer that is not connected", CableTile.Look.NOBODY, CableTile.look(true));
        CableTile.say(false, true);
        assertEquals(CableTile.Look.OFF, CableTile.look(true));
        CableTile.silent = true; // the page is asleep: a tap opens the app
        CableTile.say(false, false);
        CableTile.silent = true;
        assertEquals(CableTile.Look.OFF, CableTile.look(true));
        assertEquals("pulled out", CableTile.Look.NOBODY, CableTile.look(false));
        CableTile.say(false, true);
        CableTile.starting = true;
        assertEquals(CableTile.Look.STARTING, CableTile.look(true));
        CableTile.starting = false;
        CableTile.say(true, true);
        assertEquals(CableTile.Look.ON, CableTile.look(true));
        CableTile.gone(); // and the relay went with the page
        assertEquals(CableTile.Look.OFF, CableTile.look(true));
    }

    @Test
    public void aTapWaitsAMinuteAndCountsOnce() {
        assertFalse(CableTile.take(1000));
        CableTile.want(1000);
        assertTrue(CableTile.take(5000));
        assertFalse(CableTile.take(5001));
        CableTile.want(1000);
        assertFalse(CableTile.take(1000 + CableTile.WAIT_MS));
        assertFalse(CableTile.take(2000));
    }
}
