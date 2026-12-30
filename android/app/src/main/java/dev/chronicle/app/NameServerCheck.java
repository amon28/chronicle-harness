package dev.chronicle.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.Random;
import java.util.Set;

/**
 * Which of these name servers answer at all (decision 704). Any answer counts, also "no such name" or "I may not": such a
 * server costs a program no waiting. Each is asked for an everyday name, for its own address and for the network's own
 * domain: one that knows only names of its own network must not be taken for a silent one.
 */
final class NameServerCheck {
    private static final int[] ASK_AT = { 0, 700, 1500 }; // ms; a packet can get lost
    static final int WAIT_MS = 3000; // longer than a program waits for it (2 s): a slow one is not a silent one

    private NameServerCheck() {}

    static byte[] question(int id, String name, int type) {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int v : new int[] { id >> 8, id, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0 }) b.write(v);
        for (String part : name.split("\\.")) {
            b.write(part.length());
            for (char c : part.toCharArray()) b.write(c);
        }
        for (int v : new int[] { 0, 0, type, 0, 1 }) b.write(v);
        return b.toByteArray();
    }

    private static String reverse(InetAddress a) {
        byte[] x = a.getAddress();
        return (x[3] & 255) + "." + (x[2] & 255) + "." + (x[1] & 255) + "." + (x[0] & 255) + ".in-addr.arpa";
    }

    /** Those that answered; it ends as soon as all have, at the latest after waitMs. */
    static Set<InetAddress> answering(Collection<InetAddress> asked, String domains, int port, int waitMs) throws IOException {
        Set<InetAddress> out = new LinkedHashSet<>();
        int id = new Random().nextInt(65536);
        String own = domains == null ? "" : domains.trim().split("[\\s,]+")[0];
        if (!own.matches("[A-Za-z0-9-]{1,63}(\\.[A-Za-z0-9-]{1,63}){0,8}")) own = "";
        try (DatagramSocket s = new DatagramSocket()) {
            long start = System.nanoTime();
            int sent = 0;
            byte[] buf = new byte[1500];
            while (out.size() < asked.size()) {
                long ms = (System.nanoTime() - start) / 1000000;
                if (ms >= waitMs) break;
                if (sent < ASK_AT.length && ms >= ASK_AT[sent]) {
                    sent++;
                    for (InetAddress a : asked) {
                        if (out.contains(a)) continue;
                        for (byte[] q : new byte[][] { question(id, "connectivitycheck.gstatic.com", 1), question(id, reverse(a), 12), own.isEmpty() ? null : question(id, own, 1) }) {
                            if (q == null) continue;
                            try {
                                s.send(new DatagramPacket(q, q.length, a, port));
                            } catch (IOException ignored) {
                                // no way to this one now: as good as silent
                            }
                        }
                    }
                }
                long next = sent < ASK_AT.length ? Math.min(ASK_AT[sent], waitMs) : waitMs;
                s.setSoTimeout((int) Math.max(1, next - (System.nanoTime() - start) / 1000000));
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try {
                    s.receive(p);
                } catch (SocketTimeoutException e) {
                    continue;
                }
                boolean answer = p.getLength() >= 12 && (buf[0] & 255) == id >> 8 && (buf[1] & 255) == (id & 255) && (buf[2] & 128) != 0;
                if (answer && p.getPort() == port && asked.contains(p.getAddress())) out.add(p.getAddress());
            }
        }
        return out;
    }
}
