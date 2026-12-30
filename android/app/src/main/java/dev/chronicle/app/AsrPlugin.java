package dev.chronicle.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.provider.OpenableColumns;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.ai.edge.litertlm.Backend;
import com.google.ai.edge.litertlm.Content;
import com.google.ai.edge.litertlm.Contents;
import com.google.ai.edge.litertlm.Conversation;
import com.google.ai.edge.litertlm.ConversationConfig;
import com.google.ai.edge.litertlm.Engine;
import com.google.ai.edge.litertlm.EngineConfig;
import com.google.ai.edge.litertlm.Message;
import com.google.ai.edge.litertlm.SamplerConfig;
import com.google.ai.edge.litertlm.ThinkingConfig;

import androidx.activity.result.ActivityResult;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Speech to text on the phone (decision 421): an audio file (or a video's sound) → its text, with Qwen3-ASR through
 * llama.cpp (asr_engine.cpp). Android's own decoders read the file (mp3, m4a/aac, ogg/opus, wav, flac, amr, a video's
 * soundtrack); llama.cpp's resampler makes it 16 kHz mono, written to the app's cache and mapped by the engine, which
 * transcribes it in pieces of about half a minute. Nothing leaves the phone.
 *
 * A model in LiteRT-LM's format (decision 424, runtime "litert") runs through LiteRT-LM instead, on the CPU or the GPU:
 * the same decoding, cutting, volume, silence and repeat rules (asr_jni.cpp), each piece of at most 30 seconds handed
 * to it as a 16-bit wav in a new conversation (its template has no system turn, so words to expect cannot reach it).
 * A LiteRT graph built for the Snapdragon 8 Elite's NPU (decision 426, runtime "litert-npu": model.tflite and
 * vocab.json) runs in libasr_npu.so, a process of its own – runNpu().
 *
 * JS: pick() → { uri, name, size, mime, seconds } or {} · info({ source }) · transcribe({ id, source, folder, language,
 * kind, words, runtime: "llama" | "litert" | "litert-npu", backend: "cpu" | "gpu" (LiteRT-LM) | "npu" (llama.cpp) }) with events "asrProgress" { id, stage: "decoding"
 * | "loading" | "transcribing", done, total } (seconds) and "asrPiece" { id, start, end, language, text } → { pieces,
 * seconds, ms, cancelled, engine, backend, fallback? } · cancel({ id }).
 */
@CapacitorPlugin(name = "Asr")
public class AsrPlugin extends Plugin {
    static native long nativeResamplerInit(int rateIn);

    static native void nativeResamplerFree(long h);

    static native float[] nativeResample(long h, float[] in, int n);

    // where (decision 484): 0 CPU · 1 all on the NPU · 2 hearing on the GPU, text on the CPU · 3 hearing on the NPU, text on the CPU
    static native String nativeTranscribe(String model, String mmproj, String pcmPath, String language, String kind, String words, int threads, int where, double fromS, Object callback);

    /** A new run: a Stop from here on counts, also while the model loads (decision 565). Then look whether it was stopped before. */
    static native void nativeBegin();

    static native void nativeCancel();

    static native double[] nativePlan(String pcmPath, int pieceS, String kind);

    static native boolean nativeSilent(float[] pcm, String kind);

    static native byte[][] nativeAnswer(byte[] raw, String kind, String language);

    /** LiteRT-LM's pieces: at most 30 seconds a message (the model's audio window), so cut at about 24 (the last up to 1.25×). */
    static final int LITERT_PIECE_S = 24;
    /** The NPU build's pieces (decision 426): its graph takes exactly 5 seconds, so cut at about 4 (the last up to 5). */
    static final int NPU_PIECE_S = 4;
    static final int NPU_WINDOW = 5 * 16000;

    private static boolean libLoaded = false;
    private static String libError = "";
    private final ExecutorService worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), new ThreadPoolExecutor.DiscardPolicy()); // asked for after the end: dropped (decision 722)
    private volatile boolean closed = false; // the page is gone: what waited is not begun
    private final Set<String> cancelled = ConcurrentHashMap.newKeySet();
    private volatile String activeId = "";
    private final Object convLock = new Object();
    private Conversation liveConv = null; // the LiteRT-LM piece being written, for cancel()
    private volatile Process npuProc = null; // the NPU engine's process, for cancel()

    private synchronized boolean ensureLib() {
        if (libLoaded) return true;
        libError = loadLib(getContext(), getContext().getFilesDir());
        libLoaded = libError.isEmpty();
        return libLoaded;
    }

    /** The engine's library and the CPU backends for this chip (once per process, whoever asks first): "" or why not. */
    static synchronized String loadLib(android.content.Context c, File state) {
        try {
            System.loadLibrary("chronicle_llama");
            // the GPU's compiled kernels kept between loads, as for the chat models (decision 562: speech did not say where,
            // and llama.cpp's own place is one an app cannot write)
            try {
                android.system.Os.setenv("GGML_OPENCL_KERNEL_CACHE_DIR", new File(c.getCacheDir(), "cl-kernels").getAbsolutePath(), true);
            } catch (Exception ignored) {
            }
            LlamaPlugin.nativeInit(c.getApplicationInfo().nativeLibraryDir, state.getAbsolutePath());
            return "";
        } catch (Throwable e) {
            return String.valueOf(e.getMessage());
        }
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "audio/*", "video/*" });
        startActivityForResult(call, i, "onPicked");
    }

    @ActivityCallback
    private void onPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject()); // cancelled
            return;
        }
        Uri uri = result.getData().getData();
        try {
            // kept readable after a restart, so a transcription can be run again from the history (when the provider allows)
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {
        }
        worker.execute(() -> {
            try {
                call.resolve(describe(uri.toString()));
            } catch (Exception e) {
                call.reject("Could not read the file: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void info(PluginCall call) {
        String source = call.getString("source", "");
        new Thread(() -> {
            try {
                call.resolve(describe(source));
            } catch (Exception e) {
                call.reject("Could not read the file: " + e.getMessage());
            }
        }).start();
    }

    /** Its name, size, type and length (seconds; -1 when the file does not say). */
    private JSObject describe(String source) throws Exception {
        JSObject r = new JSObject();
        r.put("uri", source);
        String name = "audio";
        long size = -1;
        String mime = "";
        if (source.startsWith("content://")) {
            Uri uri = Uri.parse(source);
            ContentResolver cr = getContext().getContentResolver();
            try (android.database.Cursor c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    if (!c.isNull(0)) name = c.getString(0);
                    if (!c.isNull(1)) size = c.getLong(1);
                }
            }
            String t = cr.getType(uri);
            if (t != null) mime = t;
        } else {
            File f = fileOf(source);
            name = f.getName();
            size = f.length();
        }
        double seconds = -1;
        MediaMetadataRetriever mr = new MediaMetadataRetriever();
        try {
            if (source.startsWith("content://")) mr.setDataSource(getContext(), Uri.parse(source));
            else mr.setDataSource(fileOf(source).getAbsolutePath());
            String d = mr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (d != null) seconds = Long.parseLong(d) / 1000.0;
            if (mime.isEmpty()) {
                String m = mr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE);
                if (m != null) mime = m;
            }
        } catch (Exception ignored) {
        } finally {
            try {
                mr.release();
            } catch (Exception ignored) {
            }
        }
        r.put("name", name);
        r.put("size", size);
        r.put("mime", mime);
        r.put("seconds", seconds);
        return r;
    }

    /** A file path the app was given: an existing, readable file (no folder, nothing made up). */
    private static File fileOf(String path) throws Exception {
        File f = new File(path).getCanonicalFile();
        if (!f.isFile() || !f.canRead()) throw new Exception("no such file: " + path);
        return f;
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        cancelled.add(id);
        if (id.equals(activeId)) stopNow();
        call.resolve();
    }

    @PluginMethod
    public void transcribe(PluginCall call) {
        String id = call.getString("id", "");
        String source = call.getString("source", "");
        String folder = call.getString("folder", "");
        String language = call.getString("language", "");
        // what the recording is (talk, soft, song) and names or terms to expect – decision 423
        String kind = call.getString("kind", "talk");
        String words = call.getString("words", "");
        // which engine runs the model (decision 424) and, for LiteRT-LM, where
        String rt = call.getString("runtime", "llama");
        String runtime = "litert".equals(rt) || "litert-npu".equals(rt) ? rt : "llama";
        // LiteRT-LM: the CPU or the GPU; llama.cpp: the CPU or the Snapdragon NPU (decision 425, experimental)
        String asked = call.getString("backend", "cpu");
        // a LiteRT graph built for the 8 Elite's NPU runs there only (decision 426)
        String backend = "litert-npu".equals(runtime) ? "npu" : "litert".equals(runtime) ? ("gpu".equals(asked) ? "gpu" : "cpu") : ("npu".equals(asked) || "gpu-hear".equals(asked) || "npu-hear".equals(asked) ? asked : "cpu");
        if (words.length() > 300) words = words.substring(0, 300);
        if (id.isEmpty() || source.isEmpty()) {
            call.reject("Nothing to transcribe");
            return;
        }
        final String w = words;
        worker.execute(() -> run(call, id, source, folder, language, kind, w, runtime, backend));
    }

    private void progress(String id, String stage, double done, double total) {
        JSObject e = new JSObject();
        e.put("id", id);
        e.put("stage", stage);
        e.put("done", done);
        e.put("total", total);
        notifyListeners("asrProgress", e);
    }

    /** What the engine calls with each piece. */
    public class Pieces {
        final String id;

        Pieces(String id) {
            this.id = id;
        }

        public void onPiece(double start, double end, byte[] language, byte[] text) {
            JSObject e = new JSObject();
            e.put("id", id);
            e.put("start", start);
            e.put("end", end);
            e.put("language", new String(language, StandardCharsets.UTF_8));
            e.put("text", new String(text, StandardCharsets.UTF_8));
            notifyListeners("asrPiece", e);
        }
    }

    private void stopNow() {
        if (libLoaded) nativeCancel();
        HearRun h = hearRun;
        if (h != null) h.cancel();
        Process p = npuProc;
        if (p != null) p.destroyForcibly();
        synchronized (convLock) {
            if (liveConv != null) {
                try {
                    liveConv.cancelProcess();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private void run(PluginCall call, String id, String source, String folder, String language, String kind, String words, String runtime, String backend) {
        activeId = id;
        // a recording decoded for a run the app did not live to end (230 MB an hour of sound; one run at a time) – decision 565
        File[] left = getContext().getCacheDir().listFiles((dir, n) -> n.startsWith("asr-") && (n.endsWith(".f32") || n.endsWith(".wav")));
        if (left != null) for (File f : left) f.delete();
        File pcm = new File(getContext().getCacheDir(), "asr-" + Math.abs(id.hashCode()) + ".f32");
        try {
            if (cancelled.remove(id) || closed) {
                call.resolve(new JSObject().put("cancelled", true));
                return;
            }
            if (!ensureLib()) throw new Exception("the on-device engine is not in this build (" + libError + ")");
            File dir = ModelStorePlugin.inDir(getContext(), folder);
            boolean litert = "litert".equals(runtime), npuBuild = "litert-npu".equals(runtime);
            File model = new File(dir, npuBuild ? "model.tflite" : litert ? "model.litertlm" : "model.gguf");
            File mmproj = new File(dir, npuBuild ? "vocab.json" : "mmproj.gguf");
            if (!model.isFile() || (!litert && !mmproj.isFile())) throw new Exception("the speech model is not downloaded (Models › 📴 Local › Speech)");
            long readFrom = System.currentTimeMillis();
            double seconds = decode(id, source, pcm);
            long readMs = System.currentTimeMillis() - readFrom;
            if (cancelled.remove(id)) {
                call.resolve(new JSObject().put("cancelled", true).put("seconds", seconds));
                return;
            }
            nativeBegin();
            if (cancelled.contains(id)) { // between the look above and now
                call.resolve(new JSObject().put("cancelled", true).put("seconds", seconds));
                return;
            }
            progress(id, "loading", 0, seconds);
            int threads = Math.max(2, LlamaPlugin.fastCores());
            if (litert) {
                call.resolve(runLitert(id, model, pcm, seconds, language, kind, backend, threads).put("readMs", readMs));
                return;
            }
            if (npuBuild) {
                call.resolve(runNpu(id, model, mmproj, pcm, seconds, language, kind).put("readMs", readMs));
                return;
            }
            if ("gpu-hear".equals(backend)) {
                call.resolve(runHear(id, folder, model, mmproj, pcm, language, kind, words, threads).put("readMs", readMs));
                return;
            }
            LlamaPlugin.noteSpeech(getContext(), folder, backend.startsWith("npu") ? "npu" : "cpu"); // decision 562
            if ("npu".equals(backend) || "npu-hear".equals(backend)) LlamaPlugin.applyNpuMath(getContext(), ""); // the chat's choice (decision 429)
            int whereCode = "npu".equals(backend) ? 1 : "npu-hear".equals(backend) ? 3 : 0;
            String out = nativeTranscribe(model.getAbsolutePath(), mmproj.getAbsolutePath(), pcm.getAbsolutePath(), language, kind, words, threads, whereCode, 0, new Pieces(id));
            call.resolve(answer(out).put("readMs", readMs));
        } catch (Throwable e) {
            // decision 471: an Error too (LiteRT-LM's LinkageError, OutOfMemoryError) – the call was left unanswered, and the
            // page kept waiting with Start hidden until the app restarted
            call.reject(String.valueOf(e.getMessage()));
        } finally {
            LlamaPlugin.speechDone(getContext());
            pcm.delete();
            cancelled.remove(id);
            activeId = "";
        }
    }

    /** The engine's answer as the page gets it; its error thrown. */
    private static JSObject answer(String out) throws Exception {
            JSONObject j = new JSONObject(out);
            if (j.has("error")) throw new Exception(j.getString("error"));
            // where it ran, as the engine says: "cpu", "npu (HTP0)", or "cpu (why the NPU was not used)"
            String where = j.optString("backend", "cpu");
            JSObject r = JSObject.fromJSONObject(j);
            r.put("engine", "llama.cpp");
            // decision 484: "cpu+gpu (hearing on …)" / "cpu+npu (…)": the text on the CPU, the audio heard there
            r.put("backend", where.startsWith("npu") ? "npu" : where.startsWith("cpu+gpu") ? "gpu-hear" : where.startsWith("cpu+npu") ? "npu-hear" : "cpu");
            if (where.startsWith("cpu+")) r.put("device", where.substring(where.indexOf('(') + 1, where.length() - 1));
            if (where.startsWith("cpu (")) r.put("fallback", where.substring(5, where.length() - 1));
            return r;
    }

    // ---------- heard on the GPU, in a process of its own (decision 562) ----------

    /** No piece and no answer for this long: the GPU hangs. The first run compiles its programs, which takes a while. */
    static final long HEAR_STALL_MS = 180000;
    private volatile HearRun hearRun = null;

    /** One recording in HearService's process: its messages, and whether that process ended. */
    private class HearRun implements android.content.ServiceConnection {
        final java.util.concurrent.LinkedBlockingQueue<android.os.Message> got = new java.util.concurrent.LinkedBlockingQueue<>();
        final android.os.HandlerThread thread = new android.os.HandlerThread("hear-replies");
        final android.os.Messenger back;
        final android.os.Bundle start;
        volatile android.os.Messenger to = null;
        volatile long cancelledAt = 0;

        HearRun(android.os.Bundle start) {
            this.start = start;
            thread.start();
            back = new android.os.Messenger(new android.os.Handler(thread.getLooper()) {
                @Override
                public void handleMessage(android.os.Message m) {
                    got.add(android.os.Message.obtain(m));
                }
            });
        }

        @Override
        public void onServiceConnected(android.content.ComponentName n, android.os.IBinder b) {
            if (to != null) return; // Android started the process again after it ended: this run is over
            to = new android.os.Messenger(b);
            android.os.Message m = android.os.Message.obtain(null, HearService.START);
            m.setData(start);
            m.replyTo = back;
            try {
                to.send(m);
                if (cancelledAt > 0) HearService.send(to, HearService.CANCEL, new android.os.Bundle()); // stopped before it was there
            } catch (android.os.RemoteException e) {
                ended();
            }
        }

        @Override
        public void onServiceDisconnected(android.content.ComponentName n) {
            ended();
        }

        /** After the messages it sent before it ended, which come through the same thread. */
        void ended() {
            new android.os.Handler(thread.getLooper()).post(() -> got.add(android.os.Message.obtain(null, 0)));
        }

        void cancel() {
            cancelledAt = System.currentTimeMillis();
            android.os.Messenger t = to;
            if (t != null) HearService.send(t, HearService.CANCEL, new android.os.Bundle());
        }
    }

    /** The audio heard on the GPU; when that process ends or hangs, the CPU goes on from the pieces already written. */
    private JSObject runHear(String id, String folder, File model, File mmproj, File pcm, String language, String kind, String words, int threads) throws Exception {
        final long t0 = System.currentTimeMillis();
        File state = HearService.stateDir(getContext());
        new File(state, "llama-abort").delete();
        new File(state, "llama-last-error").delete();
        android.os.Bundle b = new android.os.Bundle();
        b.putString("model", model.getAbsolutePath());
        b.putString("mmproj", mmproj.getAbsolutePath());
        b.putString("pcm", pcm.getAbsolutePath());
        b.putString("language", language);
        b.putString("kind", kind);
        b.putString("words", words);
        b.putInt("threads", threads);
        final double[] written = {0}; // up to where the GPU's run wrote: the CPU starts there (decision 565)
        final Pieces pieces = new Pieces(id);
        final HearRun run = new HearRun(b);
        String out = null, why = "";
        int pid = 0;
        hearRun = run;
        boolean bound = false;
        try {
            // (its own thread for the answers: this one waits here)
            bound = getContext().bindService(new Intent(getContext(), HearService.class), run, android.content.Context.BIND_AUTO_CREATE | android.content.Context.BIND_IMPORTANT);
            if (!bound) why = "its process could not be started";
            long last = System.currentTimeMillis();
            while (bound && out == null && why.isEmpty()) {
                if (cancelled.contains(id) && run.cancelledAt == 0) run.cancel(); // stopped before this run was there to be told
                android.os.Message m = got(run);
                long now = System.currentTimeMillis();
                if (m == null) {
                    if (run.cancelledAt > 0 && now - run.cancelledAt > 10000) out = "{\"cancelled\":true}"; // hung: it is ended below
                    else if (now - last > HEAR_STALL_MS) why = "it did not answer for " + HEAR_STALL_MS / 60000 + " minutes";
                    if ((out != null || !why.isEmpty()) && pid > 0) android.os.Process.killProcess(pid);
                    continue;
                }
                last = now;
                android.os.Bundle d = m.peekData();
                if (m.what == HearService.READY) pid = d.getInt("pid");
                else if (m.what == HearService.PIECE) {
                    written[0] = d.getDouble("end");
                    pieces.onPiece(d.getDouble("start"), d.getDouble("end"), d.getByteArray("language"), d.getByteArray("text"));
                } else if (m.what == HearService.DONE) out = d.getString("out", "{}");
                else why = "its process closed"; // 0: the connection dropped
            }
        } finally {
            hearRun = null;
            if (bound) getContext().unbindService(run);
            run.thread.quitSafely();
        }
        if (out != null) return answer(out);
        if (run.cancelledAt > 0) return answer("{\"cancelled\":true}");
        String abort = small(new File(state, "llama-abort"));
        String said = GpuExit.lastWords(abort, small(new File(state, "llama-last-error")));
        LlamaPlugin.addEnded(getContext(), new JSONObject().put("pid", pid).put("model", folder).put("where", "gpu").put("phase", "hearing").put("since", t0).put("said", said).put("aborted", !abort.trim().isEmpty()));
        nativeBegin();
        if (cancelled.contains(id)) return answer("{\"cancelled\":true}");
        LlamaPlugin.noteSpeech(getContext(), folder, "cpu");
        String cpu = nativeTranscribe(model.getAbsolutePath(), mmproj.getAbsolutePath(), pcm.getAbsolutePath(), language, kind, words, threads, 0, written[0], pieces);
        JSObject r = answer(cpu);
        r.put("seconds", written[0] + r.optDouble("seconds", 0));
        r.put("ms", System.currentTimeMillis() - t0);
        String note = "the GPU part failed – " + why + (said.isEmpty() ? "" : "; llama.cpp said: " + said);
        r.put("fallback", note);
        // decision 563: where it was, from Android's record of the crash (kept by now: the CPU ran in between)
        String trace = PhonePlugin.nativeCrash(getContext(), pid);
        r.put("gpuFailed", trace.isEmpty() ? note : note + "\n" + trace);
        return r;
    }

    private static android.os.Message got(HearRun run) throws InterruptedException {
        return run.got.poll(1, java.util.concurrent.TimeUnit.SECONDS);
    }

    private static String small(File f) {
        try {
            return f.exists() && f.length() < 8192 ? new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : "";
        } catch (Exception e) {
            return "";
        }
    }

    private static Engine startEngine(EngineConfig cfg) {
        Engine e = new Engine(cfg);
        try {
            e.initialize();
            return e;
        } catch (RuntimeException | LinkageError x) {
            try {
                e.close();
            } catch (Exception ignored) {
            }
            throw x;
        }
    }

    /** The recording through LiteRT-LM, piece by piece (decision 424). The GPU when asked and it starts, else the CPU. */
    private JSObject runLitert(String id, File model, File pcm, double seconds, String language, String kind, String backend, int threads) throws Exception {
        long t0 = System.currentTimeMillis();
        double[] plan = nativePlan(pcm.getAbsolutePath(), LITERT_PIECE_S, kind);
        if (plan == null || plan.length < 2) throw new Exception("could not read the decoded sound");
        float gain = (float) plan[0];
        File cache = new File(getContext().getCacheDir(), "litertlm");
        cache.mkdirs();
        File wav = new File(getContext().getCacheDir(), "asr-" + Math.abs(id.hashCode()) + ".wav");
        String used = "cpu";
        Engine engine = null;
        // the audio encoder runs on the CPU only (the model card: the GPU delegate rejects it); the text part where asked
        if ("gpu".equals(backend)) {
            try {
                engine = startEngine(new EngineConfig(model.getAbsolutePath(), new Backend.GPU(), null, new Backend.CPU(threads, null), 1024, null, cache.getAbsolutePath()));
                used = "gpu";
            } catch (RuntimeException | LinkageError x) {
                engine = null;
            }
        }
        if (engine == null) engine = startEngine(new EngineConfig(model.getAbsolutePath(), new Backend.CPU(threads, null), null, new Backend.CPU(threads, null), 1024, null, cache.getAbsolutePath()));
        int pieces = 0;
        boolean stopped = false;
        try (RandomAccessFile raf = new RandomAccessFile(pcm, "r"); FileChannel ch = raf.getChannel()) {
            long from = 0;
            for (int i = 1; i < plan.length; i++) {
                long to = (long) plan[i];
                if (cancelled.contains(id)) {
                    stopped = true;
                    break;
                }
                float[] piece = readPiece(ch, from, to, gain);
                Pieces out = new Pieces(id);
                byte[][] said = { language.getBytes(StandardCharsets.UTF_8), new byte[0] };
                if (piece.length > 0 && !nativeSilent(piece, kind)) {
                    writeWav(wav, piece);
                    String raw = ask(engine, wav, language, piece.length / 16000.0);
                    if (raw == null) {
                        stopped = true;
                        break;
                    }
                    byte[][] r = nativeAnswer(raw.getBytes(StandardCharsets.UTF_8), kind, language);
                    if (r != null) said = r;
                }
                out.onPiece(from / 16000.0, to / 16000.0, said[0], said[1]);
                pieces++;
                from = to;
            }
        } finally {
            wav.delete();
            try {
                engine.close();
            } catch (Exception ignored) {
            }
        }
        JSObject r = new JSObject();
        r.put("pieces", pieces);
        r.put("seconds", seconds);
        r.put("ms", System.currentTimeMillis() - t0);
        r.put("cancelled", stopped);
        r.put("engine", "LiteRT-LM");
        r.put("backend", used);
        if ("gpu".equals(backend) && !"gpu".equals(used)) r.put("fallback", "the GPU could not start it");
        return r;
    }

    /**
     * The recording on the NPU through LiteRT (decision 426): litert-community's Qwen3-ASR 0.6B graph built for the
     * Snapdragon 8 Elite, run by libasr_npu.so as a process of its own (a crash on the NPU ends it, not the app) with
     * Qualcomm's runtime 2.52 (the image engines keep 2.51). The same cutting, volume, silence and repeat rules as the others;
     * its graph takes 5 seconds at a time, so the pieces are short. No CPU fallback: the graph is the NPU's only.
     */
    private volatile long npuStart; // when the NPU run began: its Android log lines are the ones after it
    private JSObject runNpu(String id, File model, File vocab, File pcm, double seconds, String language, String kind) throws Exception {
        long t0 = System.currentTimeMillis();
        npuStart = t0;
        double[] plan = nativePlan(pcm.getAbsolutePath(), NPU_PIECE_S, kind);
        if (plan == null || plan.length < 2) throw new Exception("could not read the decoded sound");
        float gain = (float) plan[0];
        // QAIRT 2.52's runtime, which LiteRT's dispatch needs (decision 456) – not the image engines' 2.51
        File rt = LocalDreamPlugin.speechRuntime(getContext());
        if (rt == null) throw new Exception("this build has no NPU runtime for speech");
        String libDir = getContext().getApplicationInfo().nativeLibraryDir;
        File exe = new File(libDir, "libasr_npu.so");
        if (!exe.isFile()) throw new Exception("this build has no NPU speech engine");
        // one engine on the NPU at a time: an image engine waiting for its next picture lets it go first
        boolean freed = false;
        try {
            com.getcapacitor.PluginHandle h = getBridge().getPlugin("LocalDream");
            if (h != null && h.getInstance() instanceof LocalDreamPlugin ld) freed = ld.freeNpu(20000);
        } catch (Exception ignored) {
        }
        List<String> cmd = new ArrayList<>(List.of(exe.getAbsolutePath(), "--model", model.getAbsolutePath(), "--vocab", vocab.getAbsolutePath(), "--lib_dir", libDir, "--pcm", pcm.getAbsolutePath(), "--accel", "npu", "--gain", String.valueOf(gain)));
        if (!language.isEmpty()) {
            cmd.add("--lang");
            cmd.add(language);
        }
        File log = new File(getContext().getCacheDir(), "asr-npu.log");
        ProcessBuilder pb = new ProcessBuilder(cmd).directory(new File(libDir)).redirectError(log);
        pb.environment().put("LD_LIBRARY_PATH", rt.getAbsolutePath() + ":" + libDir + ":/system/lib64:/vendor/lib64");
        String dsp = rt.getAbsolutePath() + ";/vendor/dsp/cdsp;/vendor/lib/rfsa/adsp;/dsp";
        pb.environment().put("ADSP_LIBRARY_PATH", dsp);
        pb.environment().put("DSP_LIBRARY_PATH", dsp);
        Process p = pb.start();
        npuProc = p;
        int pieces = 0;
        boolean stopped = false;
        try (java.io.BufferedReader out = new java.io.BufferedReader(new java.io.InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8));
             java.io.Writer in = new java.io.OutputStreamWriter(p.getOutputStream(), StandardCharsets.UTF_8);
             RandomAccessFile raf = new RandomAccessFile(pcm, "r"); FileChannel ch = raf.getChannel()) {
            if (cancelled.contains(id)) p.destroyForcibly();
            JSONObject ready = npuLine(out, log, id);
            if (ready == null) stopped = true;
            long from = 0;
            for (int i = 1; !stopped && i < plan.length; i++) {
                long to = (long) plan[i];
                if (cancelled.contains(id)) {
                    stopped = true;
                    break;
                }
                float[] piece = readPiece(ch, from, to, gain);
                byte[][] said = { language.getBytes(StandardCharsets.UTF_8), new byte[0] };
                if (piece.length > 0 && !nativeSilent(piece, kind)) {
                    StringBuilder text = new StringBuilder();
                    // the plan's pieces fit the graph's 5 seconds; a longer one is asked in 5-second parts
                    for (long a = from; a < to; a += NPU_WINDOW) {
                        in.write(a + " " + Math.min(to, a + NPU_WINDOW) + "\n");
                        in.flush();
                        JSONObject j = npuLine(out, log, id);
                        if (j == null) {
                            stopped = true;
                            break;
                        }
                        byte[][] r = nativeAnswer(unhex(j.optString("hex", "")), kind, language);
                        if (r == null) continue;
                        said[0] = r[0];
                        String t = new String(r[1], StandardCharsets.UTF_8).trim();
                        if (!t.isEmpty()) text.append(text.length() > 0 ? " " : "").append(t);
                    }
                    if (stopped) break;
                    said[1] = text.toString().getBytes(StandardCharsets.UTF_8);
                }
                new Pieces(id).onPiece(from / 16000.0, to / 16000.0, said[0], said[1]);
                pieces++;
                from = to;
            }
        } finally {
            npuProc = null;
            p.destroyForcibly();
        }
        JSObject r = new JSObject();
        r.put("pieces", pieces);
        r.put("seconds", seconds);
        r.put("ms", System.currentTimeMillis() - t0);
        r.put("cancelled", stopped);
        r.put("engine", "LiteRT");
        r.put("backend", "npu");
        if (freed) r.put("freedNpu", true);
        return r;
    }

    /** The NPU engine's next word → null when it was stopped; its error (or the end of its log) when it failed. */
    private JSONObject npuLine(java.io.BufferedReader out, File log, String id) throws Exception {
        String line;
        int at;
        // only the engine's own lines (decision 458): anything another library printed is passed over, also when it
        // came before one of ours on the same line ("0.0ms{…}")
        do {
            line = out.readLine();
            if (line == null) {
                if (cancelled.contains(id)) return null;
                throw new Exception("the NPU speech engine ended: " + logTail(log));
            }
            at = line.indexOf("{\"");
        } while (at < 0);
        JSONObject j = new JSONObject(line.substring(at));
        if (j.has("error")) {
            String more = qualcommSaid(npuStart);
            throw new Exception(j.getString("error") + (more.isEmpty() ? "" : " – Android log: " + more));
        }
        return j;
    }

    /**
     * What Qualcomm's runtime and LiteRT's dispatch wrote to Android's log just now (decision 455): they log there, not
     * to the engine's stderr. An app reads its own log lines without any permission. The last few warnings and errors
     * that name the NPU's parts, one line each; "" when none.
     */
    static String qualcommSaid(long sinceMs) {
        java.util.regex.Pattern ours = java.util.regex.Pattern.compile("(?i)qnn|litert|htp|fastrpc|adsprpc|cdsp|dsp_|dispatch|skel");
        List<String> hits = new ArrayList<>();
        try {
            Process lc = new ProcessBuilder("logcat", "-d", "-T", String.format(java.util.Locale.ROOT, "%d.%03d", sinceMs / 1000, sinceMs % 1000), "-v", "brief").redirectErrorStream(true).start();
            try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(lc.getInputStream(), StandardCharsets.UTF_8))) {
                for (String l; (l = r.readLine()) != null; ) {
                    if (!(l.startsWith("E/") || l.startsWith("W/") || l.startsWith("F/")) || !ours.matcher(l).find()) continue;
                    hits.add(l.length() > 220 ? l.substring(0, 220) + "…" : l);
                }
            }
            lc.waitFor(3, java.util.concurrent.TimeUnit.SECONDS);
            lc.destroy();
        } catch (Exception ignored) {
        }
        return String.join(" | ", hits.subList(Math.max(0, hits.size() - 6), hits.size()));
    }

    static String logTail(File log) {
        try {
            byte[] b = java.nio.file.Files.readAllBytes(log.toPath());
            String s = new String(b, Math.max(0, b.length - 400), Math.min(400, b.length), StandardCharsets.UTF_8).trim();
            return s.isEmpty() ? "no reason given" : s;
        } catch (Exception e) {
            return "no reason given";
        }
    }

    static byte[] unhex(String h) {
        byte[] b = new byte[h.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16);
        return b;
    }

    /** One piece in a conversation of its own → the model's raw answer, or null when cancelled. */
    private String ask(Engine engine, File wav, String language, double secs) throws Exception {
        // greedy, as the model card's sample: the same audio gives the same text
        SamplerConfig sampler = new SamplerConfig(1, 1.0, 0.0, 0);
        int maxOut = (int) Math.min(900, Math.ceil(secs * 12) + 48);
        ConversationConfig cfg = new ConversationConfig(null, Collections.emptyList(), Collections.emptyList(), sampler, false, null, Collections.emptyMap(), null, false, maxOut, new ThinkingConfig(false));
        Conversation conv = engine.createConversation(cfg);
        synchronized (convLock) {
            liveConv = conv;
        }
        try {
            List<Content> items = new ArrayList<>();
            items.add(new Content.AudioFile(wav.getAbsolutePath()));
            // a language asked for: its answer started for it, so it writes only the text, in that language
            if (!language.isEmpty()) items.add(new Content.Text("language " + language + "<asr_text>"));
            Message m;
            try {
                m = conv.sendMessage(Contents.Companion.of(items));
            } catch (RuntimeException x) {
                if (activeId.isEmpty() || cancelled.contains(activeId)) return null;
                throw x;
            }
            if (cancelled.contains(activeId)) return null;
            StringBuilder s = new StringBuilder();
            if (m != null) for (Content c : m.getContents().getContents()) if (c instanceof Content.Text) s.append(((Content.Text) c).getText());
            return s.toString();
        } finally {
            synchronized (convLock) {
                liveConv = null;
            }
            try {
                conv.close();
            } catch (Exception ignored) {
            }
        }
    }

    /** Samples [from, to) of the decoded file, raised by `gain` (clipped to ±1). */
    static float[] readPiece(FileChannel ch, long from, long to, float gain) throws Exception {
        int n = (int) Math.max(0, to - from);
        ByteBuffer b = ByteBuffer.allocate(n * 4).order(ByteOrder.LITTLE_ENDIAN);
        long at = from * 4;
        while (b.hasRemaining()) {
            int r = ch.read(b, at);
            if (r <= 0) break;
            at += r;
        }
        b.flip();
        float[] out = new float[b.remaining() / 4];
        for (int i = 0; i < out.length; i++) out[i] = Math.max(-1f, Math.min(1f, b.getFloat() * gain));
        return out;
    }

    /** 16 kHz mono 16-bit PCM wav, what the model's audio reader takes. */
    static void writeWav(File f, float[] pcm) throws Exception {
        int data = pcm.length * 2;
        ByteBuffer b = ByteBuffer.allocate(44 + data).order(ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(36 + data).put("WAVE".getBytes(StandardCharsets.US_ASCII));
        b.put("fmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1).putShort((short) 1).putInt(16000).putInt(32000).putShort((short) 2).putShort((short) 16);
        b.put("data".getBytes(StandardCharsets.US_ASCII)).putInt(data);
        for (float v : pcm) b.putShort((short) Math.round(Math.max(-1f, Math.min(1f, v)) * 32767f));
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(b.array());
        }
    }

    /** The file's first sound track → 16 kHz mono float samples in `out`; returns its length in seconds. */
    private double decode(String id, String source, File out) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        MediaCodec dec = null;
        long rs = 0;
        long written = 0;
        try (FileOutputStream fos = new FileOutputStream(out); FileChannel ch = fos.getChannel()) {
            if (source.startsWith("content://")) ex.setDataSource(getContext(), Uri.parse(source), null);
            else ex.setDataSource(fileOf(source).getAbsolutePath());
            int track = -1;
            MediaFormat f = null;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat t = ex.getTrackFormat(i);
                String m = t.getString(MediaFormat.KEY_MIME);
                if (m != null && m.startsWith("audio/")) {
                    track = i;
                    f = t;
                    break;
                }
            }
            if (track < 0) throw new Exception("the file has no sound track");
            ex.selectTrack(track);
            double total = f.containsKey(MediaFormat.KEY_DURATION) ? f.getLong(MediaFormat.KEY_DURATION) / 1e6 : -1;
            String mime = f.getString(MediaFormat.KEY_MIME);
            dec = MediaCodec.createDecoderByType(mime);
            dec.configure(f, null, null, 0);
            dec.start();
            int rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE), channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            int enc = android.media.AudioFormat.ENCODING_PCM_16BIT;
            int rsRate = 0;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inDone = false, outDone = false;
            long toldAt = 0;
            ByteBuffer wb = ByteBuffer.allocate(1 << 16).order(ByteOrder.LITTLE_ENDIAN);
            // Feed every free input slot and take every finished output without waiting, and wait only when neither
            // moved (decision 457). Waiting 10 ms for an input slot on each frame, as before, held reading to about
            // two to three times the recording's speed: a decoder ahead of us has no free slot until we take its output.
            while (!outDone) {
                if (cancelled.contains(id)) break;
                boolean moved = false;
                while (!inDone) {
                    int ii = dec.dequeueInputBuffer(0);
                    if (ii < 0) break;
                    moved = true;
                    ByteBuffer b = dec.getInputBuffer(ii);
                    int n = b == null ? -1 : ex.readSampleData(b, 0);
                    if (n < 0) {
                        dec.queueInputBuffer(ii, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        inDone = true;
                    } else {
                        dec.queueInputBuffer(ii, 0, n, ex.getSampleTime(), 0);
                        ex.advance();
                    }
                }
                while (true) {
                    int oi = dec.dequeueOutputBuffer(info, moved ? 0 : 5000);
                    if (oi == MediaCodec.INFO_TRY_AGAIN_LATER) break;
                    moved = true;
                    if (oi == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        MediaFormat of = dec.getOutputFormat();
                        rate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        channels = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        if (of.containsKey(MediaFormat.KEY_PCM_ENCODING)) enc = of.getInteger(MediaFormat.KEY_PCM_ENCODING);
                        continue;
                    }
                    if (oi < 0) continue; // output buffers changed (old Android)
                    ByteBuffer ob = dec.getOutputBuffer(oi);
                    if (ob != null && info.size > 0) {
                        ob.position(info.offset);
                        ob.limit(info.offset + info.size);
                        float[] mono = toMono(ob.slice().order(ByteOrder.nativeOrder()), channels, enc);
                        if (rs == 0 || rsRate != rate) {
                            if (rs != 0) nativeResamplerFree(rs);
                            rs = nativeResamplerInit(rate);
                            rsRate = rate;
                            if (rs == 0) throw new Exception("could not resample audio at " + rate + " Hz");
                        }
                        float[] r16 = nativeResample(rs, mono, mono.length);
                        if (r16 == null) throw new Exception("could not resample the audio");
                        for (float v : r16) {
                            if (wb.remaining() < 4) {
                                wb.flip();
                                while (wb.hasRemaining()) ch.write(wb);
                                wb.clear();
                            }
                            wb.putFloat(v);
                        }
                        written += r16.length;
                        // said a few times a second, not every 30 s of the recording
                        long now = System.currentTimeMillis();
                        if (now - toldAt >= 400) {
                            toldAt = now;
                            progress(id, "decoding", written / 16000.0, total);
                        }
                    }
                    dec.releaseOutputBuffer(oi, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outDone = true;
                        break;
                    }
                }
            }
            wb.flip();
            while (wb.hasRemaining()) ch.write(wb);
        } finally {
            if (rs != 0) nativeResamplerFree(rs);
            if (dec != null) {
                try {
                    dec.stop();
                } catch (Exception ignored) {
                }
                dec.release();
            }
            ex.release();
        }
        if (written == 0 && !cancelled.contains(id)) throw new Exception("no sound could be decoded from the file");
        return written / 16000.0;
    }

    /** A decoder's output (16-bit or float PCM, interleaved) → one channel, the channels averaged. */
    static float[] toMono(ByteBuffer b, int channels, int enc) {
        channels = Math.max(1, channels);
        if (enc == android.media.AudioFormat.ENCODING_PCM_FLOAT) {
            java.nio.FloatBuffer fb = b.asFloatBuffer();
            int frames = fb.remaining() / channels;
            float[] out = new float[frames];
            for (int i = 0; i < frames; i++) {
                float s = 0;
                for (int c = 0; c < channels; c++) s += fb.get();
                out[i] = s / channels;
            }
            return out;
        }
        java.nio.ShortBuffer sb = b.asShortBuffer();
        int frames = sb.remaining() / channels;
        float[] out = new float[frames];
        for (int i = 0; i < frames; i++) {
            float s = 0;
            for (int c = 0; c < channels; c++) s += sb.get();
            out[i] = s / channels / 32768f;
        }
        return out;
    }

    @Override
    protected void handleOnDestroy() {
        closed = true;
        if (!activeId.isEmpty()) {
            cancelled.add(activeId);
            stopNow();
        }
        worker.shutdown();
    }
}
