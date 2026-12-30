package dev.chronicle.app;

import java.net.InetAddress;
import java.net.Socket;
import java.net.UnknownHostException;
import java.util.Collections;

/** The app's relay as a program, for tests/unit/pccable.test.js: site.example is this machine's port args[1]. */
public final class CableRelayMain {
    public static void main(String[] args) throws Exception {
        CableRelay relay = new CableRelay((why) -> System.out.println("ended " + why), (host) -> {
            if (host.equals("site.example")) return new InetAddress[] { InetAddress.getByName("93.184.216.34") };
            if (host.matches("[0-9.]+") || host.contains(":")) return new InetAddress[] { InetAddress.getByName(host) };
            if (host.equals("home.example")) return new InetAddress[] { InetAddress.getByName("192.168.1.1") };
            throw new UnknownHostException(host);
        }, (to, port, ms) -> new Socket(InetAddress.getByName("127.0.0.1"), Integer.parseInt(args[1])), 5000);
        System.out.println("port " + relay.start(Collections.singletonList(args[0])));
        System.in.read(); // until the test closes it
        relay.stop();
        System.out.println("stopped");
    }
}
