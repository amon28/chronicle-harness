package dev.chronicle.app;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.PowerManager;
import android.os.StatFs;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * On-device models (decision 292): the phone's abilities (RAM, free RAM, chip, GPU, free space, heat) for the
 * "For this phone" picks and the memory checks, and the model downloader – from Hugging Face only, resumable (a
 * .part file and an HTTP Range request), checked against the catalogue's size and SHA-256, a zip unpacked into its
 * folder. Models live in the app's own external files folder (no permission; removed with the app).
 *
 * JS: ModelStore.device() · download({ id, url, name, size, sha256, unzip, unpacked?, unmetered? }) with events "progress"
 * {id, done, total}, "waiting" {id, for: 'network' | 'unmetered' | ''} and "finished" {id, ok, path?, error?, unmetered?}
 * (unmetered: it began on such a network and does not go on over another; handed on to a model's next file) · cancel({ id }) · list() · remove({ name }) · path({ name })
 */
@CapacitorPlugin(name = "ModelStore")
public class ModelStorePlugin extends Plugin {
    // static: a download goes on when the app's screen – and this plugin with it – is made anew after a renderer crash.
    // The new one could not pause it, and starting it again said "already downloading" (decision 606)
    private static final ExecutorService pool = Executors.newFixedThreadPool(2);
    // those begun on a metered network have two places of their own: what waits for Wi-Fi (half an hour, perhaps) is not in their way
    private static final ExecutorService meteredPool = Executors.newFixedThreadPool(2);
    private static final Map<String, Run> running = new ConcurrentHashMap<>();
    // decision 565: asked for and waiting for its place; a Pause ends one there and then
    private static final Map<String, Waiting> waiting = new ConcurrentHashMap<>();
    private static final Map<String, HttpURLConnection> conns = new ConcurrentHashMap<>(); // so Pause does not wait for the next read
    private static volatile ModelStorePlugin current; // the screen there is now: every download reports to it

    static final class Run {
        final AtomicBoolean stop = new AtomicBoolean(false);
        final String path;
        final DownloadNet net;
        ModelStorePlugin by; // the screen that asked for it last

        Run(String path, ModelStorePlugin by, DownloadNet net) {
            this.path = path;
            this.by = by;
            this.net = net;
        }

        /** Asked for again by a screen made since: from now on it is that one's. false = the same screen asks twice. */
        synchronized boolean takenOver(String target, ModelStorePlugin screen) {
            if (by == screen || stop.get() || !path.equals(target)) return false; // (paused: it is ending)
            by = screen;
            return true;
        }
    }

    @Override
    public void load() {
        current = this;
        long n = freeNow();
        if (spareGoes(n, n, 1000)) spareFile().delete(); // before the page opens its database
    }

    // 64 MB of the app's own, given back when the phone is nearly full (decision 751). Another app can fill the phone to the last byte (a
    // video, a download); Chromium throws its whole database away when it tidies up in just that moment, and reading alone makes it tidy up
    static final long SPARE = 64L << 20;
    static final long SPARE_GOES = 56L << 20; // before the app stops saving (48, freeroom.js)
    static final long SPARE_COMES = 400L << 20;
    private static final AtomicBoolean sparing = new AtomicBoolean(false);
    static volatile long asked; // when the page last wanted to know

    private File spareFile() {
        return new File(getContext().getNoBackupFilesDir(), "spare");
    }

    /**
     * Given back now? was: the free room ms ago. While it still falls, what writes there would take this too: then only at the end, when
     * that has been refused (two looks at the same number).
     */
    static boolean spareGoes(long free, long was, long ms) {
        return free >= 0 && free < SPARE_GOES && (was - free) * 1000 <= (1L << 20) * Math.max(1, ms);
    }

    /** Plenty of room: it is made (again), in the background. Not much: a thread looks, the oftener the less there is, as long as the page asks. */
    static void spare(File f, java.util.function.LongSupplier free) {
        long now = free.getAsLong();
        boolean there = f.length() > 0;
        if (now < 0 || (now < SPARE_COMES ? !there : f.length() >= SPARE) || !sparing.compareAndSet(false, true)) return;
        Thread t = new Thread(() -> {
            try {
                if (now >= SPARE_COMES) {
                    try (FileOutputStream out = new FileOutputStream(f)) {
                        byte[] none = new byte[1 << 20]; // (written, not only made that long: that would take no room)
                        for (long n = 0; n < SPARE; n += none.length) out.write(none);
                    }
                    return;
                }
                long was = now, at = System.nanoTime();
                while (was >= 0 && was < SPARE_COMES && System.nanoTime() - asked < 30_000_000_000L) {
                    Thread.sleep(Math.max(100, Math.min(2000, was / (200 << 10))));
                    long n = free.getAsLong(), t1 = System.nanoTime();
                    if (spareGoes(n, was, (t1 - at) / 1_000_000)) {
                        f.delete();
                        return;
                    }
                    was = n;
                    at = t1;
                }
            } catch (Exception e) {
                f.delete(); // half made, or the disk said no
            } finally {
                sparing.set(false);
            }
        });
        t.setPriority(now >= SPARE_COMES ? Thread.MIN_PRIORITY : Thread.NORM_PRIORITY);
        t.start();
    }

    /** How big the storage is that they are on; -1 when Android does not say. */
    private long sizeOfAll() {
        try {
            return new StatFs(getContext().getFilesDir().getPath()).getTotalBytes();
        } catch (Exception e) {
            return -1;
        }
    }

    /** Free room where the app's chats and files are; -1 when Android does not say. */
    private long freeNow() {
        try {
            return new StatFs(getContext().getFilesDir().getPath()).getAvailableBytes();
        } catch (Exception e) {
            return -1;
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (current == this) current = null;
        super.handleOnDestroy();
    }

    private static void say(String event, JSObject data) {
        ModelStorePlugin now = current;
        if (now != null) now.notifyListeners(event, data);
    }

    private static final class Waiting {
        final String path;

        Waiting(String path) {
            this.path = path;
        }
    }

    static File dir(Context ctx) {
        File d = ctx.getExternalFilesDir("models");
        if (d == null) d = new File(ctx.getFilesDir(), "models");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /** App-private internal storage: native libraries must load from here (external storage is mounted noexec). */
    static File internalDir(Context ctx) {
        File d = new File(ctx.getFilesDir(), "models");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /** Where a download goes: the models folder (or the internal one), optionally one plain-named folder inside. */
    static File target(Context ctx, String folder, String name, boolean internal) {
        File base = internal ? internalDir(ctx) : dir(ctx);
        if (folder != null && !folder.isEmpty()) {
            File f = inDir(ctx, folder); // checks the name
            base = new File(base, f.getName());
            base.mkdirs();
        }
        File t = inDir(ctx, name);
        return new File(base, t.getName());
    }

    /** Downloads come from Hugging Face, or from Off Grid AI's repository at the one pinned commit (Qualcomm's NPU runtime, decision 293). */
    static boolean allowed(URL u, String sha) {
        if (!"https".equals(u.getProtocol())) return false;
        if ("huggingface.co".equals(u.getHost())) return true;
        // the mirror Hugging Face is copied to (decision 321): only for a file with its SHA-256, so what comes from it is
        // checked against the pin made from Hugging Face itself and cannot be anything else
        if ("hf-mirror.com".equals(u.getHost())) return sha != null && sha.matches("[0-9a-f]{64}");
        return "raw.githubusercontent.com".equals(u.getHost()) && u.getPath().startsWith("/off-grid-ai/OGAM/bf30b4248a44ce77baed509fce6a120b8901ce83/") && !u.getPath().contains("..");
    }

    /**
     * Decision 485: a LoRA from Civitai – its download link only (civitai.com/api/download/models/<version>, which sends
     * on to Civitai's file host), into the LoRA folder only, and only with the file's SHA-256 from Civitai: what comes is
     * checked against it, so it cannot be anything else.
     */
    static boolean civitaiLora(URL u, String sha, String folder) {
        return "https".equals(u.getProtocol()) && "civitai.com".equals(u.getHost()) && u.getPath().matches("/api/download/models/\\d{1,12}")
                && sha != null && sha.matches("[0-9a-f]{64}") && "anima-loras".equals(folder);
    }

    /**
     * Decision 496: the Anima Turbo picture encoder, published as a release of Chronicle's public repository – that
     * release path only, and only with the file's SHA-256 (what comes is checked against it).
     */
    static boolean encoderRelease(URL u, String sha) {
        return "https".equals(u.getProtocol()) && "github.com".equals(u.getHost()) && u.getQuery() == null
                && u.getPath().matches("/amon28/chronicle-harness/releases/download/anima-encoder-v[0-9]{1,3}/[A-Za-z0-9._-]{1,120}\\.bin")
                && sha != null && sha.matches("[0-9a-f]{64}");
    }

    /** A plain file or folder name inside the models folder – never a path. */
    static File inDir(Context ctx, String name) {
        if (name == null || !name.matches("[A-Za-z0-9._-]{1,160}") || name.startsWith(".")) throw new IllegalArgumentException("bad model name");
        return new File(dir(ctx), name);
    }

    /** Free room where the app's chats and files are (decision 751); asked often, so nothing else. → { freeBytes, totalBytes (decision 759): -1 when Android does not say } */
    @PluginMethod
    public void free(PluginCall call) {
        JSObject r = new JSObject();
        asked = System.nanoTime();
        spare(spareFile(), this::freeNow);
        r.put("freeBytes", freeNow());
        r.put("totalBytes", sizeOfAll());
        call.resolve(r);
    }

    @PluginMethod
    public void device(PluginCall call) {
        Context ctx = getContext();
        JSObject r = new JSObject();
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        if (am != null) am.getMemoryInfo(mi);
        r.put("totalMem", mi.totalMem);
        r.put("availMem", mi.availMem);
        r.put("lowMemory", mi.lowMemory);
        r.put("threshold", mi.threshold);
        r.put("cores", Runtime.getRuntime().availableProcessors());
        r.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        r.put("soc", Build.VERSION.SDK_INT >= 31 ? Build.SOC_MODEL : "");
        r.put("socMaker", Build.VERSION.SDK_INT >= 31 ? Build.SOC_MANUFACTURER : "");
        r.put("hardware", Build.HARDWARE);
        r.put("board", Build.BOARD);
        // whether this build carries the Anima Turbo engine (decision 324 review): it is built only with the QNN headers
        r.put("animaTurbo", new java.io.File(getContext().getApplicationInfo().nativeLibraryDir, "libanima_engine.so").exists());
        r.put("model", Build.MODEL);
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("opencl", new File("/vendor/lib64/libOpenCL.so").exists() || new File("/system/vendor/lib64/libOpenCL.so").exists() || new File("/system/lib64/libOpenCL.so").exists() || new File("/vendor/lib64/libOpenCL-pixel.so").exists() || new File("/vendor/lib64/egl/libGLES_mali.so").exists());
        try {
            StatFs fs = new StatFs(dir(ctx).getAbsolutePath());
            r.put("freeBytes", fs.getAvailableBytes());
        } catch (Exception e) {
            r.put("freeBytes", -1);
        }
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        if (pm != null && Build.VERSION.SDK_INT >= 29) r.put("thermal", pm.getCurrentThermalStatus());
        if (pm != null && Build.VERSION.SDK_INT >= 30) {
            float h = pm.getThermalHeadroom(10);
            if (!Float.isNaN(h)) r.put("headroom", h);
        }
        call.resolve(r);
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray a = new JSArray();
        // decision 509: a one-file model downloaded part of the way is its "name.part" here – said apart, so the app can
        // offer "Resume · N to go" and "Delete the N downloaded" (only folder models could)
        JSArray partial = new JSArray();
        File[] fs = dir(getContext()).listFiles();
        if (fs != null) for (File f : fs) {
            if (f.isFile() && f.getName().endsWith(".part")) {
                String base = f.getName().substring(0, f.getName().length() - 5);
                // decision 565: what came in, not the file's length – four ranges are written at their own places at once
                final long came = SplitDownload.partBytes(f);
                if (!new File(f.getParentFile(), base).exists() && came > 0) {
                    JSObject p = new JSObject();
                    p.put("name", base);
                    p.put("bytes", came);
                    partial.put(p);
                }
            }
            if (tempName(f.getName())) continue;
            JSObject o = new JSObject();
            o.put("name", f.getName());
            o.put("bytes", f.isDirectory() ? folderBytes(f) : f.length());
            o.put("folder", f.isDirectory());
            o.put("path", f.getAbsolutePath());
            a.put(o);
        }
        JSObject r = new JSObject();
        r.put("models", a);
        r.put("partial", partial);
        r.put("dir", dir(getContext()).getAbsolutePath());
        call.resolve(r);
    }

    /**
     * The bytes in a model's folder. A ".part" counts what has come in: a split one (decision 330) is as long as the
     * whole file from early on, and a folder must not look complete while one of its files is still coming.
     */
    private static long folderBytes(File d) {
        long n = 0;
        File[] fs = d.listFiles();
        if (fs != null) for (File f : fs) {
            if (f.isDirectory()) n += folderBytes(f);
            else if (f.getName().endsWith(".part")) n += SplitDownload.partBytes(f);
            else if (!tempName(f.getName())) n += f.length();
        }
        return n;
    }

    /** The file a download's own file belongs to ("x" for "x.part", "x.part.ranges" and its .tmp), or null. */
    private static String downloadOwner(String p) {
        for (String end : new String[] { ".part", ".part" + SplitDownload.SUFFIX, ".part" + SplitDownload.SUFFIX + ".tmp" }) {
            if (p.endsWith(end)) return p.substring(0, p.length() - end.length());
        }
        return null;
    }

    /**
     * A download's leftover as the cleaner lists it: a ".part" (its progress file goes with it), or a progress file
     * whose ".part" is gone.
     */
    private static boolean leftover(File f) {
        String p = f.getPath(), owner = downloadOwner(p);
        if (owner == null) return false;
        return p.endsWith(".part") || !new File(owner + ".part").exists();
    }

    /** A download's own files: its ".part", and a split one's progress beside it. */
    private static boolean tempName(String n) {
        return n.endsWith(".part") || n.endsWith(".part" + SplitDownload.SUFFIX) || n.endsWith(".part" + SplitDownload.SUFFIX + ".tmp");
    }

    /** As Linux's own folders are deleted: a read-only one (Go's module cache in a chat's folder) stayed with all in it. */
    static void wipe(File f) {
        Trees.delete(f);
    }

    // ---------- Settings › Storage (decision 514): what the app keeps on the phone, and taking some of it away ----------

    /** Bytes under a path, symbolic links not followed (Linux's root filesystem has many) and unreadable parts skipped. */
    static long sizeOf(File f) {
        if (f == null || !f.exists()) return 0;
        final long[] n = { 0 };
        try {
            java.nio.file.Files.walkFileTree(f.toPath(), new java.nio.file.SimpleFileVisitor<java.nio.file.Path>() {
                @Override
                public java.nio.file.FileVisitResult visitFile(java.nio.file.Path p, java.nio.file.attribute.BasicFileAttributes a) {
                    if (!a.isRegularFile()) return java.nio.file.FileVisitResult.CONTINUE;
                    // decision 759: a split download is as long as the whole file from the start; only what came in takes room
                    long came = p.toString().endsWith(".part") ? SplitDownload.partBytes(p.toFile()) : 0;
                    n[0] += came > 0 ? came : a.size();
                    return java.nio.file.FileVisitResult.CONTINUE;
                }

                @Override
                public java.nio.file.FileVisitResult visitFileFailed(java.nio.file.Path p, IOException e) {
                    return java.nio.file.FileVisitResult.CONTINUE;
                }
            });
        } catch (Exception ignored) {
        }
        return n[0];
    }

    /** Each thing directly in a folder, with its size: [{ name, bytes, folder }]. */
    private static JSArray childrenOf(File dir, java.util.Set<String> skip) {
        JSArray a = new JSArray();
        File[] fs = dir == null ? null : dir.listFiles();
        if (fs != null) for (File f : fs) {
            if (skip != null && skip.contains(f.getName())) continue;
            JSObject o = new JSObject();
            o.put("name", f.getName());
            o.put("bytes", sizeOf(f));
            o.put("folder", f.isDirectory() && !java.nio.file.Files.isSymbolicLink(f.toPath()));
            a.put(o);
        }
        return a;
    }

    /** The folder an area of Settings › Storage names; null for one that cannot be cleared item by item. */
    private File areaDir(String area) {
        Context c = getContext();
        switch (String.valueOf(area)) {
            case "models": return dir(c);
            case "modelsInternal": return internalDir(c);
            case "loras": return new File(dir(c), "anima-loras"); // one by one (decision 614)
            case "cache": return c.getCacheDir();
            case "claude": return new File(ShellPlugin.rootfsOf(c), "root/.claude/projects");
            case "chatWork": return new File(c.getFilesDir(), "shell/work");
            case "chatPhone": return new File(c.getFilesDir(), "shell/phone");
            default: return null;
        }
    }

    /**
     * Where the app's storage goes (decision 514). JS: usage() → { areas: { models, loras (the files in
     * models/anima-loras), modelsInternal, cache, claude,
     * chatFolders, other: [{ name, bytes, folder }] }, linux: { system, home, claude, other }, webview, total, free }
     */
    @PluginMethod
    public void usage(PluginCall call) {
        new Thread(() -> {
            try {
                Context c = getContext();
                File data = new File(c.getApplicationInfo().dataDir);
                File files = c.getFilesDir();
                JSObject areas = new JSObject();
                areas.put("models", childrenOf(dir(c), null));
                areas.put("loras", childrenOf(areaDir("loras"), null));
                File internal = internalDir(c);
                if (!internal.getCanonicalPath().equals(dir(c).getCanonicalPath())) areas.put("modelsInternal", childrenOf(internal, null));
                areas.put("cache", childrenOf(c.getCacheDir(), null));
                File proj = areaDir("claude");
                JSArray sessions = childrenOf(proj, null);
                // a chat's Claude Code folder, with what Claude Code keeps for its sessions elsewhere (decision 516)
                for (int i = 0; i < sessions.length(); i++) {
                    JSONObject o = sessions.getJSONObject(i);
                    long extra = 0;
                    for (File x : claudeExtras(new File(proj, o.getString("name")))) extra += sizeOf(x);
                    o.put("bytes", o.optLong("bytes", 0) + extra);
                }
                areas.put("claude", sessions);
                // the chats' folders as Linux and Claude Code see them (shell/work/<chat>, shell/phone/<chat>)
                JSArray chatFolders = new JSArray();
                for (String side : new String[] { "work", "phone" }) {
                    JSArray l = childrenOf(new File(files, "shell/" + side), null);
                    for (int i = 0; i < l.length(); i++) {
                        JSObject o = JSObject.fromJSONObject(l.getJSONObject(i));
                        o.put("side", side);
                        chatFolders.put(o);
                    }
                }
                areas.put("chatFolders", chatFolders);
                // Linux: the system, the home folder (without Claude Code's), Claude Code's own (sessions and the rest)
                File rootfs = ShellPlugin.rootfsOf(c);
                long rootfsAll = sizeOf(rootfs);
                long home = sizeOf(new File(rootfs, "root"));
                long claudeAll = sizeOf(new File(rootfs, "root/.claude"));
                // Antigravity's and Codex's own folders, and the chats they saved (decision 625)
                long agyAll = sizeOf(new File(rootfs, "root/.gemini"));
                long codexAll = sizeOf(new File(rootfs, "root/.codex"));
                areas.put("antigravity", agentSessions(new File(rootfs, "root/.gemini/antigravity-cli/conversations")));
                areas.put("codex", agentSessions(new File(rootfs, "root/.codex/sessions"), new File(rootfs, "root/.codex/archived_sessions")));
                long linuxAll = sizeOf(new File(files, "linux"));
                JSObject linux = new JSObject();
                linux.put("installed", rootfs.isDirectory());
                linux.put("system", Math.max(0, rootfsAll - home));
                linux.put("home", Math.max(0, home - claudeAll - agyAll - codexAll));
                linux.put("claude", claudeAll);
                linux.put("antigravity", agyAll);
                linux.put("codex", codexAll);
                linux.put("other", Math.max(0, linuxAll - rootfsAll));
                // everything else in the app's private folders, one level down
                java.util.Set<String> known = new java.util.HashSet<>(java.util.Arrays.asList("linux", "shell", "models"));
                JSArray other = childrenOf(files, known);
                File ext = c.getExternalFilesDir(null);
                if (ext != null) {
                    JSArray e = childrenOf(ext, new java.util.HashSet<>(java.util.Collections.singletonList("models")));
                    for (int i = 0; i < e.length(); i++) other.put(e.getJSONObject(i));
                }
                java.util.Set<String> dataKnown = new java.util.HashSet<>(java.util.Arrays.asList("files", "cache", "app_webview", "lib", "code_cache"));
                JSArray d = childrenOf(data, dataKnown);
                for (int i = 0; i < d.length(); i++) other.put(d.getJSONObject(i));
                areas.put("other", other);
                JSObject r = new JSObject();
                r.put("areas", areas);
                r.put("linux", linux);
                r.put("webview", sizeOf(new File(data, "app_webview")));
                r.put("codeCache", sizeOf(new File(data, "code_cache")));
                long total = sizeOf(data) + (ext != null ? sizeOf(ext) : 0) + sizeOf(c.getExternalCacheDir());
                r.put("total", total);
                StatFs st = new StatFs(data.getPath());
                r.put("free", st.getAvailableBytes());
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        }, "storage-usage").start();
    }

    /**
     * Take away things Settings › Storage lists (decision 514): { area: models | modelsInternal | loras | cache | claude,
     * names: [top-level names in it] } → { freed }. A download still running is left alone.
     */
    @PluginMethod
    public void removeUsage(PluginCall call) {
        final File dir = areaDir(call.getString("area", ""));
        final JSArray names = call.getArray("names", new JSArray());
        if (dir == null) {
            call.reject("that area cannot be cleared here");
            return;
        }
        new Thread(() -> {
            long freed = 0;
            JSArray kept = new JSArray();
            try {
                File base = dir.getCanonicalFile();
                for (int i = 0; i < names.length(); i++) {
                    String n = names.getString(i);
                    if (n == null || n.isEmpty() || n.contains("/") || n.contains("\\") || n.equals(".") || n.equals("..")) continue;
                    File f = new File(base, n);
                    if (!base.equals(f.getParentFile())) continue;
                    if (busy(f)) {
                        kept.put(n);
                        continue;
                    }
                    // a Claude Code project: its sessions' checkpoints, to-dos, logs and shell settings go too (decision 516)
                    java.util.List<File> extras = "claude".equals(call.getString("area")) ? claudeExtras(f) : java.util.Collections.emptyList();
                    long b = sizeOf(f);
                    for (File x : extras) b += sizeOf(x);
                    wipe(f);
                    for (File x : extras) wipe(x);
                    if (!f.exists()) freed += b;
                    else kept.put(n);
                }
                JSObject r = new JSObject();
                r.put("freed", freed);
                r.put("kept", kept);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        }, "storage-remove").start();
    }

    private static final java.util.regex.Pattern UUID_IN = java.util.regex.Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    /**
     * Another agent's saved chats (decision 625): [{ name: the id, bytes }]. An id is the last one in a file's or folder's
     * name (Codex: sessions/2026/12/23/rollout-<time>-<id>.jsonl; a database's -wal and -shm count to it). Only measured:
     * they are deleted by the agent's own command. Files without an id in their name are left out.
     */
    private static JSArray agentSessions(File... dirs) {
        JSArray out = new JSArray();
        for (java.util.Map.Entry<String, Long> e : sessionSizes(dirs).entrySet()) {
            JSObject o = new JSObject();
            o.put("name", e.getKey());
            o.put("bytes", (long) e.getValue());
            out.put(o);
        }
        return out;
    }

    static java.util.Map<String, Long> sessionSizes(File... dirs) {
        java.util.Map<String, Long> by = new java.util.TreeMap<>();
        for (File d : dirs) addSessions(d, by, 0);
        return by;
    }

    private static void addSessions(File dir, java.util.Map<String, Long> by, int depth) {
        File[] fs = depth > 4 || java.nio.file.Files.isSymbolicLink(dir.toPath()) ? null : dir.listFiles();
        if (fs == null) return;
        for (File f : fs) {
            String id = null;
            java.util.regex.Matcher m = UUID_IN.matcher(f.getName());
            while (m.find()) id = m.group();
            if (id != null) by.merge(id, sizeOf(f), Long::sum);
            else if (f.isDirectory()) addSessions(f, by, depth + 1);
        }
    }

    /**
     * What Claude Code keeps for a project's sessions outside the project's folder (~/.claude/projects/<project>): each
     * session (<id>.jsonl there) has file-history/<id> (its checkpoints), debug/<id>.txt, session-env/<id> and
     * todos/<id>-*.json. Only those of this project's sessions.
     */
    static java.util.List<File> claudeExtras(File projDir) {
        java.util.List<File> out = new java.util.ArrayList<>();
        File claude = projDir.getParentFile() == null ? null : projDir.getParentFile().getParentFile();
        File[] kids = projDir.listFiles();
        if (claude == null || kids == null) return out;
        File[] todos = new File(claude, "todos").listFiles();
        for (File k : kids) {
            String n = k.getName();
            if (!n.endsWith(".jsonl") || java.nio.file.Files.isSymbolicLink(k.toPath())) continue;
            String sid = n.substring(0, n.length() - 6);
            if (sid.isEmpty() || sid.contains("/") || sid.startsWith(".")) continue;
            for (File x : new File[] { new File(claude, "file-history/" + sid), new File(claude, "debug/" + sid + ".txt"), new File(claude, "session-env/" + sid) }) if (x.exists()) out.add(x);
            if (todos != null) for (File t : todos) if (t.getName().startsWith(sid + "-") || t.getName().equals(sid + ".json")) out.add(t);
        }
        return out;
    }

    /**
     * Copy things Settings › Storage lists out to a folder the user picked (decision 516): { area, names, uri, into: the
     * folder in it ("Chronicle/Models") } → { copied: [names], failed: [{ name, error }] }. Each copy is checked against
     * the original's size; the original stays (the page deletes it after). A file already there with the same bytes is
     * taken as copied (a move that stopped half-way goes on). Something with links in it that cannot be copied as files
     * is refused whole, before anything is written (decision 559). Progress: "copyOutProgress" { done, total, name }.
     */
    @PluginMethod
    public void copyOut(PluginCall call) {
        final File dir = areaDir(call.getString("area", ""));
        final JSArray names = call.getArray("names", new JSArray());
        final String uri = call.getString("uri", "");
        final String into = call.getString("into", "");
        if (dir == null || uri.isEmpty()) {
            call.reject(dir == null ? "that area cannot be copied out" : "no folder picked");
            return;
        }
        new Thread(() -> {
            JSArray copied = new JSArray();
            JSArray failed = new JSArray();
            try {
                androidx.documentfile.provider.DocumentFile dest = androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), android.net.Uri.parse(uri));
                if (dest == null || !dest.isDirectory()) throw new IOException("the picked folder can't be opened");
                for (String seg : into.split("/")) {
                    if (seg.isEmpty() || seg.equals(".") || seg.equals("..")) continue;
                    androidx.documentfile.provider.DocumentFile next = dest.findFile(seg);
                    if (next == null) next = dest.createDirectory(seg);
                    if (next == null || !next.isDirectory()) throw new IOException("can't make the folder " + seg);
                    dest = next;
                }
                File base = dir.getCanonicalFile();
                java.util.List<File> srcs = new java.util.ArrayList<>();
                long total = 0;
                for (int i = 0; i < names.length(); i++) {
                    String n = names.getString(i);
                    if (n == null || n.isEmpty() || n.contains("/") || n.contains("\\") || n.equals(".") || n.equals("..")) continue;
                    File f = new File(base, n);
                    if (!base.equals(f.getParentFile()) || !f.exists()) {
                        failed.put(new JSObject().put("name", n).put("error", "not there"));
                        continue;
                    }
                    if (busyUnder(f)) {
                        failed.put(new JSObject().put("name", n).put("error", "still downloading"));
                        continue;
                    }
                    srcs.add(f);
                    total += sizeOf(f);
                }
                long[] done = { 0, 0 };
                for (File f : srcs) {
                    try {
                        checkLinks(f, f, ShellPlugin.rootfsOf(getContext()));
                        copyTree(f, f, dest, done, total);
                        copied.put(f.getName());
                    } catch (Exception e) {
                        failed.put(new JSObject().put("name", f.getName()).put("error", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
                    }
                }
                JSObject r = new JSObject();
                r.put("copied", copied);
                r.put("failed", failed);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        }, "storage-copy-out").start();
    }

    /** A download is still writing this file, or something in this folder. */
    private static boolean busyUnder(File f) {
        String p = f.getAbsolutePath();
        for (String b : busyPaths) if (b.equals(p) || b.startsWith(p + "/")) return true;
        return false;
    }

    /** A download is still writing this: the file, something in the folder, or its ".part" and a split one's progress. */
    private static boolean busy(File f) {
        String owner = downloadOwner(f.getAbsolutePath());
        return busyUnder(f) || (owner != null && busyPaths.contains(owner));
    }

    /**
     * The file a link in `root` stands for (decision 559). Under proot every hard link is a link to a hidden .l2s. file
     * (git's objects, npm's files), so a folder copied without its links came out broken – and the original was deleted.
     * A link's address can be the phone's, or the one Linux sees: /workspace/…, /chats/<name>/… or a path in its root.
     * Only a file inside `root` itself is taken; anything else (a folder, a file elsewhere, nothing) throws.
     */
    static File linkedFile(File link, File root, File rootfs) throws IOException {
        File cur = link;
        for (int hop = 0; hop < 10; hop++) {
            String t = java.nio.file.Files.readSymbolicLink(cur.toPath()).toString();
            java.util.List<File> at = new java.util.ArrayList<>();
            if (!t.startsWith("/")) at.add(new File(cur.getParentFile(), t));
            else {
                at.add(new File(t));
                for (String guest : new String[] { "/workspace/", "/chats/" + root.getName() + "/" }) if (t.startsWith(guest)) at.add(new File(root, t.substring(guest.length())));
                String base = t.substring(t.lastIndexOf('/') + 1);
                if (base.startsWith(".l2s.")) at.add(new File(cur.getParentFile(), base));
                if (rootfs != null) at.add(new File(rootfs, t));
            }
            File next = null;
            for (File f : at) if (java.nio.file.Files.exists(f.toPath(), java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                next = f;
                break;
            }
            if (next == null) break;
            if (java.nio.file.Files.isSymbolicLink(next.toPath())) {
                cur = next;
                continue;
            }
            if (next.isFile() && next.getCanonicalPath().startsWith(root.getCanonicalPath() + "/")) return next;
            break;
        }
        throw new IOException("“" + link.getName() + "” in it is a link that can’t be copied as a file");
    }

    /** Whether everything in it can be copied out; throws at a link that cannot (proot's own .l2s. links are skipped). */
    static void checkLinks(File f, File root, File rootfs) throws IOException {
        if (java.nio.file.Files.isSymbolicLink(f.toPath())) {
            if (!f.getName().startsWith(".l2s.")) linkedFile(f, root, rootfs);
            return;
        }
        if (!f.isDirectory()) return;
        File[] kids = f.listFiles();
        if (kids == null) throw new IOException("“" + f.getName() + "” can’t be read");
        for (File k : kids) checkLinks(k, root, rootfs);
    }

    /** Whether two streams hold the same bytes. */
    static boolean sameBytes(InputStream a, InputStream b) throws IOException {
        InputStream x = new BufferedInputStream(a, 1 << 18);
        InputStream y = new BufferedInputStream(b, 1 << 18);
        byte[] p = new byte[1 << 16];
        byte[] q = new byte[1 << 16];
        while (true) {
            int n = fill(x, p);
            if (n != fill(y, q)) return false;
            for (int i = 0; i < n; i++) if (p[i] != q[i]) return false;
            if (n < p.length) return true;
        }
    }

    private static int fill(InputStream in, byte[] buf) throws IOException {
        int n = 0;
        int k;
        while (n < buf.length && (k = in.read(buf, n, buf.length - n)) > 0) n += k;
        return n;
    }

    /** One file or folder (and what is in it) of `root` into a picked folder; a link goes as the file it stands for. done: { bytes, last event's time }. */
    private void copyTree(File src, File root, androidx.documentfile.provider.DocumentFile into, long[] done, long total) throws IOException {
        String name = src.getName();
        if (java.nio.file.Files.isSymbolicLink(src.toPath())) {
            if (name.startsWith(".l2s.")) return; // proot's own, between a link and its file
            src = linkedFile(src, root, ShellPlugin.rootfsOf(getContext()));
        }
        androidx.documentfile.provider.DocumentFile there = into.findFile(name);
        if (src.isDirectory()) {
            if (there != null && !there.isDirectory()) throw new IOException(name + " is a file in the picked folder");
            if (there == null) there = into.createDirectory(name);
            if (there == null) throw new IOException("can't make the folder " + name);
            File[] kids = src.listFiles();
            if (kids == null) throw new IOException("“" + name + "” can’t be read");
            for (File k : kids) copyTree(k, root, there, done, total);
            return;
        }
        long len = src.length();
        if (there != null && there.isFile() && there.length() == len) { // copied before (a move that stopped)? Its bytes say
            boolean same;
            try (InputStream a = new FileInputStream(src); InputStream b = getContext().getContentResolver().openInputStream(there.getUri())) {
                same = b != null && sameBytes(a, b);
            }
            if (same) {
                done[0] += len;
                return;
            }
        }
        if (there != null && there.isDirectory()) throw new IOException(name + " is a folder in the picked folder");
        if (there != null) there.delete(); // a part copied before
        androidx.documentfile.provider.DocumentFile out = into.createFile("application/octet-stream", name);
        if (out == null) throw new IOException("can't make " + name);
        try (InputStream in = new BufferedInputStream(new FileInputStream(src), 1 << 20); java.io.OutputStream os = getContext().getContentResolver().openOutputStream(out.getUri(), "w")) {
            if (os == null) throw new IOException("can't write " + name);
            byte[] buf = new byte[1 << 20];
            int n;
            while ((n = in.read(buf)) > 0) {
                os.write(buf, 0, n);
                done[0] += n;
                long now = System.currentTimeMillis();
                if (now - done[1] > 400) {
                    done[1] = now;
                    JSObject p = new JSObject();
                    p.put("done", done[0]);
                    p.put("total", total);
                    p.put("name", name);
                    notifyListeners("copyOutProgress", p);
                }
            }
        } catch (IOException e) {
            out.delete(); // no half a file left there
            throw e;
        }
        if (out.length() != len) {
            out.delete();
            throw new IOException("the copy of " + name + " came out the wrong size");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        final File f;
        try {
            f = target(getContext(), null, call.getString("name"), Boolean.TRUE.equals(call.getBoolean("internal", false)));
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        // the download would go on without its file, and fail at its end
        if (busy(f)) {
            call.reject("it is still being downloaded");
            return;
        }
        // not on the plugin thread (decision 411): a model of several GB takes seconds to delete, and every other plugin
        // call of the app waited behind it; whatever fails is answered, never a crash
        new Thread(() -> {
            try {
                wipe(f);
                File part = new File(f.getAbsolutePath() + ".part");
                wipe(part);
                if (!part.exists()) { // never a split .part left without its progress
                    wipe(SplitDownload.rangesOf(part));
                    wipe(new File(SplitDownload.rangesOf(part).getPath() + ".tmp"));
                }
                wipe(new File(f.getAbsolutePath() + ".unzip"));
                call.resolve();
            } catch (Throwable e) {
                call.reject(String.valueOf(e));
            }
        }, "model-remove").start();
    }

    /** The files of downloads that are running now: never temporary leftovers (decision 321). */
    static final java.util.Set<String> busyPaths = java.util.concurrent.ConcurrentHashMap.newKeySet();
    /** Held while a download is marked busy, and while the cleaner checks an item and deletes it (decision 321 review). */
    static final Object tempLock = new Object();

    /** A leftover the cleaner found: the file, its kind, and the download it belongs to (null: none). */
    private static final class Left {
        final File f;
        final String kind;
        final String owner;

        Left(File f, String kind, String owner) {
            this.f = f;
            this.kind = kind;
            this.owner = owner;
        }
    }

    /**
     * Temporary files the app leaves (decision 321):
     * - what came in of downloads that are not running (a ".part" file at the top or in a model's folder – the download
     *   then starts again from nothing);
     * - models left half unpacked (a ".unzip" folder);
     * - a half-copied embedding (".name.part" in the embeddings folder, an hour old);
     * - files handed to Android's share sheet more than an hour ago (the cache's share/ folder).
     * Never a model, an upscaler, the NPU runtime, or a running download (checked again, under a lock, just before each
     * deletion). Runs on its own thread: the download threads may be busy for an hour.
     * JS: temp({ clean? }) → { bytes, items: [{ name, bytes, kind }], freed? }
     */
    @PluginMethod
    public void temp(PluginCall call) {
        final boolean clean = Boolean.TRUE.equals(call.getBoolean("clean", false));
        new Thread(() -> {
            try {
                long hourAgo = System.currentTimeMillis() - 3600_000L;
                java.util.List<Left> found = new java.util.ArrayList<>();
                for (File base : new File[] { dir(getContext()), internalDir(getContext()) }) {
                    File[] fs = base.listFiles();
                    if (fs == null) continue;
                    for (File f : fs) {
                        String n = f.getName(), p = f.getAbsolutePath();
                        if (f.isFile() && leftover(f)) found.add(new Left(f, "download", downloadOwner(p)));
                        else if (f.isDirectory() && n.endsWith(".unzip")) found.add(new Left(f, "unpack", p.substring(0, p.length() - 6)));
                        else if (f.isDirectory()) partsIn(f, 2, found);
                    }
                }
                File emb = new File(dir(getContext()).getParentFile(), "embeddings");
                File[] es = emb.listFiles();
                if (es != null) for (File f : es) {
                    if (f.isFile() && f.getName().startsWith(".") && f.getName().endsWith(".part") && f.lastModified() < hourAgo) found.add(new Left(f, "copy", null));
                }
                File[] sh = new File(getContext().getCacheDir(), "share").listFiles();
                if (sh != null) for (File f : sh) {
                    // (not the folder save/: a file on its way to “Save as…”, FolderPlugin.clearExports)
                    if (f.isFile() && shareLeft(f.getName(), f.lastModified(), System.currentTimeMillis())) found.add(new Left(f, "share", null));
                }
                JSArray items = new JSArray();
                long bytes = 0, freed = 0;
                for (Left l : found) {
                    long b = l.f.isDirectory() ? folderBytes(l.f) : l.f.getName().endsWith(".part") ? SplitDownload.partBytes(l.f) : l.f.length();
                    synchronized (tempLock) {
                        if (l.owner != null && busyPaths.contains(l.owner)) continue;
                        if (clean) {
                            wipe(l.f);
                            if (!l.f.exists()) freed += b;
                            // a split download's progress goes with its .part, and only once the .part is gone: a
                            // split .part alone would be read as all there (decision 330 review)
                            if (!l.f.exists() && l.f.getName().endsWith(".part")) {
                                wipe(SplitDownload.rangesOf(l.f));
                                wipe(new File(SplitDownload.rangesOf(l.f).getPath() + ".tmp"));
                            }
                        }
                    }
                    bytes += b;
                    JSObject o = new JSObject();
                    o.put("name", l.f.getName());
                    o.put("bytes", b);
                    o.put("kind", l.kind);
                    items.put(o);
                }
                JSObject r = new JSObject();
                r.put("bytes", bytes);
                r.put("items", items);
                if (clean) r.put("freed", freed);
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        }, "model-store-temp").start();
    }

    /**
     * May this file handed to another app go? After an hour – but a copied picture is still on the clipboard and pasting
     * it reads this file: a day (decision 610; an hour later the paste came out empty).
     */
    static boolean shareLeft(String name, long at, long now) {
        return at < now - (name.startsWith(ClipPlugin.COPIED) ? 24 : 1) * 3600_000L;
    }

    /** What came in of a file downloaded into a model's folder ("name.part", a DiT model's pieces), two folders deep. */
    private static void partsIn(File d, int depth, java.util.List<Left> found) {
        File[] fs = d.listFiles();
        if (fs == null) return;
        for (File f : fs) {
            String p = f.getAbsolutePath();
            if (f.isDirectory()) {
                if (depth > 0) partsIn(f, depth - 1, found);
            } else if (leftover(f) && f.getName().length() > 5) {
                found.add(new Left(f, "download", downloadOwner(p)));
            }
        }
    }

    @PluginMethod
    public void path(PluginCall call) {
        try {
            File f = inDir(getContext(), call.getString("name"));
            JSObject r = new JSObject();
            r.put("path", f.getAbsolutePath());
            r.put("exists", f.exists());
            File part = new File(f.getAbsolutePath() + ".part");
            r.put("partial", SplitDownload.partBytes(part));
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        Run run = running.get(id);
        if (run != null) {
            run.stop.set(true);
            run.net.changed(); // a wait for the network ends at once
        }
        Waiting w = waiting.get(id);
        if (w != null && waiting.remove(id, w)) { // it never began: its turn in the queue does nothing
            busyPaths.remove(w.path);
            running.remove(id);
            JSObject end = new JSObject();
            end.put("id", id);
            end.put("ok", false);
            end.put("cancelled", true);
            end.put("error", "cancelled – what was downloaded is kept, and it resumes from there");
            say("finished", end);
        }
        // not on the plugin thread; a split download (decision 330) has one connection per range, "id#n"
        new Thread(() -> {
            for (Map.Entry<String, HttpURLConnection> c : conns.entrySet()) {
                if (c.getKey().equals(id) || c.getKey().startsWith(id + "#")) c.getValue().disconnect();
            }
        }).start();
        call.resolve();
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String id = call.getString("id");
        final String url = call.getString("url", "");
        final String name = call.getString("name");
        final long size = Args.whole(call, "size", 0L); // (getLong reads a size under 2 GB as 0 – decision 319 review)
        final String sha = call.getString("sha256", "").toLowerCase();
        final boolean unzip = Boolean.TRUE.equals(call.getBoolean("unzip", false));
        // what the zip unpacks to, when it is bigger than the zip (decision 319: Anima, 4.3 GB → 5.7 GB)
        final long unpacked = Math.max(size, Args.whole(call, "unpacked", 0L));
        final boolean internal = Boolean.TRUE.equals(call.getBoolean("internal", false));
        final File target;
        try {
            target = target(getContext(), call.getString("folder", ""), name, internal);
            URL u = new URL(url);
            // models come from Hugging Face (its CDN is reached by its own redirect), the NPU runtime from one pinned commit
            if (!allowed(u, sha) && !civitaiLora(u, sha, call.getString("folder", "")) && !encoderRelease(u, sha)) throw new IllegalArgumentException("models are downloaded from huggingface.co only (or its mirror, for a file with a checksum; LoRAs from Civitai with theirs)");
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        final Run going = id == null ? null : running.get(id);
        if (going != null && going.takenOver(target.getAbsolutePath(), this)) {
            call.resolve(); // it goes on, and says so here from now on
            // said here once: while it waits nothing comes in that would say it
            if (size > 0) progress(id, SplitDownload.partBytes(new File(target.getAbsolutePath() + ".part")), size);
            going.net.tapped(call.getBoolean("unmetered"));
            return;
        }
        if (id == null || going != null) {
            call.reject("already downloading");
            return;
        }
        final Run run = new Run(target.getAbsolutePath(), this, new DownloadNet(getContext(), (what) -> waits(id, what)));
        // what counts is the network at the tap, not when its turn comes; a model's next file goes by the first one's
        run.net.begin(call.getBoolean("unmetered"));
        final AtomicBoolean stop = run.stop;
        synchronized (tempLock) {
            // its .part and .unzip are not temporary while it runs (decision 321); two into one file would mix (565)
            if (!busyPaths.add(target.getAbsolutePath())) {
                call.reject("a file of that name is already downloading");
                return;
            }
        }
        running.put(id, run);
        final Waiting turn = new Waiting(target.getAbsolutePath());
        waiting.put(id, turn);
        call.resolve();
        places(run.net.unmetered()).execute(() -> {
            if (!waiting.remove(id, turn)) return; // paused while it waited
            JSObject end = new JSObject();
            end.put("id", id);
            run.net.open(awake("download"));
            try {
                File part = new File(target.getAbsolutePath() + ".part");
                // already here (it finished while the app was not listening): nothing to fetch again
                if (!part.exists() && (unzip ? target.isDirectory() : target.isFile() && (size == 0 || target.length() == size))) {
                    end.put("ok", true);
                    end.put("path", target.getAbsolutePath());
                    end.put("already", true);
                    return;
                }
                // a split download (decision 330) keeps how far each range got beside the .part
                long[][] split = size >= SplitDownload.MIN_SIZE ? SplitDownload.read(part, size) : null;
                if (split == null && SplitDownload.rangesOf(part).exists()) {
                    // kept for a file of another size, or damaged: what the .part holds cannot be placed
                    SplitDownload.rangesOf(part).delete();
                    part.delete();
                }
                long have = split != null ? SplitDownload.done(split) : part.exists() ? part.length() : 0;
                if (size > 0 && have > size) {
                    part.delete();
                    have = 0;
                }
                // a model half unpacked before (the app closed, the disk filled): its space counts as free again
                if (unzip) wipe(new File(target.getAbsolutePath() + ".unzip"));
                long free = new StatFs(target.getParentFile().getAbsolutePath()).getAvailableBytes();
                long need = (size > 0 ? size - have : 0) + (unzip && size > 0 ? unpacked : 0) + 64L * 1024 * 1024;
                if (size > 0 && free < need) throw new IOException("not enough free space: " + (need >> 20) + " MB needed, " + (free >> 20) + " MB free");
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                // a big file comes in over several connections at once (decision 330); the server's download network
                // serves each connection at a limited rate
                boolean many = size >= SplitDownload.MIN_SIZE && have < size;
                if (many) {
                    try {
                        SplitDownload.fetch(url, part, size, split != null ? split : SplitDownload.plan(have, size, SplitDownload.STREAMS), stop, conns, id, (d) -> progress(id, d, size), run.net);
                    } catch (SplitDownload.NoRanges e) {
                        many = false; // the server sends only whole files (it removed what was there): one connection
                        have = 0;
                    }
                }
                // what is already there goes into the hash first, so a resumed file is checked whole
                if (!many && have > 0 && !sha.isEmpty()) {
                    try (InputStream in = new BufferedInputStream(new FileInputStream(part))) {
                        byte[] b = new byte[1 << 16];
                        int n;
                        while ((n = in.read(b)) > 0) {
                            if (stop.get()) throw new InterruptedException("cancelled");
                            md.update(b, 0, n);
                        }
                    }
                }
                long done = have;
                if (!many && (size == 0 || have < size)) {
                    SplitDownload.untilAllowed(run.net, stop);
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(30000);
                    c.setReadTimeout(60000);
                    c.setInstanceFollowRedirects(true);
                    c.setRequestProperty("User-Agent", "Chronicle");
                    // the bytes as they are on the server: a gzipped answer would not line up with the .part file
                    c.setRequestProperty("Accept-Encoding", "identity");
                    if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
                    conns.put(id, c);
                    int code;
                    try {
                        code = c.getResponseCode();
                    } catch (IOException e) {
                        c.disconnect();
                        throw stop.get() ? new InterruptedException("cancelled") : e;
                    }
                    if (code == 416 && have > 0) {
                        // the server says the range starts past the end: the .part is whole, it is checked below
                        c.disconnect();
                    } else if (code == 200 && have > 0) {
                        // the server sent the whole file: start over
                        have = 0;
                        done = 0;
                        md.reset();
                        part.delete();
                    } else if (code != 200 && code != 206) {
                        c.disconnect();
                        throw new IOException("HTTP " + code);
                    }
                    if (code != 416) {
                    long total = size > 0 ? size : (c.getContentLengthLong() > 0 ? c.getContentLengthLong() + have : -1);
                    try (InputStream in = new BufferedInputStream(c.getInputStream()); RandomAccessFile out = new RandomAccessFile(part, "rw")) {
                        out.seek(have);
                        byte[] b = new byte[1 << 16];
                        int n;
                        long lastEmit = 0;
                        while ((n = in.read(b)) > 0) {
                            if (stop.get()) throw new InterruptedException("cancelled");
                            if (!run.net.allowed()) {
                                c.disconnect(); // it does not wait: a small file, or a server that sends no parts
                                throw new SplitDownload.Metered();
                            }
                            out.write(b, 0, n);
                            if (!sha.isEmpty()) md.update(b, 0, n);
                            done += n;
                            long now = System.currentTimeMillis();
                            if (now - lastEmit > 400) {
                                lastEmit = now;
                                JSObject p = new JSObject();
                                p.put("id", id);
                                p.put("done", done);
                                p.put("total", total);
                                say("progress", p);
                            }
                        }
                    } catch (IOException e) {
                        throw stop.get() ? new InterruptedException("cancelled") : e;
                    } finally {
                        c.disconnect();
                    }
                    }
                }
                if (size > 0 && part.length() != size) throw new IOException("the file is " + part.length() + " bytes, not " + size + " – try again");
                if (!sha.isEmpty()) {
                    // a split file came in out of order: it is read through once, start to end
                    String got = many ? hashOf(part, stop) : hex(md.digest());
                    if (!got.equals(sha)) {
                        part.delete();
                        SplitDownload.rangesOf(part).delete();
                        throw new IOException("the file did not match its checksum – it was deleted, try again");
                    }
                }
                SplitDownload.rangesOf(part).delete(); // whole and checked: nothing left to resume
                if (unzip) {
                    File tmp = new File(target.getAbsolutePath() + ".unzip");
                    wipe(tmp);
                    tmp.mkdirs();
                    try {
                        unzipTo(part, tmp, stop);
                    } catch (Exception e) {
                        wipe(tmp); // not left half unpacked (the downloaded zip is kept: a retry unpacks it again)
                        throw e;
                    }
                    wipe(target);
                    if (!tmp.renameTo(target)) throw new IOException("could not move the unpacked model into place");
                    part.delete();
                } else {
                    wipe(target);
                    if (!part.renameTo(target)) throw new IOException("could not move the model into place");
                }
                end.put("ok", true);
                end.put("path", target.getAbsolutePath());
            } catch (InterruptedException e) {
                end.put("ok", false);
                end.put("cancelled", true);
                end.put("error", "cancelled – what was downloaded is kept, and it resumes from there");
            } catch (Exception e) {
                end.put("ok", false);
                end.put("error", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            } finally {
                run.net.close();
                if (run.net.unmetered() != null) end.put("unmetered", run.net.unmetered());
                busyPaths.remove(target.getAbsolutePath());
                running.remove(id);
                conns.remove(id);
                say("finished", end);
            }
        });
    }

    private static void unzipTo(File zip, File into, AtomicBoolean stop) throws IOException, InterruptedException {
        String root = into.getCanonicalPath() + File.separator;
        try (ZipInputStream z = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            ZipEntry e;
            byte[] b = new byte[1 << 16];
            while ((e = z.getNextEntry()) != null) {
                if (stop.get()) throw new InterruptedException("cancelled");
                File f = new File(into, e.getName());
                // no entry may land outside the folder (zip slip)
                if (!f.getCanonicalPath().startsWith(root)) throw new IOException("bad entry in the archive: " + e.getName());
                if (e.isDirectory()) {
                    f.mkdirs();
                    continue;
                }
                File p = f.getParentFile();
                if (p != null) p.mkdirs();
                try (FileOutputStream out = new FileOutputStream(f)) {
                    int n;
                    while ((n = z.read(b)) > 0) out.write(b, 0, n);
                }
            }
        }
    }

    /**
     * The CPU kept awake while a download runs (decision 330): the ongoing notification keeps the app alive, but with
     * the screen off the phone may still sleep between packets. Six hours at most, should a release ever be missed.
     */
    private PowerManager.WakeLock awake(String what) {
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            PowerManager.WakeLock w = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "chronicle:model-" + what);
            w.setReferenceCounted(false);
            w.acquire(6 * 3600_000L);
            return w;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Two run at a time, also while they wait for a network: the next in the queue would only wait too, or use up its
     * tries without one; and when the network comes, no more than two go on.
     */
    static ExecutorService places(Boolean unmetered) {
        return Boolean.FALSE.equals(unmetered) ? meteredPool : pool;
    }

    private static void waits(String id, int what) {
        JSObject w = new JSObject();
        w.put("id", id);
        w.put("for", what == SplitDownload.Net.UNMETERED ? "unmetered" : what == SplitDownload.Net.NETWORK ? "network" : "");
        say("waiting", w);
    }

    private void progress(String id, long done, long total) {
        JSObject p = new JSObject();
        p.put("id", id);
        p.put("done", done);
        p.put("total", total);
        say("progress", p);
    }

    /** The SHA-256 of a whole file, read start to end. */
    static String hashOf(File f, AtomicBoolean stop) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[1 << 20];
            int n;
            while ((n = in.read(b)) > 0) {
                if (stop.get()) throw new InterruptedException("cancelled");
                md.update(b, 0, n);
            }
        }
        return hex(md.digest());
    }

    private static String hex(byte[] d) {
        StringBuilder s = new StringBuilder();
        for (byte x : d) s.append(String.format("%02x", x));
        return s.toString();
    }
}
