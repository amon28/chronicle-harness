package dev.chronicle.app;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

import org.json.JSONObject;

/**
 * Decision 359: an Anima Turbo guide picture for the engine. The guide reader (kohya's Anima-LLLite any-test-like-v2,
 * as sebekblessing's 8 Elite build exports it) takes a grey copy of the picture, 0..1, at the picture's size; the
 * engine reads it as width × height little-endian floats.
 */
final class GuideInput {
    private GuideInput() {}

    /** How much of the way the guide is followed: ComfyUI's end_percent, as the build's notes advise (0.5). */
    static final double END = 0.5;

    /** ARGB pixels (Bitmap.getPixels) → grey floats 0..1 (Rec. 601 luma), as the engine's file holds them. */
    static byte[] grey(int[] argb) {
        ByteBuffer b = ByteBuffer.allocate(argb.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        for (int p : argb) {
            int r = (p >> 16) & 0xff, g = (p >> 8) & 0xff, bl = p & 0xff;
            b.putFloat((float) ((0.299 * r + 0.587 * g + 0.114 * bl) / 255.0));
        }
        return b.array();
    }

    /** The strength asked, kept to what the guide takes: 0.1–2, 1 when not a number. */
    static double strength(Double asked) {
        if (asked == null || asked.isNaN() || asked.isInfinite()) return 1.0;
        return Math.max(0.1, Math.min(2.0, asked));
    }

    /** The engine's request with a guide picture added. */
    static JSONObject add(JSONObject req, String rawPath, String readerPath, double strength) throws Exception {
        req.put("guide", rawPath);
        req.put("guideBin", readerPath);
        req.put("guideStrength", strength);
        req.put("guideEnd", END);
        return req;
    }
}
