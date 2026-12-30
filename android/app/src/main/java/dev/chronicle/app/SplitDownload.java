package dev.chronicle.app;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicIntegerArray;
import java.util.concurrent.atomic.AtomicLongArray;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.LongConsumer;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLPeerUnverifiedException;

/**
 * A big model file fetched over several connections at once (decision 330): Hugging Face's download network serves
 * each connection at a limited rate, so four together come in faster, as the hf command line does.
 *
 * The file is split into ranges, each fetched with an HTTP Range request and written at its own place in the one
 * ".part" file. How far each range got is kept beside it in "name.part.ranges", so a paused, failed or killed
 * download resumes every range where it stopped. A ".part" from a one-connection download (no ranges file) is a whole
 * first piece: only the rest is split. The caller checks the size and the SHA-256 of the whole file afterwards.
 *
 * Plain Java (no Android): tested on the computer against a local server (SplitDownloadTest).
 */
final class SplitDownload {
    /** Files under this size come in over one connection: four would gain nothing. */
    static final long MIN_SIZE = 64L << 20;
    static final int STREAMS = 4;
    /** A range is never cut smaller than this. */
    static final long MIN_RANGE = 16L << 20;
    static final String SUFFIX = ".ranges";
    private static final int RETRIES = 5;
    /** Between two tries while the network is gone: a short break is over as soon as it always was; the last one goes on. */
    private static final long[] REST_MS = { 1000, 2000, 3000, 4000, 5000, 15000, 30000 };
    private static final long REST_MAX_MS = 30000;
    /** So long without a byte in any part, and the download ends. */
    static final long WAIT_MS = 30 * 60_000L;

    /** The server answered a range request with the whole file: this download goes over one connection instead. */
    static final class NoRanges extends IOException {
        NoRanges() {
            super("the server does not send parts of a file");
        }
    }

    /** The server sent another part than asked for: not a dropped connection, so not tried again. */
    static final class WrongRange extends IOException {
        WrongRange(String got) {
            super("the server sent another part of the file (" + got + ")");
        }
    }

    /** An answer that another try would not change (403, 404, …): the download stops at once. */
    static final class Refused extends IOException {
        Refused(int code) {
            super("HTTP " + code);
        }
    }

    /** Only a metered network is there, and the download began on an unmetered one. */
    static final class Metered extends IOException {
        Metered() {
            super("it began on Wi-Fi and only mobile data (or another metered network) is there – start it again to go on over it");
        }
    }

    /**
     * What a download asks about the network, and tells while it waits for one. This one knows nothing: every network
     * will do. DownloadNet is Android's.
     */
    static class Net {
        /** What a download waits for. */
        static final int NOTHING = 0, NETWORK = 1, UNMETERED = 2;
        private int changes;

        /** May bytes come in over the network there is now? Asked at every read, so it only looks at what is known. */
        boolean allowed() {
            return true;
        }

        /** The same just before a connection is made: asks Android anew. */
        boolean mayConnect() {
            return allowed();
        }

        /** Said a few times a second by the thread that called fetch. */
        void waiting(int what) {}

        /** Milliseconds that go on while the phone sleeps. */
        long now() {
            return System.nanoTime() / 1_000_000;
        }

        /** A network came, or the download is paused: a wait ends at once. */
        final synchronized void changed() {
            changes++;
            notifyAll();
        }

        final synchronized int changes() {
            return changes;
        }

        private synchronized void nap(int seen, long ms) throws InterruptedException {
            if (changes == seen && ms > 0) wait(ms);
        }
    }

    /** One fetch, as its ranges share it. */
    private static final class Going {
        final AtomicBoolean stop;
        final AtomicBoolean halt = new AtomicBoolean(false);
        final Net net;
        final AtomicIntegerArray waits; // what each range waits for
        volatile long last; // when the last byte came in (or it began)
        volatile boolean came; // one has (the address is right, the server sends): from here on it waits for the network

        Going(AtomicBoolean stop, Net net, int ranges) {
            this.stop = stop;
            this.net = net;
            waits = new AtomicIntegerArray(ranges);
            last = net.now();
        }

        void check() throws InterruptedException {
            if (stop.get() || halt.get()) throw new InterruptedException("cancelled");
        }

        /** Waits for a network, less long when one came since "seen". Throws "why" after half an hour without a byte. */
        void rest(long ms, int seen, IOException why) throws IOException, InterruptedException {
            if (net.now() - last > WAIT_MS) throw why;
            for (long until = net.now() + ms; net.now() < until && net.changes() == seen; ) {
                check();
                net.nap(seen, 250);
            }
            check();
        }

        /** What the whole download waits for: nothing while one range still goes. */
        int waitsFor(AtomicLongArray pos, long[][] ranges) {
            int what = Net.NOTHING;
            for (int i = 0; i < ranges.length; i++) {
                if (pos.get(i) >= ranges[i][1]) continue;
                if (waits.get(i) == Net.NOTHING) return Net.NOTHING;
                what = Math.max(what, waits.get(i));
            }
            return what;
        }
    }

    /** Before a download over one connection begins: waits as fetch does while only a metered network is there. */
    static void untilAllowed(Net net, AtomicBoolean stop) throws IOException, InterruptedException {
        Going g = new Going(stop, net, 0);
        try {
            for (int seen = net.changes(); !net.mayConnect(); seen = net.changes()) {
                net.waiting(Net.UNMETERED);
                g.rest(REST_MAX_MS, seen, new Metered());
            }
        } finally {
            net.waiting(Net.NOTHING);
        }
    }

    private SplitDownload() {}

    /** The ranges file of a ".part" file. */
    static File rangesOf(File part) {
        return new File(part.getPath() + SUFFIX);
    }

    /** {start, end, pos} for each range: [start, end) to fetch, pos how far it got. */
    static long[][] plan(long have, long size, int streams) {
        long left = size - have;
        int n = (int) Math.max(1, Math.min(streams, left / MIN_RANGE));
        long[][] r = new long[n][];
        long step = left / n;
        for (int i = 0; i < n; i++) {
            long s = have + i * step;
            long e = i == n - 1 ? size : s + step;
            r[i] = new long[] { s, e, s };
        }
        return r;
    }

    /** What has come in: the bytes before the first range, and what each range got. */
    static long done(long[][] r) {
        long n = r.length == 0 ? 0 : r[0][0];
        for (long[] x : r) n += x[2] - x[0];
        return n;
    }

    /**
     * The ranges kept beside a ".part" file, or null when there are none, they are for a file of another size, or they
     * do not line up (each starting where the last ended, up to the file's end, each no further than its end).
     */
    static long[][] read(File part, long size) {
        File f = rangesOf(part);
        if (!f.isFile() || !part.isFile()) return null;
        try {
            String[] lines = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).trim().split("\n");
            if (lines.length < 2 || !lines[0].equals("size " + size)) return null;
            long[][] r = new long[lines.length - 1][];
            long prev = 0;
            for (int i = 1; i < lines.length; i++) {
                String[] p = lines[i].trim().split(" ");
                if (p.length != 3) return null;
                long s = Long.parseLong(p[0]), e = Long.parseLong(p[1]), pos = Long.parseLong(p[2]);
                // the first may start after 0 (a one-connection start before it); then each where the last one ended
                if ((i > 1 ? s != prev : s < 0) || e <= s || e > size || pos < s || pos > e) return null;
                r[i - 1] = new long[] { s, e, pos };
                prev = e;
            }
            return r[r.length - 1][1] == size ? r : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** Written to a temporary file and moved over the old one: a kill half-way leaves the old one whole. */
    static void write(File part, long size, long[][] r) throws IOException {
        StringBuilder s = new StringBuilder("size ").append(size).append('\n');
        for (long[] x : r) s.append(x[0]).append(' ').append(x[1]).append(' ').append(x[2]).append('\n');
        File f = rangesOf(part), tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(s.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync(); // on disk before it replaces the old one: a power cut never leaves it empty
        }
        // replaces the old one in one step: never a moment with no progress file beside a split .part (decision 330 review)
        try {
            Files.move(tmp.toPath(), f.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            tmp.delete();
            throw new IOException("could not save the download's progress", e);
        }
    }

    /** How much of a ".part" file has really come in (a split one has gaps until it is done). */
    static long partBytes(File part) {
        if (!part.isFile()) return 0;
        File f = rangesOf(part);
        if (!f.isFile()) return part.length();
        try {
            String first = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).split("\n", 2)[0];
            long[][] r = first.startsWith("size ") ? read(part, Long.parseLong(first.substring(5).trim())) : null;
            return r == null ? 0 : done(r);
        } catch (Exception e) {
            return 0;
        }
    }

    /**
     * Fetches what is missing of the file into part. Blocks until it is all there, or throws: InterruptedException
     * when stop was set (what came in is kept), NoRanges when the server ignores Range (part and its ranges are then
     * removed), or the first error that a range could not get past after its retries (the others stop; all is kept).
     *
     * conns gets each open connection under "key#i", so a pause can close them at once. progress is called with the
     * bytes in so far, a few times a second while there are more, on the calling thread.
     *
     * Once a byte has come in, a network that goes away does not end it: it waits for one, up to WAIT_MS. It never goes
     * on over a network that net does not allow, nor goes on reading when that changes under an open connection.
     */
    static void fetch(String url, File part, long size, long[][] ranges, AtomicBoolean stop, Map<String, HttpURLConnection> conns, String key, LongConsumer progress)
        throws IOException, InterruptedException {
        fetch(url, part, size, ranges, stop, conns, key, progress, new Net());
    }

    static void fetch(String url, File part, long size, long[][] ranges, AtomicBoolean stop, Map<String, HttpURLConnection> conns, String key, LongConsumer progress, Net net)
        throws IOException, InterruptedException {
        final AtomicLongArray pos = new AtomicLongArray(ranges.length);
        for (int i = 0; i < ranges.length; i++) pos.set(i, ranges[i][2]);
        final Going going = new Going(stop, net, ranges.length);
        final AtomicBoolean halt = going.halt;
        final AtomicReference<Exception> failed = new AtomicReference<>();
        write(part, size, ranges);
        try (RandomAccessFile raf = new RandomAccessFile(part, "rw"); FileChannel ch = raf.getChannel()) {
            List<Thread> threads = new ArrayList<>();
            for (int i = 0; i < ranges.length; i++) {
                final int k = i;
                Thread t = new Thread(() -> {
                    try {
                        range(url, ch, ranges[k][1], pos, k, going, conns, key + "#" + k);
                    } catch (Exception e) {
                        if (!(e instanceof InterruptedException)) failed.compareAndSet(null, e);
                        halt.set(true);
                        for (Map.Entry<String, HttpURLConnection> c : conns.entrySet()) {
                            if (c.getKey().startsWith(key + "#")) c.getValue().disconnect();
                        }
                    }
                }, "model-download-" + k);
                t.start();
                threads.add(t);
            }
            try {
                long lastSave = System.currentTimeMillis(), said = -1, saved = done(ranges);
                boolean alive = true;
                while (alive) {
                    alive = false;
                    for (Thread t : threads) {
                        t.join(400);
                        if (t.isAlive()) {
                            alive = true;
                            break;
                        }
                    }
                    long[][] now = snapshot(ranges, pos);
                    net.waiting(going.waitsFor(pos, ranges));
                    // nothing new (it may wait for half an hour): nothing said, nothing written
                    long in = done(now);
                    if (in != said) progress.accept(said = in);
                    if (in != saved && System.currentTimeMillis() - lastSave > 2000) {
                        lastSave = System.currentTimeMillis();
                        saved = in;
                        // the data on disk before the progress that names it: after a power cut the progress is never
                        // ahead of what was written (decision 330 review)
                        ch.force(false);
                        write(part, size, now);
                    }
                }
            } finally {
                // whatever stopped this loop (a progress save that failed, the disk full), no range goes on writing
                // into a closed file or trying again behind the app's back
                halt.set(true);
                for (Map.Entry<String, HttpURLConnection> c : conns.entrySet()) {
                    if (c.getKey().startsWith(key + "#")) c.getValue().disconnect();
                }
                for (Thread t : threads) t.join();
                net.waiting(Net.NOTHING);
                try {
                    ch.force(false);
                } catch (IOException ignored) {
                    // the failure that ended the watch is the one to report
                }
            }
        }
        Exception e = failed.get();
        if (e instanceof NoRanges) {
            rangesOf(part).delete();
            part.delete();
            throw (NoRanges) e;
        }
        write(part, size, snapshot(ranges, pos));
        // a pause first: a connection closed by it may have failed in any way
        if (stop.get()) throw new InterruptedException("cancelled");
        if (e != null) throw e instanceof IOException ? (IOException) e : new IOException(e.getMessage(), e);
        progress.accept(size);
    }

    private static long[][] snapshot(long[][] ranges, AtomicLongArray pos) {
        long[][] r = new long[ranges.length][];
        for (int i = 0; i < ranges.length; i++) r[i] = new long[] { ranges[i][0], ranges[i][1], pos.get(i) };
        return r;
    }

    /**
     * The network went away, as far as can be told: no address, refused, no way there, reset, nothing in time. Over https
     * a cut connection (a VPN or a router that takes connections and drops them) is an SSLException; a wrong
     * certificate is one too, and that is not a network to wait for.
     */
    static boolean lost(IOException e) {
        if (e instanceof SSLException) {
            for (Throwable t = e; t != null; t = t.getCause()) {
                if (t instanceof GeneralSecurityException || t instanceof SSLPeerUnverifiedException) return false;
            }
            return true;
        }
        return e instanceof UnknownHostException || e instanceof SocketException || e instanceof SocketTimeoutException;
    }

    /** One range, with a few retries (a retry that got further starts the count again), and a wait for the network. */
    private static void range(String url, FileChannel ch, long end, AtomicLongArray pos, int k, Going g, Map<String, HttpURLConnection> conns, String key)
        throws IOException, InterruptedException {
        int tries = 0, rests = 0;
        while (pos.get(k) < end) {
            g.check();
            int seen = g.net.changes();
            long from = pos.get(k);
            if (!g.net.mayConnect()) {
                g.waits.set(k, Net.UNMETERED);
                g.came = true; // it may wait: that no network at all is there for a while does not end it either
                g.rest(REST_MAX_MS, seen, new Metered());
                continue;
            }
            try {
                once(url, ch, from, end, pos, k, g, conns, key);
            } catch (NoRanges | WrongRange | Refused e) {
                throw e;
            } catch (IOException e) {
                g.check();
                if (pos.get(k) > from) tries = rests = 0;
                if (!g.net.allowed()) continue; // however it ended
                if (g.came && lost(e)) {
                    g.waits.set(k, Net.NETWORK);
                    g.rest(REST_MS[Math.min(rests++, REST_MS.length - 1)], seen, e);
                    if (g.net.changes() != seen) rests = 0; // a network came: if it does not carry yet, soon again
                    continue;
                }
                if (++tries > RETRIES) throw e;
                // a pause during the wait stops it at once
                for (long until = System.currentTimeMillis() + 1000L * tries; System.currentTimeMillis() < until; ) {
                    g.check();
                    Thread.sleep(100);
                }
            }
        }
    }

    private static void once(String url, FileChannel ch, long from, long end, AtomicLongArray pos, int k, Going g, Map<String, HttpURLConnection> conns, String key)
        throws IOException, InterruptedException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        conns.put(key, c);
        try {
            // a stop that came while this connection was being made walked the list before it was in it (decision 330 review 2)
            g.check();
            c.setConnectTimeout(30000);
            c.setReadTimeout(60000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "Chronicle");
            c.setRequestProperty("Accept-Encoding", "identity");
            c.setRequestProperty("Range", "bytes=" + from + "-" + (end - 1));
            int code = c.getResponseCode();
            if (code == 200) throw new NoRanges();
            if (code >= 400 && code < 500 && code != 408 && code != 429) throw new Refused(code);
            if (code != 206) throw new IOException("HTTP " + code);
            // the part asked for, and no other: a reply for another range would be written in the wrong place
            String cr = c.getHeaderField("Content-Range");
            if (cr == null || !cr.trim().startsWith("bytes " + from + "-")) throw new WrongRange(cr);
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[1 << 16];
                int n;
                long at = from;
                while (at < end && (n = in.read(b, 0, (int) Math.min(b.length, end - at))) > 0) {
                    g.check();
                    if (!g.net.allowed()) {
                        c.disconnect(); // first: closing the stream alone may read on for a moment, to keep the connection
                        throw new Metered();
                    }
                    ByteBuffer buf = ByteBuffer.wrap(b, 0, n);
                    while (buf.hasRemaining()) at += ch.write(buf, at);
                    pos.set(k, at);
                    g.last = g.net.now();
                    g.came = true;
                    if (g.waits.get(k) != Net.NOTHING) g.waits.set(k, Net.NOTHING);
                }
                if (at < end) throw new IOException("the connection closed early");
            }
        } finally {
            conns.remove(key, c);
            c.disconnect();
        }
    }
}
