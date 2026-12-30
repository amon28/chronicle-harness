package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class WorkLockTest {
    @Test
    public void countsOnlyTheTimeItWasHeld() {
        HeldTime t = new HeldTime();
        assertEquals(0, t.total(500));
        t.held(1000, 5000);
        assertTrue(t.on(2000));
        assertEquals(1000, t.total(2000));
        t.held(3000, 7000); // said again
        assertEquals(3000, t.total(4000));
        assertEquals(6000, t.total(90000)); // nobody said it again: it ended by itself
        assertFalse(t.on(90000));
        t.held(100000, 104000);
        t.let(101000);
        t.let(200000);
        assertEquals(7000, t.total(200000));
        assertFalse(t.on(101500));
    }

    @Test
    public void notWithALowBattery() {
        assertTrue(WorkLock.tooLow(15, 100, false));
        assertFalse(WorkLock.tooLow(16, 100, false));
        assertFalse(WorkLock.tooLow(5, 100, true)); // plugged in
        assertFalse(WorkLock.tooLow(-1, 100, false)); // not known
    }
}
