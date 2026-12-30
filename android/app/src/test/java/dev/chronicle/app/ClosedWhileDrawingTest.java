package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.FakeMemory;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import com.getcapacitor.JSObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.lang.reflect.Field;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Test;

/**
 * Decision 722: the app's screen goes away for good while a picture is drawn. Nobody gets it any more: the engine (its
 * memory, and the port the next one needs when the app is opened again) goes at once, not when the picture is done.
 */
public class ClosedWhileDrawingTest {
    private final OnPc.App app = new OnPc.App() {
        @Override public Object getSystemService(String name) { return new FakeMemory(); }

        @Override
        public ApplicationInfo getApplicationInfo() {
            ApplicationInfo a = new ApplicationInfo();
            a.nativeLibraryDir = dir.getPath();
            return a;
        }
    };
    private final ServerSocket port = new ServerSocket(18081, 5, InetAddress.getByName("127.0.0.1"));
    private final CountDownLatch draws = new CountDownLatch(1);
    private final Process engine = new ProcessBuilder("sleep", "60").start();

    public ClosedWhileDrawingTest() throws IOException {
        // the engine's server: well, and one step of the picture; the next one takes long
        Thread t = new Thread(() -> {
            while (!port.isClosed()) {
                try {
                    Socket s = port.accept();
                    String asked = new BufferedReader(new InputStreamReader(s.getInputStream())).readLine();
                    boolean health = asked != null && asked.contains("/health");
                    String body = health ? "" : "data: {\"type\":\"progress\",\"step\":1,\"total_steps\":20}\n\n";
                    s.getOutputStream().write(("HTTP/1.1 200 OK\r\nConnection: close\r\n" + (health ? "Content-Length: 0\r\n" : "Content-Type: text/event-stream\r\n") + "\r\n" + body).getBytes(StandardCharsets.UTF_8));
                    s.getOutputStream().flush();
                    if (health) s.close();
                } catch (IOException e) {
                    return;
                }
            }
        });
        t.setDaemon(true);
        t.start();
    }

    @After
    public void clean() throws IOException {
        port.close();
        engine.destroyForcibly();
        app.remove();
    }

    private static Field field(String name) throws Exception {
        Field f = LocalDreamPlugin.class.getDeclaredField(name);
        f.setAccessible(true);
        return f;
    }

    @Test
    public void theEngineGoesAtOnce() throws Exception {
        LocalDreamPlugin p = new LocalDreamPlugin() {
            @Override public Context getContext() { return app; }
            @Override protected void notifyListeners(String event, JSObject d) { if (event.equals("progress")) draws.countDown(); }
        };
        field("server").set(p, engine);
        field("serverModel").set(p, "cpu:toon");
        OnPc.Call c = new OnPc.Call("id", "g1", "kind", "sd15", "name", "toon", "prompt", "a red bicycle");
        p.generate(c);
        assertTrue("it draws", draws.await(20, TimeUnit.SECONDS));
        p.handleOnDestroy();
        assertEquals("cancelled", c.error());
        assertTrue("the engine is gone", engine.waitFor(10, TimeUnit.SECONDS));
        // one that waited in Capacitor's own queue comes after the end: no engine is started for it
        p.generate(new OnPc.Call("id", "g2", "kind", "sd15", "name", "toon", "prompt", "a green bicycle"));
        assertTrue(((ExecutorService) field("worker").get(p)).awaitTermination(20, TimeUnit.SECONDS));
        assertFalse(engine.isAlive());
    }

    /** Closed while the engine starts (it can take minutes), and one more call comes just then: the Stop stays a Stop. */
    @Test
    public void aCallThatComesMeanwhileDoesNotTakeTheStopBack() throws Exception {
        port.close(); // this engine never gets ready
        File exe = new File(app.dir, "libstable_diffusion_core.so");
        Files.writeString(exe.toPath(), "#!/bin/sh\nexec sleep 25\n");
        assertTrue(exe.setExecutable(true));
        File m = ModelStorePlugin.inDir(app, "toon");
        assertTrue(m.mkdirs() && new File(m, "unet.mnn").createNewFile());
        LocalDreamPlugin p = new LocalDreamPlugin() {
            @Override public Context getContext() { return app; }
            @Override protected void notifyListeners(String event, JSObject d) { if (event.equals("engineStart")) draws.countDown(); }
        };
        OnPc.Call c = new OnPc.Call("id", "g1", "kind", "sd15", "name", "toon", "prompt", "a red bicycle");
        p.generate(c);
        assertTrue("it starts", draws.await(20, TimeUnit.SECONDS));
        Thread.sleep(200);
        p.handleOnDestroy();
        Thread.sleep(20);
        p.generate(new OnPc.Call("id", "late", "kind", "sd15", "name", "toon", "prompt", "a green bicycle"));
        assertTrue("the engine is gone", ((ExecutorService) field("worker").get(p)).awaitTermination(10, TimeUnit.SECONDS));
        assertEquals("cancelled", c.error());
    }
}
