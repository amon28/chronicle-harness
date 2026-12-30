package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import com.getcapacitor.JSObject;
import java.io.File;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** The app's own update (decision 767): its file fits, comes whole, and does not stay on the phone when it did not. */
public class UpdaterTest {
    private OnPc.App app;
    private ServerSocket server;
    private File apk;
    private long free = 10L << 30;
    /** What the server says the file has, and what it sends of it. */
    private volatile long says;
    private volatile byte[] sends;

    private final UpdaterPlugin plugin = new UpdaterPlugin() {
        @Override protected void notifyListeners(String event, JSObject data) {}
        @Override long free(File at) { return free; }
    };

    @Before
    public void up() throws Exception {
        app = new OnPc.App();
        apk = new File(app.getCacheDir(), "chronicle.apk");
        server = new ServerSocket(0, 9, InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(() -> {
            while (true) {
                try (Socket s = server.accept()) {
                    s.setSoTimeout(5000);
                    java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(s.getInputStream()));
                    while (!r.readLine().isEmpty()) {}
                    OutputStream o = s.getOutputStream();
                    o.write(("HTTP/1.1 200 OK\r\n" + (says < 0 ? "" : "Content-Length: " + says + "\r\n") + "Connection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    o.write(sends);
                    o.flush();
                } catch (Exception e) {
                    if (server.isClosed()) return;
                }
            }
        });
        t.setDaemon(true);
        t.start();
    }

    @After
    public void down() throws Exception {
        server.close();
        app.remove();
    }

    private void get() throws Exception {
        plugin.download("http://127.0.0.1:" + server.getLocalPort() + "/chronicle.apk", "", apk);
    }

    @Test
    public void itComesWhole() throws Exception {
        sends = new byte[300_000];
        sends[299_999] = 7;
        says = sends.length;
        get();
        assertArrayEquals(sends, Files.readAllBytes(apk.toPath()));
        free = (64L << 20) + 100_000; // the one from before makes room for it
        get();
        assertArrayEquals(sends, Files.readAllBytes(apk.toPath()));
    }

    /** Filled to its last byte, the phone can lose the app's whole database (decision 751). */
    @Test
    public void anUpdateThatDoesNotFitIsNotBegun() {
        sends = new byte[300_000];
        says = 400L << 20;
        free = 420L << 20;
        Exception e = assertThrows(Exception.class, this::get);
        assertTrue(e.getMessage(), e.getMessage().startsWith("There is not enough room on the phone for the update: it has 400 MB, and 420 MB are free"));
        assertFalse(apk.exists());
    }

    /** A server that does not say how much it is: it stops on the way. */
    @Test
    public void anUpdateOfUnknownSizeStopsInTime() throws Exception {
        says = -1;
        sends = new byte[300_000];
        get();
        assertArrayEquals(sends, Files.readAllBytes(apk.toPath()));
        free = 47L << 20;
        assertTrue(assertThrows(Exception.class, this::get).getMessage().startsWith("There is not enough room on the phone for the update: 47 MB are free"));
        assertFalse(apk.exists());
        free = 0; // Android does not say
        get();
    }

    /** Closed and opened again, the app has a new page and a new plugin, and the download goes on: a second one would write into the same file. */
    @Test
    public void aSecondOneWaitsForTheFirst() throws Exception {
        sends = new byte[10];
        says = 10;
        java.util.concurrent.CountDownLatch begun = new java.util.concurrent.CountDownLatch(1), go = new java.util.concurrent.CountDownLatch(1);
        class Page extends UpdaterPlugin {
            @Override public android.content.Context getContext() { return app; }
            @Override protected void notifyListeners(String event, JSObject data) {}
            @Override long free(File at) {
                begun.countDown();
                try {
                    go.await(9, java.util.concurrent.TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    // the test is over
                }
                return 0;
            }
        }
        String url = "http://127.0.0.1:" + server.getLocalPort() + "/chronicle.apk";
        OnPc.Call one = new OnPc.Call("url", url), two = new OnPc.Call("url", url);
        new Page().install(one);
        assertTrue(begun.await(9, java.util.concurrent.TimeUnit.SECONDS));
        try {
            new Page().install(two);
            assertEquals("Already downloading", two.error());
        } finally {
            go.countDown();
        }
        assertEquals("That didn't look like an app file", one.error());
        OnPc.Call three;
        do { // it is free again, a moment after the answer
            new Page().install(three = new OnPc.Call("url", url));
        } while (three.error().equals("Already downloading"));
        assertEquals("That didn't look like an app file", three.error());
    }

    @Test
    public void aHalfOneDoesNotStay() {
        sends = new byte[300_000];
        says = 2_000_000;
        assertThrows(Exception.class, this::get);
        assertFalse("300 KB here, hundreds of MB on a phone", apk.exists());
        sends = new byte[10]; // a page of an error
        says = 10;
        assertEquals("That didn't look like an app file", assertThrows(Exception.class, this::get).getMessage());
        assertFalse(apk.exists());
    }

    /** Installed: Android has its own copy, and this one stayed in the cache as long as Android let it. */
    @Test
    public void whatWasInstalledGoesAtTheNextStart() throws Exception {
        Files.write(apk.toPath(), new byte[10]);
        UpdaterPlugin.installed(apk, apk.lastModified() - 5000); // still to be installed
        assertTrue(apk.exists());
        UpdaterPlugin.installed(apk, apk.lastModified() + 5000);
        assertFalse(apk.exists());
    }
}
