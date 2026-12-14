package dev.chronicle.app;

import android.content.Context;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the image engine is doing in this process (decision 487), as LlamaPlugin keeps for the text model (decision 433):
 * the model, the size, its LoRAs, the phase (starting, drawing step n of m, upscaling, loaded and waiting), and the
 * phone's free memory when the picture started and the least it had while it was drawn. Written as it changes (a few
 * times a picture), gone when the engine is let go. A process that ends with one written – Android closing the app for
 * memory, a crash – is found at the next start and kept in "dream-ended" (the last 6), which PhonePlugin.lastExits
 * hands to the page with Android's record of why the app ended: the error log then says what the image engine was
 * doing, and how short of memory the phone was.
 */
final class DreamState {
    static final String FILE = "dream-state";
    static final String ENDED = "dream-ended";
    private static JSONObject now = null;

    private DreamState() {}

    /** A picture (or an engine start) begins: who, what, and the memory free now. */
    static synchronized void begin(Context ctx, String model, String kind, int w, int h, int loras, String phase, long avail, long total) {
        try {
            JSONObject o = new JSONObject();
            o.put("pid", android.os.Process.myPid());
            o.put("model", model == null ? "" : model);
            o.put("kind", kind == null ? "" : kind);
            o.put("w", w);
            o.put("h", h);
            o.put("loras", loras);
            o.put("phase", phase);
            o.put("since", System.currentTimeMillis());
            o.put("availMb", avail >> 20);
            o.put("minAvailMb", avail >> 20);
            o.put("totalMb", total >> 20);
            now = o;
            write(ctx);
        } catch (Exception ignored) {
        }
    }

    /** The picture goes on: its phase, step, and the memory free now (the least is kept). */
    static synchronized void step(Context ctx, String phase, int step, int total, long avail) {
        if (now == null) return;
        try {
            now.put("phase", phase);
            if (total > 0) {
                now.put("step", step);
                now.put("total", total);
            }
            if (avail > 0) now.put("minAvailMb", Math.min(now.optLong("minAvailMb", Long.MAX_VALUE), avail >> 20));
            write(ctx);
        } catch (Exception ignored) {
        }
    }

    /** What it is doing now, as JSON on one line, or "" (MainActivity's note of the screen ending, decision 487). */
    static synchronized String nowLine() {
        return now == null ? "" : now.toString().replace('\n', ' ');
    }

    /** The engine let go: nothing of it is in this process any more. */
    static synchronized void clear(Context ctx) {
        now = null;
        new File(ctx.getFilesDir(), FILE).delete();
    }

    private static void write(Context ctx) throws Exception {
        java.nio.file.Files.write(new File(ctx.getFilesDir(), FILE).toPath(), now.toString().getBytes(StandardCharsets.UTF_8));
    }

    /** At start: the last process's state, if it ended with one, goes to "dream-ended" (the last 6). */
    static synchronized void keepLast(Context ctx) {
        File f = new File(ctx.getFilesDir(), FILE);
        if (!f.exists()) return;
        try {
            String last = new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).trim();
            if (f.length() < 8192 && last.startsWith("{")) {
                List<String> lines = new ArrayList<>();
                File e = new File(ctx.getFilesDir(), ENDED);
                if (e.exists() && e.length() < 16384)
                    for (String l : new String(java.nio.file.Files.readAllBytes(e.toPath()), StandardCharsets.UTF_8).split("\n")) if (!l.trim().isEmpty()) lines.add(l);
                lines.add(new JSONObject(last).toString().replace('\n', ' '));
                while (lines.size() > 6) lines.remove(0);
                java.nio.file.Files.write(e.toPath(), String.join("\n", lines).getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) {
        }
        f.delete();
    }

    /** What was kept, for PhonePlugin.lastExits. */
    static JSONArray ended(Context ctx) {
        JSONArray a = new JSONArray();
        try {
            File e = new File(ctx.getFilesDir(), ENDED);
            if (e.exists() && e.length() < 16384)
                for (String l : new String(java.nio.file.Files.readAllBytes(e.toPath()), StandardCharsets.UTF_8).split("\n")) if (!l.trim().isEmpty()) a.put(new JSONObject(l));
        } catch (Exception ignored) {
        }
        return a;
    }
}
