package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import org.junit.Test;

/** Decision 336: the last four getLong calls (the Anima Turbo seed among them) read whole numbers through Args.whole. */
public class ArgsTest {
    private static PluginCall call(String json) throws Exception {
        return new PluginCall(null, "LocalDream", "1", "generate", new JSObject(json));
    }

    @Test
    public void aSeedThatFitsAnIntIsReadNotDropped() throws Exception {
        PluginCall c = call("{\"seed\":12345}");
        assertNull("Capacitor's own getLong drops it (the bug)", c.getLong("seed"));
        assertEquals(Long.valueOf(12345), Args.whole(c, "seed"));
    }

    @Test
    public void largeZeroAndMissingNumbers() throws Exception {
        assertEquals(Long.valueOf(1733300000000L), Args.whole(call("{\"mtime\":1733300000000}"), "mtime"));
        assertEquals(Long.valueOf(0), Args.whole(call("{\"seed\":0}"), "seed"));
        assertEquals(Long.valueOf(2147483647L), Args.whole(call("{\"seed\":2147483647}"), "seed"));
        assertNull(Args.whole(call("{}"), "seed"));
        assertNull(Args.whole(call("{\"seed\":\"x\"}"), "seed"));
        assertEquals(7L, Args.whole(call("{}"), "size", 7L));
        assertEquals(10485760L, Args.whole(call("{\"inline\":10485760}"), "inline", 1L));
    }

    @Test
    public void theAnimaTurboRequestCarriesTheSeedAsked() throws Exception {
        assertEquals(12345, LocalDreamPlugin.turboRequest("a cat", 768, 768, 8, Args.whole(call("{\"seed\":12345}"), "seed"), "euler", false, 0).getLong("seed"));
    }
}
