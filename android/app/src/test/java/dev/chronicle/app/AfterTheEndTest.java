package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import com.getcapacitor.PluginCall;
import java.io.IOException;
import java.lang.reflect.Field;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Test;

/**
 * Decision 722: a call that waited in Capacitor's own queue still comes after the end of the plugins (as 708 for the chat
 * models). An error there ends the app, and what waited for its turn is not begun for a page that is gone.
 */
public class AfterTheEndTest {
    private final OnPc.App app = new OnPc.App();

    public AfterTheEndTest() throws IOException {}

    @After
    public void clean() { app.remove(); }

    private static ExecutorService worker(Object p, Class<?> c, String name) throws Exception {
        Field f = c.getDeclaredField(name);
        f.setAccessible(true);
        return (ExecutorService) f.get(p);
    }

    @Test
    public void theVoiceOfThisPhone() throws Exception {
        NeuVoicePlugin p = new NeuVoicePlugin() { @Override public Context getContext() { return app; } };
        p.handleOnDestroy();
        p.say(new OnPc.Call("id", "a", "pieces", new com.getcapacitor.JSArray()));
        p.warm(new OnPc.Call("voice", "amelia"));
        p.forget(new OnPc.Call());
        assertTrue(worker(p, NeuVoicePlugin.class, "work").awaitTermination(20, TimeUnit.SECONDS));
    }

    private static PluginCall write(String id) { return new OnPc.Call("id", id, "source", "/none.mp3", "folder", "asr"); }

    @Test
    public void writingDown() throws Exception {
        CountDownLatch on = new CountDownLatch(1), go = new CountDownLatch(1);
        AsrPlugin p = new AsrPlugin() {
            @Override
            public Context getContext() { // the first one is at work
                on.countDown();
                try {
                    assertTrue(go.await(20, TimeUnit.SECONDS));
                } catch (InterruptedException e) {
                    throw new AssertionError(e);
                }
                return app;
            }
        };
        OnPc.Call a = (OnPc.Call) write("a"), b = (OnPc.Call) write("b");
        p.transcribe(a);
        p.transcribe(b);
        assertTrue(on.await(20, TimeUnit.SECONDS));
        p.handleOnDestroy();
        p.transcribe(write("late"));
        go.countDown();
        assertTrue(worker(p, AsrPlugin.class, "worker").awaitTermination(20, TimeUnit.SECONDS));
        for (OnPc.Call c : List.of(a, b)) assertEquals("not begun", true, c.answer().optBoolean("cancelled"));
    }
}
