package dev.chronicle.app;

import java.io.File;

/**
 * A new Linux takes the old one's place, and the home folder /root stays (decision 717). An install unpacks beside the
 * old one first (rootfs-new): /root was moved away before that, so an unpacking that failed – a full disk, the app
 * closed – left a Linux with an empty home. Now only renames are between the two, and mend() ends what was cut off there.
 * A system has the names "ready" and "before" only while it is whole; what is half goes to the trash.
 */
final class LinuxSwap {
    private LinuxSwap() {}

    static final String FRESH = "rootfs-new", READY = "rootfs-ready", BEFORE = "rootfs-before", TRASH = "rootfs-trash-", HOME = "home-kept";
    private static final String OLD = "rootfs-old-"; // before decision 717: may be half deleted
    private static int count;

    static boolean whole(File rootfs) {
        return new File(rootfs, "bin/busybox").exists() || new File(rootfs, "bin/sh").exists();
    }

    /** An empty folder to unpack into – never on top of what an earlier Linux (or a failed install) left. */
    static File fresh(File linux) {
        trash(new File(linux, FRESH));
        clear(linux);
        File fresh = new File(linux, FRESH);
        if (Trees.there(fresh)) fresh = new File(linux, FRESH + "-" + System.currentTimeMillis());
        fresh.mkdirs();
        return fresh;
    }

    /** Puts the unpacked system in place, with the /root of the old one. What was before is deleted as far as it goes. */
    static void put(File linux, File fresh) throws Exception {
        File root = new File(linux, "rootfs"), home = new File(root, "root"), kept = new File(linux, HOME);
        File ready = new File(linux, READY), before = new File(linux, BEFORE);
        trash(ready);
        trash(before);
        // the home folder is never deleted here. One kept by an install that did not finish is the one to put back
        // (the /root there now is a fresh image's, or the user's: then it is set aside too, never lost)
        if (kept.isDirectory()) {
            if (home.isDirectory() && !home.renameTo(aside(linux))) throw new Exception("Could not set the home folder /root aside");
        } else if (home.isDirectory() && !home.renameTo(kept)) throw new Exception("Could not keep the home folder /root");
        // the image's own /root goes first: cut off after this, a Linux without /root is one that waits for home-kept
        if (kept.isDirectory()) Trees.delete(new File(fresh, "root"));
        if (!fresh.renameTo(ready)) throw new Exception("Could not put the new Linux in place");
        // the old one is moved aside (a rename always works, whatever is inside)
        if (root.exists() && !root.renameTo(before)) throw new Exception("Could not move the old Linux aside");
        if (!ready.renameTo(root)) throw new Exception("Could not put the new Linux in place");
        if (kept.isDirectory() && !kept.renameTo(home)) throw new Exception("Could not put the home folder /root back");
        trash(before);
        clear(linux);
    }

    /**
     * After an install that did not get to its end: a whole system is put in place when there is none, and the /root that
     * was moved away goes back into it. Only renames, so it can be done at the start of the app. → is anything left for clear()?
     */
    static boolean mend(File linux) {
        File root = new File(linux, "rootfs"), home = new File(root, "root"), kept = new File(linux, HOME);
        // cut off between the renames: the new one, else the one there was
        for (String n : new String[] {READY, BEFORE}) {
            File f = new File(linux, n);
            if (!Trees.there(root) && whole(f)) f.renameTo(root);
        }
        if (whole(root)) {
            if (kept.isDirectory() && (!Trees.there(home) || home.delete() || !home.isDirectory() || bring(kept, home))) kept.renameTo(home);
            trash(new File(linux, READY));
            trash(new File(linux, BEFORE));
        }
        // half unpacked or half deleted; out of the way of the next install before it begins, and deleted beside it
        File[] half = linux.listFiles((d, n) -> n.startsWith(FRESH) || n.startsWith(OLD));
        if (half != null) for (File f : half) trash(f);
        half = trashed(linux);
        return half != null && half.length > 0;
    }

    /**
     * You worked on in a new /root since (an install that failed before decision 717 left it empty): that one stays as it
     * is. What it does not have comes back into it, the rest into a folder there where you see it. → false: all is done
     */
    private static boolean bring(File kept, File home) {
        File[] fs = kept.listFiles();
        if (fs != null) for (File f : fs) if (!Trees.there(new File(home, f.getName()))) f.renameTo(new File(home, f.getName()));
        if (!kept.delete()) kept.renameTo(new File(home, "root-before-" + System.currentTimeMillis()));
        return false;
    }

    /** Deletes old and half unpacked systems: only what is in the trash. */
    static void clear(File linux) {
        File[] left = trashed(linux);
        if (left != null) for (File f : left) Trees.delete(f);
    }

    private static File[] trashed(File linux) {
        return linux.listFiles((d, n) -> n.startsWith(TRASH));
    }

    private static synchronized void trash(File f) {
        if (Trees.there(f)) f.renameTo(new File(f.getParentFile(), TRASH + System.currentTimeMillis() + "-" + count++));
    }

    private static File aside(File linux) {
        return new File(linux, HOME + "-" + System.currentTimeMillis());
    }
}
