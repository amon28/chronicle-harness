package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.net.FakeNetworks;
import android.net.LinkProperties;
import java.io.File;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** The name servers of the app's Linux follow the phone's network, also while something runs in it (decision 698). */
public class NameServersTest {
    @Rule public TemporaryFolder dir = new TemporaryFolder();
    private final FakeNetworks nets = new FakeNetworks();
    private final Context phone = new ContextWrapper(null) {
        @Override
        public Object getSystemService(String name) {
            return nets;
        }
    };
    private File root;
    private Path rc;

    @Before
    public void linux() throws Exception {
        root = dir.newFolder("rootfs");
        assertTrue(new File(root, "etc").mkdirs());
        rc = new File(root, "etc/resolv.conf").toPath();
    }

    private static List<InetAddress> ips(String... a) throws Exception {
        List<InetAddress> out = new ArrayList<>();
        for (String x : a) out.add(InetAddress.getByName(x));
        return out;
    }

    private List<String> servers() throws Exception {
        List<String> out = new ArrayList<>();
        for (String l : Files.readAllLines(rc)) if (l.startsWith("nameserver ")) out.add(l.substring(11));
        return out;
    }

    @Test
    public void theNetworksOwnFirstThenPublicOnesThreeAtMost() throws Exception {
        assertEquals(List.of("192.168.1.1", "1.1.1.1", "8.8.8.8"), of(NameServers.text(ips("192.168.1.1", "fe80::1"), "home.lan")));
        assertTrue(NameServers.text(ips("192.168.1.1"), "home.lan\n;x").contains("search home.lanx\n"));
        assertEquals(List.of("10.0.0.1", "10.0.0.2", "1.1.1.1"), of(NameServers.text(ips("10.0.0.1", "10.0.0.2", "10.0.0.3"), null)));
        assertEquals(List.of("8.8.8.8", "1.1.1.1"), of(NameServers.text(ips("8.8.8.8"), "")));
        assertEquals(List.of("1.1.1.1", "8.8.8.8"), of(NameServers.text(ips(), null)));
    }

    private static List<String> of(String text) {
        List<String> out = new ArrayList<>();
        for (String l : text.split("\n")) if (l.startsWith("nameserver ")) out.add(l.substring(11));
        return out;
    }

    @Test
    public void aChangeOfNetworkReachesARunningLinux() throws Exception {
        nets.set(true, FakeNetworks.wifi(false));
        nets.link = new LinkProperties("home.lan", ips("192.168.1.1"));
        NameServers.now(phone, root); // a shell starts at home
        assertEquals("192.168.1.1", servers().get(0));
        nets.set(true); // between two networks
        Runnable stop = NameServers.follow(phone, root);
        nets.link(new LinkProperties(null, ips("10.20.0.1", "10.20.0.2"))); // another network
        assertEquals(List.of("10.20.0.1", "10.20.0.2", "1.1.1.1"), servers());
        assertFalse(new String(Files.readAllBytes(rc)).contains("home.lan"));
        stop.run();
        assertNull(nets.listener);
    }

    @Test
    public void yourOwnFileStaysAndNothingIsWrittenTwice() throws Exception {
        Files.write(rc, "nameserver 9.9.9.9\n".getBytes());
        assertFalse(NameServers.put(root, NameServers.text(ips("10.0.0.1"), null)));
        assertEquals(List.of("9.9.9.9"), servers());
        Files.write(rc, "nameserver 1.1.1.1\nnameserver 8.8.8.8\n".getBytes()); // what an install wrote
        assertTrue(NameServers.put(root, NameServers.text(ips("10.0.0.1"), null)));
        assertFalse(NameServers.put(root, NameServers.text(ips("10.0.0.1"), null)));
        assertEquals(1, new File(root, "etc").list().length); // no half-written file is left
    }

    @Test
    public void noNetworkAndNoLinuxChangeNothing() throws Exception {
        NameServers.now(phone, root);
        assertFalse(Files.exists(rc));
        File none = new File(dir.getRoot(), "none");
        NameServers.follow(phone, none);
        nets.link(new LinkProperties(null, ips("10.20.0.1")));
        assertFalse(none.exists());
    }

    @Test
    public void aLinkToNothingIsReplaced() throws Exception {
        Files.createSymbolicLink(rc, new File(root, "run/nothing").toPath());
        assertTrue(NameServers.put(root, NameServers.text(ips("10.0.0.1"), null)));
        assertEquals("10.0.0.1", servers().get(0));
    }

    // ---- name servers that say nothing (decision 704): real ones, on this machine

    private final List<DatagramSocket> up = new ArrayList<>();

    /** kind: "ok" answers all · "slow" after 1.8 s · "local" only questions about its own network · "" nothing · "home.lan" only its own domain · "later" all, once woken is set · "cut" all, but not while cut */
    private void server(String ip, String kind) throws Exception {
        DatagramSocket s = new DatagramSocket(new InetSocketAddress(InetAddress.getByName(ip), NameServers.port == 53 ? 0 : NameServers.port));
        NameServers.port = s.getLocalPort();
        up.add(s);
        Thread t = new Thread(() -> {
            try {
                while (true) {
                    DatagramPacket p = new DatagramPacket(new byte[600], 600);
                    s.receive(p);
                    asked.add(ip);
                    boolean own = new String(p.getData(), 0, p.getLength(), "ISO-8859-1").contains("arpa");
                    if (kind.equals("home.lan")) own = new String(p.getData(), 0, p.getLength(), "ISO-8859-1").contains("home\3lan");
                    if (kind.isEmpty() || ((kind.equals("local") || kind.equals("home.lan")) && !own) || (kind.equals("later") && !woken) || (kind.equals("cut") && cut)) continue;
                    p.getData()[2] = (byte) 0x81; // an answer, whatever it says
                    p.getData()[3] = (byte) 0x83;
                    if (kind.equals("slow")) Thread.sleep(1800);
                    s.send(p);
                }
            } catch (Exception ended) {
            }
        });
        t.setDaemon(true);
        t.start();
    }

    private volatile boolean woken = false, cut = false;
    private final Set<String> asked = ConcurrentHashMap.newKeySet();

    @After
    public void down() throws Exception {
        nets.listener = null;
        NameServers.follow(phone, new File(root, "none")).run(); // no question of this test goes on in the next
        for (int i = 0; i < 200 && NameServers.asking; i++) Thread.sleep(50);
        for (DatagramSocket s : up) s.close();
        NameServers.AGAIN_MS = 30000;
        NameServers.port = 53;
        NameServers.PUBLIC = new String[] { "1.1.1.1", "8.8.8.8" };
    }

    private void until(List<String> want) throws Exception {
        for (int i = 0; i < 120 && !servers().equals(want); i++) Thread.sleep(50);
        assertEquals(want, servers());
    }

    @Test
    public void silentOnesGoLastAndComeBackWhenTheyAnswer() throws Exception {
        server("127.0.3.1", "later");
        server("127.0.3.2", "");
        server("127.0.9.1", "ok");
        server("127.0.9.2", "ok");
        NameServers.PUBLIC = new String[] { "127.0.9.1", "127.0.9.2" };
        NameServers.AGAIN_MS = 300;
        nets.set(true, FakeNetworks.wifi(false));
        NameServers.follow(phone, root);
        nets.link(new LinkProperties(null, ips("127.0.3.1", "127.0.3.2")));
        assertEquals(List.of("127.0.3.1", "127.0.3.2", "127.0.9.1"), servers()); // at once, as they come
        until(List.of("127.0.9.1", "127.0.9.2", "127.0.3.1"));
        NameServers.now(phone, root); // a shell that starts now gets it like that too
        assertEquals("127.0.9.1", servers().get(0));
        woken = true;
        until(List.of("127.0.3.1", "127.0.9.1", "127.0.9.2"));
    }

    @Test
    public void slowOnesAndThoseThatKnowOnlyTheirOwnNetworkStayFirst() throws Exception {
        server("127.0.2.1", "slow");
        server("127.0.4.1", "local");
        server("127.0.9.1", "ok");
        NameServers.PUBLIC = new String[] { "127.0.9.1" };
        assertTrue(NameServers.silentOf(ips("127.0.2.1", "127.0.4.1"), null).isEmpty());
        assertFalse("the public ones are asked only when nobody else answers", asked.contains("127.0.9.1"));
        server("127.0.3.1", "");
        assertEquals(Set.copyOf(ips("127.0.3.1")), NameServers.silentOf(ips("127.0.3.1", "127.0.4.1"), "a b;c"));
        assertFalse(asked.contains("127.0.9.1"));
        assertEquals(List.of("127.0.4.1", "127.0.9.1", "127.0.3.1"), of(NameServers.text(ips("127.0.3.1", "127.0.4.1"), null, Set.copyOf(ips("127.0.3.1")))));
    }

    @Test
    public void whenNobodyAnswersItIsTheConnection() throws Exception {
        server("127.0.3.1", "");
        NameServers.PUBLIC = new String[] { "127.0.9.8" };
        assertNull(NameServers.silentOf(ips("127.0.3.1"), null));
        assertTrue(NameServers.silentOf(ips(), null).isEmpty());
    }

    /** The phone joins a network with one silent server; the public one answers unless cut. */
    private void join(int againMs) throws Exception {
        server("127.0.3.1", "");
        server("127.0.9.1", "cut");
        NameServers.PUBLIC = new String[] { "127.0.9.1" };
        NameServers.AGAIN_MS = againMs;
        nets.set(true, FakeNetworks.wifi(false));
        NameServers.follow(phone, root);
        nets.link(new LinkProperties(null, ips("127.0.3.1")));
    }

    @Test
    public void whatWasKnownStaysThroughAMomentWithoutNetwork() throws Exception {
        join(500);
        until(List.of("127.0.9.1", "127.0.3.1"));
        cut = true;
        for (int i = 0; i < 130; i++) {
            assertEquals("127.0.9.1", servers().get(0));
            Thread.sleep(50);
        }
        asked.clear();
        for (int i = 0; i < 200 && !asked.contains("127.0.3.1"); i++) Thread.sleep(50);
        assertTrue("it is still asked again", asked.contains("127.0.3.1"));
    }

    @Test
    public void joinedWhileTheAppMayNotUseTheNetwork() throws Exception {
        cut = true;
        join(300);
        Thread.sleep(5000);
        cut = false;
        until(List.of("127.0.9.1", "127.0.3.1"));
    }

    @Test
    public void aSilentPublicOneGoesLastToo() throws Exception {
        assertEquals(List.of("8.8.8.8", "1.1.1.1"), of(NameServers.text(ips("1.1.1.1"), null, Set.copyOf(ips("1.1.1.1")))));
        server("127.0.3.1", "");
        server("127.0.9.2", "ok");
        NameServers.PUBLIC = new String[] { "127.0.9.1", "127.0.9.2" };
        assertEquals(Set.copyOf(ips("127.0.3.1", "127.0.9.1")), NameServers.silentOf(ips("127.0.3.1"), null));
    }

    @Test
    public void oneThatAnswersOnlyForItsOwnDomainIsNotSilent() throws Exception {
        server("127.0.4.2", "home.lan");
        NameServers.PUBLIC = new String[0];
        assertTrue(NameServers.silentOf(ips("127.0.4.2"), "home.lan").isEmpty());
    }

    @Test
    public void aNewScreenGoesOnWhenTheOldOneEnds() throws Exception {
        server("127.0.3.1", "");
        server("127.0.9.1", "ok");
        NameServers.PUBLIC = new String[] { "127.0.9.1" };
        nets.set(true);
        Runnable old = NameServers.follow(phone, root);
        NameServers.follow(phone, root);
        nets.set(false, FakeNetworks.wifi(false));
        nets.link(new LinkProperties(null, ips("127.0.3.1")));
        old.run();
        until(List.of("127.0.9.1", "127.0.3.1"));
    }

    @Test
    public void yourOwnFileAsksNobody() throws Exception {
        Files.write(rc, "nameserver 9.9.9.9\n".getBytes());
        join(300);
        Thread.sleep(1200);
        assertTrue(asked.isEmpty());
    }
}
