package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** When a hidden page of the assistant's browser rests, and that nobody ever waits on a resting one. */
public class BrowserRestTest {
    /** A browser with a clock moved by hand. */
    private static final class Fake implements BrowserRest.Page {
        long t = 1000;
        boolean gone, shown, loading, sound;
        boolean paused;
        int looks;
        final List<Object[]> timers = new ArrayList<>(); // [when, what]
        final BrowserRest rest;

        Fake(boolean on) {
            rest = new BrowserRest(this, on);
        }

        @Override
        public long now() {
            return t;
        }

        @Override
        public void later(Runnable r, long ms) {
            assertTrue("a timer without a pause", ms > 0);
            timers.add(new Object[] { t + ms, r });
            assertEquals("one timer at a time", 1, timers.size());
        }

        @Override
        public boolean gone() {
            looks++;
            return gone;
        }

        @Override
        public boolean shown() {
            return shown;
        }

        @Override
        public boolean loading() {
            return loading;
        }

        @Override
        public boolean sound() {
            return sound;
        }

        @Override
        public void pause(boolean on) {
            assertTrue("paused or woken twice", paused != on);
            paused = on;
        }

        void go(long ms) {
            long end = t + ms;
            while (!timers.isEmpty() && (Long) timers.get(0)[0] <= end) {
                Object[] x = timers.remove(0);
                t = (Long) x[0];
                ((Runnable) x[1]).run();
            }
            t = end;
        }
    }

    @Test
    public void restsAWhileAfterTheLastActionAndWakesForTheNext() {
        Fake p = new Fake(true);
        p.rest.used();
        p.go(20_000);
        p.rest.used();
        p.go(29_000);
        assertFalse(p.paused); // counted from the last action, not the first
        p.go(1_000);
        assertTrue(p.paused);
        assertTrue(p.timers.isEmpty()); // a resting page costs no timer either
        p.go(300_000);
        p.rest.used();
        assertFalse(p.paused); // before anything is asked of it
        p.go(30_000);
        assertTrue(p.paused);
    }

    @Test
    public void theLongestWaitWithoutTouchingThePageFindsItAwake() {
        Fake p = new Fake(true);
        p.rest.used();
        p.go(15_000); // wait_ms, at most (src/browsercontrol.js)
        assertFalse(p.paused);
        for (int i = 0; i < 240; i++) { // wait_for: asked every 250 ms, for a minute
            p.rest.used();
            p.go(250);
            assertFalse(p.paused);
        }
    }

    @Test
    public void awakeWhileYouSeeIt() {
        Fake p = new Fake(true);
        p.rest.used();
        p.go(100_000);
        assertTrue(p.paused);
        p.rest.used(); // show() and the end of it both say so
        p.shown = true;
        p.go(1_800_000);
        assertFalse(p.paused);
        p.shown = false;
        p.rest.used();
        p.go(29_000);
        assertFalse(p.paused); // a sign-in goes on for a moment after Done
        p.go(11_000);
        assertTrue(p.paused);
    }

    @Test
    public void awakeWhileAScriptHasNotAnswered() {
        Fake p = new Fake(true);
        Object call = new Object(), pdf = new Object();
        p.rest.used();
        p.rest.busy(call);
        p.rest.busy(pdf);
        p.go(45_000);
        assertFalse(p.paused);
        p.rest.done(call);
        p.go(29_000);
        assertFalse(p.paused); // the answer is a use too
        p.go(11_000);
        assertTrue(p.paused); // the other one was given up after a minute: its answer is lost for good
        p.rest.done(pdf); // late: nothing breaks
        assertTrue(p.paused);
    }

    @Test
    public void awakeWhileItLoadsButNotForEver() {
        Fake p = new Fake(true);
        p.loading = true;
        p.rest.used();
        p.go(59_000);
        assertFalse(p.paused);
        p.go(11_000);
        assertTrue(p.paused); // one advert that hangs
    }

    @Test
    public void awakeWhileThePhonePlaysSound() {
        Fake p = new Fake(true);
        p.sound = true;
        p.rest.used();
        p.go(600_000);
        assertFalse(p.paused);
        p.sound = false; // between two songs
        p.go(40_000);
        assertFalse(p.paused);
        p.sound = true;
        p.go(60_000);
        p.sound = false;
        p.go(59_000);
        assertFalse(p.paused);
        p.go(20_000);
        assertTrue(p.paused);
    }

    @Test
    public void switchedOffItIsAsBefore() {
        Fake p = new Fake(false);
        p.rest.used();
        p.rest.busy(this);
        p.go(600_000);
        assertFalse(p.paused);
        assertTrue(p.timers.isEmpty());
        assertFalse(p.rest.slow());
        assertEquals(32, p.rest.frame()); // drawn every 32 ms to the end
        p.rest.set(true); // switched on while a page is open
        p.go(30_000);
        assertTrue(p.paused);
        p.rest.set(false);
        assertFalse(p.paused); // and off: awake at once, and it stays so
        p.go(600_000);
        assertFalse(p.paused);
    }

    @Test
    public void aClosedBrowserIsLeftAlone() {
        Fake p = new Fake(true);
        p.rest.used();
        p.gone = true;
        p.go(600_000);
        assertFalse(p.paused);
        assertEquals(1, p.looks);
        assertTrue(p.timers.isEmpty());
    }

    @Test
    public void drawnOftenAtFirstThenLess() {
        Fake p = new Fake(true);
        p.rest.used();
        assertEquals(32, p.rest.frame());
        p.go(999);
        assertEquals(32, p.rest.frame());
        p.go(1);
        assertTrue(p.rest.slow());
        assertEquals(100, p.rest.frame());
        p.rest.used(); // every question the page is asked while an action waits
        assertEquals(32, p.rest.frame());
    }
}
