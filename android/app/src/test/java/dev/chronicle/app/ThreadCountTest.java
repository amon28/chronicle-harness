package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assume.assumeTrue;

import android.content.Context;
import com.getcapacitor.JSObject;
import java.io.File;
import java.lang.reflect.Field;
import java.nio.file.Files;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

/** Decision 685: another thread count is set on the model in memory; it was loaded again for it. With the stand-in engine of BridgeTest. */
public class ThreadCountTest {
    private static final int MANY = Math.max(8, LlamaPlugin.fastCores());

    @Test
    public void anotherThreadCountLoadsNothing() throws Exception {
        engine();
        OnPc.App app = new OnPc.App() {
            @Override
            public void registerComponentCallbacks(android.content.ComponentCallbacks c) {}
        };
        KeepLoadedReceiver.onPc = new KeepLoadedTest.Phone();
        LlamaPlugin p = new LlamaPlugin() {
            @Override
            public Context getContext() {
                return app;
            }
        };
        p.load(); // as Capacitor does
        try {
            for (String n : new String[] { "a.gguf", "b.gguf" }) Files.write(ModelStorePlugin.inDir(app, n).toPath(), new byte[1]);
            // the CPU: loaded with 1, then 8, then the phone's own count
            JSObject r = load(p, "name", "a.gguf", "threads", 1);
            assertEquals("loaded with 1", "1 0 1", seen(r));
            r = load(p, "name", "a.gguf", "threads", 8);
            assertEquals("the same load, 8 set on it, and the model says 8", "1 8 8", seen(r));
            assertEquals("the chat is read as after a load with it", MANY, r.getInt("setThreadsBatch"));
            r = load(p, "name", "a.gguf", "threads", 0);
            assertEquals("1 " + LlamaPlugin.bigCores() + " " + LlamaPlugin.bigCores(), seen(r));
            assertEquals(Math.max(LlamaPlugin.bigCores(), LlamaPlugin.fastCores()), r.getInt("setThreadsBatch"));
            // the GPU: 2, what the speed test found, the model's own setting before it
            r = load(p, "name", "a.gguf", "backend", "gpu");
            assertEquals("somewhere else: loaded", "2 0 2", seen(r));
            assertEquals("2 4 4", seen(load(p, "name", "a.gguf", "backend", "gpu", "gpuThreads", 4)));
            assertEquals("2 6 6", seen(load(p, "name", "a.gguf", "backend", "gpu", "gpuThreads", 4, "threads", 6)));
            assertEquals("2 2 2", seen(load(p, "name", "a.gguf", "backend", "gpu")));
            assertEquals("the NPU", "2 0 2", seen(load(p, "name", "a.gguf", "backend", "npu")));
            assertEquals("2 1 1", seen(load(p, "name", "a.gguf", "backend", "npu", "gpuThreads", 1)));
            // with anything else changed it loads
            assertEquals("a longer chat", "3 0 3", seen(load(p, "name", "a.gguf", "threads", 3, "ctx", 8192)));
            r = load(p, "name", "b.gguf", "threads", 5, "ctx", 8192);
            assertEquals("another model", "5 0 5", seen(r));
            assertEquals("the one before was gone before its chat was forced to the storage (decision 690)", "begin free end", r.optString("letGo"));
        } finally {
            OnPc.Call c = new OnPc.Call();
            p.unload(c);
            c.answer();
            KeepLoadedReceiver.onPc = null;
            app.remove();
        }
    }

    /** "<threads of the last load> <threads set since> <threads the plugin says>" */
    private static String seen(JSObject r) {
        return r.optInt("loadThreads") + " " + r.optInt("setThreads") + " " + r.optInt("threads");
    }

    private static JSObject load(LlamaPlugin p, Object... args) throws Exception {
        OnPc.Call c = new OnPc.Call(args);
        p.load(c);
        assertEquals("", c.error());
        return c.answer();
    }

    /** The app's own bridge (chronicle_llama.cpp) with the stand-in engine, in this process. */
    static void engine() throws Exception {
        assumeTrue("Linux only", System.getProperty("os.name").equals("Linux"));
        File home = new File(System.getProperty("java.home"), "include"), cpp = new File("src/main/cpp").getCanonicalFile(); // Gradle runs tests in android/app
        assumeTrue("no JDK", new File(home, "jni.h").isFile());
        File lib = File.createTempFile("bridge", ".so");
        try {
            Process g;
            try {
                g = new ProcessBuilder("g++", "-std=c++17", "-shared", "-fPIC", "-I" + home, "-I" + home + "/linux", "-I" + cpp, cpp + "/chronicle_llama.cpp", cpp + "/host-test/fake_llama_engine.cpp", "-o", lib.getPath()).inheritIO().start();
            } catch (java.io.IOException e) {
                assumeTrue("no g++", false);
                return;
            }
            assertEquals(true, g.waitFor(3, TimeUnit.MINUTES));
            assertEquals(0, g.exitValue());
            System.load(lib.getPath());
        } finally {
            lib.delete();
        }
        Field f = LlamaPlugin.class.getDeclaredField("libLoaded");
        f.setAccessible(true);
        f.set(null, true);
    }
}
