package android.app;

/** The phone's memory, for the tests: 12 GB, half of it free. */
public class FakeMemory extends ActivityManager {
    @Override
    public void getMemoryInfo(MemoryInfo m) {
        m.totalMem = 12L << 30;
        m.availMem = 6L << 30;
    }
}
