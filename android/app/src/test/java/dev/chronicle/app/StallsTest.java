package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;

import org.junit.Test;

public class StallsTest {
    @Test
    public void tellsAFrozenAppFromASleepingPhone() {
        Stalls s = new Stalls();
        s.tick(1000, 1000, 1);
        s.tick(2000, 2000, 2);
        s.tick(5000, 5000, 3); // a little late is nothing
        assertArrayEquals(new long[] { 0, 0, 0 }, s.read());
        s.tick(65000, 65000, 4); // the clock went on, the app did not
        assertArrayEquals(new long[] { 60000, 0, 4 }, s.read());
        s.tick(125000, 66000, 5); // the phone slept
        assertArrayEquals(new long[] { 60000, 59000, 5 }, s.read());
        s.rest();
        s.tick(900000, 800000, 6); // no service ran in between
        assertArrayEquals(new long[] { 60000, 59000, 5 }, s.read());
    }
}
