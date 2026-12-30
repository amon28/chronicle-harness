package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.cert.CertificateException;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Decision 330: a model file over several connections, resumed per range, checked whole. */
public class SplitDownloadTest {
    private static final int SIZE = 70 << 20; // four ranges of 16 MB and more
    private static byte[] data;
    private ServerSocket server;
    private String url;
    private File dir;
    /** What the test server does wrong: drop a connection after this many bytes (once per range), ignore Range… */
    private final AtomicInteger dropAfter = new AtomicInteger(0);
    private final AtomicInteger drops = new AtomicInteger(0);
    private final AtomicBoolean ignoreRange = new AtomicBoolean(false);
    private final AtomicBoolean wrongRange = new AtomicBoolean(false);
    private final AtomicInteger slowMs = new AtomicInteger(0);
    private final AtomicInteger requests = new AtomicInteger(0);
    private final java.util.Set<Socket> open = ConcurrentHashMap.newKeySet();
    private final AtomicLong sent = new AtomicLong(); // all bytes of the file
    private final AtomicInteger status = new AtomicInteger(0); // answer every request with this, when set

    @Before
    public void up() throws IOException {
        if (data == null) {
            data = new byte[SIZE];
            new Random(330).nextBytes(data);
        }
        dir = Files.createTempDirectory("split").toFile();
        // a small HTTP/1.1 server (the JDK's own is not on Android's class path): one request per connection
        listen(0);
        url = "http://127.0.0.1:" + server.getLocalPort() + "/model.bin";
    }

    private void listen(int port) throws IOException {
        ServerSocket s = new ServerSocket();
        s.setReuseAddress(true);
        s.bind(new java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 50);
        server = s;
        Thread accept = new Thread(() -> {
            while (!s.isClosed()) {
                try {
                    Socket sock = s.accept();
                    open.add(sock);
                    new Thread(() -> serve(sock)).start();
                } catch (IOException e) {
                    return;
                }
            }
        });
        accept.setDaemon(true);
        accept.start();
    }

    /** Nothing answers any more, and what is open is reset, as Android does to a network that is gone. */
    private void goAway() throws IOException {
        server.close();
        for (Socket s : open) {
            try {
                s.setSoLinger(true, 0);
                s.close();
            } catch (IOException alreadyClosed) {
            }
        }
        open.clear();
    }

    private void serve(Socket sock) {
        try (Socket s = sock) {
            BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
            String line = in.readLine();
            if (line == null) return;
            requests.incrementAndGet();
            String range = null;
            while ((line = in.readLine()) != null && !line.isEmpty()) {
                if (line.toLowerCase().startsWith("range:")) range = line.substring(6).trim();
            }
            if (status.get() > 0) {
                s.getOutputStream().write(("HTTP/1.1 " + status.get() + " X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                return;
            }
            long from = 0, to = SIZE - 1;
            boolean partial = range != null && !ignoreRange.get();
            StringBuilder head = new StringBuilder(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            if (partial) {
                String[] p = range.substring("bytes=".length()).split("-");
                from = Long.parseLong(p[0]);
                if (p.length > 1 && !p[1].isEmpty()) to = Long.parseLong(p[1]);
                long shown = wrongRange.get() ? from + 1 : from;
                head.append("Content-Range: bytes ").append(shown).append('-').append(to).append('/').append(SIZE).append("\r\n");
            }
            head.append("Content-Length: ").append(to - from + 1).append("\r\nConnection: close\r\n\r\n");
            OutputStream out = s.getOutputStream();
            out.write(head.toString().getBytes(StandardCharsets.ISO_8859_1));
            long at = from, here = 0;
            int drop = dropAfter.get();
            while (at <= to) {
                int n = (int) Math.min(1 << 16, to - at + 1);
                if (drop > 0 && here >= drop && drops.getAndIncrement() < 4) return; // the connection goes away mid-way
                out.write(data, (int) at, n);
                at += n;
                here += n;
                sent.addAndGet(n);
                if (slowMs.get() > 0) Thread.sleep(slowMs.get());
            }
            out.flush();
        } catch (InterruptedException | IOException ignored) {
        }
    }

    @After
    public void down() throws IOException {
        server.close();
        for (File f : dir.listFiles()) f.delete();
        dir.delete();
    }

    private void fetch(File part, long[][] ranges, AtomicBoolean stop, AtomicLong seen) throws Exception {
        Map<String, HttpURLConnection> conns = new ConcurrentHashMap<>();
        SplitDownload.fetch(url, part, SIZE, ranges, stop, conns, "m", seen::set);
        assertTrue("no connection is left open", conns.isEmpty());
    }

    @Test
    public void splitsIntoFourRangesAndFetchesThemWhole() throws Exception {
        long[][] plan = SplitDownload.plan(0, SIZE, SplitDownload.STREAMS);
        assertEquals(4, plan.length);
        assertEquals(0, plan[0][0]);
        assertEquals(SIZE, plan[3][1]);
        for (int i = 1; i < 4; i++) assertEquals(plan[i - 1][1], plan[i][0]);
        File part = new File(dir, "model.bin.part");
        AtomicLong seen = new AtomicLong();
        fetch(part, plan, new AtomicBoolean(false), seen);
        assertArrayEquals(data, Files.readAllBytes(part.toPath()));
        assertEquals(SIZE, seen.get());
        assertEquals(4, requests.get());
        assertEquals(SIZE, SplitDownload.partBytes(part));
    }

    @Test
    public void smallFilesAndSmallRestsAreNotCutFine() {
        assertEquals(1, SplitDownload.plan(0, 20 << 20, 4).length);
        assertEquals(2, SplitDownload.plan(0, 40 << 20, 4).length);
        // a one-connection start before the update: only the rest is split, and it counts as come in
        long[][] r = SplitDownload.plan(10 << 20, SIZE, 4);
        assertEquals(10 << 20, r[0][0]);
        assertEquals(10 << 20, SplitDownload.done(r));
    }

    @Test
    public void aDroppedConnectionIsRetriedFromWhereItStopped() throws Exception {
        dropAfter.set(3 << 20);
        File part = new File(dir, "model.bin.part");
        fetch(part, SplitDownload.plan(0, SIZE, 4), new AtomicBoolean(false), new AtomicLong());
        assertArrayEquals(data, Files.readAllBytes(part.toPath()));
        assertTrue(requests.get() > 4);
    }

    @Test
    public void aPauseKeepsEachRangesProgressAndResumes() throws Exception {
        slowMs.set(10); // about 3 s for the file: the pause comes half-way
        File part = new File(dir, "model.bin.part");
        AtomicBoolean stop = new AtomicBoolean(false);
        new Thread(() -> {
            try {
                Thread.sleep(700);
            } catch (InterruptedException ignored) {
            }
            stop.set(true);
        }).start();
        try {
            fetch(part, SplitDownload.plan(0, SIZE, 4), stop, new AtomicLong());
            fail("the pause did not stop it");
        } catch (InterruptedException expected) {
        }
        long[][] kept = SplitDownload.read(part, SIZE);
        assertNotNull(kept);
        long got = SplitDownload.done(kept);
        assertTrue(got > 0 && got < SIZE);
        assertEquals(got, SplitDownload.partBytes(part)); // not the file's length: it has gaps
        for (long[] r : kept) assertTrue("every range got somewhere", r[2] > r[0]);
        slowMs.set(0);
        requests.set(0);
        fetch(part, kept, new AtomicBoolean(false), new AtomicLong());
        assertArrayEquals(data, Files.readAllBytes(part.toPath()));
        assertEquals(4, requests.get());
    }

    @Test
    public void aServerThatSendsWholeFilesOnlyIsLeftToOneConnection() throws Exception {
        ignoreRange.set(true);
        File part = new File(dir, "model.bin.part");
        try {
            fetch(part, SplitDownload.plan(0, SIZE, 4), new AtomicBoolean(false), new AtomicLong());
            fail("it should have said the server sends no ranges");
        } catch (SplitDownload.NoRanges expected) {
        }
        assertFalse(part.exists());
        assertFalse(SplitDownload.rangesOf(part).exists());
    }

    @Test
    public void anotherRangeThanAskedIsNeverWritten() throws Exception {
        wrongRange.set(true);
        File part = new File(dir, "model.bin.part");
        try {
            fetch(part, SplitDownload.plan(0, SIZE, 4), new AtomicBoolean(false), new AtomicLong());
            fail("a wrong Content-Range was accepted");
        } catch (SplitDownload.WrongRange expected) {
            assertTrue(expected.getMessage().contains("another part"));
        }
        assertTrue("not tried again", requests.get() <= 4);
        assertEquals(0, SplitDownload.partBytes(part));
    }

    @Test
    public void aFileThatIsGoneIsNotTriedAgain() throws Exception {
        status.set(404);
        File part = new File(dir, "model.bin.part");
        long t = System.currentTimeMillis();
        try {
            fetch(part, SplitDownload.plan(0, SIZE, 4), new AtomicBoolean(false), new AtomicLong());
            fail("a 404 was not an error");
        } catch (SplitDownload.Refused expected) {
            assertEquals("HTTP 404", expected.getMessage());
        }
        assertTrue("at once, not after the retries", System.currentTimeMillis() - t < 3000);
        assertTrue(requests.get() <= 4);
    }

    @Test
    public void aPauseWhileWaitingToTryAgainStopsAtOnce() throws Exception {
        status.set(503); // tried again, with a wait
        File part = new File(dir, "model.bin.part");
        AtomicBoolean stop = new AtomicBoolean(false);
        new Thread(() -> {
            try {
                Thread.sleep(1500); // inside the second wait (1 s, then 2 s)
            } catch (InterruptedException ignored) {
            }
            stop.set(true);
        }).start();
        long t = System.currentTimeMillis();
        try {
            fetch(part, SplitDownload.plan(0, SIZE, 4), stop, new AtomicLong());
            fail("the pause did not stop it");
        } catch (InterruptedException expected) {
        }
        assertTrue("stopped within the wait", System.currentTimeMillis() - t < 2500);
        assertNotNull("its progress is kept", SplitDownload.read(part, SIZE));
    }

    /** A network for the tests: its clock runs faster, and it can be metered. */
    private static class Net extends SplitDownload.Net {
        final int speed;
        volatile boolean ok = true;
        final java.util.List<Integer> said = new java.util.concurrent.CopyOnWriteArrayList<>();

        Net(int speed) {
            this.speed = speed;
        }

        @Override
        boolean allowed() {
            return ok;
        }

        @Override
        long now() {
            return super.now() * speed;
        }

        @Override
        void waiting(int what) {
            if (what != (said.isEmpty() ? NOTHING : said.get(said.size() - 1))) said.add(what);
        }

        void until(int what) throws InterruptedException {
            for (int i = 0; i < 1000 && (said.isEmpty() || said.get(said.size() - 1) != what); i++) Thread.sleep(10);
            assertEquals(what, (int) said.get(said.size() - 1));
        }
    }

    /** Runs a whole download on a thread of its own. → how it ends: null (finished) or what it threw */
    private java.util.concurrent.Future<Exception> start(File part, AtomicBoolean stop, Net net) {
        java.util.concurrent.ExecutorService x = java.util.concurrent.Executors.newSingleThreadExecutor();
        java.util.concurrent.Future<Exception> f = x.submit(() -> {
            try {
                long[][] kept = SplitDownload.read(part, SIZE);
                SplitDownload.fetch(url, part, SIZE, kept != null ? kept : SplitDownload.plan(0, SIZE, 4), stop, new ConcurrentHashMap<>(), "m", (d) -> {}, net);
                return null;
            } catch (Exception e) {
                return e;
            }
        });
        x.shutdown();
        return f;
    }

    private static Exception ended(java.util.concurrent.Future<Exception> end) throws Exception {
        return end.get(60, java.util.concurrent.TimeUnit.SECONDS);
    }

    @Test
    public void aNetworkThatIsGoneIsWaitedFor() throws Exception {
        slowMs.set(4);
        Net net = new Net(60);
        File part = new File(dir, "model.bin.part");
        java.util.concurrent.Future<Exception> end = start(part, new AtomicBoolean(false), net);
        Thread.sleep(400);
        int port = server.getLocalPort();
        goAway();
        net.until(SplitDownload.Net.NETWORK);
        Thread.sleep(3000); // three minutes: five tries were over after 15 s
        listen(port);
        slowMs.set(0);
        assertNull(ended(end));
        assertArrayEquals(data, Files.readAllBytes(part.toPath()));
        assertEquals(java.util.Arrays.asList(SplitDownload.Net.NETWORK, SplitDownload.Net.NOTHING), net.said);
    }

    @Test
    public void afterHalfAnHourWithoutAByteItEnds() throws Exception {
        slowMs.set(4);
        Net net = new Net(1000);
        File part = new File(dir, "model.bin.part");
        java.util.concurrent.Future<Exception> end = start(part, new AtomicBoolean(false), net);
        Thread.sleep(400);
        goAway();
        long t = net.now();
        assertTrue(String.valueOf(ended(end)), ended(end) instanceof java.net.SocketException);
        long waited = net.now() - t;
        assertTrue(waited + " ms", waited >= SplitDownload.WAIT_MS - 1000 && waited < 2 * SplitDownload.WAIT_MS);
        assertTrue("what came in is kept", SplitDownload.partBytes(part) > 0);
        assertEquals("it no longer waits", SplitDownload.Net.NOTHING, (int) net.said.get(net.said.size() - 1));
    }

    @Test
    public void anAddressThatNeverAnsweredIsNotWaitedFor() throws Exception {
        goAway();
        Net net = new Net(1);
        AtomicBoolean stop = new AtomicBoolean(false);
        java.util.concurrent.Future<Exception> end = start(new File(dir, "model.bin.part"), stop, net);
        Thread.sleep(1500);
        assertTrue("its five tries, as ever", net.said.isEmpty());
        stop.set(true);
        assertTrue(ended(end) instanceof InterruptedException);
    }

    @Test
    public void nothingMoreComesInOverAMeteredNetwork() throws Exception {
        slowMs.set(4);
        Net net = new Net(1);
        File part = new File(dir, "model.bin.part");
        java.util.concurrent.Future<Exception> end = start(part, new AtomicBoolean(false), net);
        Thread.sleep(400);
        net.ok = false; // the connections stay open: a VPN whose Wi-Fi became mobile data
        long before = sent.get();
        net.until(SplitDownload.Net.UNMETERED);
        int asked = requests.get();
        Thread.sleep(1500);
        long more = sent.get() - before;
        assertTrue(more + " bytes were still sent", more < 32 << 20 && end.isDone() == false);
        long still = sent.get();
        Thread.sleep(500);
        assertEquals("nothing comes any more", still, sent.get());
        assertEquals("and nothing is asked for", asked, requests.get());
        slowMs.set(0);
        net.ok = true;
        long t = System.currentTimeMillis();
        net.changed();
        assertNull(ended(end));
        assertTrue("it went on at once", System.currentTimeMillis() - t < 5000);
        assertArrayEquals(data, Files.readAllBytes(part.toPath()));
    }

    @Test
    public void withoutWifiForHalfAnHourItEndsAndSaysWhy() throws Exception {
        Net net = new Net(2000);
        net.ok = false; // its turn came when Wi-Fi was gone already
        java.util.concurrent.Future<Exception> end = start(new File(dir, "model.bin.part"), new AtomicBoolean(false), net);
        assertTrue(String.valueOf(ended(end)), ended(end) instanceof SplitDownload.Metered);
        assertEquals(0, requests.get());
        try {
            SplitDownload.untilAllowed(net, new AtomicBoolean(false)); // over one connection: the same
            fail("it went on");
        } catch (SplitDownload.Metered expected) {
        }
    }

    @Test
    public void aPauseDuringAWaitIsAtOnceAndWhatCameInCanGo() throws Exception {
        slowMs.set(4);
        for (boolean wifi : new boolean[] { true, false }) {
            Net net = new Net(1);
            AtomicBoolean stop = new AtomicBoolean(false);
            File part = new File(dir, "model.bin.part");
            java.util.concurrent.Future<Exception> end = start(part, stop, net);
            Thread.sleep(400);
            if (wifi) net.ok = false;
            else goAway();
            net.until(wifi ? SplitDownload.Net.UNMETERED : SplitDownload.Net.NETWORK);
            Thread.sleep(wifi ? 500 : 3500);
            long t = System.nanoTime();
            stop.set(true); // as ModelStorePlugin.cancel
            net.changed();
            assertTrue(ended(end) instanceof InterruptedException);
            assertTrue("at once", System.nanoTime() - t < 700_000_000L);
            assertNotNull(SplitDownload.read(part, SIZE));
            assertTrue(part.delete() && SplitDownload.rangesOf(part).delete());
            Thread.sleep(300);
            assertFalse("nothing writes it again", part.exists() || SplitDownload.rangesOf(part).exists());
        }
    }

    /** The phone slept through the wait (its lock is let go): the alarm at the end tries once more before it gives up. */
    @Test
    public void atTheEndOfTheWaitItTriesOnceMore() throws Exception {
        slowMs.set(4);
        AtomicLong slept = new AtomicLong();
        Net net = new Net(1) {
            @Override
            long now() {
                return super.now() + slept.get();
            }
        };
        File part = new File(dir, "model.bin.part");
        java.util.concurrent.Future<Exception> end = start(part, new AtomicBoolean(false), net);
        Thread.sleep(400);
        int port = server.getLocalPort();
        goAway();
        net.until(SplitDownload.Net.NETWORK);
        slowMs.set(0);
        listen(port);
        slept.set(SplitDownload.WAIT_MS + 1000);
        net.changed();
        assertNull(ended(end));
        assertArrayEquals(data, Files.readAllBytes(part.toPath()));
    }

    @Test
    public void overHttpsACutConnectionIsALostNetworkAndAWrongCertificateIsNot() {
        assertTrue(SplitDownload.lost((IOException) new SSLHandshakeException("Remote host terminated the handshake").initCause(new java.io.EOFException())));
        assertTrue(SplitDownload.lost(new SSLException("Read error: I/O error during system call, Software caused connection abort")));
        // a Wi-Fi with a sign-in page answers with a certificate of its own
        assertFalse(SplitDownload.lost((IOException) new SSLHandshakeException("bad").initCause(new CertificateException("no trust anchor"))));
        assertFalse(SplitDownload.lost(new SSLPeerUnverifiedException("Hostname not verified")));
        assertFalse(SplitDownload.lost(new IOException("No space left on device")));
        assertFalse(SplitDownload.lost(new IOException("HTTP 503")));
    }

    /** The app closed while it waited: a new start goes on from what is on the disk, as before. */
    @Test
    public void whatCameInBeforeAWaitIsOnTheDisk() throws Exception {
        slowMs.set(4);
        Net net = new Net(1);
        AtomicBoolean stop = new AtomicBoolean(false);
        File part = new File(dir, "model.bin.part");
        java.util.concurrent.Future<Exception> end = start(part, stop, net);
        Thread.sleep(400);
        net.ok = false;
        net.until(SplitDownload.Net.UNMETERED);
        Thread.sleep(3000);
        long[][] kept = SplitDownload.read(part, SIZE); // (the download still waits: nothing was told to save)
        long in = SplitDownload.done(kept);
        assertTrue(in > 0);
        byte[] f = Files.readAllBytes(part.toPath());
        for (long[] r : kept) for (int i = (int) r[0]; i < r[2]; i++) if (f[i] != data[i]) fail("byte " + i);
        stop.set(true);
        net.changed();
        assertTrue(ended(end) instanceof InterruptedException);
        assertEquals("nothing was missing there", in, SplitDownload.partBytes(part));
    }

    @Test
    public void rangesThatDoNotLineUpAreNotTrusted() throws Exception {
        File part = new File(dir, "x.part");
        Files.write(part.toPath(), new byte[10]);
        File r = SplitDownload.rangesOf(part);
        Files.write(r.toPath(), "size 100\n0 50 20\n50 100 60\n".getBytes(StandardCharsets.UTF_8));
        assertEquals(30, SplitDownload.done(SplitDownload.read(part, 100)));
        assertNull("another size", SplitDownload.read(part, 200));
        Files.write(r.toPath(), "size 100\n0 40 20\n50 100 60\n".getBytes(StandardCharsets.UTF_8));
        assertNull("a gap would never be fetched", SplitDownload.read(part, 100));
        Files.write(r.toPath(), "size 100\n0 50 70\n50 100 60\n".getBytes(StandardCharsets.UTF_8));
        assertNull("past its end", SplitDownload.read(part, 100));
        Files.write(r.toPath(), "size 100\n0 50 20\n".getBytes(StandardCharsets.UTF_8));
        assertNull("short of the end", SplitDownload.read(part, 100));
        Files.write(r.toPath(), "junk".getBytes(StandardCharsets.UTF_8));
        assertNull(SplitDownload.read(part, 100));
        assertEquals("damaged progress counts as nothing", 0, SplitDownload.partBytes(part));
        r.delete();
        assertEquals("a one-connection .part is its length", 10, SplitDownload.partBytes(part));
    }
}
