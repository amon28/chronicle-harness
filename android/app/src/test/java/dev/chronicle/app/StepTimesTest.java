package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** Decision 354: a local-dream picture's time, split from when its steps were heard. */
public class StepTimesTest {
    @Test
    public void tenStepsHeardFromTheFirst() {
        // engine up in 9 s, request sent 0.1 s later, step 1 at 15.1 s (6 s each), step 10 at 69.1 s, picture at 73.1 s
        long[] t = StepTimes.split(0, 9000, 9100, 15100, 1, 69100, 10, 73100);
        assertArrayEquals(new long[] { 9000, 0, 60000, 4000 }, t);
    }

    @Test
    public void theFirstStepHeardLateIsCountedAtThePaceOfTheOthers() {
        // steps from 3 on heard: steps 1 and 2 are taken to have taken as long as the rest
        long[] t = StepTimes.split(0, 0, 100, 20100, 3, 62100, 10, 63000);
        assertArrayEquals(new long[] { 0, 2000, 60000, 900 }, t);
    }

    @Test
    public void aPictureStartedFromAnotherIsNotGivenStepsItDidNotRun() {
        // denoise 0.6 of 20: steps 9 to 20 run (2.5 s each), the first heard 3 s after the request
        long[] t = StepTimes.split(0, 0, 0, 3000, 9, 30500, 20, 31000);
        assertArrayEquals(new long[] { 0, 0, 30500, 500 }, t);
    }

    @Test
    public void tooLittleHeardSaysNothing() {
        assertNull("one step", StepTimes.split(0, 0, 0, 5000, 1, 5000, 1, 6000));
        assertNull("no step", StepTimes.split(0, 0, 0, 0, 0, 0, 0, 6000));
        assertNull("times out of order", StepTimes.split(0, 0, 9000, 5000, 1, 9000, 2, 10000));
    }

    // decision 355: local-dream v3.0.0-alpha.8's Pipeline::generate, 10 steps – events 1…12 as it sends them
    @Test
    public void tenStepsAreShownAsTenNotTwelve() {
        StepTimes.Track k = new StepTimes.Track();
        assertArrayEquals("the prompt read", new int[] { 0, 0, 0 }, k.heard(1, 12, 50000, false));
        assertArrayEquals("the first step entered: the same number again", new int[] { 1, 10, 1 }, k.heard(1, 12, 50100, false));
        for (int s = 2; s <= 10; s++) assertArrayEquals(new int[] { s, 10, 1 }, k.heard(s, 12, 50100 + (s - 1) * 6000L, false));
        assertArrayEquals("the steps done", new int[] { 10, 10, 0 }, k.heard(11, 12, 110100, false));
        assertArrayEquals("the decoder done", new int[] { 10, 10, 0 }, k.heard(12, 12, 113400, false));
        assertEquals(10, k.steps());
        assertEquals(113400, k.decodedAt());
        // engine up in 47 s, request sent at 47.1 s, the prompt read at 50 s
        assertArrayEquals(new long[] { 47000, 2900, 100, 60000, 3300 }, k.split(0, 47000, 47100));
    }

    @Test
    public void aPictureStartedFromAnotherCountsTheStepsItRuns() {
        // denoise 0.6 of 10: steps 5 to 10 run; total 10 + 1 + 2 − 4 = 9
        StepTimes.Track k = new StepTimes.Track();
        assertArrayEquals(new int[] { 0, 0, 0 }, k.heard(1, 9, 1000, false));
        assertArrayEquals("the start picture encoded", new int[] { 0, 0, 0 }, k.heard(2, 9, 1500, false));
        assertArrayEquals(new int[] { 1, 6, 1 }, k.heard(2, 9, 9500, false)); // Low RAM: the drawing model loaded first
        for (int s = 3; s <= 7; s++) assertArrayEquals(new int[] { s - 1, 6, 1 }, k.heard(s, 9, 9500 + (s - 2) * 1000L, false));
        assertArrayEquals(new int[] { 6, 6, 0 }, k.heard(8, 9, 15500, false));
        assertArrayEquals(new int[] { 6, 6, 0 }, k.heard(9, 9, 16000, false));
        assertArrayEquals(new long[] { 0, 1500, 8000, 6000, 500 }, k.split(0, 0, 0));
    }

    @Test
    public void eventsOfAnotherShapeGiveNoTimes() {
        StepTimes.Track k = new StepTimes.Track();
        k.heard(1, 12, 100, false);
        k.heard(2, 12, 200, false);
        assertEquals(null, k.split(0, 0, 0));
    }

    @Test
    public void aLookAtTheFirstStepIsDrawingNotLoading() {
        // Low RAM off, looks on: the engine decodes the noise (3 s) before saying the first step has begun (355 review)
        StepTimes.Track k = new StepTimes.Track();
        k.heard(1, 12, 1000, false);
        k.heard(1, 12, 4000, true);
        for (int s = 2; s <= 10; s++) k.heard(s, 12, 4000 + (s - 1) * 6000L, false);
        k.heard(11, 12, 64000, false);
        k.heard(12, 12, 67000, false);
        assertArrayEquals(new long[] { 0, 1000, 0, 63000, 3000 }, k.split(0, 0, 0));
    }
}
