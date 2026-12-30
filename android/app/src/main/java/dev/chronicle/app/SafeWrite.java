package dev.chronicle.app;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.CRC32;

/**
 * Writing over a file in a folder the user picked without losing what was in it. Opening it with "wt" empties it, so a
 * write that fails (storage full, a cloud folder offline, the app closed) left nothing of the old contents. They are
 * copied into the app's own storage first, and put back when the write fails – or, when that was not possible or the
 * app was closed in the middle, at a later start.
 *
 * <p>The one rule of a later start: the copy goes back only when the file there is, byte for byte, the app's own
 * unfinished write (own()). Whatever else is there, and whenever it cannot be told, the file there stays. No dates are
 * asked: a clock, a card moved to a computer and a provider without dates all made them lie.
 *
 * <p>Not a temporary file and a rename: a provider "may alter this name to … avoid conflicting names" (the phone's own
 * storage makes "a (1).txt"), so the old file would have to be deleted first; the new one may get another document id,
 * so other apps' grants and a cloud folder's shares and versions are lost; and a write cut short leaves a spare file in
 * the user's folder.
 */
final class SafeWrite {
    interface Contents {
        void into(OutputStream out) throws Exception;
    }

    private static final int MB = 1 << 20;
    /** A copy that found no use for this long is given up. */
    private static final long GIVE_UP_MS = 30L * 24 * 3600 * 1000;
    private static final ConcurrentHashMap<String, Object> LOCKS = new ConcurrentHashMap<>();

    private SafeWrite() {}

    // A copy (<hash of the file's address>.old):
    //   0        how long the new contents are to be (long): shorter is unfinished. In pieces, where the page did not say
    //            it, that is known only while one is being written, or after one failed; else 0, and the copy is of no
    //            use to a later start
    //   NOTE     what the app has written to the user's file, noted before each piece: its length without that piece
    //            (long), the CRC-32 of that (long), the piece's length (int), the piece (1 MB at most)
    //   ADDRESS  the file's address (writeUTF), then the old contents
    private static final int NOTE = 8, PIECE = NOTE + 20, ADDRESS = PIECE + MB;
    /** The new contents are gone, the old ones are being put back: whatever is there of them, it is done again. */
    private static final long BACK_AGAIN = Long.MAX_VALUE;

    /** One write to a file at a time: a second one would take the half-written file for the old one. */
    static Object lock(String what) {
        return LOCKS.computeIfAbsent(what, k -> new Object());
    }

    /** The same file has one lock and one copy, whichever picked folder it was reached through. */
    private static String key(Uri doc) {
        try {
            return doc.getAuthority() + "\n" + DocumentsContract.getDocumentId(doc);
        } catch (Exception e) {
            return doc.toString();
        }
    }

    private static Object lock(Uri doc) {
        return lock(key(doc));
    }

    private static File copyOf(File dir, Uri doc) {
        return new File(dir, java.util.UUID.nameUUIDFromBytes(key(doc).getBytes(java.nio.charset.StandardCharsets.UTF_8)) + ".old");
    }

    /**
     * Replaces what is in `doc`. When that fails, the old contents are back, or kept for a later start; the error says
     * which. `size` is what the provider says the old file has (0: unknown), `next` how much is written now. `pieces`: that
     * is only the first piece of the new contents, more are added later – see piece(); null: all of it. (`next` is how long
     * it gets with all of them then, or that of the first piece when nobody knows.)
     */
    static void over(ContentResolver cr, File dir, Uri doc, long size, long next, String pieces, Contents what) throws Exception {
        long page = pages;
        forget(pieces);
        synchronized (lock(doc)) {
            BACK.remove(key(doc));
            PIECES.remove(key(doc));
            starts(doc, pieces);
            File old = copyOf(dir, doc);
            // left by a write that was cut short: that is the real old file, what is there now is half of one
            boolean left = old.exists() && unfinished(cr, doc, old);
            if (!left) keep(cr, doc, size, next, old);
            if (pieces != null && page != pages) { // its tidying up is over already
                if (!left) drop(old);
                throw new IOException("the app's page was started again");
            }
            Written w = new Written();
            boolean opened = false;
            try (OutputStream out = cr.openOutputStream(doc, "wt")) {
                if (out == null) throw new IOException("could not open the file for writing");
                opened = true;
                if (left) promise(old, next);
                w.into(out, old, what);
            } catch (Throwable e) { // also no memory left
                if (!opened && !left && untouched(cr, doc, old)) {
                    drop(old);
                    throw e;
                }
                // not opened: what is there is not of this write. The next start looks at it
                throw new IOException(why(e) + (opened ? putBack(cr, doc, old) : KEPT), e);
            }
            if (pieces != null) {
                Pieces p = new Pieces(pieces, page, doc, old, w, next);
                PIECES.put(key(doc), p);
                promise(old, p.still(0));
            } else drop(old);
        }
    }

    /**
     * What is at this address is not the file a copy was kept of: that one was deleted, or a new one is being made there
     * (the phone's storage gives a new file of the same name the same address).
     */
    static void gone(File dir, Uri doc) {
        synchronized (lock(doc)) {
            BACK.remove(key(doc));
            PIECES.remove(key(doc));
            drop(copyOf(dir, doc));
        }
    }

    // ---------- a big file in pieces: the page's openPhoneWriter sends the first with append: false, the others with
    // append: true, and removes the file when one fails. It says how long the whole is with the first, if it knows.

    /**
     * A file that was written over in pieces, and the copy of what it replaced. That is kept until the next other write
     * when nobody says when the new one is whole; else until it is.
     */
    private static final class Pieces {
        /** What the page calls the file: a folder that is offline does not say its address. */
        final String name;
        /** Which start of the page writes it. */
        final long page;
        final Uri doc;
        final File old;
        final Written so;
        /** How long it is with all the pieces that went well. */
        volatile long whole;
        /** How long it gets, as the page said; not more than the first piece: unknown. */
        final long all;

        Pieces(String name, long page, Uri doc, File old, Written so, long all) {
            this.name = name;
            this.page = page;
            this.doc = doc;
            this.old = old;
            this.so = so;
            whole = so.len;
            this.all = all;
        }

        /** What the copy promises with `next` more bytes on their way: a file that is shorter is unfinished. */
        long still(long next) {
            return all > whole + next ? all : next == 0 ? 0 : whole + next;
        }

        /** For certain not all there yet. */
        boolean unfinished() {
            return all > whole;
        }

        /** The page that wrote it is gone, though the app is not: no more pieces come. */
        boolean cutOff() {
            return unfinished() && page != pages;
        }
    }

    /** By the file's key(). */
    private static final ConcurrentHashMap<String, Pieces> PIECES = new ConcurrentHashMap<>();
    /** How often the page was started. It can start again without the app: its part of the WebView ended, or Back while something still ran. */
    private static volatile long pages;

    static synchronized void pageStarted() {
        pages++;
    }

    /** Files whose old contents were put back after a failed piece, and when: the page's remove that follows is not for them. */
    private static final ConcurrentHashMap<String, Long> BACK = new ConcurrentHashMap<>();

    /** Another write begins, of `pieces` (null: not in pieces): the pieces before it are all there, unless it is known that they are not. */
    static void forget(String pieces) {
        for (Pieces p : PIECES.values()) {
            synchronized (lock(p.doc)) {
                if (p.unfinished() && !p.name.equals(pieces)) continue;
                if (PIECES.remove(key(p.doc), p) && !p.unfinished()) drop(p.old); // (not there: failed meanwhile, its copy is still needed)
            }
        }
    }

    /** Files that were written whole last: a piece of an earlier write is not added to one, and its remove is not for it. */
    private static final java.util.Set<String> WHOLE = ConcurrentHashMap.newKeySet();

    /** A write of `doc` begins, in `pieces` or (null) whole. */
    static void starts(Uri doc, String pieces) {
        if (pieces != null) WHOLE.remove(key(doc));
        else {
            if (WHOLE.size() > 5000) WHOLE.clear();
            WHOLE.add(key(doc));
        }
    }

    /**
     * The page gives up a file it writes in pieces, whatever the reason and however late: what it replaced is put back.
     * → true when nothing is to be removed: the old file is there again (or its copy waits), or somebody else's is.
     */
    static boolean giveUp(ContentResolver cr, Uri doc) {
        synchronized (lock(doc)) {
            if (BACK.remove(key(doc)) != null || WHOLE.contains(key(doc))) return true;
            Pieces p = PIECES.remove(key(doc));
            if (p == null) return false;
            if (!p.old.exists()) return true; // a start of the page has put the old file back already
            promise(p.old, p.still(1)); // unfinished, also for a later start
            putBack(cr, doc, p.old);
            return true;
        }
    }

    /** A further piece, `next` long, at the end of `doc`; when it fails, undo() is to follow. */
    static void piece(ContentResolver cr, Uri doc, long next, Contents what) throws Exception {
        synchronized (lock(doc)) {
            Pieces p = PIECES.get(key(doc));
            if (p != null && p.cutOff()) throw new IOException("the app's page was started again"); // the old contents may be back already
            if (p == null && WHOLE.contains(key(doc))) throw new IOException("the file was written by something else meanwhile");
            try (OutputStream out = cr.openOutputStream(doc, "wa")) {
                if (out == null) throw new IOException("could not open the file for writing");
                if (p == null) {
                    what.into(out);
                    return;
                }
                promise(p.old, p.still(next));
                p.so.into(out, p.old, what);
            }
            p.whole = p.so.len;
            promise(p.old, p.still(0));
        }
    }

    /**
     * A further piece of `name`, `next` long, could not be written, whatever the reason (a folder that went offline does
     * not even find the file): when the first one replaced a file, that is put back. → how it went, for the end of the error.
     */
    static String undo(ContentResolver cr, String name, long next) {
        Pieces p = null;
        for (Pieces one : PIECES.values()) if (one.name.equals(name)) p = one;
        if (p == null) return "";
        synchronized (lock(p.doc)) {
            // (another write began meanwhile, or the user deleted it, or a start of the page has put the old one back)
            if (!PIECES.remove(key(p.doc), p)) return "";
            if (!p.old.exists()) {
                BACK.put(key(p.doc), System.nanoTime()); // it is back already: the page's remove is not for it
                return "";
            }
            promise(p.old, p.still(next)); // a file without this piece is unfinished
            String how = putBack(cr, p.doc, p.old);
            BACK.put(key(p.doc), System.nanoTime()); // (from now: putting back a big file takes a while)
            return how;
        }
    }

    /** The page's remove comes at once. */
    static long undoneMs = 30_000;

    /** The page removes a file it could not finish: true when the old one was put back there, so nothing is to be removed. */
    static boolean undone(Uri doc) {
        Long then = BACK.remove(key(doc));
        return then != null && System.nanoTime() - then < undoneMs * 1_000_000;
    }

    // ---------- after the app was closed in the middle ----------

    /** Puts back what a write that was cut short had taken away. Slow: not on the screen's thread. */
    static void recover(ContentResolver cr, File dir) {
        File[] all = dir.listFiles();
        if (all == null) return;
        for (File f : all) {
            if (!f.getName().endsWith(".old")) { // a copy that was not whole yet: its file was not touched
                if (age(f) > 3_600_000) drop(f);
                continue;
            }
            try {
                Uri doc;
                try (DataInputStream in = contents(f)) {
                    doc = Uri.parse(in.readUTF());
                }
                synchronized (lock(doc)) {
                    Pieces p = PIECES.get(key(doc));
                    // the page was started again, not the app: only what is known to be cut off is looked at
                    if (p != null && p.old.equals(f) && !p.cutOff()) continue;
                    if (!f.exists()) continue; // that write went on and is done
                    long next = promised(f), own = next == 0 ? 0 : own(cr, doc, f);
                    // the new contents did arrive, as far as anybody can know; or the old ones are there still; or it was in doubt for too long
                    if (own >= next || (own < 0 && (untouched(cr, doc, f) || age(f) > GIVE_UP_MS))) drop(f);
                    else if (own >= 0) putBack(cr, doc, f);
                }
            } catch (IOException e) { // it cannot be read
                if (age(f) > GIVE_UP_MS) drop(f);
            }
        }
    }

    private static long age(File f) {
        long at = f.lastModified();
        return at == 0 ? 0 : System.currentTimeMillis() - at; // (0: it is gone, or another one is being made there)
    }

    private static boolean unfinished(ContentResolver cr, Uri doc, File old) throws IOException {
        long own = own(cr, doc, old, true);
        return own >= 0 && own < promised(old);
    }

    /**
     * How long `doc` is when it holds exactly what the app has written to it, and nothing else; an empty file is 0, there
     * is nothing in it to lose. -1: something else is there, or it cannot be told – the provider does not answer, does
     * not say how long the file is, or gives fewer bytes than it says.
     */
    private static long own(ContentResolver cr, Uri doc, File old) {
        return own(cr, doc, old, false);
    }

    private static long own(ContentResolver cr, Uri doc, File old, boolean unsized) {
        long note = noted(cr, doc, old, unsized);
        try {
            return note < 0 && promised(old) == BACK_AGAIN ? begins(cr, doc, old, unsized) : note;
        } catch (IOException e) {
            return -1;
        }
    }

    /** A beginning of the old contents, from a putting back that was cut short: how long; else -1. */
    private static long begins(ContentResolver cr, Uri doc, File old, boolean unsized) {
        try (InputStream a = cr.openInputStream(doc); DataInputStream b = contents(old)) {
            if (a == null) return -1;
            b.readUTF();
            long size = sizeOf(cr, doc), done = 0;
            byte[] is = new byte[1 << 16], was = new byte[1 << 16];
            for (int n; (n = a.read(is)) > 0; done += n) {
                b.readFully(was, 0, n);
                for (int i = 0; i < n; i++) if (is[i] != was[i]) return -1;
            }
            return done == size || unsized && size < 0 ? done : -1;
        } catch (Exception e) {
            return -1;
        }
    }

    private static long noted(ContentResolver cr, Uri doc, File old, boolean unsized) {
        try (RandomAccessFile f = new RandomAccessFile(old, "r")) {
            f.seek(NOTE);
            long before = f.readLong(), sum = f.readLong(), size = sizeOf(cr, doc);
            byte[] piece = new byte[f.readInt()];
            f.readFully(piece);
            boolean any = unsized && size < 0;
            if (any) size = before + piece.length;
            if (size != 0 && (size < before || size > before + piece.length)) return -1; // (not even read)
            CRC32 crc = new CRC32();
            byte[] buf = new byte[1 << 16];
            long done = 0;
            try (InputStream in = cr.openInputStream(doc)) {
                if (in == null) return -1;
                for (int n; (n = in.read(buf, 0, (int) (done < before ? Math.min(buf.length, before - done) : buf.length))) > 0; done += n) {
                    if (done + n > size) return -1;
                    if (done < before) crc.update(buf, 0, n);
                    else for (int i = 0, at = (int) (done - before); i < n; i++) if (buf[i] != piece[at + i]) return -1;
                }
            }
            return (done == size || any && (done == 0 || done >= before)) && (done == 0 || crc.getValue() == sum) ? done : -1;
        } catch (Exception e) {
            return -1;
        }
    }

    /** As the provider says; -1: it does not, or does not answer. */
    private static long sizeOf(ContentResolver cr, Uri doc) {
        try (Cursor c = cr.query(doc, new String[] { DocumentsContract.Document.COLUMN_SIZE }, null, null, null)) {
            return c != null && c.moveToFirst() && !c.isNull(0) ? c.getLong(0) : -1;
        }
    }

    /** Are the old contents all there still? */
    private static boolean untouched(ContentResolver cr, Uri doc, File old) {
        try (InputStream a = cr.openInputStream(doc); DataInputStream b = contents(old)) {
            if (a == null) return false;
            b.readUTF();
            byte[] is = new byte[1 << 16], was = new byte[1 << 16];
            for (int n; (n = a.read(is)) > 0; ) {
                b.readFully(was, 0, n);
                for (int i = 0; i < n; i++) if (is[i] != was[i]) return false;
            }
            return b.read() < 0;
        } catch (Exception e) {
            return false;
        }
    }

    // ---------- the copy ----------

    private static DataInputStream contents(File old) throws IOException {
        FileInputStream in = new FileInputStream(old);
        try {
            in.getChannel().position(ADDRESS);
            return new DataInputStream(in);
        } catch (Throwable e) {
            in.close();
            throw e;
        }
    }

    private static void keep(ContentResolver cr, Uri doc, long size, long next, File old) throws Exception {
        File dir = old.getParentFile(), tmp = new File(old.getPath() + ".tmp");
        // (made first: two writes at once, and the other one has just made it)
        if (!dir.mkdirs() && !dir.isDirectory()) throw new IOException("no room to keep the old file until the new one is whole");
        if (size > 0 && dir.getUsableSpace() < size + 16L * MB) throw new IOException("not enough free space to keep the old file until the new one is whole – delete the old one first");
        try (InputStream in = cr.openInputStream(doc); RandomAccessFile out = new RandomAccessFile(tmp, "rw")) {
            if (in == null) throw new IOException("the old file could not be read");
            out.setLength(0);
            out.writeLong(next);
            out.seek(ADDRESS); // (what is skipped takes no room)
            out.writeUTF(doc.toString());
            long done = 0;
            byte[] buf = new byte[(int) Math.min(MB, Math.max(size, 1 << 16))];
            for (int n; (n = in.read(buf)) > 0; done += n) out.write(buf, 0, n);
            if (done < size) throw new IOException("the old file could not be kept (only " + done + " of " + size + " bytes could be read)");
            if (!tmp.renameTo(old)) throw new IOException("the old file could not be kept");
            out.getFD().sync(); // on the disk, under its name, before the user's file is emptied: the battery can run out too
        } catch (Throwable e) {
            drop(tmp);
            throw e;
        }
    }

    private static long promised(File old) throws IOException {
        try (RandomAccessFile f = new RandomAccessFile(old, "r")) {
            return f.readLong();
        }
    }

    private static void promise(File old, long next) {
        try (RandomAccessFile f = new RandomAccessFile(old, "rw")) {
            f.writeLong(next);
        } catch (IOException ignored) {
            // only a later start asks for it: no reason to fail a write
        }
    }

    /** What the app has written to one file of the user so far: own() knows it by that. */
    private static final class Written {
        private long len;
        private final CRC32 sum = new CRC32();

        void into(OutputStream out, File old, Contents what) throws Exception {
            try (RandomAccessFile copy = new RandomAccessFile(old, "rw")) {
                what.into(new OutputStream() {
                    @Override
                    public void write(int b) throws IOException {
                        write(new byte[] { (byte) b }, 0, 1);
                    }

                    @Override
                    public void write(byte[] b, int off, int all) throws IOException {
                        for (int n; all > 0; off += n, all -= n) {
                            n = Math.min(all, MB);
                            note(copy, b, off, n);
                            out.write(b, off, n);
                            sum.update(b, off, n);
                            len += n;
                        }
                    }
                });
            }
        }

        /** Closed anywhere in here, the copy still tells: the file is at the end of the piece before, and that is what either says. */
        private void note(RandomAccessFile copy, byte[] b, int off, int n) {
            try {
                copy.seek(NOTE);
                copy.write(ByteBuffer.allocate(PIECE - NOTE).putLong(len).putLong(sum.getValue()).putInt(n).array());
                copy.write(b, off, n);
            } catch (IOException ignored) {
                // no room: the write itself can still go well. The copy just does not go back at a later start
            }
        }
    }

    private static final String KEPT = " – the old file is kept in the app and put back when the app starts again, unless the file is changed until then";

    /** → how it went, for the end of the error. */
    private static String putBack(ContentResolver cr, Uri doc, File old) {
        try (DataInputStream in = contents(old)) {
            in.readUTF();
            try (OutputStream out = cr.openOutputStream(doc, "wt")) {
                if (out == null) throw new IOException("could not open the file for writing");
                promise(old, BACK_AGAIN); // not before: until then the new contents may be there, and whole
                byte[] buf = new byte[1 << 16];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n); // (no note: the unfinished write may still be there)
            }
            drop(old);
            return " – the old file is back";
        } catch (Throwable e) {
            return KEPT;
        }
    }

    /** All of `b`, a megabyte at a time. */
    static Contents of(byte[] b) {
        return (out) -> {
            for (int i = 0; i < b.length; i += MB) out.write(b, i, Math.min(MB, b.length - i));
        };
    }

    static String why(Throwable e) {
        return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
    }

    private static void drop(File f) {
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
