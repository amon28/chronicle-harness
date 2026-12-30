package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.ComponentCallbacks;
import android.content.Context;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.google.ai.edge.litertlm.Backend;
import com.google.ai.edge.litertlm.Engine;
import com.google.ai.edge.litertlm.EngineConfig;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.file.Files;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * Decision 708: the app's screen goes away for good while a model loads for a reply. The page that asked is gone with it:
 * no reply may begin then, nor a load for one that waited. Only put away (Home), the reply comes as before.
 */
public class ClosedWhileLoadingTest {
    private final List<String> said = new CopyOnWriteArrayList<>(); // "<event> <id> <how it stopped, or the error>"
    private final OnPc.App app;

    public ClosedWhileLoadingTest() throws IOException {
        app = new OnPc.App() {
            @Override public void registerComponentCallbacks(ComponentCallbacks c) {}
            @Override public void unregisterComponentCallbacks(ComponentCallbacks c) {}
        };
    }

    @Before
    public void phone() {
        KeepLoadedReceiver.onPc = new KeepLoadedTest.Phone();
    }

    @After
    public void clean() {
        KeepLoadedReceiver.onPc = null;
        app.remove();
    }

    private void heard(String event, JSObject d) {
        said.add((event + " " + d.optString("id") + " " + d.optString("stopped") + d.optString("message")).trim());
    }

    private static void ended(Object plugin) throws Exception {
        ExecutorService w = (ExecutorService) value(plugin, "worker");
        if (!w.isShutdown()) w.submit(() -> {}).get(20, TimeUnit.SECONDS);
        else assertTrue(w.awaitTermination(20, TimeUnit.SECONDS));
    }

    private static Object value(Object of, String name) throws Exception {
        Class<?> c = of instanceof LlamaPlugin ? LlamaPlugin.class : LocalLlmPlugin.class;
        Field f = c.getDeclaredField(name);
        f.setAccessible(true);
        return f.get(of);
    }

    private static void set(Object of, String name, Object v) throws Exception {
        Field f = LocalLlmPlugin.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(of, v);
    }

    // ---------- llama.cpp, with the stand-in engine ----------

    private LlamaPlugin llama() throws Exception {
        ThreadCountTest.engine();
        LlamaPlugin p = new LlamaPlugin() {
            @Override public Context getContext() { return app; }
            @Override protected void notifyListeners(String event, JSObject d) { heard(event, d); }
        };
        p.load();
        return p;
    }

    private File model(String name) throws Exception {
        File f = ModelStorePlugin.inDir(app, name);
        Files.write(f.toPath(), new byte[1]);
        return f;
    }

    private static void ask(LlamaPlugin p, String id, String model) throws Exception {
        OnPc.Call c = new OnPc.Call("id", id, "name", model, "messages", new JSArray().put(new JSONObject().put("role", "user").put("content", "Hello")));
        p.chat(c);
        assertEquals("", c.error());
    }

    /** The engine is in the middle of loading this file. */
    private static void loading(File f) throws Exception {
        File on = new File(f.getPath() + ".on");
        for (int i = 0; i < 1000 && !on.exists(); i++) Thread.sleep(10);
        assertTrue("it loads", on.exists());
    }

    private static void loaded(File f) throws Exception {
        Files.write(new File(f.getPath() + ".go").toPath(), new byte[0]);
    }

    @Test
    public void closedWhileItLoadsNoReplyBegins() throws Exception {
        LlamaPlugin p = llama();
        File f = model("waits.gguf"), next = model("waits-next.gguf");
        loaded(next);
        ask(p, "a", "waits.gguf");
        ask(p, "b", "waits-next.gguf");
        loading(f);
        p.handleOnDestroy();
        loaded(f);
        ended(p);
        assertEquals("nothing is written for nobody", List.of("done a cancelled", "done b cancelled"), said);
        assertEquals("and the reply that waited loads nothing", false, new File(next.getPath() + ".on").exists());
        assertEquals("the model is gone", 0L, value(p, "handle"));
    }

    @Test
    public void anotherModelInMemoryClosedWhileTheNextOneLoads() throws Exception {
        LlamaPlugin p = llama();
        model("a.gguf");
        File f = model("waits.gguf");
        ask(p, "first", "a.gguf");
        ask(p, "second", "waits.gguf");
        loading(f);
        p.handleOnDestroy();
        loaded(f);
        ended(p);
        assertEquals(List.of("token first", "done first", "done second cancelled"), said);
    }

    @Test
    public void onlyPutAwayTheReplyComes() throws Exception {
        LlamaPlugin p = llama();
        File f = model("waits.gguf");
        ask(p, "a", "waits.gguf");
        loading(f);
        p.handleOnStop();
        loaded(f);
        ended(p);
        assertEquals(List.of("token a", "done a"), said);
        // and the app opened anew: the old screen's plugin ends, the new one's replies are its own
        p.handleOnDestroy();
        ended(p);
        said.clear();
        LlamaPlugin again = llama();
        ask(again, "a", "waits.gguf");
        ended(again);
        assertEquals(List.of("token a", "done a"), said);
        again.handleOnDestroy();
        ended(again);
    }

    /** A call that waited in Capacitor's own queue still comes after the end of the plugins: no error, which would end the app. */
    @Test
    public void aRequestAfterTheEndIsDropped() throws Exception {
        LlamaPlugin p = llama();
        model("waits.gguf");
        p.handleOnDestroy();
        ask(p, "late", "waits.gguf");
        ended(p);
        assertEquals(List.of(), said);
    }

    // ---------- LiteRT-LM: its engine is made but never started here, so a reply that begins fails with its words ----------

    private LocalLlmPlugin litert(CountDownLatch on, CountDownLatch go) throws Exception {
        LocalLlmPlugin p = new LocalLlmPlugin() {
            @Override
            public Context getContext() {
                if (!Thread.currentThread().getName().startsWith("pool-")) return app;
                on.countDown(); // (the worker looks for the model's file: it loads)
                try {
                    assertTrue(go.await(20, TimeUnit.SECONDS));
                } catch (InterruptedException e) {
                    throw new AssertionError(e);
                }
                return app;
            }

            @Override protected void notifyListeners(String event, JSObject d) { heard(event, d); }
        };
        p.load();
        File f = model("gemma.litertlm");
        set(p, "engine", new Engine(new EngineConfig(f.getPath(), new Backend.CPU(2, null), null, null, 4096, null, app.getCacheDir().getPath())));
        set(p, "loadedName", "gemma.litertlm");
        set(p, "loadedBackend", "cpu");
        set(p, "loadedTokens", 4096);
        return p;
    }

    private static void ask(LocalLlmPlugin p, String id) throws Exception {
        OnPc.Call c = new OnPc.Call("id", id, "key", "k", "name", "gemma.litertlm", "prompt", "Hello");
        p.chat(c);
        assertEquals("", c.error());
    }

    @Test
    public void liteRtTheSame() throws Exception {
        CountDownLatch on = new CountDownLatch(1), go = new CountDownLatch(1);
        LocalLlmPlugin p = litert(on, go);
        ask(p, "a");
        ask(p, "b");
        assertTrue(on.await(20, TimeUnit.SECONDS));
        p.handleOnDestroy();
        go.countDown();
        ended(p);
        assertEquals("nothing begins for nobody", List.of("done a cancelled", "done b cancelled"), said);
    }

    /** A call that waited in Capacitor's own queue still comes after the end of the plugins. */
    @Test
    public void liteRtARequestAfterTheEndIsDropped() throws Exception {
        CountDownLatch on = new CountDownLatch(1), go = new CountDownLatch(0);
        LocalLlmPlugin p = litert(on, go);
        p.handleOnDestroy();
        ask(p, "late");
        ended(p);
        assertEquals(List.of(), said);
    }

    @Test
    public void liteRtOnlyPutAwayTheReplyBegins() throws Exception {
        CountDownLatch on = new CountDownLatch(1), go = new CountDownLatch(1);
        LocalLlmPlugin p = litert(on, go);
        ask(p, "a");
        assertTrue(on.await(20, TimeUnit.SECONDS));
        p.handleOnStop();
        go.countDown();
        ended(p);
        assertEquals("it went on to the engine, which was never started here", 1, said.size());
        assertTrue(said.get(0), said.get(0).startsWith("error a "));
    }
}
