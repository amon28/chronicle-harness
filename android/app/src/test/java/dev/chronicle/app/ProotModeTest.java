package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.Test;

/** proot's seccomp mode: used only when switched on and checked for this proot, Android and kernel. */
public class ProotModeTest {
    private final Map<String, String> kept = new ConcurrentHashMap<>();
    private final ProotMode.Store store = new ProotMode.Store() {
        @Override
        public String get(String name) {
            return kept.get(name);
        }

        @Override
        public void set(String name, String value) {
            if (value == null) kept.remove(name);
            else kept.put(name, value);
        }
    };
    private final List<Boolean> tried = new ArrayList<>();
    private volatile ProotMode.Run fresh = ran(0, "Seccomp_filters:\t2\nPROOT-CHECK-OK");
    private volatile ProotMode.Run old = ran(0, "Seccomp_filters:\t1\nPROOT-CHECK-OK");

    private static ProotMode.Run ran(int exit, String out) {
        ProotMode.Run r = new ProotMode.Run();
        r.exit = exit;
        r.out = out;
        return r;
    }

    /** The app started anew, with what was kept. */
    private ProotMode start(String combination) {
        return new ProotMode(store, () -> combination, (seccomp) -> {
            synchronized (tried) {
                tried.add(seccomp);
            }
            return seccomp ? fresh : old;
        }, 1, Runnable::run);
    }

    @Test
    public void offTheOldWayRunsAndNothingIsTried() {
        kept.put("on", "0");
        ProotMode m = start("a");
        m.ready();
        assertFalse(m.use());
        assertEquals("off", m.state());
        assertTrue(tried.isEmpty());
    }

    @Test
    public void neverTouchedItIsOnAndCheckedBeforeTheFirstUse() {
        ProotMode m = start("a");
        assertTrue(m.on());
        assertEquals("unchecked", m.state());
        m.ready();
        assertTrue(m.use());
        m.set(true); // the page says the same: nothing new
        assertEquals(1, tried.size());
        // a phone where the filter does not work keeps the old way by itself
        kept.clear();
        fresh = ran(255, "terminated with signal 31");
        m = start("a");
        m.ready();
        assertFalse(m.use());
        assertEquals("failed", m.state());
        // switched off by the user before it was on at first: stays off
        kept.clear();
        kept.put("on", "0");
        assertFalse(start("a").use());
    }

    @Test
    public void onItIsCheckedOnceForEachCombination() {
        ProotMode m = start("a");
        m.set(true);
        m.ready();
        assertTrue(m.use());
        assertEquals("new", m.state());
        assertEquals("", m.why());
        m = start("a");
        m.ready();
        assertTrue(m.use());
        assertEquals(1, tried.size());
        // another proot, Android or kernel: asked again
        m = start("b");
        assertEquals("unchecked", m.state());
        m.ready();
        assertTrue(m.use());
        assertEquals(2, tried.size());
        m.set(false);
        assertFalse(m.use());
        assertEquals("off", m.state());
    }

    @Test
    public void aFailedCheckKeepsTheOldWayUntilTheSwitchIsTurnedOnAgain() {
        fresh = ran(255, "proot info: pid 7: terminated with signal 11");
        ProotMode m = start("a");
        m.set(true);
        m.ready();
        assertFalse(m.use());
        assertEquals("failed", m.state());
        assertEquals("it ended with 255: proot info: pid 7: terminated with signal 11", m.why());
        m = start("a");
        m.ready();
        assertFalse(m.use());
        assertEquals("failed", m.state());
        assertEquals(2, tried.size()); // the new way, and the old one to compare
        fresh = ran(0, "PROOT-CHECK-OK");
        m.set(true); // no change: still remembered
        assertEquals("failed", m.state());
        m.set(false);
        m.set(true);
        m.ready();
        assertTrue(m.use());
    }

    @Test
    public void aCheckCutOffWithTheAppIsMadeOnceMore() {
        kept.put("on", "1");
        cutOff("a");
        ProotMode m = start("a");
        assertEquals("unchecked", m.state());
        m.ready();
        assertEquals("new", m.state());
        assertTrue(m.use());
        // cut off twice: failed, and not tried again
        cutOff("b");
        cutOff("b");
        tried.clear();
        m = start("b");
        m.ready();
        assertFalse(m.use());
        assertEquals("failed", m.state());
        assertEquals("the check did not finish, twice", m.why());
        assertTrue(tried.isEmpty());
        // the switch turned off and on: two tries again
        m.set(false);
        try {
            closing("b").set(true);
        } catch (IllegalStateException ignored) {
        }
        m = start("b");
        m.ready();
        assertEquals("new", m.state());
    }

    /** An app that is closed while its check runs. */
    private ProotMode closing(String combination) {
        return new ProotMode(store, () -> combination, (seccomp) -> {
            throw new IllegalStateException("the app is gone");
        }, 1, Runnable::run);
    }

    private void cutOff(String combination) {
        try {
            closing(combination).ready();
        } catch (IllegalStateException ignored) {
        }
    }

    @Test
    public void aBrokenOrMissingLinuxIsNotBlamedOnTheFilter() {
        fresh = old = ran(127, "no /bin/sh");
        ProotMode m = start("a");
        m.set(true);
        m.ready();
        assertFalse(m.use());
        assertEquals("unchecked", m.state());
        assertTrue(m.why(), m.why().endsWith("it ended with 127: no /bin/sh"));
        fresh = null; // not installed yet
        m = start("a");
        m.ready();
        assertEquals("unchecked", m.state());
        fresh = ran(0, "PROOT-CHECK-OK");
        m.ready();
        assertEquals("new", m.state());
    }

    @Test
    public void saysWhenAndroidDidNotTakeTheFilter() {
        fresh = ran(0, "Seccomp_filters:\t1\nPROOT-CHECK-OK");
        ProotMode m = start("a");
        m.set(true);
        m.ready();
        assertEquals("new", m.state());
        assertTrue(m.why().startsWith("Android did not take"));
        assertTrue(m.told());
    }

    @Test
    public void saysWhenTheKernelDoesNotTellWhetherTheFilterIsOn() {
        fresh = ran(0, "PROOT-CHECK-OK"); // no Seccomp_filters line
        ProotMode m = start("a");
        m.set(true);
        m.ready();
        assertTrue(m.use());
        assertEquals("", m.why());
        assertFalse(m.told());
        fresh = ran(0, "Seccomp_filters:\t2\nPROOT-CHECK-OK");
        m = start("b");
        m.ready();
        assertTrue(m.told());
    }

    @Test
    public void aStartWhileTheCheckRunsDoesNotWait() throws Exception {
        java.util.concurrent.CountDownLatch in = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch go = new java.util.concurrent.CountDownLatch(1);
        kept.put("on", "1");
        ProotMode m = new ProotMode(store, () -> "a", (seccomp) -> {
            in.countDown();
            try {
                go.await();
            } catch (InterruptedException ignored) {
            }
            return fresh;
        }, 1, (check) -> new Thread(check).start());
        assertFalse(m.use()); // starts the check
        in.await();
        long at = System.nanoTime();
        assertFalse(m.use());
        assertEquals("checking", m.state());
        assertTrue(System.nanoTime() - at < 1_000_000_000L);
        go.countDown();
        m.ready(); // this one waits for it
        assertTrue(m.use());
    }

    private static void kill(int pid) {
        try {
            new ProcessBuilder("kill", "-9", String.valueOf(pid)).start().waitFor();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    public void theCheckRunsInAShellAndAHangIsEnded() {
        ProotMode.Run r = ProotMode.run(new ProcessBuilder("sh", "-c", ProotMode.CHECK), 10000, ProotModeTest::kill);
        assertTrue(r.out + r.exit, r.fine());
        assertFalse(ProotMode.run(new ProcessBuilder("sh", "-c", "echo no; exit 3"), 10000, ProotModeTest::kill).fine());
        List<Integer> killed = new ArrayList<>();
        // ends for no polite signal, and has a child that outlives it
        r = ProotMode.run(new ProcessBuilder("sh", "-c", "trap '' TERM INT HUP; sleep 60 & while :; do sleep 60; done"), 500, (pid) -> {
            killed.add(pid);
            kill(pid);
        });
        assertTrue(r.hung);
        assertFalse(r.fine());
        assertTrue(killed.toString(), killed.size() >= 3);
    }

    /** With real proots: PC_PROOT=<the folder research/bench/proot-seccomp/pc-proot.sh made>. */
    @Test
    public void realProots() throws InterruptedException {
        String dir = System.getenv("PC_PROOT");
        assumeTrue(dir != null);
        Map<String, String> want = new HashMap<>();
        want.put("proot-app", "new");
        want.put("proot-crash", "failed"); // its seccomp mode crashes on kernels from 4.8 on
        for (String p : want.keySet()) {
            kept.clear();
            kept.put("on", "1");
            ProotMode m = new ProotMode(store, () -> p, (seccomp) -> {
                String check = p.equals("proot-app") ? ProotMode.CHECK : ProotMode.CHECK.replace("stat -c %s b", "wc -c < b"); // the old one does not know statx
                ProcessBuilder pb = new ProcessBuilder(dir + "/" + p, "-0", "-r", "/", "-w", "/", "/bin/sh", "-c", check);
                if (!seccomp) pb.environment().put("PROOT_NO_SECCOMP", "1");
                return ProotMode.run(pb, 10000, ProotModeTest::kill);
            }, 0, Runnable::run);
            m.ready();
            System.out.println(p + ": " + m.state() + " " + m.why());
            assertEquals(want.get(p), m.state());
            assertEquals(p.equals("proot-app"), m.use());
        }
        // a hang: proot and what it watches are both gone afterwards
        List<Integer> killed = new ArrayList<>();
        assertTrue(ProotMode.run(new ProcessBuilder(dir + "/proot-app", "-0", "-r", "/", "/bin/sh", "-c", "sleep 61.681 | cat; :"), 700, (pid) -> {
            killed.add(pid);
            kill(pid);
        }).hung);
        assertFalse(killed.isEmpty()); // proot alone may be enough: the kernel ends the rest with it (668)
        for (int pid : killed) assertFalse(new java.io.File("/proc/" + pid + "/exe").exists());
        for (int i = 0; i < 20 && runs("61.681"); i++) Thread.sleep(50);
        assertFalse(runs("61.681"));
    }

    /** Is there a program with this among its words? */
    private static boolean runs(String word) {
        for (java.io.File f : new java.io.File("/proc").listFiles((d, n) -> n.matches("\\d+"))) {
            try {
                String line = new String(java.nio.file.Files.readAllBytes(new java.io.File(f, "cmdline").toPath()));
                if (Arrays.asList(line.split("\0")).contains(word)) return true;
            } catch (java.io.IOException gone) {
                // it ended
            }
        }
        return false;
    }
}
