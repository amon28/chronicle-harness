package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The background protection is never stopped before it has arrived in the foreground (decision 606). */
public class ServiceStartsTest {
    private final ServiceStarts s = new ServiceStarts();

    @Test
    public void aRunningServiceIsStoppedAtOnce() {
        s.asked();
        assertFalse(s.arrived());
        assertTrue(s.stop());
    }

    @Test
    public void aStopRightAfterTheStartWaitsForTheServiceToArrive() {
        s.asked();
        assertFalse(s.stop());
        assertTrue(s.arrived());
        // the next work starts afresh
        s.asked();
        assertFalse(s.arrived());
        assertTrue(s.stop());
    }

    @Test
    public void aNewStartTakesTheStopBack() {
        s.asked();
        assertFalse(s.stop());
        s.asked();
        assertFalse(s.arrived());
        assertFalse(s.arrived());
        assertTrue(s.stop());
    }

    @Test
    public void withTwoStartsOnTheWayTheLastOneEndsIt() {
        s.asked();
        s.asked();
        assertFalse(s.stop());
        assertFalse(s.arrived());
        assertTrue(s.arrived());
    }

    @Test
    public void aRefusedStartIsNotWaitedFor() {
        s.asked();
        s.refused();
        assertTrue(s.stop());
    }
}
