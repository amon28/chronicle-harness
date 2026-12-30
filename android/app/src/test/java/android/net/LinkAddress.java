package android.net;

import java.net.InetAddress;

/** Android's own class does nothing in the tests: an address of this phone on a network. */
public class LinkAddress {
    private final InetAddress address;

    public LinkAddress(InetAddress address) {
        this.address = address;
    }

    public InetAddress getAddress() {
        return address;
    }
}
