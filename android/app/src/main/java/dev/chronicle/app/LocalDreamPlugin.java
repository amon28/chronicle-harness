package dev.chronicle.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import androidx.activity.result.ActivityResult;

/**
 * Images made on the phone (decisions 292, 312) with local-dream's engine (https://github.com/xororz/local-dream,
 * CC BY-NC 4.0, by xororz – non-commercial use with credit), v3 from its own release: a program shipped as
 * libstable_diffusion_core.so that serves http://127.0.0.1:18081 for the model it was started with – SD 1.5 on MNN
 * (CPU, the GPU through OpenCL per image) or on Qualcomm's NPU, SDXL on the NPU, and Z-Image, FLUX Klein, Qwen Image 2.1 and Krea 2 through its
 * DiT engine (libdit_engine.so) on the NPU. Qualcomm's runtime 2.51 for the Snapdragon 8 Elite ships in the APK.
 *
 * JS: LocalDream.start({ name, kind? }) · generate({ id, kind (sd15 | sdxl | zimage | klein | qwen21 | krea2turbo), name,
 * npuName?, prompt, negative, steps, cfg, seed, width, height, gpu, scheduler, image?, mask?, denoise?, references?,
 * preview?, stride?, ultrafix? }) with events "progress" {id, step, total, preview?} → { png | jpg (UltraFix)
 * (base64), width, height, seed, ms, backend } ·
 * upscale({ upscaler, png }) → { jpg (base64), width, height, ms } · cancel() · stop() · status()
 * Kind "animaturbo" (decision 324) goes to the app's own Anima Turbo engine (AnimaTurbo), never beside local-dream's.
 */
@CapacitorPlugin(name = "LocalDream")
public class LocalDreamPlugin extends Plugin {
    /** A LoRA being copied in from the file picker (decision 509). */
    static final String IMPORTING = ".importing";

    private static final int PORT = 18081;
    private final ExecutorService worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), new ThreadPoolExecutor.DiscardPolicy()); // asked for after the end: dropped (decision 722)
    private Process server;
    private final AnimaTurbo turbo = new AnimaTurbo();
    private String serverModel = "";
    private volatile HttpURLConnection active;
    private volatile boolean cancelled;
    private volatile boolean closed; // the app is gone: a call that still comes does not take the Stop back (decision 722)
    private final StringBuilder log = new StringBuilder();
    /** What the engine said since the app started, across its starts (decision 321): the newest 128 KB, for the log view. */
    private final StringBuilder engineLog = new StringBuilder();

    private void noteLog(String line) {
        synchronized (engineLog) {
            engineLog.append(line).append('\n');
            if (engineLog.length() > 131072) engineLog.delete(0, engineLog.length() - 98304);
        }
    }

    /** What went wrong, said: a Java out-of-memory error plainly (decision 487), else its message. */
    static String failWords(Throwable e) {
        if (e instanceof OutOfMemoryError) return "the app ran out of its own memory handling the picture – try a smaller size";
        return String.valueOf(e.getMessage());
    }

    @Override
    public void load() {
        super.load();
        // decision 487: what the engine was doing when the last process ended, kept for the error log
        DreamState.keepLast(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        // decision 722: a picture being drawn is for nobody now. It ends here – the engine kept its memory, and its port
        // from the app opened again, until it was done
        closed = true;
        new Thread(this::stopDrawing).start();
        // not on the main thread: stopping waits up to 5 s for the engine to end
        worker.execute(() -> {
            stopServer();
            stopUpscaler();
        });
        worker.shutdown();
        super.handleOnDestroy();
    }

    /** Models whose NPU build refused on this phone: not tried again this session (each try stops the working engine). */
    private final java.util.Set<String> npuFailed = java.util.concurrent.ConcurrentHashMap.newKeySet();
    /** The engine died with the GPU (OpenCL) on: the CPU from then on, this session. */
    private volatile boolean openclBroken = false;

    /** The folder that holds the model's unet (unet.mnn, or unet.bin for the NPU): the zip unpacks one or two folders down. */
    private File modelDir(String name, String unet) {
        return find(ModelStorePlugin.inDir(getContext(), name), unet, 3);
    }

    private static File find(File d, String unet, int depth) {
        if (d == null || !d.isDirectory()) return null;
        if (new File(d, unet).exists()) return d;
        if (depth == 0) return null;
        File[] kids = d.listFiles();
        if (kids != null) for (File k : kids) {
            File f = find(k, unet, depth - 1);
            if (f != null) return f;
        }
        return null;
    }

    // ---------- local-dream v3 (decision 312) ----------
    // Qualcomm's NPU runtime 2.51 for the Snapdragon 8 Elite (Hexagon V79) and the DiT engine's NPU part ship in the
    // APK (assets/ldrt, from local-dream's own release); libraries cannot load from external storage, so they are
    // copied once to internal storage, again when the app is updated.
    private static final String RT_STAMP = "qnn_2_51_0_260929-v79";
    private static final String[] RT_FILES = { "libQnnHtp.so", "libQnnSystem.so", "libQnnHtpV79.so", "libQnnHtpV79Skel.so", "libQnnHtpV79Stub.so", "libggml-htp-v79.so" };
    private static File runtimeDir;

    private boolean runtimeBundled() {
        return runtimeBundled(getContext());
    }

    static boolean runtimeBundled(android.content.Context c) {
        try (java.io.InputStream in = c.getAssets().open("ldrt/libQnnHtp.so")) {
            return in != null;
        } catch (Exception e) {
            return false;
        }
    }

    private File runtime() throws Exception {
        return runtime(getContext());
    }

    /**
     * The NPU runtime on internal storage, copied from the APK when missing or from an older install. → null when this
     * build has none. Static (decision 426): the speech engine on the NPU uses it too, and one copy is made at a time.
     */
    static synchronized File runtime(android.content.Context c) throws Exception {
        if (runtimeDir != null) return runtimeDir;
        if (!runtimeBundled(c)) return null;
        runtimeDir = copyRuntime(c, "ldrt", RT_STAMP, RT_FILES);
        return runtimeDir;
    }

    // QAIRT 2.52's runtime for the speech engine on the NPU only (decision 456): LiteRT's Qualcomm dispatch is built
    // against 2.52 and refuses 2.51's QNN System library. The image engines stay on the 2.51 they are built against.
    private static final String SPEECH_RT_STAMP = "qnn_2_52_0_261104-v79";
    private static final String[] SPEECH_RT_FILES = { "libQnnHtp.so", "libQnnSystem.so", "libQnnHtpV79Skel.so", "libQnnHtpV79Stub.so" };
    private static File speechRuntimeDir;

    /** The speech engine's NPU runtime on internal storage, copied from the APK like {@link #runtime}. → null when this build has none. */
    static synchronized File speechRuntime(android.content.Context c) throws Exception {
        if (speechRuntimeDir != null) return speechRuntimeDir;
        try (java.io.InputStream in = c.getAssets().open("qnn252/libQnnSystem.so")) {
            if (in == null) return null;
        } catch (Exception e) {
            return null;
        }
        speechRuntimeDir = copyRuntime(c, "qnn252", SPEECH_RT_STAMP, SPEECH_RT_FILES);
        return speechRuntimeDir;
    }

    /** Copies assets/<name>'s files to internal storage, once per version and app install. */
    private static File copyRuntime(android.content.Context c, String name, String version, String[] files) throws Exception {
        File d = new File(ModelStorePlugin.internalDir(c), name);
        long installed = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).lastUpdateTime;
        String stamp = version + "@" + installed;
        File mark = new File(d, ".stamp");
        boolean fresh = mark.exists() && stamp.equals(new String(java.nio.file.Files.readAllBytes(mark.toPath()), StandardCharsets.UTF_8));
        if (!fresh) {
            deleteTree(d);
            if (!d.mkdirs()) throw new IllegalStateException("could not make a folder for the NPU runtime");
            byte[] buf = new byte[1 << 16];
            for (String f : files) {
                File out = new File(d, f);
                try (java.io.InputStream in = c.getAssets().open(name + "/" + f); java.io.FileOutputStream o = new java.io.FileOutputStream(out)) {
                    int n;
                    while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                }
                out.setReadable(true, false);
                out.setExecutable(true, false);
            }
            java.nio.file.Files.write(mark.toPath(), stamp.getBytes(StandardCharsets.UTF_8));
        }
        return d;
    }

    private volatile boolean oldRuntimeGone;

    /** Off Grid's older runtime (QNN 2.28, ~138 MB) that earlier versions downloaded: the v3 engine cannot use it, on any phone. */
    private void dropOldRuntime() {
        if (oldRuntimeGone) return;
        oldRuntimeGone = true;
        File old = new File(ModelStorePlugin.internalDir(getContext()), "qnnlibs");
        if (old.exists()) worker.execute(() -> deleteTree(old));
    }

    private static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.isDirectory() ? f.listFiles() : null;
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }

    private File exe() {
        File exe = new File(getContext().getApplicationInfo().nativeLibraryDir, "libstable_diffusion_core.so");
        if (!exe.exists()) throw new IllegalStateException("the image engine is not part of this build");
        return exe;
    }

    private volatile boolean turboKeepsText = false;
    /** The speed switch swap-one-piece, as src/swaponepiece.js last said (at each start and change); from the next picture on. */
    private volatile boolean swapOnePiece = false;

    @PluginMethod
    public void swapOnePiece(PluginCall call) {
        swapOnePiece = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    private File keepTextOff() {
        return new File(getContext().getFilesDir(), "anima-keep-text-off");
    }

    private File keptTextDrawing() {
        return new File(getContext().getFilesDir(), "anima-keep-text-drawing");
    }

    /** The app or the engine ended mid-picture with the prompt reader kept: not kept on this phone from now on. */
    private void keepTextEnded() {
        try {
            keepTextOff().createNewFile();
        } catch (Exception ignored) {
        }
        turboKeepsText = false;
        noteLog("anima: the engine ended while it kept the prompt reader loaded – it is let go after each prompt from now on");
    }

    /** The app ended mid-picture (the marker holds its pid): for memory, as Android recorded it (decision 346 review)? */
    private boolean endedForMemory(File marker) {
        Integer reason = null;
        int status = 0;
        try {
            int pid = Integer.parseInt(new String(java.nio.file.Files.readAllBytes(marker.toPath()), StandardCharsets.UTF_8).trim());
            if (android.os.Build.VERSION.SDK_INT >= 30 && pid > 0) {
                android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(android.content.Context.ACTIVITY_SERVICE);
                java.util.List<android.app.ApplicationExitInfo> exits = am == null ? java.util.Collections.emptyList() : am.getHistoricalProcessExitReasons(getContext().getPackageName(), pid, 1);
                if (!exits.isEmpty()) {
                    reason = GpuExit.reasonOf(exits.get(0).getReason(), exits.get(0).getDescription());
                    status = exits.get(0).getStatus();
                }
            }
        } catch (Exception ignored) {
        }
        boolean memory = AnimaTurbo.memoryEnd(reason, status);
        if (!memory) noteLog("anima: the app ended mid-picture (" + GpuExit.reasonWords(reason, status) + ") – not for memory, so the prompt reader is still kept");
        return memory;
    }

    private long availRam() {
        android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(android.content.Context.ACTIVITY_SERVICE);
        android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        return mi.availMem;
    }

    private long totalRam() {
        android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(android.content.Context.ACTIVITY_SERVICE);
        android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        return mi.totalMem;
    }

    private boolean healthy() {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + PORT + "/health").openConnection();
            c.setConnectTimeout(1000);
            c.setReadTimeout(2000);
            int code = c.getResponseCode();
            c.disconnect();
            return code == 200;
        } catch (Exception e) {
            return false;
        }
    }

    /** Every image engine on the NPU goes: local-dream's and Anima Turbo's (decision 324). */
    private void stopServer() {
        turbo.stop();
        stopLocalDream();
        DreamState.clear(getContext()); // decision 487: nothing of the engine in memory now
    }

    /**
     * Another engine wants the NPU (speech on the NPU, decision 455): the image engine kept waiting for the next
     * picture (decision 439 starts it early) lets it go, as two image engines never share it (decision 324). It runs
     * on the worker, so a picture being made finishes first; after waitMs it gives up. → whether one was running.
     */
    boolean freeNpu(long waitMs) {
        try {
            return worker.submit(() -> {
                boolean was = server != null && server.isAlive() || turbo.running();
                if (was) stopServer();
                return was;
            }).get(waitMs, TimeUnit.MILLISECONDS);
        } catch (Exception e) {
            return false;
        }
    }

    private void stopLocalDream() {
        Process p = server;
        server = null;
        serverModel = "";
        if (p == null) return;
        try {
            p.destroy();
            if (!p.waitFor(5, TimeUnit.SECONDS)) p.destroyForcibly();
        } catch (Exception ignored) {
        }
    }

    private String serverBackend = "";

    /**
     * Which engine for the model asked: SDXL and the DiT models (Z-Image, FLUX Klein, Qwen Image, Krea) run on the NPU only; an SD 1.5
     * model's NPU build first when it is downloaded (decision 293: 3–5× faster on Snapdragon), its CPU/GPU one when the
     * NPU refuses. → "npu" or "cpu"
     */
    private String startServer(String kind, String name, String npuName, int w, int h) throws Exception {
        turbo.stop(); // one NPU engine at a time (decision 324)
        // the 4× upscaler (a process of its own) goes before SDXL or a DiT model is loaded beside it: "4× sharper" then
        // UltraFix is the usual way, and both on the NPU at 4096² is the most memory this app asks for. Here, so loading
        // a model ahead of the picture (439) does it too (decision 565)
        if ("sdxl".equals(kind) || "anima".equals(kind) || isDit(kind)) stopUpscaler();
        if ("sdxl".equals(kind)) {
            startSdxl(name);
            return serverBackend; // an imported SDXL may be the MNN build, on the CPU (decision 318)
        }
        if ("anima".equals(kind)) {
            startAnima(name);
            return "npu";
        }
        if (isDit(kind)) {
            startDit(kind, name);
            return "npu";
        }
        // an NPU-only model (an imported SD 1.5 NPU build, decision 318) is tried again: it has nothing else to fall back to
        boolean npuOnly = name == null || name.isEmpty();
        if (npuName != null && !npuName.isEmpty() && (npuOnly || !npuFailed.contains(npuName)) && runtimeBundled() && modelDir(npuName, "unet.bin") != null) {
            try {
                startQnn(npuName, w, h); // copies the runtime first: a copy that fails (a full disk) falls back like a refusal
                return "npu";
            } catch (Exception e) {
                if (cancelled) throw e; // a Stop is not the NPU refusing
                npuError = e.getMessage();
                npuFailed.add(npuName);
                if (name == null || name.isEmpty()) throw e;
            }
        }
        if (npuOnly) throw new IllegalStateException("this model runs on the NPU only, and the NPU did not start" + (npuError.isEmpty() ? "" : ": " + npuError));
        startMnn(name);
        return "cpu";
    }
    private String npuError = "";

    /** The resolution patch an SD 1.5 NPU build carries for w × h (512 × 512 needs none). → null when it has none */
    private static File patchFor(File dir, int w, int h) {
        if (w == 512 && h == 512) return null;
        File f = w == h ? new File(dir, w + ".patch") : null;
        if (f == null || !f.exists()) f = new File(dir, w + "x" + h + ".patch");
        return f.exists() ? f : null;
    }

    /** Whether the SD 1.5 NPU build of this name can make w × h (512 × 512, or a size it has a patch for). */
    private boolean npuCanMake(String npuName, int w, int h) {
        File dir = modelDir(npuName, "unet.bin");
        return dir != null && (w == 512 && h == 512 || patchFor(dir, w, h) != null);
    }

    private List<String> base(String type, File dir) {
        syncEmbeddings(dir); // decision 318
        List<String> cmd = new ArrayList<>();
        cmd.add(exe().getAbsolutePath());
        cmd.add("--type");
        cmd.add(type);
        cmd.add("--model_dir");
        cmd.add(dir.getAbsolutePath());
        cmd.add("--port");
        cmd.add(String.valueOf(PORT));
        if (new File(dir, "V_PRED").exists()) cmd.add("--use_v_pred"); // a v-prediction model, marked as local-dream marks it (decision 318)
        return cmd;
    }

    private ProcessBuilder qnnProcess(List<String> cmd, File rt, boolean dit) {
        ProcessBuilder pb = new ProcessBuilder(cmd).directory(exe().getParentFile()).redirectErrorStream(true);
        pb.environment().put("LD_LIBRARY_PATH", rt.getAbsolutePath() + ":/system/lib64:/vendor/lib64:/vendor/lib64/egl");
        // the DiT engine's NPU part resolves its own dependencies from the phone's DSP folders too (";"-separated)
        String dsp = dit ? rt.getAbsolutePath() + ";/vendor/lib/rfsa/adsp;/vendor/dsp/cdsp;/dsp" : rt.getAbsolutePath();
        pb.environment().put("DSP_LIBRARY_PATH", dsp);
        pb.environment().put("ADSP_LIBRARY_PATH", dsp);
        return pb;
    }

    private void startQnn(String name, int w, int h) throws Exception {
        File dir = modelDir(name, "unet.bin");
        File rt = runtime();
        if (dir == null || rt == null) throw new IllegalStateException("the NPU build is not complete");
        File patch = patchFor(dir, w, h);
        String key = "npu:" + name + (patch == null ? "" : ":" + patch.getName());
        if (server != null && server.isAlive() && key.equals(serverModel) && healthy()) return;
        stopServer();
        List<String> cmd = base("sd15npu", dir);
        cmd.add("--lib_dir");
        cmd.add(rt.getAbsolutePath());
        // other sizes than 512 × 512: the build's patch for that size (decision 312)
        if (patch != null) {
            cmd.add("--patch");
            cmd.add(patch.getAbsolutePath());
        }
        if (!new File(dir, "vae_encoder.bin").exists()) cmd.add("--no_img2img");
        launch(qnnProcess(cmd, rt, false), key, 120000); // the first NPU start builds a cache and can take a while
        serverBackend = "npu";
    }

    /** SDXL on the NPU (decision 312): 1024 × 1024, other shapes cut from it. Under 14 GiB of RAM (a 12 GB phone) its parts load one at a time. */
    private void startSdxl(String name) throws Exception {
        File dir = modelDir(name, "unet.bin");
        // an imported SDXL converted for MNN (local-dream's "sdxlmnn"): on the CPU, slow but anywhere (decision 318)
        if (dir == null && modelDir(name, "unet.mnn") != null) {
            File md = modelDir(name, "unet.mnn");
            String key = "sdxlmnn:" + name;
            if (server != null && server.isAlive() && key.equals(serverModel) && healthy()) return;
            stopServer();
            List<String> cmd = base("sdxlmnn", md);
            if (totalRam() < 14L * 1024 * 1024 * 1024) cmd.add("--lowram");
            if (!new File(md, "vae_encoder.mnn").exists()) cmd.add("--no_img2img");
            ProcessBuilder pb = new ProcessBuilder(cmd).directory(exe().getParentFile()).redirectErrorStream(true);
            pb.environment().put("LD_LIBRARY_PATH", "/system/lib64:/vendor/lib64:/vendor/lib64/egl");
            launch(pb, key, 300000);
            serverBackend = "cpu";
            return;
        }
        File rt = runtime();
        if (dir == null) throw new IllegalStateException("the SDXL model is not downloaded (or not unpacked)");
        if (rt == null) throw new IllegalStateException("this build has no NPU runtime for SDXL");
        String key = "sdxl:" + name;
        if (server != null && server.isAlive() && key.equals(serverModel) && healthy()) return;
        stopServer();
        List<String> cmd = base("sdxl", dir);
        cmd.add("--lib_dir");
        cmd.add(rt.getAbsolutePath());
        if (totalRam() < 14L * 1024 * 1024 * 1024) cmd.add("--lowram"); // a 16 GB phone reports about 15 GiB
        if (!new File(dir, "vae_encoder.bin").exists()) cmd.add("--no_img2img");
        launch(qnnProcess(cmd, rt, false), key, 240000);
        serverBackend = "npu";
    }

    /** Low RAM (parts loaded one at a time) and "one DiT half at a time" for an imported Anima, set per model (decision 318). */
    private volatile boolean animaLowram = true, animaSeqDit = false;

    /**
     * Anima (an anime model from local-dream's community, imported as a zip) on the NPU: fixed 1024 like SDXL, other
     * shapes cut from it; its own two tokenizers. Low RAM on by default, as local-dream has it.
     */
    private void startAnima(String name) throws Exception {
        File dir = modelDir(name, "unet_part1.bin");
        File rt = runtime();
        if (dir == null || !new File(dir, "tokenizer_t5.json").exists()) throw new IllegalStateException("the Anima model is not complete (it needs unet_part1.bin, unet_part2.bin and tokenizer_t5.json)");
        if (rt == null) throw new IllegalStateException("this build has no NPU runtime for Anima");
        // as the app asks, on any phone (decision 334): the owner may try all of it at once even under 16 GB and turn Low RAM back on if it does not fit
        boolean low = animaLowram;
        String key = "anima:" + name + (low ? ":low" : "") + (low && animaSeqDit ? ":seq" : "");
        if (server != null && server.isAlive() && key.equals(serverModel) && healthy()) return;
        stopServer();
        List<String> cmd = base("anima", dir);
        cmd.add("--lib_dir");
        cmd.add(rt.getAbsolutePath());
        if (low) {
            cmd.add("--lowram");
            if (animaSeqDit) cmd.add("--anima_seq_dit");
        }
        if (!new File(dir, "vae_encoder.bin").exists()) cmd.add("--no_img2img");
        launch(qnnProcess(cmd, rt, false), key, 240000);
        serverBackend = "npu";
    }

    /** Z-Image Turbo, FLUX Klein, Qwen Image 2.1, Krea 2 Turbo through local-dream's DiT engine (decisions 312, 316): weights load per stage; Qwen Image and Krea also read pictures (llm_vision.gguf). */
    private void startDit(String type, String name) throws Exception {
        File dir = modelDir(name, "vae.safetensors");
        File rt = runtime();
        if (dir == null || !new File(dir, "llm.gguf").exists() || !(new File(dir, "dit.safetensors").exists() || new File(dir, "dit.gguf").exists())
                || (("qwen21".equals(type) || "krea2turbo".equals(type)) && !new File(dir, "llm_vision.gguf").exists())) throw new IllegalStateException("the model is not completely downloaded");
        if (rt == null) throw new IllegalStateException("this build has no NPU runtime for this model");
        if (!new File(getContext().getApplicationInfo().nativeLibraryDir, "libdit_engine.so").exists()) throw new IllegalStateException("this build has no DiT engine");
        String key = type + ":" + name;
        if (server != null && server.isAlive() && key.equals(serverModel) && healthy()) return;
        stopServer();
        List<String> cmd = base(type, dir);
        cmd.add("--lib_dir");
        cmd.add(getContext().getApplicationInfo().nativeLibraryDir);
        cmd.add("--qnn_lib_dir");
        cmd.add(rt.getAbsolutePath());
        launch(qnnProcess(cmd, rt, true), key, 120000);
        serverBackend = "npu";
    }

    private void startMnn(String name) throws Exception {
        if (server != null && server.isAlive() && ("cpu:" + name).equals(serverModel) && healthy()) return;
        stopServer();
        File dir = modelDir(name, "unet.mnn");
        if (dir == null) throw new IllegalStateException("the image model is not downloaded (or not unpacked)");
        List<String> cmd = base("sd15cpu", dir);
        if (!new File(dir, "vae_encoder.mnn").exists()) cmd.add("--no_img2img");
        ProcessBuilder pb = new ProcessBuilder(cmd).directory(exe().getParentFile()).redirectErrorStream(true);
        pb.environment().put("LD_LIBRARY_PATH", "/system/lib64:/vendor/lib64:/vendor/lib64/egl");
        pb.environment().put("MNN_OPENCL_TUNING", "wide");
        launch(pb, "cpu:" + name, 180000); // a first start reads ~1.2 GB and can be slow
        serverBackend = "cpu";
    }

    private void launch(ProcessBuilder pb, String key, long waitMs) throws Exception {
        synchronized (log) {
            log.setLength(0);
        }
        noteLog("── " + new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date()) + " starting " + key + " ──");
        engineStarts(key);
        server = pb.start();
        serverModel = key;
        final Process p = server;
        new Thread(() -> {
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                String line;
                while ((line = r.readLine()) != null) {
                    synchronized (log) {
                        log.append(line).append('\n');
                        if (log.length() > 8000) log.delete(0, log.length() - 6000);
                    }
                    noteLog(line);
                }
            } catch (Throwable ignored) { // decision 487: an Error too – on its own thread it closed the app
            }
        }, "local-dream-log").start();
        long until = System.currentTimeMillis() + waitMs;
        while (System.currentTimeMillis() < until) {
            if (!p.isAlive()) throw new IllegalStateException("the image engine stopped while starting (exit " + p.exitValue() + "): " + tail());
            if (healthy()) return;
            // Stop while it starts (SDXL can take minutes): it is let go at once (decision 312 review)
            if (cancelled) {
                stopServer();
                throw new InterruptedException("cancelled");
            }
            Thread.sleep(500);
        }
        stopServer();
        throw new IllegalStateException("the image engine did not start in " + (waitMs / 60000) + " minutes – the phone may be short of memory");
    }

    /** An engine is really being started now (decision 326 review): the app says so, and why, only then. */
    private void engineStarts(String key) {
        JSObject e = new JSObject();
        e.put("key", key);
        notifyListeners("engineStart", e);
    }

    private String tail() {
        synchronized (log) {
            String s = log.toString().trim();
            return s.length() > 400 ? s.substring(s.length() - 400) : s;
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        final String name = call.getString("name");
        final String npuName = call.getString("npuName", "");
        final String kind = call.getString("kind", "sd15");
        // decision 439: started for the size and options the next picture will ask (it was 512 × 512 and Anima's
        // last options, so an SD 1.5 NPU build at 768 or another Low RAM choice started again for the picture)
        final int w = call.getInt("width", 512), h = call.getInt("height", 512);
        if ("anima".equals(kind)) {
            animaLowram = !Boolean.FALSE.equals(call.getBoolean("lowram", true));
            animaSeqDit = Boolean.TRUE.equals(call.getBoolean("seqDit", false));
        }
        final boolean slots = Boolean.TRUE.equals(call.getBoolean("slots", false));
        cancelled = closed;
        worker.execute(() -> {
            try {
                JSObject r = new JSObject();
                if ("animaturbo".equals(kind)) {
                    // the engine, then the drawing model for this size, loaded in turn before any picture
                    startTurbo(name, "");
                    turbo.warm(w, h, slots);
                    r.put("backend", "npu");
                } else {
                    final boolean fixed1024 = "sdxl".equals(kind) || "anima".equals(kind);
                    int step = fixed1024 ? 8 : 64;
                    r.put("backend", startServer(kind, name, npuName, Math.max(128, w / step * step), Math.max(128, h / step * step)));
                }
                call.resolve(r);
            } catch (Throwable e) { // decision 487: an Error too (out of memory) – on this worker it closed the app
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        worker.execute(() -> {
            // answered whatever happens (decision 411): a model is deleted after this, and a crash here closed the app
            try {
                stopServer();
            } catch (Throwable e) {
                noteLog("stop: " + e);
            }
            try {
                stopUpscaler();
            } catch (Throwable e) {
                noteLog("stop upscaler: " + e);
            }
            npuFailed.clear(); // asked again after a stop (the phone may have been restarted, a build replaced)
            call.resolve();
        });
    }

    @PluginMethod
    public void status(PluginCall call) {
        dropOldRuntime();
        JSObject r = new JSObject();
        r.put("running", server != null && server.isAlive() || turbo.running());
        r.put("model", turbo.running() ? turbo.model() : serverModel);
        r.put("animaTurbo", turboExe().exists());
        r.put("backend", serverBackend);
        r.put("npuReady", runtimeBundled());
        r.put("dit", new File(getContext().getApplicationInfo().nativeLibraryDir, "libdit_engine.so").exists());
        r.put("ramBytes", totalRam());
        r.put("engine", new File(getContext().getApplicationInfo().nativeLibraryDir, "libstable_diffusion_core.so").exists());
        call.resolve(r);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        if (call.getBoolean("convert", false)) {
            // a conversion (decision 318), and only that: Stop on a picture never ends one
            convertCancelled = true;
            Process cv = converting;
            if (cv != null) cv.destroy();
            call.resolve();
            return;
        }
        stopDrawing();
        call.resolve();
    }

    private void stopDrawing() {
        cancelled = true;
        turbo.cancel();
        HttpURLConnection c = active;
        if (c != null) try {
            c.disconnect();
        } catch (Exception ignored) {
        }
    }

    /** The engine's DiT types (decisions 312, 316): Z-Image, FLUX.2/FLUX.3 Klein, Qwen Image 2.1, Krea 2. */
    private static boolean isDit(String kind) {
        return "zimage".equals(kind) || "klein".equals(kind) || "qwen21".equals(kind) || "krea2turbo".equals(kind);
    }

    /** The samplers this engine has (decision 312: v3 adds Euler, the Karras schedules, DPM++ SDE and LCM). */
    private static final java.util.Set<String> SAMPLERS = new java.util.HashSet<>(java.util.Arrays.asList("dpm", "dpm_karras", "dpm_sde", "dpm_sde_karras", "euler", "euler_karras", "euler_a", "euler_a_karras", "lcm"));

    @PluginMethod
    public void generate(PluginCall call) {
        final String id = call.getString("id", "");
        final String name = call.getString("name", serverModel);
        final String npuName = call.getString("npuName", "");
        final String kind = call.getString("kind", "sd15");
        final boolean dit = isDit(kind);
        // the models that edit with pictures (decision 315): the start picture and references, and a change of 1
        final boolean edits = "klein".equals(kind) || "qwen21".equals(kind);
        // UltraFix (decision 317): img2img in tiles of 1024 over a picture made 4× sharper, at its full size – SDXL only,
        // as local-dream offers it (its review: SD 1.5's NPU build would take it, but the recipe is tuned for SDXL)
        final boolean ultrafix = Boolean.TRUE.equals(call.getBoolean("ultrafix", false));
        if ("animaturbo".equals(kind)) {
            generateTurbo(call, id, name);
            return;
        }
        if ("anima".equals(kind)) {
            animaLowram = !Boolean.FALSE.equals(call.getBoolean("lowram", true));
            animaSeqDit = Boolean.TRUE.equals(call.getBoolean("seqDit", false));
        }
        final JSONObject body = new JSONObject();
        int w, h;
        try {
            if (ultrafix) {
                if (!"sdxl".equals(kind)) throw new IllegalArgumentException("UltraFix runs on the SDXL models");
                if (call.getString("image", "").isEmpty()) throw new IllegalArgumentException("UltraFix needs the picture to fix");
                File d = modelDir(name, "unet.bin");
                if (d != null && !new File(d, "vae_encoder.bin").exists()) throw new IllegalArgumentException("UltraFix needs the model's picture encoder, which this download does not have");
                int uw = call.getInt("width", 0), uh = call.getInt("height", 0);
                int least = 1024;
                if (uw % 8 != 0 || uh % 8 != 0) throw new IllegalArgumentException("UltraFix needs sides that are multiples of 8 (this is " + uw + " × " + uh + ")");
                if (Math.min(uw, uh) < least) throw new IllegalArgumentException("UltraFix needs the shorter side at least " + least + " – make it 4× sharper first");
                if (Math.max(uw, uh) > 8192) throw new IllegalArgumentException("UltraFix takes pictures up to 8192 pixels a side");
            }
            // SD 1.5 on the CPU: up to 512; on the NPU: 512 or a size its build has a patch for (up to 1024);
            // SDXL: 1024 (other shapes cut from it); DiT: 512–2048 (decision 312)
            // (decision 315: a size of one's own – DiT 512–2048, SDXL any shape cut from 1024, in steps of 8 there)
            // Anima (decision 318) is made at 1024 and cut, as SDXL is
            final boolean fixed1024 = "sdxl".equals(kind) || "anima".equals(kind);
            int max = dit ? 2048 : fixed1024 ? 1024 : npuName.isEmpty() ? 512 : 1024;
            int min = dit ? 512 : fixed1024 ? 64 : 128;
            int step = fixed1024 ? 8 : 64;
            w = Math.max(min, Math.min(max, call.getInt("width", 512) / step * step));
            h = Math.max(min, Math.min(max, call.getInt("height", 512) / step * step));
            body.put("prompt", call.getString("prompt", ""));
            body.put("negative_prompt", call.getString("negative", ""));
            body.put("steps", Math.max(1, Math.min(50, call.getInt("steps", 20))));
            // the DiT models are guidance-distilled: CFG 1 (their own guidance is built in)
            body.put("cfg", dit ? 1.0 : call.getDouble("cfg", 7.5));
            body.put("seed", call.getInt("seed", (int) (Math.random() * Integer.MAX_VALUE)));
            String sampler = call.getString("scheduler", "dpm");
            body.put("scheduler", SAMPLERS.contains(sampler) ? sampler : "dpm");
            body.put("use_opencl", Boolean.TRUE.equals(call.getBoolean("gpu", true)) && !openclBroken);
            // the picture so far, every few steps (decision 314): a JPEG the engine decodes from where it is – not on the
            // CPU/GPU build, nor SDXL with too little RAM (the engine sends none there); ~4 a picture, each costs a decode
            // how often (decision 315): every n steps, or 0 for about every quarter of them
            boolean preview = Boolean.TRUE.equals(call.getBoolean("preview", true));
            int steps = body.getInt("steps");
            int stride = call.getInt("stride", 0);
            body.put("show_diffusion_process", preview);
            body.put("show_diffusion_stride", stride >= 1 ? Math.min(50, stride) : Math.max(1, (int) Math.ceil(steps / 4.0)));
            body.put("preview_format", "jpeg");
            body.put("output_format", "png");
            if (ultrafix) {
                // the whole picture, tiled by the engine; no look along the way (each would decode the full picture), and
                // a JPEG back, as local-dream's app does (a 4× picture as a PNG is tens of MB)
                w = call.getInt("width", 0);
                h = call.getInt("height", 0);
                body.put("width", w);
                body.put("height", h);
                body.put("ultrafix", true);
                body.put("show_diffusion_process", false);
                body.put("output_format", "jpeg");
                body.put("image", call.getString("image", ""));
                body.put("denoise_strength", Math.max(0.0, Math.min(1.0, call.getDouble("denoise", 0.35))));
            } else if (fixed1024) {
                body.put("width", 1024);
                body.put("height", 1024);
                // another shape: made at 1024 × 1024 and cut to this (needs the picture encoder, which the builds have)
                if (w != h) {
                    int a = w, b = h;
                    while (b != 0) {
                        int t = a % b;
                        a = b;
                        b = t;
                    }
                    body.put("aspect_ratio", (w / a) + ":" + (h / a));
                }
            } else {
                body.put("width", w);
                body.put("height", h);
            }
            // a picture to start from (img2img), and where to change it (inpaint: white = change): PNGs in base64,
            // already the size asked for; how much of it changes: 0.1–0.95 (decision 310)
            String image = ultrafix ? "" : call.getString("image", "");
            if (!image.isEmpty()) {
                body.put("image", image);
                // an editing model takes 1: the start picture only as a guide (the engine's edit mode); so does a masked
                // part (decision 542: redrawn freely, the rest kept by the mask)
                String mask = call.getString("mask", "");
                body.put("denoise_strength", denoiseFor(call.getDouble("denoise", 0.6), edits, !mask.isEmpty()));
                if (!mask.isEmpty()) body.put("mask", mask);
            }
            // more pictures to take from (decision 315): the editing models (FLUX Klein, Qwen Image 2.1), at most 3, each a JPEG or PNG in base64
            JSArray refs = call.getArray("references", null);
            if (edits && refs != null && refs.length() > 0) {
                JSONArray out = new JSONArray();
                for (int i = 0; i < Math.min(3, refs.length()); i++) {
                    String r = refs.optString(i, "");
                    if (!r.isEmpty()) out.put(r);
                }
                if (out.length() > 0) body.put("reference_images", out);
            }
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        final int fw = w, fh = h;
        // a Stop left over from an earlier picture is forgotten here, when this one is asked – not when it starts on the
        // worker, which would forget a Stop given while it waited (decision 312 review)
        cancelled = closed;
        worker.execute(() -> {
            // an SD 1.5 NPU build makes 512 × 512 and the sizes it has patches for; a start picture needs its picture
            // encoder – otherwise the GPU/CPU build makes it
            String npu = npuName;
            String skip = "";
            if ("sd15".equals(kind) && !npu.isEmpty()) {
                File d = modelDir(npu, "unet.bin");
                if (body.has("image") && (d == null || !new File(d, "vae_encoder.bin").exists())) {
                    npu = "";
                    skip = "its NPU build has no picture encoder, so a start picture is made on the GPU/CPU";
                } else if (!npuCanMake(npu, fw, fh)) {
                    npu = "";
                    skip = "its NPU build has no " + fw + " × " + fh + " size, so this is made on the GPU/CPU";
                }
                // an NPU-only model (imported, decision 318) has no GPU/CPU build to go to
                if (npu.isEmpty() && name.isEmpty()) {
                    call.reject(body.has("image") ? "this model has no picture encoder, so it cannot start from a picture" : "this model makes only the sizes its NPU build has – not " + fw + " × " + fh);
                    return;
                }
            }
            generateOnce(call, id, kind, name, npu, skip, body, true);
        });
    }

    // ---------- your own models (decision 318) ----------
    // As local-dream's app does: an SD 1.5 checkpoint (.safetensors) converted on the phone for the CPU/GPU build, with
    // LoRAs baked in and CLIP skip 1 or 2; a model already converted (a zip of an NPU or MNN build – SD 1.5, SDXL, Anima,
    // the DiT models) unpacked; and textual-inversion embeddings, which the engine reads from "embeddings" two folders
    // above a model's folder.

    /** Marker and part files that say what an unpacked model is (local-dream's own markers among them). */
    private static final String[] KNOWN = { "finished", "npucustom", "SDXL", "ANIMA", "ZIMAGE", "KLEIN", "QWEN_IMAGE_2_1", "KREA_2_TURBO", "V_PRED", "unet.bin", "unet.mnn", "unet_part1.bin", "unet_part2.bin", "vae_decoder.bin", "vae_decoder.mnn", "vae_encoder.bin", "vae_encoder.mnn", "clip.bin", "clip.mnn", "clip_2.mnn", "clip_v2.mnn", "pos_emb.bin", "token_emb.bin", "pos_emb_2.bin", "token_emb_2.bin", "tokenizer.json", "tokenizer_t5.json", "dit.safetensors", "dit.gguf", "llm.gguf", "llm_vision.gguf", "vae.safetensors", "qnn_context.txt",
            // an Anima Turbo build for the 8 Elite (decision 352: one made at home, as the handoff describes)
            "part0.bin", "part1.bin", "part2.bin", "part3.bin", "text.bin", "dec.bin", "qwen_embed_q8.raw", "qwen_embed_f16.raw", "t5_embed_f16.raw", "qwen_tokenizer.json", "t5_tokenizer.json", "enc.bin" };

    /** Imports the user cancelled (by folder): the copy stops at its next block and the folder goes. */
    private final java.util.Set<String> importCancelled = java.util.concurrent.ConcurrentHashMap.newKeySet();

    /**
     * The logs (decision 321): what the image engine said (its starts, errors and steps) and this app's own lines from
     * Android's log (its process only – Android shows an app no other app's lines). On the phone only; the user shares
     * them if they want to. → { engine, app }
     */
    @PluginMethod
    public void logs(PluginCall call) {
        new Thread(() -> {
            JSObject r = new JSObject();
            synchronized (engineLog) {
                r.put("engine", engineLog.toString());
            }
            StringBuilder app = new StringBuilder();
            try {
                Process p = new ProcessBuilder("logcat", "-d", "-t", "1500", "-v", "time", "--pid=" + android.os.Process.myPid()).redirectErrorStream(true).start();
                try (BufferedReader rd = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                    String line;
                    long until = System.currentTimeMillis() + 5000;
                    while ((line = rd.readLine()) != null && System.currentTimeMillis() < until && app.length() < 400000) app.append(line).append('\n');
                }
                p.destroy();
            } catch (Exception e) {
                app.append("(Android's log could not be read: ").append(e.getMessage()).append(")");
            }
            r.put("app", app.toString());
            call.resolve(r);
        }, "local-dream-logs").start();
    }

    /**
     * The engine's caches in a model's folder (decision 321): the "cache" folder it makes next to a model's files
     * ({model_dir}/cache: prompt encodings, GPU programs, a black picture's latent). Only one that holds files alone,
     * beside .mnn/.bin files, two folders deep at most – a folder a model ships that happens to be called "cache" and
     * holds anything else is left alone.
     */
    private static void cachesIn(File d, int depth, List<File> out) {
        File[] kids = d.listFiles();
        if (kids == null) return;
        boolean model = false;
        for (File k : kids) if (k.isFile() && (k.getName().endsWith(".mnn") || k.getName().endsWith(".bin"))) model = true;
        for (File k : kids) {
            if (!k.isDirectory()) continue;
            if ("cache".equals(k.getName())) {
                if (model && onlyFiles(k)) out.add(k);
            } else if (depth > 0 && !k.getName().endsWith(".unzip")) cachesIn(k, depth - 1, out);
        }
    }

    private static boolean onlyFiles(File d) {
        File[] kids = d.listFiles();
        if (kids == null) return false;
        for (File k : kids) if (!k.isFile()) return false;
        return true;
    }

    private static long treeBytes(File f) {
        if (f.isFile()) return f.length();
        long n = 0;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) n += treeBytes(k);
        return n;
    }

    /** Each model folder's engine cache. → { caches: [{ name, bytes }] } (only those with something in them) */
    @PluginMethod
    public void caches(PluginCall call) {
        new Thread(() -> {
            JSArray a = new JSArray();
            File[] fs = ModelStorePlugin.dir(getContext()).listFiles();
            if (fs != null) for (File f : fs) {
                if (!f.isDirectory() || f.getName().endsWith(".unzip")) continue;
                List<File> cs = new ArrayList<>();
                cachesIn(f, 2, cs);
                long n = 0;
                for (File c : cs) n += treeBytes(c);
                if (n == 0) continue;
                JSObject o = new JSObject();
                o.put("name", f.getName());
                o.put("bytes", n);
                a.put(o);
            }
            JSObject r = new JSObject();
            r.put("caches", a);
            call.resolve(r);
        }, "local-dream-caches").start();
    }

    /**
     * Deletes a model's engine cache (name), or every model's (name ""): it is made again the next time the model is
     * used (the first picture then takes longer). Not while a picture is being made; the engine is stopped first when
     * it has that model loaded. → { freed }
     */
    @PluginMethod
    public void clearCache(PluginCall call) {
        final String name = call.getString("name", "");
        final File one;
        try {
            one = name.isEmpty() ? null : ModelStorePlugin.inDir(getContext(), name);
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        if (active != null) {
            call.reject("a picture is being made – clear the cache after it");
            return;
        }
        worker.execute(() -> {
            if (active != null) {
                call.reject("a picture is being made – clear the cache after it");
                return;
            }
            if (one == null || (":" + serverModel + ":" + turbo.model() + ":").contains(":" + one.getName() + ":")) stopServer();
            List<File> cs = new ArrayList<>();
            if (one != null) {
                if (one.isDirectory()) cachesIn(one, 2, cs);
            } else {
                File[] fs = ModelStorePlugin.dir(getContext()).listFiles();
                if (fs != null) for (File f : fs) if (f.isDirectory() && !f.getName().endsWith(".unzip")) cachesIn(f, 2, cs);
            }
            long freed = 0;
            for (File c : cs) {
                long b = treeBytes(c);
                deleteTree(c);
                if (!c.exists()) freed += b;
            }
            JSObject r = new JSObject();
            r.put("freed", freed);
            call.resolve(r);
        });
    }

    /** Stops a copy or unzip into this folder: { folder }. The folder is then deleted (the import answers "cancelled"). */
    @PluginMethod
    public void cancelImport(PluginCall call) {
        importCancelled.add(call.getString("folder", ""));
        call.resolve();
    }

    /**
     * The user picks a file, copied (or a zip unpacked) into the models folder: { folder, as: "model.safetensors" |
     * "lora-<n>.safetensors" | "" (a zip: unpacked) }. Progress: "importProgress" { folder, done, total }.
     * → { name, bytes, files: [the known files found, with patch sizes] } or {} when the user picked nothing.
     */
    @PluginMethod
    public void importFile(PluginCall call) {
        try {
            ModelStorePlugin.inDir(getContext(), call.getString("folder", "")); // a plain name
            String as = call.getString("as", "");
            if (!as.isEmpty() && !as.matches("(model|lora-[0-9]{1,2})\\.safetensors") && !"enc.bin".equals(as)) throw new IllegalArgumentException("bad file name");
            importCancelled.remove(call.getString("folder", ""));
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(call, i, "onImportPicked");
    }

    static String displayName(ContentResolver cr, Uri uri, long[] size) {
        String name = "";
        try (android.database.Cursor c = cr.query(uri, new String[] { android.provider.OpenableColumns.SIZE, android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!c.isNull(0)) size[0] = c.getLong(0);
                if (!c.isNull(1)) name = c.getString(1);
            }
        } catch (Exception ignored) {
        }
        return name == null ? "" : name;
    }

    @ActivityCallback
    private void onImportPicked(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        final Uri uri = result.getData().getData();
        final String folder = call.getString("folder", "");
        final String as = call.getString("as", "");
        final File[] coming = { null }; // a single file that is still being copied in, under a name nothing uses
        new Thread(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                long[] total = { -1 };
                String name = displayName(cr, uri, total);
                File dir = ModelStorePlugin.inDir(getContext(), folder);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("no room in the models folder");
                long done = 0;
                JSObject r = new JSObject();
                if (as.isEmpty()) {
                    if (!name.toLowerCase(java.util.Locale.ROOT).endsWith(".zip")) throw new Exception("pick a .zip of a converted model (this is " + name + ")");
                    done = unzipFlat(cr, uri, dir, folder, -1); // the zip's size is not what it unpacks to
                } else {
                    // decision 493: an Anima Turbo model's picture encoder (enc.bin from the PC build), else a .safetensors
                    File into = dir;
                    if ("enc.bin".equals(as)) {
                        if (!name.toLowerCase(java.util.Locale.ROOT).endsWith(".bin")) throw new Exception("pick the picture encoder, a .bin file (this is " + name + ")");
                        // decision 495: the one all Anima Turbo models share, in its own folder (494: beside a model's
                        // drawing pieces, which a listed model's zip unpacks a folder or two down)
                        into = StartInput.SHARED.equals(folder) ? dir : find(dir, "part0.bin", 3);
                        if (into == null) throw new Exception("a picture encoder goes with an Anima Turbo model");
                    } else if (!name.toLowerCase(java.util.Locale.ROOT).endsWith(".safetensors")) throw new Exception("pick a .safetensors file (this is " + name + ")");
                    // decision 606: copied under a name of its own and put in place when it is whole and checked. One cut off
                    // (Android closed the app) was used as if it were whole, and Cancel deleted the good one it replaced
                    coming[0] = new File(into, "." + as + IMPORTING);
                    try (InputStream in = cr.openInputStream(uri); OutputStream o = new FileOutputStream(coming[0])) {
                        if (in == null) throw new Exception("could not open the file");
                        done = copy(in, o, folder, total[0], 0);
                    }
                    if (total[0] > 0 && done != total[0]) throw new Exception("only " + done + " of " + total[0] + " bytes could be read");
                    // decision 493: the sizes the picture encoder has
                    if ("enc.bin".equals(as)) {
                        java.util.List<String> es = TurboSizes.of(() -> importCancelled.contains(folder), coming[0]);
                        if (es.isEmpty()) throw new Exception("this is not a picture encoder for Anima Turbo: it names no picture sizes");
                        JSArray ez = new JSArray();
                        for (String s : es) ez.put(s);
                        r.put("encSizes", ez);
                    }
                    if (importCancelled.contains(folder)) throw new InterruptedException("cancelled");
                    File out = new File(into, as);
                    StartInput.place(coming[0], out);
                    coming[0] = null;
                    // decision 495: the copies added on each model's card before it was shared go
                    if (StartInput.SHARED.equals(folder) && "enc.bin".equals(as)) r.put("freed", StartInput.dropCopies(dir.getParentFile(), out));
                }
                r.put("name", name);
                r.put("bytes", done);
                r.put("files", known(dir));
                // decision 357: an Anima Turbo build's sizes, from the graphs its four drawing pieces and decoder name
                File[] turbo = { new File(dir, "part0.bin"), new File(dir, "part1.bin"), new File(dir, "part2.bin"), new File(dir, "part3.bin"), new File(dir, "dec.bin") };
                if (as.isEmpty() && java.util.Arrays.stream(turbo).allMatch(File::isFile)) {
                    JSObject p = new JSObject();
                    p.put("folder", folder);
                    p.put("checking", true);
                    notifyListeners("importProgress", p);
                    JSArray sz = new JSArray(), lz = new JSArray();
                    // decision 369: and the sizes whose pieces also hold a LoRA slot graph
                    TurboSizes.Scan scan = TurboSizes.scan(() -> importCancelled.contains(folder), java.util.Arrays.copyOf(turbo, 4), turbo[4]);
                    for (String s : scan.sizes) sz.put(s);
                    for (String s : scan.loraSizes) lz.put(s);
                    r.put("sizes", sz);
                    r.put("loraSizes", lz);
                }
                // decision 493: the sizes the picture encoder in a zip has (one added on its own: above)
                File encDir = StartInput.SHARED.equals(folder) ? dir : find(dir, "part0.bin", 3);
                File enc = new File(encDir != null ? encDir : dir, "enc.bin");
                if (as.isEmpty() && enc.isFile()) {
                    java.util.List<String> es = TurboSizes.of(() -> importCancelled.contains(folder), enc);
                    if (es.isEmpty()) enc.delete();
                    else {
                        JSArray ez = new JSArray();
                        for (String s : es) ez.put(s);
                        r.put("encSizes", ez);
                    }
                }
                // (an encoder that is in place already stays: a Cancel this late came after it)
                if (importCancelled.remove(folder) && !"enc.bin".equals(as)) throw new InterruptedException("cancelled");
                call.resolve(r);
            } catch (Throwable e) { // decision 487: an Error too (out of memory) – on this worker it closed the app
                // what came in is not left half there: a zip's folder goes (the next pick starts clean), a file goes
                boolean stopped = importCancelled.remove(folder);
                try {
                    File dir = ModelStorePlugin.inDir(getContext(), folder);
                    // decision 494: of an encoder only what came in goes – never the model it was added to (606: nor the
                    // encoder that was there before)
                    if (coming[0] != null) coming[0].delete();
                    if (!"enc.bin".equals(as) && (stopped || as.isEmpty())) deleteTree(dir);
                } catch (Exception ignored) {
                }
                call.reject(stopped ? "cancelled" : "Could not import it: " + e.getMessage());
            }
        }, "local-dream-import").start();
    }

    private long copy(InputStream in, OutputStream out, String folder, long total, long done) throws Exception {
        byte[] buf = new byte[1 << 20];
        long told = done;
        int n;
        while ((n = in.read(buf)) > 0) {
            if (importCancelled.contains(folder)) throw new InterruptedException("cancelled");
            out.write(buf, 0, n);
            done += n;
            if (done - told >= 32L << 20) {
                told = done;
                JSObject p = new JSObject();
                p.put("folder", folder);
                p.put("done", done);
                p.put("total", total);
                notifyListeners("importProgress", p);
            }
        }
        return done;
    }

    /**
     * A zip's files, each into the folder by its own name (folders inside are flattened, as local-dream does: a name
     * never carries a path out of the folder); dot files and __MACOSX left out. → bytes written
     */
    private long unzipFlat(ContentResolver cr, Uri uri, File dir, String folder, long total) throws Exception {
        long done = 0;
        try (InputStream raw = cr.openInputStream(uri)) {
            if (raw == null) throw new Exception("could not open the file");
            try (ZipInputStream z = new ZipInputStream(new java.io.BufferedInputStream(raw, 1 << 20))) {
                ZipEntry e;
                while ((e = z.getNextEntry()) != null) {
                    if (e.isDirectory()) continue;
                    String full = e.getName().replace('\\', '/');
                    if (full.startsWith("__MACOSX/") || full.contains("/__MACOSX/")) continue;
                    String n = full.substring(full.lastIndexOf('/') + 1);
                    if (n.isEmpty() || n.startsWith(".") || !n.matches("[A-Za-z0-9._ -]{1,160}")) continue;
                    try (OutputStream o = new FileOutputStream(new File(dir, n))) {
                        done = copy(z, o, folder, total, done);
                    }
                }
            }
        }
        if (done == 0) throw new Exception("the zip had no files in it");
        return done;
    }

    private static long folderBytes(File dir) {
        long n = 0;
        File[] fs = dir.listFiles();
        if (fs != null) for (File f : fs) n += f.isDirectory() ? folderBytes(f) : f.length();
        return n;
    }

    /** The known files in an unpacked model (and its size patches), to tell what it is. */
    private static JSArray known(File dir) {
        JSArray a = new JSArray();
        for (String k : KNOWN) if (new File(dir, k).exists()) a.put(k);
        File[] kids = dir.listFiles();
        if (kids != null) for (File f : kids) if (f.getName().matches("[0-9]{3,4}(x[0-9]{3,4})?\\.patch")) a.put(f.getName());
        return a;
    }

    /** A file picked for an import that is not wanted after all (a LoRA taken off the list). */
    @PluginMethod
    public void dropImportFile(PluginCall call) {
        try {
            String as = call.getString("as", "");
            if (!as.matches("lora-[0-9]{1,2}\\.safetensors")) throw new IllegalArgumentException("bad file name");
            new File(ModelStorePlugin.inDir(getContext(), call.getString("folder", "")), as).delete();
            call.resolve();
        } catch (Throwable e) { // decision 487: an Error too (out of memory) – on this worker it closed the app
            call.reject(e.getMessage());
        }
    }

    /**
     * Converts the picked SD 1.5 checkpoint (model.safetensors) for the CPU/GPU build, as local-dream's app does: its
     * small base files (assets/cvtbase, from local-dream), CLIP skip 1 or 2, and LoRAs baked in with their weights:
     * { folder, clipSkip, loras: [{ as: "lora-<n>.safetensors", weight }] }. Each line it prints: "convertProgress"
     * { folder, line }. → {} when done (the checkpoint and LoRAs are then deleted; the model is ~1.2 GB).
     */
    @PluginMethod
    public void convert(PluginCall call) {
        final String folder = call.getString("folder", "");
        final int clipSkip = call.getInt("clipSkip", 1) == 2 ? 2 : 1;
        final JSArray loras = call.getArray("loras", new JSArray());
        convertCancelled = false; // here, not on the worker: a Cancel pressed while it waits or sets up counts
        worker.execute(() -> {
            Process p = null;
            List<File[]> renamed = new ArrayList<>(); // LoRAs renamed for the converter: back if it does not finish
            boolean ok = false;
            try {
                File dir = ModelStorePlugin.inDir(getContext(), folder);
                if (!new File(dir, "model.safetensors").isFile()) throw new IllegalStateException("the model file is not there – pick it again");
                // every LoRA is there before anything is touched
                for (int i = 0; i < loras.length(); i++) {
                    String as = loras.getJSONObject(i).optString("as");
                    if (!as.matches("lora-[0-9]{1,2}\\.safetensors")) throw new IllegalArgumentException("bad LoRA file");
                    if (!new File(dir, as).isFile()) throw new IllegalStateException("a LoRA file is missing – take it off and add it again");
                }
                stopServer(); // the conversion takes a few GB: the engine goes first
                stopUpscaler();
                if (convertCancelled) throw new InterruptedException("cancelled");
                String[] base = getContext().getAssets().list("cvtbase");
                if (base == null || base.length < 6) throw new IllegalStateException("this build of the app is missing the converter's base files");
                for (String f : base) {
                    try (InputStream in = getContext().getAssets().open("cvtbase/" + f); OutputStream o = new FileOutputStream(new File(dir, f))) {
                        byte[] buf = new byte[1 << 16];
                        int n;
                        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
                    }
                }
                java.nio.file.Files.copy(new File(dir, "clip_skip_" + clipSkip + ".mnn").toPath(), new File(dir, "clip_v2.mnn").toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                // the LoRAs in the order chosen: lora.1, lora.2… with their weights, as the converter reads them
                File[] old = dir.listFiles((d, n) -> n.matches("lora\\.[0-9]+\\.(safetensors|weight)"));
                if (old != null) for (File f : old) f.delete();
                for (int i = 0; i < loras.length(); i++) {
                    JSONObject l = loras.getJSONObject(i);
                    File src = new File(dir, l.optString("as"));
                    File dst = new File(dir, "lora." + (i + 1) + ".safetensors");
                    if (!src.renameTo(dst)) throw new IllegalStateException("could not set up the LoRAs");
                    renamed.add(new File[] { src, dst });
                    double w = Math.max(-2, Math.min(2, l.optDouble("weight", 1)));
                    java.nio.file.Files.write(new File(dir, "lora." + (i + 1) + ".weight").toPath(), String.valueOf((float) w).getBytes(StandardCharsets.UTF_8));
                }
                new File(dir, "finished").delete();
                List<String> cmd = new ArrayList<>();
                String nativeDir = getContext().getApplicationInfo().nativeLibraryDir;
                cmd.add(exe().getAbsolutePath());
                cmd.add("--convert");
                cmd.add(dir.getAbsolutePath());
                if (clipSkip == 2) cmd.add("--clip_skip_2");
                ProcessBuilder pb = new ProcessBuilder(cmd).directory(new File(nativeDir)).redirectErrorStream(true);
                pb.environment().put("LD_LIBRARY_PATH", nativeDir + ":/system/lib64:/vendor/lib64:/vendor/lib64/egl");
                pb.environment().put("DSP_LIBRARY_PATH", nativeDir);
                if (convertCancelled) throw new InterruptedException("cancelled");
                p = pb.start();
                converting = p;
                if (convertCancelled) p.destroy(); // a Cancel in between
                StringBuilder tail = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                    String line;
                    noteLog("── converting " + folder + " ──");
                    while ((line = r.readLine()) != null) {
                        tail.append(line).append('\n');
                        if (tail.length() > 4000) tail.delete(0, tail.length() - 4000);
                        noteLog("[convert] " + line);
                        JSObject ev = new JSObject();
                        ev.put("folder", folder);
                        ev.put("line", line.length() > 300 ? line.substring(0, 300) : line);
                        notifyListeners("convertProgress", ev);
                    }
                }
                int code = p.waitFor();
                if (convertCancelled) throw new InterruptedException("cancelled");
                if (!new File(dir, "finished").exists()) {
                    String t = tail.toString().trim();
                    throw new IllegalStateException("the conversion did not finish (exit " + code + ") – it takes an SD 1.5 checkpoint" + (t.isEmpty() ? "" : ": " + (t.length() > 300 ? t.substring(t.length() - 300) : t)));
                }
                new File(dir, "model.safetensors").delete();
                new File(dir, "clip_skip_1.mnn").delete();
                new File(dir, "clip_skip_2.mnn").delete();
                File[] used = dir.listFiles((d, n) -> n.matches("lora[.-][0-9]+\\.(safetensors|weight)"));
                if (used != null) for (File f : used) f.delete();
                JSObject r = new JSObject();
                r.put("files", known(dir));
                r.put("bytes", folderBytes(dir));
                ok = true;
                call.resolve(r);
            } catch (InterruptedException e) {
                call.reject("cancelled");
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "the conversion failed" : e.getMessage());
            } finally {
                converting = null;
                if (p != null) p.destroy();
                // not finished: the LoRAs get their names back, so Convert can be tried again with them
                if (!ok) for (File[] f : renamed) f[1].renameTo(f[0]);
            }
        });
    }

    private volatile Process converting;
    private volatile boolean convertCancelled;

    // ---- embeddings ----

    /** Where the engine looks for embeddings: "embeddings" two folders above a model's folder (next to "models"). */
    private File embeddingsDir() {
        return new File(ModelStorePlugin.dir(getContext()).getParentFile(), "embeddings");
    }

    /**
     * A model unpacked a folder or two deeper (a zip with a folder inside) looks for embeddings elsewhere: a copy of the
     * user's embeddings there, kept the same (they are small). Only an "embeddings" folder inside the models folder.
     */
    private void syncEmbeddings(File modelDir) {
        try {
            File want = new File(modelDir.getParentFile().getParentFile(), "embeddings");
            File mine = embeddingsDir();
            if (want.getCanonicalPath().equals(mine.getCanonicalPath())) return;
            if (!want.getCanonicalPath().startsWith(ModelStorePlugin.dir(getContext()).getCanonicalPath() + File.separator)) return;
            File[] have = mine.listFiles((d, n) -> n.endsWith(".safetensors"));
            if ((have == null || have.length == 0) && !want.exists()) return;
            want.mkdirs();
            java.util.Set<String> names = new java.util.HashSet<>();
            if (have != null) for (File f : have) {
                names.add(f.getName());
                File t = new File(want, f.getName());
                if (!t.exists() || t.length() != f.length()) java.nio.file.Files.copy(f.toPath(), t.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
            File[] there = want.listFiles((d, n) -> n.endsWith(".safetensors"));
            if (there != null) for (File f : there) if (!names.contains(f.getName())) f.delete();
        } catch (Exception ignored) {
        }
    }

    /** The user's embeddings. → { embeddings: [{ name, bytes }] } */
    @PluginMethod
    public void embeddings(PluginCall call) {
        JSArray a = new JSArray();
        File[] fs = embeddingsDir().listFiles((d, n) -> n.endsWith(".safetensors"));
        if (fs != null) {
            java.util.Arrays.sort(fs, (x, y) -> x.getName().compareToIgnoreCase(y.getName()));
            for (File f : fs) {
                JSObject o = new JSObject();
                o.put("name", f.getName());
                o.put("bytes", f.length());
                a.put(o);
            }
        }
        JSObject r = new JSObject();
        r.put("embeddings", a);
        call.resolve(r);
    }

    /** The user picks an embedding (.safetensors) to add. → { name } or {} when nothing was picked */
    @PluginMethod
    public void addEmbedding(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(call, i, "onEmbeddingPicked");
    }

    @ActivityCallback
    private void onEmbeddingPicked(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        final Uri uri = result.getData().getData();
        new Thread(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                long[] total = { -1 };
                String name = displayName(cr, uri, total);
                if (!name.toLowerCase(java.util.Locale.ROOT).endsWith(".safetensors")) throw new Exception("an embedding is a .safetensors file (this is " + name + ")");
                if (total[0] > 64L << 20) throw new Exception("this is too big for an embedding");
                String base = name.substring(0, name.length() - ".safetensors".length()).replaceAll("[^A-Za-z0-9_-]", "_");
                if (base.isEmpty() || base.length() > 80) throw new Exception("give the file a shorter name");
                File dir = embeddingsDir();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("no room for it");
                File out = new File(dir, base + ".safetensors");
                File tmp = new File(dir, "." + base + ".part"); // not read by the engine until it is whole
                try (InputStream in = cr.openInputStream(uri); OutputStream o = new FileOutputStream(tmp)) {
                    if (in == null) throw new Exception("could not open the file");
                    byte[] buf = new byte[1 << 16];
                    int n;
                    long done = 0;
                    while ((n = in.read(buf)) > 0) {
                        o.write(buf, 0, n);
                        if ((done += n) > 64L << 20) throw new Exception("this is too big for an embedding");
                    }
                } catch (Exception e) {
                    tmp.delete();
                    throw e;
                }
                if (!tmp.renameTo(out)) {
                    out.delete();
                    if (!tmp.renameTo(out)) {
                        tmp.delete();
                        throw new Exception("could not save it");
                    }
                }
                worker.execute(this::stopServer); // the engine reads them when it starts – after a picture being made
                JSObject r = new JSObject();
                r.put("name", out.getName());
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Could not add it: " + e.getMessage());
            }
        }, "local-dream-embedding").start();
    }

    @PluginMethod
    public void removeEmbedding(PluginCall call) {
        String name = call.getString("name", "");
        if (!name.matches("[A-Za-z0-9_-]{1,80}\\.safetensors")) {
            call.reject("bad name");
            return;
        }
        new File(embeddingsDir(), name).delete();
        worker.execute(this::stopServer); // after a picture being made, never under it
        call.resolve();
    }

    // ---------- 4× upscaling (decision 310) ----------
    // local-dream's upscalers are built for Qualcomm's NPU only: a small engine of their own ("--upscaler_mode", no
    // image model), on a port of its own, so the image model in memory is not let go to make a picture sharper
    private static final int UP_PORT = 18082;
    private Process upServer;

    private void stopUpscaler() {
        Process p = upServer;
        upServer = null;
        if (p == null) return;
        try {
            p.destroy();
            if (!p.waitFor(5, TimeUnit.SECONDS)) p.destroyForcibly();
        } catch (Exception ignored) {
        }
    }

    private boolean upHealthy() {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + UP_PORT + "/health").openConnection();
            c.setConnectTimeout(1000);
            c.setReadTimeout(2000);
            int code = c.getResponseCode();
            c.disconnect();
            return code == 200;
        } catch (Exception e) {
            return false;
        }
    }

    private void startUpscaler() throws Exception {
        if (upServer != null && upServer.isAlive() && upHealthy()) return;
        stopUpscaler();
        File rt = runtime();
        if (rt == null) throw new IllegalStateException("this build has no NPU runtime for the upscalers");
        List<String> cmd = new ArrayList<>();
        cmd.add(exe().getAbsolutePath());
        cmd.add("--upscaler_mode");
        cmd.add("--lib_dir");
        cmd.add(rt.getAbsolutePath());
        cmd.add("--port");
        cmd.add(String.valueOf(UP_PORT));
        ProcessBuilder pb = qnnProcess(cmd, rt, false);
        upServer = pb.start();
        final Process p = upServer;
        final StringBuilder out = new StringBuilder();
        new Thread(() -> {
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                String line;
                while ((line = r.readLine()) != null) {
                    synchronized (out) {
                        out.append(line).append('\n');
                        if (out.length() > 4000) out.delete(0, out.length() - 3000);
                    }
                    noteLog("[upscaler] " + line);
                }
            } catch (Throwable ignored) { // decision 487: an Error too – on its own thread it closed the app
            }
        }, "local-dream-upscaler-log").start();
        long until = System.currentTimeMillis() + 30000;
        while (System.currentTimeMillis() < until) {
            if (!p.isAlive()) {
                String t;
                synchronized (out) {
                    t = out.toString().trim();
                }
                throw new IllegalStateException("the upscaler stopped while starting (exit " + p.exitValue() + "): " + (t.length() > 300 ? t.substring(t.length() - 300) : t));
            }
            if (upHealthy()) return;
            if (cancelled) break;
            Thread.sleep(300);
        }
        stopUpscaler();
        throw new IllegalStateException(cancelled ? "cancelled" : "the upscaler did not start in 30 seconds");
    }

    @PluginMethod
    public void upscale(PluginCall call) {
        final String name = call.getString("upscaler", "");
        final String png = call.getString("png", "");
        // a Stop left over from an earlier picture must not turn this one's failure into "cancelled" (decision 310 review);
        // forgotten when asked, so a Stop while it waits for the worker still counts
        cancelled = closed;
        worker.execute(() -> {
            try {
                File model = ModelStorePlugin.inDir(getContext(), name);
                if (name.isEmpty() || model == null || !model.isFile()) throw new IllegalStateException("the upscaler is not downloaded");
                byte[] in = Base64.decode(png, Base64.DEFAULT);
                Bitmap bm = android.graphics.BitmapFactory.decodeByteArray(in, 0, in.length);
                if (bm == null) throw new IllegalStateException("not a picture it can read");
                int w = bm.getWidth(), h = bm.getHeight();
                // 4× of a big picture would not fit in memory (and is not what this is for): pictures made here
                if (w > 1024 || h > 1024) {
                    bm.recycle();
                    throw new IllegalStateException("the picture is " + w + "×" + h + " – the upscaler takes pictures up to 1024 pixels a side");
                }
                int[] px = new int[w * h];
                bm.getPixels(px, 0, w, 0, 0, w, h);
                bm.recycle();
                byte[] rgb = new byte[w * h * 3];
                for (int i = 0; i < px.length; i++) {
                    rgb[i * 3] = (byte) (px[i] >> 16);
                    rgb[i * 3 + 1] = (byte) (px[i] >> 8);
                    rgb[i * 3 + 2] = (byte) px[i];
                }
                JSObject res;
                // SDXL and the DiT models hold several GB on the NPU: let go before the upscaler starts beside them
                String held = serverModel == null ? "" : serverModel;
                int colon = held.indexOf(':');
                if (turbo.running() || held.startsWith("sdxl:") || held.startsWith("sdxlmnn:") || held.startsWith("anima:") || (colon > 0 && isDit(held.substring(0, colon)))) stopServer(); // (decision 316 review: Qwen Image, Krea too)
                try {
                    res = upscaleOnce(model, rgb, w, h);
                } catch (Exception first) {
                    // local-dream runs its upscaler on a screen of its own, never beside an image model on the NPU: when
                    // both cannot be on the NPU at once, the image model is let go and the upscaler tried once more
                    if (cancelled || (server == null && !turbo.running())) throw first;
                    stopServer();
                    stopUpscaler();
                    res = upscaleOnce(model, rgb, w, h);
                }
                call.resolve(res);
            } catch (Throwable e) { // decision 487: an Error too (out of memory) – on this worker it closed the app
                call.reject(cancelled ? "cancelled" : failWords(e));
            }
        });
    }

    private JSObject upscaleOnce(File model, byte[] rgb, int w, int h) throws Exception {
        HttpURLConnection c = null;
        try {
            startUpscaler();
            if (cancelled) throw new IllegalStateException("cancelled");
            c = (HttpURLConnection) new URL("http://127.0.0.1:" + UP_PORT + "/upscale").openConnection();
            active = c;
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/octet-stream");
            c.setRequestProperty("X-Image-Width", String.valueOf(w));
            c.setRequestProperty("X-Image-Height", String.valueOf(h));
            c.setRequestProperty("X-Upscaler-Path", model.getAbsolutePath());
            c.setConnectTimeout(10000);
            c.setReadTimeout(300000);
            c.setFixedLengthStreamingMode(rgb.length);
            try (OutputStream o = c.getOutputStream()) {
                o.write(rgb);
            }
            int code = c.getResponseCode();
            if (code != 200) {
                String msg = "";
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getErrorStream(), StandardCharsets.UTF_8))) {
                    StringBuilder b = new StringBuilder();
                    String line;
                    while ((line = r.readLine()) != null) b.append(line);
                    msg = new JSONObject(b.toString()).optJSONObject("error") != null ? new JSONObject(b.toString()).getJSONObject("error").optString("message") : b.toString();
                } catch (Exception ignored) {
                }
                throw new IllegalStateException("the upscaler answered " + code + (msg.isEmpty() ? "" : ": " + msg));
            }
            ByteArrayOutputStream jpg = new ByteArrayOutputStream();
            try (java.io.InputStream r = c.getInputStream()) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = r.read(buf)) > 0) jpg.write(buf, 0, n);
            }
            JSObject res = new JSObject();
            res.put("jpg", Base64.encodeToString(jpg.toByteArray(), Base64.NO_WRAP));
            res.put("width", c.getHeaderFieldInt("X-Output-Width", w * 4));
            res.put("height", c.getHeaderFieldInt("X-Output-Height", h * 4));
            res.put("ms", c.getHeaderFieldInt("X-Duration-Ms", 0));
            return res;
        } finally {
            active = null;
            if (c != null) c.disconnect();
        }
    }

    // ---------- Anima Turbo (decision 324) ----------

    private File turboExe() {
        return new File(getContext().getApplicationInfo().nativeLibraryDir, "libanima_engine.so");
    }

    /** The samplers Anima Turbo's own engine has (decision 362); anything else is Euler. */
    static final java.util.Set<String> TURBO_SAMPLERS = new java.util.HashSet<>(java.util.Arrays.asList("euler", "euler_a", "dpm", "er_sde", "res_multistep"));

    /** Anima Turbo's request: 8 steps is what it is made for (1–50 taken); its sampler; a look every `stride` steps. */
/** Decision 542: local-dream's change, 0.1–0.95, or up to 1 for an editing model or a masked part. */
    static double denoiseFor(Double asked, boolean edits, boolean masked) {
        double n = asked == null || asked.isNaN() || asked.isInfinite() ? 0.6 : asked;
        return Math.max(0.1, Math.min(edits || masked ? 1.0 : 0.95, n));
    }

        static JSONObject turboRequest(String prompt, int w, int h, int steps, long seed, String scheduler, boolean preview, int stride) throws Exception {
        JSONObject j = new JSONObject();
        j.put("prompt", prompt);
        j.put("width", w);
        j.put("height", h);
        j.put("steps", Math.max(1, Math.min(50, steps)));
        j.put("seed", seed);
        j.put("sampler", TURBO_SAMPLERS.contains(scheduler) ? scheduler : "euler");
        j.put("previewEvery", preview ? (stride > 0 ? stride : 2) : 0);
        return j;
    }

    /** Decision 541: the noise schedules Anima Turbo's engine has (anima/schedule.h); anything else is its own "simple". */
    static final java.util.Set<String> TURBO_SCHEDULES = new java.util.HashSet<>(java.util.Arrays.asList("simple", "normal", "sgm_uniform", "karras", "exponential", "beta"));

    /** The schedule into a request – only a known one, and only when it is not the engine's own. */
    static JSONObject withSchedule(JSONObject j, String schedule) throws Exception {
        if (schedule != null && TURBO_SCHEDULES.contains(schedule) && !"simple".equals(schedule)) j.put("schedule", schedule);
        return j;
    }

    /**
     * Decision 365: CFG for Anima Turbo, 1 to 12 (anything else 1). Above 1 the engine also draws with what to leave out
     * (its own default when that is empty), so each step takes about twice as long.
     */
    static JSONObject withCfg(JSONObject req, Double cfg, String negative) throws Exception {
        return withCfg(req, cfg, negative, null);
    }

    /**
     * Decision 372: CFG on the first cfgSteps steps only (the rest drawn once, so they take half as long); 0, none, or as
     * many as the steps or more: all of them. Only sent with CFG above 1.
     */
    static JSONObject withCfg(JSONObject req, Double cfg, String negative, Integer cfgSteps) throws Exception {
        double c = cfg == null || cfg.isNaN() || cfg.isInfinite() ? 1 : Math.max(1, Math.min(12, cfg));
        req.put("cfg", c);
        if (c > 1) req.put("negative", negative == null ? "" : negative.length() > 4000 ? negative.substring(0, 4000) : negative);
        int steps = req.optInt("steps", 0);
        if (c > 1 && cfgSteps != null && cfgSteps > 0 && cfgSteps < steps) req.put("cfgSteps", (int) cfgSteps);
        return req;
    }

    private static final String[] TURBO_FILES = { "part0.bin", "part1.bin", "part2.bin", "part3.bin", "text.bin", "dec.bin", "qwen_embed_q8.raw", "t5_embed_f16.raw", "qwen_tokenizer.json", "t5_tokenizer.json" };

    // ---------- LoRAs for Anima Turbo (decision 369) ----------

    /** Where LoRA files are kept: a folder of the models folder, one file each, by a plain name. */
    private File loraDir() {
        return ModelStorePlugin.inDir(getContext(), "anima-loras");
    }

    /** A LoRA's file name: a plain name ending in .safetensors (as loraFileName in src/loras.js makes it). */
    static boolean loraName(String n) {
        return n != null && n.matches("[A-Za-z0-9._-]{1,100}\\.safetensors") && !n.startsWith(".");
    }

    private static JSArray jsArray(java.util.List<String> l) {
        JSArray a = new JSArray();
        for (String x : l) a.put(x);
        return a;
    }

    private static JSObject loraEntry(File f) {
        LoraInfo i = LoraInfo.read(f);
        JSObject o = new JSObject();
        o.put("file", f.getName());
        o.put("bytes", f.length());
        o.put("layers", i.layers);
        o.put("rank", i.rank);
        o.put("format", i.format);
        if (i.why.isEmpty()) o.put("blocks", i.blocks());
        o.put("mtime", f.lastModified()); // decision 482: its hash is kept by size and date
        if (!i.why.isEmpty()) o.put("why", i.why);
        if (!i.triggers.isEmpty()) o.put("triggers", jsArray(i.triggers));
        if (!i.tags.isEmpty()) o.put("tags", jsArray(i.tags));
        return o;
    }

    /** The LoRA files on this phone: [{ file, bytes, layers, rank, format, why? }]. */
    @PluginMethod
    public void listLoras(PluginCall call) {
        JSArray a = new JSArray();
        File[] fs = loraDir().listFiles();
        if (fs != null) {
            java.util.Arrays.sort(fs, (x, y) -> x.getName().compareToIgnoreCase(y.getName()));
            for (File f : fs) {
                // a copy the app was closed during: not a LoRA, and never finished
                // (a download's .part is left alone: it may be running, or be resumed – decision 509)
                if (!loraImporting && f.isFile() && f.getName().endsWith(IMPORTING)) f.delete();
                else if (f.isFile() && loraName(f.getName())) a.put(loraEntry(f));
            }
        }
        JSObject r = new JSObject();
        r.put("loras", a);
        call.resolve(r);
    }

    /**
     * The SHA-256 of a LoRA file, the whole of it (decision 482: what Civitai finds a file by): { file } →
     * { sha256, bytes, mtime }. On a thread of its own – a 300 MB file takes a few seconds.
     */
    @PluginMethod
    public void hashLora(PluginCall call) {
        String n = call.getString("file", "");
        if (!loraName(n)) {
            call.reject("bad file name");
            return;
        }
        File f = new File(loraDir(), n);
        if (!f.isFile()) {
            call.reject("No such LoRA on this phone: " + n);
            return;
        }
        new Thread(() -> {
            try {
                JSObject r = new JSObject();
                r.put("bytes", f.length());
                r.put("mtime", f.lastModified());
                r.put("sha256", ModelStorePlugin.hashOf(f, new java.util.concurrent.atomic.AtomicBoolean(false)));
                call.resolve(r);
            } catch (Throwable e) { // decision 487: an Error too (out of memory) – on this worker it closed the app
                call.reject(e.getMessage() == null ? "Could not read the file" : e.getMessage());
            }
        }, "lora-hash").start();
    }

    /** Deletes one: { file }. */
    @PluginMethod
    public void deleteLora(PluginCall call) {
        String n = call.getString("file", "");
        if (!loraName(n)) {
            call.reject("bad file name");
            return;
        }
        new File(loraDir(), n).delete();
        call.resolve();
    }

    /**
     * The user picks a .safetensors, copied in as { as } (a plain name the app made from the file's own). Progress:
     * "importProgress" { folder: "anima-loras", done, total }. Cancel: cancelImport { folder: "anima-loras" }.
     * → the entry as listLoras gives it, or {} when nothing was picked. A file Anima Turbo cannot use is not kept.
     */
    private volatile boolean loraImporting;

    @PluginMethod
    public void importLora(PluginCall call) {
        if (loraImporting) {
            call.reject("a LoRA is being added already");
            return;
        }
        importCancelled.remove("anima-loras");
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(call, i, "onLoraPicked");
    }

    @ActivityCallback
    private void onLoraPicked(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        final Uri uri = result.getData().getData();
        loraImporting = true;
        new Thread(() -> {
            File part = null;
            try {
                ContentResolver cr = getContext().getContentResolver();
                long[] total = { -1 };
                String name = displayName(cr, uri, total);
                if (!name.toLowerCase(java.util.Locale.ROOT).endsWith(".safetensors")) throw new Exception("pick a .safetensors file (this is " + name + ")");
                File dir = loraDir();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("no room in the models folder");
                File out = loraTarget(dir, loraFileNameOf(name), total[0]);
                // decision 509: a name of its own – a download's "<name>.safetensors.part" is not ours to delete (listing
                // the folder deleted every such file, a Civitai download still running among them)
                part = new File(dir, "." + out.getName() + IMPORTING);
                long done;
                try (InputStream in = cr.openInputStream(uri)) {
                    if (in == null) throw new Exception("could not open the file");
                    // the header first: a file that is not a LoRA for Anima is refused before gigabytes are copied
                    byte[] head;
                    try {
                        head = LoraInfo.head(in, total[0]);
                    } catch (java.io.IOException e) {
                        throw new Exception("it is not a .safetensors file");
                    }
                    LoraInfo first = LoraInfo.ofHead(head);
                    if (!first.why.isEmpty()) throw new Exception(first.why);
                    try (OutputStream o = new FileOutputStream(part)) {
                        o.write(head);
                        done = copy(in, o, "anima-loras", total[0], head.length);
                    }
                }
                if (total[0] > 0 && done != total[0]) throw new Exception("only " + done + " of " + total[0] + " bytes could be read");
                LoraInfo info = LoraInfo.read(part);
                if (!info.why.isEmpty()) throw new Exception(info.why);
                if (importCancelled.remove("anima-loras")) throw new InterruptedException("cancelled");
                if (out.exists()) out.delete();
                if (!part.renameTo(out)) throw new Exception("could not keep the file");
                JSObject r = loraEntry(out);
                r.put("name", name);
                call.resolve(r);
            } catch (Throwable e) {
                boolean stopped = importCancelled.remove("anima-loras");
                if (part != null) part.delete();
                call.reject(stopped ? "cancelled" : "Could not add it: " + (e instanceof OutOfMemoryError ? "too big to read" : e.getMessage()));
            } finally {
                loraImporting = false;
            }
        }, "anima-lora-import").start();
    }

    /**
     * Where a picked LoRA is kept: its plain name, or, when another file already has that name (two names made plain
     * alike), the same with _2, _3 … – so a pick saved with a picture keeps meaning the same weights. A file of the same
     * name and size is taken for the same LoRA picked again, and replaced.
     */
    static File loraTarget(File dir, String as, long size) {
        File f = new File(dir, as);
        String stem = as.substring(0, as.length() - ".safetensors".length());
        for (int k = 2; f.exists() && !(size > 0 && f.length() == size) && k < 1000; k++) f = new File(dir, stem + "_" + k + ".safetensors");
        return f;
    }

    /** "My LoRA (v2).safetensors" → "My_LoRA_v2_.safetensors": the name kept on the phone. */
    static String loraFileNameOf(String display) {
        String base = display.substring(0, display.length() - ".safetensors".length()).replaceAll("[^A-Za-z0-9._-]+", "_").replaceAll("^[._]+", "");
        if (base.isEmpty()) base = "lora";
        if (base.length() > 80) base = base.substring(0, 80);
        return base + ".safetensors";
    }

    /**
     * The LoRAs a picture uses, as the engine takes them: [{ file, strength }] → [{ path, strength }] of files in the
     * LoRA folder, at most 4, strength −2..2 (0: left out).
     */
    static JSONArray turboLoras(File dir, JSONArray picks) throws Exception {
        JSONArray out = new JSONArray();
        if (picks == null) return out;
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; i < picks.length(); i++) {
            JSONObject p = picks.optJSONObject(i);
            if (p == null) continue;
            String f = p.optString("file", "");
            if (!loraName(f)) throw new IllegalArgumentException("a LoRA with a bad file name");
            double st = p.optDouble("strength", 1);
            if (Double.isNaN(st) || Double.isInfinite(st)) st = 1;
            st = Math.max(-2, Math.min(2, st));
            if (st == 0 || !seen.add(f)) continue;
            File file = new File(dir, f);
            if (!file.isFile()) throw new IllegalStateException("the LoRA " + f + " is not on this phone any more");
            if (out.length() >= 4) throw new IllegalArgumentException("at most 4 LoRAs at once");
            JSONObject o = new JSONObject();
            o.put("path", file.getAbsolutePath());
            o.put("strength", st);
            out.put(o);
        }
        return out;
    }

    /** The Anima Turbo engine started for this model unless it runs for it already (decision 439: also from start()). */
    private AnimaTurbo.Events startTurbo(String name, String id) throws Exception {
        File dir = modelDir(name, "part0.bin");
        if (dir == null) throw new IllegalStateException("the model is not completely downloaded");
        for (String f : TURBO_FILES)
            // the engine also takes the Qwen word table in fp16 (a build of one's own may have that one)
            if (!new File(dir, f).exists() && !("qwen_embed_q8.raw".equals(f) && new File(dir, "qwen_embed_f16.raw").exists())) throw new IllegalStateException("the model is not completely downloaded (" + f + " is missing)");
        File rt = runtime();
        if (rt == null) throw new IllegalStateException("this build has no NPU runtime for this model");
        if (!turboExe().exists()) throw new IllegalStateException("this build has no Anima Turbo engine");
        // local-dream's engine and the upscaler go first: two models on the NPU at once is more than a phone has
        stopLocalDream();
        stopUpscaler();
        List<String> cmd = new ArrayList<>();
        cmd.add(turboExe().getAbsolutePath());
        cmd.add("--models");
        cmd.add(dir.getAbsolutePath());
        cmd.add("--runtime");
        cmd.add(rt.getAbsolutePath());
        // decision 372: prompts read and LoRA slots filled are kept here for next time (Android may clear it)
        cmd.add("--cache");
        cmd.add(new File(getContext().getCacheDir(), "anima-cache").getAbsolutePath());
        // the prompt reader kept loaded beside the drawing model: a 16 GB phone, or a smaller one with the room
        // free now (decision 346); not after Android closed the app for memory mid-picture while it was kept
        String key = "animaturbo:" + name;
        boolean starting = !key.equals(turbo.model());
        if (starting) {
            File drawing = keptTextDrawing();
            if (drawing.exists()) {
                if (endedForMemory(drawing)) keepTextEnded();
                drawing.delete();
            }
            turbo.stop(); // the other Turbo model's memory is free before the memory free is read
            long need = 0;
            for (String f : new String[] { "text.bin", "part0.bin", "part1.bin", "part2.bin", "part3.bin", "dec.bin", "qwen_embed_q8.raw", "qwen_embed_f16.raw" }) need += new File(dir, f).length();
            turboKeepsText = AnimaTurbo.keepText(totalRam(), availRam(), need, keepTextOff().exists());
            if (turboKeepsText) cmd.add("--keep-text");
        }
        AnimaTurbo.Events ev = new AnimaTurbo.Events() {
            @Override
            public void progress(int step, int total, String jpeg) {
                DreamState.step(getContext(), "drawing", step, total, availRam()); // decision 487
                JSObject p = new JSObject();
                p.put("id", id);
                p.put("step", step);
                p.put("total", total);
                if (jpeg != null) p.put("preview", jpeg);
                notifyListeners("progress", p);
            }

            @Override
            public void log(String line) {
                noteLog(line);
            }
        };
        if (starting) engineStarts(key);
        if (starting) noteLog("── " + new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date()) + " starting " + key + (turboKeepsText ? " (keeping the prompt reader loaded)" : "") + " ──");
        // started though it seemed to run (it ended just now): without the reader kept, as cmd says
        if (turbo.ensure(qnnProcess(cmd, rt, true), key, 180000, () -> cancelled, ev) && !starting) turboKeepsText = false;
        return ev;
    }

    private void generateTurbo(PluginCall call, String id, String name) {
        final String prompt = call.getString("prompt", "");
        final int w = call.getInt("width", 512), h = call.getInt("height", 512);
        final int steps = call.getInt("steps", 8);
        final Long asked = Args.whole(call, "seed");
        final String scheduler = call.getString("scheduler", "euler");
        final String schedule = call.getString("schedule", "simple"); // decision 541
        final boolean preview = Boolean.TRUE.equals(call.getBoolean("preview", false));
        final int stride = call.getInt("stride", 0);
        final Double cfg = call.getDouble("cfg");
        final String negative = call.getString("negative", "");
        final Integer cfgSteps = call.getInt("cfgSteps"); // decision 372
        // decision 359: a guide picture (its layout and pose followed), the guide reader's file and how strongly
        final String guideFile = call.getString("guideFile", "");
        final String guideImage = guideFile.isEmpty() ? "" : call.getString("image", "");
        // decision 493: else the picture is a start picture (through the model's picture encoder), with a mask maybe
        final String startImage = guideFile.isEmpty() ? call.getString("image", "") : "";
        final String startMask = startImage.isEmpty() ? "" : call.getString("mask", "");
        final double change = StartInput.change(call.getDouble("denoise"));
        final double guideStrength = GuideInput.strength(call.getDouble("guide"));
        // decision 369: LoRAs through the size's slot graph
        final JSONArray loraPicks = call.getData().optJSONArray("loras");
        cancelled = closed;
        worker.execute(() -> {
            File guideRaw = new File(getContext().getCacheDir(), "anima-turbo-guide.raw");
            File startRaw = new File(getContext().getCacheDir(), "anima-turbo-start.raw");
            File maskRaw = new File(getContext().getCacheDir(), "anima-turbo-mask.raw");
            try {
                if (prompt.trim().isEmpty()) throw new IllegalArgumentException("Anima Turbo needs a prompt");
                File guideReader = null;
                if (!guideImage.isEmpty()) {
                    guideReader = guideFile.matches("[a-z0-9-]{1,60}\\.bin") ? ModelStorePlugin.inDir(getContext(), guideFile) : null;
                    if (guideReader == null || !guideReader.isFile()) throw new IllegalStateException("the guide reader is not on this phone");
                    java.nio.file.Files.write(guideRaw.toPath(), GuideInput.grey(pixelsAt(guideImage, w, h, "the guide picture")));
                }
                // decision 493: the start picture and its mask, at the picture's size, for the model's own encoder
                File encoder = null;
                if (!startImage.isEmpty()) {
                    // decision 495: its own (from its zip), else the one all Anima Turbo models share
                    encoder = StartInput.encoderFor(modelDir(name, "part0.bin"), ModelStorePlugin.inDir(getContext(), StartInput.SHARED), ModelStorePlugin.inDir(getContext(), StartInput.DOWNLOADED));
                    if (encoder == null) throw new IllegalStateException("no picture encoder (enc.bin) is on this phone, so Anima Turbo cannot start from a picture – get it on an Anima Turbo model's card in the image models");
                    java.nio.file.Files.write(startRaw.toPath(), StartInput.rgb(pixelsAt(startImage, w, h, "the start picture")));
                    if (!startMask.isEmpty()) {
                        int[] m = pixelsAt(startMask, w, h, "the mask");
                        if (!StartInput.paints(m)) throw new IllegalArgumentException("the mask paints nothing to redraw");
                        java.nio.file.Files.write(maskRaw.toPath(), StartInput.mask(m));
                    }
                }
                final JSONArray loras = turboLoras(loraDir(), loraPicks);
                DreamState.begin(getContext(), name, "animaturbo", w, h, loras.length(), "starting", availRam(), totalRam()); // decision 487
                AnimaTurbo.Events ev = startTurbo(name, id);
                DreamState.step(getContext(), "drawing", 0, 0, availRam());
                long seed = asked != null && asked >= 0 ? Math.min(asked, 2147483647L) : (long) (Math.random() * 2147483647L);
                // marked while a picture is drawn with the reader kept: an app that ends meanwhile (Android closing it
                // for memory) is found on the next start, and the reader is not kept from then on
                if (turboKeepsText) java.nio.file.Files.write(keptTextDrawing().toPath(), String.valueOf(android.os.Process.myPid()).getBytes(StandardCharsets.UTF_8));
                JSONObject res;
                try {
                    JSONObject req = withSchedule(withCfg(turboRequest(prompt, w, h, steps, seed, scheduler, preview, stride), cfg, negative, cfgSteps), schedule);
                    if (guideReader != null) GuideInput.add(req, guideRaw.getAbsolutePath(), guideReader.getAbsolutePath(), guideStrength);
                    if (encoder != null) StartInput.add(req, startRaw.getAbsolutePath(), encoder.getAbsolutePath(), change, startMask.isEmpty() ? null : maskRaw.getAbsolutePath());
                    if (loras.length() > 0) req.put("loras", loras);
                    AnimaTurbo.withSwap(req, swapOnePiece);
                    res = turbo.generate(req, getContext().getCacheDir(), () -> cancelled, ev);
                } catch (IllegalStateException e) {
                    // the engine itself was killed (the low-memory killer) while it kept the reader: the same
                    if (turboKeepsText && !cancelled && !turbo.running() && turbo.lastEndKilled()) keepTextEnded();
                    throw e;
                } finally {
                    keptTextDrawing().delete();
                }
                JSObject r = new JSObject();
                r.put("png", res.getString("png"));
                r.put("width", res.getInt("width"));
                r.put("height", res.getInt("height"));
                r.put("seed", seed);
                r.put("ms", res.optLong("ms"));
                // where the time went (decision 346): the prompt, loading the drawing model, the steps, the decoder
                JSObject parts = new JSObject();
                for (String k : new String[] { "msText", "msLoad", "msDraw", "msDecode" }) parts.put(k, res.optLong(k));
                if (res.has("msNpu")) parts.put("msNpu", res.optLong("msNpu")); // decision 372: of msDraw, the NPU's own
                r.put("parts", parts);
                r.put("backend", "npu");
                if (res.optBoolean("cut")) r.put("promptCut", true);
                if (guideReader != null) r.put("guided", guideStrength);
                if (encoder != null) r.put("started", change);
                if (loras.length() > 0) r.put("lora", res.optString("lora", ""));
                call.resolve(r);
            } catch (InterruptedException e) {
                call.reject("cancelled");
            } catch (Throwable e) { // decision 487: an Error too (out of memory) – on this worker it closed the app
                call.reject(cancelled ? "cancelled" : failWords(e));
            } finally {
                guideRaw.delete();
                startRaw.delete();
                maskRaw.delete();
                DreamState.step(getContext(), turbo.running() ? "loaded" : "ended", 0, 0, 0); // decision 487: between pictures
            }
        });
    }

    /** A picture sent as base64 PNG/JPEG, at w × h (the app cuts it to the shape first), as ARGB pixels. */
    private static int[] pixelsAt(String b64, int w, int h, String what) {
        byte[] png = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
        android.graphics.Bitmap bm = android.graphics.BitmapFactory.decodeByteArray(png, 0, png.length);
        if (bm == null) throw new IllegalArgumentException(what + " could not be read");
        if (bm.getWidth() != w || bm.getHeight() != h) {
            android.graphics.Bitmap s = android.graphics.Bitmap.createScaledBitmap(bm, w, h, true);
            if (s != bm) bm.recycle();
            bm = s;
        }
        int[] px = new int[w * h];
        bm.getPixels(px, 0, w, 0, 0, w, h);
        bm.recycle();
        return px;
    }

    private void generateOnce(PluginCall call, String id, String kind, String name, String npuName, String npuSkip, JSONObject body, boolean mayRetry) {
        {
            HttpURLConnection c = null;
            String backend = "";
            // where the time went (decision 354): the engine's start, the request, the first and last step heard, the end
            long t0 = android.os.SystemClock.elapsedRealtime();
            long up = t0, sent = t0, tFirst = 0, tLast = 0;
            int firstStep = 0, lastStep = 0;
            // local-dream's own pipeline (all but the DiT models, and not UltraFix's tiles): its events followed (decision 355)
            StepTimes.Track track = isDit(kind) || body.optBoolean("ultrafix") ? null : new StepTimes.Track();
            try {
                // decision 487: what the engine does, for the next start if the app ends meanwhile
                DreamState.begin(getContext(), npuName.isEmpty() ? name : npuName, kind, body.optInt("width"), body.optInt("height"), 0, "starting", availRam(), totalRam());
                backend = startServer(kind, name, npuName, body.getInt("width"), body.getInt("height"));
                DreamState.step(getContext(), "drawing", 0, 0, availRam());
                up = android.os.SystemClock.elapsedRealtime();
                if (body.has("image") && "cpu".equals(backend)) {
                    File d = modelDir(name, "unet.mnn");
                    if (d == null || !new File(d, "vae_encoder.mnn").exists()) throw new IllegalStateException("this image model's download has no picture encoder, so it cannot start from a picture");
                }
                if ("npu".equals(backend)) body.remove("use_opencl");
                // an SD 1.5 model the NPU refused falls back to the CPU build, which makes up to 512 a side
                if ("cpu".equals(backend) && (body.getInt("width") > 512 || body.getInt("height") > 512)) {
                    double k = 512.0 / Math.max(body.getInt("width"), body.getInt("height"));
                    body.put("width", Math.max(128, (int) (body.getInt("width") * k) / 64 * 64));
                    body.put("height", Math.max(128, (int) (body.getInt("height") * k) / 64 * 64));
                }
                c = (HttpURLConnection) new URL("http://127.0.0.1:" + PORT + "/generate").openConnection();
                active = c;
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setRequestProperty("Accept", "text/event-stream");
                c.setConnectTimeout(10000);
                c.setReadTimeout(0);
                try (OutputStream o = c.getOutputStream()) {
                    o.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                sent = android.os.SystemClock.elapsedRealtime();
                if (c.getResponseCode() != 200) {
                    // the engine says why it refused a request (HTTP 400 with {"error": {"message"}}): shown, not just the code
                    String why = "";
                    try (java.io.InputStream es = c.getErrorStream()) {
                        if (es != null) {
                            ByteArrayOutputStream b = new ByteArrayOutputStream();
                            byte[] buf = new byte[4096];
                            int n;
                            while ((n = es.read(buf)) > 0 && b.size() < 8192) b.write(buf, 0, n);
                            JSONObject j = new JSONObject(b.toString("UTF-8"));
                            Object e = j.opt("error");
                            why = e instanceof JSONObject ? ((JSONObject) e).optString("message") : j.optString("message", String.valueOf(e == null ? "" : e));
                        }
                    } catch (Exception ignored) {
                    }
                    throw new IllegalStateException("the image engine answered " + c.getResponseCode() + (why.isEmpty() ? "" : ": " + why));
                }
                JSONObject done = null;
                JSObject parts = null;
                String type = "";
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = r.readLine()) != null) {
                        if (cancelled) break;
                        line = line.trim();
                        if (line.startsWith("event: ")) {
                            type = line.substring(7).trim();
                            continue;
                        }
                        if (!line.startsWith("data: ")) continue;
                        JSONObject d = new JSONObject(line.substring(6));
                        String t = d.optString("type", type);
                        if ("progress".equals(t)) {
                            int step = d.optInt("step");
                            int[] shown = track != null ? track.heard(step, d.optInt("total_steps"), android.os.SystemClock.elapsedRealtime(), d.has("image")) : new int[] { step, d.optInt("total_steps"), 0 };
                            if (step > 0) {
                                long now = android.os.SystemClock.elapsedRealtime();
                                if (firstStep == 0) {
                                    firstStep = step;
                                    tFirst = now;
                                }
                                lastStep = step;
                                tLast = now;
                            }
                            DreamState.step(getContext(), "drawing", shown[0], shown[1], availRam()); // decision 487
                            JSObject p = new JSObject();
                            p.put("id", id);
                            p.put("step", shown[0]);
                            p.put("total", shown[1]);
                            if (shown[2] == 1) p.put("entering", true); // the step is being drawn, not done (355 review)
                            if (d.has("image")) {
                                // a JPEG look (decision 314): by its format, or by a JPEG's base64 start when the format is not said
                                String im = d.optString("image");
                                if ("jpeg".equals(d.optString("format")) || (d.optString("format").isEmpty() && im.startsWith("/9j/"))) p.put("preview", im);
                            }
                            notifyListeners("progress", p);
                        } else if ("complete".equals(t)) {
                            done = d;
                            long[] steps = track != null ? track.split(t0, up, sent) : null;
                            long[] split = steps != null ? null : StepTimes.split(t0, up, sent, tFirst, firstStep, tLast, lastStep, android.os.SystemClock.elapsedRealtime());
                            if (steps != null) {
                                parts = new JSObject();
                                parts.put("msStart", steps[0]);
                                parts.put("msReady", steps[1]);
                                parts.put("msLoad", steps[2]);
                                parts.put("msDraw", steps[3]);
                                parts.put("msDecode", steps[4]);
                            } else if (split != null) {
                                parts = new JSObject();
                                parts.put("msStart", split[0]);
                                parts.put("msReady", split[1]);
                                parts.put("msDraw", split[2]);
                                parts.put("msDecode", split[3]);
                            }
                        }
                        else if ("error".equals(t)) throw new IllegalStateException(d.optString("message", d.optString("error", "the image engine failed")));
                        type = "";
                    }
                }
                if (cancelled) throw new InterruptedException("cancelled");
                if (done == null) throw new IllegalStateException("the image engine ended without an image" + (server != null && server.isAlive() ? "" : " (it stopped: " + tail() + ")"));
                int w = done.getInt("width");
                int h = done.getInt("height");
                // v3 sends the PNG itself when asked (output_format); otherwise raw pixels, 3 or 4 channels a pixel
                String pngB64;
                String jpgB64 = "";
                if ("jpeg".equals(done.optString("format", "raw"))) {
                    jpgB64 = done.getString("image");
                    pngB64 = "";
                } else if ("png".equals(done.optString("format", "raw"))) pngB64 = done.getString("image");
                else {
                    byte[] raw = Base64.decode(done.getString("image"), Base64.DEFAULT);
                    int ch = done.optInt("channels", 3);
                    if ((ch != 3 && ch != 4) || raw.length != w * h * ch) throw new IllegalStateException("the image engine sent " + raw.length + " bytes for " + w + "×" + h);
                    int[] px = new int[w * h];
                    for (int i = 0; i < px.length; i++) px[i] = 0xFF000000 | ((raw[i * ch] & 0xFF) << 16) | ((raw[i * ch + 1] & 0xFF) << 8) | (raw[i * ch + 2] & 0xFF);
                    Bitmap bm = Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888);
                    ByteArrayOutputStream png = new ByteArrayOutputStream();
                    bm.compress(Bitmap.CompressFormat.PNG, 100, png);
                    bm.recycle();
                    pngB64 = Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP);
                }
                JSObject r = new JSObject();
                if (!jpgB64.isEmpty()) r.put("jpg", jpgB64);
                else r.put("png", pngB64);
                r.put("width", w);
                r.put("height", h);
                r.put("seed", done.optLong("seed", body.optLong("seed")));
                r.put("ms", done.optLong("generation_time_ms", 0));
                if (parts != null) {
                    // after the decoder: the engine's crop and PNG, the picture sent over and read here (decision 355)
                    if (track != null && track.decodedAt() > 0) parts.put("msFinish", android.os.SystemClock.elapsedRealtime() - track.decodedAt());
                    r.put("parts", parts);
                }
                r.put("backend", backend);
                if (!npuName.isEmpty() && !"npu".equals(backend)) r.put("npuError", npuError);
                else if (!npuSkip.isEmpty()) r.put("npuSkipped", npuSkip);
                call.resolve(r);
            } catch (InterruptedException e) {
                call.reject("cancelled");
            } catch (Throwable e) { // decision 487: an Error too (out of memory) – on this worker it closed the app
                if (c != null) c.disconnect();
                c = null;
                // the engine died with the GPU on (OpenCL on an old Adreno or a Mali): once more on the CPU, and the
                // CPU from then on – Off Grid's build never asks for the GPU, so this path is the less tried one
                boolean died = server == null || !server.isAlive();
                if (!cancelled && mayRetry && "sd15".equals(kind) && "cpu".equals(backend) && body.optBoolean("use_opencl") && died) {
                    openclBroken = true;
                    try {
                        body.put("use_opencl", false);
                    } catch (Exception ignored) {
                    }
                    stopServer();
                    generateOnce(call, id, kind, name, npuName, npuSkip, body, false);
                    return;
                }
                call.reject(cancelled ? "cancelled" : failWords(e));
            } finally {
                active = null;
                if (c != null) c.disconnect();
                DreamState.step(getContext(), server != null && server.isAlive() ? "loaded" : "ended", 0, 0, 0); // decision 487
            }
        }
    }
}
