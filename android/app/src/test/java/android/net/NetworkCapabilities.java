package android.net;

import java.util.HashSet;
import java.util.Set;

/** A stand-in for the tests on this computer (Android's own is final and does nothing there): it is what it was made with. */
public final class NetworkCapabilities {
    public static final int TRANSPORT_CELLULAR = 0, TRANSPORT_WIFI = 1, TRANSPORT_ETHERNET = 3, TRANSPORT_VPN = 4;
    public static final int NET_CAPABILITY_NOT_METERED = 11, NET_CAPABILITY_INTERNET = 12, NET_CAPABILITY_VALIDATED = 16;
    private final Set<Integer> over = new HashSet<>();
    private final boolean metered;

    NetworkCapabilities(boolean metered, int... over) {
        this.metered = metered;
        for (int t : over) this.over.add(t);
    }

    public boolean hasTransport(int t) {
        return over.contains(t);
    }

    public boolean hasCapability(int c) {
        return c != NET_CAPABILITY_NOT_METERED || !metered;
    }
}
