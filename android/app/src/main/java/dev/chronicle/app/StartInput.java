package dev.chronicle.app;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

import org.json.JSONObject;

/**
 * Decision 493: an Anima Turbo start picture (img2img) and mask (inpaint) for the engine. The picture encoder (the
 * tiny Wan 2.1 encoder, enc.bin) takes the picture as three planes – R, G, B – of width × height floats 0..1; a mask is
 * width × height floats, 1 where the picture is redrawn. Both little-endian, as the engine reads them.
 */
final class StartInput {
    private StartInput() {}

    /** ARGB pixels (Bitmap.getPixels) → the R, G and B planes as floats 0..1. */
    static byte[] rgb(int[] argb) {
        final int n = argb.length;
        ByteBuffer b = ByteBuffer.allocate(n * 12).order(ByteOrder.LITTLE_ENDIAN);
        for (int shift : new int[] { 16, 8, 0 })
            for (int p : argb) b.putFloat(((p >> shift) & 0xff) / 255f);
        return b.array();
    }

    /**
     * ARGB pixels of the mask (white = redraw, as the Image Studio's brush and the chat's make_image send it) → floats
     * 0..1: the grey level, and nothing where the mask is see-through.
     */
    static byte[] mask(int[] argb) {
        ByteBuffer b = ByteBuffer.allocate(argb.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        for (int p : argb) {
            int a = (p >>> 24) & 0xff, r = (p >> 16) & 0xff, g = (p >> 8) & 0xff, bl = p & 0xff;
            double grey = (0.299 * r + 0.587 * g + 0.114 * bl) / 255.0;
            b.putFloat((float) (grey * a / 255.0));
        }
        return b.array();
    }

    /** Whether a mask paints anything (a mask with nothing painted is refused, never sent as a redraw of nothing). */
    static boolean paints(int[] argb) {
        for (int p : argb) {
            int a = (p >>> 24) & 0xff, r = (p >> 16) & 0xff, g = (p >> 8) & 0xff, bl = p & 0xff;
            if (a >= 128 && 0.299 * r + 0.587 * g + 0.114 * bl >= 128) return true;
        }
        return false;
    }

    /** How much of the picture changes: 0.05–1, 0.6 when not a number (as the other engines' start picture). */
    static double change(Double asked) {
        if (asked == null || asked.isNaN() || asked.isInfinite()) return 0.6;
        return Math.max(0.05, Math.min(1.0, asked));
    }

    /** Decision 495: the folder (in the models folder) of the one picture encoder all Anima Turbo models share. */
    static final String SHARED = "anima-encoder";

    /**
     * Decision 495: the encoder a model uses – its own enc.bin (one that came in its zip), else the shared one; null when
     * neither is there.
     */
    static java.io.File encoderFor(java.io.File modelDir, java.io.File sharedDir) {
        return encoderFor(modelDir, sharedDir, null);
    }

    /** Decision 496: the downloaded one (DOWNLOADED in the models folder) after the one added from a file. */
    static final String DOWNLOADED = "anima-encoder.bin";

    static java.io.File encoderFor(java.io.File modelDir, java.io.File sharedDir, java.io.File downloaded) {
        if (modelDir != null) {
            java.io.File own = new java.io.File(modelDir, "enc.bin");
            if (own.isFile()) return own;
        }
        java.io.File shared = new java.io.File(sharedDir, "enc.bin");
        if (shared.isFile()) return shared;
        return downloaded != null && downloaded.isFile() ? downloaded : null;
    }

    /** Decision 606: a file that came in whole takes the place of the one before it, in one step. */
    static void place(java.io.File came, java.io.File target) throws java.io.IOException {
        java.nio.file.Files.move(came.toPath(), target.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
    }

    /**
     * Decision 495: copies of the shared encoder inside model folders (added on each card before it was shared) are
     * the same bytes – deleted. Folders are looked through a few levels down (a listed model unpacks one or two folders
     * down); the shared folder itself is skipped. Returns the bytes freed.
     */
    static long dropCopies(java.io.File modelsRoot, java.io.File shared) throws java.io.IOException {
        long freed = 0;
        java.io.File[] kids = modelsRoot.listFiles();
        if (kids == null || !shared.isFile()) return 0;
        for (java.io.File k : kids) {
            if (!k.isDirectory() || k.getName().equals(SHARED)) continue;
            freed += dropIn(k, shared, 3);
        }
        return freed;
    }

    private static long dropIn(java.io.File d, java.io.File shared, int depth) throws java.io.IOException {
        java.io.File enc = new java.io.File(d, "enc.bin");
        if (enc.isFile() && new java.io.File(d, "part0.bin").isFile()) {
            if (enc.length() == shared.length() && sameBytes(enc, shared)) {
                long n = enc.length();
                return enc.delete() ? n : 0;
            }
            return 0;
        }
        if (depth == 0) return 0;
        long freed = 0;
        java.io.File[] kids = d.listFiles();
        if (kids != null) for (java.io.File k : kids) if (k.isDirectory()) freed += dropIn(k, shared, depth - 1);
        return freed;
    }

    private static boolean sameBytes(java.io.File a, java.io.File b) throws java.io.IOException {
        try (java.io.InputStream x = new java.io.BufferedInputStream(new java.io.FileInputStream(a)); java.io.InputStream y = new java.io.BufferedInputStream(new java.io.FileInputStream(b))) {
            while (true) {
                int p = x.read(), q = y.read();
                if (p != q) return false;
                if (p < 0) return true;
            }
        }
    }

    /** The engine's request with a start picture (and a mask) added. */
    static JSONObject add(JSONObject req, String rgbPath, String encPath, double change, String maskPath) throws Exception {
        req.put("init", rgbPath);
        req.put("encBin", encPath);
        req.put("change", change);
        if (maskPath != null) req.put("mask", maskPath);
        return req;
    }
}
