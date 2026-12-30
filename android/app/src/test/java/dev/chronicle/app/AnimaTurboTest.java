package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.json.JSONObject;
import org.junit.Test;

/** Decision 333: the engine's events are read whatever order their fields come in. */
public class AnimaTurboTest {
    @Test
    public void theDoneEventIsReadThoughItsFirstFieldIsCut() {
        // the line from the owner's log: the picture was made, and the app took this for a log line
        JSONObject e = AnimaTurbo.eventOf("{\"cut\":false,\"ev\":\"done\",\"h\":768,\"id\":\"t30356012031804\",\"msDecode\":54,\"msDraw\":14883,\"msLoad\":4112,\"msText\":613,\"w\":768}");
        assertNotNull(e);
        assertEquals("done", e.optString("ev"));
        assertEquals(768, e.optInt("w"));
        assertEquals("t30356012031804", e.optString("id"));
    }

    @Test
    public void everyEventTheEngineSends() {
        for (String line : new String[] {
            "{\"ev\":\"ready\",\"sizes\":[\"512x512\",\"768x768\"]}",
            "{\"ev\":\"progress\",\"id\":\"t1\",\"step\":3,\"total\":8}",
            "{\"ev\":\"preview\",\"h\":768,\"id\":\"t1\",\"step\":2,\"w\":768}",
            "{\"ev\":\"error\",\"id\":\"t1\",\"message\":\"cancelled\"}",
        }) {
            assertNotNull(line, AnimaTurbo.eventOf(line));
        }
    }

    @Test
    public void anEventAfterOtherTextOnItsLine() {
        JSONObject e = AnimaTurbo.eventOf("qnn: something {not json} then {\"cut\":true,\"ev\":\"done\",\"h\":512,\"id\":\"x\",\"w\":512}");
        assertNotNull(e);
        assertEquals(true, e.optBoolean("cut"));
    }

    @Test
    public void logLinesAreNotEvents() {
        assertNull(AnimaTurbo.eventOf("anima: picture handed to the app"));
        assertNull(AnimaTurbo.eventOf("qnn: QnnDsp <W> m_CFBCallbackInfoObj is not initialized, return emptyList"));
        assertNull(AnimaTurbo.eventOf("{\"id\":\"t1\",\"step\":3}")); // JSON, but no event
        assertNull(AnimaTurbo.eventOf("{ broken"));
    }

    @Test
    public void thePromptReaderIsKeptWhenTheMemoryFreeHoldsBoth() {
        long g = AnimaTurbo.GIB;
        long model = 4400L * 1024 * 1024; // text.bin, the four parts, the decoder and the embeddings: about 4.3 GB
        assertTrue("a 16 GB phone, as before", AnimaTurbo.keepText(15 * g + g / 2, 3 * g, model, false));
        assertTrue("a 12 GB phone with 7.5 GiB free (decision 346)", AnimaTurbo.keepText(11 * g, 15 * g / 2, model, false));
        assertFalse("too little free: the reader goes after each prompt", AnimaTurbo.keepText(11 * g, 6 * g, model, false));
        assertFalse("Android closed it for memory mid-picture with it kept before", AnimaTurbo.keepText(11 * g, 12 * g, model, true));
        assertTrue("a 16 GB phone keeps it whatever happened, as before", AnimaTurbo.keepText(15 * g + g / 2, 3 * g, model, true));
        assertFalse("no files read", AnimaTurbo.keepText(11 * g, 10 * g, 0, false));
    }

    @Test
    public void onlyAnEndForMemoryTurnsItOff() {
        assertTrue(AnimaTurbo.memoryEnd(GpuExit.LOW_MEMORY, 0));
        assertTrue("the low-memory killer as some phones report it", AnimaTurbo.memoryEnd(GpuExit.SIGNALED, GpuExit.SIGKILL));
        assertTrue("over Android 17's memory limit for one app", AnimaTurbo.memoryEnd(17, 0));
        assertTrue("no record (Android 10 and older)", AnimaTurbo.memoryEnd(null, 0));
        assertFalse("swiped away", AnimaTurbo.memoryEnd(GpuExit.USER_REQUESTED, 0));
        assertFalse(AnimaTurbo.memoryEnd(GpuExit.CRASH_NATIVE, 6));
        assertFalse(AnimaTurbo.memoryEnd(GpuExit.SIGNALED, 11));
        assertFalse(AnimaTurbo.memoryEnd(GpuExit.PACKAGE_UPDATED, 0));
        assertTrue("the same before 17 QPR2", AnimaTurbo.memoryEnd(GpuExit.reasonOf(GpuExit.OTHER, "MemoryLimiter:AnonSwap"), 0));
        assertFalse("OTHER alone says nothing about memory", AnimaTurbo.memoryEnd(GpuExit.OTHER, 0));
    }

    @Test
    public void theSwapIsAskedOnlyWithItsSwitchOn() throws Exception {
        JSONObject off = AnimaTurbo.withSwap(LocalDreamPlugin.turboRequest("a cat", 768, 768, 8, 3, "euler", false, 0), false);
        assertFalse(off.has("swapOne")); // the request as it was before the switch
        assertTrue(AnimaTurbo.withSwap(LocalDreamPlugin.turboRequest("a cat", 768, 768, 8, 3, "euler", false, 0), true).getBoolean("swapOne"));
    }
}
