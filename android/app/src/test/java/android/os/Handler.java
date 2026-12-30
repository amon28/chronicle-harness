package android.os;

/** For tests on a computer: what is posted is not run – the screen, the microphone and other apps' sound are not there. */
public class Handler {
    public Handler() {}
    public Handler(Looper l) {}
    public final boolean post(Runnable r) { return true; }
    public final boolean postDelayed(Runnable r, long ms) { return true; }
    public final void removeCallbacks(Runnable r) {}
    public final void removeCallbacksAndMessages(Object token) {}
}
