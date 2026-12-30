package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** How long a text model stays once the app was left: while memory is fine, 10 minutes at most (decision 684). */
public class KeepLoadedTest {
    static final long GB = 1L << 30, MIN = 60000;
    static final int BACKGROUND = 40;

    /** A phone whose clock the test moves; frozen: nothing of the app runs, only the alarm gets through. */
    static final class Phone implements KeepLoaded.Phone {
        boolean on = true, low, frozen;
        int minutes, sdk = 36;
        long now = 1000, free = 27 * GB / 10, total = 11 * GB, look = -1, alarm;
        Runnable ticks, looks;

        @Override public boolean on() { return on; }
        @Override public int minutes() { return minutes; }
        @Override public int sdk() { return sdk; }
        @Override public long now() { return now; }
        @Override public KeepLoaded.Memory memory() { return new KeepLoaded.Memory(free, GB / 4, total, low); }
        @Override public void lookIn(long ms) { look = ms < 0 ? -1 : now + ms; }
        @Override public void wakeAt(long at) { alarm = at; }

        /** Something thaws the app: what was due while it was frozen runs first. */
        void thaw() {
            frozen = false;
            if (look >= 0 && now >= look) {
                look = -1;
                ticks.run();
            }
        }

        void pass(long ms) {
            for (long end = now + ms; now < end; ) {
                now = Math.min(end, now + 1000);
                if (alarm > 0 && now >= alarm) {
                    alarm = 0;
                    frozen = false;
                    looks.run();
                } else if (!frozen && look >= 0 && now >= look) {
                    look = -1;
                    ticks.run();
                }
            }
        }
    }

    private final Phone phone = new Phone();
    private final List<String> gone = new ArrayList<>();
    private final List<Long> kept = new ArrayList<>();
    private long size;
    private boolean busy;
    private final KeepLoaded k = new KeepLoaded(phone, new KeepLoaded.Engine() {
        @Override public long size() { return size; }
        @Override public boolean busy() { return busy; }
        @Override public void letGo() {
            gone.add(k().due() + " @" + (phone.now - 61000) / 1000 + "s");
            size = 0;
        }
        @Override public void kept(long free) { kept.add(free); }
    });

    private KeepLoaded k() { return k; }

    {
        phone.looks = () -> k.look();
        phone.ticks = () -> k.tick();
        size = 2 * GB;
        k.used();
        phone.now += MIN;
        k.look();
    }

    /** Left, and put away by Android, which freezes the app 10 seconds later. */
    private String leave() {
        k.left();
        String why = k.trim(BACKGROUND);
        if (why == null) {
            phone.pass(10000);
            phone.frozen = true;
        }
        return why;
    }

    @Test
    public void theOwnersCase() { // 2.7 GB free, let go, and loaded again a minute later
        assertNull(leave());
        phone.pass(64000);
        k.back();
        assertTrue(gone.isEmpty());
        assertEquals(List.of(27 * GB / 10), kept);
        phone.pass(60 * MIN); // on the screen nothing counts down
        assertTrue(gone.isEmpty());
        assertEquals(0, phone.alarm);
        assertEquals(-1, phone.look);
    }

    @Test
    public void afterTenMinutesTheAlarmEndsItAlsoWhenFrozen() {
        leave();
        phone.pass(20 * MIN);
        assertEquals(List.of("not used for 10 min in the background @600s"), gone);
        assertEquals(0, phone.alarm);
        assertEquals(-1, phone.look);
    }

    @Test
    public void aReplyThatEndsJustBeforeTheFreezeHasItsTenMinutesToo() {
        busy = true;
        k.left();
        assertNull(k.trim(BACKGROUND));
        phone.pass(8000);
        busy = false;
        k.used();
        phone.pass(2000);
        phone.frozen = true; // before the first look
        phone.pass(20 * MIN);
        assertEquals(List.of("not used for 10 min in the background @608s"), gone);
        assertEquals(0, phone.alarm);
    }

    @Test
    public void lowMemoryAtTheSignalLetsItGoAtOnce() {
        phone.free = 17 * GB / 10; // enough to look on, not to be frozen with: 1.5 GB above Android's own line
        k.left();
        assertTrue(gone.isEmpty());
        k.trim(BACKGROUND);
        assertEquals(List.of("too little room to stay loaded in the background (1.70 GB free, 1.75 GB needed) @0s"), gone);
        assertTrue(kept.isEmpty());
    }

    @Test
    public void aBiggerModelNeedsMoreRoom() {
        size = 6 * GB;
        phone.free = 3 * GB;
        leave();
        assertEquals(1, gone.size());
        size = 6 * GB;
        phone.free = 4 * GB;
        k.used();
        phone.now += MIN;
        assertNull(k.trim(BACKGROUND));
        assertEquals(1, gone.size());
    }

    @Test
    public void memoryGettingLowIsSeenWithinSecondsWhileTheAppRuns() { // a notification of ours keeps it running
        k.left();
        phone.pass(MIN);
        phone.free = GB / 2;
        phone.pass(5000);
        assertEquals(List.of("memory was low in the background (0.5 GB free) @65s"), gone);
        size = GB;
        phone.free = 5 * GB;
        phone.low = true; // Android calls it short itself
        phone.pass(5000);
        k.used();
        phone.pass(5000);
        assertEquals(2, gone.size());
    }

    @Test
    public void comingBackDoesNotLetItGo() { // the look that was due in the freeze runs before the app is on the screen
        leave();
        phone.pass(MIN);
        phone.free = 17 * GB / 10;
        phone.thaw();
        k.back();
        assertTrue(gone.isEmpty());
        phone.free = 27 * GB / 10;
        leave();
        phone.pass(MIN);
        phone.low = true;
        phone.thaw();
        k.back();
        assertTrue(gone.isEmpty());
    }

    @Test
    public void thawedForAnotherReasonItLooksOnAndTheNextSignalIsStrictAgain() { // a scheduled task, another alarm
        leave();
        phone.pass(MIN);
        phone.free = 17 * GB / 10;
        phone.thaw();
        phone.pass(8000);
        assertTrue(gone.isEmpty());
        k.trim(BACKGROUND);
        assertEquals(1, gone.size());
        size = 2 * GB;
        phone.free = 27 * GB / 10;
        k.used();
        leave();
        phone.pass(MIN);
        phone.low = true;
        phone.thaw();
        phone.pass(2000);
        assertEquals(2, gone.size());
    }

    @Test
    public void workInSeveralStepsKeepsItWhileMemoryIsTight() {
        k.left();
        k.trim(BACKGROUND);
        phone.free = 17 * GB / 10;
        for (int i = 0; i < 5; i++) { // a reply, its title, a memory note…
            busy = true;
            phone.pass(20000);
            busy = false;
            phone.free = GB / 2; // below our own limit, Android does not call it low
            k.used();
            phone.pass(25000);
        }
        assertTrue(gone.isEmpty());
        phone.pass(5000);
        assertEquals(1, gone.size()); // nothing followed for 30 seconds
    }

    @Test
    public void afterAStepItGoesWithinSecondsWhenAndroidCallsItLow() {
        k.left();
        phone.low = true;
        k.used();
        phone.pass(4000); // the title that follows at once still finds it
        assertTrue(gone.isEmpty());
        phone.pass(1000);
        assertEquals(1, gone.size());
    }

    @Test
    public void theSignalRightAfterAReplyWaitsForWhatFollowsButNotForTheFreeze() {
        phone.free = 17 * GB / 10;
        k.used();
        k.left();
        k.trim(BACKGROUND);
        assertTrue(gone.isEmpty());
        phone.pass(5000);
        assertEquals(1, gone.size());
        size = 2 * GB;
        phone.free = 3 * GB;
        k.used();
        k.trim(BACKGROUND);
        phone.pass(5000);
        assertEquals(1, gone.size());
        assertEquals(List.of(3 * GB), kept);
    }

    @Test
    public void inTheForegroundLowMemoryIsNotLookedAt() {
        phone.free = 0;
        k.used();
        phone.pass(MIN);
        assertTrue(gone.isEmpty());
    }

    @Test
    public void theUsersShorterTimeWins() {
        phone.minutes = 5;
        phone.pass(2 * MIN); // the reply was 2 minutes ago
        leave();
        phone.pass(20 * MIN);
        assertEquals(List.of("not used for 5 min (Keep a model loaded after its reply) @240s"), gone);
    }

    @Test
    public void aLongerOneDoesNot() {
        phone.minutes = 60;
        leave();
        phone.pass(20 * MIN);
        assertEquals(List.of("not used for 10 min in the background @600s"), gone);
    }

    @Test
    public void aReplyIsNeverCutAndCountsAgain() {
        busy = true;
        k.left();
        phone.free = 0;
        phone.pass(30 * MIN);
        assertTrue(gone.isEmpty());
        phone.free = 3 * GB;
        busy = false;
        k.used();
        phone.pass(9 * MIN);
        assertTrue(gone.isEmpty());
        phone.pass(MIN);
        assertEquals(1, gone.size());
    }

    @Test
    public void backInTheAppALetGoOnItsWayIsNotDone() {
        k.left();
        phone.pass(11 * MIN - 61000);
        phone.now += 5 * MIN;
        assertTrue(k.due() != null);
        k.back();
        assertNull(k.due());
    }

    @Test
    public void whatAndroidSaysWhenItReallyIsShort() {
        String asked = "Android asked for memory while the app was in the background (level ";
        k.left();
        assertEquals(asked + "80)", k.trim(80));
        assertEquals(asked + "15)", k.trim(15)); // its own limit, or before Android 14 the phone's memory
        assertNull(k.trim(5));
        assertNull(k.trim(20));
        k.back();
        assertNull(k.trim(15));
        phone.sdk = 33; // before Android 14 the signal came only when memory was short
        assertEquals(asked + "40)", k.trim(BACKGROUND));
    }

    @Test
    public void offIsAsBefore() {
        phone.on = false;
        assertEquals("Android asked for memory while the app was in the background (level 40)", k.trim(BACKGROUND));
        assertNull(k.trim(20));
        assertNull(k.trim(15));
        k.left();
        phone.pass(60 * MIN);
        assertTrue(gone.isEmpty());
        assertEquals(0, phone.alarm);
    }

    @Test
    public void android17sLimitForAnAppInTheBackground() {
        phone.sdk = 37;
        phone.free = 6 * GB;
        size = 3 * GB; // a 12 GB phone allows 4 GB
        assertNull(leave());
        assertTrue(gone.isEmpty());
        k.back();
        size = 7 * GB / 2;
        leave();
        assertEquals(1, gone.size());
        assertTrue(gone.get(0), gone.get(0).startsWith("Android 17 allows an app less memory"));
    }

    @Test
    public void nothingInMemoryNothingToDo() {
        size = 0;
        leave();
        assertEquals(0, phone.alarm);
        assertEquals(-1, phone.look);
        assertTrue(kept.isEmpty());
    }
}
