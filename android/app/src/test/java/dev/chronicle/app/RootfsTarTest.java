package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Arrays;
import java.util.Random;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.GZIPOutputStream;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** The installer of Linux (decision 190): every file of the image, whole, and nothing outside its folder. */
public class RootfsTarTest {
    private File dir;
    private Path root;
    private ByteArrayOutputStream tar;

    @Before
    public void up() throws IOException {
        dir = Files.createTempDirectory("rootfs").toFile().getCanonicalFile();
        root = new File(dir, "linux").toPath();
        tar = new ByteArrayOutputStream();
    }

    @After
    public void down() {
        OnPc.wipe(dir);
    }

    // ---------- a .tar by hand, so that a wrong reader cannot be right about its own writer ----------

    private static void put(byte[] h, int off, String s) {
        byte[] b = s.getBytes(StandardCharsets.UTF_8);
        System.arraycopy(b, 0, h, off, b.length);
    }

    private static byte[] header(char type, String name, String link, int mode, long size, long mtime) {
        byte[] h = new byte[512];
        put(h, 0, name);
        put(h, 100, String.format("%07o", mode));
        put(h, 124, String.format("%011o", size));
        put(h, 136, String.format("%011o", mtime));
        h[156] = (byte) type;
        put(h, 157, link);
        put(h, 257, "ustar");
        put(h, 263, "00");
        return h;
    }

    private void body(byte[] b) throws IOException {
        tar.write(b);
        tar.write(new byte[(512 - b.length % 512) % 512]);
    }

    private void entry(char type, String name, String link, int mode, byte[] b) throws IOException {
        tar.write(header(type, name, link, mode, b.length, 1700000000L));
        body(b);
    }

    private void file(String name, String text) throws IOException {
        entry('0', name, "", 0644, text.getBytes(StandardCharsets.UTF_8));
    }

    private void link(String name, String to) throws IOException {
        entry('2', name, to, 0777, new byte[0]);
    }

    private void folder(String name, int mode) throws IOException {
        entry('5', name, "", mode, new byte[0]);
    }

    private File packed() throws IOException {
        ByteArrayOutputStream z = new ByteArrayOutputStream();
        try (GZIPOutputStream g = new GZIPOutputStream(z)) {
            g.write(tar.toByteArray());
            g.write(new byte[1024]);
        }
        File f = new File(dir, "image.tar.gz");
        Files.write(f.toPath(), z.toByteArray());
        return f;
    }

    private int unpack() throws IOException {
        return RootfsTar.extract(packed(), root.toFile(), null);
    }

    private String text(String name) throws IOException {
        return new String(Files.readAllBytes(root.resolve(name)), StandardCharsets.UTF_8);
    }

    private String mode(String name) throws IOException {
        return PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve(name)));
    }

    private static String repeat(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < n; i++) b.append(s);
        return b.toString();
    }

    // ---------- what is in the image comes out ----------

    @Test
    public void filesFoldersLinksWithTheirModesAndDates() throws IOException {
        folder("./", 0755);
        folder("./usr/", 0755);
        folder("./usr/bin/", 0755);
        entry('0', "./usr/bin/sh", "", 0755, "#!".getBytes());
        entry('0', "./usr/secret", "", 0600, new byte[0]);
        link("./bin", "usr/bin");
        file("etc/full", repeat("x", 512)); // exactly one block: no padding after it
        file("etc/next", "read from the right place");
        unpack();
        assertEquals("#!", text("usr/bin/sh"));
        assertEquals("rwxr-xr-x", mode("usr/bin/sh"));
        assertEquals("rw-------", mode("usr/secret"));
        assertEquals(0, Files.size(root.resolve("usr/secret")));
        assertEquals("usr/bin", Files.readSymbolicLink(root.resolve("bin")).toString());
        assertEquals("#!", text("bin/sh"));
        assertEquals(512, Files.size(root.resolve("etc/full")));
        assertEquals("read from the right place", text("etc/next"));
        assertEquals(1700000000000L, root.resolve("usr/bin/sh").toFile().lastModified());
        assertEquals("a folder keeps its date though files went into it", 1700000000000L, root.resolve("usr/bin").toFile().lastModified());
    }

    @Test
    public void aFolderThatMayNotBeWrittenIsStillFilled() throws IOException {
        folder("locked/", 0555);
        file("locked/inside", "in");
        unpack();
        assertEquals("in", text("locked/inside"));
        // the app owns it: it must be able to delete it again (Trees.delete, the next install)
        assertEquals("rwxr-xr-x", mode("locked"));
    }

    @Test
    public void longNamesOfAllThreeKinds() throws IOException {
        String gnu = "gnu/" + repeat("g", 150), pax = "pax/" + repeat("p", 150), to = repeat("t/", 70) + "end";
        entry('L', "././@LongLink", "", 0, (gnu + "\0").getBytes(StandardCharsets.UTF_8));
        file("gnu/cut", "1");
        entry('K', "././@LongLink", "", 0, (to + "\0").getBytes(StandardCharsets.UTF_8));
        link("far", "t/cut");
        String rec = " path=" + pax + "\n";
        int len = rec.getBytes(StandardCharsets.UTF_8).length;
        len += String.valueOf(len + 3).length();
        entry('x', "PaxHeaders/x", "", 0, (len + rec).getBytes(StandardCharsets.UTF_8));
        file("pax/cut", "2");
        byte[] h = header('0', repeat("n", 100), "", 0644, 1, 0); // ustar: the folder in its own field, a name with no zero after it
        put(h, 345, "pre/fix");
        tar.write(h);
        body("3".getBytes());
        file("after", "4"); // a long name is for one entry only
        unpack();
        assertEquals("1", text(gnu));
        assertEquals("2", text(pax));
        assertEquals("3", text("pre/fix/" + repeat("n", 100)));
        assertEquals("4", text("after"));
        assertEquals(to, Files.readSymbolicLink(root.resolve("far")).toString());
    }

    @Test
    public void sizesInOtherSpellings() throws IOException {
        byte[] h = header('0', "big", "", 0644, 0, 0); // base-256, as GNU tar writes 8 GB and more
        Arrays.fill(h, 124, 136, (byte) 0);
        h[124] = (byte) 0x80;
        h[134] = 2; // 2 · 256 + 88 = 600
        h[135] = 88;
        tar.write(h);
        body(repeat("b", 600).getBytes());
        entry('x', "PaxHeaders/x", "", 0, "12 size=700\n".getBytes());
        tar.write(header('0', "pax", "", 0644, 0, 0)); // the size is only in the pax header
        body(repeat("p", 700).getBytes());
        byte[] s = header('0', "spaces", "", 0644, 0, 0);
        put(s, 124, "         5 \0");
        tar.write(s);
        body("12345".getBytes());
        file("after", "still in step");
        unpack();
        assertEquals(600, Files.size(root.resolve("big")));
        assertEquals(700, Files.size(root.resolve("pax")));
        assertEquals("12345", text("spaces"));
        assertEquals("still in step", text("after"));
    }

    @Test
    public void aHardLinkIsACopyOfItsOwn() throws IOException {
        entry('0', "usr/bin/perl", "", 0755, "perl".getBytes());
        entry('1', "usr/bin/perl5", "usr/bin/perl", 0755, new byte[0]);
        unpack();
        assertEquals("perl", text("usr/bin/perl5"));
        assertEquals("rwxr-xr-x", mode("usr/bin/perl5"));
        Files.write(root.resolve("usr/bin/perl5"), "other".getBytes());
        assertEquals("perl", text("usr/bin/perl"));
    }

    @Test
    public void aHardLinkToASymbolicLinkIsThatLink() throws IOException {
        file("lib/real.so.1", "so");
        link("lib/a.so", "real.so.1");
        entry('1', "lib/b.so", "lib/a.so", 0777, new byte[0]);
        unpack();
        assertTrue("lib/b.so is missing", Files.isSymbolicLink(root.resolve("lib/b.so")));
        assertEquals("so", text("lib/b.so"));
    }

    @Test
    public void aNameTwiceIsTheLastOne() throws IOException {
        folder("lib/", 0755);
        file("lib/old", "old");
        link("lib", "usr/lib"); // a folder that became a link (Debian's merged /usr)
        file("a", "a long first text");
        file("a", "2");
        file("b", "was a file");
        folder("b/", 0755);
        file("b/in", "now a folder");
        unpack();
        assertTrue(Files.isSymbolicLink(root.resolve("lib")));
        assertEquals("2", text("a"));
        assertEquals("now a folder", text("b/in"));
    }

    @Test
    public void devicesAndLayerMarksAreLeftOut() throws IOException {
        entry('3', "dev/null", "", 0666, new byte[0]);
        entry('6', "run/pipe", "", 0666, new byte[0]);
        file("var/.wh.gone", "");
        file("etc/ok", "ok");
        unpack();
        assertFalse(Files.exists(root.resolve("dev/null"), LinkOption.NOFOLLOW_LINKS));
        assertFalse(Files.exists(root.resolve("run/pipe"), LinkOption.NOFOLLOW_LINKS));
        assertFalse(Files.exists(root.resolve("var/.wh.gone")));
        assertEquals("ok", text("etc/ok"));
    }

    // ---------- nothing outside the folder ----------

    /** Everything beside the image's folder, with its content: must be the same after unpacking. */
    private String outside() throws IOException {
        StringBuilder b = new StringBuilder();
        File[] l = dir.listFiles();
        assertNotNull(l);
        Arrays.sort(l);
        for (File f : l) {
            if (f.getName().equals("linux") || f.getName().equals("image.tar.gz")) continue;
            b.append(f.getName()).append(' ').append(Files.getPosixFilePermissions(f.toPath()));
            if (f.isFile()) b.append('=').append(new String(Files.readAllBytes(f.toPath())));
            else b.append(Arrays.toString(f.list())).append(f.lastModified());
            b.append('\n');
        }
        return b.toString();
    }

    /** A folder's place is remembered from one file to the next: not past a link that takes its name. */
    @Test
    public void aFolderThatBecomesALinkBetweenItsFiles() throws IOException {
        file("a/b/one", "1");
        link("a", "c"); // a/b and what was in it goes
        file("a/b/two", "2");
        link("a", "/d");
        file("a/b/three", "3");
        unpack();
        assertEquals("2", text("c/b/two"));
        assertEquals("3", text("d/b/three"));
        assertEquals("[three]", Arrays.toString(root.resolve("d/b").toFile().list()));
        assertEquals("[two]", Arrays.toString(root.resolve("c/b").toFile().list()));
    }

    /** The same, by a link made inside that very folder: "m" is the folder above what "way" names. */
    @Test
    public void aFolderThatMovesByALinkInIt() throws IOException {
        folder("k", 0755);
        folder("s/t", 0755);
        link("way", "k");
        link("m", "way/..");
        file("m/one", "1");
        link("m/way", "s/t");
        file("m/two", "2");
        unpack();
        assertEquals("1", text("one"));
        assertEquals("2", text("s/two"));
    }

    /** systemd has such units; "\\" is a letter like any other in a Linux name. */
    @Test
    public void aBackslashIsPartOfTheName() throws IOException {
        file("units/system-a\\x2db.slice", "unit");
        unpack();
        assertEquals("[system-a\\x2db.slice]", Arrays.toString(root.resolve("units").toFile().list()));
        assertEquals("unit", text("units/system-a\\x2db.slice"));
    }

    @Test
    public void namesThatLeadOutAreSkippedWithWhatTheyHold() throws IOException {
        Files.write(new File(dir, "mine").toPath(), "mine".getBytes());
        String was = outside();
        file("../mine", repeat("evil", 200));
        file("a/../../mine", "evil");
        file("/../mine", "evil");
        entry('1', "stolen", "../mine", 0644, new byte[0]);
        file("/etc/abs", "inside");
        unpack();
        assertEquals(was, outside());
        assertFalse("a hard link copied a file from outside", Files.exists(root.resolve("stolen")));
        assertEquals("inside", text("etc/abs"));
        assertEquals("nothing else, and no contents taken for entries", "[etc]", Arrays.toString(root.toFile().list()));
    }

    @Test
    public void aLinkOnTheWayNeverLeadsOut() throws IOException {
        File home = new File(dir, "home-kept");
        assertTrue(home.mkdir());
        Files.write(new File(home, "notes").toPath(), "my notes".getBytes());
        Files.write(new File(home, "secret").toPath(), "secret".getBytes());
        String was = outside();
        link("abs", home.getPath());
        file("abs/notes", "overwritten");
        file("abs/new", "new");
        link("rel", "../home-kept");
        file("rel/notes", "overwritten");
        folder("rel/made/", 0755);
        entry('1', "copied", "abs/secret", 0644, new byte[0]);
        unpack();
        assertEquals(was, outside());
        assertEquals("my notes", new String(Files.readAllBytes(new File(home, "notes").toPath())));
        assertFalse("a hard link copied a file from outside", Files.exists(root.resolve("copied")));
    }

    @Test
    public void aLinkInsideTheImageIsFollowedAsLinuxWould() throws IOException {
        folder("run/", 0755);
        link("var/run", "/run"); // absolute: the image's own /run, not the phone's
        file("var/run/pid", "1");
        link("usr/lib/far", "../../../../../opt/far"); // more ".." than folders: the root is the end, as in any Linux
        file("usr/lib/far/up", "3");
        link("bin", "usr/bin"); // its folder comes later
        file("bin/early", "2");
        unpack();
        assertEquals("1", text("run/pid"));
        assertEquals("2", text("usr/bin/early"));
        assertEquals("3", text("opt/far/up"));
    }

    @Test(timeout = 20000)
    public void aLinkToItselfEnds() throws IOException {
        link("a", "b");
        link("b", "a");
        file("a/x", "never");
        try {
            unpack();
            fail("a file below a link that leads nowhere");
        } catch (IOException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("leads to itself"));
        }
        // each link names the one before it twice: 2^40 steps if every one were followed
        tar = new ByteArrayOutputStream();
        folder("l0/", 0755);
        for (int i = 1; i <= 40; i++) link("l" + i, "l" + (i - 1) + "/../l" + (i - 1));
        file("l40/x", "never");
        try {
            unpack();
            fail("too many links");
        } catch (IOException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("leads to itself"));
        }
    }

    @Test
    public void aFolderThatBecameALinkDoesNotPassItsModeOn() throws IOException {
        File home = new File(dir, "home-kept");
        assertTrue(home.mkdir());
        Files.setPosixFilePermissions(home.toPath(), PosixFilePermissions.fromString("rwx------"));
        File sub = new File(home, "sub");
        assertTrue(sub.mkdir());
        Files.setPosixFilePermissions(sub.toPath(), PosixFilePermissions.fromString("rwx------"));
        assertTrue(home.setLastModified(1600000000000L));
        String was = outside();
        folder("x/", 0777);
        folder("x/sub/", 0777);
        link("x", home.getPath());
        unpack();
        assertEquals(was, outside());
        assertEquals("rwx------", PosixFilePermissions.toString(Files.getPosixFilePermissions(sub.toPath())));
    }

    // ---------- a damaged download ----------

    @Test
    public void aCutImageIsNeverTakenForAWholeOne() throws IOException {
        byte[] noise = new byte[20000];
        new Random(190).nextBytes(noise); // does not pack, so that the cuts fall into the file too
        entry('0', "usr/lib/a", "", 0644, noise);
        file("bin/sh", "sh");
        File whole = packed();
        byte[] b = Files.readAllBytes(whole.toPath());
        for (int n = 0; n < b.length; n += n < 64 ? 7 : 997) {
            Files.write(whole.toPath(), Arrays.copyOf(b, n));
            try {
                RootfsTar.extract(whole, root.toFile(), null);
                fail("cut at " + n + " of " + b.length + ": taken as whole");
            } catch (IOException expected) {
                // the installer says so and keeps the old Linux
            }
        }
        Files.write(whole.toPath(), b);
        assertEquals(2, RootfsTar.extract(whole, root.toFile(), null));
    }

    @Test
    public void aCutTarInsideAWholeGzip() throws IOException {
        file("a", repeat("a", 5000));
        byte[] t = tar.toByteArray();
        for (int n : new int[] { 100, 511, 700, 4000, t.length - 1 }) {
            tar = new ByteArrayOutputStream();
            tar.write(t, 0, n);
            File f = new File(dir, "image.tar.gz");
            try (GZIPOutputStream g = new GZIPOutputStream(Files.newOutputStream(f.toPath()))) {
                g.write(tar.toByteArray());
            }
            try {
                RootfsTar.extract(f, root.toFile(), null);
                fail("cut at " + n + ": taken as whole");
            } catch (IOException expected) {
                // as above
            }
        }
    }

    @Test
    public void damagedHeadersEndInAnErrorNotACrash() throws IOException {
        entry('x', "PaxHeaders/x", "", 0, "19 path=pax/file.x\n18 size=999999999\n".getBytes());
        file("pax", "1");
        entry('L', "././@LongLink", "", 0, "long/name\0".getBytes());
        file("cut", "2");
        folder("d/", 0755);
        link("l", "d");
        entry('1', "h", "cut", 0644, new byte[0]);
        byte[] good = tar.toByteArray();
        Random r = new Random(190);
        for (int k = 0; k < 400; k++) {
            byte[] bad = good.clone();
            for (int i = 0; i < 3; i++) bad[r.nextInt(bad.length)] = (byte) r.nextInt(256);
            tar = new ByteArrayOutputStream();
            tar.write(bad);
            try {
                unpack();
            } catch (IOException | RuntimeException expected) {
                // the installer says so; an Error (all memory asked for) fails this test
            }
        }
        File[] l = dir.listFiles();
        assertNotNull(l);
        assertEquals("nothing beside the image's folder", 2, l.length);
    }

    @Test
    public void progressGoesUpToTheFilesSize() throws IOException {
        byte[] noise = new byte[3 << 20];
        new Random(1).nextBytes(noise);
        entry('0', "noise", "", 0644, noise);
        File f = packed();
        AtomicLong last = new AtomicLong();
        RootfsTar.extract(f, root.toFile(), n -> {
            assertTrue(n > last.get() && n <= f.length());
            last.set(n);
        });
        assertTrue("told " + last.get() + " of " + f.length(), last.get() > f.length() / 2);
    }
}
