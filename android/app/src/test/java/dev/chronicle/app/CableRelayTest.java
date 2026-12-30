package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.After;
import org.junit.Test;

/** Decision 693: "Share internet over the cable" – what is refused, the proof, stopping, and accept() that only gives errors. */
public class CableRelayTest {
    private static final String KEY = "a-secret-of-24-letters-x", OTHER = "another-secret-24-letter";
    private final List<String> dialled = new CopyOnWriteArrayList<>();
    private final LinkedBlockingQueue<String> ended = new LinkedBlockingQueue<>();
    private final List<ServerSocket> sites = new ArrayList<>();
    private volatile int sitePort = 0;
    private volatile String[] answers = { "93.184.216.34" };
    private final CableRelay relay = new CableRelay(ended::add, (host) -> {
        if (host.equals("nowhere.example")) throw new UnknownHostException(host);
        if (host.matches("[0-9.]+") || host.contains(":")) return new InetAddress[] { InetAddress.getByName(host) };
        InetAddress[] out = new InetAddress[answers.length];
        for (int i = 0; i < out.length; i++) out[i] = InetAddress.getByName(answers[i]);
        return out;
    }, (to, port, ms) -> { // the "public" site is one of this test's
        dialled.add(to.getHostAddress() + ":" + port);
        return new Socket(InetAddress.getByName("127.0.0.1"), sitePort);
    }, 1200);

    @After
    public void off() throws IOException {
        relay.stop();
        for (ServerSocket s : sites) s.close();
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int x; (x = in.read()) >= 0; ) {
            if (x == '\n') return b.toString("ISO-8859-1");
            b.write(x);
        }
        return b.size() == 0 ? null : b.toString("ISO-8859-1");
    }

    private static String all(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        try {
            for (int n; (n = in.read(buf)) >= 0; ) b.write(buf, 0, n);
        } catch (SocketException ignored) {
        }
        return b.toString("ISO-8859-1");
    }

    /** As scripts/pc-files.py does it. */
    private Socket open(String key) throws Exception {
        Socket s = new Socket(InetAddress.getByName("127.0.0.1"), relay.start(Collections.singletonList(KEY)));
        s.setSoTimeout(8000);
        String hello = line(s.getInputStream());
        assertTrue(hello, hello.matches("CHRONICLE-RELAY 1 [0-9a-f]{32}"));
        String theirs = hello.substring(18), mine = CableRelay.nonce();
        write(s, mine + " " + CableRelay.mac(key, "relay computer 1", theirs, mine, String.valueOf(s.getPort())) + "\n");
        String ok = line(s.getInputStream());
        if (ok == null) return null;
        assertEquals("OK " + CableRelay.mac(key, "relay phone 1", theirs, mine, String.valueOf(s.getPort())), ok);
        return s;
    }

    private static void write(Socket s, String t) throws IOException {
        s.getOutputStream().write(t.getBytes(StandardCharsets.ISO_8859_1));
        s.getOutputStream().flush();
    }

    private String ask(String request) throws Exception {
        try (Socket s = open(KEY)) {
            write(s, request);
            return all(s.getInputStream());
        }
    }

    /** A site: gives back what it got (up to the empty line), then closes. */
    private void site() throws IOException {
        ServerSocket s = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
        sites.add(s);
        sitePort = s.getLocalPort();
        Thread t = new Thread(() -> {
            while (!s.isClosed()) {
                try (Socket c = s.accept()) {
                    StringBuilder got = new StringBuilder();
                    for (String l; (l = line(c.getInputStream())) != null && !l.trim().isEmpty(); ) got.append(l.trim()).append('|');
                    write(c, "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n" + got);
                } catch (IOException ignored) {
                }
            }
        });
        t.setDaemon(true);
        t.start();
    }

    @Test
    public void httpIsPassedOnWithTheProxyPartsTakenOff() throws Exception {
        site();
        String r = ask("GET http://Site.example:8080/a?b=c HTTP/1.1\r\nHost: evil.example\r\nProxy-Connection: keep-alive\r\nProxy-Authorization: Basic x\r\nConnection: keep-alive\r\nCookie: a=b\r\n\r\n");
        assertTrue(r, r.startsWith("HTTP/1.1 200 OK"));
        assertTrue(r, r.endsWith("GET /a?b=c HTTP/1.1|Host: Site.example:8080|Cookie: a=b|Connection: close|"));
        assertEquals(Collections.singletonList("93.184.216.34:8080"), dialled);
        assertEquals("GET /?x HTTP/1.1", CableRelay.rewrite(CableRelay.Ask.of("GET http://a.example?x HTTP/1.1"), Arrays.asList("")).split("\r\n")[0]);
    }

    @Test
    public void connectIsATunnelInBothDirections() throws Exception {
        site();
        try (Socket s = open(KEY)) {
            write(s, "CONNECT site.example:443 HTTP/1.1\r\nHost: site.example:443\r\n\r\n");
            assertEquals("HTTP/1.1 200 Connection established\r", line(s.getInputStream()));
            assertEquals("\r", line(s.getInputStream()));
            write(s, "anything at all\n\n");
            assertTrue(all(s.getInputStream()).endsWith("anything at all|"));
        }
        assertEquals(Collections.singletonList("93.184.216.34:443"), dialled);
    }

    @Test
    public void privateAddressesAreRefusedAfterTheLookup() throws Exception {
        site();
        // written as numbers, and behind a name that looks like any other
        String[] bad = { "127.0.0.1", "127.8.8.8", "0.0.0.0", "10.0.0.1", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.1.1", "192.0.0.1", "198.18.0.1", "224.0.0.1", "239.1.1.1", "255.255.255.255", "240.0.0.1",
            "::1", "::", "fe80::1", "fec0::1", "fc00::1", "fd12::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:192.168.1.1", "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::c0a8:101", "64:ff9b:1::1", "2002:7f00:1::1", "2002:c0a8:101::1", "2001:0:1::1", "2001:db8::1" };
        for (String a : bad) {
            assertTrue(a, CableNet.refused(InetAddress.getByName(a)));
            answers = new String[] { a };
            String r = ask("CONNECT looks-fine.example:443 HTTP/1.1\r\n\r\n");
            assertTrue(a + ": " + r, r.startsWith("HTTP/1.1 403 Forbidden"));
            r = ask("GET http://" + (a.contains(":") ? "[" + a + "]" : a) + "/ HTTP/1.1\r\n\r\n");
            assertTrue(a + ": " + r, r.startsWith("HTTP/1.1 403 Forbidden"));
        }
        // one private address among public ones is a name made to get in
        answers = new String[] { "93.184.216.34", "192.168.1.1" };
        assertTrue(ask("CONNECT mixed.example:443 HTTP/1.1\r\n\r\n").startsWith("HTTP/1.1 403"));
        assertEquals("nothing was connected to", Collections.emptyList(), dialled);
        assertEquals(bad.length * 2 + 1, relay.refused.get());
        for (String a : new String[] { "8.8.8.8", "93.184.216.34", "100.63.0.1", "100.128.0.1", "172.15.0.1", "172.32.0.1", "192.169.0.1", "2606:4700::1111", "2a00:1450:4001::1", "64:ff9b::808:808" }) assertFalse(a, CableNet.refused(InetAddress.getByName(a)));
    }

    @Test
    public void theNameIsLookedUpOnce() throws Exception {
        // a name that gives a public address first and a private one the second time: the one that was looked at is used
        AtomicInteger asked = new AtomicInteger();
        CableRelay r = new CableRelay(ended::add, (h) -> new InetAddress[] { InetAddress.getByName(asked.getAndIncrement() == 0 ? "93.184.216.34" : "127.0.0.1") }, (to, port, ms) -> {
            dialled.add(to.getHostAddress());
            throw new IOException("no");
        }, 1000);
        try (Socket s = new Socket(InetAddress.getByName("127.0.0.1"), r.start(Collections.singletonList(KEY)))) {
            String theirs = line(s.getInputStream()).substring(18), mine = CableRelay.nonce();
            write(s, mine + " " + CableRelay.mac(KEY, "relay computer 1", theirs, mine, String.valueOf(s.getPort())) + "\nCONNECT a.example:443 HTTP/1.1\r\n\r\n");
            assertTrue(all(s.getInputStream()).contains("504 Gateway"));
        } finally {
            r.stop();
        }
        assertEquals(1, asked.get());
        assertEquals(Collections.singletonList("93.184.216.34"), dialled);
    }

    @Test
    public void thePhonesOwnPublicAddressIsHomeToo() throws Exception {
        CableNet.Own own = new CableNet.Own("wlan0", InetAddress.getByName("2a00:1450:1:2::5"), 64);
        assertTrue(own.near(InetAddress.getByName("2a00:1450:1:2::5")));
        assertTrue(own.near(InetAddress.getByName("2a00:1450:1:2:3::9")));
        assertFalse(own.near(InetAddress.getByName("2a00:1450:1:3::5")));
        CableNet.Own odd = new CableNet.Own("tun0", InetAddress.getByName("2a00:1450:1:2::5"), 0); // a VPN: only itself, not all
        assertTrue(odd.near(InetAddress.getByName("2a00:1450:1:2::5")));
        assertFalse(odd.near(InetAddress.getByName("2606:4700::1111")));
        assertTrue(new CableNet.Own("rmnet0", InetAddress.getByName("80.1.2.3"), 29).near(InetAddress.getByName("80.1.2.1")));
        assertFalse(new CableNet.Own("rmnet0", InetAddress.getByName("80.1.2.3"), 29).near(InetAddress.getByName("80.1.2.9")));
    }

    @Test
    public void onlyHttpAndConnect() throws Exception {
        for (String l : new String[] { "GET / HTTP/1.1", "GET ftp://a.example/ HTTP/1.1", "GET https://a.example/ HTTP/1.1", "GET file:///etc/hosts HTTP/1.1", "CONNECT a.example HTTP/1.1", "CONNECT a.example:0 HTTP/1.1", "CONNECT a.example:70000 HTTP/1.1", "GET http://me@127.0.0.1/ HTTP/1.1", "GET http://a.example:80@b.example/ HTTP/1.1",
            "CONNECT [::1:443 HTTP/1.1", "CONNECT [a.example]:443 HTTP/1.1", "\u0005\u0001\u0000", "GET http://a.example/", "PRI * HTTP/2.0" }) {
            String r = ask(l + "\r\n\r\n");
            assertTrue(l + ": " + r, r.matches("(?s)HTTP/1.1 (400 Bad Request|501 Not Implemented)\r\n.*"));
        }
        assertTrue(ask("GET http://nowhere.example/ HTTP/1.1\r\n\r\n").startsWith("HTTP/1.1 502"));
        char[] big = new char[CableRelay.MAX_HEAD];
        Arrays.fill(big, 'x');
        assertTrue(ask("GET http://a.example/ HTTP/1.1\r\nA: " + new String(big) + "\r\n\r\n").startsWith("HTTP/1.1 431"));
        assertEquals(Collections.emptyList(), dialled);
    }

    @Test
    public void withoutTheSecretNothingIsPassedOn() throws Exception {
        site();
        assertNull(open(OTHER));
        try (Socket s = new Socket(InetAddress.getByName("127.0.0.1"), relay.start(Collections.singletonList(KEY)))) { // another app: a plain proxy request
            line(s.getInputStream());
            write(s, "CONNECT site.example:443 HTTP/1.1\r\n\r\n");
            assertEquals("", all(s.getInputStream()));
        }
        assertEquals(Collections.emptyList(), dialled);
        try {
            new CableRelay(ended::add).start(Collections.singletonList("short"));
            org.junit.Assert.fail("a short secret can be guessed");
        } catch (IOException expected) {
            assertTrue(expected.getMessage().contains("no computer"));
        }
    }

    @Test
    public void lettersThatDripDoNotHoldAPlace() throws Exception {
        int port = relay.start(Collections.singletonList(KEY));
        List<Socket> slow = new ArrayList<>();
        for (int i = 0; i < 16; i++) slow.add(new Socket(InetAddress.getByName("127.0.0.1"), port)); // every place for new ones
        long until = System.nanoTime() + 9_000_000_000L;
        int open = 16;
        while (open > 0 && System.nanoTime() < until) {
            Thread.sleep(500);
            open = 0;
            for (Socket s : slow) {
                try {
                    write(s, "a");
                    open++;
                } catch (IOException closed) {
                    // the relay let it go
                }
            }
        }
        for (Socket s : slow) s.close();
        assertEquals("held by one letter every half second", 0, open);
    }

    @Test
    public void aProofForAnotherPortIsNotTaken() throws Exception {
        // an app that took over the port the relay had before passes the computer's proof on to the new one
        try (Socket s = new Socket(InetAddress.getByName("127.0.0.1"), relay.start(Collections.singletonList(KEY)))) {
            String theirs = line(s.getInputStream()).substring(18), mine = CableRelay.nonce();
            write(s, mine + " " + CableRelay.mac(KEY, "relay computer 1", theirs, mine, String.valueOf(s.getPort() + 1)) + "\n");
            assertEquals("", all(s.getInputStream()));
        }
    }

    @Test
    public void stopEndsEverythingAndSaysNothing() throws Exception {
        ServerSocket quiet = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1")); // a site that never answers
        sites.add(quiet);
        sitePort = quiet.getLocalPort();
        Socket s = open(KEY);
        write(s, "CONNECT site.example:443 HTTP/1.1\r\n\r\n");
        assertTrue(line(s.getInputStream()).contains("200"));
        int port = relay.start(Collections.singletonList(KEY));
        long t = System.nanoTime();
        relay.stop();
        assertTrue(all(s.getInputStream()).length() < 5);
        assertTrue("at once", System.nanoTime() - t < 1_000_000_000L);
        boolean open = true; // Java lets go of the port a few milliseconds after close(), when accept() has returned
        for (int i = 0; i < 50 && open; i++) {
            try {
                new Socket(InetAddress.getByName("127.0.0.1"), port).close();
                Thread.sleep(20);
            } catch (IOException expected) {
                open = false;
            }
        }
        assertFalse("the port is still open", open);
        assertNull("the app stopped it itself: not reported", ended.poll(400, TimeUnit.MILLISECONDS));
        for (int i = 0; i < 50 && relay.open() > 0; i++) Thread.sleep(20);
        assertEquals(0, relay.open());
        assertFalse(relay.running());
        assertTrue("and it can be opened again", relay.start(Collections.singletonList(KEY)) > 0);
    }

    @Test
    public void aTunnelNobodyUsesIsClosed() throws Exception {
        ServerSocket quiet = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
        sites.add(quiet);
        sitePort = quiet.getLocalPort();
        try (Socket s = open(KEY)) {
            write(s, "CONNECT site.example:443 HTTP/1.1\r\n\r\n");
            line(s.getInputStream());
            line(s.getInputStream());
            assertEquals("", all(s.getInputStream())); // ends by itself (1.2 s in this test, 10 minutes in the app)
        }
    }

    /** The prototype's fault: accept() that fails at once, every time. */
    @Test
    public void acceptThatOnlyFailsEndsTheRelay() throws Exception {
        AtomicInteger tries = new AtomicInteger();
        ServerSocket broken = new ServerSocket() {
            @Override
            public Socket accept() throws IOException {
                tries.incrementAndGet();
                throw new SocketException("Too many open files");
            }
        };
        long t = System.nanoTime();
        relay.serve(broken);
        assertEquals("Too many open files", ended.poll(10, TimeUnit.SECONDS));
        assertTrue("it waited in between", System.nanoTime() - t > 1_500_000_000L);
        Thread.sleep(300);
        assertEquals(5, tries.get());
        assertFalse(relay.running());
        assertTrue(broken.isClosed());
        assertTrue(relay.log(), relay.log().contains("accept: SocketException: Too many open files ×5"));
    }

    @Test
    public void theLogStaysSmallAndNamesNoSite() throws Exception {
        answers = new String[] { "10.0.0.1" };
        for (int i = 0; i < 100; i++) {
            ask("CONNECT private-site.example:443 HTTP/1.1\r\n\r\n");
            ask("CONNECT nowhere.example:443 HTTP/1.1\r\n\r\n");
        }
        assertTrue(relay.log().split("\n").length <= 60);
        assertTrue(relay.log().length() < 60 * 170);
        assertFalse(relay.log().contains("private-site"));
    }

    @Test
    public void theUsbNetworksHosts() throws Exception {
        for (String n : new String[] { "rndis0", "usb0", "ncm0" }) assertTrue(CableNet.isUsb(n));
        for (String n : new String[] { "wlan0", "rmnet_data0", "eth0", "tun0", "swlan0", "bt-pan", "lo", null }) assertFalse(CableNet.isUsb(n));
        List<byte[]> h = CableNet.hosts(new CableNet.Own("rndis0", InetAddress.getByName("192.168.42.129"), 24));
        assertEquals(253, h.size()); // 254 but the phone itself
        for (byte[] b : h) assertTrue(b[2] == 42 && b[3] != (byte) 129 && b[3] != 0 && b[3] != (byte) 255);
        assertEquals("never more than the /24 around it", 253, CableNet.hosts(new CableNet.Own("usb0", InetAddress.getByName("10.1.2.3"), 8)).size());
        assertEquals(13, CableNet.hosts(new CableNet.Own("usb0", InetAddress.getByName("192.168.7.18"), 28)).size());
        assertEquals("no public network is looked through", 0, CableNet.hosts(new CableNet.Own("usb0", InetAddress.getByName("80.1.2.3"), 24)).size());
    }
}
