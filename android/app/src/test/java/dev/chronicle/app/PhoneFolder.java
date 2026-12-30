package dev.chronicle.app;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * A folder picked on the phone, kept in a folder of this computer. It answers as Android's own provider for the phone's
 * storage does (FileSystemProvider: "wt" empties the file when it is opened, a taken name gets " (1)"), and can fail
 * like a full disk or a cloud folder that is offline.
 */
class PhoneFolder extends ContentResolver {
    final File dir;
    /** Every question to the provider, in order: "query a.txt", "open wt a.txt"… */
    final List<String> calls = Collections.synchronizedList(new ArrayList<>());
    /** Bytes that still fit; a write past them takes what fits and then fails, like a full disk. */
    volatile long room = Long.MAX_VALUE;
    /** Nothing can be opened any more. */
    volatile boolean offline;
    /** Set: the provider goes offline in the middle of a write that runs out of room. */
    volatile boolean offlineAfterFail;
    /** Set: all bytes arrive, then the end of the write is an error and the provider is offline. */
    volatile boolean closeFails;
    /** Set: what is run each time bytes have arrived in a file. */
    volatile Runnable onWrite;
    /** At most this many bytes can be read of a file: a download that stops half-way without an error. */
    volatile long readable = Long.MAX_VALUE;
    /** Reading fails with an error after this many bytes. */
    volatile long breaksAt = Long.MAX_VALUE;
    /** The size the provider states: -2 the real one, -1 none (null). */
    volatile long states = -2;
    /** Set: files come through a pipe, as from a cloud: only from their start on. */
    volatile boolean piped;
    /** Set: the provider does not tell when a file was changed. */
    volatile boolean noTimes;

    /** The folder of this name does not answer the next time it is asked for its files. */
    volatile String silent;
    /** The file or folder of this name does not say what it is (its kind and name), until this is taken away. */
    volatile String mute;

    /** Set: what is run when a file was emptied to be written, before the first byte. */
    volatile Runnable onEmptied;

    PhoneFolder(File dir) {
        this.dir = dir;
        dir.mkdirs();
    }

    Uri tree() {
        return DocumentsContract.buildTreeDocumentUri("com.android.externalstorage.documents", "root");
    }

    Uri uri(String path) {
        return DocumentsContract.buildDocumentUriUsingTree(tree(), "root/" + path);
    }

    private File file(Uri u) {
        String id = u.toString().contains("/document/") ? DocumentsContract.getDocumentId(u) : DocumentsContract.getTreeDocumentId(u);
        return id.equals("root") ? dir : new File(dir, id.substring(5));
    }

    private String id(File f) {
        return f.equals(dir) ? "root" : "root/" + dir.toPath().relativize(f.toPath());
    }

    @Override
    public Cursor query(Uri u, String[] columns, String where, String[] args, String order) {
        File f = file(u);
        calls.add("query " + f.getName());
        if (offline || !f.exists()) return null;
        List<File> rows = new ArrayList<>();
        if (u.toString().endsWith("/children")) {
            if (f.getName().equals(silent)) {
                silent = null;
                return null;
            }
            File[] kids = f.listFiles();
            if (kids != null) Collections.addAll(rows, kids);
        } else {
            if (!f.getName().equals(mute)) rows.add(f);
        }
        int[] at = { -1 };
        return (Cursor) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { Cursor.class }, (p, how, a) -> {
            Object v = a != null && a.length == 1 && how.getName().matches("isNull|get(String|Long|Int)") ? value(rows.get(at[0]), columns[(Integer) a[0]]) : null;
            switch (how.getName()) {
                case "moveToFirst": at[0] = 0; return !rows.isEmpty();
                case "moveToNext": return ++at[0] < rows.size();
                case "getCount": return rows.size();
                case "isNull": return v == null;
                case "getString": return v == null ? null : v.toString();
                case "getLong": return v == null ? 0L : ((Number) v).longValue();
                case "getInt": return v == null ? 0 : ((Number) v).intValue();
                case "close": return null;
                case "getExtras": return null;
                default: throw new UnsupportedOperationException(how.getName());
            }
        });
    }

    private Object value(File f, String column) {
        switch (column) {
            case "document_id": return id(f);
            case "_display_name": return f.getName();
            case "mime_type": return f.isDirectory() ? "vnd.android.document/directory" : "text/plain";
            case "_size": return states == -2 ? (Long) f.length() : states == -1 ? null : (Long) states;
            case "last_modified": return noTimes ? null : (Long) f.lastModified();
            default: throw new UnsupportedOperationException(column);
        }
    }

    @Override
    public String getType(Uri u) {
        return "text/plain";
    }

    @Override
    public InputStream openInputStream(Uri u) throws FileNotFoundException {
        File f = file(u);
        calls.add("open r " + f.getName());
        if (offline) throw new FileNotFoundException("offline");
        long[] left = { readable };
        if (piped) return pipe(f);
        return new FileInputStream(f) {
            @Override
            public int read(byte[] b, int off, int len) throws IOException {
                if (left[0] <= 0) return -1;
                if (readable - left[0] >= breaksAt) throw new IOException("the connection broke");
                int n = super.read(b, off, (int) Math.min(len, left[0]));
                left[0] -= Math.max(0, n);
                return n;
            }

            @Override
            public int read(byte[] b) throws IOException {
                return read(b, 0, b.length);
            }
        };
    }

    /** As Android gives one: a FileInputStream it is too, but it says 0 bytes and cannot be read at a place (AssetFileDescriptor.createInputStream). */
    private FileInputStream pipe(File f) {
        File p = new File(System.getProperty("java.io.tmpdir"), "pipe-" + java.util.UUID.randomUUID());
        try {
            if (new ProcessBuilder("mkfifo", p.getPath()).start().waitFor() != 0) throw new IllegalStateException("no mkfifo");
            Thread t = new Thread(() -> {
                try (OutputStream out = new FileOutputStream(p); InputStream in = new FileInputStream(f)) {
                    byte[] b = new byte[1 << 16];
                    for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
                } catch (IOException ignored) {
                    // the reader went away
                }
            });
            t.setDaemon(true);
            t.start();
            return new FileInputStream(p);
        } catch (IOException | InterruptedException e) {
            throw new IllegalStateException(e);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            p.delete();
        }
    }

    private File toWrite(Uri u, String mode) throws FileNotFoundException {
        File f = file(u);
        calls.add("open " + mode + " " + f.getName());
        if (offline || !f.exists()) throw new FileNotFoundException("offline"); // (a file that was deleted is not made again)
        return f;
    }

    private int fits(int len) {
        int n = (int) Math.min(len, room);
        if (room != Long.MAX_VALUE) room -= n;
        return n;
    }

    private void written(boolean full) throws IOException {
        if (onWrite != null) onWrite.run();
        if (!full) return;
        if (offlineAfterFail) offline = true;
        throw new IOException("write failed: ENOSPC (No space left on device)");
    }

    /** Its bytes are free once it is emptied. */
    private void frees(File f) {
        if (room != Long.MAX_VALUE) room += f.length();
    }

    @Override
    public OutputStream openOutputStream(Uri u, String mode) throws FileNotFoundException {
        File f = toWrite(u, mode);
        if (!mode.equals("wt") && !mode.equals("wa")) throw new FileNotFoundException("mode " + mode);
        if (mode.equals("wt")) frees(f);
        FileOutputStream to = new FileOutputStream(f, mode.equals("wa"));
        if (mode.equals("wt") && onEmptied != null) onEmptied.run();
        return new FilterOutputStream(to) {
            @Override
            public void close() throws IOException {
                super.close();
                if (!closeFails) return;
                offline = true;
                throw new IOException("timeout");
            }

            @Override
            public void write(byte[] b, int off, int len) throws IOException {
                for (; len > 1 << 20; off += 1 << 20, len -= 1 << 20) some(b, off, 1 << 20); // the app can be closed between two
                some(b, off, len);
            }

            private void some(byte[] b, int off, int len) throws IOException {
                int n = fits(len);
                out.write(b, off, n);
                written(n < len);
            }

            @Override
            public void write(byte[] b) throws IOException {
                write(b, 0, b.length);
            }
        };
    }

    @Override
    public Uri createDocument(Uri parent, String mime, String name) throws FileNotFoundException {
        File at = file(parent), f = new File(at, name);
        calls.add("create " + name);
        if (offline) throw new FileNotFoundException("offline");
        for (int n = 1; f.exists(); n++) f = new File(at, name.replaceFirst("(\\.[^.]*)?$", " (" + n + ")$1"));
        try {
            if (mime.equals("vnd.android.document/directory") ? !f.mkdir() : !f.createNewFile()) throw new IllegalStateException("Failed to touch " + f);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return DocumentsContract.buildDocumentUriUsingTree(parent, id(f));
    }

    @Override
    public boolean deleteDocument(Uri doc) {
        File f = file(doc);
        calls.add("delete " + f.getName());
        return !offline && f.delete();
    }
}
