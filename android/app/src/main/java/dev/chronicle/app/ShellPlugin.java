package dev.chronicle.app;

import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * A small Linux (Debian since decision 190; Alpine before) that runs inside the app, without root: proot (shipped as a native library, the only kind of
 * program Android lets an app execute) runs a root filesystem that is downloaded once into the app's private storage.
 * One persistent shell per chat, so `cd` and variables carry on between commands.
 */
@CapacitorPlugin(name = "Shell")
public class ShellPlugin extends Plugin {
    private final Handler ui = new Handler(Looper.getMainLooper());
    // static, like the terminals and the two flags below: they belong to the one Linux, not to the screen that started them.
    // After a renderer crash the app's screen – and this plugin with it – is made anew, and a second install then ran into
    // the first one's files (decision 606)
    private static final Map<String, Sh> shells = new java.util.concurrent.ConcurrentHashMap<>(); // touched by bridge, reader and exec threads
    private static volatile boolean installing = false;
    private Runnable names = () -> {};
    private static volatile ShellPlugin current; // the screen there is now: an install begun before it reports to it

    @Override
    public void load() {
        current = this;
        // an install the app was closed in: its /root goes back, and what it had unpacked is deleted (decision 717)
        if (!installing && !removing && LinuxSwap.mend(linuxDir())) new Thread(() -> LinuxSwap.clear(linuxDir()), "linux-leftovers").start();
        names = NameServers.follow(getContext().getApplicationContext(), rootfs());
    }

    /**
     * The screen is gone, and with it whoever waited for these shells (decision 606). A chat's shell is let go as `kill`
     * with spare does: its input ends, so it ends when its command has, and a server started with nohup lives on (the
     * chat finds it again by its tag, procs.js). A terminal is closed. Not on this thread: closing can wait for a write.
     */
    @Override
    protected void handleOnDestroy() {
        if (current == this) current = null;
        names.run();
        final List<Sh> mine = new ArrayList<>();
        synchronized (shells) {
            for (Map.Entry<String, Sh> e : shells.entrySet()) if (e.getValue().by == this && shells.remove(e.getKey(), e.getValue())) mine.add(e.getValue());
        }
        final List<Pty> screens = new ArrayList<>();
        for (Map.Entry<String, Pty> e : ptys.entrySet()) if (e.getValue().by == this && ptys.remove(e.getKey(), e.getValue())) screens.add(e.getValue());
        new Thread(() -> {
            for (Sh s : mine) {
                try {
                    s.in.close();
                } catch (Exception ignored) {
                }
            }
            for (Pty p : screens) p.end();
        }, "shells-let-go").start();
        super.handleOnDestroy();
    }

    static class Sh {
        ShellPlugin by; // the screen that started it
        Process p;
        OutputStream in;
        final StringBuilder buf = new StringBuilder();
        String marker;
        String skipUntil; // a command that timed out: drop its output up to its marker, it is not the next answer
        boolean seccomp; // the way its proot was started (ProotMode)
        String mounts = ""; // the bind spec this shell was started with; a different one needs a new shell
        PluginCall pending;
        boolean given; // the pending command is with the shell: only then can something be typed into it
        Runnable timeout;
        final Object writing = new Object(); // one command's script at a time into `in`
    }
    private static volatile boolean removing; // Linux is being deleted: nothing starts in it

    static File linuxDirOf(Context c) {
        return new File(c.getFilesDir(), "linux");
    }

    static File rootfsOf(Context c) {
        return new File(linuxDirOf(c), "rootfs");
    }

    static String libOf(Context c, String name) {
        return new File(c.getApplicationInfo().nativeLibraryDir, name).getPath();
    }

    /**
     * The one place a proot process is described (environment included). The shell and the device
     * self-test both build from here, so a wrong loader path or a missing env var shows up in the
     * self-test instead of only on the phone.
     */
    static ProcessBuilder proot(Context c, File tmp, List<String> tail) {
        return proot(c, tmp, tail, ProotMode.of(c).use());
    }

    /** seccomp: proot's filter is used (ProotMode); without it every system call of every program stops twice. */
    static ProcessBuilder proot(Context c, File tmp, List<String> tail, boolean seccomp) {
        tmp.mkdirs();
        List<String> cmd = new ArrayList<>();
        cmd.add(libOf(c, "libproot.so"));
        cmd.add("--kill-on-exit");
        cmd.add("--link2symlink");
        cmd.add("-0");
        cmd.add("-r");
        cmd.add(rootfsOf(c).getPath());
        for (String d : new String[]{"/dev", "/proc", "/sys"}) {
            cmd.add("-b");
            cmd.add(d);
        }
        cmd.addAll(tail);
        ProcessBuilder pb = new ProcessBuilder(cmd);
        Map<String, String> env = pb.environment();
        env.clear();
        env.put("PROOT_LOADER", libOf(c, "libproot-loader.so"));
        env.put("PROOT_TMP_DIR", tmp.getPath());
        if (!seccomp) env.put("PROOT_NO_SECCOMP", "1"); // any value turns the filter off, "0" too
        env.put("LD_LIBRARY_PATH", c.getApplicationInfo().nativeLibraryDir);
        env.put("HOME", "/root");
        env.put("PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
        env.put("TERM", "xterm-256color");
        env.put("LANG", "C.UTF-8");
        // no __pycache__: an edit within the same second that keeps the size (a - b -> a + b) would otherwise
        // run the OLD bytecode, and the caches would show up in the workspace as files nobody wrote
        env.put("PYTHONDONTWRITEBYTECODE", "1");
        pb.redirectErrorStream(true);
        return pb;
    }

    private static boolean seccomp(ProcessBuilder pb) {
        return !pb.environment().containsKey("PROOT_NO_SECCOMP");
    }

    private File linuxDir() {
        return linuxDirOf(getContext());
    }

    private File rootfs() {
        return rootfsOf(getContext());
    }

    private String lib(String name) {
        return libOf(getContext(), name);
    }

    private boolean hasProot() {
        return new File(lib("libproot.so")).exists() && new File(lib("libproot-loader.so")).exists();
    }

    private boolean hasRootfs() {
        if (removing) return false;
        return LinuxSwap.whole(rootfs());
    }

    /** The installed Linux, from its /etc/os-release (ID=…). */
    private String distro() {
        File f = new File(rootfs(), "etc/os-release");
        if (!f.exists()) f = new File(rootfs(), "usr/lib/os-release");
        try {
            for (String line : new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n")) {
                if (line.startsWith("ID=")) return line.substring(3).replace("\"", "").trim();
            }
        } catch (Exception ignored) {
        }
        return hasRootfs() ? "unknown" : "";
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", hasProot() && Build.SUPPORTED_ABIS.length > 0 && Build.SUPPORTED_ABIS[0].equals("arm64-v8a"));
        r.put("installed", hasRootfs());
        r.put("installing", installing);
        r.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        r.put("distro", distro()); // "debian", "alpine" (an install from before decision 190) or ""
        r.put("seccomp", ProotMode.of(getContext()).on());
        call.resolve(r);
    }

    /**
     * The speed switch for proot's filter: with `on` it is set. Resolves with { state, why, others } – others: how many
     * shells and terminals still run the other way than one that starts now (each keeps the way it was started with).
     */
    @PluginMethod
    public void prootMode(PluginCall call) {
        ProotMode m = ProotMode.of(getContext());
        Boolean on = call.getBoolean("on");
        if (on != null) m.set(on);
        String state = m.state();
        int others = 0;
        for (Sh s : shells.values()) if (s.seccomp != state.equals("new")) others++;
        for (Pty p : ptys.values()) if (p.seccomp != state.equals("new")) others++;
        JSObject r = new JSObject();
        r.put("state", state);
        r.put("why", m.why());
        r.put("told", m.told());
        r.put("others", others);
        call.resolve(r);
    }

    private void progress(String phase, int pct) {
        JSObject o = new JSObject();
        o.put("phase", phase);
        o.put("pct", pct);
        ShellPlugin now = current;
        if (now != null) now.notifyListeners("install", o);
    }

    /**
     * Downloads the root filesystem (a .tar.gz from the given https address, checked against its SHA-256) and unpacks
     * it (decision 190). `auth`: an Authorization header for the first request only (Docker Hub's registry hands out
     * the Debian image after a sign-in token; its answer is a redirect to a download server that must not get it).
     * The home folder /root of an earlier install is kept – the user's files, clones and sign-ins stay where they are.
     */
    @PluginMethod
    public void install(final PluginCall call) {
        final String url = call.getString("url", "");
        final String sha = call.getString("sha256", "");
        final String auth = call.getString("auth", "");
        final long size = Args.whole(call, "size", 0L);
        if (!url.startsWith("https://")) {
            call.reject("The Linux image must come from an https address");
            return;
        }
        if (installing) {
            call.reject("Already installing");
            return;
        }
        if (removing) {
            call.reject("Linux is being removed – install it again when that is done");
            return;
        }
        installing = true;
        new Thread(() -> {
            File tgz = new File(getContext().getCacheDir(), "rootfs.tar.gz");
            File fresh = null;
            final String[] stage = {""};
            try {
                linuxDir().mkdirs();
                stage[0] = "downloading";
                progress("download", 0);
                HttpURLConnection c = open(url, auth);
                long total = c.getContentLengthLong() > 0 ? c.getContentLengthLong() : size;
                java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tgz)) {
                    byte[] b = new byte[64 * 1024];
                    long got = 0;
                    int n;
                    int last = -1;
                    while ((n = in.read(b)) > 0) {
                        out.write(b, 0, n);
                        md.update(b, 0, n);
                        got += n;
                        int pct = total > 0 ? (int) (got * 100 / total) : 0;
                        if (pct != last) {
                            last = pct;
                            progress("download", pct);
                        }
                    }
                }
                if (!sha.isEmpty()) {
                    StringBuilder hex = new StringBuilder();
                    for (byte x : md.digest()) hex.append(String.format("%02x", x));
                    if (!hex.toString().equalsIgnoreCase(sha)) throw new Exception("The download did not match its checksum");
                }
                stage[0] = "unpacking";
                progress("unpack", 0);
                fresh = LinuxSwap.fresh(linuxDir());
                final long all = tgz.length();
                RootfsTar.extract(tgz, fresh, (read) -> progress("unpack", all > 0 ? (int) Math.min(99, read * 100 / all) : 0));
                if (!new File(fresh, "bin/sh").exists()) throw new Exception("Unpacking left no /bin/sh");
                stage[0] = "setting it up";
                setUp(fresh);
                // nothing runs in the old Linux while it is replaced
                for (Sh sh : shells.values()) if (sh.p != null) sh.p.destroyForcibly();
                shells.clear();
                LinuxSwap.put(linuxDir(), fresh);
                progress("done", 100);
                installing = false;
                call.resolve();
            } catch (Throwable t) {
                // a half unpacked system goes, and /root is where it was (or comes back with the next install, when there is no Linux)
                tgz.delete();
                if (fresh != null) Trees.delete(fresh);
                if (LinuxSwap.mend(linuxDir())) LinuxSwap.clear(linuxDir());
                installing = false;
                // the kind of error too: java.nio's "file already exists" is only the path otherwise
                String why = t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
                call.reject("Install failed" + (stage[0].isEmpty() ? "" : " while " + stage[0]) + ": " + why + (new File(linuxDir(), LinuxSwap.HOME).isDirectory() ? " – your /root folder is kept and comes back with the next install" : ""));
            } finally {
                tgz.delete();
            }
        }).start();
    }

    /** GET with the sign-in header on the first request only; redirects followed by hand (at most 5, https only). */
    private static HttpURLConnection open(String url, String auth) throws Exception {
        String at = url;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(at).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            if (i == 0 && auth != null && !auth.isEmpty()) c.setRequestProperty("Authorization", auth);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = c.getHeaderField("Location");
                c.disconnect();
                if (next == null) throw new Exception("The download server sent a redirect without an address");
                at = new URL(new URL(at), next).toString();
                if (!at.startsWith("https://")) throw new Exception("The download was redirected away from https");
                continue;
            }
            if (code == 429) throw new Exception("Docker Hub's download limit for this network is reached – try again in an hour or two, or on another network");
            if (code != 200) throw new Exception("The download server answered " + code);
            return c;
        }
        throw new Exception("Too many redirects");
    }

    /**
     * What the image needs to run under proot on a phone: name servers and hosts (a container image leaves them to the
     * container runtime – often a link to a file that is not there, never written through), the Linux folders the app
     * binds, and apt told not to switch to its _apt user (proot only pretends to be root, so that switch fails).
     */
    private static void setUp(File root) throws Exception {
        for (String d : new String[] {"root", "work", "tmp", "etc/apt/apt.conf.d", "etc/profile.d"}) new File(root, d).mkdirs();
        // /tmp and /var/tmp are shared: sticky (1777), as on any Linux – Claude Code checks it
        for (String d : new String[] {"tmp", "var/tmp"}) {
            try {
                File t = new File(root, d);
                t.mkdirs();
                android.system.Os.chmod(t.getPath(), 01777);
            } catch (Exception ignored) {
            }
        }
        writeFresh(new File(root, "etc/resolv.conf"), "nameserver 1.1.1.1\nnameserver 8.8.8.8\n");
        File hosts = new File(root, "etc/hosts");
        if (java.nio.file.Files.isSymbolicLink(hosts.toPath()) || !hosts.exists() || hosts.length() == 0)
            writeFresh(hosts, "127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n");
        if (new File(root, "usr/bin/apt-get").exists()) {
            writeFresh(new File(root, "etc/apt/apt.conf.d/99chronicle"),
                "// Chronicle (decision 190): apt under proot on a phone\n"
                    + "APT::Sandbox::User \"root\";\n"
                    + "APT::Install-Recommends \"false\";\n"
                    + "Acquire::Retries \"3\";\n"
                    + "Dpkg::Use-Pty \"false\";\n");
            writeFresh(new File(root, "etc/profile.d/chronicle-apt.sh"), "export DEBIAN_FRONTEND=noninteractive\n");
        }
    }

    /** Writes a file, replacing a link at its name instead of writing through it. */
    private static void writeFresh(File f, String text) throws Exception {
        java.nio.file.Files.deleteIfExists(f.toPath());
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static String readAll(InputStream in) throws Exception {
        StringBuilder sb = new StringBuilder();
        byte[] b = new byte[4096];
        int n;
        while ((n = in.read(b)) > 0) sb.append(new String(b, 0, n, StandardCharsets.UTF_8));
        return sb.toString();
    }

    @PluginMethod
    public void uninstall(PluginCall call) {
        if (removing) {
            call.reject("Linux is already being removed");
            return;
        }
        if (installing) {
            call.reject("Linux is being installed – remove it when that is done");
            return;
        }
        removing = true;
        // on a thread of its own: a system with many files takes a while, and every other call of the app waited for it
        new Thread(() -> {
            try {
                synchronized (shells) {
                    for (Sh s : shells.values()) if (s.p != null) s.p.destroyForcibly();
                    shells.clear();
                }
                for (Pty p : ptys.values()) p.end();
                ptys.clear();
                boolean gone = Trees.delete(linuxDir());
                if (!gone) { // a program that was still ending wrote something meanwhile: once more
                    Thread.sleep(1000);
                    gone = Trees.delete(linuxDir());
                }
                removing = false;
                if (gone) call.resolve();
                else call.reject("Part of Linux could not be removed – close the app, open it and remove it again");
            } catch (Throwable t) {
                removing = false;
                call.reject("Could not remove Linux: " + t.getMessage());
            }
        }, "linux-remove").start();
    }

    /** "host:guest;host:guest" -> the binds that exist and are readable. Anything else is ignored, never guessed. */
    /** With "All files access" allowed (Settings › Connections › Linux terminal), the phone's storage is at /sdcard too. */
    static String withStorage(String spec) {
        String s = spec == null ? "" : spec;
        File sd = android.os.Environment.getExternalStorageDirectory(); // /storage/emulated/0 for the main user, …/10 in a work profile or for a second user
        if (!DevicePlugin.allFiles() || !sd.isDirectory() || s.contains(":/sdcard")) return s;
        return s.isEmpty() ? sd.getPath() + ":/sdcard" : s + ";" + sd.getPath() + ":/sdcard";
    }

    private static java.util.List<String> parseMounts(String spec) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if (spec == null || spec.isEmpty()) return out;
        for (String part : spec.split(";")) {
            int i = part.indexOf(':');
            if (i <= 0) continue;
            String host = part.substring(0, i).trim();
            String guest = part.substring(i + 1).trim();
            if (!host.startsWith("/") || !guest.startsWith("/") || guest.contains("..")) continue;
            File h = new File(host);
            if (!h.isDirectory() || !h.canRead()) continue;
            out.add(host + ":" + guest);
        }
        return out;
    }

    private Sh spawn(String id, String mountsSpec) throws Exception {
        File tmp = new File(getContext().getCacheDir(), "proot");
        new File(rootfs(), "workspace").mkdirs(); // the app-side bridge mirrors this chat's workspace here
        NameServers.now(getContext(), rootfs());
        List<String> tail = new ArrayList<>();
        for (String b : parseMounts(mountsSpec)) {
            tail.add("-b");
            tail.add(b);
        }
        tail.add("-w");
        tail.add("/root");
        tail.add("/bin/sh");
        ProcessBuilder pb = proot(getContext(), tmp, tail);
        // a chat shell's proot does not end everything under it when its shell ends: a timed-out command's shell is
        // stopped (or it would go on with the rest of the line), and a `nohup … &` server started earlier must live on.
        // What runs here is stopped by the reaper (procs.js), not by proot; the terminal and the self-test keep the flag
        pb.command().remove("--kill-on-exit");
        // every process this shell starts inherits it: the app finds what a chat left running (`nohup … &`) by it
        pb.environment().put("OCM_SHELL", id);
        final Sh s = new Sh();
        s.by = this;
        s.mounts = mountsSpec == null ? "" : mountsSpec;
        s.seccomp = seccomp(pb);
        s.p = pb.start();
        s.in = s.p.getOutputStream();
        final String key = id;
        new Thread(() -> {
            // decoded as a stream: a character split between two reads (é, emoji, CJK) is not turned into �
            try (java.io.Reader in = new java.io.InputStreamReader(s.p.getInputStream(), StandardCharsets.UTF_8)) {
                char[] b = new char[8192];
                int n;
                while ((n = in.read(b)) > 0) onData(key, s, new String(b, 0, n));
            } catch (Exception ignored) {
            }
            onExit(key, s);
        }).start();
        return s;
    }

    /**
     * Where the marker is after `added` new characters, or -1. Only the new ones are searched, and enough before them for
     * a marker or an exit code (at most 3 digits and "__") cut in two: from the start each time, a long output was
     * searched again with every piece. Asked after the buffer was cut to size: it counts from its end.
     */
    static int markerAt(StringBuilder buf, String marker, int added) {
        return buf.indexOf(marker, Math.max(0, buf.length() - added - marker.length() - 16));
    }

    /**
     * Another shell takes this one's place. It is let go, not ended: everything under a proot ends with it, so a server
     * started in it with nohup would be gone because a folder was linked. Its input is closed; it ends by itself after its
     * last process. Only a command that timed out and still runs is a reason to end it.
     */
    static void leave(Sh s) {
        boolean runs;
        synchronized (s) {
            runs = s.skipUntil != null;
        }
        if (runs) s.p.destroyForcibly();
        else
            try {
                s.in.close();
            } catch (Exception ignored) {
            }
    }

    private void onData(String id, Sh s, String text) {
        PluginCall done = null;
        String out = null;
        int exit = 0;
        boolean quiet = false;
        synchronized (s) {
            s.buf.append(text);
            // a command that prints without end must not eat the phone's memory: keep the newest part (the marker is at the end)
            if (s.buf.length() > 4_000_000) s.buf.delete(0, s.buf.length() - 2_000_000);
            // a command that already timed out is still running: its output (and its marker) belong to
            // nobody now, so it is dropped up to its marker instead of being blamed on the next command
            if (s.skipUntil != null) {
                int i = s.buf.indexOf(s.skipUntil);
                if (i >= 0) {
                    int end = s.buf.indexOf("__", i + s.skipUntil.length());
                    if (end >= 0) {
                        s.buf.delete(0, end + 2);
                        s.skipUntil = null;
                    } else {
                        quiet = true; // the marker is here, its exit code is still arriving
                    }
                } else {
                    int keep = s.skipUntil.length() + 8;
                    if (s.buf.length() > keep) s.buf.delete(0, s.buf.length() - keep);
                    quiet = true;
                }
            }
            if (!quiet && s.marker != null) {
                int i = markerAt(s.buf, s.marker, text.length());
                if (i >= 0) {
                    int end = s.buf.indexOf("__", i + s.marker.length());
                    if (end >= 0) {
                        try {
                            exit = Integer.parseInt(s.buf.substring(i + s.marker.length(), end).trim());
                        } catch (Exception ignored) {
                        }
                        out = s.buf.substring(0, i);
                        s.buf.setLength(0);
                        done = s.pending;
                        s.pending = null;
                        s.marker = null;
                        if (s.timeout != null) ui.removeCallbacks(s.timeout);
                    }
                }
            }
        }
        if (quiet) return;
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("data", done != null ? out : text);
        if (done == null || (out != null && out.length() > 0)) notifyListeners("out", o);
        if (done != null) {
            JSObject r = new JSObject();
            r.put("output", out);
            r.put("exit", exit);
            done.resolve(r);
        }
    }

    private void onExit(String id, Sh s) {
        PluginCall done;
        String out;
        synchronized (s) {
            done = s.pending;
            s.pending = null;
            out = s.buf.toString();
            if (s.timeout != null) ui.removeCallbacks(s.timeout);
        }
        if (shells.get(id) == s) shells.remove(id);
        if (done != null) {
            JSObject r = new JSObject();
            r.put("output", out);
            // `exit 3` in a command ends the shell itself: say the code it ended with, not just "ended"
            int code = -1;
            try {
                if (s.p.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)) code = s.p.exitValue();
            } catch (Exception ignored) {
            }
            r.put("exit", code);
            r.put("ended", true);
            done.resolve(r);
        }
    }

    /** Exists while something was typed into the command running in this shell (`input`), as seen inside Linux. */
    static String typedFlag(String id) {
        return "/tmp/.ocm-in-" + id.replaceAll("[^A-Za-z0-9]", "_");
    }

    /**
     * The command, then the line that says it is over. What `input` typed and the program did not read is still in the
     * shell's own input, and the shell would run it as its next command: read away first – only when something was typed,
     * so every other command ends as it always did (decision 615). `|| :`: after `set -e` the time limit's own exit code
     * would end the shell there, and a command that went well would be told as failed.
     */
    static String withMarker(String cmd, String marker, String flag) {
        return cmd + "\n__ocm_r=$?; [ ! -e " + flag + " ] || { rm -f " + flag + "; timeout 1 cat >/dev/null 2>&1 || :; }; echo " + marker + "${__ocm_r}__\n";
    }

    /**
     * A long command goes through a file: the shell reads what it is given in blocks, and with the end of one inside the
     * line above, a `read` in the command took the rest of that line for your answer and nobody was told it had ended
     * (seen with busybox). The file goes at once; the shell has it open.
     */
    private String viaFile(String id, String cmd) {
        if (cmd.length() < 3000) return cmd;
        String at = typedFlag(id).replace("ocm-in-", "ocm-cmd-");
        try (FileOutputStream f = new FileOutputStream(new File(rootfs(), at.substring(1)))) {
            f.write(("rm -f " + at + "\n" + cmd + "\n").getBytes(StandardCharsets.UTF_8));
        } catch (java.io.IOException e) {
            return cmd;
        }
        return ". " + at;
    }

    /**
     * Types into the command that runs in this shell now (decision 615): its input is the shell's own, which stays open
     * while it runs. Refused when nothing runs there – the shell itself would take the words for a command.
     */
    @PluginMethod
    public void input(final PluginCall call) {
        final String id = call.getString("id", "main");
        final byte[] data = call.getString("data", "").getBytes(StandardCharsets.UTF_8);
        final Sh s = shells.get(id);
        new Thread(() -> { // writing can wait for the program to read
            try {
                if (s == null) throw new Exception("Nothing is running there");
                synchronized (s.writing) {
                    synchronized (s) {
                        if (s.pending == null || !s.given) throw new Exception("Nothing is running there any more");
                    }
                    new FileOutputStream(new File(rootfs(), typedFlag(id).substring(1))).close();
                    s.in.write(data);
                    s.in.flush();
                }
                call.resolve();
            } catch (Throwable t) {
                call.reject(t.getMessage());
            }
        }, "shell-type").start();
    }

    /** Runs one command in this chat's shell (started on first use) and resolves with its output and exit code. */
    @PluginMethod
    public void exec(final PluginCall call) {
        final String id = call.getString("id", "main");
        final String cmd = call.getString("cmd", "");
        final int timeoutMs = Math.max(1000, Math.min(600000, call.getInt("timeoutMs", 60000)));
        if (!hasProot() || !hasRootfs()) {
            call.reject("Linux is not installed yet");
            return;
        }
        final String mountsSpec = withStorage(call.getString("mounts", ""));
        new Thread(() -> {
            try {
                // not under the lock below: the check can take seconds, and the screen's end waits for that lock
                if (shells.get(id) == null) ProotMode.of(getContext()).ready();
                Sh s;
                synchronized (shells) {
                    s = shells.get(id);
                    if (s != null && s.p.isAlive() && !mountsSpec.equals(s.mounts)) {
                        // a bind cannot be added to a running proot: start a new shell with the new mounts
                        if (s.pending != null) {
                            call.reject("The shell is busy with another command – try again when it finishes");
                            return;
                        }
                        leave(s);
                        shells.remove(id);
                        s = null;
                    }
                    if (s == null || !s.p.isAlive()) {
                        s = spawn(id, mountsSpec);
                        shells.put(id, s);
                    }
                }
                final Sh sh = s;
                final String script;
                synchronized (sh) {
                    if (sh.pending != null) {
                        call.reject("The previous command in this shell is still running");
                        return;
                    }
                    sh.buf.setLength(0);
                    sh.marker = "__OCMDONE" + UUID.randomUUID().toString().replace("-", "").substring(0, 10) + "_";
                    sh.pending = call;
                    sh.given = false;
                    sh.timeout = () -> {
                        PluginCall c;
                        String out;
                        synchronized (sh) {
                            c = sh.pending;
                            sh.pending = null;
                            out = sh.buf.toString();
                            // the command keeps running: its later output is dropped up to its marker, so
                            // the next command's answer is not polluted by it. The shell is NOT killed -
                            // that is what turned one slow build into a lost shell.
                            sh.skipUntil = sh.marker;
                            sh.marker = null;
                            sh.buf.setLength(0);
                        }
                        if (c != null) {
                            JSObject r = new JSObject();
                            r.put("output", out);
                            r.put("exit", -1);
                            r.put("timedOut", true);
                            r.put("running", true);
                            c.resolve(r);
                        }
                    };
                    ui.postDelayed(sh.timeout, timeoutMs);
                    new File(rootfs(), typedFlag(id).substring(1)).delete(); // of a command that ended its shell itself
                    script = withMarker(viaFile(id, cmd), sh.marker, typedFlag(id));
                }
                // outside the lock its output is read under: a script longer than the pipe waits for the shell to take it,
                // and the shell waits for its output to be read – with the lock held neither went on, and the timeout
                // stopped the screen's thread too
                try {
                    synchronized (sh.writing) {
                        sh.in.write(script.getBytes(StandardCharsets.UTF_8));
                        sh.in.flush();
                        sh.given = true;
                    }
                } catch (java.io.IOException e) {
                    // the shell ended meanwhile: not left "busy". Its end may have answered this call already
                    synchronized (sh) {
                        if (sh.pending != call) return;
                        sh.pending = null;
                        sh.marker = null;
                        if (sh.timeout != null) ui.removeCallbacks(sh.timeout);
                    }
                    throw e;
                }
            } catch (Throwable t) {
                call.reject("Could not run the command: " + t.getMessage());
            }
        }).start();
    }

    // ---------- full-screen programs (vim, htop, less…): a real terminal through `script` ----------
    private static final Map<String, Pty> ptys = new java.util.concurrent.ConcurrentHashMap<>();

    private static final class Pty {
        final ShellPlugin by; // the screen that started it
        final Process p;
        final boolean seccomp;
        final InputQueue in;

        Pty(ShellPlugin by, Process p, boolean seccomp) {
            this.by = by;
            this.seccomp = seccomp;
            this.p = p;
            in = new InputQueue(p.getOutputStream(), "pty-in");
        }

        /** Ended – never on the thread all native calls share: ending a process also closes its input, which waits for a write to it. */
        void end() {
            in.end("The terminal was closed");
            p.destroyForcibly();
        }
    }

    /** Start a program on a pseudo-terminal: events ptyData { id, b64 } and ptyExit { id, code }. */
    @PluginMethod
    public void ptyStart(final PluginCall call) {
        final String id = call.getString("id", "pty").replaceAll("[^A-Za-z0-9_-]", "");
        final String cmd = call.getString("cmd", "sh -l");
        final int cols = Math.max(20, Math.min(400, call.getInt("cols", 80)));
        final int rows = Math.max(5, Math.min(200, call.getInt("rows", 24)));
        if (!hasProot() || !hasRootfs()) {
            call.reject("Linux is not installed yet");
            return;
        }
        try {
            final Pty old = ptys.remove(id);
            if (old != null) new Thread(old::end, "pty-end").start();
            File tmp = new File(getContext().getCacheDir(), "proot");
            List<String> tail = new ArrayList<>();
            for (String b : parseMounts(withStorage(call.getString("mounts", "")))) {
                tail.add("-b");
                tail.add(b);
            }
            tail.add("-w");
            tail.add("/root");
            tail.add("/bin/sh");
            tail.add("-c");
            // `script` gives the program a real terminal; its tty is noted so the window size can be changed later
            String inner = "tty > /tmp/ocm-pty-" + id + "; stty rows " + rows + " cols " + cols + " 2>/dev/null; exec " + cmd;
            // Debian has `script` (bsdutils); Alpine's busybox does not: there it is installed the first time (about 1 MB)
            String need = "command -v script >/dev/null 2>&1 || { echo 'Setting up the terminal (one time, about 1 MB)…'; "
                + "if command -v apk >/dev/null 2>&1; then apk add --no-cache util-linux-misc >/tmp/ocm-pty-setup.log 2>&1 || apk add --no-cache util-linux >>/tmp/ocm-pty-setup.log 2>&1; "
                + "else DEBIAN_FRONTEND=noninteractive apt-get install -y -q bsdutils >/tmp/ocm-pty-setup.log 2>&1; fi; }; "
                + "command -v script >/dev/null 2>&1 || { echo 'The terminal program (script, from util-linux) could not be installed:'; tail -n 5 /tmp/ocm-pty-setup.log; exit 127; }; ";
            NameServers.now(getContext(), rootfs()); // a terminal, or an agent in it, started with whatever the last chat shell had written
            tail.add(need + "exec script -q -c " + shq(inner) + " /dev/null");
            ProcessBuilder pb = proot(getContext(), tmp, tail);
            pb.environment().put("TERM", "xterm-256color");
            pb.environment().put("COLORTERM", "truecolor");
            pb.redirectErrorStream(true);
            final Process p = pb.start();
            final Pty pty = new Pty(this, p, seccomp(pb));
            ptys.put(id, pty);
            new Thread(() -> {
                try (InputStream in = p.getInputStream()) {
                    byte[] b = new byte[16384];
                    int n;
                    while ((n = in.read(b)) > 0) {
                        JSObject o = new JSObject();
                        o.put("id", id);
                        o.put("b64", android.util.Base64.encodeToString(b, 0, n, android.util.Base64.NO_WRAP));
                        notifyListeners("ptyData", o);
                    }
                } catch (Exception ignored) {
                }
                int code = -1;
                try {
                    code = p.waitFor();
                } catch (Exception ignored) {
                }
                ptys.remove(id, pty);
                pty.in.end("Not running");
                JSObject o = new JSObject();
                o.put("id", id);
                o.put("code", code);
                notifyListeners("ptyExit", o);
            }).start();
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not start it: " + e.getMessage());
        }
    }

    /** Keys typed in the terminal (as text; control keys are their control characters). */
    @PluginMethod
    public void ptyWrite(PluginCall call) {
        Pty p = ptys.get(call.getString("id", "pty"));
        if (p == null) {
            call.reject("Not running");
            return;
        }
        p.in.write(call.getString("data", "").getBytes(StandardCharsets.UTF_8), call::resolve, call::reject);
    }

    /** A new window size: stty on the program's terminal, then SIGWINCH to whatever runs on it. */
    @PluginMethod
    public void ptyResize(final PluginCall call) {
        final String id = call.getString("id", "pty").replaceAll("[^A-Za-z0-9_-]", "");
        final int cols = Math.max(20, Math.min(400, call.getInt("cols", 80)));
        final int rows = Math.max(5, Math.min(200, call.getInt("rows", 24)));
        new Thread(() -> {
            try {
                File tmp = new File(getContext().getCacheDir(), "proot");
                List<String> tail = new ArrayList<>();
                tail.add("/bin/sh");
                tail.add("-c");
                tail.add("T=$(cat /tmp/ocm-pty-" + id + " 2>/dev/null) && stty -F \"$T\" rows " + rows + " cols " + cols + " && for p in /proc/[0-9]*; do [ \"$(readlink $p/fd/0 2>/dev/null)\" = \"$T\" ] && kill -WINCH ${p#/proc/} 2>/dev/null; done; true");
                Process p = proot(getContext(), tmp, tail).start();
                p.waitFor(5, java.util.concurrent.TimeUnit.SECONDS);
            } catch (Exception ignored) {
            }
            call.resolve();
        }).start();
    }

    @PluginMethod
    public void ptyKill(PluginCall call) {
        final Pty p = ptys.remove(call.getString("id", "pty"));
        if (p != null) new Thread(p::end, "pty-end").start();
        call.resolve();
    }

    private static String shq(String s) {
        return "'" + s.replace("'", "'\\''") + "'";
    }

    /**
     * Stops this chat's shell (a running command is cut off). The kernel ends everything under a proot that is killed
     * (scripts/proot), so destroying it kills everything under it – a `nohup … &` server started earlier too. With spare: true (the reaper has already
     * stopped the command and the shell that ran it) the proot is only let go: its input is closed and it ends by
     * itself once its last process, such a server, ends. The chat's next command gets a new shell.
     */
    @PluginMethod
    public void kill(PluginCall call) {
        String id = call.getString("id", "main");
        Sh s = shells.remove(id);
        if (s != null && s.p != null) {
            if (Boolean.TRUE.equals(call.getBoolean("spare", false))) {
                try {
                    s.in.close();
                } catch (Exception ignored) {
                }
            } else s.p.destroyForcibly();
        }
        call.resolve();
    }
}
