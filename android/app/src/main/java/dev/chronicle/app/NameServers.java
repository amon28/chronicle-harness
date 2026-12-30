package dev.chronicle.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;

import java.io.File;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * The name servers of the app's Linux (/etc/resolv.conf): those of the network the phone is on now, then public ones
 * (decision 272). A program that is already running reads the file again when it has changed, so it is written when the
 * phone changes networks too, not only when a shell starts (decision 698): a Claude Code opened on one Wi-Fi asked that
 * router's name server on the next one. A file you replaced with your own (no "# chronicle" line) is left alone.
 * Name servers that say nothing go behind the others: each cost every lookup 1 to 2 s (decision 704). A shorter wait
 * instead would lose the names that only a slow local network knows.
 */
final class NameServers {
    private static final String OLD = "nameserver 1.1.1.1\nnameserver 8.8.8.8\n"; // what an install writes first

    static String[] PUBLIC = { "1.1.1.1", "8.8.8.8" };
    private static final long FRESH_MS = 60000, AGAIN_MAX_MS = 8 * 60000;
    static long AGAIN_MS = 30000;
    static int port = 53; // tests ask servers of their own

    private NameServers() {}

    private static List<InetAddress> v4(List<InetAddress> servers) {
        List<InetAddress> out = new ArrayList<>();
        for (InetAddress a : servers) if (a instanceof Inet4Address && !out.contains(a)) out.add(a);
        return out;
    }

    static String text(List<InetAddress> servers, String domains) {
        return text(servers, domains, Collections.emptySet());
    }

    /** Three are read at most: two of the network, public ones, and those that do not answer last. */
    static String text(List<InetAddress> servers, String domains, Set<InetAddress> silent) {
        StringBuilder sb = new StringBuilder("# chronicle: this network's name servers first, written when Linux starts and when the phone changes networks\n");
        LinkedHashSet<String> ns = new LinkedHashSet<>();
        for (InetAddress a : v4(servers)) if (!silent.contains(a) && ns.size() < 2) ns.add(a.getHostAddress());
        Set<String> last = new LinkedHashSet<>();
        for (InetAddress a : silent) last.add(a.getHostAddress());
        for (String a : PUBLIC) if (!last.contains(a)) ns.add(a);
        ns.addAll(last);
        Collections.addAll(ns, PUBLIC);
        int n = 0;
        for (String a : ns) if (n++ < 3) sb.append("nameserver ").append(a).append('\n');
        String search = domains == null ? "" : domains.trim().replaceAll("[^A-Za-z0-9. -]", "");
        if (!search.isEmpty()) sb.append("search ").append(search).append('\n');
        return sb.append("options timeout:2 attempts:2\n").toString();
    }

    private static String there(Path rc) throws IOException {
        return Files.exists(rc) && !Files.isSymbolicLink(rc) ? new String(Files.readAllBytes(rc), StandardCharsets.UTF_8) : null;
    }

    private static boolean yours(String text) {
        return !text.contains("# chronicle") && !text.equals(OLD);
    }

    /** Puts it into this Linux, in one step: a program that looks at the same moment sees the old file or the new one. → whether it changed */
    static synchronized boolean put(File root, String text) {
        try {
            Path rc = new File(root, "etc/resolv.conf").toPath();
            String cur = there(rc);
            if (cur != null && (cur.equals(text) || yours(cur))) return false;
            Path next = new File(root, "etc/.resolv.conf.chronicle").toPath();
            Files.write(next, text.getBytes(StandardCharsets.UTF_8));
            Files.move(next, rc, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            return true;
        } catch (IOException | RuntimeException e) {
            return false; // no Linux there (yet), or no room: what was there stays
        }
    }

    // ---- which of them answer: asked once for each network, again when a shell starts later, and while one is silent
    private static Object current = null; // who listens to the phone's network now
    private static Network on = null;
    private static List<InetAddress> servers = Collections.emptyList();
    private static String domains = null;
    private static Set<InetAddress> silent = Collections.emptySet();
    private static long asked = 0, again = AGAIN_MS;
    static volatile boolean asking = false;
    private static ScheduledFuture<?> later = null;
    private static final ScheduledThreadPoolExecutor worker = new ScheduledThreadPoolExecutor(1, (r) -> {
        Thread t = new Thread(r, "name-servers");
        t.setDaemon(true);
        return t;
    });

    static {
        worker.setKeepAliveTime(2 * AGAIN_MAX_MS, TimeUnit.MILLISECONDS); // longer than any wait: it wakes for its work only
        worker.allowCoreThreadTimeOut(true);
        worker.setRemoveOnCancelPolicy(true);
    }

    private static synchronized void network(File root, Network n, LinkProperties lp) {
        List<InetAddress> ns = v4(lp.getDnsServers());
        boolean other = !Objects.equals(n, on) || !ns.equals(servers);
        on = n;
        servers = ns;
        domains = lp.getDomains();
        if (other) {
            silent = Collections.emptySet();
            again = AGAIN_MS;
        }
        put(root, text(ns, domains, silent));
        if (other || System.nanoTime() - asked > FRESH_MS * 1000000) ask(root, 0);
    }

    private static synchronized void rest() {
        if (later != null) later.cancel(false);
        later = null;
        servers = Collections.emptyList();
        on = null;
    }

    private static synchronized void ask(File root, long delay) {
        if (later != null) later.cancel(false);
        later = null;
        if (asking || servers.isEmpty() || !new File(root, "etc").isDirectory()) return;
        try {
            String cur = there(new File(root, "etc/resolv.conf").toPath());
            if (cur != null && yours(cur)) return;
        } catch (IOException | RuntimeException e) {
            return;
        }
        later = worker.schedule(() -> look(root), delay, TimeUnit.MILLISECONDS);
    }

    private static void look(File root) {
        List<InetAddress> ns;
        Network n;
        String names;
        synchronized (NameServers.class) {
            if (asking || servers.isEmpty()) return;
            asking = true;
            ns = servers;
            names = domains;
            n = on;
        }
        Set<InetAddress> quiet = null;
        try {
            quiet = silentOf(ns, names);
        } catch (IOException | RuntimeException ignored) {
            // not known: as it is
        }
        synchronized (NameServers.class) {
            asking = false;
            asked = System.nanoTime();
            if (!ns.equals(servers) || !Objects.equals(n, on)) { // the phone went on to another network meanwhile
                ask(root, 0);
                return;
            }
            // Nobody answers: no way out just now, or the app may not use the network (asleep, a login page). What was known stays, and it is asked again
            if (quiet != null) {
                if (!quiet.equals(silent)) again = AGAIN_MS;
                silent = quiet;
                put(root, text(servers, domains, silent));
                if (silent.isEmpty()) return;
            }
            ask(root, again); // its names are wanted again as soon as it answers
            again = Math.min(again * 2, AGAIN_MAX_MS);
        }
    }

    /** Those that say nothing, of the network and, when all of its are silent, of the public ones. null: nobody answers at all. */
    static Set<InetAddress> silentOf(List<InetAddress> ns, String domains) throws IOException {
        if (ns.isEmpty()) return Collections.emptySet();
        Set<InetAddress> good = NameServerCheck.answering(ns, domains, port, NameServerCheck.WAIT_MS);
        Set<InetAddress> quiet = new LinkedHashSet<>(ns);
        quiet.removeAll(good);
        if (!good.isEmpty()) return quiet;
        List<InetAddress> pub = new ArrayList<>(); // asked only now: they need not know of every network you visit
        for (String a : PUBLIC) pub.add(InetAddress.getByName(a));
        pub.removeAll(ns);
        good = NameServerCheck.answering(pub, null, port, 1500);
        if (good.isEmpty()) return null;
        for (InetAddress a : pub) if (!good.contains(a)) quiet.add(a);
        return quiet;
    }

    /** Now, by the network the phone is on. Without one the file stays: its servers are as good as any. */
    static void now(Context c, File root) {
        try {
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            Network net = cm == null ? null : cm.getActiveNetwork();
            LinkProperties lp = net == null ? null : cm.getLinkProperties(net);
            if (lp != null) network(root, net, lp);
        } catch (RuntimeException ignored) {
            // the next start of a shell, or the next change
        }
    }

    /** From now on at each change of the phone's network, until stop is run. */
    static Runnable follow(Context c, File root) {
        ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onLinkPropertiesChanged(Network n, LinkProperties lp) {
                if (new File(root, "etc").isDirectory()) network(root, n, lp);
            }
        };
        try {
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            synchronized (NameServers.class) {
                current = cb;
            }
            cm.registerDefaultNetworkCallback(cb); // tells of the network that is there at once, too
            return () -> {
                try {
                    cm.unregisterNetworkCallback(cb);
                } catch (RuntimeException ignored) {
                }
                synchronized (NameServers.class) {
                    if (current == cb) rest(); // a new screen may be there before the old one goes
                }
            };
        } catch (RuntimeException e) {
            return () -> {};
        }
    }
}
