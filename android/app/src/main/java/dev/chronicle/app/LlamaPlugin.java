package dev.chronicle.app;

import android.content.ComponentCallbacks2;
import android.content.res.Configuration;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * GGUF models on the phone with llama.cpp (decision 296) – any model from Hugging Face in llama.cpp's format, on the
 * CPU (llama.cpp's fastest kernels for the phone's chip are picked when it starts). The chat comes whole each turn,
 * the model's own template turns it into a prompt, and the native side reads only what differs from what the model
 * already holds (chronicle_llama.cpp).
 *
 * JS: Llama.load({ name, ctx, backend }) → {desc, ctxTrain, ctx, params, template, mtp, memory, backend, threads} · chat({ id, name, ctx, backend,
 * messages: [{role, content}], temperature, topK, topP, minP, repeatPenalty, dryMultiplier, dryBase, dryAllowed,
 * xtcChance, xtcThreshold, adaptiveTarget, adaptiveDecay, maxOutput, draft, side }) with events "token"
 * {id, text}, "done" {id, text, prompt, reused, generated, prefillTps, decodeTps, ttft, drafted, accepted, stopped?},
 * "error" {id, message, tooLong?} · cancel({ id }) · unload() · status() · lazyTable({ on }) ·
 * keepLoaded({ on, minutes })
 */
@CapacitorPlugin(name = "Llama")
public class LlamaPlugin extends Plugin {
    private static volatile boolean libLoaded = false;
    private static String libError = "";

    static native void nativeInit(String libDir, String stateDir);

    // accel: 0 the CPU, 1 the GPU, 2 the NPU (decision 427)
    static native long nativeLoad(String path, int nCtx, int nThreads, int nThreadsBatch, int draftMax, int accel, String draftPath, int ngramMax, boolean lazyTable);

    /** The threads that write the reply, without loading again (decision 344); batch: those that read the chat too, 0 leaves them. */
    static native void nativeSetThreads(long h, int nThreads, int batch);

    static native String nativeLastError();

    static native void nativeFree(long h);

    /** Decision 562: the chat's memory kept in this folder, and kept now. */
    static native void nativeKeepIn(long h, String dir);

    static native boolean nativeKeep(long h);

    /** The half of it that needs the model. 0: nothing to keep; else nativeKeepEnd has to follow on this thread, whatever happens. */
    static native long nativeKeepBegin(long h);

    /** The other half, the model may be gone by now: checked, forced to the storage, and the copy from before goes. */
    static native boolean nativeKeepEnd(long k);

    static native void nativeKeepNot(long h);

    /** Everything kept in this folder goes, once no engine of this process is at work there (decision 690). On the worker only. */
    static native void nativeForgetKept(String dir);

    static native void nativeCancel(long h);

    static native void nativeArm(long h);

    static native String nativeGenerate(long h, String[] roles, byte[][] contents, float temp, int topK, float topP, float minP, float repeatPenalty, float dryMultiplier, float dryBase, int dryAllowed, float xtcChance, float xtcThreshold, float adaptiveTarget, float adaptiveDecay, int seed, int maxOut, boolean thinking, int thinkBudget, int draft, boolean draftExact, int ngram, boolean side, byte[][] images, int[] owners, Object callback);

    static native String nativeInfo(long h);
    /** Decision 544: the model's vision file (its mmproj), or null for none – loaded with the chat's first picture. */
    static native void nativeSetVision(long h, String mmprojPath);

    // (what still comes after the plugin's end is dropped: refused, it would end Capacitor's thread, and the app, with an error)
    private final ExecutorService worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), new ThreadPoolExecutor.DiscardPolicy());
    private final Set<String> cancelled = ConcurrentHashMap.newKeySet();
    private final Set<String> queued = ConcurrentHashMap.newKeySet(); // chat ids waiting for the worker or running
    // the handle is freed and stopped only under this lock: a Stop never reaches an engine being freed
    private final Object hLock = new Object();
    private volatile long handle = 0;
    private String loadedName = "";
    // the switch "Read Gemma's word table from the file" (src/gemmatable.js): for the next load on the GPU or the NPU
    private volatile boolean lazyTable = false;
    private boolean loadedLazyTable = false;
    private boolean loadedFaOff = false; // on the GPU without flash attention (decision 434)
    private int loadedCtx = 0;
    private boolean loadedMtp = false;
    private int loadedThreads = 0;
    private int loadedAsked = -1;
    private int loadedGpuAsked = -1;
    private String loadedHelper = "";
    private int loadedNgram = 0; // the longest guess from the chat the engine was set up for (decision 349)
    private JSONObject loadedInfo = new JSONObject();
    private String loadedAccel = "cpu"; // what it was asked to run on: "cpu", "gpu" or "npu" (decision 427)
    private String loadedBackend = "cpu"; // where the model runs: "cpu", "gpu (<device>)", or the CPU and why
    private volatile String activeId = "";
    private volatile boolean busy = false;
    private volatile boolean trimPending = false;
    // for the app's model log (src/modellog.js), told with "done", "error" and status(): the load a request needed and
    // what was not the same as in memory { at, because, ms } – empty: none, no ms: it failed –, and the last time Android
    // had the model let go { at, name, why }
    private JSObject loadLog = new JSObject();
    private volatile JSObject gone = null;
    private volatile String trimWhy = "";
    private volatile JSObject kept = null; // the last time it stayed when Android put the app away { at, free }
    private volatile long loadedSize = 0; // of its files, 0: no model in memory
    private KeepLoaded keep;
    private ComponentCallbacks2 memWatch;

    /**
     * How the NPU does its sums (decision 429), read by llama.cpp's Hexagon backend once, when it loads in this process:
     * "fast" (the default) is the backend's own default (8-bit matmul, 16-bit in-between values); "exact" uses 16-bit
     * matmul and attention. Decision 433 dropped "careful" (MM_FWHT=1, OPLOWER=0, off upstream): a Q4_K Gemma wrote
     * multilingual nonsense with it, so a saved "careful" now means "fast". Kept for the speech models too, which
     * share the backend.
     */
    static final String NPU_PREFS = "chronicle-npu";
    private static String npuMathApplied = null;

    static synchronized String applyNpuMath(android.content.Context c, String asked) {
        android.content.SharedPreferences p = c.getSharedPreferences(NPU_PREFS, android.content.Context.MODE_PRIVATE);
        boolean given = asked != null && asked.matches("fast|exact");
        String mode = given ? asked : p.getString("math", "fast");
        if (!mode.matches("fast|exact")) mode = "fast"; // a saved "careful" (decision 429) is the default again
        if (given && !mode.equals(p.getString("math", ""))) p.edit().putString("math", mode).apply();
        if (npuMathApplied != null) return npuMathApplied; // the backend has read it: a change counts from the next start
        String[][] env = "exact".equals(mode) ? new String[][] { { "MM_SELECT", "2" }, { "MM_FWHT", "0" }, { "OPLOWER", "0" }, { "FA_SELECT", "2" } }
            : new String[][] { { "MM_SELECT", "3" }, { "MM_FWHT", "0" }, { "OPLOWER", "1" }, { "FA_SELECT", "3" } };
        try {
            for (String[] kv : env) android.system.Os.setenv("GGML_HEXAGON_" + kv[0], kv[1], true);
            npuMathApplied = mode;
        } catch (Exception e) {
            return "fast";
        }
        return npuMathApplied;
    }

    private synchronized boolean ensureLib() {
        if (libLoaded) return true;
        try {
            System.loadLibrary("chronicle_llama");
            // the GPU's compiled kernels kept between loads (decision 309 review): without it llama.cpp looks in
            // /data/local/tmp, which an app cannot write, and compiles them all again on every load
            try {
                android.system.Os.setenv("GGML_OPENCL_KERNEL_CACHE_DIR", new File(getContext().getCacheDir(), "cl-kernels").getAbsolutePath(), true);
            } catch (Exception ignored) {
            }
            nativeInit(getContext().getApplicationInfo().nativeLibraryDir, getContext().getFilesDir().getAbsolutePath());
            libLoaded = true;
        } catch (Throwable e) {
            libError = String.valueOf(e.getMessage());
        }
        return libLoaded;
    }

    // decision 684: how long the model stays once the app was left
    private final KeepLoaded.Engine stay = new KeepLoaded.Engine() {
        @Override
        public long size() {
            return loadedSize;
        }

        @Override
        public boolean busy() {
            return busy;
        }

        @Override
        public void letGo() {
            worker.execute(() -> {
                String why = keep.due();
                if (why == null) {
                    keep.look(); // used again meanwhile, or the app is back
                    return;
                }
                trimWhy = why;
                releaseForAndroid();
            });
        }

        @Override
        public void kept(long free) {
            kept = new JSObject().put("at", System.currentTimeMillis()).put("free", free);
            // Android may still close the app before the 10 minutes are over: the chat it has read is saved now, too
            worker.execute(() -> {
                if (handle != 0) nativeKeep(handle);
            });
        }
    };

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        keep.left();
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        keep.back();
    }

    @Override
    public void load() {
        keep = KeepLoadedReceiver.watch(getContext(), 0, stay, worker);
        memWatch = new ComponentCallbacks2() {
            @Override
            public void onTrimMemory(int level) {
                String why = keep.trim(level);
                if (why == null) return;
                trimWhy = why;
                if (busy) trimPending = true;
                else worker.execute(LlamaPlugin.this::releaseForAndroid);
            }

            @Override
            public void onConfigurationChanged(Configuration c) {}

            @Override
            public void onLowMemory() {
                trimWhy = "Android said the phone is short of memory";
                if (busy) trimPending = true;
                else worker.execute(LlamaPlugin.this::releaseForAndroid);
            }
        };
        getContext().registerComponentCallbacks(memWatch);
        worker.execute(this::noteGpuCrash);
    }

    @Override
    protected void handleOnDestroy() {
        if (memWatch != null) getContext().unregisterComponentCallbacks(memWatch);
        KeepLoadedReceiver.end(keep);
        // a reply being written stops at its next step; then the model goes, and the worker with it. One whose model still
        // loads, or that waits, does not begin (decision 708): the page that asked is gone
        synchronized (hLock) {
            cancelled.addAll(queued);
            if (busy && handle != 0) nativeCancel(handle);
        }
        worker.execute(this::release);
        worker.shutdown();
        super.handleOnDestroy();
    }

    /** Where chats' memory is kept (decision 562): the app's cache, which Android and "Clear cache" may empty. */
    private File keptDir() {
        return new File(getContext().getCacheDir(), "llama-chats");
    }

    /** A chat was deleted: what a model remembers of any chat goes (which is whose is not known; they are only read again). */
    @PluginMethod
    public void forgetKept(PluginCall call) {
        worker.execute(() -> {
            if (libLoaded) {
                nativeForgetKept(keptDir().getAbsolutePath());
            } else { // no engine in this process yet
                File[] all = keptDir().listFiles();
                if (all != null) for (File f : all) f.delete();
            }
            if (handle != 0) nativeKeepNot(handle); // it may hold the deleted one
            call.resolve();
        });
    }

    private void releaseForAndroid() {
        if (handle != 0) gone = new JSObject().put("at", System.currentTimeMillis()).put("name", loadedName).put("why", trimWhy);
        release();
    }

    /** "chat length 4096 → 8192, " when the two differ, else nothing. */
    static String differs(String what, Object was, Object now) {
        return was.equals(now) ? "" : what + " " + was + " → " + now + ", ";
    }

    private void release() {
        // the chat it holds, so that the next load goes on from it (decision 562): this runs on the worker, as everything
        // that uses the engine does, and a Stop may still come while it writes. Waiting for the storage comes after the model
        // is gone (decision 690): Android may want its memory now
        long keeping = handle != 0 ? nativeKeepBegin(handle) : 0;
        try {
            synchronized (hLock) {
                long h = handle;
                handle = 0;
                loadedSize = 0;
                loadedName = "";
                loadedCtx = 0;
                loadedThreads = 0;
                loadedAsked = -1;
                loadedGpuAsked = -1;
                loadedHelper = "";
                loadedNgram = 0;
                loadedFaOff = false;
                loadedInfo = new JSONObject();
                loadedAccel = "cpu";
                loadedBackend = "cpu";
                if (h != 0) nativeFree(h);
            }
            clearGpuMarker(); // let go of normally: whatever was on the GPU did not end the app
            stateFile().delete(); // nothing in memory (decision 433)
        } finally {
            if (keeping != 0) nativeKeepEnd(keeping);
        }
    }

    /** The most tokens the MTP head guesses ahead; each request asks for 0 to this (decision 346). */
    static final int DRAFT_MAX = 4;
    /** The longest guess taken from the chat itself (decision 349): set up with every model; each request says its own. */
    static final int NGRAM_MAX = 16;
    /** CPU threads for a model on the GPU unless set (decision 346). */
    static final int GPU_THREADS = 2;

    /** The threads that write a reply by default: the fast cores, at most 4 (memory-bound – more seldom help). */
    static int bigCores() {
        return Math.max(2, Math.min(4, fastCores()));
    }

    /**
     * The phone's fast cores, up to 8 (decision 344): reading the chat is compute-bound, so it uses all of them. The
     * 8 Elite's eight cores are all fast (two at 4.3 GHz, six at 3.5); it was read with 4.
     */
    static int fastCores() {
        long top = 0;
        List<Long> freqs = new ArrayList<>();
        int n = Runtime.getRuntime().availableProcessors();
        for (int i = 0; i < n; i++) {
            try {
                long f = Long.parseLong(new String(Files.readAllBytes(new File("/sys/devices/system/cpu/cpu" + i + "/cpufreq/cpuinfo_max_freq").toPath()), StandardCharsets.US_ASCII).trim());
                freqs.add(f);
                top = Math.max(top, f);
            } catch (Exception ignored) {
            }
        }
        int big = 0;
        for (long f : freqs) if (f >= top * 0.8) big++;
        if (big == 0) big = n / 2;
        return Math.max(2, Math.min(8, big));
    }

    /**
     * The model loaded with this context – and with its MTP head (when the file has one) only when drafting is on: the
     * head costs a second pass over every token even when it guesses nothing, so a phone where the speed test found it
     * slower does not carry it. Changing that choice loads the model again.
     */
    /**
     * A GPU load that ends the app (decision 309 review): llama.cpp's OpenCL backend aborts – it does not return an
     * error – when the GPU runs out of memory part way, or the driver refuses a kernel. The model's name is written
     * before it loads on the GPU and removed at its first token (decision 341; was its first reply), or a normal unload; found at the next start, that
     * model stays on the CPU until the user chooses the GPU for it again (retryGpu).
     */
    private File gpuMarker() {
        return new File(getContext().getFilesDir(), "llama-gpu-trying");
    }
    private File gpuCrashedFile() {
        return new File(getContext().getFilesDir(), "llama-gpu-crashed");
    }
    /** Models whose helper the GPU closed the app with (decision 351): they run on the GPU without it. */
    private File helperCrashedFile() {
        return new File(getContext().getFilesDir(), "llama-gpu-helper-crashed");
    }
    /**
     * Models the GPU closed the app with while flash attention was on (decision 434): on the GPU they go without it. A
     * crash without it too sends them to the CPU, as before.
     */
    private File faCrashedFile() {
        return new File(getContext().getFilesDir(), "llama-gpu-fa-crashed");
    }
    private java.util.Set<String> gpuCrashed() {
        return crashedIn(gpuCrashedFile());
    }
    private java.util.Set<String> crashedIn(File f) {
        java.util.Set<String> out = new java.util.HashSet<>();
        try {
            if (f.exists()) for (String l : new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n")) if (!l.isEmpty()) out.add(l);
        } catch (Exception ignored) {
        }
        return out;
    }
    private void saveCrashed(java.util.Set<String> set) {
        saveCrashed(gpuCrashedFile(), set);
    }
    private void saveCrashed(File f, java.util.Set<String> set) {
        try {
            java.nio.file.Files.write(f.toPath(), String.join("\n", set).getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }
    private File gpuWhyFile() {
        return new File(getContext().getFilesDir(), "llama-gpu-crash-why");
    }
    /** What Android said ended the app, per model kept off the GPU (decision 345): "" when it said nothing. */
    private String gpuWhy(String name) {
        try {
            File f = gpuWhyFile();
            if (f.exists()) for (String l : new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n")) {
                int t = l.indexOf('\t');
                if (t > 0 && l.substring(0, t).equals(name)) return l.substring(t + 1);
            }
        } catch (Exception ignored) {
        }
        return "";
    }
    private void saveGpuWhy(String name, String why) {
        try {
            StringBuilder b = new StringBuilder();
            File f = gpuWhyFile();
            if (f.exists()) for (String l : new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n")) if (!l.isEmpty() && !l.startsWith(name + "\t")) b.append(l).append('\n');
            if (!why.isEmpty()) b.append(name).append('\t').append(why.replace('\n', ' ').replace('\t', ' ')).append('\n');
            java.nio.file.Files.write(f.toPath(), b.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }
    private String readSmall(String name) {
        try {
            File f = new File(getContext().getFilesDir(), name);
            return f.exists() && f.length() < 8192 ? new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : "";
        } catch (Exception e) {
            return "";
        }
    }
    /** llama.cpp's last words of an earlier load (decision 345): gone before each GPU load, so what is read is its own. */
    private void forgetLastWords() {
        new File(getContext().getFilesDir(), "llama-abort").delete();
        new File(getContext().getFilesDir(), "llama-last-error").delete();
    }
    /**
     * What the engine is doing in this process (decision 433): a model loading, reading the chat, writing its reply, or
     * only in memory – written as it changes (a few times a reply), gone when the model is let go. Found by the next
     * start, it goes with llama.cpp's last words into "llama-ended", which PhonePlugin.lastExits hands to the page with
     * Android's record of why the app ended: "it crashed in native code" then says which model was doing what, where.
     */
    private File stateFile() {
        return new File(getContext().getFilesDir(), "llama-state");
    }
    static final String ENDED = "llama-ended";
    void noteState(String model, String where, String phase) {
        try {
            JSONObject o = new JSONObject();
            o.put("pid", android.os.Process.myPid());
            o.put("model", model);
            o.put("where", where);
            o.put("phase", phase);
            o.put("since", System.currentTimeMillis());
            // what the GPU's crash record needs after its marker is gone (decision 434): the helper, flash attention
            o.put("helper", loadedInfo.optBoolean("helper", false) ? loadedHelper : "");
            o.put("nofa", loadedFaOff);
            java.nio.file.Files.write(stateFile().toPath(), o.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }
    /** Speech to text at work in this process (decision 562): an end of the app then says so, and with what words. */
    static void noteSpeech(android.content.Context c, String model, String where) {
        try {
            File d = c.getFilesDir();
            new File(d, "llama-abort").delete();
            new File(d, "llama-last-error").delete();
            JSONObject o = new JSONObject().put("pid", android.os.Process.myPid()).put("model", model).put("where", where).put("phase", "hearing").put("since", System.currentTimeMillis());
            java.nio.file.Files.write(new File(d, "llama-state").toPath(), o.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }
    static void speechDone(android.content.Context c) {
        try {
            File f = new File(c.getFilesDir(), "llama-state");
            // a chat model's own record is left alone
            if (f.exists() && f.length() < 8192 && new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).contains("\"phase\":\"hearing\"")) f.delete();
        } catch (Exception ignored) {
        }
    }
    /** One more process's end for the error log (the last 6 kept). */
    static synchronized void addEnded(android.content.Context c, JSONObject o) {
        try {
            File f = new File(c.getFilesDir(), ENDED);
            java.util.List<String> lines = new java.util.ArrayList<>();
            if (f.exists() && f.length() < 16384) for (String l : new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n")) if (!l.trim().isEmpty()) lines.add(l);
            lines.add(o.toString().replace('\n', ' '));
            while (lines.size() > 6) lines.remove(0);
            java.nio.file.Files.write(f.toPath(), String.join("\n", lines).getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }
    /** At start, before the last words are forgotten: the last process's state, if it ended with one (the last 6 kept). */
    private JSONObject noteLastRun() {
        File f = stateFile();
        if (!f.exists()) return null;
        JSONObject o = null;
        try {
            o = new JSONObject(readSmall("llama-state").trim());
            String abort = readSmall("llama-abort");
            o.put("said", GpuExit.lastWords(abort, readSmall("llama-last-error")));
            o.put("aborted", !abort.trim().isEmpty());
            addEnded(getContext(), o);
        } catch (Exception ignored) {
        }
        f.delete();
        return o;
    }
    private File unblamedFile() {
        return new File(getContext().getFilesDir(), "llama-gpu-unblamed");
    }
    /** The GPU answered: an end of the app while loading there is no longer counted against it (decision 345). */
    void gpuWorked() {
        unblamedFile().delete();
    }
    /**
     * At start: a marker left by the last run means the app ended while that model was loading onto the GPU.
     * Android 11+ says why (decision 345): a native crash, the engine's own exit(1), a fatal signal that is not a kill or
     * a hang keep the model off the GPU; Android closing the app for memory (an image model running next to it) or the
     * user closing it do not – unless it happens twice in a row while that model loads there. What llama.cpp said last
     * (its abort message, else its last error) goes with the mark.
     */
    private void noteGpuCrash() {
        JSONObject was = noteLastRun(); // decision 433: first, while llama.cpp's last words are still there
        File m = gpuMarker();
        // decision 434: the marker goes at the first token (341); a crash later in the reply, on the GPU or the NPU, is
        // found from what the engine was doing then – and blamed only for a crash, as below, never for memory
        String phase = was == null ? "" : was.optString("phase", ""), at = was == null ? "" : was.optString("where", "");
        boolean midReply = !m.exists() && ("reading".equals(phase) || "writing".equals(phase)) && (at.startsWith("gpu") || at.startsWith("npu"));
        if (!m.exists() && !midReply) return;
        try {
            String[] lines = m.exists() ? new String(java.nio.file.Files.readAllBytes(m.toPath()), StandardCharsets.UTF_8).split("\n", -1)
                : new String[] { (at.startsWith("npu") ? "npu:" : "") + was.optString("model", ""), String.valueOf(was.optInt("pid", 0)), was.optString("helper", ""), was.optBoolean("nofa", false) ? "nofa" : "" };
            String name = lines[0].trim();
            int pid = 0;
            try {
                pid = lines.length > 1 ? Integer.parseInt(lines[1].trim()) : 0;
            } catch (NumberFormatException ignored) {
            }
            Integer reason = null;
            int status = 0;
            if (android.os.Build.VERSION.SDK_INT >= 30 && pid > 0) {
                android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(android.content.Context.ACTIVITY_SERVICE);
                java.util.List<android.app.ApplicationExitInfo> exits = am == null ? java.util.Collections.emptyList() : am.getHistoricalProcessExitReasons(getContext().getPackageName(), pid, 1);
                if (!exits.isEmpty()) {
                    reason = GpuExit.reasonOf(exits.get(0).getReason(), exits.get(0).getDescription());
                    status = exits.get(0).getStatus();
                }
            }
            String abort = readSmall("llama-abort");
            String last = GpuExit.lastWords(abort, readSmall("llama-last-error"));
            String why = GpuExit.why(GpuExit.reasonWords(reason, status), last);
            // a helper model loaded with it (347 review): it may be the helper the GPU could not take
            String helperThen = lines.length > 2 ? lines[2].trim() : "";
            // decision 434: it ran on the GPU without flash attention (the 4th line)
            boolean noFaThen = lines.length > 3 && "nofa".equals(lines[3].trim());
            // llama.cpp aborting is its own say-so, whatever Android called it
            // after the first token (434): only a crash Android recorded, or llama.cpp's abort – no record is no blame
            boolean blame = !name.isEmpty() && (!abort.trim().isEmpty() || ((!midReply || reason != null) && GpuExit.blamesGpu(reason, status)));
            if (!blame && !name.isEmpty() && !midReply) {
                // twice in a row while this model loads on the GPU: its memory there may be what tips the phone over
                String prev = readSmall("llama-gpu-unblamed").trim();
                if (prev.equals(name)) {
                    blame = true;
                    why = why + ", twice in a row while it loaded on the " + (name.startsWith("npu:") ? "NPU" : "GPU");
                } else {
                    java.nio.file.Files.write(unblamedFile().toPath(), name.getBytes(StandardCharsets.UTF_8));
                    android.util.Log.i("ChronicleLlama", "the app ended while " + name + " loaded on the GPU – " + why + ": not put down to the GPU");
                }
            }
            if (blame && !helperThen.isEmpty()) {
                // with its helper loaded (decision 351): the helper is left out on the GPU from now on, and the model
                // keeps the GPU – if it closes the app again without the helper, the model goes to the CPU as before
                java.util.Set<String> set = crashedIn(helperCrashedFile());
                set.add(name);
                saveCrashed(helperCrashedFile(), set);
                saveGpuWhy(HELPER_WHY + name, why);
                unblamedFile().delete();
            } else if (blame && !noFaThen && !name.startsWith("npu:")) {
                // with flash attention on (decision 434): the next try on the GPU goes without it – Gemma 4's attention
                // jobs were what the driver refused (CL_INVALID_WORK_GROUP_SIZE while reading the chat)
                java.util.Set<String> set = crashedIn(faCrashedFile());
                set.add(name);
                saveCrashed(faCrashedFile(), set);
                saveGpuWhy(FA_WHY + name, why);
                unblamedFile().delete();
            } else if (blame) {
                java.util.Set<String> set = gpuCrashed();
                set.add(name);
                saveCrashed(set);
                saveGpuWhy(name, why);
                unblamedFile().delete();
            }
        } catch (Exception ignored) {
        }
        m.delete();
        forgetLastWords();
    }
    private void clearGpuMarker() {
        File m = gpuMarker();
        if (m.exists()) m.delete();
    }

    /** Where a request asks the model to run: "gpu", "npu" (decision 427), else "cpu". */
    static String accelOf(PluginCall call) {
        String b = call.getString("backend", "cpu");
        return "gpu".equals(b) || "npu".equals(b) ? b : "cpu";
    }

    @PluginMethod
    public void retryGpu(PluginCall call) {
        // the NPU's record is its own (decision 427): "npu:" and the name
        String name = crashKey(call.getString("name", ""), "npu".equals(call.getString("backend", "")));
        worker.execute(() -> {
            java.util.Set<String> set = gpuCrashed();
            boolean wasOff = set.remove(name);
            if (wasOff) saveCrashed(set);
            // decision 434: a model the GPU closed the app with before flash attention could be left out (every one
            // marked before this version) tries the GPU without it first; one that crashed without it too, with it again
            java.util.Set<String> fa = crashedIn(faCrashedFile());
            if (wasOff && !name.startsWith("npu:") && !fa.contains(name)) {
                fa.add(name);
                saveGpuWhy(FA_WHY + name, gpuWhy(name));
            } else {
                fa.remove(name);
                saveGpuWhy(FA_WHY + name, "");
            }
            saveCrashed(faCrashedFile(), fa);
            saveGpuWhy(name, "");
            // and its helper with it (decision 351)
            java.util.Set<String> hs = crashedIn(helperCrashedFile());
            if (hs.remove(name)) saveCrashed(helperCrashedFile(), hs);
            saveGpuWhy(HELPER_WHY + name, "");
            gpuWorked();
            call.resolve();
        });
    }

    /** gpuWhy's key for the end of the app with flash attention on (decision 434). */
    private static final String FA_WHY = "fa:";
    /** gpuWhy's key for the helper's end of the app (decision 351), beside the model's own. */
    private static final String HELPER_WHY = "helper:";

    /** Why a model set to the GPU (or the NPU) runs on the CPU, with what Android said ended the app when it said (decision 345). */
    private String crashedLine(String key, boolean npu) {
        String why = gpuWhy(key);
        String dev = npu ? "NPU" : "GPU";
        return "cpu (the " + dev + " closed the app the last time this model ran on it" + (why.isEmpty() ? "" : " (Android: " + why + ")") + " – Try the " + dev + " again is in its settings)";
    }

    /**
     * A model that came in several files (decision 612) is a folder: its first part, once every part is there – llama.cpp
     * opens the others by their names, and its own error for a missing one names a file nobody here knows.
     */
    static File firstPart(File folder) {
        String[] names = folder.list();
        if (names != null) for (String n : names) {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("(.+)-00001-of-(\\d{5})\\.gguf").matcher(n);
            if (!m.matches()) continue;
            int count = Integer.parseInt(m.group(2));
            for (int i = 2; i <= count; i++) {
                if (!new File(folder, String.format(java.util.Locale.ROOT, "%s-%05d-of-%05d.gguf", m.group(1), i, count)).isFile())
                    throw new IllegalStateException("part " + i + " of " + count + " of this model is not downloaded – download it again in Models");
            }
            return new File(folder, n);
        }
        throw new IllegalStateException("the model is not downloaded");
    }

    /** The bytes of a model's file, all its parts together. */
    private static long sizeOf(File f) {
        if (!f.getName().contains("-00001-of-")) return f.length();
        long all = 0;
        File[] parts = f.getParentFile().listFiles();
        if (parts != null) for (File p : parts) all += p.length();
        return all;
    }

    /**
     * A model's name as the GPU's crash records keep it, or "npu:" and its name for the NPU (decision 427): the NPU's
     * Hexagon backend runs in the app as the GPU's does, so an abort there ends the app too and is kept the same way.
     */
    static String crashKey(String name, boolean npu) {
        return npu ? "npu:" + name : name;
    }

    private void ensureModel(String name, int ctx, boolean mtp, int threadsAsked, String accel, int gpuThreadsAsked, String helperAsked, boolean ngramOn) throws Exception {
        final boolean npu = "npu".equals(accel), gpu = !npu && "gpu".equals(accel);
        final String dev = npu ? "npu" : "gpu", key = crashKey(name, npu);
        if (!ensureLib()) throw new IllegalStateException("the llama.cpp engine is not part of this build (" + libError + ")");
        // the CPU threads: the model's setting (1–8), else the phone's fast cores
        // compared as asked (0 = the fast cores), so a core count read differently later never reloads mid-chat
        int asked = Math.max(0, Math.min(8, threadsAsked));
        // the count the speed test found on the GPU (decision 346 review): only for a model that runs there
        int gpuAsked = Math.max(0, Math.min(8, gpuThreadsAsked));
        // a helper model that guesses ahead (decision 347): a file in the models folder, loaded only while guessing is on
        // not on the NPU (decision 427): two models on an experimental backend is one risk too many
        String helper = mtp && !npu && helperAsked != null && helperAsked.matches("[a-z0-9][a-z0-9.-]{0,80}\\.gguf") ? helperAsked : "";
        // guesses from the chat (decision 349): without a head each request says whether it takes them; with one (a head or
        // helper is asked first by llama.cpp's set) they are part of the set-up, so off means loaded without them
        int ngramMax = !mtp || ngramOn ? NGRAM_MAX : 0;
        final boolean lazy = lazyTable && (gpu || npu);
        if (handle != 0 && lazy == loadedLazyTable && name.equals(loadedName) && ctx == loadedCtx && mtp == loadedMtp && (npu ? "npu" : gpu ? "gpu" : "cpu").equals(loadedAccel) && helper.equals(loadedHelper) && ngramMax == loadedNgram) {
            if (asked != loadedAsked || gpuAsked != loadedGpuAsked) newThreads(asked, gpuAsked);
            return;
        }
        String why = handle == 0 ? "" : differs("model", loadedName, name) + differs("chat length", loadedCtx, ctx) + differs("guessing ahead", loadedMtp, mtp) + differs("CPU threads asked", loadedAsked, asked)
            + differs("runs on", loadedAccel, npu ? "npu" : gpu ? "gpu" : "cpu") + differs("GPU threads asked", loadedGpuAsked, gpuAsked) + differs("helper", loadedHelper.isEmpty() ? "none" : loadedHelper, helper.isEmpty() ? "none" : helper)
            + differs("longest guess from the chat", loadedNgram, ngramMax) + differs("table read from the file", loadedLazyTable, lazy);
        final long from = System.currentTimeMillis();
        loadLog = new JSObject().put("at", from).put("because", why.replaceAll(", $", ""));
        release();
        File f = ModelStorePlugin.inDir(getContext(), name);
        if (!f.exists()) throw new IllegalStateException("the model is not downloaded");
        if (f.isDirectory()) f = firstPart(f);
        boolean crashed = (gpu || npu) && gpuCrashed().contains(key);
        // on the GPU or the NPU: the same care (the marker, the threads), each with its own crash record
        boolean onGpu = (gpu || npu) && !crashed;
        // decision 433, 460: what loads where, for every load – the speed test loads the same model again on the CPU,
        // then the NPU, and release() had just taken the record away: an end of the app while it loaded said nothing
        noteState(name, onGpu ? dev : "cpu", "loading");
        // the app closed while the helper ran on the GPU with this model (decision 351): on the GPU it goes without it
        boolean helperLeftOut = onGpu && gpu && !helper.isEmpty() && crashedIn(helperCrashedFile()).contains(name);
        // the app closed while it ran on the GPU with flash attention (decision 434): on the GPU it goes without it
        boolean faOff = onGpu && gpu && crashedIn(faCrashedFile()).contains(name);
        File hf = helper.isEmpty() || helperLeftOut ? null : ModelStorePlugin.inDir(getContext(), helper);
        boolean helperLoads = hf != null && hf.exists();
        if (onGpu) {
            try {
                // the process too: Android's record of how this process ends is found by it (decision 345)
                forgetLastWords();
                // the helper only when it is loaded: one asked for but left out or missing cannot be what ends the app
                java.nio.file.Files.write(gpuMarker().toPath(), (key + "\n" + android.os.Process.myPid() + "\n" + (helperLoads ? helper : "") + "\n" + (faOff ? "nofa" : "")).getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {
            }
        }
        // on the GPU the CPU only does small parts, so two threads by default (decision 346): more only spin and heat the
        // phone; the speed test tries 1, 2 and 4 there
        // the NPU the same (decision 428): the CPU mostly waits for it, and more threads only spin; the speed test tries 1, 2
        // and 4 there too. It reads with that count as well (the engine sets it: a model that falls back to the CPU reads
        // with every fast core)
        int threads = writers(asked, gpuAsked, onGpu);
        // the MTP head may guess up to 4 ahead: each request says how many (the speed test finds the best, decision 346)
        long h = nativeLoad(f.getAbsolutePath(), ctx, threads, Math.max(threads, fastCores()), mtp ? DRAFT_MAX : 0, onGpu ? (npu ? 2 : faOff ? 3 : 1) : 0, helperLoads ? hf.getAbsolutePath() : null, ngramMax, lazy);
        if (h == 0) {
            clearGpuMarker(); // an error, not a crash
            throw new IllegalStateException(nativeLastError());
        }
        nativeKeepIn(h, keptDir().getAbsolutePath());
        synchronized (hLock) {
            handle = h;
            loadedSize = Math.max(1, sizeOf(f) + (helperLoads ? hf.length() : 0));
            loadedName = name;
            loadedCtx = ctx;
            loadedMtp = mtp;
            loadedThreads = threads;
            loadedAsked = asked;
            loadedGpuAsked = gpuAsked;
            loadedHelper = helper;
            loadedNgram = ngramMax;
            loadedLazyTable = lazy;
            loadedFaOff = faOff && onGpu;
            loadedAccel = npu ? "npu" : gpu ? "gpu" : "cpu";
            loadedInfo = new JSONObject(nativeInfo(h));
            // asked for but not in the folder (deleted meanwhile, 347 review): said, so the speed test does not keep guessing
            if (helperLeftOut) loadedInfo.put("helperWhy", "the app closed while it ran on the GPU with this model, so on the GPU the model runs without it (Try the GPU again in its settings tries it again)");
            else if (!helper.isEmpty() && !helperLoads && loadedInfo.optString("helperWhy", "").isEmpty())
                loadedInfo.put("helperWhy", "the helper file is not on the phone");
            loadedBackend = crashed ? crashedLine(key, npu) : loadedInfo.optString("backend", "cpu");
            if (npu && mtp && helperAsked != null && !helperAsked.isEmpty() && !loadedInfo.optBoolean("ownHead", false))
                loadedInfo.put("helperWhy", "a helper model is not used on the NPU (experimental) – the CPU or the GPU use it");
            if (helperLeftOut && loadedBackend.startsWith("gpu")) loadedBackend = GpuExit.withoutHelper(loadedBackend, gpuWhy(HELPER_WHY + name));
            else if (faOff && loadedBackend.startsWith("gpu")) loadedBackend = GpuExit.withoutFa(loadedBackend, gpuWhy(FA_WHY + name));
            // a helper the engine did not take (another model's, 347) is not what may close the app from here on (351
            // review): the marker no longer names it
            if (onGpu && helperLoads && !loadedInfo.optBoolean("helper", false) && gpuMarker().exists()) {
                try {
                    java.nio.file.Files.write(gpuMarker().toPath(), (key + "\n" + android.os.Process.myPid() + "\n\n" + (faOff ? "nofa" : "")).getBytes(StandardCharsets.UTF_8));
                } catch (Exception ignored) {
                }
            }
            // the GPU did not take it after all: the CPU's own default, not the GPU's two threads
            if (asked == 0 && onGpu && !loadedBackend.startsWith(dev)) {
                loadedThreads = bigCores();
                nativeSetThreads(h, loadedThreads, 0);
            }
        }
        if (onGpu && !loadedBackend.startsWith(dev)) clearGpuMarker(); // it went to the CPU after all
        loadLog.put("ms", System.currentTimeMillis() - from);
    }

    /** The threads that write a reply: the model's setting, else the count the speed test found, else the default there. */
    private static int writers(int asked, int gpuAsked, boolean onGpu) {
        return asked > 0 ? asked : onGpu ? (gpuAsked > 0 ? gpuAsked : GPU_THREADS) : bigCores();
    }

    /** Only the thread counts changed (decision 685): set on the model in memory, on the worker and so between two replies. */
    private void newThreads(int asked, int gpuAsked) {
        int threads = writers(asked, gpuAsked, !"cpu".equals(loadedAccel) && loadedBackend.startsWith(loadedAccel));
        synchronized (hLock) {
            nativeSetThreads(handle, threads, Math.max(threads, fastCores()));
            loadedThreads = threads;
            loadedAsked = asked;
            loadedGpuAsked = gpuAsked;
        }
    }

    /** Gemma 4's per-layer table on the GPU or the NPU: read from the file as needed ({ on }), else copied into memory. */
    @PluginMethod
    public void lazyTable(PluginCall call) {
        lazyTable = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    /** How long a text model stays once the app was left, on both engines (src/keeploaded.js): { on?, minutes? }, kept. */
    @PluginMethod
    public void keepLoaded(PluginCall call) {
        KeepLoadedReceiver.choose(getContext(), call.getBoolean("on"), call.getInt("minutes"));
        call.resolve();
    }

    @PluginMethod
    public void load(PluginCall call) {
        final String name = call.getString("name");
        final int ctx = call.getInt("ctx", 4096);
        worker.execute(() -> {
            try {
                if ("npu".equals(accelOf(call))) applyNpuMath(getContext(), call.getString("npuMath", ""));
                ensureModel(name, ctx, call.getInt("draft", 0) > 0, call.getInt("threads", 0), accelOf(call), call.getInt("gpuThreads", 0), call.getString("helper", ""), call.getInt("ngram", 0) > 0);
                noteState(loadedName, loadedBackend, "in memory");
                keep.used();
                JSObject r = new JSObject(nativeInfo(handle));
                r.put("threads", loadedThreads);
                call.resolve(r);
            } catch (Throwable e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void unload(PluginCall call) {
        worker.execute(() -> {
            release();
            call.resolve();
        });
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("loaded", loadedName);
        r.put("threads", loadedThreads);
        r.put("backend", loadedBackend);
        r.put("bigCores", bigCores());
        r.put("fastCores", fastCores());
        r.put("busy", busy);
        r.put("available", ensureLib());
        if (gone != null) r.put("gone", gone);
        if (kept != null) r.put("kept", kept);
        if (!libLoaded) r.put("error", libError);
        call.resolve(r);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        synchronized (hLock) {
            // only a request still waiting or running (an old id could come back after the page reloads)
            if (!id.isEmpty() && queued.contains(id)) cancelled.add(id);
            if (busy && handle != 0 && (id.isEmpty() || id.equals(activeId))) nativeCancel(handle);
        }
        call.resolve();
    }

    /** What the native side calls with each piece of the reply. */
    public static class Sink {
        final LlamaPlugin p;
        final String id;
        final StringBuilder out = new StringBuilder();
        boolean first;
        static final java.util.Set<String> THOUGHT_OPENERS = java.util.Set.of("<think>", "<|channel>thought");

        Sink(LlamaPlugin p, String id) {
            this.p = p;
            this.id = id;
        }

        public void onToken(byte[] b) {
            // the GPU read the whole prompt and made a token: its kernels and memory work, so a later end of the app
            // (Android closing it for memory, an image engine, the user) is not put down to the GPU (decision 341)
            String t = new String(b, StandardCharsets.UTF_8);
            // …but not the opening tag the engine says itself before it reads the prompt (a template that opened the
            // thought: llama_engine.cpp generate_inner) – that is no sign the GPU works (341 review)
            if (!first && !THOUGHT_OPENERS.contains(t)) {
                first = true;
                if (p.gpuMarker().exists()) p.gpuWorked(); // it answered on the GPU: earlier ends there were not its doing
                p.clearGpuMarker();
                p.noteState(p.loadedName, p.loadedBackend, "writing"); // decision 433
            }
            out.append(t);
            JSObject e = new JSObject();
            e.put("id", id);
            e.put("text", t);
            p.notifyListeners("token", e);
        }
    }

    @PluginMethod
    public void chat(PluginCall call) {
        final String id = call.getString("id", "");
        final String name = call.getString("name", loadedName);
        final int ctx = call.getInt("ctx", 4096);
        final float temp = (float) Math.max(0, Math.min(2, call.getDouble("temperature", 0.8)));
        final int topK = Math.max(0, Math.min(1000, call.getInt("topK", 40)));
        final float topP = (float) Math.max(0.01, Math.min(1, call.getDouble("topP", 0.95)));
        final float minP = (float) Math.max(0, Math.min(1, call.getDouble("minP", 0.05)));
        final float rep = (float) Math.max(0.5, Math.min(3, call.getDouble("repeatPenalty", 1.0)));
        // decision 612: DRY, XTC and Adaptive-P – sent only by a roleplay that set them; without them, off
        final float dry = (float) Math.max(0, Math.min(5, call.getDouble("dryMultiplier", 0.0)));
        final float dryBase = (float) Math.max(1, Math.min(4, call.getDouble("dryBase", 1.75)));
        final int dryAllowed = Math.max(0, Math.min(100, call.getInt("dryAllowed", 2)));
        final float xtcChance = (float) Math.max(0, Math.min(1, call.getDouble("xtcChance", 0.0)));
        final float xtcThreshold = (float) Math.max(0, Math.min(1, call.getDouble("xtcThreshold", 0.1)));
        final float adaptive = (float) Math.max(-1, Math.min(1, call.getDouble("adaptiveTarget", -1.0)));
        final float adaptiveDecay = (float) Math.max(0, Math.min(0.99, call.getDouble("adaptiveDecay", 0.9)));
        final int draft = Math.max(0, Math.min(DRAFT_MAX, call.getInt("draft", 0)));
        final boolean draftExact = !Boolean.FALSE.equals(call.getBoolean("draftExact", true)); // a speed switch (src/localllm.js)
        // guesses from the chat (decision 349): up to this many at once, 0 = off
        final int ngram = Math.max(0, Math.min(NGRAM_MAX, call.getInt("ngram", 0)));
        final int threads = Math.max(0, Math.min(8, call.getInt("threads", 0)));
        final int gpuThreads = Math.max(0, Math.min(8, call.getInt("gpuThreads", 0)));
        final String helperName = call.getString("helper", "");
        // the speed test: this many threads write this one reply, then the model's own again (decision 344)
        final int tryThreads = Math.max(0, Math.min(8, call.getInt("tryThreads", 0)));
        final String accel = accelOf(call); // decision 309; the NPU, decision 427
        final String npuMath = call.getString("npuMath", ""); // decision 429
        // a one-off request (a title…): the chat's memory is set aside and put back after it
        final boolean side = Boolean.TRUE.equals(call.getBoolean("side", false));
        final boolean thinking = !side && Boolean.TRUE.equals(call.getBoolean("thinking", false)); // decision 300
        // the longest thought, in tokens (decision 348): -1, no limit
        final int thinkBudget = thinking ? Math.max(-1, Math.min(32768, call.getInt("thinkBudget", -1))) : -1;
        Integer mo = call.getInt("maxOutput");
        final int maxOut = mo == null || mo <= 0 ? Math.min(2048, Math.max(256, ctx / 4)) : Math.min(mo, ctx - 64);
        JSArray msgs = call.getArray("messages", new JSArray());
        final String[] roles = new String[msgs.length()];
        final byte[][] contents = new byte[msgs.length()][];
        for (int i = 0; i < msgs.length(); i++) {
            JSONObject o = msgs.optJSONObject(i);
            roles[i] = o == null ? "user" : o.optString("role", "user");
            contents[i] = (o == null ? "" : o.optString("content", "")).getBytes(StandardCharsets.UTF_8);
        }
        // decision 544: the pictures – {images: [base64 …]} on a message – each a whole JPEG or PNG file; at most 8
        java.util.List<byte[]> picList = new java.util.ArrayList<>();
        java.util.List<Integer> picOwner = new java.util.ArrayList<>();
        for (int i = 0; i < msgs.length() && picList.size() < 8; i++) {
            JSONObject o = msgs.optJSONObject(i);
            org.json.JSONArray im = o == null ? null : o.optJSONArray("images");
            for (int k = 0; im != null && k < im.length() && picList.size() < 8; k++) {
                try {
                    byte[] b = android.util.Base64.decode(im.optString(k, ""), android.util.Base64.DEFAULT);
                    if (b.length > 0 && b.length <= 20 * 1024 * 1024) {
                        picList.add(b);
                        picOwner.add(i);
                    }
                } catch (IllegalArgumentException ignored) {
                    // not base64: left out
                }
            }
        }
        final byte[][] images = picList.toArray(new byte[0][]);
        final int[] owners = new int[picOwner.size()];
        for (int k = 0; k < owners.length; k++) owners[k] = picOwner.get(k);
        // the model's vision file in the models folder (a name the app gave it), or none
        final String visionAsked = call.getString("vision", "");
        final String vision = visionAsked != null && visionAsked.matches("[a-z0-9][a-z0-9.-]{0,80}\\.gguf") ? visionAsked : "";
        queued.add(id);
        call.resolve();
        worker.execute(() -> {
            synchronized (hLock) {
                busy = true;
                activeId = id;
            }
            loadLog = new JSObject();
            try {
                if (cancelled.remove(id)) {
                    done(id, "", "{\"stopped\":\"cancelled\"}");
                    return;
                }
                if ("npu".equals(accel)) applyNpuMath(getContext(), npuMath);
                ensureModel(name, ctx, draft > 0, threads, accel, gpuThreads, helperName, ngram > 0);
                // decision 544: its vision file, when it is on the phone (the engine loads it with the first picture)
                File vf = vision.isEmpty() ? null : ModelStorePlugin.inDir(getContext(), vision);
                synchronized (hLock) {
                    nativeSetVision(handle, vf != null && vf.exists() ? vf.getAbsolutePath() : null);
                }
                noteState(loadedName, loadedBackend, "reading");
                // an earlier Stop is cleared now; one from here on reaches the engine (or the check just below)
                synchronized (hLock) {
                    nativeArm(handle);
                }
                if (cancelled.remove(id)) {
                    done(id, "", "{\"stopped\":\"cancelled\"}");
                    return;
                }
                Sink sink = new Sink(this, id);
                final boolean trying = side && tryThreads > 0 && tryThreads != loadedThreads;
                if (trying) nativeSetThreads(handle, tryThreads, 0);
                String figures;
                try {
                    figures = nativeGenerate(handle, roles, contents, temp, topK, topP, minP, rep, dry, dryBase, dryAllowed, xtcChance, xtcThreshold, adaptive, adaptiveDecay, ThreadLocalRandom.current().nextInt(1, Integer.MAX_VALUE), maxOut, thinking, thinkBudget, draft, draftExact, ngram, side, images, owners, sink);
                } finally {
                    if (trying) nativeSetThreads(handle, loadedThreads, 0);
                }
                JSONObject f = new JSONObject(figures);
                if (!f.has("error")) {
                    f.put("threads", trying ? tryThreads : loadedThreads);
                    f.put("fastCores", fastCores());
                    // what the engine found when it loaded (decisions 346–347): its memory type, flash attention, the
                    // splits, the helper, the model's kind and width (the app pairs a helper by them)
                    for (String k : new String[] { "kv", "fa", "splits", "helper", "helperWhy", "arch", "nEmbd", "ownHead", "ngram", "cpuParts", "stream" })
                        if (loadedInfo.has(k)) f.put(k, loadedInfo.get(k));
                    // the NPU's sums as the backend took them (decision 429): a change counts from the next app start
                    if ("npu".equals(loadedAccel) && npuMathApplied != null) f.put("npuMath", npuMathApplied);
                    figures = f.toString();
                }
                if (f.has("error")) {
                    JSObject d = new JSObject();
                    d.put("id", id);
                    d.put("message", f.getString("error"));
                    if (f.optBoolean("tooLong")) d.put("tooLong", true);
                    tell(d);
                    notifyListeners("error", d);
                    return;
                }
                done(id, sink.out.toString(), figures);
            } catch (Throwable e) {
                JSObject d = new JSObject();
                d.put("id", id);
                d.put("message", String.valueOf(e.getMessage()));
                tell(d);
                notifyListeners("error", d);
            } finally {
                synchronized (hLock) {
                    queued.remove(id);
                    cancelled.remove(id);
                    busy = false;
                    activeId = "";
                }
                if (handle != 0) noteState(loadedName, loadedBackend, "in memory");
                else stateFile().delete();
                if (trimPending) {
                    trimPending = false;
                    releaseForAndroid();
                }
                keep.used();
            }
        });
    }

    private void tell(JSObject d) {
        d.put("loadLog", loadLog);
        if (gone != null) d.put("gone", gone);
        if (kept != null) d.put("kept", kept);
    }

    private void done(String id, String text, String figures) throws Exception {
        JSObject d = new JSObject(figures);
        d.put("id", id);
        d.put("text", text);
        d.put("backend", loadedBackend + " (llama.cpp)");
        if (!figures.contains("\"stopped\":\"cancelled\"")) clearGpuMarker(); // it answered on the GPU: not the GPU that ends the app
        tell(d);
        notifyListeners("done", d);
    }
}
