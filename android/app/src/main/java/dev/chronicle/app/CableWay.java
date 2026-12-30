package dev.chronicle.app;

import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;

import java.net.InetAddress;
import java.util.function.BooleanSupplier;

/**
 * Whether a connection of the relay goes over mobile data (decision 702). Its own address says on which network it was made,
 * and it stays there, so that is looked at once. One through a VPN goes on when the phone changes networks: looked at again.
 */
final class CableWay {
    private static final long AGAIN_MS = 2000;

    private CableWay() {}

    private static boolean has(NetworkCapabilities c, int transport) {
        return c != null && c.hasTransport(transport);
    }

    private static boolean wired(NetworkCapabilities c) { // or Wi-Fi: not mobile data
        return has(c, NetworkCapabilities.TRANSPORT_WIFI) || has(c, NetworkCapabilities.TRANSPORT_ETHERNET);
    }

    /** The network that has this address (the phone's default one when nobody has it), or null. */
    private static Network network(ConnectivityManager cm, InetAddress at) {
        if (at != null) {
            for (Network n : cm.getAllNetworks()) {
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp != null) for (LinkAddress a : lp.getLinkAddresses()) if (at.equals(a.getAddress())) return n;
            }
        }
        return cm.getActiveNetwork();
    }

    /** null: there is no network at this moment. */
    private static Boolean mobile(ConnectivityManager cm, NetworkCapabilities c) {
        if (c == null) return null;
        if (wired(c)) return false;
        if (has(c, NetworkCapabilities.TRANSPORT_CELLULAR)) return true;
        if (!has(c, NetworkCapabilities.TRANSPORT_VPN)) return false;
        // a VPN that does not say what it runs over (every one on Android 8, some later): Wi-Fi is used when there is any
        boolean cell = false;
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities o = cm.getNetworkCapabilities(n);
            if (o == null || has(o, NetworkCapabilities.TRANSPORT_VPN) || !o.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) continue;
            if (wired(o)) return false;
            cell |= has(o, NetworkCapabilities.TRANSPORT_CELLULAR);
        }
        return cell;
    }

    /** For a connection made just now, from this address of the phone (null: what a new one would be). */
    static BooleanSupplier of(ConnectivityManager cm, InetAddress at) {
        NetworkCapabilities c = null;
        Boolean first = null;
        try {
            Network n = cm == null ? null : network(cm, at);
            c = n == null ? null : cm.getNetworkCapabilities(n);
            first = mobile(cm, c);
        } catch (RuntimeException ignored) {
            // as without a network
        }
        final boolean start = Boolean.TRUE.equals(first);
        if (first != null && !has(c, NetworkCapabilities.TRANSPORT_VPN)) return () -> start;
        return new BooleanSupplier() {
            private boolean last = start;
            private long when = System.nanoTime();

            @Override
            public synchronized boolean getAsBoolean() {
                if ((System.nanoTime() - when) / 1000000 > AGAIN_MS) {
                    try {
                        Network n = cm == null ? null : network(cm, at);
                        Boolean now = n == null ? null : mobile(cm, cm.getNetworkCapabilities(n));
                        if (now != null) last = now; // between two networks: as it was
                    } catch (RuntimeException ignored) {
                    }
                    when = System.nanoTime();
                }
                return last;
            }
        };
    }
}
