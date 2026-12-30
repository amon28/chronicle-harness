package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Decision 717: an install that is broken off, at any point, leaves the files in /root where the user finds them. */
public class LinuxSwapTest {
    @Rule
    public final TemporaryFolder tmp = new TemporaryFolder();
    private File linux;

    @Before
    public void aLinuxInUse() throws Exception {
        linux = new File(tmp.getRoot(), "linux");
        assertTrue(linux.mkdirs());
        put("rootfs/bin/sh", "old");
        put("rootfs/root/notes.txt", "mine");
    }

    private void put(String path, String text) throws Exception {
        File f = new File(linux, path);
        f.getParentFile().mkdirs();
        Files.write(f.toPath(), text.getBytes());
    }

    private String at(String path) throws Exception {
        File f = new File(linux, path);
        return f.exists() ? new String(Files.readAllBytes(f.toPath())) : null;
    }

    private File unpacked() throws Exception {
        File fresh = LinuxSwap.fresh(linux);
        put("rootfs-new/bin/sh", "new");
        put("rootfs-new/root/.bashrc", "the image's");
        return fresh;
    }

    @Test
    public void whileItUnpacksTheHomeFolderIsWhereItWas() throws Exception {
        unpacked();
        assertEquals("mine", at("rootfs/root/notes.txt"));
        // the app is closed here, and opened again: what was unpacked goes
        assertTrue(LinuxSwap.mend(linux));
        LinuxSwap.clear(linux);
        assertArrayEquals(new String[] {"rootfs"}, linux.list());
        assertEquals("mine", at("rootfs/root/notes.txt"));
    }

    @Test
    public void theNewLinuxHasTheHomeFolderOfTheOld() throws Exception {
        LinuxSwap.put(linux, unpacked());
        assertEquals("new", at("rootfs/bin/sh"));
        assertEquals("mine", at("rootfs/root/notes.txt"));
        assertArrayEquals(new String[] {"rootfs"}, linux.list());
        assertFalse(LinuxSwap.mend(linux));
    }

    @Test
    public void aFirstInstallKeepsTheImagesHome() throws Exception {
        Trees.delete(new File(linux, "rootfs"));
        LinuxSwap.put(linux, unpacked());
        assertEquals("the image's", at("rootfs/root/.bashrc"));
    }

    @Test
    public void closedBetweenTheRenamesTheHomeFolderComesBack() throws Exception {
        assertTrue(new File(linux, "rootfs/root").renameTo(new File(linux, "home-kept")));
        LinuxSwap.mend(linux);
        assertEquals("mine", at("rootfs/root/notes.txt"));
        assertFalse(new File(linux, "home-kept").exists());
    }

    @Test
    public void withoutALinuxItWaitsForTheNextInstall() throws Exception {
        assertTrue(new File(linux, "rootfs/root").renameTo(new File(linux, "home-kept")));
        Trees.delete(new File(linux, "rootfs"));
        LinuxSwap.mend(linux);
        assertEquals("mine", at("home-kept/notes.txt"));
        LinuxSwap.put(linux, unpacked());
        assertEquals("mine", at("rootfs/root/notes.txt"));
    }

    @Test
    public void aHomeFolderUsedSinceStaysAsItIs() throws Exception {
        assertTrue(new File(linux, "rootfs/root").renameTo(new File(linux, "home-kept")));
        put("home-kept/.profile", "before");
        put("rootfs/root/.profile", "since");
        LinuxSwap.mend(linux);
        assertEquals("since", at("rootfs/root/.profile"));
        assertEquals("mine", at("rootfs/root/notes.txt"));
        File[] beside = new File(linux, "rootfs/root").listFiles((d, n) -> n.startsWith("root-before-"));
        assertEquals(1, beside.length);
        assertEquals("before", new String(Files.readAllBytes(new File(beside[0], ".profile").toPath())));
        assertFalse(new File(linux, "home-kept").exists());
    }

    private void move(String from, String to) {
        assertTrue(new File(linux, from).renameTo(new File(linux, to)));
    }

    /** Cut off at every rename of put(), then the app is opened: there is a whole Linux, with the user's files. */
    @Test
    public void closedAtAnyRenameThereIsAWholeLinux() throws Exception {
        for (int cut = 1; cut <= 5; cut++) {
            Trees.delete(linux);
            aLinuxInUse();
            unpacked();
            if (cut >= 1) move("rootfs/root", "home-kept");
            Trees.delete(new File(linux, "rootfs-new/root"));
            if (cut >= 2) move("rootfs-new", LinuxSwap.READY);
            if (cut >= 3) move("rootfs", LinuxSwap.BEFORE);
            if (cut >= 4) move(LinuxSwap.READY, "rootfs");
            if (cut >= 5) move("home-kept", "rootfs/root");
            LinuxSwap.mend(linux);
            LinuxSwap.clear(linux);
            assertEquals("cut " + cut, cut < 3 ? "old" : "new", at("rootfs/bin/sh"));
            assertEquals("cut " + cut, "mine", at("rootfs/root/notes.txt"));
            assertArrayEquals("cut " + cut, new String[] {"rootfs"}, linux.list());
        }
    }

    @Test
    public void withoutTheNewOneTheOldComesBack() throws Exception {
        move("rootfs/root", "home-kept");
        move("rootfs", LinuxSwap.BEFORE);
        LinuxSwap.mend(linux);
        assertEquals("old", at("rootfs/bin/sh"));
        assertEquals("mine", at("rootfs/root/notes.txt"));
    }

    @Test
    public void aHalfUnpackedOneIsNeverPutInPlace() throws Exception {
        Trees.delete(new File(linux, "rootfs"));
        unpacked(); // bin/sh is there already, the rest not yet
        for (int start = 0; start < 2; start++) {
            LinuxSwap.mend(linux);
            assertFalse(LinuxSwap.whole(new File(linux, "rootfs")));
        }
        LinuxSwap.clear(linux);
        assertArrayEquals(new String[0], linux.list());
    }
}
