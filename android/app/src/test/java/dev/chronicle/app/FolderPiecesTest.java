package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.ContentResolver;
import android.content.Context;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Random;
import java.util.stream.Stream;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** A file written in pieces whose whole size the page says with the first: it is unfinished until the last one is there. */
public class FolderPiecesTest {
    private OnPc.App app;
    private PhoneFolder phone;
    private FolderPlugin plugin;
    private final byte[] old = bytes(5000, 1), next = bytes(3000, 2);

    @Before
    public void up() throws Exception {
        android.os.Build.VERSION.SDK_INT = 36;
        app = new OnPc.App();
        phone = new PhoneFolder(new File(app.dir, "phone"));
        plugin = start(app.getFilesDir());
    }

    @After
    public void down() {
        app.remove();
        android.os.Build.VERSION.SDK_INT = 0;
    }

    private FolderPlugin start(File files) throws Exception {
        Context c = new android.content.ContextWrapper(null) {
            @Override public File getFilesDir() { return files; }
            @Override public File getCacheDir() { return app.getCacheDir(); }
            @Override public ContentResolver getContentResolver() { return phone; }
        };
        FolderPlugin p = new FolderPlugin() {
            @Override public Context getContext() { return c; }
            @Override protected void notifyListeners(String event, JSObject data) {}
        };
        p.load();
        for (Thread t : Thread.getAllStackTraces().keySet()) if (t.getName().equals("folder-old")) t.join(10_000);
        return p;
    }

    /** The app is closed now and starts again: with what it has on the disk at this moment. */
    private void closedAndStarted() throws Exception {
        Path from = app.getFilesDir().toPath(), to = Files.createTempDirectory(app.dir.toPath(), "then");
        try (Stream<Path> all = Files.walk(from)) {
            for (Path p : (Iterable<Path>) all::iterator) if (Files.isRegularFile(p)) {
                Files.createDirectories(to.resolve(from.relativize(p)).getParent());
                Files.copy(p, to.resolve(from.relativize(p)));
            }
        }
        start(to.toFile());
        try (Stream<Path> all = Files.walk(to)) {
            assertEquals("copies left in the app", 0, all.filter(Files::isRegularFile).count());
        }
    }

    private static byte[] bytes(int n, int seed) {
        byte[] b = new byte[n];
        new Random(seed).nextBytes(b);
        return b;
    }

    private void put(byte[] b) throws IOException {
        Files.write(phone.dir.toPath().resolve("b.zip"), b);
    }

    private byte[] there() throws IOException {
        return Files.readAllBytes(phone.dir.toPath().resolve("b.zip"));
    }

    /** One of the three pieces; size -1: the page does not say it. */
    private String piece(int i, int size) throws Exception {
        return piece(plugin, i, size);
    }

    private String piece(FolderPlugin plugin, int i, int size) throws Exception {
        String b64 = Base64.encodeToString(Arrays.copyOfRange(next, i * 1000, i * 1000 + 1000), Base64.NO_WRAP);
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "b.zip", "base64", b64, "append", i > 0);
        if (i == 0 && size >= 0) c.getData().put("size", size);
        plugin.write(c);
        return c.error();
    }

    @Test
    public void closedBetweenTwoPiecesTheOldFileIsBack() throws Exception {
        for (int pieces = 1; pieces < 3; pieces++) {
            put(old);
            for (int i = 0; i < pieces; i++) assertEquals("", piece(i, next.length));
            closedAndStarted();
            assertArrayEquals(pieces + " of 3", old, there());
        }
    }

    /** With its last piece it is the user's: whole, or cut by him. */
    @Test
    public void aFinishedOneIsNeverPutBack() throws Exception {
        for (int left : new int[] { next.length, next.length - 1, 1000, 10, 0 }) {
            put(old);
            for (int i = 0; i < 3; i++) assertEquals("", piece(i, next.length));
            assertArrayEquals(next, there());
            put(Arrays.copyOf(next, left));
            closedAndStarted();
            assertArrayEquals(Arrays.copyOf(next, left), there());
        }
    }

    /** Nobody says the size (a backup), or a wrong one: as it was. */
    @Test
    public void withoutTheSizeNothingChanges() throws Exception {
        for (int size : new int[] { -1, 0, 999 }) {
            put(old);
            for (int i = 0; i < 2; i++) assertEquals("", piece(i, size));
            closedAndStarted();
            assertArrayEquals(size + "", Arrays.copyOf(next, 2000), there());
        }
    }

    /** Somebody else changed the half file before the app came back: theirs stays, and the copy waits. */
    @Test
    public void whatSomebodyElseWroteStays() throws Exception {
        put(old);
        assertEquals("", piece(0, next.length));
        byte[] mine = "my own text".getBytes();
        put(mine);
        start(app.getFilesDir());
        assertArrayEquals(mine, there());
    }

    private void another() throws Exception {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "note.txt", "base64", Base64.encodeToString(new byte[] { 1 }, Base64.NO_WRAP));
        plugin.write(c);
        assertEquals("", c.error());
    }

    /** Only the page is gone (its process ended, or Back while something still ran), the app is not: that is a cut too. */
    @Test
    public void thePageGoneWithoutTheAppTheOldFileIsBack() throws Exception {
        put(old);
        FolderPlugin gone = plugin;
        for (int i = 0; i < 2; i++) assertEquals("", piece(i, next.length));
        plugin = start(app.getFilesDir());
        assertArrayEquals(old, there());
        // the last thing the old page had sent comes late: not to the end of the old file
        String why = piece(gone, 2, -1);
        assertTrue(why, why.contains("the app's page was started again"));
        assertArrayEquals(old, there());
        // and the same file moved out again is whole
        for (int i = 0; i < 3; i++) assertEquals("", piece(i, next.length));
        plugin = start(app.getFilesDir());
        assertArrayEquals(next, there());
        closedAndStarted();
        assertArrayEquals(next, there());
    }

    /** The page is gone in the middle of a piece, or the folder does not answer when it starts again. */
    @Test
    public void whatThatStartCouldNotPutBackComesLater() throws Exception {
        put(old);
        assertEquals("", piece(0, next.length));
        phone.offline = true;
        plugin = start(app.getFilesDir());
        phone.offline = false;
        another(); // (it dropped the copy)
        assertArrayEquals(Arrays.copyOf(next, 1000), there());
        closedAndStarted();
        assertArrayEquals(old, there());
    }

    /** A chat saves a file between two pieces: the copy stays, for a piece that fails and for a start after it. */
    @Test
    public void anotherWriteBetweenTwoPiecesDoesNotCostTheOldFile() throws Exception {
        put(old);
        assertEquals("", piece(0, next.length));
        another();
        assertEquals("", piece(1, -1));
        another();
        closedAndStarted();
        assertArrayEquals(old, there());
        put(old);
        assertEquals("", piece(0, next.length));
        another();
        phone.room = 500;
        String why = piece(1, -1);
        phone.room = Long.MAX_VALUE;
        assertTrue(why, why.contains("kept in the app")); // (no room for it either: at the next start)
        closedAndStarted();
        assertArrayEquals(old, there());
    }

    /** …and a whole one is let go by the next write, as before. */
    @Test
    public void aWholeOneLeavesNoCopyBehind() throws Exception {
        put(old);
        for (int i = 0; i < 3; i++) {
            assertEquals("", piece(i, next.length));
            if (i < 2) another();
        }
        assertEquals(1, new File(app.getFilesDir(), "folder-old").list().length);
        another();
        assertEquals(0, new File(app.getFilesDir(), "folder-old").list().length);
        assertArrayEquals(next, there());
    }

    /** Tried again without a start in between (the page gave up): the copy is still of the real old file, not of the half one. */
    @Test
    public void aSecondTryInTheSameAppKeepsTheRealOldFile() throws Exception {
        put(old);
        assertEquals("", piece(0, next.length));
        phone.onEmptied = () -> phone.room = 500;
        phone.offlineAfterFail = true;
        String why = piece(0, next.length);
        phone.onEmptied = null;
        phone.offline = phone.offlineAfterFail = false;
        phone.room = Long.MAX_VALUE;
        assertTrue(why, why.contains("kept in the app"));
        closedAndStarted();
        assertArrayEquals(old, there());
    }

    @Test
    public void aPieceThatFailsBringsTheOldOneBack() throws Exception {
        put(old);
        assertEquals("", piece(0, next.length));
        phone.room = 500;
        String why = piece(1, -1);
        assertTrue(why, why.contains("the old file is back") || why.contains("kept in the app"));
        phone.room = Long.MAX_VALUE;
        closedAndStarted();
        assertArrayEquals(old, there());
    }

    /** Written again after it was cut off, without a start in between: the copy of the real old file is still the one. */
    @Test
    public void aSecondTryKeepsTheRealOldFile() throws Exception {
        put(old);
        assertEquals("", piece(0, next.length));
        // (the app was closed and the folder did not answer at its start)
        Path from = app.getFilesDir().toPath().resolve("folder-old"), to = Files.createTempDirectory(app.dir.toPath(), "again");
        Files.createDirectories(to.resolve("folder-old"));
        for (File f : from.toFile().listFiles()) Files.copy(f.toPath(), to.resolve("folder-old/" + f.getName()));
        phone.offline = true;
        plugin = start(to.toFile());
        phone.offline = false;
        phone.room = 500; // half of the next try, which begins with 1000 less there
        phone.onEmptied = () -> phone.room = 500;
        String why = piece(0, next.length);
        phone.onEmptied = null;
        phone.room = Long.MAX_VALUE;
        assertTrue(why, why.contains("No space left"));
        start(to.toFile());
        assertArrayEquals(old, there());
    }
}
