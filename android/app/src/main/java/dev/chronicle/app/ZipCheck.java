package dev.chronicle.app;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/**
 * Is a backup zip whole? (decisions 740, 741) Every file in it is unpacked and its checksum compared with the zip's list, a piece
 * at a time: nothing is kept, nothing is written. The list is read the way src/zipread.js does, so that what a restore can
 * read counts, a zip over 4 GB from before zip64 too.
 */
final class ZipCheck {
    interface Told {
        void on(long done, long total);
    }

    static final class Bad {
        final String name, why;

        Bad(String name, String why) {
            this.name = name;
            this.why = why;
        }
    }

    static final int MOST_NAMED = 50;
    private static final int LIST_MOST = 256 << 20; // a million files; a list that says it is longer is damaged
    /** What was wrong with single files: the first ones, and how many in all. */
    final List<Bad> bad = new ArrayList<>();
    int badCount, entries;
    long size;
    /** Why it is no zip that can be read, or null. */
    String why;
    volatile boolean stopped;

    private final FileChannel file;
    private final Told told;
    private final byte[] buf = new byte[1 << 18], out = new byte[1 << 18];
    private long done;

    ZipCheck(FileChannel file, Told told) {
        this.file = file;
        this.told = told;
    }

    boolean whole() {
        return why == null && badCount == 0;
    }

    /** The file is not what it should be; a failed read is any other IOException, and says nothing about the file. */
    private static final class Damaged extends IOException {
        Damaged(String why) {
            super(why);
        }
    }

    void run() throws IOException {
        size = file.size();
        try {
            list();
        } catch (Damaged e) {
            why = e.getMessage();
        }
    }

    private void read(long at, byte[] b, int n) throws IOException {
        if (stopped) throw new IOException("Stopped");
        if (at < 0 || at + n > size) throw new Damaged("it ends too early");
        ByteBuffer to = ByteBuffer.wrap(b, 0, n);
        while (to.hasRemaining()) {
            int r = file.read(to, at + to.position());
            if (r < 0) throw new Damaged("it ends too early");
        }
    }

    private static int u16(byte[] b, int o) {
        return (b[o] & 255) | (b[o + 1] & 255) << 8;
    }

    private static long u32(byte[] b, int o) {
        return u16(b, o) | (long) u16(b, o + 2) << 16;
    }

    private static long u64(byte[] b, int o) {
        return u32(b, o) + (u32(b, o + 4) << 32);
    }

    private long ends, count; // where the list's end record begins, and how many files it says there are

    /** The zip's own list, as it is in the file: it ends at `ends`. */
    private byte[] directory() throws IOException {
        if (size < 22) throw new Damaged("the file is too small to be a zip");
        int n = (int) Math.min(size, 65558);
        byte[] tail = new byte[n];
        read(size - n, tail, n);
        int e = n - 22;
        while (e >= 0 && u32(tail, e) != 0x06054b50) e--;
        if (e < 0) throw new Damaged("no list of files at its end: it is not a zip, or it was cut short");
        if (e + 22 + u16(tail, e + 20) > n) throw new Damaged("its end is damaged"); // (other programs refuse it then)
        long length = u32(tail, e + 12), from = u32(tail, e + 16);
        count = u16(tail, e + 10);
        ends = size - n + e;
        if (e >= 20 && u32(tail, e - 20) == 0x07064b50) {
            byte[] rec = new byte[56];
            long at = u64(tail, e - 12);
            read(at, rec, 56);
            if (u32(rec, 0) == 0x06064b50) {
                ends = at;
                count = u64(rec, 32);
                length = u64(rec, 40);
                from = u64(rec, 48);
            }
        }
        if (length < 0 || length > ends || length > LIST_MOST) throw new Damaged("its list of files is damaged");
        // The list ends where its end record begins. (A zip over 4 GB made before decision 614: that number wraps round, as in
        // zipread.js. That one also takes a wrong number in a smaller zip; other programs refuse it)
        if ((ends - length - from) % 0x100000000L != 0) throw new Damaged("its list of files is damaged");
        byte[] cd = new byte[(int) length];
        read(ends - length, cd, cd.length);
        return cd;
    }

    /**
     * The end of a backup, for a computer that has an older one and looks what of this one it has already (decision 740): the zip's
     * list, and before it pieces.json when that is the last file. Empty: it is longer than `most`, or no zip.
     */
    static byte[] tail(FileChannel file, int most) throws IOException {
        ZipCheck z = new ZipCheck(file, (d, t) -> {});
        z.size = file.size();
        try {
            byte[] cd = z.directory();
            long from = z.ends - cd.length;
            int last = -1;
            for (int p = 0; p + 46 <= cd.length; p += 46 + u16(cd, p + 28) + u16(cd, p + 30) + u16(cd, p + 32)) last = p;
            if (last >= 0 && last + 46 + PIECES.length() <= cd.length && new String(cd, last + 46, u16(cd, last + 28), StandardCharsets.UTF_8).equals(PIECES)) {
                long at = from - 30 - PIECES.length() - u32(cd, last + 20) - 16; // (its header, itself, and what zipwrite.js writes after each file)
                byte[] sign = new byte[4];
                if (at >= 0) z.read(at, sign, 4);
                if (u32(sign, 0) == 0x04034b50) from = at;
            }
            if (z.size - from > most) return new byte[0];
            byte[] out = new byte[(int) (z.size - from)];
            z.read(from, out, out.length);
            return out;
        } catch (Damaged | IndexOutOfBoundsException e) {
            return new byte[0];
        }
    }

    private static final String PIECES = "pieces.json"; // src/backupold.js

    private void list() throws IOException {
        byte[] cd = directory();
        long from = ends - cd.length;
        long last = -1, wraps = 0, all = 0;
        int seen = 0, p = 0;
        for (; p + 46 <= cd.length && (seen < count || count == (count & 0xffff)); seen++) {
            if (u32(cd, p) != 0x02014b50) throw new Damaged("its list of files is damaged");
            int method = u16(cd, p + 10), name = u16(cd, p + 28), extra = u16(cd, p + 30), note = u16(cd, p + 32), flags = u16(cd, p + 8);
            long crc = u32(cd, p + 16), comp = u32(cd, p + 20), plain = u32(cd, p + 24), local = u32(cd, p + 42);
            int x = p + 46 + name, stop = x + extra;
            if (stop + note > cd.length) throw new Damaged("its list of files is damaged");
            while (x + 4 <= stop) {
                int len = u16(cd, x + 2), q = x + 4;
                if (u16(cd, x) == 1 && q + len <= stop) {
                    int have = q + len;
                    if (plain == 0xffffffffL && q + 8 <= have) {
                        plain = u64(cd, q);
                        q += 8;
                    }
                    if (comp == 0xffffffffL && q + 8 <= have) {
                        comp = u64(cd, q);
                        q += 8;
                    }
                    if (local == 0xffffffffL && q + 8 <= have) local = u64(cd, q);
                }
                x += 4 + len;
            }
            if (local < 0x100000000L) {
                if (local + wraps * 0x100000000L < last) wraps++;
                local += wraps * 0x100000000L;
            }
            last = local;
            String named = new String(cd, p + 46, name, StandardCharsets.UTF_8);
            byte[] raw = Arrays.copyOfRange(cd, p + 46, p + 46 + name);
            p = stop + note;
            if (named.endsWith("/")) continue;
            entries++;
            // files that lie over one another: a small file that would take for ever
            if (comp < 0 || (all += comp) > size) throw new Damaged("its list of files is damaged");
            try {
                if ((flags & 1) != 0) throw new Damaged("it is encrypted");
                one(raw, method, crc, comp, plain, local, from);
            } catch (Damaged d) {
                badCount++;
                if (bad.size() < MOST_NAMED) bad.add(new Bad(named, d.getMessage()));
            }
            told.on(done = all, size);
        }
        if (p != cd.length) throw new Damaged("its list of files is damaged");
        if (count > 0xffff ? seen != count : (seen & 0xffff) != count) throw new Damaged("its list of files is damaged: " + count + " files are said to be in it, " + seen + " are listed");
    }

    private void one(byte[] name, int method, long crc, long comp, long plain, long local, long until) throws IOException {
        if (method != 0 && method != 8) throw new Damaged("it is compressed in a way this app cannot read");
        if (local < 0 || local + 30 > until) throw new Damaged("it is not where the list says");
        read(local, buf, 30);
        if (u32(buf, 0) != 0x04034b50 || u16(buf, 8) != method) throw new Damaged("it is not where the list says");
        int named = u16(buf, 26);
        long at = local + 30 + named + u16(buf, 28);
        if (at + comp > until) throw new Damaged("it is not where the list says");
        read(local + 30, buf, named);
        if (named != name.length || !Arrays.equals(Arrays.copyOf(buf, named), name)) throw new Damaged("another file is where the list says it is");
        CRC32 sum = new CRC32();
        Inflater inf = method == 8 ? new Inflater(true) : null;
        try {
            long got = 0;
            for (long left = comp; left > 0; ) {
                int n = (int) Math.min(left, buf.length);
                read(at, buf, n);
                at += n;
                left -= n;
                if (inf == null) {
                    sum.update(buf, 0, n);
                    got += n;
                } else {
                    inf.setInput(buf, 0, n);
                    for (int r; (r = inf.inflate(out)) > 0; ) {
                        if (stopped) throw new IOException("Stopped");
                        if ((got += r) > plain) throw new Damaged("it is longer than the list says");
                        sum.update(out, 0, r);
                    }
                    if (inf.needsDictionary() || inf.getRemaining() > 0) throw new Damaged("it cannot be unpacked");
                }
                told.on(done + comp - left, size);
            }
            if (inf != null && !inf.finished()) throw new Damaged("it cannot be unpacked to its end");
            if (got != plain) throw new Damaged("it is shorter than the list says");
            if (crc != 0 && sum.getValue() != crc) throw new Damaged("its checksum does not match"); // (0: as zipread.js)
        } catch (DataFormatException e) {
            throw new Damaged("it cannot be unpacked");
        } finally {
            if (inf != null) inf.end();
        }
    }
}
