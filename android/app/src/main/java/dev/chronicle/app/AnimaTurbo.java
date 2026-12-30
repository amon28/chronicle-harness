package dev.chronicle.app;

import android.graphics.Bitmap;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/**
 * Anima Turbo v1.1 on the 8 Elite's NPU (decision 324): the app's own engine, libanima_engine.so, as a program of its
 * own like local-dream's (a crash on the NPU ends it, not the app, and stopping it gives its memory back). It speaks one
 * JSON object a line on stdout (engine_main.cpp says the protocol); its stderr is the runtime's log. Pictures come as
 * RGBA files in the app's cache. ensure / generate / stop run on LocalDreamPlugin's worker; cancel() may come from any
 * thread and never waits on them.
 */
final class AnimaTurbo {
    interface Events {
        void progress(int step, int total, String jpegB64);

        void log(String line);
    }

    /** After a Stop the engine has this long to end the picture before it is ended itself. */
    private static final long STOP_GRACE_MS = 10000;
    /** No word from the engine for this long while it draws: it is taken as stuck (a step takes about a second). */
    private static final long SILENT_MS = 6 * 60 * 1000;

    /** One run of the engine: its process, its stdin and its own events (an old run's reader cannot reach a new one). */
    private static final class Run {
        final Process proc;
        final String key;
        final BlockingQueue<JSONObject> events = new LinkedBlockingQueue<>();
        final Object stdinLock = new Object();
        volatile String current = "";

        Run(Process p, String k) {
            proc = p;
            key = k;
        }

        void send(String line) {
            synchronized (stdinLock) {
                try {
                    OutputStream o = proc.getOutputStream();
                    o.write((line + "\n").getBytes(StandardCharsets.UTF_8));
                    o.flush();
                } catch (Exception ignored) {
                }
            }
        }
    }

    static final long GIB = 1024L * 1024 * 1024;

    /**
     * Whether the engine keeps the prompt reader loaded beside the drawing model (decision 346). Without it, every new
     * prompt lets the drawing model go to load the reader, then loads the drawing model again – about 3.5 GB read
     * again per prompt. A phone that reports more than 15 GiB keeps it (decision 324); a smaller one (a 12 GB phone)
     * when the memory free as the engine starts holds both with 2.5 GiB to spare. Not after the app or the engine
     * ended mid-picture while it was kept.
     */
    static boolean keepText(long totalRam, long availMem, long modelBytes, boolean endedBefore) {
        if (totalRam > 15 * GIB) return true; // as before decision 346, whatever happened
        if (endedBefore) return false;
        return modelBytes > 0 && availMem >= modelBytes + (5 * GIB) / 2;
    }

    /**
     * Was an end of the app, as Android recorded it (ApplicationExitInfo: its reason, and the signal for SIGNALED), one
     * for memory – the only kind keeping the prompt reader loaded can cause (decision 346 review)? Out of memory, over
     * Android 17's memory limit for one app, or a kill (how some phones report the low-memory killer); no record
     * (Android 10 and older): yes. Closed by the user, a crash, an update: no.
     */
    static boolean memoryEnd(Integer reason, int status) {
        if (reason == null) return true;
        return reason == GpuExit.LOW_MEMORY || reason == GpuExit.MEMORY_LIMITER || (reason == GpuExit.SIGNALED && status == GpuExit.SIGKILL);
    }

    /** The engine's process was killed (SIGKILL: the low-memory killer) the last time it ended by itself. */
    private volatile boolean lastEndKilled = false;

    boolean lastEndKilled() {
        return lastEndKilled;
    }

    private volatile Run run;
    private List<String> sizes = new ArrayList<>();
    private final StringBuilder tail = new StringBuilder();

    boolean running() {
        Run r = run;
        return r != null && r.proc.isAlive();
    }

    String model() {
        Run r = run;
        return r != null && r.proc.isAlive() ? r.key : "";
    }

    /** Ends the engine (its memory goes with it). The run is taken first, then waited for outside any lock. */
    void stop() {
        Run r;
        synchronized (this) {
            r = run;
            run = null;
        }
        if (r == null) return;
        try {
            r.send("{\"op\":\"quit\"}");
            if (!r.proc.waitFor(3, TimeUnit.SECONDS)) {
                r.proc.destroy();
                if (!r.proc.waitFor(3, TimeUnit.SECONDS)) r.proc.destroyForcibly();
            }
        } catch (Exception ignored) {
            r.proc.destroyForcibly();
        }
    }

    /** The picture being made stops after its step (or never starts). */
    void cancel() {
        Run r = run;
        if (r == null) return;
        try {
            r.send(new JSONObject().put("op", "cancel").put("id", r.current).toString());
        } catch (Exception ignored) {
        }
    }

    private String tail() {
        synchronized (tail) {
            String s = tail.toString().trim();
            return s.length() > 400 ? s.substring(s.length() - 400) : s;
        }
    }

    /**
     * The engine's event on a line, or null: a JSON object with an "ev" field, wherever it starts (something else may
     * have been written on the line first). The engine's JSON library writes the fields in alphabetical order, so "ev"
     * is not always the first: "done" begins with "cut", and was taken for a log line – the picture never came
     * (decision 333).
     */
    static JSONObject eventOf(String line) {
        for (int at = line.indexOf('{'); at >= 0; at = line.indexOf('{', at + 1)) {
            try {
                JSONObject o = new JSONObject(line.substring(at));
                if (o.has("ev")) return o;
            } catch (Exception ignored) {
                // not JSON from here: try the next brace
            }
        }
        return null;
    }

    private void reader(InputStream in, Run r, Events ev, boolean events, String name) {
        new Thread(() -> {
            try (BufferedReader rd = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
                String line;
                while ((line = rd.readLine()) != null) {
                    if (events) {
                        JSONObject e = eventOf(line);
                        if (e != null) {
                            r.events.add(e);
                            continue;
                        }
                    }
                    synchronized (tail) {
                        tail.append(line).append('\n');
                        if (tail.length() > 8000) tail.delete(0, tail.length() - 6000);
                    }
                    ev.log(line);
                }
            } catch (Throwable ignored) {
                // decision 487: an Error too – on this thread of its own it closed the app (the engine's end is seen by its owner)
            }
        }, name).start();
    }

    /** Started for this model folder unless it runs for it already; it says which sizes it makes once it is ready. */
    /** Starts the engine for this model unless it runs already: true when it was started now. */
    boolean ensure(ProcessBuilder pb, String modelKey, long waitMs, BooleanSupplier cancelled, Events ev) throws Exception {
        Run was = run;
        if (was != null && was.proc.isAlive() && modelKey.equals(was.key)) return false;
        lastEndKilled = false;
        stop();
        synchronized (tail) {
            tail.setLength(0);
        }
        final Run r = new Run(pb.redirectErrorStream(false).start(), modelKey);
        synchronized (this) {
            run = r;
        }
        reader(r.proc.getInputStream(), r, ev, true, "anima-turbo-out");
        reader(r.proc.getErrorStream(), r, ev, false, "anima-turbo-err");
        long until = System.currentTimeMillis() + waitMs;
        while (System.currentTimeMillis() < until) {
            if (cancelled.getAsBoolean()) {
                stop();
                throw new InterruptedException("cancelled");
            }
            JSONObject e = r.events.poll(300, TimeUnit.MILLISECONDS);
            if (e == null) {
                if (!r.proc.isAlive() && r.events.isEmpty()) {
                    stop();
                    throw new IllegalStateException("the Anima Turbo engine stopped while starting: " + tail());
                }
                continue;
            }
            if ("error".equals(e.optString("ev"))) {
                stop();
                throw new IllegalStateException(e.optString("message", "the Anima Turbo engine did not start"));
            }
            if ("ready".equals(e.optString("ev"))) {
                List<String> s = new ArrayList<>();
                JSONArray a = e.optJSONArray("sizes");
                for (int i = 0; a != null && i < a.length(); i++) s.add(a.optString(i));
                sizes = s;
                return true;
            }
        }
        stop();
        throw new IllegalStateException("the Anima Turbo engine did not start in " + (waitMs / 60000) + " minutes – the phone may be short of memory");
    }

    List<String> sizes() {
        return sizes;
    }

    /**
     * Decision 439: the drawing model loaded for this size while the Image Studio is open – the engine does it in turn,
     * before any picture asked after it. Not waited for; a size it does not make is not asked.
     */
    void warm(int w, int h, boolean slots) throws Exception {
        Run r = run;
        if (r == null || !r.proc.isAlive() || !sizes.contains(w + "x" + h)) return;
        r.send(new JSONObject().put("op", "warm").put("id", "w" + System.nanoTime()).put("width", w).put("height", h).put("slots", slots).toString());
    }

    /**
     * The speed switch swap-one-piece in a picture's request: a new prompt then lets go only one piece of the drawing
     * model for the prompt reader, not all of it (pipeline.cpp). Off: nothing is said, so the engine does as before.
     */
    static JSONObject withSwap(JSONObject req, boolean on) throws Exception {
        if (on) req.put("swapOne", true);
        return req;
    }

    /**
     * One picture: {prompt, width, height, steps, seed, sampler, previewEvery} → {png (base64), width, height, cut, ms…}.
     * cacheDir holds the engine's RGBA files.
     */
    JSONObject generate(JSONObject req, File cacheDir, BooleanSupplier cancelled, Events ev) throws Exception {
        Run r = run;
        if (r == null || !r.proc.isAlive()) throw new IllegalStateException("the Anima Turbo engine is not running");
        String size = req.getInt("width") + "x" + req.getInt("height");
        if (!sizes.contains(size)) throw new IllegalArgumentException("Anima Turbo makes " + String.join(", ", sizes).replace('x', '×') + " – not " + size.replace('x', '×'));
        File out = new File(cacheDir, "anima-turbo-out.rgba");
        File look = new File(cacheDir, "anima-turbo-look.rgba");
        out.delete();
        look.delete();
        String id = "t" + System.nanoTime();
        JSONObject j = new JSONObject(req.toString());
        j.put("op", "gen");
        j.put("id", id);
        j.put("out", out.getAbsolutePath());
        j.put("previewOut", look.getAbsolutePath());
        r.current = id;
        r.send(j.toString());
        long askedStopAt = 0;
        long heard = System.currentTimeMillis();
        try {
            for (;;) {
                long now = System.currentTimeMillis();
                if (cancelled.getAsBoolean() && askedStopAt == 0) {
                    askedStopAt = now;
                    cancel();
                }
                // the engine did not end the picture after a Stop, or has said nothing for minutes: ended here
                if (askedStopAt > 0 && now - askedStopAt > STOP_GRACE_MS) {
                    stop();
                    throw new InterruptedException("cancelled");
                }
                if (now - heard > SILENT_MS) {
                    String t = tail();
                    stop();
                    throw new IllegalStateException("the Anima Turbo engine stopped answering" + (t.isEmpty() ? "" : ": " + t));
                }
                JSONObject e = r.events.poll(300, TimeUnit.MILLISECONDS);
                if (e == null) {
                    if (!r.proc.isAlive() && r.events.isEmpty()) {
                        String t = tail();
                        try {
                            lastEndKilled = r.proc.exitValue() == 128 + GpuExit.SIGKILL; // how Java reports a signal
                        } catch (Exception ignored) {
                        }
                        stop();
                        if (askedStopAt > 0) throw new InterruptedException("cancelled");
                        throw new IllegalStateException("the Anima Turbo engine stopped" + (t.isEmpty() ? "" : ": " + t));
                    }
                    continue;
                }
                heard = System.currentTimeMillis();
                if (!id.equals(e.optString("id"))) continue;
                switch (e.optString("ev")) {
                    case "progress":
                        if (askedStopAt == 0) ev.progress(e.optInt("step"), e.optInt("total"), null);
                        break;
                    case "slots":
                        // decision 369: the LoRAs being put in (heard above, so a long fill is not taken for a hang)
                        if (e.optInt("done") == 1) ev.log("anima: putting the LoRAs in (" + e.optInt("total") + " slots)");
                        break;
                    case "preview":
                        String jpg = null;
                        try {
                            if (askedStopAt == 0) jpg = jpeg(look, e.getInt("w"), e.getInt("h"));
                        } catch (Exception ignored) {
                        }
                        if (jpg != null) ev.progress(e.optInt("step"), req.optInt("steps"), jpg);
                        break;
                    case "error":
                        String why = e.optString("message", "the Anima Turbo engine failed");
                        if (askedStopAt > 0 || "cancelled".equals(why)) throw new InterruptedException("cancelled");
                        throw new IllegalStateException(why);
                    case "done":
                        // no picture after a Stop, even one finished just as it was pressed
                        if (askedStopAt > 0 || cancelled.getAsBoolean()) throw new InterruptedException("cancelled");
                        int w = e.getInt("w"), h = e.getInt("h");
                        ev.log("anima: the app has the picture; making its PNG"); // (decision 332: where a picture stops)
                        JSONObject res = new JSONObject();
                        res.put("png", png(out, w, h));
                        ev.log("anima: PNG ready");
                        res.put("width", w);
                        res.put("height", h);
                        res.put("cut", e.optBoolean("cut"));
                        res.put("ms", e.optLong("msText") + e.optLong("msLoad") + e.optLong("msDraw") + e.optLong("msDecode"));
                        res.put("msText", e.optLong("msText"));
                        res.put("msLoad", e.optLong("msLoad"));
                        res.put("msDraw", e.optLong("msDraw"));
                        res.put("msDecode", e.optLong("msDecode"));
                        if (e.has("msNpu")) res.put("msNpu", e.optLong("msNpu")); // decision 372
                        res.put("lora", e.optString("lora", "")); // decision 369: what the LoRAs changed
                        return res;
                    default:
                        break;
                }
            }
        } finally {
            r.current = "";
            out.delete();
            look.delete();
        }
    }

    private static Bitmap bitmap(File f, int w, int h) throws Exception {
        if (w <= 0 || h <= 0 || w > 4096 || h > 4096) throw new IllegalStateException("the Anima Turbo engine said " + w + "×" + h);
        byte[] px = java.nio.file.Files.readAllBytes(f.toPath());
        if (px.length != (long) w * h * 4) throw new IllegalStateException("the Anima Turbo engine wrote " + px.length + " bytes for " + w + "×" + h);
        Bitmap bm = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        bm.copyPixelsFromBuffer(ByteBuffer.wrap(px)); // ARGB_8888 is R, G, B, A in memory: the engine's order
        return bm;
    }

    private static String png(File f, int w, int h) throws Exception {
        Bitmap bm = bitmap(f, w, h);
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        bm.compress(Bitmap.CompressFormat.PNG, 100, b);
        bm.recycle();
        return Base64.encodeToString(b.toByteArray(), Base64.NO_WRAP);
    }

    private static String jpeg(File f, int w, int h) throws Exception {
        Bitmap bm = bitmap(f, w, h);
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        bm.compress(Bitmap.CompressFormat.JPEG, 80, b);
        bm.recycle();
        return Base64.encodeToString(b.toByteArray(), Base64.NO_WRAP);
    }
}
