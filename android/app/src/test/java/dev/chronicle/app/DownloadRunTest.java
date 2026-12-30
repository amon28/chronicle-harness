package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

/** Decision 606: after the app's screen was made anew, a download that still runs is taken over, not refused. */
public class DownloadRunTest {
    @Test
    public void aNewScreenTakesItOver() {
        ModelStorePlugin first = new ModelStorePlugin(), second = new ModelStorePlugin();
        ModelStorePlugin.Run run = new ModelStorePlugin.Run("/models/a.gguf", first, null);
        assertFalse("a second tap", run.takenOver("/models/a.gguf", first));
        assertFalse("another file under the same id", run.takenOver("/models/b.gguf", second));
        assertTrue(run.takenOver("/models/a.gguf", second));
        assertFalse(run.takenOver("/models/a.gguf", second));
        run.stop.set(true);
        assertFalse("paused, it is ending", run.takenOver("/models/a.gguf", first));
    }

    /** Two that wait for a network keep their places: in the middle of an outage the next one would use up its tries. */
    @Test
    public void theQueueStaysAQueueWhileTwoWait() throws Exception {
        CountDownLatch end = new CountDownLatch(1), next = new CountDownLatch(1), unknown = new CountDownLatch(1), mobile = new CountDownLatch(1), third = new CountDownLatch(1);
        for (int i = 0; i < 2; i++) ModelStorePlugin.places(true).execute(() -> hold(end));
        ModelStorePlugin.places(true).execute(next::countDown);
        ModelStorePlugin.places(null).execute(unknown::countDown); // no network at the tap
        ModelStorePlugin.places(false).execute(() -> {
            mobile.countDown();
            hold(end);
        });
        ModelStorePlugin.places(false).execute(() -> hold(end));
        ModelStorePlugin.places(false).execute(third::countDown);
        assertTrue("begun on mobile data, on purpose: it does not queue behind what waits for Wi-Fi", mobile.await(5, TimeUnit.SECONDS));
        assertFalse(next.await(200, TimeUnit.MILLISECONDS));
        assertFalse(unknown.await(50, TimeUnit.MILLISECONDS));
        assertFalse("two of them at a time too", third.await(50, TimeUnit.MILLISECONDS));
        end.countDown();
        assertTrue(next.await(5, TimeUnit.SECONDS) && unknown.await(5, TimeUnit.SECONDS) && third.await(5, TimeUnit.SECONDS));
    }

    private static void hold(CountDownLatch l) {
        try {
            l.await();
        } catch (InterruptedException ignored) {
        }
    }
}
