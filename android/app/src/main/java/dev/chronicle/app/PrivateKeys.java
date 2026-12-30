package dev.chronicle.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Is there a private key in a file? It may stand behind certificates, or deep in an archive. */
final class PrivateKeys {
    private static final byte[] MARK = "PRIVATE KEY-----".getBytes(StandardCharsets.ISO_8859_1);
    /** How far to go on when a byte is not the mark's last one (Horspool's search: about one byte in 16 is looked at). */
    private static final int[] SKIP = new int[256];
    /** A key's own text begins this close behind the mark (one with a password has two lines in between)… */
    private static final int NEAR = 400;
    /** …and its lines are 64 letters or more. */
    private static final int LINE = 40;

    static {
        java.util.Arrays.fill(SKIP, MARK.length);
        for (int i = 0; i < MARK.length - 1; i++) SKIP[MARK[i]] = MARK.length - 1 - i;
    }

    private PrivateKeys() {}

    /** In the first 8 KB the mark alone counts, as ever; behind that only a key: a text about keys, or a program, may have the mark. */
    static boolean in(File f) throws IOException {
        int keep = MARK.length + NEAR, have = 0;
        byte[] b = new byte[(int) Math.min(1 << 20, Math.max(8192, f.length())) + keep];
        try (InputStream in = new FileInputStream(f)) {
            for (boolean first = true; ; first = false) {
                int n;
                while (have < b.length && (n = in.read(b, have, b.length - have)) > 0) have += n;
                if (first) {
                    String head = new String(b, 0, Math.min(8192, have), StandardCharsets.ISO_8859_1);
                    if (head.contains("PRIVATE KEY-----") || head.startsWith("PuTTY-User-Key-File-")) return true;
                }
                if (key(b, have)) return true;
                if (have < b.length) return false; // the end
                // a mark at the edge is looked at again, with what follows it
                System.arraycopy(b, have - keep, b, 0, keep);
                have = keep;
            }
        }
    }

    private static boolean key(byte[] b, int n) {
        int last = MARK.length - 1;
        for (int i = last; i < n; i += SKIP[b[i] & 255]) {
            if (b[i] != MARK[last]) continue;
            int k = last;
            while (k > 0 && b[i - last + k - 1] == MARK[k - 1]) k--;
            if (k == 0 && body(b, i + 1, Math.min(n, i + 1 + NEAR))) return true;
        }
        return false;
    }

    private static boolean body(byte[] b, int from, int to) {
        for (int i = from, run = 0; i < to; i++) {
            int c = b[i];
            run = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '/' ? run + 1 : 0;
            if (run >= LINE) return true;
        }
        return false;
    }
}
