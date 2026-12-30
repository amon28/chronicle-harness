package dev.chronicle.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.List;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;

/**
 * The files of the second copy of the chats (decision 758). A name is "&lt;kind&gt;.&lt;id&gt;.&lt;stamp&gt;" (copyrule.js): the newest stamp of a
 * kind and id counts. A file is written beside its place, forced to the disk and only then renamed, and the older one of the same
 * kind and id is deleted after that: closed at any moment, there is the old one, the new one or both, never half of one.
 */
final class CopyFiles {
    private static final String HALF = ".half"; // (begins with a dot: no name of ours does)
    private static final Pattern OURS = Pattern.compile("[a-z]\\.[A-Za-z0-9_%-]*\\.[0-9a-z]+"); // (once: made anew for each of 2,000 files at each write, two thirds of the time went there)

    private CopyFiles() {}

    static final class NoRoom extends IOException {
        NoRoom() {
            super("the phone's storage is nearly full");
        }
    }

    /** Only names of ours: nothing outside the folder can be named. */
    static boolean ours(String name) {
        return name != null && name.length() <= 230 && OURS.matcher(name).matches();
    }

    static File[] all(File dir) {
        File[] l = dir.listFiles((d, n) -> ours(n));
        return l == null ? new File[0] : l;
    }

    /** For the page. A folder that is there and cannot be read is no empty one: "there is no copy" lets a start begin anew, and write that over the copy. */
    static File[] read(File dir) throws IOException {
        if (dir.exists() && dir.list() == null) throw new IOException("the folder of the copy cannot be read");
        return all(dir);
    }

    /** least: how many bytes must stay free after it. */
    static void put(File dir, String name, byte[] data, long least, LongSupplier free) throws IOException {
        if (!ours(name)) throw new IOException("not a name of the copy");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("the folder of the copy cannot be made");
        long now = free.getAsLong();
        if (now >= 0 && now - data.length < least) throw new NoRoom();
        File half = new File(dir, HALF), to = new File(dir, name);
        try {
            try (FileOutputStream out = new FileOutputStream(half)) {
                out.write(data);
                out.getFD().sync(); // (else the rename can be on the disk before what is in the file)
            }
            if (!half.renameTo(to)) throw new IOException("the copy could not be put in its place");
        } catch (IOException e) {
            drop(half);
            throw e;
        }
        String key = name.substring(0, name.lastIndexOf('.') + 1);
        File[] old = dir.listFiles((d, n) -> n.startsWith(key) && !n.equals(name) && ours(n));
        if (old != null) for (File f : old) drop(f);
    }

    static byte[] get(File dir, String name) throws IOException {
        if (!ours(name)) throw new IOException("not a name of the copy");
        File f = new File(dir, name);
        byte[] b = new byte[(int) f.length()];
        try (FileInputStream in = new FileInputStream(f)) {
            int at = 0, n;
            while (at < b.length && (n = in.read(b, at, b.length - at)) > 0) at += n;
            if (at < b.length) throw new IOException("the file is shorter than it says");
        }
        return b;
    }

    /** keys: "c.&lt;id&gt;" one thing, "c" all chats; names: single files. → how many are still there. */
    static int remove(File dir, List<String> keys, List<String> names) throws IOException {
        int left = 0;
        for (File f : read(dir)) {
            String n = f.getName();
            boolean goes = names.contains(n) || keys.contains(n.substring(0, n.lastIndexOf('.'))) || keys.contains(n.substring(0, n.indexOf('.')));
            if (goes && !f.delete() && f.exists()) left++;
        }
        return left;
    }

    /** What a write that was cut off left. */
    static void tidy(File dir) {
        drop(new File(dir, HALF));
    }

    private static void drop(File f) {
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
