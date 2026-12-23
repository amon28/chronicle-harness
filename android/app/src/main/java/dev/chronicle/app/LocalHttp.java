package dev.chronicle.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/**
 * The port programs in the app's Linux ask the phone's models on (decision 620): a small HTTP server on 127.0.0.1 only,
 * so nothing outside this phone reaches it. Other apps on the phone can reach 127.0.0.1 too: every request needs the
 * key, and one from a web page (it has an Origin, or names another host) is refused. What the answer is, the page
 * decides (localapi.js, through LocalApiPlugin); here are only the port, the limits and who has gone away.
 * No Android in it, so that it is tested with real sockets (LocalHttpTest).
 */
final class LocalHttp {
    interface Page {
        void request(String rid, String method, String path, String body);

        /** The program went away: nobody reads the answer any more. */
        void gone(String rid);

        /** The port closed by itself. */
        void closed(String why);
    }

    static final int MAX_HEAD = 16 * 1024;
    static final int MAX_BODY = 24 * 1024 * 1024; // four pictures in base64
    private static final int MAX_CONNS = 8;
    private static final int PORTS = 10; // the ports tried, one after the other, when another program has the first

    private static final class Part {
        final int status;
        final String type, text;
        final int retryAfter;
        final boolean end;

        Part(int status, String type, String text, int retryAfter, boolean end) {
            this.status = status;
            this.type = type;
            this.text = text;
            this.retryAfter = retryAfter;
            this.end = end;
        }
    }

    private static final Part SEEN = new Part(0, "", "", 0, false); // the page has it

    private final Page page;
    private final long pageMs, quietMs;
    private final Semaphore conns = new Semaphore(MAX_CONNS);
    private final Map<String, LinkedBlockingQueue<Part>> open = new ConcurrentHashMap<>();
    private final AtomicLong seq = new AtomicLong();
    private ServerSocket server;
    private volatile String key = "";

    LocalHttp(Page page) {
        this(page, 20000, 10000);
    }

    /** pageMs: how long the app may take to say it has a request; quietMs: after so long without words a sign of life goes out. */
    LocalHttp(Page page, long pageMs, long quietMs) {
        this.page = page;
        this.pageMs = pageMs;
        this.quietMs = quietMs;
    }

    /** Opens the port (or the next free one). → the port */
    synchronized int start(int port, String withKey) throws IOException {
        if (withKey == null || withKey.length() < 20) throw new IOException("no key");
        stop();
        IOException last = null;
        InetAddress self = InetAddress.getByAddress(new byte[] { 127, 0, 0, 1 });
        for (int p = port; p < port + PORTS; p++) {
            ServerSocket s = new ServerSocket();
            try {
                s.setReuseAddress(true); // the port of a moment ago, after a restart of the screen
                s.bind(new InetSocketAddress(self, p), 8);
                server = s;
                key = withKey;
                Thread t = new Thread(() -> accept(s), "local-api-accept");
                t.setDaemon(true);
                t.start();
                return s.getLocalPort();
            } catch (IOException e) {
                last = e;
                s.close();
            }
        }
        throw last;
    }

    synchronized void stop() {
        ServerSocket s = server;
        server = null;
        key = "";
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
        // whoever waits is told, not left hanging
        Part off = new Part(503, "application/json", error("Chronicle closed the port for programs in Linux.", "switched_off"), 0, true);
        for (LinkedBlockingQueue<Part> q : open.values()) q.offer(off);
    }

    synchronized boolean running() {
        return server != null;
    }

    /** A piece of the answer: the first has the status and the kind (0: only "the page has it"). → false: nobody is there any more */
    boolean send(String rid, int status, String type, String text, int retryAfter, boolean end) {
        LinkedBlockingQueue<Part> q = open.get(rid);
        return q != null && q.offer(status == 0 && text.isEmpty() && !end ? SEEN : new Part(status, type, text, retryAfter, end));
    }

    static String error(String message, String code) {
        return "{\"error\":{\"message\":\"" + message + "\",\"type\":\"server_error\",\"param\":null,\"code\":\"" + code + "\"}}";
    }

    private void accept(ServerSocket s) {
        while (!s.isClosed()) {
            Socket c;
            try {
                c = s.accept();
            } catch (IOException e) {
                boolean mine;
                synchronized (this) {
                    mine = server == s;
                    if (mine) server = null;
                }
                if (mine) page.closed(String.valueOf(e.getMessage()));
                return;
            }
            if (!conns.tryAcquire()) {
                close(c);
                continue;
            }
            Thread t = new Thread(() -> {
                try {
                    handle(c);
                } catch (Throwable ignored) {
                    // a program that went away, or a request that fills the memory, ends this connection and not the app
                } finally {
                    close(c);
                    conns.release();
                }
            }, "local-api-conn");
            t.setDaemon(true);
            t.start();
        }
    }

    private static void close(Socket s) {
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }

    private static String reason(int status) {
        switch (status) {
            case 200: return "OK";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 413: return "Payload Too Large";
            case 499: return "Stopped";
            case 503: return "Service Unavailable";
            default: return "Error";
        }
    }

    private static void head(OutputStream out, int status, String type, int length, int retryAfter) throws IOException {
        StringBuilder b = new StringBuilder("HTTP/1.1 ").append(status).append(' ').append(reason(status)).append("\r\nContent-Type: ").append(type).append("\r\n");
        if (length >= 0) b.append("Content-Length: ").append(length).append("\r\n");
        if (retryAfter > 0) b.append("Retry-After: ").append(retryAfter).append("\r\n");
        // OpenAI's own libraries ask twice more after any 5xx by themselves: only where that can help
        else if (status >= 400) b.append("x-should-retry: false\r\n");
        b.append("Cache-Control: no-store\r\nConnection: close\r\n\r\n");
        out.write(b.toString().getBytes(StandardCharsets.ISO_8859_1));
    }

    private static void answer(OutputStream out, int status, String json) throws IOException {
        byte[] b = json.getBytes(StandardCharsets.UTF_8);
        head(out, status, "application/json", b.length, 0);
        out.write(b);
        out.flush();
    }

    /** An answer before the body was read: what is still coming is read too, else closing would throw the answer away with it. */
    private static void refuse(Socket s, InputStream in, OutputStream out, int status, String json) throws IOException {
        answer(out, status, json);
        s.shutdownOutput();
        s.setSoTimeout(500);
        byte[] sink = new byte[65536];
        long until = System.currentTimeMillis() + 3000;
        try {
            while (in.read(sink) >= 0 && System.currentTimeMillis() < until) { /* nothing is kept */ }
        } catch (IOException ignored) {
        }
    }

    /** "127.0.0.1:18434", "localhost" – a name a web page would have had to make up (DNS rebinding) is not one. */
    static boolean ownHost(String h) {
        return h != null && h.toLowerCase(Locale.ROOT).matches("(127\\.0\\.0\\.1|localhost)(:\\d{1,5})?");
    }

    private void handle(Socket s) throws Exception {
        if (!s.getInetAddress().isLoopbackAddress()) return;
        s.setSoTimeout(15000);
        s.setTcpNoDelay(true); // the words as they come
        InputStream in = new BufferedInputStream(s.getInputStream(), 16384);
        OutputStream out = s.getOutputStream();
        long until = System.currentTimeMillis() + 15000;
        ByteArrayOutputStream hb = new ByteArrayOutputStream();
        int c, last4 = 0;
        while (true) {
            c = in.read();
            if (c < 0 || System.currentTimeMillis() > until) return;
            hb.write(c);
            if (hb.size() > MAX_HEAD) {
                refuse(s, in, out, 400, error("The headers are too long.", "bad_request"));
                return;
            }
            last4 = (last4 << 8) | (c & 0xff);
            if (last4 == 0x0d0a0d0a) break;
        }
        String[] lines = hb.toString("ISO-8859-1").split("\r\n");
        String[] first = lines[0].split(" ");
        if (first.length < 3) return;
        Map<String, String> hs = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
            int k = lines[i].indexOf(':');
            if (k > 0) hs.put(lines[i].substring(0, k).trim().toLowerCase(Locale.ROOT), lines[i].substring(k + 1).trim());
        }
        if (hs.containsKey("origin") || !ownHost(hs.get("host"))) {
            refuse(s, in, out, 403, error("Only for programs on this phone, not for web pages.", "forbidden"));
            return;
        }
        String have = key;
        String sent = hs.getOrDefault("authorization", "");
        sent = sent.regionMatches(true, 0, "Bearer ", 0, 7) ? sent.substring(7).trim() : "";
        if (have.isEmpty() || !MessageDigest.isEqual(have.getBytes(StandardCharsets.UTF_8), sent.getBytes(StandardCharsets.UTF_8))) {
            Thread.sleep(300);
            refuse(s, in, out, 401, error("The key is missing or wrong. It is in Chronicle: On-device models, Programs in Linux. Send it as Authorization: Bearer <key>.", "invalid_api_key"));
            return;
        }
        if (hs.getOrDefault("expect", "").toLowerCase(Locale.ROOT).startsWith("100-")) {
            out.write("HTTP/1.1 100 Continue\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
            out.flush();
        }
        byte[] body = "chunked".equalsIgnoreCase(hs.get("transfer-encoding")) ? chunked(in) : whole(in, hs.get("content-length"));
        if (body == null) {
            refuse(s, in, out, 413, error("Too big: 24 MB at most.", "too_big"));
            return;
        }
        String path = first[1];
        int q = path.indexOf('?');
        ask(s, in, out, first[0].toUpperCase(Locale.ROOT), q < 0 ? path : path.substring(0, q), new String(body, StandardCharsets.UTF_8));
    }

    /** The body by its length; null: too big. */
    private static byte[] whole(InputStream in, String length) throws IOException {
        long n = 0;
        try {
            n = length == null ? 0 : Long.parseLong(length);
        } catch (NumberFormatException e) {
            throw new IOException("not a length");
        }
        if (n < 0 || n > MAX_BODY) return null;
        return exactly(in, (int) n);
    }

    private static byte[] exactly(InputStream in, int n) throws IOException {
        byte[] b = new byte[n];
        for (int got = 0; got < n;) {
            int r = in.read(b, got, n - got);
            if (r < 0) throw new IOException("cut off");
            got += r;
        }
        return b;
    }

    private static String line(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c; (c = in.read()) != '\n';) {
            if (c < 0 || b.length() > 1024) throw new IOException("cut off");
            if (c != '\r') b.append((char) c);
        }
        return b.toString();
    }

    private static byte[] chunked(InputStream in) throws IOException {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        while (true) {
            String l = line(in);
            int semi = l.indexOf(';');
            int n;
            try {
                n = Integer.parseInt((semi < 0 ? l : l.substring(0, semi)).trim(), 16);
            } catch (NumberFormatException e) {
                throw new IOException("not a chunk");
            }
            if (n == 0) {
                while (!line(in).isEmpty()) { /* trailers */ }
                return all.toByteArray();
            }
            if (n < 0 || (long) all.size() + n > MAX_BODY) return null;
            all.write(exactly(in, n));
            line(in);
        }
    }

    /** Has the program hung up? Looked at while nothing is written: otherwise a model would go on for nobody. */
    private static boolean hungUp(Socket s, InputStream in) {
        try {
            s.setSoTimeout(1);
            return in.read() < 0;
        } catch (SocketTimeoutException t) {
            return false;
        } catch (IOException e) {
            return true;
        }
    }

    private void ask(Socket s, InputStream in, OutputStream out, String method, String path, String body) throws Exception {
        String rid = "p" + seq.incrementAndGet() + "-" + Long.toHexString(System.nanoTime());
        LinkedBlockingQueue<Part> q = new LinkedBlockingQueue<>();
        open.put(rid, q);
        boolean seen = false, begun = false, ended = false;
        String type = "";
        long since = System.currentTimeMillis(), wrote = since;
        try {
            page.request(rid, method, path, body);
            while (true) {
                Part p = q.poll(500, TimeUnit.MILLISECONDS);
                long now = System.currentTimeMillis();
                if (p == null) {
                    if (hungUp(s, in)) return;
                    if (!seen && now - since > pageMs) {
                        // not ended: the page is told, so an app that wakes later does not write an answer for nobody
                        answer(out, 503, error("Chronicle does not answer: open the app and try again.", "app_asleep"));
                        return;
                    }
                    // a comment line of the event stream: readers skip it, and no timeout ends a slow start
                    if (begun && type.startsWith("text/event-stream") && now - wrote > quietMs) {
                        out.write(": waiting\n\n".getBytes(StandardCharsets.UTF_8));
                        out.flush();
                        wrote = now;
                    }
                    continue;
                }
                seen = true;
                if (p == SEEN) continue;
                byte[] b = p.text.getBytes(StandardCharsets.UTF_8);
                if (!begun) {
                    begun = true;
                    type = p.type;
                    head(out, p.status, p.type, p.end ? b.length : -1, p.retryAfter);
                } else if (p.status >= 400) {
                    // the port was closed in the middle of an answer
                    b = type.startsWith("text/event-stream") ? ("data: " + p.text + "\n\n").getBytes(StandardCharsets.UTF_8) : new byte[0];
                }
                out.write(b);
                out.flush();
                wrote = now;
                if (p.end) {
                    ended = true;
                    return;
                }
            }
        } finally {
            open.remove(rid);
            if (!ended) page.gone(rid);
        }
    }
}
