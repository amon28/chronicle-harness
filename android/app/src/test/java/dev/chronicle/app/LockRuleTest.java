package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Decision 610: when the app lock (and an open locked chat) asks again. */
public class LockRuleTest {
    private static LockRule on(long after) {
        LockRule r = new LockRule();
        r.start(true, after);
        return r;
    }

    @Test
    public void offItNeverLocks() {
        LockRule r = new LockRule();
        r.start(false, 0);
        assertFalse(r.locked(0));
        r.away(10);
        r.back(10_000_000);
        assertFalse(r.locked(10_000_000));
    }

    @Test
    public void onItIsLockedFromTheStartUntilThePromptIsPassed() {
        LockRule r = on(60_000);
        assertTrue(r.locked(0));
        r.back(5); // the first screen comes up
        assertTrue(r.locked(5));
        r.passed(2000);
        assertFalse(r.locked(2000));
    }

    @Test
    public void itLocksAfterTheChosenTimeAway() {
        LockRule r = on(60_000);
        r.passed(0);
        r.away(100_000);
        r.back(159_999);
        assertFalse(r.locked(159_999));
        r.away(200_000);
        assertTrue(r.locked(260_000)); // also while it is still away
        r.back(260_000);
        assertTrue(r.locked(260_001));
    }

    @Test
    public void atOnceMeansAtOnce() {
        LockRule r = on(0);
        r.passed(0);
        r.away(100_000);
        assertTrue(r.locked(100_000));
        r.back(100_001);
        assertTrue(r.locked(100_001));
    }

    @Test
    public void androidsOwnPinScreenDoesNotLockItAgain() {
        LockRule r = on(0);
        r.back(0);
        r.away(1000); // the PIN screen covers the app
        r.passed(6000);
        assertFalse(r.locked(6000));
        r.back(6200);
        assertFalse(r.locked(6200));
        r.away(9000); // really away, soon after
        assertTrue(r.locked(9000));
    }

    @Test
    public void passedAndNeverCameBackIsLockedLater() {
        LockRule r = on(0);
        r.away(1000);
        r.passed(6000);
        r.back(60_000);
        assertTrue(r.locked(60_000));
    }

    @Test
    public void switchingItOnDoesNotLockUnderYourHands() {
        LockRule r = new LockRule();
        r.start(false, 60_000);
        r.passed(10);
        r.set(true, 300_000);
        assertFalse(r.locked(20));
        assertEquals(300_000, r.afterMs());
    }

    @Test
    public void aTimeNobodyOfferedBecomesTheUsualOne() {
        assertEquals(LockRule.AFTER_DEFAULT, on(-5).afterMs());
        assertEquals(LockRule.AFTER_DEFAULT, on(Long.MAX_VALUE).afterMs());
        assertEquals(900_000, on(900_000).afterMs());
    }

    @Test
    public void anOpenLockedChatLocksWithTheAppLockOff() {
        LockRule r = new LockRule();
        r.start(false, 60_000);
        r.chat(true);
        assertFalse(r.locked(0));
        r.away(1000);
        r.back(100_000);
        assertTrue(r.locked(100_000));
        r.chat(false); // another chat is on the screen now (a link opened it): nothing left to protect
        assertFalse(r.locked(100_001));
    }

    @Test
    public void leavingALockedChatDoesNotOpenALockedApp() {
        LockRule r = on(60_000);
        r.chat(true);
        r.chat(false);
        assertTrue(r.locked(10));
    }

    @Test
    public void oneTapAsksOnce() {
        LockRule r = on(0);
        assertFalse(r.justPassed(0, 10_000));
        r.passed(1000);
        assertTrue(r.justPassed(11_000, 10_000));
        assertFalse(r.justPassed(11_001, 10_000));
    }
}
