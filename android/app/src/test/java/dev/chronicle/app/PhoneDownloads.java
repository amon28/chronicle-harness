package dev.chronicle.app;

import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.OutputStream;
import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.CopyOnWriteArrayList;

/** The phone's Downloads beside a picked folder: an entry is pending, seen by no other app, until it is said to be finished. */
class PhoneDownloads extends PhoneFolder {
    static final String AT = "content://media/external/downloads/";
    /** The entries: number → what is known of it. Its bytes are in the file "dl-<number>". */
    final Map<Long, Map<String, Object>> rows = java.util.Collections.synchronizedMap(new TreeMap<>());
    /** Grants for single files the app may use after it was closed. */
    final List<String> held = new CopyOnWriteArrayList<>();
    final File downloads;
    /** Set: Android does not answer when an entry is to be deleted, or finished. */
    volatile boolean deaf;
    private long next = 1;
    private final PhoneFolder files;

    PhoneDownloads(File dir) {
        super(new File(dir, "folder"));
        downloads = new File(dir, "downloads");
        files = new PhoneFolder(downloads);
    }

    byte[] bytes(long id) throws java.io.IOException {
        return java.nio.file.Files.readAllBytes(new File(downloads, "dl-" + id).toPath());
    }

    /** How many bytes still fit into Downloads. */
    void roomInDownloads(long n) {
        files.room = n;
    }

    void whenDownloadsAreWritten(Runnable r) {
        files.onWrite = r;
    }

    private static Long id(Uri u) {
        return u.toString().startsWith(AT) ? Long.valueOf(u.toString().substring(AT.length())) : null;
    }

    @Override
    public synchronized Uri insert(Uri table, ContentValues v) {
        long id = next++;
        rows.put(id, new java.util.HashMap<>(v.all));
        return Uri.parse(AT + id);
    }

    @Override
    public OutputStream openOutputStream(Uri u, String mode) throws FileNotFoundException {
        Long id = id(u);
        if (id == null) return super.openOutputStream(u, mode);
        if (!rows.containsKey(id)) throw new FileNotFoundException("no entry " + id);
        try {
            new File(downloads, "dl-" + id).createNewFile();
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
        return files.openOutputStream(files.uri("dl-" + id), mode.equals("w") ? "wt" : mode);
    }

    @Override
    public int update(Uri u, ContentValues v, String where, String[] args) {
        if (deaf) throw new IllegalStateException("Android does not answer");
        rows.get(id(u)).putAll(v.all);
        return 1;
    }

    @Override
    public int delete(Uri u, String where, String[] args) {
        if (deaf) throw new IllegalStateException("Android does not answer");
        Long id = id(u);
        if (id == null) throw new IllegalArgumentException("Unknown URL " + u);
        if (where != null) { // the only one the app asks for
            if (!where.equals("is_pending=1")) throw new IllegalArgumentException(where);
            if (rows.containsKey(id) && !Integer.valueOf(1).equals(rows.get(id).get("is_pending"))) return 0;
        }
        new File(downloads, "dl-" + id).delete();
        return rows.remove(id) == null ? 0 : 1;
    }

    @Override
    public Cursor query(Uri u, String[] columns, String where, String[] args, String order) {
        Long id = id(u);
        if (id == null) return super.query(u, columns, where, args, order);
        return (Cursor) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { Cursor.class }, (p, how, a) -> {
            switch (how.getName()) {
                case "moveToFirst": return true;
                case "getString": return rows.get(id).get(columns[(Integer) a[0]]);
                case "close": return null;
                default: throw new UnsupportedOperationException(how.getName());
            }
        });
    }

    @Override
    public void takePersistableUriPermission(Uri u, int flags) {
        held.add(u.toString());
    }

    @Override
    public void releasePersistableUriPermission(Uri u, int flags) {
        held.remove(u.toString());
    }
}
