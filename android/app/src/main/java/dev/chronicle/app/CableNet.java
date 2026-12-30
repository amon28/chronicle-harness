package dev.chronicle.app;

import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Which addresses the relay of "Share internet over the cable" may connect to, and which hosts are on the phone's own
 * USB network (decision 693). No Android in it: CableRelayTest.
 */
final class CableNet {
    /** The phone's side of USB tethering: Android's names for it, over the versions. */
    private static final Pattern USB = Pattern.compile("(rndis|usb|ncm)\\d{1,2}");

    private CableNet() {}

    static boolean isUsb(String name) {
        return name != null && USB.matcher(name).matches();
    }

    /**
     * Whether this address is no public one: then it is not connected to. The computer on the cable must not reach the
     * phone itself, its Wi-Fi's router, or other devices there. Asked about the address a name led to, not the name.
     */
    static boolean refused(InetAddress a) {
        byte[] b = a.getAddress();
        if (b.length == 4) return refused4(b, 0);
        if (b.length != 16) return true;
        int first = u(b, 0) << 8 | u(b, 1), second = u(b, 2) << 8 | u(b, 3);
        // 64:ff9b::/96: a public IPv4 address behind the mobile network's translation (NAT64) – judged by that address
        if (first == 0x64 && second == 0xff9b) {
            for (int i = 4; i < 12; i++) if (b[i] != 0) return true;
            return refused4(b, 12);
        }
        if ((b[0] & 0xe0) != 0x20) return true; // only 2000::/3 is public: loopback, link-local, fc00::/7, ::ffff:a.b.c.d, multicast are not in it
        if (first == 0x2002) return true; // 6to4: any IPv4 address can be written in it
        if (first == 0x2001 && (second < 0x200 || second == 0xdb8)) return true; // Teredo and other tunnels, examples
        return first == 0x3fff && second < 0x1000; // examples
    }

    private static int u(byte[] b, int i) {
        return b[i] & 0xff;
    }

    private static boolean refused4(byte[] b, int o) {
        int x = u(b, o), y = u(b, o + 1), z = u(b, o + 2);
        return x == 0 || x == 10 || x == 127 || x >= 224
                || (x == 100 && (y & 0xc0) == 64) // carrier-grade NAT, and Tailscale
                || (x == 169 && y == 254)
                || (x == 172 && (y & 0xf0) == 16)
                || (x == 192 && y == 168)
                || (x == 192 && y == 0 && (z == 0 || z == 2))
                || (x == 192 && y == 88 && z == 99)
                || (x == 198 && (y & 0xfe) == 18)
                || (x == 198 && y == 51 && z == 100)
                || (x == 203 && y == 0 && z == 113);
    }

    /** The same first `bits` bits. */
    static boolean sameNet(byte[] a, byte[] b, int bits) {
        if (a.length != b.length) return false;
        for (int i = 0; i < a.length && bits > 0; i++, bits -= 8) {
            int mask = bits >= 8 ? 0xff : 0xff << (8 - bits) & 0xff;
            if ((a[i] & mask) != (b[i] & mask)) return false;
        }
        return true;
    }

    /** One of the phone's own networks: its address there, and how many bits name the network. */
    static final class Own {
        final String name;
        final InetAddress address;
        final int bits;

        Own(String name, InetAddress address, int bits) {
            this.name = name;
            this.address = address;
            this.bits = bits;
        }

        /** The phone's own public (IPv6) address, or a neighbour's in the same network: public by its number, but home. */
        boolean near(InetAddress a) {
            byte[] x = address.getAddress(), y = a.getAddress();
            if (x.length != y.length) return false;
            boolean sane = bits >= (x.length == 4 ? 8 : 48) && bits <= x.length * 8;
            return sameNet(x, y, sane ? bits : x.length * 8);
        }
    }

    static List<Own> own() {
        List<Own> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp()) continue;
                for (InterfaceAddress a : ni.getInterfaceAddresses()) if (a.getAddress() != null) out.add(new Own(ni.getName(), a.getAddress(), a.getNetworkPrefixLength()));
            }
        } catch (Exception ignored) {
            // no list: the numbers above still refuse every private address
        }
        return out;
    }

    /** Every other host of the phone's USB network (254 at most: the /24 around the phone's address). */
    static List<byte[]> hosts(Own usb) {
        List<byte[]> out = new ArrayList<>();
        byte[] me = usb.address.getAddress();
        if (me.length != 4 || !usb.address.isSiteLocalAddress()) return out;
        int bits = Math.max(24, Math.min(30, usb.bits));
        int size = 1 << (32 - bits), mine = me[3] & 0xff, base = mine & -size & 0xff;
        for (int i = base + 1; i < base + size - 1; i++) if (i != mine) out.add(new byte[] { me[0], me[1], me[2], (byte) i });
        return out;
    }
}
