package dev.chronicle.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.Executor;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.function.IntConsumer;
import java.util.function.Supplier;

/**
 * Which way proot watches its programs. The old way (PROOT_NO_SECCOMP) stops a program twice at every system call; with
 * its seccomp filter proot stops it only at the calls it has to change. On unless switched off under Settings › Data ›
 * Speed switches, and kept here because shells also start with the page closed.
 *
 * Before the filter is used, one short command has to work with it. That is asked once for each proot file, Android
 * build and kernel; when it fails or hangs, the old way stays and the reason is kept for the self-test (doctor).
 * A check cut off with the app (closed, or killed by Android) is made once more; cut off twice, it counts as failed.
 */
final class ProotMode {
    static final int LIMIT_MS = 10000;
    static final String TAG = "OCM_PROOT_CHECK=1"; // in the environment of what the check starts: found again by it
    private static final String FINE = "PROOT-CHECK-OK";

    /** Fork, pipe, stat, getcwd, a hard link, and a script that starts other programs – with what Debian and Alpine both have. */
    static final String CHECK = "set -e; d=$(mktemp -d /tmp/ocm-check.XXXXXX); trap \"cd /; rm -rf $d\" EXIT; cd $d; "
        + "[ \"$(/bin/pwd)\" = $d ]; "
        + "echo one > a; ln a b; [ \"$(cat b)\" = one ]; [ \"$(stat -c %s b)\" = 4 ]; "
        + "[ \"$(echo pipe | cat | cat)\" = pipe ]; (cat a > c) & wait; [ -s c ]; "
        + "printf '#!/bin/sh\\necho \"$1\" | cat\\n' > run; chmod 755 run; [ \"$(sh -c './run two')\" = two ]; "
        + "grep Seccomp_filters /proc/self/status || :; echo " + FINE;

    /** Kept on the phone; what `set` got is there when it returns (null: removed). */
    interface Store {
        String get(String name);

        void set(String name, String value);
    }

    static final class Run {
        String out = "";
        int exit = -1;
        boolean hung;

        boolean fine() {
            return !hung && exit == 0 && out.contains(FINE);
        }

        String why() {
            if (hung) return "it hung";
            String t = out.trim();
            t = t.substring(t.lastIndexOf('\n') + 1);
            return "it ended with " + exit + (t.isEmpty() ? "" : ": " + (t.length() > 160 ? t.substring(0, 160) + "…" : t));
        }
    }

    private static ProotMode it;

    static synchronized ProotMode of(Context any) {
        if (it == null) {
            final Context c = any.getApplicationContext();
            final SharedPreferences sp = c.getSharedPreferences("proot", Context.MODE_PRIVATE);
            it = new ProotMode(new Store() {
                @Override
                public String get(String name) {
                    return sp.getString(name, null);
                }

                @Override
                public void set(String name, String value) {
                    sp.edit().putString(name, value).commit();
                }
            }, () -> combination(c), (seccomp) -> {
                File root = ShellPlugin.rootfsOf(c);
                if (!new File(root, "bin/sh").exists() && !new File(root, "bin/busybox").exists()) return null;
                return run(ShellPlugin.proot(c, new File(c.getCacheDir(), "proot"), Arrays.asList("-w", "/", "/bin/sh", "-c", CHECK), seccomp),
                    LIMIT_MS, android.os.Process::killProcess);
            }, filters(), (check) -> new Thread(check, "proot-check").start());
        }
        return it;
    }

    private final Store store;
    private final Supplier<String> combination;
    private final Function<Boolean, Run> tryIt; // true: with the filter; null: no Linux to try it in
    private final int own; // the filters the app itself has (Android's), -1: not known
    private final Executor background;
    private volatile String key; // the same for as long as the app runs
    private volatile boolean checking;
    private volatile String notNow; // why no verdict could be had: not asked again until the app or the switch starts anew

    ProotMode(Store store, Supplier<String> combination, Function<Boolean, Run> tryIt, int own, Executor background) {
        this.store = store;
        this.combination = combination;
        this.tryIt = tryIt;
        this.own = own;
        this.background = background;
    }

    boolean on() {
        return !"0".equals(store.get("on")); // never touched: on, as in src/shell.js
    }

    /** The switch. Turned on again after a failed check, it is checked again. */
    void set(boolean on) {
        if (on == on()) return;
        if (on && !"1".equals(store.get("ok"))) {
            store.set("key", null);
            store.set("begun", null);
        }
        notNow = null;
        store.set("on", on ? "1" : "0");
        if (on) background.execute(this::ready);
    }

    /** For a proot that starts now: with the filter? Never waits; not checked yet: the old way, and the check starts. */
    boolean use() {
        if (!on()) return false;
        if (known()) return "1".equals(store.get("ok"));
        if (!checking && notNow == null) background.execute(this::ready);
        return false;
    }

    /** Before a chat's shell starts: the check that is still to be done is done first (once, LIMIT_MS twice at most). */
    void ready() {
        if (!on() || (known() && !checking) || notNow != null) return;
        synchronized (this) {
            if (!on() || known() || notNow != null) return;
            checking = true;
            try {
                check();
            } finally {
                checking = false;
            }
        }
    }

    /** off, new, failed, checking, or unchecked (no Linux yet, or no verdict: why). */
    String state() {
        if (!on()) return "off";
        if (checking) return "checking";
        if (!known()) return "unchecked";
        return "1".equals(store.get("ok")) ? "new" : "failed";
    }

    String why() {
        String w = known() ? store.get("why") : notNow;
        return w == null ? "" : w;
    }

    /** Whether the kernel said that the filter is on, or that it is not. False: a check passed, but that is not known. */
    boolean told() {
        return !"0".equals(store.get("told"));
    }

    private boolean known() {
        return key().equals(store.get("key"));
    }

    /** Not synchronized: whoever starts a terminal must not wait for a check that runs. Made twice at worst. */
    private String key() {
        String k = key;
        if (k == null) key = k = combination.get();
        return k;
    }

    private void check() {
        // a check may be cut off because the app was closed, or because it takes the app or the phone down with it: one more
        // try, and before that one it is written as failed, so that it is not tried again and again
        boolean again = key().equals(store.get("begun"));
        store.set("begun", key());
        store.set("ok", "0");
        store.set("why", "the check did not finish, twice");
        store.set("key", again ? key() : null);
        Run r = tryIt.apply(true);
        verdict(r);
        store.set("begun", null);
    }

    private void verdict(Run r) {
        if (r == null) {
            store.set("key", null); // Linux is not installed: later
            return;
        }
        if (r.fine()) {
            int in = filtersIn(r.out);
            boolean told = own >= 0 && in >= 0;
            store.set("told", told ? "1" : "0");
            store.set("why", told && in <= own ? "Android did not take proot's filter, so nothing gets faster" : "");
            store.set("ok", "1");
            store.set("key", key());
            return;
        }
        Run old = tryIt.apply(false);
        if (old != null && old.fine()) {
            store.set("why", r.why());
            store.set("key", key());
            return;
        }
        // the old way does not work either: that says nothing about the filter
        notNow = "Linux did not pass the check with the old way either: " + (old == null ? "it is gone" : old.why());
        store.set("key", null);
    }

    /** Runs it to its end or for the time given; then it and all it started are killed (proot itself ignores a polite end). */
    static Run run(ProcessBuilder pb, int limitMs, IntConsumer kill) {
        final Run r = new Run();
        final StringBuffer out = new StringBuffer();
        try {
            int eq = TAG.indexOf('=');
            pb.environment().put(TAG.substring(0, eq), TAG.substring(eq + 1));
            pb.redirectErrorStream(true);
            final Process p = pb.start();
            p.getOutputStream().close();
            Thread reader = new Thread(() -> {
                try (InputStream in = p.getInputStream()) {
                    byte[] b = new byte[4096];
                    int n;
                    while ((n = in.read(b)) > 0) if (out.length() < 20000) out.append(new String(b, 0, n, StandardCharsets.UTF_8));
                } catch (Exception ignored) {
                }
            });
            reader.setDaemon(true);
            reader.start();
            r.hung = !p.waitFor(limitMs, TimeUnit.MILLISECONDS);
            if (!r.hung) r.exit = p.exitValue();
            if (r.exit != 0) {
                killAll(kill);
                p.waitFor(2, TimeUnit.SECONDS);
            }
            reader.join(1000);
            r.out = out.toString();
        } catch (Exception e) {
            r.out = String.valueOf(e.getMessage());
        }
        return r;
    }

    private static void killAll(IntConsumer kill) throws InterruptedException {
        for (int i = 0; i < 5; i++) { // again: one may have started another meanwhile
            boolean any = false;
            String[] pids = new File("/proc").list((d, n) -> n.matches("\\d+"));
            if (pids != null) for (String pid : pids) {
                try {
                    String env = new String(Files.readAllBytes(new File("/proc/" + pid + "/environ").toPath()), StandardCharsets.UTF_8);
                    if (!("\0" + env).contains("\0" + TAG + "\0")) continue;
                    kill.accept(Integer.parseInt(pid));
                    any = true;
                } catch (Exception ignored) { // another app's, or gone
                }
            }
            if (!any) return;
            Thread.sleep(50);
        }
    }

    /** The number behind Seccomp_filters: in a /proc status, or -1 (an older kernel does not tell). */
    static int filtersIn(String status) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("Seccomp_filters:\\s*(\\d+)").matcher(status);
        return m.find() ? Integer.parseInt(m.group(1)) : -1;
    }

    private static int filters() {
        try {
            return filtersIn(new String(Files.readAllBytes(new File("/proc/self/status").toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return -1;
        }
    }

    private static String combination(Context c) {
        StringBuilder k = new StringBuilder();
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            for (String f : new String[] {"libproot.so", "libproot-loader.so"}) md.update(Files.readAllBytes(new File(ShellPlugin.libOf(c, f)).toPath()));
            byte[] d = md.digest();
            for (int i = 0; i < 8; i++) k.append(String.format("%02x", d[i]));
        } catch (Exception ignored) {
        }
        android.system.StructUtsname u = android.system.Os.uname();
        return k + " " + Build.FINGERPRINT + " " + u.release + " " + u.version;
    }
}
