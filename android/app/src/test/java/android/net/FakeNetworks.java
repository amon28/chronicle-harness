package android.net;

import java.util.LinkedHashMap;
import java.util.Map;

/** Android's networks pretended: the first one here is the default, and whoever listens is told as Android's guide says. */
public class FakeNetworks extends ConnectivityManager {
    private final Map<Network, NetworkCapabilities> there = new LinkedHashMap<>();
    public NetworkCallback listener;

    public static NetworkCapabilities wifi(boolean metered) {
        return new NetworkCapabilities(metered, NetworkCapabilities.TRANSPORT_WIFI);
    }

    public static NetworkCapabilities mobile() {
        return new NetworkCapabilities(true, NetworkCapabilities.TRANSPORT_CELLULAR);
    }

    /** A VPN marked as metered, over the transports given (none: it does not say). */
    public static NetworkCapabilities vpn(int... over) {
        int[] all = java.util.Arrays.copyOf(over, over.length + 1);
        all[over.length] = NetworkCapabilities.TRANSPORT_VPN;
        return new NetworkCapabilities(true, all);
    }

    /** From now on these are there. told = false: it has not been said yet. */
    public void set(boolean told, NetworkCapabilities... now) {
        there.clear();
        for (NetworkCapabilities c : now) there.put(new Net(), c);
        if (!told || listener == null) return;
        if (now.length == 0) listener.onLost(new Net());
        else listener.onCapabilitiesChanged(getActiveNetwork(), now[0]);
    }

    /** The default network's name servers; whoever listens is told. */
    public LinkProperties link;

    public void link(LinkProperties now) {
        link = now;
        if (listener != null) listener.onLinkPropertiesChanged(getActiveNetwork(), now);
    }

    private final Map<Network, LinkProperties> links = new java.util.HashMap<>();

    /** The phone's own address on the network at this place in the list. */
    public void address(int at, java.net.InetAddress a) {
        LinkProperties lp = new LinkProperties(null, new java.util.ArrayList<>());
        lp.own.add(new LinkAddress(a));
        links.put(getAllNetworks()[at], lp);
    }

    @Override
    public LinkProperties getLinkProperties(Network n) {
        return links.containsKey(n) ? links.get(n) : link;
    }

    @Override
    public Network getActiveNetwork() {
        return there.isEmpty() ? null : there.keySet().iterator().next();
    }

    @Override
    public Network[] getAllNetworks() {
        return there.keySet().toArray(new Network[0]);
    }

    @Override
    public NetworkCapabilities getNetworkCapabilities(Network n) {
        return there.get(n);
    }

    @Override
    public void registerDefaultNetworkCallback(NetworkCallback c) {
        listener = c;
        if (!there.isEmpty()) c.onCapabilitiesChanged(getActiveNetwork(), there.get(getActiveNetwork())); // (Android says how it is at once)
    }

    @Override
    public void unregisterNetworkCallback(NetworkCallback c) {
        if (listener == c) listener = null;
    }

    private static final class Net extends Network {
        private static int last = 100;
        private final int id = last++;

        @Override
        public int hashCode() {
            return id;
        }

        @Override
        public boolean equals(Object o) {
            return this == o;
        }

        @Override
        public String toString() {
            return String.valueOf(id);
        }
    }
}
