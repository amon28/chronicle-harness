package dev.chronicle.app;

import java.io.Closeable;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.channels.FileChannel;
import java.security.MessageDigest;
import java.util.zip.CRC32;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/**
 * Parts of the last backup on their way into a new one (decision 740), without passing through the page. The page says where a
 * file of the same name, size and checksum begins in the old zip, and gives the SHA-256 of what the phone has now. The bytes are
 * unpacked while they are copied: only when they are exactly that, the part counts. So nothing the old file or its list says
 * is believed, and a damaged one is noticed here, not at a restore.
 */
final class OldPieces implements Closeable {
    /** The old file is not what the page took it for, or cannot be read at a place. What was written of the new one is of no use. */
    static class Bad extends IOException {
        Bad(String why) {
            super(why);
        }
    }

    /** It cannot be read where it is: a cloud's file. That says nothing about what is in it. */
    static final class Far extends Bad {
        Far(String why) {
            super(why);
        }
    }

    interface Source {
        InputStream open() throws Exception;
    }

    static final class Part {
        /** Where it is in the old file; entry: that is where its own header begins, else its first byte. */
        long at, len, plain;
        boolean entry;
        /** 8: compressed, 0: as it is. */
        int method;
        /** Of what it holds. crc -1: not given. */
        long crc = -1;
        String sha;
    }

    private static final int BUFFER = 1 << 18;
    private final InputStream in;
    private final FileChannel file;
    private final byte[] buf = new byte[BUFFER], out = new byte[BUFFER];

    OldPieces(Source old) throws Bad {
        InputStream s = null;
        try {
            s = old.open();
            file = placed(s);
        } catch (Far e) {
            shut(s);
            throw e;
        } catch (Exception e) {
            shut(s);
            throw new Bad("the last backup cannot be opened: " + e.getMessage());
        }
        in = s;
    }

    /** A cloud's file comes through a pipe, from its start on only. On Android that is a FileInputStream too, which says it has 0 bytes. */
    static FileChannel placed(InputStream s) throws Far {
        try {
            FileChannel c = ((FileInputStream) s).getChannel();
            c.position(c.position());
            return c;
        } catch (IOException | RuntimeException e) {
            throw new Far("its app gives it from its start only");
        }
    }

    /** size bytes at a place, fewer at the end of the file. */
    static byte[] at(Source old, long from, int size, long[] whole) throws IOException {
        try (OldPieces p = new OldPieces(old)) {
            whole[0] = p.file.size();
            p.file.position(from);
            byte[] b = new byte[size];
            int got = p.fill(b, size);
            return got == size ? b : java.util.Arrays.copyOf(b, got);
        }
    }

    private int fill(byte[] b, int n) throws IOException {
        int got = 0;
        while (got < n) {
            int r = in.read(b, got, n - got);
            if (r < 0) break;
            got += r;
        }
        return got;
    }

    /** The next n bytes of the old file, all of them. */
    private void must(byte[] b, int n) throws Bad {
        try {
            if (fill(b, n) == n) return;
        } catch (IOException e) {
            throw new Bad("the last backup cannot be read: " + e.getMessage());
        }
        throw new Bad("the last backup is shorter than its list says");
    }

    private void go(long to) throws Bad {
        try {
            file.position(to);
        } catch (IOException | IllegalArgumentException e) {
            throw new Bad("the last backup cannot be read at a place: " + e.getMessage());
        }
    }

    /** Copies one part to `to`. A Bad is about the old file; any other error is about the new one. */
    void copy(Part p, OutputStream to) throws Exception {
        if (p.at < 0 || p.len < 0 || p.plain < 0 || p.sha == null || p.sha.length() != 64 || p.method != 0 && p.method != 8) throw new Bad("that is no part of a backup");
        go(p.at);
        if (p.entry) {
            must(buf, 30);
            if (buf[0] != 0x50 || buf[1] != 0x4b || buf[2] != 3 || buf[3] != 4 || u16(8) != p.method) throw new Bad("no file begins there in the last backup");
            go(p.at + 30 + u16(26) + u16(28));
        }
        MessageDigest sum = MessageDigest.getInstance("SHA-256");
        CRC32 crc = new CRC32();
        Inflater inf = p.method == 8 ? new Inflater(true) : null;
        try {
            long plain = 0;
            for (long left = p.len; left > 0; ) {
                int n = (int) Math.min(left, buf.length);
                must(buf, n);
                if (inf == null) {
                    sum.update(buf, 0, n);
                    crc.update(buf, 0, n);
                    plain += n;
                } else {
                    inf.setInput(buf, 0, n);
                    for (int got; (got = inf.inflate(out)) > 0; ) {
                        plain += got;
                        if (plain > p.plain) throw new Bad("a file in the last backup is longer than its list says");
                        sum.update(out, 0, got);
                        crc.update(out, 0, got);
                    }
                    if (inf.getRemaining() > 0 || inf.needsDictionary()) throw new Bad("a file in the last backup is damaged");
                }
                to.write(buf, 0, n);
                keepLast(n);
                left -= n;
            }
            if (inf != null && p.entry != inf.finished()) throw new Bad("a file in the last backup is damaged");
            // a chat's piece ends on a whole byte, with an empty block (its last 4 bytes): only then another can follow it
            if (!p.entry && inf != null && !(p.len >= 4 && last[0] == 0 && last[1] == 0 && last[2] == -1 && last[3] == -1)) throw new Bad("a piece in the last backup is not whole");
            if (plain != p.plain || p.crc >= 0 && crc.getValue() != p.crc || !FileSender.hex(sum.digest()).equals(p.sha)) throw new Bad("a file in the last backup is not what is on the phone");
        } catch (DataFormatException e) {
            throw new Bad("a file in the last backup is damaged: " + e.getMessage());
        } finally {
            if (inf != null) inf.end();
        }
    }

    private final byte[] last = new byte[4]; // the last four bytes copied

    private void keepLast(int n) {
        for (int i = Math.max(0, n - 4); i < n; i++) {
            System.arraycopy(last, 1, last, 0, 3);
            last[3] = buf[i];
        }
    }

    private int u16(int o) {
        return (buf[o] & 255) | (buf[o + 1] & 255) << 8;
    }

    private static void shut(InputStream s) {
        try {
            if (s != null) s.close();
        } catch (IOException ignored) {
            // it was only read
        }
    }

    @Override
    public void close() {
        shut(in);
    }
}
