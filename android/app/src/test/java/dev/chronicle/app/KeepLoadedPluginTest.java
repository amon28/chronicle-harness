package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

import android.content.ComponentCallbacks;
import android.content.ComponentCallbacks2;
import android.content.Context;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.lang.reflect.Field;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Test;

/** The text engine itself (LocalLlmPlugin): Android's "in the background" signal and the model in memory. */
public class KeepLoadedPluginTest {
    private ComponentCallbacks2 android;
    private final OnPc.App app;
    private final KeepLoadedTest.Phone phone = new KeepLoadedTest.Phone();

    public KeepLoadedPluginTest() throws IOException {
        app = new OnPc.App() {
            @Override public void registerComponentCallbacks(ComponentCallbacks c) { android = (ComponentCallbacks2) c; }
            @Override public void unregisterComponentCallbacks(ComponentCallbacks c) {}
        };
        KeepLoadedReceiver.onPc = phone;
        phone.now = 100 * KeepLoadedTest.MIN; // the last request was long ago
    }

    private final LocalLlmPlugin engine = new LocalLlmPlugin() {
        @Override public Context getContext() { return app; }
    };

    private static Field field(String name) throws Exception {
        Field f = LocalLlmPlugin.class.getDeclaredField(name);
        f.setAccessible(true);
        return f;
    }

    private String inMemory() throws Exception {
        ((ExecutorService) field("worker").get(engine)).submit(() -> {}).get(5, TimeUnit.SECONDS);
        return (String) field("loadedName").get(engine);
    }

    @After
    public void clean() {
        KeepLoadedReceiver.onPc = null;
        app.remove();
    }

    private void loaded() throws Exception {
        engine.load();
        field("loadedName").set(engine, "gemma.litertlm");
        field("loadedSize").set(engine, 2L << 30);
    }

    private JSObject status() throws Exception {
        OnPc.Call c = new OnPc.Call();
        engine.status(c);
        return c.answer();
    }

    @Test
    public void theSignalThatTheAppIsInTheBackgroundLeavesTheModel() throws Exception {
        loaded();
        engine.handleOnStop();
        android.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND);
        assertEquals("gemma.litertlm", inMemory());
        assertEquals(phone.free, status().getJSONObject("kept").getLong("free"));
        engine.handleOnStart();
        assertEquals(0, phone.alarm);
    }

    @Test
    public void itGoesAtOnceWhenMemoryIsLow() throws Exception {
        loaded();
        phone.free = 1L << 30;
        engine.handleOnStop();
        android.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND);
        assertEquals("", inMemory());
    }

    @Test
    public void switchedOffTheSignalLetsItGo() throws Exception {
        loaded();
        phone.on = false;
        engine.handleOnStop();
        android.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND);
        assertEquals("", inMemory());
    }

    @Test
    public void llamaCppTheSame() throws Exception {
        LlamaPlugin llama = new LlamaPlugin() {
            @Override public Context getContext() { return app; }
        };
        llama.load();
        Field name = LlamaPlugin.class.getDeclaredField("loadedName"), size = LlamaPlugin.class.getDeclaredField("loadedSize"), worker = LlamaPlugin.class.getDeclaredField("worker");
        for (Field f : new Field[] { name, size, worker }) f.setAccessible(true);
        name.set(llama, "qwen.gguf");
        size.set(llama, 2L << 30);
        llama.handleOnStop();
        android.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND);
        ((ExecutorService) worker.get(llama)).submit(() -> {}).get(5, TimeUnit.SECONDS);
        assertEquals("qwen.gguf", name.get(llama));
        phone.free = 0;
        android.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND);
        ((ExecutorService) worker.get(llama)).submit(() -> {}).get(5, TimeUnit.SECONDS);
        assertEquals("", name.get(llama));
    }

    @Test
    public void whatThePageChoseIsKeptForTheNextStart() throws Exception {
        LlamaPlugin llama = new LlamaPlugin() {
            @Override public Context getContext() { return app; }
        };
        OnPc.Call c = new OnPc.Call("on", false);
        llama.keepLoaded(c);
        c.answer();
        c = new OnPc.Call("minutes", 5);
        llama.keepLoaded(c);
        c.answer();
        assertEquals(java.util.Map.of("on", "0", "minutes", "5"), app.saved.get("keep-loaded"));
    }
}
