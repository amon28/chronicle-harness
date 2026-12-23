package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.reflect.InvocationTargetException;
import org.junit.Test;

/** Decision 610: which plugin call an error on the plugin thread came from, as Capacitor wraps it. */
public class CulpritTest {
    @CapacitorPlugin(name = "Fake")
    public static class FakePlugin extends Plugin {
        @PluginMethod
        public void boom(PluginCall call) {
            helper();
        }

        void helper() {
            throw new IllegalStateException("no \"picture\"\n");
        }
    }

    private static Throwable thrown() throws Exception {
        try {
            FakePlugin.class.getMethod("boom", PluginCall.class).invoke(new FakePlugin(), (Object) null);
        } catch (InvocationTargetException e) {
            return new RuntimeException(e);
        }
        throw new AssertionError("it did not fail");
    }

    @Test
    public void theMethodThePageCalledIsFoundUnderItsHelpers() throws Exception {
        assertArrayEquals(new String[] { "Fake", "boom" }, CrashLog.culprit(thrown()));
    }

    @Test
    public void whatThePageIsTold() throws Exception {
        org.json.JSONObject o = new org.json.JSONObject(CrashLog.said(thrown(), 42));
        assertEquals("Fake", o.getString("plugin"));
        assertEquals("boom", o.getString("method"));
        assertEquals("IllegalStateException: no \"picture\"\n", o.getString("why"));
        assertEquals(42, o.getLong("at"));
    }

    @Test
    public void anErrorFromElsewhereNamesNoCall() {
        assertNull(CrashLog.culprit(new RuntimeException("x")));
        assertNull(CrashLog.said(new RuntimeException("x"), 1));
    }
}
