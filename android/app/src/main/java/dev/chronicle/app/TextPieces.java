package dev.chronicle.app;

import java.io.IOException;
import java.io.Reader;

/**
 * Reads the text of an HTTP answer and hands it on in pieces: at every blank line (the end of a Server-Sent Event, so
 * tokens show at once) and otherwise every 64 KB. A file without blank lines – a video, a zip, JSON in one line – was
 * gathered whole in memory before anything was handed on, and on fast Wi-Fi that closed the app (decision 606).
 * Line ends come out as \n, and a last line without one gets it, as a BufferedReader's lines would.
 */
final class TextPieces {
    private TextPieces() {}

    static final int PIECE = 64 * 1024;

    interface Out {
        void piece(String text);
    }

    static final class TooBig extends IOException {
        TooBig(String message) {
            super(message);
        }
    }

    /** max: how many characters at most (0 = no limit); past it, what was read is handed on and TooBig is thrown. */
    static void read(Reader in, long max, Out out) throws IOException {
        char[] buf = new char[8192];
        StringBuilder batch = new StringBuilder();
        long total = 0;
        boolean lineEmpty = true; // nothing on the current line yet
        boolean afterCr = false;
        for (int n; (n = in.read(buf)) >= 0; ) {
            for (int i = 0; i < n; i++) {
                char c = buf[i];
                if (c == '\n' && afterCr) { // the second half of \r\n
                    afterCr = false;
                    continue;
                }
                afterCr = c == '\r';
                if (max > 0 && ++total > max) {
                    flush(batch, out);
                    throw new TooBig("This is bigger than " + max / 1_000_000 + " MB, so it is not read as a page – download it instead (shell: curl -L -o file <url>)");
                }
                boolean end = c == '\n' || afterCr;
                batch.append(end ? '\n' : c);
                // never between the two halves of an emoji: each piece is turned into bytes by itself
                if (end ? lineEmpty || batch.length() >= PIECE : batch.length() >= PIECE && !Character.isHighSurrogate(c)) flush(batch, out);
                lineEmpty = end;
            }
        }
        if (!lineEmpty) batch.append('\n');
        flush(batch, out);
    }

    private static void flush(StringBuilder batch, Out out) {
        if (batch.length() == 0) return;
        out.piece(batch.toString());
        batch.setLength(0);
    }
}
