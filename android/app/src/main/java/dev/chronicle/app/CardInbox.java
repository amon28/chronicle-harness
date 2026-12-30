package dev.chronicle.app;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Decision 746: what a character site handed over, kept until the app says that it is stored. Android can close the app
 * between the two; the next start takes it from here. One file each: f-<time>-<number>-<tap>-<name> for a download,
 * l-<time>-<number>-<tap>-link for a page's address; tap: so many ms before that time it was tapped, or n (no tap known). No Android types, so it is tested as it is.
 */
final class CardInbox {
    /** So many times it is read again after the app was closed. Then it goes: a file that closes the app each time must not do so for ever. */
    static final int TRIES = 3;
    private static final Pattern ID = Pattern.compile("^([fl])-(\\d{1,15})-(\\d{1,9})-(\\d{1,9}|n)-([\\p{L}\\p{M}\\p{N}_.\\-]{1,90})$");
    private static int count = 0;

    static final class Item {
        final String id, name;
        final long at, tap; // tap: when the button was tapped that brought it, 0: not known
        final boolean link;
        private final int n;

        private Item(Matcher m) {
            id = m.group();
            link = m.group(1).equals("l");
            at = Long.parseLong(m.group(2));
            n = Integer.parseInt(m.group(3));
            tap = m.group(4).equals("n") ? 0 : at - Long.parseLong(m.group(4));
            name = m.group(5);
        }
    }

    private final File dir;

    CardInbox(File dir) {
        this.dir = dir;
    }

    static Item item(String id) {
        Matcher m = ID.matcher(id == null ? "" : id);
        return m.matches() ? new Item(m) : null;
    }

    /** → its id */
    String file(byte[] bytes, String name, long at, long tap) throws IOException {
        String n = (name == null ? "" : name).replaceAll("[^\\p{L}\\p{M}\\p{N}_.\\-]+", "_");
        if (n.isEmpty()) n = "card";
        // its end is kept: .png, .json. A file's name has room for 255 bytes, and a Japanese letter takes three
        while (n.length() > 90 || n.getBytes(StandardCharsets.UTF_8).length > 180) n = n.substring(n.offsetByCodePoints(0, 1));
        return put("f", n, bytes, at, tap);
    }

    String link(String url, long at) throws IOException {
        return put("l", "link", url.getBytes(StandardCharsets.UTF_8), at, at); // (the app's own button)
    }

    private String put(String kind, String name, byte[] bytes, long at, long tap) throws IOException {
        synchronized (CardInbox.class) {
            dir.mkdirs();
            String id;
            do id = kind + "-" + at + "-" + (++count) + "-" + (tap > 0 && tap <= at && at - tap < 1000000000 ? at - tap : "n") + "-" + name;
            while (new File(dir, id).exists());
            // whole or not at all: written under another name first
            File part = new File(dir, "part-" + id);
            try (FileOutputStream o = new FileOutputStream(part)) {
                o.write(bytes);
                o.getFD().sync();
            } catch (IOException e) {
                part.delete();
                throw e;
            }
            if (!part.renameTo(new File(dir, id))) {
                part.delete();
                throw new IOException("could not be kept");
            }
            return id;
        }
    }

    byte[] read(String id) throws IOException {
        if (item(id) == null) throw new IOException("no such download");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (FileInputStream in = new FileInputStream(new File(dir, id))) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    /** Stored in the app, or answered. */
    void done(String id) {
        if (item(id) == null) return;
        new File(dir, id).delete();
        new File(dir, "tries-" + id).delete();
    }

    /** It is about to be imported again: counted before, as it may be what closes the app. */
    void tried(String id) {
        if (item(id) == null || !new File(dir, id).exists()) return;
        try (FileOutputStream o = new FileOutputStream(new File(dir, "tries-" + id), true)) {
            o.write('.');
        } catch (IOException ignored) {
        }
    }

    /** What is still here, the oldest first. */
    List<Item> left() {
        List<Item> out = new ArrayList<>();
        String[] names = dir.list();
        if (names == null) return out;
        List<String> all = Arrays.asList(names);
        for (String name : names) {
            Item it = item(name);
            if (it == null) {
                // half written when the app was closed, or the count of a download that is gone
                boolean half = name.startsWith("part-") && System.currentTimeMillis() - new File(dir, name).lastModified() > 600000;
                if (half || (name.startsWith("tries-") && !all.contains(name.substring(6)))) new File(dir, name).delete();
                continue;
            }
            File t = new File(dir, "tries-" + name);
            if (t.length() >= TRIES) {
                done(name);
                continue;
            }
            out.add(it);
        }
        out.sort((a, b) -> a.at != b.at ? Long.compare(a.at, b.at) : Integer.compare(a.n, b.n));
        return out;
    }
}
