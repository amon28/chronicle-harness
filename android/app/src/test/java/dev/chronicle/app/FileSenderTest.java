package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.ContentResolver;
import android.content.Context;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Random;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** A file of the linked folder on its way to a computer (decision 735): read once, a piece in memory at a time. */
public class FileSenderTest {
    private OnPc.App app;
    private PhoneFolder phone;
    private FolderPlugin plugin;
    private ServerSocket pc;
    private final ByteArrayOutputStream arrived = new ByteArrayOutputStream();
    private volatile String auth = "";
    private volatile int answer = 200;
    private volatile boolean metered;

    @Before
    public void up() throws Exception {
        android.os.Build.VERSION.SDK_INT = 36;
        app = new OnPc.App();
        phone = new PhoneFolder(new File(app.dir, "sd"));
        plugin = start();
        pc = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        new Thread(() -> {
            while (true) {
                try (Socket c = pc.accept()) {
                    take(c);
                } catch (IOException e) {
                    if (pc.isClosed()) return;
                }
            }
        }).start();
    }

    /** One request, as pc-files.py answers it. */
    private void take(Socket c) throws IOException {
        InputStream in = c.getInputStream();
        StringBuilder head = new StringBuilder();
        while (head.indexOf("\r\n\r\n") < 0) {
            int b = in.read();
            if (b < 0) return;
            head.append((char) b);
        }
        String said = "", length = "0";
        for (String line : head.toString().split("\r\n")) {
            if (line.startsWith("Authorization: ")) said = line.substring(15);
            if (line.startsWith("Content-Length: ")) length = line.substring(16);
        }
        byte[] body = in.readNBytes(Integer.parseInt(length));
        auth = said + " " + length;
        if (answer == 200) arrived.write(body);
        c.getOutputStream().write(("HTTP/1.0 " + answer + " x\r\nX-Chronicle-Proof: p1\r\nContent-Length: 10\r\n\r\n{\"have\":1}").getBytes());
    }

    @After
    public void down() throws Exception {
        pc.close();
        app.remove();
        android.os.Build.VERSION.SDK_INT = 0;
    }

    private FolderPlugin start() {
        Context c = new android.content.ContextWrapper(null) {
            @Override public File getFilesDir() { return app.getFilesDir(); }
            @Override public File getCacheDir() { return app.getCacheDir(); }
            @Override public ContentResolver getContentResolver() { return phone; }
        };
        FolderPlugin p = new FolderPlugin() {
            @Override public Context getContext() { return c; }
            @Override protected void notifyListeners(String event, JSObject data) {}
            @Override boolean metered() { return metered; }
        };
        p.load();
        return p;
    }

    private static String sha(byte[] b, int from, int n) throws Exception {
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        d.update(b, from, n);
        StringBuilder s = new StringBuilder();
        for (byte x : d.digest()) s.append(String.format("%02x", x));
        return s.toString();
    }

    private byte[] film(int n) throws IOException {
        byte[] b = new byte[n];
        new Random(5).nextBytes(b);
        Files.write(phone.dir.toPath().resolve("film.mp4"), b);
        return b;
    }

    private String open(String path) throws Exception {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", path);
        plugin.sendOpen(c);
        assertEquals("", c.error());
        return c.answer().getString("id");
    }

    private OnPc.Call next(String id, int most) {
        OnPc.Call c = new OnPc.Call("id", id, "most", most);
        plugin.sendNext(c);
        return c;
    }

    private OnPc.Call post(String id, boolean free) {
        JSObject h = new JSObject();
        h.put("Authorization", "Chronicle x");
        OnPc.Call c = new OnPc.Call("id", id, "url", "http://127.0.0.1:" + pc.getLocalPort() + "/put/piece?id=1&at=0", "headers", h, "timeoutMs", 5000, "free", free);
        plugin.sendPost(c);
        return c;
    }

    @Test
    public void allOfItArrivesInPiecesEachWithItsSum() throws Exception {
        byte[] b = film((5 << 20) + 123);
        String id = open("film.mp4");
        int at = 0, pieces = 0;
        for (JSObject r; ; pieces++) {
            OnPc.Call c = next(id, 2 << 20);
            assertEquals("", c.error());
            r = c.answer();
            if (r.getBoolean("done")) {
                assertEquals(b.length, r.getLong("size"));
                assertEquals(sha(b, 0, b.length), r.getString("sha256"));
                break;
            }
            int n = r.getInteger("length");
            assertEquals("piece " + pieces, sha(b, at, n), r.getString("sha256"));
            JSObject a = post(id, true).answer();
            assertEquals(200, (int) a.getInteger("status"));
            assertEquals("{\"have\":1}", a.getString("body"));
            assertEquals("p1", a.getJSObject("headers").getString("x-chronicle-proof"));
            assertEquals("Chronicle x " + n, auth);
            at += n;
        }
        assertEquals(3, pieces);
        assertArrayEquals(b, arrived.toByteArray());
        assertEquals("opened once", 1, phone.calls.stream().filter((x) -> x.startsWith("open r")).count());
        for (File own : new File[] { app.getCacheDir(), app.getFilesDir() }) {
            try (java.util.stream.Stream<java.nio.file.Path> all = Files.walk(own.toPath())) {
                assertEquals("bytes copied on the phone", 0, all.filter(Files::isRegularFile).mapToLong((x) -> x.toFile().length()).sum());
            }
        }
        plugin.sendClose(new OnPc.Call("id", id));
    }

    @Test
    public void theSamePieceCanGoAgain() throws Exception {
        byte[] b = film(3000);
        String id = open("film.mp4");
        next(id, 2000).answer();
        answer = 401; // Android gives no body with it in this mode; the page knows that
        assertEquals(401, (int) post(id, false).answer().getInteger("status"));
        answer = 200;
        assertEquals(200, (int) post(id, false).answer().getInteger("status"));
        assertArrayEquals(java.util.Arrays.copyOf(b, 2000), arrived.toByteArray());
    }

    @Test
    public void aPieceCanGoInParts() throws Exception {
        byte[] b = film(3000);
        String id = open("film.mp4");
        next(id, 4000).answer();
        for (int[] part : new int[][] { { 0, 1000 }, { 1000, 2000 } }) {
            OnPc.Call c = new OnPc.Call("id", id, "from", part[0], "length", part[1]);
            plugin.sendPart(c);
            assertEquals(sha(b, part[0], part[1]), c.answer().getString("sha256"));
            c = new OnPc.Call("id", id, "url", "http://127.0.0.1:" + pc.getLocalPort() + "/", "timeoutMs", 5000, "from", part[0], "length", part[1]);
            plugin.sendPost(c);
            assertEquals(200, (int) c.answer().getInteger("status"));
        }
        assertArrayEquals(b, arrived.toByteArray());
        OnPc.Call c = new OnPc.Call("id", id, "from", 2000, "length", 1001);
        plugin.sendPart(c);
        assertTrue(c.error(), c.error().contains("not in the piece"));
    }

    private JSObject ask(java.util.function.Consumer<OnPc.Call> how, OnPc.Call c) throws Exception {
        how.accept(c);
        assertEquals("", c.error());
        return c.answer();
    }

    /** Decision 740: what the computer has already is only counted; what it has not after all is read once more. */
    @Test
    public void whatIsSkippedCountsInTheSumAndCanGoAfterAll() throws Exception {
        byte[] b = film((3 << 20) + 5);
        String id = open("film.mp4");
        int first = next(id, 1000).answer().getInteger("length");
        assertEquals(sha(b, 1000, 2 << 20), ask(plugin::sendSkim, new OnPc.Call("id", id, "length", 2 << 20)).getString("sha256"));
        JSObject r = ask(plugin::sendAgain, new OnPc.Call("id", id, "at", 5000, "length", 70000));
        assertEquals(sha(b, 5000, 70000), r.getString("sha256"));
        post(id, false).answer();
        assertArrayEquals(java.util.Arrays.copyOfRange(b, 5000, 75000), arrived.toByteArray());
        int n = next(id, 8 << 20).answer().getInteger("length");
        assertEquals(b.length - first - (2 << 20), n);
        r = next(id, 1 << 20).answer();
        assertTrue(r.getBoolean("done"));
        assertEquals(sha(b, 0, b.length), r.getString("sha256"));
        for (long[] no : new long[][] { { -1, 5 }, { b.length - 4, 5 }, { 0, 9 << 20 }, { 0, 0 } }) {
            OnPc.Call c = new OnPc.Call("id", id, "at", no[0], "length", no[1]);
            plugin.sendAgain(c);
            assertTrue(c.error(), c.error().contains("not read yet"));
        }
        id = open("film.mp4");
        OnPc.Call c = new OnPc.Call("id", id, "length", b.length + 1);
        plugin.sendSkim(c);
        assertTrue(c.error(), c.error().contains("shorter"));
    }

    @Test
    public void theEndOfABackupHasItsListAndThePieces() throws Exception {
        for (boolean pieces : new boolean[] { true, false }) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            int before = 0;
            try (java.util.zip.ZipOutputStream z = new java.util.zip.ZipOutputStream(o)) {
                for (String n : pieces ? new String[] { "backup.json", "pieces.json" } : new String[] { "backup.json", "a.txt" }) {
                    z.flush();
                    before = o.size();
                    z.putNextEntry(new java.util.zip.ZipEntry(n));
                    z.write((n + " and more ").repeat(500).getBytes());
                    z.closeEntry();
                }
            }
            byte[] zip = o.toByteArray();
            Files.write(phone.dir.toPath().resolve("b.zip"), zip);
            String id = open("b.zip");
            byte[] end = java.util.Base64.getDecoder().decode(ask(plugin::sendTail, new OnPc.Call("id", id, "most", 1 << 20)).getString("data"));
            assertArrayEquals(java.util.Arrays.copyOfRange(zip, zip.length - end.length, zip.length), end);
            assertEquals(pieces ? 4 : 2, end[2] == 4 || end[2] == 3 ? 4 : 2);
            if (pieces) assertEquals(before, zip.length - end.length);
            assertEquals("longer than it may be", "", ask(plugin::sendTail, new OnPc.Call("id", id, "most", 50)).getString("data"));
            Files.write(phone.dir.toPath().resolve("b.zip"), java.util.Arrays.copyOf(zip, zip.length - 30));
            assertEquals("cut short", "", ask(plugin::sendTail, new OnPc.Call("id", open("b.zip"), "most", 1 << 20)).getString("data"));
        }
        phone.piped = true;
        assertEquals("a cloud", "", ask(plugin::sendTail, new OnPc.Call("id", open("b.zip"), "most", 1 << 20)).getString("data"));
    }

    @Test
    public void aFileThatChangesIsNotCalledWhole() throws Exception {
        film(3000);
        String id = open("film.mp4");
        assertEquals("", next(id, 2000).error());
        Files.write(phone.dir.toPath().resolve("film.mp4"), new byte[100], java.nio.file.StandardOpenOption.APPEND);
        OnPc.Call c = next(id, 2000);
        assertTrue(c.error(), c.error().contains("it grew"));

        film(3000);
        id = open("film.mp4");
        assertEquals("", next(id, 4000).error());
        assertTrue(new File(phone.dir, "film.mp4").setLastModified(1000_000));
        c = next(id, 4000);
        assertTrue(c.error(), c.error().contains("changed while it was read"));

        film(3000);
        phone.readable = 2500; // a cloud's file that stops half-way without an error
        id = open("film.mp4");
        assertEquals("", next(id, 4000).error());
        c = next(id, 4000);
        assertTrue(c.error(), c.error().contains("only 2500 of its 3000 bytes"));
        phone.readable = Long.MAX_VALUE;

        phone.breaksAt = 2000;
        id = open("film.mp4");
        assertEquals("", next(id, 2000).error());
        assertTrue(next(id, 2000).error().contains("the connection broke"));
    }

    @Test
    public void aSizeNobodySaysIsNoReasonToRefuse() throws Exception {
        byte[] b = film(3000);
        phone.states = -1;
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "film.mp4");
        plugin.sendOpen(c);
        assertEquals(-1, c.answer().getLong("size"));
        String id = c.answer().getString("id");
        assertEquals("", next(id, 4000).error());
        assertEquals(sha(b, 0, 3000), next(id, 4000).answer().getString("sha256"));
    }

    @Test
    public void notOverMobileDataWhenSaidSo() throws Exception {
        film(3000);
        String id = open("film.mp4");
        next(id, 4000).answer();
        metered = true;
        assertTrue(post(id, true).error().contains("mobile data"));
        assertEquals(0, arrived.size());
        assertEquals("", post(id, false).error()); // pc_write: the user asked for it now
        assertEquals(3000, arrived.size());
    }

    @Test
    public void aHangingPieceIsEndedAndCanGoAgain() throws Exception {
        byte[] b = film(3000);
        String id = open("film.mp4");
        next(id, 4000).answer();
        try (ServerSocket deaf = new ServerSocket(0, 5, InetAddress.getLoopbackAddress())) {
            Thread t = new Thread(() -> {
                try (Socket s = deaf.accept()) {
                    InputStream in = s.getInputStream();
                    while (in.read() >= 0) {} // hears it all and says nothing
                } catch (IOException ignored) {
                    // over
                }
            });
            t.start();
            OnPc.Call c = new OnPc.Call("id", id, "url", "http://127.0.0.1:" + deaf.getLocalPort() + "/", "timeoutMs", 60000);
            new Thread(() -> plugin.sendPost(c)).start();
            Thread.sleep(300);
            long began = System.currentTimeMillis();
            plugin.sendCancel(new OnPc.Call("id", id));
            assertFalse("".equals(c.error()));
            assertTrue(System.currentTimeMillis() - began < 5000);
        }
        assertEquals("", post(id, false).error());
        assertArrayEquals(b, arrived.toByteArray());
    }

    @Test
    public void closedOrThePageGoneNothingGoesOn() throws Exception {
        film(3000);
        String id = open("film.mp4");
        plugin.sendClose(new OnPc.Call("id", id));
        for (int i = 0; i < 100 && "".equals(next(id, 10).error()); i++) Thread.sleep(10);
        assertEquals("Stopped", next(id, 10).error());
        id = open("film.mp4");
        assertEquals("", next(id, 10).error());
        plugin = start(); // the page was loaded again
        assertEquals("Stopped", next(id, 10).error());
    }
}
