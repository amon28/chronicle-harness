package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Decision 606: Linux is removed whole, its links that lead nowhere too, and nothing outside it is touched. */
public class TreesTest {
    @Rule
    public final TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void linksThatLeadNowhereGoToo() throws Exception {
        File linux = tmp.newFolder("linux");
        Path alt = Files.createDirectories(linux.toPath().resolve("rootfs/etc/alternatives"));
        Files.createSymbolicLink(alt.resolve("awk"), Paths.get("/nowhere/usr/bin/mawk"));
        Files.createSymbolicLink(Files.createDirectories(linux.toPath().resolve("rootfs/root")).resolve(".link"), Paths.get("/nowhere"));
        Files.write(alt.resolve("README"), "x".getBytes());
        assertTrue(Trees.delete(linux));
        assertFalse(Trees.there(linux));
    }

    @Test
    public void aLinkToAFolderIsRemovedNotFollowed() throws Exception {
        File photos = tmp.newFolder("photos");
        Files.write(photos.toPath().resolve("cat.jpg"), "x".getBytes());
        File linux = tmp.newFolder("linux");
        Files.createSymbolicLink(linux.toPath().resolve("sdcard"), photos.toPath());
        assertTrue(Trees.delete(linux));
        assertEquals(1, photos.list().length);
    }

    @Test
    public void aDeadLinkIsThereAndNothingIsFineToDelete() throws Exception {
        Path link = tmp.getRoot().toPath().resolve("dead");
        Files.createSymbolicLink(link, Paths.get("/nowhere"));
        assertTrue(Trees.there(link.toFile()));
        assertTrue(Trees.delete(new File(tmp.getRoot(), "not-there")));
    }
}
