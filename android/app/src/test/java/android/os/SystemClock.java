package android.os;

/** Time since the start, for tests on a computer. */
public class SystemClock {
    public static long elapsedRealtime() { return System.nanoTime() / 1000000; }
    public static long uptimeMillis() { return elapsedRealtime(); }
}
