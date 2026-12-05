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
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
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
    private final AtomicInteger status = new AtomicInteger(0); // answer every request with this, when set

    @Before
    public void up() throws IOException {
        if (data == null) {
            data = new byte[SIZE];
            new Random(330).nextBytes(data);
        }
        dir = Files.createTempDirectory("split").toFile();
        // a small HTTP/1.1 server (the JDK's own is not on Android's class path): one request per connection
        server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        Thread accept = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket sock = server.accept();
                    new Thread(() -> serve(sock)).start();
                } catch (IOException e) {
                    return;
                }
            }
        });
        accept.setDaemon(true);
        accept.start();
        url = "http://127.0.0.1:" + server.getLocalPort() + "/model.bin";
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
            long at = from, sent = 0;
            int drop = dropAfter.get();
            while (at <= to) {
                int n = (int) Math.min(1 << 16, to - at + 1);
                if (drop > 0 && sent >= drop && drops.getAndIncrement() < 4) return; // the connection goes away mid-way
                out.write(data, (int) at, n);
                at += n;
                sent += n;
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
