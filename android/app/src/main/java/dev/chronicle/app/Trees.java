package dev.chronicle.app;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.LinkOption;

/** Deleting a folder of the app's Linux with everything in it. */
final class Trees {
    private Trees() {}

    /** Is something there? A link counts, also one that leads nowhere (File.exists says no to it). */
    static boolean there(File f) {
        return Files.exists(f.toPath(), LinkOption.NOFOLLOW_LINKS);
    }

    /** Symbolic links are removed, never followed. → false when something could not be deleted. */
    static boolean delete(File f) {
        // looked at before anything else: Debian's links (/etc/alternatives/awk → /usr/bin/mawk) lead nowhere seen from
        // Android, "do not exist" for File.exists, and stayed – with every folder above them (decision 606)
        try {
            if (Files.isSymbolicLink(f.toPath())) return f.delete();
        } catch (java.nio.file.InvalidPathException e) {
            return f.delete(); // a name Java cannot write down: never gone into
        }
        if (!f.exists()) return true;
        // a folder the app may not read or change (a mode from the image, e.g. 0555 or 0700 as another user) is opened
        // up first: without that its files stayed, and the folder with them (a leftover /bin broke the next install)
        if (f.isDirectory()) {
            f.setReadable(true, true);
            f.setWritable(true, true);
            f.setExecutable(true, true);
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) delete(k);
        }
        return f.delete();
    }
}
