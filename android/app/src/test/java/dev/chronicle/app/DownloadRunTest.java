package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Decision 606: after the app's screen was made anew, a download that still runs is taken over, not refused. */
public class DownloadRunTest {
    @Test
    public void aNewScreenTakesItOver() {
        ModelStorePlugin first = new ModelStorePlugin(), second = new ModelStorePlugin();
        ModelStorePlugin.Run run = new ModelStorePlugin.Run("/models/a.gguf", first);
        assertFalse("a second tap", run.takenOver("/models/a.gguf", first));
        assertFalse("another file under the same id", run.takenOver("/models/b.gguf", second));
        assertTrue(run.takenOver("/models/a.gguf", second));
        assertFalse(run.takenOver("/models/a.gguf", second));
        run.stop.set(true);
        assertFalse("paused, it is ending", run.takenOver("/models/a.gguf", first));
    }
}
