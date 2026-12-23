package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Decision 610: the words and the progress of Android 16's Live Update. */
public class LiveUpdateTest {
    @Test
    public void theStatusBarGetsWholeWordsOrNone() {
        assertEquals("Writing", LiveUpdate.chip(" Writing "));
        assertEquals("45%", LiveUpdate.chip("45%"));
        assertEquals("", LiveUpdate.chip("Transcribing"));
        assertEquals("", LiveUpdate.chip(null));
    }

    @Test
    public void aProgressIsAShareOfWhatIsKnown() {
        assertEquals(500, LiveUpdate.part(2_500_000_000d, 5_000_000_000d)); // more bytes than an int holds
        assertEquals(1000, LiveUpdate.part(7, 5));
        assertEquals(0, LiveUpdate.part(0, 20));
    }

    @Test
    public void withoutOneNoneIsMadeUp() {
        assertEquals(-1, LiveUpdate.part(3, 0));
        assertEquals(-1, LiveUpdate.part(-1, 0));
        assertEquals(-1, LiveUpdate.part(Double.NaN, 10));
        assertEquals(-1, LiveUpdate.part(3, Double.NaN));
    }
}
