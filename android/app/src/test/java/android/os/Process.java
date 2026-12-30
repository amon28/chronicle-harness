package android.os;

/** For tests on a computer: a thread's priority is not set. */
public class Process {
    public static final int THREAD_PRIORITY_DISPLAY = -4, THREAD_PRIORITY_BACKGROUND = 10;
    public static void setThreadPriority(int p) {}
    public static int myPid() { return 1; }
    public static int myUid() { return 10000; }
}
