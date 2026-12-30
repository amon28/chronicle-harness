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
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * "Share internet over the cable" (decision 693, off by default): a small proxy on the phone's 127.0.0.1, which the
 * computer reaches through `adb forward`. It passes on http requests and CONNECT (https), nothing else, and only to public
 * addresses – looked at after Android looked the name up, and it connects to the very address it looked at.
 * Other apps on the phone reach 127.0.0.1 too: each connection starts with both sides proving that they know the
 * computer's secret. An error in accept() can come back at once and for ever, and an early version of this wrote 523 MB of
 * log that way: here each error waits longer, the fifth in a row ends the relay, and the log is 60 lines in memory.
 */
final class CableRelay {
    interface Names {
        InetAddress[] find(String host) throws IOException;
    }

    interface Door {
        Socket connect(InetAddress to, int port, int timeoutMs) throws IOException;
    }

    interface Page {
        /** The relay ended by itself. */
        void ended(String why);

        /** Mobile data (decision 702): 80 % of the limit is used, or (full) all of it – nothing passes any more. */
        default void data(boolean full, String session, long used, long limit) {}

        /** The count of this session as it was stored, and storing it. */
        default long read(String session) {
            return 0;
        }

        default void write(String session, long used) {}
    }

    static final int MAX_HEAD = 64 * 1024;
    private static final int MAX_CONNS = 128;
    private static final int MAX_NEW = 16; // connections that have not proved anything yet
    private static final int LOG_LINES = 60;
    private static final int PROOF_MS = 6000;
    private static final int ERRORS_IN_A_ROW = 5;

    private final Names names;
    private final Door door;
    private final Page page;
    private final long idleMs;
    private final Semaphore conns = new Semaphore(MAX_CONNS), fresh = new Semaphore(MAX_NEW);
    private final Set<Socket> socks = ConcurrentHashMap.newKeySet(), ups = ConcurrentHashMap.newKeySet();
    private final ArrayDeque<String> log = new ArrayDeque<>();
    private String lastLine = "";
    private int lastTimes = 0;
    final AtomicLong passed = new AtomicLong(), refused = new AtomicLong(), bytes = new AtomicLong();
    private ServerSocket server;
    private volatile List<String> keys = new ArrayList<>();
    private List<CableNet.Own> own = new ArrayList<>();
    private long ownAt = 0;
    /** Whether a connection made just now goes over mobile data, for as long as it is open (CableWay). */
    volatile Function<Socket, BooleanSupplier> way = (s) -> () -> false;
    final CableMeter meter;

    CableRelay(Page page) {
        this(page, InetAddress::getAllByName, (to, port, ms) -> {
            Socket s = new Socket();
            try {
                s.connect(new InetSocketAddress(to, port), ms);
                return s;
            } catch (IOException e) {
                s.close();
                throw e;
            }
        }, 10 * 60 * 1000);
    }

    CableRelay(Page page, Names names, Door door, long idleMs) {
        this.page = page;
        this.names = names;
        this.door = door;
        this.idleMs = idleMs;
        meter = new CableMeter((full, session, used, limit) -> {
            if (full) {
                say("the mobile data limit is reached: nothing passes");
                cut();
            }
            page.data(full, session, used, limit);
        }, new CableMeter.Kept() {
            @Override
            public long read(String session) {
                return page.read(session);
            }

            @Override
            public void write(String session, long used) {
                page.write(session, used);
            }
        });
    }

    /** The connections to sites end; the computer still finds the relay, until it was told to put its own setting back. */
    private void cut() {
        for (Socket c : ups) close(c);
    }

    /** Opens it (or gives a running one other keys). → the port */
    synchronized int start(List<String> withKeys) throws IOException {
        List<String> good = new ArrayList<>();
        for (String k : withKeys) if (k != null && k.length() >= 16) good.add(k);
        if (good.isEmpty()) throw new IOException("no computer to share with");
        keys = good;
        if (server != null) return server.getLocalPort();
        ServerSocket s = new ServerSocket();
        try {
            s.bind(new InetSocketAddress(InetAddress.getByAddress(new byte[] { 127, 0, 0, 1 }), 0), 32);
        } catch (IOException e) {
            s.close();
            throw e;
        }
        return serve(s);
    }

    synchronized int serve(ServerSocket s) {
        server = s;
        say("open");
        thread(() -> accept(s), "cable-relay");
        return s.getLocalPort();
    }

    void stop() {
        ServerSocket s;
        synchronized (this) {
            s = server;
            server = null;
            keys = new ArrayList<>();
        }
        close(s);
        for (Socket c : socks) close(c);
        if (s != null) {
            meter.save();
            say("closed");
        }
    }

    synchronized boolean running() {
        return server != null;
    }

    int open() {
        return MAX_CONNS - conns.availablePermits();
    }

    /** The last things that happened, without any site's name. */
    String log() {
        synchronized (log) {
            return String.join("\n", log);
        }
    }

    private void say(String line) {
        if (line.length() > 160) line = line.substring(0, 160);
        synchronized (log) {
            if (line.equals(lastLine)) { // the same again: counted, not written again
                log.pollLast();
                log.add(line + " ×" + ++lastTimes);
                return;
            }
            lastLine = line;
            lastTimes = 1;
            log.add(line);
            while (log.size() > LOG_LINES) log.poll();
        }
    }

    private static void thread(Runnable r, String name) {
        Thread t = new Thread(null, r, name, 128 * 1024);
        t.setDaemon(true);
        t.start();
    }

    private static void close(java.io.Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (IOException ignored) {
        }
    }

    private boolean mine(ServerSocket s) {
        synchronized (this) {
            return server == s;
        }
    }

    private void accept(ServerSocket s) {
        int errors = 0;
        while (mine(s)) {
            Socket c = null;
            try {
                c = s.accept();
                if (!fresh.tryAcquire()) {
                    close(c);
                    continue;
                }
                final Socket conn = c;
                try {
                    thread(() -> handle(conn), "cable-relay-conn");
                } catch (Throwable e) {
                    fresh.release();
                    throw e;
                }
                errors = 0;
            } catch (Throwable e) { // also: no more files, no memory for a thread
                close(c);
                if (!mine(s)) return; // stopped: that is what ends accept()
                say("accept: " + e.getClass().getSimpleName() + ": " + e.getMessage());
                if (++errors >= ERRORS_IN_A_ROW || s.isClosed()) {
                    stop();
                    page.ended(String.valueOf(e.getMessage()));
                    return;
                }
                try {
                    Thread.sleep(200L * errors);
                } catch (InterruptedException i) {
                    return;
                }
            }
        }
    }

    // ---- one connection

    private void handle(Socket c) {
        boolean counted = false, isFresh = true;
        socks.add(c);
        try {
            if (!running()) return;
            c.setTcpNoDelay(true);
            InputStream in = new BufferedInputStream(c.getInputStream(), 16 * 1024);
            OutputStream out = c.getOutputStream();
            if (!proved(c, in, out)) {
                say("a connection without the computer's proof: closed");
                return;
            }
            if (!(counted = conns.tryAcquire())) {
                say("too many connections at once: closed");
                return;
            }
            fresh.release();
            isFresh = false;
            c.setSoTimeout(30000);
            pass(c, in, out);
        } catch (Throwable ignored) {
            // a program that went away ends this connection, nothing else
        } finally {
            if (isFresh) fresh.release();
            if (counted) conns.release();
            socks.remove(c);
            close(c);
        }
    }

    /** The port is part of the proof: an app that took over an older port of this relay cannot pass one on to the new one. */
    private boolean proved(Socket c, InputStream in, OutputStream out) throws Exception {
        String mine = nonce(), port = String.valueOf(c.getLocalPort());
        out.write(("CHRONICLE-RELAY 1 " + mine + "\n").getBytes(StandardCharsets.US_ASCII));
        out.flush();
        String line = line(c, in, 110, System.nanoTime() + PROOF_MS * 1000000L);
        if (line == null || !line.matches("[0-9a-f]{32} [0-9a-f]{64}")) return false;
        String theirs = line.substring(0, 32);
        for (String key : keys) {
            byte[] want = mac(key, "relay computer 1", mine, theirs, port).getBytes(StandardCharsets.US_ASCII);
            if (!MessageDigest.isEqual(want, line.substring(33).getBytes(StandardCharsets.US_ASCII))) continue;
            out.write(("OK " + mac(key, "relay phone 1", mine, theirs, port) + "\n").getBytes(StandardCharsets.US_ASCII));
            out.flush();
            return true;
        }
        return false;
    }

    static String nonce() {
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        return hex(b);
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(Character.forDigit(x >> 4 & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    /** The same as mac() in scripts/pc-files.py and src/pccable.js. */
    static String mac(String key, String... parts) throws Exception {
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return hex(m.doFinal(String.join("\n", parts).getBytes(StandardCharsets.UTF_8)));
    }

    /** One line; with a socket all of it before `end`: one letter now and then does not make it longer. */
    private static String line(Socket c, InputStream in, int most, long end) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int x; ; ) {
            if (c != null) c.setSoTimeout((int) Math.max(1, (end - System.nanoTime()) / 1000000L));
            if ((x = in.read()) == '\n') break;
            if (x < 0 || b.size() >= most) return null;
            b.write(x);
        }
        return b.toString("ISO-8859-1");
    }

    /** What the first line asks for, or why it is not done. */
    static final class Ask {
        String error, host, target, method;
        int port;
        boolean tunnel;

        static Ask of(String line) {
            Ask a = new Ask();
            String[] w = line.split(" ");
            if (w.length != 3 || !w[2].startsWith("HTTP/1.")) return a.no("400 Bad Request");
            a.method = w[0];
            a.tunnel = "CONNECT".equals(w[0]);
            String at = w[1];
            if (!a.tunnel) {
                if (!at.toLowerCase(Locale.ROOT).startsWith("http://")) return a.no("501 Not Implemented");
                at = at.substring(7);
                int end = 0;
                while (end < at.length() && "/?#".indexOf(at.charAt(end)) < 0) end++;
                a.target = at.substring(end);
                if (!a.target.startsWith("/")) a.target = "/" + a.target;
                at = at.substring(0, end);
            }
            int colon = at.lastIndexOf(':');
            if (at.startsWith("[")) { // [2001:db8::1]:443
                int close = at.indexOf(']');
                if (close < 0) return a.no("400 Bad Request");
                a.host = at.substring(1, close);
                if (!a.host.matches("[0-9A-Fa-f:.]+") || a.host.indexOf(':') < 0) return a.no("400 Bad Request");
                colon = close + 1 < at.length() && at.charAt(close + 1) == ':' ? close + 1 : -1;
                if (colon < 0 && close + 1 != at.length()) return a.no("400 Bad Request");
            } else {
                a.host = colon < 0 ? at : at.substring(0, colon);
                if (!a.host.matches("[A-Za-z0-9._-]{1,253}")) return a.no("400 Bad Request");
            }
            a.port = a.tunnel ? 0 : 80;
            if (colon >= 0) {
                String p = at.substring(colon + 1);
                if (!p.matches("\\d{1,5}")) return a.no("400 Bad Request");
                a.port = Integer.parseInt(p);
            }
            return a.port < 1 || a.port > 65535 ? a.no("400 Bad Request") : a;
        }

        private Ask no(String why) {
            error = why;
            return this;
        }
    }

    private void pass(Socket c, InputStream in, OutputStream out) throws IOException {
        List<String> head = new ArrayList<>();
        int size = 0;
        for (;;) {
            String l = line(null, in, MAX_HEAD - size, 0);
            if (l == null) {
                if (size > 0) answer(out, "431 Request Header Fields Too Large", "The request is cut off or too long.");
                return; // nothing asked: the computer only looked whether the relay is there
            }
            size += l.length() + 1;
            if (size >= MAX_HEAD) {
                answer(out, "431 Request Header Fields Too Large", "The request is too long.");
                return;
            }
            l = l.endsWith("\r") ? l.substring(0, l.length() - 1) : l;
            if (l.isEmpty()) {
                if (head.isEmpty()) continue;
                break;
            }
            head.add(l);
        }
        Ask ask = Ask.of(head.get(0));
        if (ask.error != null) {
            say("not http or CONNECT: " + ask.error);
            answer(out, ask.error, "Chronicle passes on http requests and CONNECT only.");
            return;
        }
        if (over(out)) return;
        InetAddress[] found;
        try {
            found = names.find(ask.host);
        } catch (IOException e) {
            say("a name was not found");
            answer(out, "502 Bad Gateway", "The phone did not find that name.");
            return;
        }
        for (InetAddress a : found) {
            if (CableNet.refused(a) || near(a)) { // one private address among them is enough: such a name is made to get in
                refused.incrementAndGet();
                say("a private address: refused");
                answer(out, "403 Forbidden", "Chronicle does not pass on requests to the phone itself or to its home network.");
                return;
            }
        }
        Socket up = null;
        for (int i = 0; i < found.length && i < 4 && up == null; i++) {
            try {
                up = door.connect(found[i], ask.port, 8000); // the address that was looked at, not the name again
            } catch (IOException ignored) {
                // the next address
            }
        }
        if (up == null) {
            say("a site did not answer");
            answer(out, "504 Gateway Timeout", "The site did not answer.");
            return;
        }
        BooleanSupplier mobile = way.apply(up);
        socks.add(up);
        ups.add(up);
        try {
            if (!running() || over(out)) return;
            passed.incrementAndGet();
            up.setTcpNoDelay(true);
            OutputStream to = up.getOutputStream();
            if (ask.tunnel) {
                out.write("HTTP/1.1 200 Connection established\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                out.flush();
            } else {
                byte[] b = rewrite(ask, head).getBytes(StandardCharsets.ISO_8859_1);
                count(b.length, mobile);
                to.write(b);
                to.flush();
            }
            both(c, in, out, up, to, mobile);
        } finally {
            socks.remove(up);
            ups.remove(up);
            close(up);
        }
    }

    private boolean over(OutputStream out) throws IOException {
        if (!meter.full()) return false;
        answer(out, "503 Service Unavailable", "The phone's mobile data limit for sharing is reached.");
        return true;
    }

    /** Counted before it is passed on: it was used, also when the other side is gone. */
    private void count(int n, BooleanSupplier mobile) throws IOException {
        bytes.addAndGet(n);
        if (mobile.getAsBoolean() && !meter.add(n)) throw new IOException("the mobile data limit is reached");
    }

    /** The request as the site gets it: the path instead of the whole address, one request a connection. */
    static String rewrite(Ask ask, List<String> head) {
        StringBuilder s = new StringBuilder(ask.method + " " + ask.target + " HTTP/1.1\r\n");
        String host = ask.host.indexOf(':') >= 0 ? "[" + ask.host + "]" : ask.host;
        s.append("Host: ").append(host).append(ask.port == 80 ? "" : ":" + ask.port).append("\r\n");
        for (String l : head.subList(1, head.size())) {
            String n = l.substring(0, Math.max(0, l.indexOf(':'))).trim().toLowerCase(Locale.ROOT);
            if (n.isEmpty() || n.equals("host") || n.equals("connection") || n.equals("keep-alive") || n.startsWith("proxy-")) continue;
            s.append(l).append("\r\n");
        }
        return s.append("Connection: close\r\n\r\n").toString();
    }

    private boolean near(InetAddress a) {
        List<CableNet.Own> list;
        synchronized (this) {
            long now = System.nanoTime() / 1000000;
            if (ownAt == 0 || now - ownAt > 3000) {
                own = CableNet.own();
                ownAt = now;
            }
            list = own;
        }
        for (CableNet.Own o : list) if (o.near(a)) return true;
        return false;
    }

    private void answer(OutputStream out, String status, String why) throws IOException {
        byte[] b = (why + "\n").getBytes(StandardCharsets.UTF_8);
        out.write(("HTTP/1.1 " + status + "\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(b);
        out.flush();
    }

    private void both(Socket a, InputStream fromA, OutputStream toA, Socket b, OutputStream toB, BooleanSupplier mobile) throws IOException {
        AtomicLong last = new AtomicLong(System.nanoTime());
        int step = (int) Math.min(30000, Math.max(50, idleMs / 4));
        a.setSoTimeout(step);
        b.setSoTimeout(step);
        InputStream fromB = b.getInputStream();
        Thread t = new Thread(null, () -> copy(fromB, toA, a, b, last, mobile), "cable-relay-back", 128 * 1024);
        t.setDaemon(true);
        t.start();
        copy(fromA, toB, b, a, last, mobile);
        try {
            t.join();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** One way of a connection. Its end closes that way only (the answer may still be coming); an error, or nothing for a long time in both, closes both. */
    private void copy(InputStream in, OutputStream out, Socket to, Socket from, AtomicLong last, BooleanSupplier mobile) {
        byte[] buf = new byte[32 * 1024];
        try {
            for (;;) {
                int n;
                try {
                    n = in.read(buf);
                } catch (SocketTimeoutException e) {
                    if ((System.nanoTime() - last.get()) / 1000000 > idleMs) throw e;
                    continue;
                }
                if (n < 0) break;
                last.set(System.nanoTime());
                count(n, mobile);
                out.write(buf, 0, n);
            }
            out.flush();
            to.shutdownOutput();
        } catch (IOException e) {
            close(to);
            close(from);
        }
    }
}
