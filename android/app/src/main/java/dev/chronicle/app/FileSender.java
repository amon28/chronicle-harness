package dev.chronicle.app;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * A file of the phone on its way to a computer (decision 735): read once, from its start to its end, and sent in pieces.
 * One piece is in memory at a time, so a file of 3 GB needs no more than one of 10 MB, and there is no second copy on the
 * phone. The page signs each piece (it has the secret), which is why it is asked for the piece's SHA-256 first; the
 * SHA-256 of the whole is counted from the same bytes that are sent.
 */
final class FileSender {
    static final int MOST = 8 << 20;
    private static final int MAX_ANSWER = 1 << 20;

    /** Where the file is, and what is known of it. */
    interface Source {
        InputStream open() throws Exception;

        /** Its size and when it was changed; -1 where nobody says. */
        long[] now() throws Exception;
    }

    static final class Answer {
        int status;
        String body = "";
        final Map<String, String> headers = new HashMap<>();
    }

    private final Source src;
    private final long[] was;
    private final InputStream in;
    private final MessageDigest whole = MessageDigest.getInstance("SHA-256");
    private byte[] piece = new byte[0];
    private int length;
    private long read;
    private String sum;
    private volatile boolean closed;
    private volatile HttpURLConnection going;

    FileSender(Source src) throws Exception {
        this.src = src;
        was = src.now();
        in = src.open();
        if (in == null) throw new IOException("the file could not be opened");
    }

    /** -1: the app the folder belongs to does not say. */
    long size() {
        return was[0];
    }

    long read() {
        return read;
    }

    /** The SHA-256 of all of it, once the end was reached. */
    String sum() {
        return sum;
    }

    /** Reads the next piece, up to `most` bytes. → how long it is; 0: that was all, and the file is still the one it was. */
    synchronized int next(int most) throws Exception {
        if (sum != null) return length = 0;
        int want = Math.max(1, Math.min(MOST, most));
        if (piece.length < want) piece = new byte[want];
        length = 0;
        while (length < want) {
            if (closed) throw new IOException("Stopped");
            int n = in.read(piece, length, want - length);
            if (n < 0) break;
            length += n;
        }
        read += length;
        if (was[0] >= 0 && read > was[0]) throw new IOException(CHANGED + " (it grew)");
        whole.update(piece, 0, length);
        if (length > 0) return length;
        // a cloud's file can also stop half-way without an error
        if (was[0] >= 0 && read != was[0]) throw new IOException("only " + read + " of its " + was[0] + " bytes could be read: it changed, or its app stopped giving it");
        if (!Arrays.equals(was, src.now())) throw new IOException(CHANGED);
        sum = hex(whole.digest());
        return 0;
    }

    /** Reads n bytes and only counts them: the computer may have them already (decision 740). → their SHA-256; its sum counts them as sent. */
    synchronized String skim(long n) throws Exception {
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        byte[] b = new byte[1 << 18];
        length = 0;
        for (long left = n; left > 0; ) {
            if (closed) throw new IOException("Stopped");
            int got = in.read(b, 0, (int) Math.min(left, b.length));
            if (got < 0) throw new IOException(CHANGED + " (it is shorter)");
            whole.update(b, 0, got);
            d.update(b, 0, got);
            read += got;
            left -= got;
        }
        return hex(d.digest());
    }

    /** It did not have them: a part of what was read before, once more, as the piece to be sent. (Were it another one now, the sum of the whole says so.) */
    synchronized int again(long at, int n) throws Exception {
        if (at < 0 || n < 1 || n > MOST || at + n > read) throw new IOException("that part was not read yet");
        piece = OldPieces.at(src::open, at, n, new long[1]);
        length = piece.length;
        if (length < n) throw new IOException(CHANGED + " (it is shorter)");
        return length;
    }

    /** The end of a backup zip, with its list of files; empty when it cannot be read at a place, or is longer than `most`. */
    byte[] tail(int most) throws Exception {
        InputStream s = src.open();
        try {
            return ZipCheck.tail(OldPieces.placed(s), most);
        } catch (OldPieces.Far e) {
            return new byte[0];
        } finally {
            if (s != null) s.close();
        }
    }

    static final String CHANGED = "the file was changed while it was read";

    String pieceSum() throws Exception {
        return partSum(0, length);
    }

    String partSum(int from, int n) throws Exception {
        inPiece(from, n);
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        d.update(piece, from, n);
        return hex(d.digest());
    }

    private void inPiece(int from, int n) throws IOException {
        if (from < 0 || n < 0 || from > length - n) throw new IOException("that part is not in the piece");
    }

    Answer post(String url, Map<String, String> headers, int timeoutMs) throws Exception {
        return post(url, headers, timeoutMs, 0, 0);
    }

    /** Sends the piece that was read last, or `part` bytes of it (0: all). It can be sent again, also to another address. */
    Answer post(String url, Map<String, String> headers, int timeoutMs, int from, int part) throws Exception {
        int n = part == 0 ? length : part;
        inPiece(from, n);
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        going = c;
        try {
            if (closed) throw new IOException("Stopped");
            c.setConnectTimeout(Math.min(timeoutMs, 15000));
            c.setReadTimeout(timeoutMs);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestMethod("POST");
            for (Map.Entry<String, String> h : headers.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
            c.setRequestProperty("Content-Type", "application/octet-stream");
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(n); // else all of it is kept a second time before it goes out
            try (OutputStream out = c.getOutputStream()) {
                for (int at = 0; at < n; at += 1 << 16) out.write(piece, from + at, Math.min(1 << 16, n - at));
            }
            Answer a = new Answer();
            a.status = c.getResponseCode();
            for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
                if (h.getKey() != null && !h.getValue().isEmpty()) a.headers.put(h.getKey().toLowerCase(Locale.ROOT), h.getValue().get(0));
            }
            try (InputStream body = a.status >= 400 ? c.getErrorStream() : c.getInputStream()) { // (no body for a 401 in this mode)
                if (body != null) a.body = text(body);
            }
            return a;
        } finally {
            if (going == c) going = null;
            c.disconnect();
        }
    }

    private static String text(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] b = new byte[8192];
        for (int n; (n = in.read(b)) > 0 && out.size() < MAX_ANSWER; ) out.write(b, 0, n);
        return new String(out.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
    }

    /** Ends the request under way (it took too long): the piece can be sent again. */
    void cancel() {
        HttpURLConnection c = going;
        if (c != null) c.disconnect();
    }

    void close() {
        closed = true;
        cancel();
        try {
            in.close();
        } catch (IOException ignored) {
            // it was only read
        }
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }
}
