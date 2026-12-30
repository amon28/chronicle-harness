package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Random;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** A file in a folder the user picked is never lost to a write that fails, half a file is never taken for a whole one, no private key leaves. */
public class FolderSafetyTest {
    private OnPc.App app;
    private PhoneFolder phone;
    private FolderPlugin plugin;

    @Before
    public void up() throws IOException {
        android.os.Build.VERSION.SDK_INT = 36;
        app = new OnPc.App();
        phone = new PhoneFolder(new File(app.dir, "phone"));
        plugin = start(app.getFilesDir(), phone);
    }

    @After
    public void down() {
        app.remove();
        android.os.Build.VERSION.SDK_INT = 0;
    }

    /** The app started: its private files are in `files`. */
    private static FolderPlugin start(File files, PhoneFolder phone) {
        Context c = new android.content.ContextWrapper(null) {
            @Override public File getFilesDir() { return files; }
            @Override public File getCacheDir() { return new File(files.getParentFile(), "cache"); }
            @Override public ContentResolver getContentResolver() { return phone; }
        };
        FolderPlugin p = new FolderPlugin() {
            @Override public Context getContext() { return c; }
            @Override protected void notifyListeners(String event, JSObject data) {}
        };
        p.load();
        return p;
    }

    private static byte[] bytes(int n, int seed) {
        byte[] b = new byte[n];
        new Random(seed).nextBytes(b);
        return b;
    }

    private OnPc.Call write(String path, byte[] b, Object... more) {
        Object[] args = { "uri", phone.tree().toString(), "path", path, "base64", Base64.encodeToString(b, Base64.NO_WRAP) };
        Object[] all = Arrays.copyOf(args, args.length + more.length);
        System.arraycopy(more, 0, all, args.length, more.length);
        OnPc.Call c = new OnPc.Call(all);
        plugin.write(c);
        return c;
    }

    private void put(String path, byte[] b) throws IOException {
        Path p = phone.dir.toPath().resolve(path);
        Files.createDirectories(p.getParent());
        Files.write(p, b);
    }

    private byte[] at(String path) throws IOException {
        return Files.readAllBytes(phone.dir.toPath().resolve(path));
    }

    private String remove(String path) throws Exception {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", path);
        plugin.remove(c);
        return c.error();
    }

    private static int files(File dir) {
        File[] all = dir.listFiles();
        int n = 0;
        if (all != null) for (File f : all) n += f.isDirectory() ? files(f) : 1;
        return n;
    }

    /** Until the app keeps nothing of its own any more (it tidies up in the background when it starts). */
    private static void tidied(File files) throws InterruptedException {
        for (int i = 0; i < 200 && files(files) > 0; i++) Thread.sleep(10);
        assertEquals("copies left in the app", 0, files(files));
    }

    // ---------- write ----------

    /** Both make the folder for the old files: one of them was refused with “no room” (12 of 200 rounds on a PC). */
    @Test
    public void theFirstTwoWritesAtOnceBothGoThrough() throws Exception {
        for (int round = 0; round < 150; round++) {
            put("a.txt", bytes(20, 1));
            put("b.txt", bytes(20, 2));
            File kept = new File(app.getFilesDir(), "folder-old");
            File[] old = kept.listFiles();
            if (old != null) for (File f : old) assertTrue(f.delete());
            assertTrue(!kept.exists() || kept.delete());
            OnPc.Call a = new OnPc.Call("uri", phone.tree().toString(), "path", "a.txt", "base64", Base64.encodeToString(bytes(20, 3), Base64.NO_WRAP));
            OnPc.Call b = new OnPc.Call("uri", phone.tree().toString(), "path", "b.txt", "base64", Base64.encodeToString(bytes(20, 4), Base64.NO_WRAP));
            plugin.write(a);
            plugin.write(b);
            assertEquals("", a.error() + b.error());
        }
    }

    @Test
    public void aFileIsReplacedAndNothingElseIsLeft() throws Exception {
        byte[] big = bytes((2 << 20) + 77, 1);
        for (byte[] next : new byte[][] { "new".getBytes(), big, new byte[0], "again".getBytes() }) {
            JSObject r = write("a.txt", next).answer();
            assertEquals("a.txt", r.getString("name"));
            assertArrayEquals(next, at("a.txt"));
        }
        assertEquals(Boolean.TRUE, write("a.txt", big).answer().getBool("existed"));
        assertEquals(Boolean.FALSE, write("sub/deep/b.txt", big).answer().getBool("existed"));
        assertArrayEquals(big, at("sub/deep/b.txt"));
        assertEquals("spare files in the user's folder", 2, files(phone.dir));
        assertEquals("spare files in the app", 0, files(app.getFilesDir()));
    }

    /** Folder sync writes many files: a write must not ask the phone more than it did. */
    @Test
    public void aWriteAsksThePhoneNoMoreThanBefore() throws Exception {
        assertEquals("", write("a.txt", bytes(10, 1)).error());
        assertTrue("a new file: " + phone.calls, phone.calls.size() <= 4);
        phone.calls.clear();
        assertEquals("", write("a.txt", bytes(10, 2)).error());
        assertTrue("over an old one: " + phone.calls, phone.calls.size() <= 4);
    }

    @Test
    public void aFullPhoneKeepsTheOldFile() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        phone.room = 1000;
        String why = write("a.txt", bytes(300_000, 2)).error();
        assertTrue(why, why.contains("No space left") && why.contains("old"));
        assertArrayEquals(old, at("a.txt"));
        assertEquals(1, files(phone.dir));
        assertEquals(0, files(app.getFilesDir()));
    }

    @Test
    public void aNewFileThatFailsLeavesNoHalfOne() throws Exception {
        phone.room = 1000;
        assertTrue(write("a.txt", bytes(300_000, 2)).error().contains("No space left"));
        assertEquals(0, files(phone.dir));
    }

    @Test
    public void aFolderThatIsOfflineFromTheStartChangesNothing() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        PhoneFolder lost = new PhoneFolder(phone.dir) {
            @Override
            public java.io.OutputStream openOutputStream(Uri u, String mode) throws java.io.FileNotFoundException {
                throw new java.io.FileNotFoundException("offline");
            }
        };
        plugin = start(app.getFilesDir(), lost);
        String why = write("a.txt", bytes(10, 2)).error();
        assertEquals("Couldn't write: offline", why);
        assertArrayEquals(old, at("a.txt"));
        assertEquals("the file is as it was, so no copy is kept", 0, files(app.getFilesDir()));
    }

    @Test
    public void aFolderLostHalfWayGetsItsFileBackAtTheNextStart() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        phone.room = 1000;
        phone.offlineAfterFail = true;
        String why = write("a.txt", bytes(300_000, 2)).error();
        assertTrue(why, why.contains("kept"));
        start(app.getFilesDir(), phone); // still offline: kept on
        Thread.sleep(50);
        phone.offline = phone.offlineAfterFail = false;
        phone.room = Long.MAX_VALUE;
        start(app.getFilesDir(), phone);
        tidied(app.getFilesDir());
        assertArrayEquals(old, at("a.txt"));
    }

    /** What is on the disk when the app is closed in the middle of a write: a copy of the app's files, and of the phone's folder. */
    private File closedInTheMiddle(String path, byte[] next, long after) throws Exception {
        File files = new File(app.dir, "files-then");
        File folder = new File(app.dir, "phone-then");
        phone.onWrite = () -> {
            if (folder.exists() || new File(phone.dir, path).length() < after) return;
            copy(phone.dir, folder);
            copy(app.getFilesDir(), files);
        };
        assertEquals("", write(path, next).error());
        phone.onWrite = null;
        assertTrue(folder.exists());
        OnPc.wipe(phone.dir);
        assertTrue(folder.renameTo(phone.dir));
        return files;
    }

    private static void copy(File from, File to) {
        if (from.isDirectory()) {
            to.mkdirs();
            for (File f : from.listFiles()) copy(f, new File(to, f.getName()));
            return;
        }
        try {
            Files.copy(from.toPath(), to.toPath(), java.nio.file.StandardCopyOption.COPY_ATTRIBUTES);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    public void theAppClosedHalfWayPutsTheOldFileBackWhenItStarts() throws Exception {
        byte[] old = bytes(5000, 1);
        put("sub/a.txt", old);
        put("b.txt", old);
        File files = closedInTheMiddle("sub/a.txt", bytes(3 << 20, 2), 1);
        assertEquals("half-written", 1 << 20, at("sub/a.txt").length);
        start(files, phone);
        tidied(files);
        assertArrayEquals(old, at("sub/a.txt"));
        assertArrayEquals(old, at("b.txt"));
        assertEquals(2, files(phone.dir));
    }

    @Test
    public void theAppClosedRightAfterTheLastByteKeepsTheNewFile() throws Exception {
        put("a.txt", bytes(5000, 1));
        byte[] next = bytes(3 << 20, 2);
        File files = closedInTheMiddle("a.txt", next, next.length);
        start(files, phone);
        tidied(files);
        assertArrayEquals(next, at("a.txt"));
    }

    @Test
    public void aFileChangedByAnotherAppSinceIsLeftAlone() throws Exception {
        put("a.txt", bytes(5000, 1));
        File files = closedInTheMiddle("a.txt", bytes(3 << 20, 2), 1);
        put("a.txt", "mine".getBytes());
        assertTrue(new File(phone.dir, "a.txt").setLastModified(System.currentTimeMillis() + 3_600_000));
        started(files);
        assertArrayEquals("mine".getBytes(), at("a.txt"));
    }

    @Test
    public void aFileDeletedSinceStaysDeleted() throws Exception {
        put("a.txt", bytes(5000, 1));
        File files = closedInTheMiddle("a.txt", bytes(3 << 20, 2), 1);
        assertTrue(new File(phone.dir, "a.txt").delete());
        start(files, phone);
        Thread.sleep(100);
        assertEquals(0, files(phone.dir));
    }

    @Test
    public void aWriteAfterAClosedOneFailsBackToTheRealOldFile() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        File files = closedInTheMiddle("a.txt", bytes(3 << 20, 2), 1);
        PhoneFolder now = phone;
        phone = new PhoneFolder(now.dir);
        phone.offline = true; // the start could not put it back
        plugin = start(files, phone);
        Thread.sleep(50);
        phone.offline = false;
        phone.room = 1000;
        assertTrue(write("a.txt", bytes(2 << 20, 3)).error().contains("No space left"));
        assertArrayEquals("the half file of the closed write is not the old one", old, at("a.txt"));
        phone.room = Long.MAX_VALUE;
        byte[] next = bytes(100, 4);
        assertEquals("", write("a.txt", next).error());
        assertEquals(0, files(files));
        start(files, phone);
        assertArrayEquals(next, at("a.txt"));
    }

    @Test
    public void anOldFileThatCannotBeKeptIsNotTouched() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        phone.readable = 100; // a cloud file that stops half-way
        String why = write("a.txt", "new".getBytes()).error();
        assertTrue(why, why.contains("100 of 5000"));
        assertArrayEquals(old, at("a.txt"));
        assertEquals(0, files(app.getFilesDir()));
    }

    @Test
    public void twoWritesOfOneFileAtOnceLeaveOneWhole() throws Exception {
        put("a.txt", bytes(5000, 1));
        byte[] one = bytes(3 << 20, 2), two = bytes(3 << 20, 3);
        for (int i = 0; i < 10; i++) {
            OnPc.Call a = write("a.txt", one), b = write("a.txt", two);
            assertEquals("", a.error() + b.error());
            byte[] got = at("a.txt");
            assertTrue(Arrays.equals(one, got) || Arrays.equals(two, got));
        }
        assertEquals(0, files(app.getFilesDir()));
    }

    private static final long DAY = 24L * 3600 * 1000;

    /** The app started, and what it does then is done. */
    private FolderPlugin started(File files) throws InterruptedException {
        FolderPlugin p = start(files, phone);
        for (Thread t : Thread.getAllStackTraces().keySet()) if (t.getName().equals("folder-old")) t.join(10_000);
        return p;
    }

    /** a.txt = "OLD", a write over it was cut short, and the folder went away before it could be put back. → the copy */
    private File waiting() throws Exception {
        put("a.txt", "OLD".getBytes());
        phone.room = 1000;
        phone.offlineAfterFail = true;
        assertTrue(write("a.txt", bytes(300_000, 2)).error().contains("kept"));
        phone.room = Long.MAX_VALUE;
        phone.offlineAfterFail = false;
        File[] all = new File(app.getFilesDir(), "folder-old").listFiles();
        assertEquals(1, all.length);
        return all[0];
    }

    /** An SD card taken out, the file edited on a PC, the app started once without the card. */
    @Test
    public void aStartWithoutTheFolderDoesNotMakeTheCopyNewerThanTheUsersEdit() throws Exception {
        for (boolean closed : new boolean[] { false, true }) {
            File copy = waiting();
            if (closed) { // the app was closed in the middle of the write: the copy still says how long the new file was to be
                try (java.io.RandomAccessFile f = new java.io.RandomAccessFile(copy, "rw")) {
                    f.writeLong(300_000);
                }
            }
            long then = System.currentTimeMillis() - 3 * DAY;
            assertTrue(copy.setLastModified(then));
            put("a.txt", "my own edit".getBytes());
            assertTrue(new File(phone.dir, "a.txt").setLastModified(then + DAY));
            started(app.getFilesDir());
            assertTrue("still waiting", copy.exists());
            phone.offline = false;
            started(app.getFilesDir());
            assertArrayEquals("my own edit".getBytes(), at("a.txt"));
        }
    }

    @Test
    public void aCopyWhoseFolderNeverComesBackIsGivenUp() throws Exception {
        File copy = waiting();
        for (int days = 20; days <= 40; days += 20) {
            assertTrue(copy.setLastModified(copy.lastModified() - 20 * DAY));
            started(app.getFilesDir());
            assertEquals("after " + days + " days", days < 30, copy.exists());
        }
    }

    /** Putting back a big file takes a while, and the app can be closed in the middle of that too. */
    @Test
    public void theAppClosedWhilePuttingBackDoesItAgain() throws Exception {
        byte[] old = bytes(3 << 20, 1);
        for (int next : new int[] { 5 << 20, 100 }) { // the new one was to be longer, or shorter than what is back already
            put("a.txt", old);
            File files = closedInTheMiddle("a.txt", bytes(next, 2), 1);
            put("a.txt", Arrays.copyOf(at("a.txt"), Math.min(next, 1 << 20) - 50));
            File again = new File(app.dir, "files-again"), folder = new File(app.dir, "phone-again");
            phone.onWrite = () -> {
                if (folder.exists()) return;
                copy(phone.dir, folder);
                copy(files, again);
            };
            started(files);
            phone.onWrite = null;
            assertArrayEquals(old, at("a.txt"));
            OnPc.wipe(phone.dir);
            assertTrue(folder.renameTo(phone.dir));
            assertTrue(at("a.txt").length < old.length);
            started(again);
            assertArrayEquals(next + "", old, at("a.txt"));
            assertEquals(0, files(again));
            OnPc.wipe(files);
            OnPc.wipe(again);
        }
    }

    /** A new file of the same name has the same address on the phone's storage: the copy is not of that one. */
    @Test
    public void aFileDeletedAndWrittenAgainIsNotReplacedByTheOldOne() throws Exception {
        for (boolean byTheApp : new boolean[] { true, false }) {
            File copy = waiting();
            phone.offline = false;
            if (byTheApp) assertEquals("", remove("a.txt"));
            else assertTrue(new File(phone.dir, "a.txt").delete());
            assertEquals(!byTheApp, copy.exists());
            assertEquals("", write("a.txt", "NEW, reported as saved".getBytes()).error());
            started(app.getFilesDir());
            assertArrayEquals("NEW, reported as saved".getBytes(), at("a.txt"));
            assertEquals(0, files(app.getFilesDir()));
        }
    }

    // ---------- a later start: the old contents go back over the app's own unfinished write, and over nothing else ----------

    /** Whatever somebody else has put there, with whatever date: it stays. */
    @Test
    public void whatSomebodyElsePutThereStays() throws Exception {
        byte[] old = bytes(5000, 1), next = bytes((3 << 20) + 5, 2);
        put("a.txt", old);
        File files = closedInTheMiddle("a.txt", next, 2 << 20), copy = new File(files, "folder-old").listFiles()[0];
        byte[] half = at("a.txt");
        assertEquals(2 << 20, half.length);
        byte[] line = Arrays.copyOf(half, half.length + 10), first = half.clone(), last = half.clone();
        first[5]++;
        last[half.length - 1]++;
        byte[][] theirs = { "mine".getBytes(), line, first, last, Arrays.copyOf(half, 700_000), Arrays.copyOf(old, 3000), bytes(half.length, 9), bytes(half.length - 9, 9) };
        long now = System.currentTimeMillis();
        for (int i = 0; i < theirs.length; i++) {
            for (long date : new long[] { now - 9 * DAY, copy.lastModified(), now, now + DAY }) {
                put("a.txt", theirs[i]);
                assertTrue(new File(phone.dir, "a.txt").setLastModified(date));
                started(files);
                assertArrayEquals(i + ", " + date, theirs[i], at("a.txt"));
            }
        }
        put("a.txt", half); // and the unfinished write itself is still known
        started(files);
        assertArrayEquals(old, at("a.txt"));
    }

    /** The phone kills the app in the middle of a megabyte too; the date of the file says nothing, and may be missing. */
    @Test
    public void anUnfinishedWriteIsKnownWhereverItStopped() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        File files = closedInTheMiddle("a.txt", bytes(3 << 20, 2), 2 << 20), copy = new File(files, "folder-old").listFiles()[0];
        byte[] half = at("a.txt"), kept = Files.readAllBytes(copy.toPath());
        long now = System.currentTimeMillis();
        for (int n : new int[] { 0, 1 << 20, (1 << 20) + 1, (1 << 20) + 4096, 2 << 20 }) {
            for (long date : new long[] { 0, now - 9 * DAY, now + DAY }) {
                put("a.txt", Arrays.copyOf(half, n));
                phone.noTimes = date == 0;
                if (date > 0) assertTrue(new File(phone.dir, "a.txt").setLastModified(date));
                Files.write(copy.toPath(), kept);
                started(files);
                assertArrayEquals(n + " bytes, " + date, old, at("a.txt"));
                assertEquals(0, files(files));
            }
        }
    }

    @Test
    public void theAppClosedBeforeTheFirstByteGetsTheOldFileBack() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        File files = new File(app.dir, "files-then");
        phone.onEmptied = () -> {
            phone.onEmptied = null;
            copy(app.getFilesDir(), files);
        };
        assertEquals("", write("a.txt", bytes(300_000, 2)).error());
        put("a.txt", new byte[0]);
        assertTrue(new File(files, "folder-old").listFiles()[0].setLastModified(System.currentTimeMillis() - 600_000)); // a big one: ten minutes to keep it
        started(files);
        assertArrayEquals(old, at("a.txt"));
    }

    /** A cloud that is asked while it is offline says little: that is no reason to write over what it has. */
    @Test
    public void aProviderThatDoesNotSayEnoughKeepsItsFile() throws Exception {
        put("a.txt", bytes(5000, 1));
        byte[] next = bytes(3 << 20, 2);
        File files = closedInTheMiddle("a.txt", next, 2 << 20);
        put("a.txt", next); // it did arrive, later
        for (long states : new long[] { -1, 0, 2 << 20 }) {
            for (long readable : new long[] { 0, 1 << 20, 2 << 20, Long.MAX_VALUE }) {
                phone.states = states;
                if (states == readable) continue; // it says and gives the same: nobody can know better
                phone.readable = readable;
                started(files);
                assertArrayEquals(states + " " + readable, next, at("a.txt"));
            }
        }
        assertEquals("the copy waits", 1, files(files));
    }

    /** The app is started without the folder (an SD card taken out), then with it. */
    private void startedWithoutAndWith(File files) throws Exception {
        for (boolean offline : new boolean[] { true, false, false }) {
            phone.offline = offline;
            started(files);
        }
    }

    @Test
    public void aFinishedFileStaysAfterAStartWithoutTheFolder() throws Exception {
        byte[] next = bytes(3 << 20, 2);
        put("a.txt", bytes(5000, 1));
        File files = closedInTheMiddle("a.txt", next, next.length);
        startedWithoutAndWith(files);
        assertArrayEquals(next, at("a.txt"));
        assertEquals(0, files(files));
    }

    /** Nobody says that a file in pieces is whole. */
    @Test
    public void aFinishedFileInPiecesStaysAfterAStartWithoutTheFolder() throws Exception {
        byte[] next = bytes(2500, 2);
        for (long states : new long[] { -2, -1 }) {
            phone.states = states;
            put("b.zip", bytes(5000, 1));
            assertEquals("", pieces("b.zip", next));
            File files = new File(app.dir, "files-then" + states); // the app is closed: only its files are left
            copy(app.getFilesDir(), files);
            startedWithoutAndWith(files);
            assertArrayEquals(next, at("b.zip"));
        }
    }

    /** The copy of a write that failed serves the next write too, and that one went well: the app was closed before it could tidy up. */
    @Test
    public void aFinishedWriteAfterAFailedOneStays() throws Exception {
        waiting();
        phone.offline = false;
        byte[] next = "saved".getBytes();
        File files = closedInTheMiddle("a.txt", next, next.length);
        started(files);
        assertArrayEquals(next, at("a.txt"));
        assertEquals(0, files(files));
    }

    /** The save failed and the old file could not be put back; but all of the new one is there, by the user or late by a cloud. */
    @Test
    public void aWholeNewFileStaysAfterASaveThatFailed() throws Exception {
        byte[] next = bytes(300_000, 2);
        waiting();
        phone.offline = false;
        put("a.txt", next); // the user copied it there another way
        started(app.getFilesDir());
        assertArrayEquals(next, at("a.txt"));
        assertEquals(0, files(app.getFilesDir()));
        for (boolean pieces : new boolean[] { false, true }) { // every byte arrived, and then the answer did not
            put("a.txt", "OLD".getBytes());
            if (pieces) assertEquals("", write("a.txt", Arrays.copyOf(next, 1000), "append", false).error());
            phone.closeFails = true;
            byte[] now = pieces ? Arrays.copyOfRange(next, 1000, next.length) : next;
            assertTrue((pieces ? write("a.txt", now, "append", true) : write("a.txt", now)).error().contains("kept"));
            phone.closeFails = phone.offline = false;
            started(app.getFilesDir());
            assertArrayEquals(next, at("a.txt"));
            assertEquals(0, files(app.getFilesDir()));
        }
    }

    /** The folder's app says no once, and the file has just been changed by somebody else. */
    @Test
    public void aFileThatCouldNotBeOpenedIsNotWrittenOver() throws Exception {
        put("a.txt", "OLD".getBytes());
        byte[] newer = "newer, by a computer".getBytes();
        PhoneFolder p = new PhoneFolder(phone.dir) {
            private boolean said;

            @Override
            public java.io.OutputStream openOutputStream(Uri u, String mode) throws java.io.FileNotFoundException {
                if (said) return super.openOutputStream(u, mode);
                said = true;
                try {
                    put("a.txt", newer);
                } catch (IOException e) {
                    throw new IllegalStateException(e);
                }
                throw new java.io.FileNotFoundException("timeout");
            }
        };
        plugin = start(app.getFilesDir(), p);
        String why = write("a.txt", "NEW".getBytes()).error();
        assertTrue(why, why.contains("timeout") && why.contains("kept"));
        assertArrayEquals(newer, at("a.txt"));
        started(app.getFilesDir());
        assertArrayEquals(newer, at("a.txt"));
    }

    /** The app was not opened for a month: what is certain is still done; what is in doubt, or cannot be read, goes. */
    @Test
    public void aCopyIsTriedBeforeItIsGivenUp() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        File files = closedInTheMiddle("a.txt", bytes(3 << 20, 2), 1), dir = new File(files, "folder-old"), copy = dir.listFiles()[0];
        byte[] half = at("a.txt"), kept = Files.readAllBytes(copy.toPath());
        long then = System.currentTimeMillis() - 31 * DAY;
        assertTrue(copy.setLastModified(then));
        started(files);
        assertArrayEquals(old, at("a.txt"));
        assertEquals(0, files(files));
        for (byte[] c : new byte[][] { kept, new byte[100] }) {
            put("a.txt", Arrays.copyOf(half, half.length + 1));
            for (int days : new int[] { 29, 31 }) {
                Files.write(copy.toPath(), c);
                assertTrue(copy.setLastModified(System.currentTimeMillis() - days * DAY));
                started(files);
                assertEquals(days + " days, " + c.length, days < 30, copy.exists());
            }
        }
    }

    /** The same file through a folder and through the folder above it: the phone's storage gives it the same id. */
    @Test
    public void aFileInTwoPickedFoldersHasOneCopy() throws Exception {
        byte[] old = bytes(5000, 1);
        put("sub/a.txt", old);
        phone.room = 1000;
        phone.offlineAfterFail = true;
        assertTrue(write("sub/a.txt", bytes(300_000, 2)).error().contains("kept"));
        phone.offline = phone.offlineAfterFail = false;
        phone.room = 1000; // through the other one, and it fails again
        Uri sub = android.provider.DocumentsContract.buildTreeDocumentUri(phone.tree().getAuthority(), "root/sub");
        OnPc.Call c = new OnPc.Call("uri", sub.toString(), "path", "a.txt", "base64", Base64.encodeToString(bytes(300_000, 3), Base64.NO_WRAP));
        plugin.write(c);
        assertTrue(c.error().contains("the old file is back"));
        assertArrayEquals("not the half file of the first write", old, at("sub/a.txt"));
        assertEquals(0, files(app.getFilesDir()));
    }

    /** Both look, neither finds it; one makes it and fails, and takes away what is there. */
    @Test
    public void aNewFileThatFailsDoesNotTakeTheOtherOneAway() throws Exception {
        byte[] good = bytes(2000, 2);
        OnPc.Call[] second = new OnPc.Call[1];
        phone.onWrite = () -> {
            phone.onWrite = null;
            second[0] = write("a.txt", good);
            sleep(300);
            throw new IllegalStateException("lost");
        };
        assertTrue(write("a.txt", bytes(1000, 1)).error().contains("lost"));
        assertEquals("", second[0].error());
        assertArrayEquals(good, at("a.txt"));
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Android deletes a folder with all that is in it, and DocumentFile.listFiles() shows one that does not answer as empty – here it stops at its Log.w, on a phone it goes on (decision 768). */
    @Test public void aFolderThatDoesNotSayWhatIsInItIsNotDeleted() throws Exception {
        put("photos/a.txt", new byte[] { 1 });
        phone.silent = "photos";
        assertTrue(remove("photos").contains("does not say what is in it"));
        assertFalse(phone.calls.contains("delete photos"));
        assertNotEquals("", String.valueOf(remove("photos")));
        assertFalse(phone.calls.contains("delete photos"));
        // …nor one that does not say that it is a folder: it was deleted as a file, with all that is in it
        phone.mute = "photos";
        assertNotEquals("", String.valueOf(remove("photos")));
        assertFalse(phone.calls.contains("delete photos"));
        phone.mute = null;
        assertTrue(new File(phone.dir, "photos/a.txt").delete());
        assertEquals("", remove("photos"));
        assertFalse(new File(phone.dir, "photos").exists());
    }

    // ---------- in pieces (openPhoneWriter: append false, then true; when one fails it removes the file) ----------

    private String pieces(String path, byte[] all) throws Exception {
        for (int i = 0; i < all.length; i += 1000) {
            String e = write(path, Arrays.copyOfRange(all, i, Math.min(all.length, i + 1000)), "append", i > 0).error();
            if (!e.isEmpty()) {
                if (i > 0) assertEquals("", remove(path));
                return e;
            }
        }
        return "";
    }

    @Test
    public void piecesMakeOneFile() throws Exception {
        byte[] all = bytes(3500, 1), again = bytes(2500, 2);
        assertEquals("", pieces("b.zip", all));
        assertArrayEquals(all, at("b.zip"));
        assertEquals("", pieces("b.zip", again));
        assertArrayEquals(again, at("b.zip"));
        assertEquals("", remove("b.zip")); // the user's own wish, after a write that went well
        assertEquals(0, files(phone.dir));
        assertEquals("", write("c.txt", all).error());
        assertEquals("nothing kept once something else is written", 0, files(app.getFilesDir()));
    }

    @Test
    public void aPieceThatFailsBringsTheOldFileBackAndItStays() throws Exception {
        byte[] old = bytes(5000, 1);
        put("b.zip", old);
        phone.room = 0; // emptying the old one makes room for the first five pieces
        assertTrue(pieces("b.zip", bytes(9000, 2)).contains("No space left"));
        phone.room = Long.MAX_VALUE;
        assertArrayEquals(old, at("b.zip"));
        assertEquals(0, files(app.getFilesDir()));
        assertEquals("the next delete is the user's", "", remove("b.zip"));
        assertEquals(0, files(phone.dir));
    }

    /** While a piece is being written it is certain that the file is not whole. */
    @Test
    public void theAppClosedInTheMiddleOfAPieceGetsTheOldFileBack() throws Exception {
        byte[] old = bytes(5000, 1), first = bytes(1 << 20, 2), second = bytes(1 << 20, 3);
        for (boolean further : new boolean[] { false, true }) {
            put("b.zip", old);
            if (further) assertEquals("", write("b.zip", first, "append", false).error());
            File files = new File(app.dir, "files-then" + further), folder = new File(app.dir, "phone-then" + further);
            phone.onWrite = () -> {
                copy(phone.dir, folder);
                copy(app.getFilesDir(), files);
            };
            assertEquals("", write("b.zip", further ? second : first, "append", further).error());
            phone.onWrite = null;
            byte[] there = Files.readAllBytes(new File(folder, "b.zip").toPath());
            put("b.zip", Arrays.copyOf(there, there.length - 4096)); // the last piece is not all there
            started(files);
            assertArrayEquals(further + "", old, at("b.zip"));
            assertEquals(0, files(files));
        }
    }

    /** Moved out, one piece and all of it; nobody writes anything else, and the user edits it: shorter, or empty. */
    @Test
    public void aFinishedFileInPiecesIsTheUsersToCut() throws Exception {
        for (int pieces : new int[] { 1, 3 }) {
            byte[] all = bytes(1000 * pieces, 2);
            for (int left : new int[] { 0, 10, all.length - 1 }) {
                put("log.txt", bytes(5000, 1));
                assertEquals("", pieces("log.txt", all));
                File files = new File(app.dir, "files-then" + pieces + left);
                copy(app.getFilesDir(), files);
                put("log.txt", Arrays.copyOf(all, left));
                startedWithoutAndWith(files);
                assertArrayEquals(pieces + ", " + left, Arrays.copyOf(all, left), at("log.txt"));
                assertEquals(0, files(files));
            }
        }
    }

    /** The page removes the file whose piece failed: the old one is there again by then, whatever happened in between. */
    @Test
    public void theRemoveAfterAFailedPieceNeverTakesTheOldFile() throws Exception {
        byte[] old = bytes(5000, 1);
        long limit = SafeWrite.undoneMs;
        try {
            for (boolean slow : new boolean[] { false, true }) {
                put("b.zip", old);
                assertEquals("", write("b.zip", bytes(1000, 2), "append", false).error());
                phone.room = 4500;
                SafeWrite.undoneMs = slow ? 200 : limit;
                if (slow) phone.onEmptied = () -> sleep(300); // putting back a big file takes longer than the page's remove may
                assertTrue(write("b.zip", bytes(6000, 3), "append", true).error().contains("the old file is back"));
                phone.onEmptied = null;
                phone.room = Long.MAX_VALUE;
                if (!slow) assertEquals("", write("c.txt", old).error()); // a chat saves a file just then
                assertEquals("", remove("b.zip"));
                assertArrayEquals(old, at("b.zip"));
            }
            // but a file written since is the user's to delete
            assertEquals("", write("b.zip", bytes(1000, 2), "append", false).error());
            phone.room = 4500;
            assertTrue(write("b.zip", bytes(6000, 3), "append", true).error().contains("the old file is back"));
            phone.room = Long.MAX_VALUE;
            assertEquals("", write("b.zip", old).error());
            assertEquals("", remove("b.zip"));
            assertFalse(new File(phone.dir, "b.zip").exists());
        } finally {
            SafeWrite.undoneMs = limit;
        }
    }

    /** Android starts the page again without the app: what is tidied up then waits for the first piece, and must see that more may come. */
    @Test
    public void aStartOfThePageDuringAFirstPieceKeepsItsCopy() throws Exception {
        byte[] old = bytes(5000, 1);
        put("b.zip", old);
        phone.onWrite = () -> {
            phone.onWrite = null;
            start(app.getFilesDir(), phone);
            sleep(200);
        };
        assertEquals("", write("b.zip", bytes(1000, 2), "append", false).error());
        for (Thread t : Thread.getAllStackTraces().keySet()) if (t.getName().equals("folder-old")) t.join(10_000);
        phone.room = 4500;
        assertTrue(write("b.zip", bytes(6000, 3), "append", true).error().contains("the old file is back"));
        assertArrayEquals(old, at("b.zip"));
    }

    /** The next piece does not even find the file then. */
    @Test
    public void aFolderLostBetweenTwoPiecesGetsItsFileBackAtTheNextStart() throws Exception {
        byte[] old = bytes(5000, 1), piece = bytes(1000, 2);
        for (boolean anotherWrite : new boolean[] { false, true }) {
            put("b.zip", old);
            assertEquals("", write("b.zip", piece, "append", false).error());
            File copy = new File(app.getFilesDir(), "folder-old").listFiles()[0];
            assertTrue(copy.setLastModified(System.currentTimeMillis() - 600_000)); // a slow one: ten minutes between two
            assertEquals("", write("b.zip", piece, "append", true).error());
            phone.offline = true;
            String why = write("b.zip", piece, "append", true).error();
            assertTrue(why, why.contains("the old file is kept in the app"));
            assertFalse(remove("b.zip").isEmpty());
            phone.offline = false;
            if (anotherWrite) assertEquals("", write("c.txt", piece).error());
            started(app.getFilesDir());
            assertArrayEquals(old, at("b.zip"));
            assertEquals(0, files(app.getFilesDir()));
        }
    }

    /** A further piece is never a file of its own: that would be the end of a file, saved as the whole. */
    @Test
    public void aPieceWithoutItsFileIsAnError() throws Exception {
        for (boolean old : new boolean[] { false, true }) {
            if (old) put("b.zip", bytes(5000, 1));
            assertEquals("", write("b.zip", bytes(1000, 2), "append", false).error());
            assertTrue(new File(phone.dir, "b.zip").delete());
            String why = write("b.zip", bytes(1000, 3), "append", true).error();
            assertTrue(why, why.contains("b.zip is not there"));
            assertEquals(0, files(phone.dir));
        }
    }

    @Test
    public void aNewFileInPiecesThatFailsIsGone() throws Exception {
        phone.room = 2500;
        assertTrue(pieces("b.zip", bytes(9000, 2)).contains("No space left"));
        assertEquals(0, files(phone.dir));
    }

    // ---------- a file read by the page: a big one goes through the app's cache ----------

    private OnPc.Call read(String path) {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", path);
        plugin.read(c);
        return c;
    }

    @Test
    public void aBigReadThatFailsLeavesNothingInTheCache() throws Exception {
        byte[] b = bytes(6 << 20, 1);
        put("v.mp4", b);
        phone.breaksAt = 5 << 20;
        assertEquals("Couldn't read it: the connection broke", read("v.mp4").error());
        assertEquals(0, files(BigBytes.dir(app)));
        phone.breaksAt = Long.MAX_VALUE;
        assertArrayEquals(b, Files.readAllBytes(new File(read("v.mp4").answer().getString("path")).toPath()));
    }

    /** The app was closed in the middle of a read; and the page is started again while the app goes on. */
    @Test
    public void aStartClearsWhatAClosedAppLeftInTheCacheAndNothingElse() throws Exception {
        File left = new File(BigBytes.dir(app), "bridge-123.bin"), other = new File(app.getCacheDir(), "import/picked.bin");
        for (File f : new File[] { left, other }) {
            Files.createDirectories(f.getParentFile().toPath());
            Files.write(f.toPath(), bytes(1000, 1));
        }
        put("v.mp4", bytes(6 << 20, 1));
        File mine = new File(read("v.mp4").answer().getString("path")), pdf = new File(app.dir, "x.pdf");
        BigBytes writing = new BigBytes(app); // a download that is not done yet
        writing.write(bytes(5 << 20, 2));
        Files.write(pdf.toPath(), bytes(5 << 20, 3));
        JSObject r = new JSObject();
        BigBytes.fileInto(app, pdf, r);
        started(app.getFilesDir());
        assertFalse(left.exists());
        assertTrue(other.exists() && mine.exists() && new File(r.getString("path")).exists());
        assertEquals(3, files(BigBytes.dir(app)));
        writing.close();
    }

    // ---------- a file of Linux into the picked folder ----------

    private OnPc.Call export(String path, byte[] b) throws Exception {
        Path src = app.getFilesDir().toPath().resolve("linux/rootfs/root/x.bin");
        Files.createDirectories(src.getParent());
        Files.write(src, b);
        OnPc.Call c = new OnPc.Call("guest", "/root/x.bin", "uri", phone.tree().toString(), "path", path, "mime", "text/plain");
        plugin.exportLinuxFile(c);
        return c;
    }

    @Test
    public void anExportThatFailsKeepsTheOldFile() throws Exception {
        byte[] old = bytes(5000, 1), next = bytes(3 << 20, 2);
        put("a.txt", old);
        phone.room = 1 << 20;
        String why = export("a.txt", next).error();
        assertTrue(why, why.contains("No space left"));
        assertArrayEquals(old, at("a.txt"));
        phone.room = 1000;
        assertTrue(export("new.txt", next).error().contains("No space left"));
        assertEquals("no half file", 1, files(phone.dir));
        phone.room = Long.MAX_VALUE;
        JSObject r = export("a.txt", next).answer();
        assertEquals("a.txt", r.getString("name"));
        assertEquals(next.length, r.getLong("bytes"));
        assertArrayEquals(next, at("a.txt"));
        assertEquals("only x.bin", 1, files(app.getFilesDir()));
    }

    @Test
    public void aFileOfLinuxThatGetsShorterMeanwhileIsNotSaved() throws Exception {
        byte[] old = bytes(5000, 1);
        for (boolean there : new boolean[] { true, false }) {
            if (there) put("a.txt", old);
            phone.onWrite = () -> {
                phone.onWrite = null;
                try (java.io.RandomAccessFile f = new java.io.RandomAccessFile(new File(app.getFilesDir(), "linux/rootfs/root/x.bin"), "rw")) {
                    f.setLength(1000);
                } catch (IOException e) {
                    throw new IllegalStateException(e);
                }
            };
            String why = export(there ? "a.txt" : "b.txt", bytes(3 << 20, 2)).error();
            assertTrue(why, why.contains("became shorter"));
            assertArrayEquals(old, at("a.txt"));
            assertEquals(1, files(phone.dir));
        }
    }

    // ---------- a private key anywhere in a file ----------

    private static final String BODY = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\nMzEfYyjiWA4R4/M2bS1GB4t7NXp98C3SC6dVMvDuictGeurT8jNbvJZHtCSuYEvu\n";

    private byte[] keyAt(int at, int size, String key) {
        byte[] b = new byte[size];
        Arrays.fill(b, (byte) '.');
        System.arraycopy(key.getBytes(), 0, b, at, key.length());
        return b;
    }

    @Test
    public void aPrivateKeyIsFoundAnywhere() throws Exception {
        String no = "Could not save it: a private key is never exported";
        String key = "-----BEGIN PRIVATE KEY-----\n" + BODY;
        assertEquals("behind certificates, as in a .pem for a server", no, export("k.pem", keyAt(9000, 12000, key)).error());
        for (int at = (1 << 20) - key.length() - 1; at <= 1 << 20; at++) {
            if (at % 7 == 0) assertEquals("at " + at, no, export("k.pem", keyAt(at, (1 << 20) + 500, key)).error());
        }
        assertEquals("the last bytes", no, export("k.pem", keyAt((2 << 20) - key.length(), 2 << 20, key)).error());
        assertEquals("in quotes", no, export("k.json", keyAt(20000, 30000, key.replace("\n", "\\n"))).error());
        assertEquals("with a password", no, export("k.pem", keyAt(20000, 30000, "-----BEGIN RSA PRIVATE KEY-----\r\nProc-Type: 4,ENCRYPTED\r\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\r\n\r\n" + BODY)).error());
        assertEquals(0, files(phone.dir));
    }

    /** Deep in a file only a whole key counts: documentation, a program's source and a chat about keys may leave. */
    @Test
    public void aFileThatOnlySpeaksOfKeysMayLeave() throws Exception {
        for (String t : new String[] { "starts with -----BEGIN PRIVATE KEY----- and then the key", "if (h.contains(\"PRIVATE KEY-----\"))", "-----BEGIN PRIVATE KEY-----\nYOUR KEY HERE\n-----END PRIVATE KEY-----" }) {
            assertEquals(t, "", export("doc.txt", keyAt(20000, 30000, t)).error());
        }
        assertEquals("cut off at the end", "", export("doc.txt", keyAt(30000 - 27, 30000, "-----BEGIN PRIVATE KEY-----")).error());
    }

    // ---------- picked files: what arrived against the size the provider states ----------

    private OnPc.Call picked(String how, OnPc.Call c, Uri... uris) throws Exception {
        Intent i = new Intent();
        if (uris.length == 1) i.setData(uris[0]);
        else i.setClipData(new ClipData(uris));
        Method m = FolderPlugin.class.getDeclaredMethod(how, PluginCall.class, ActivityResult.class);
        m.setAccessible(true);
        m.invoke(plugin, c, new ActivityResult(Activity.RESULT_OK, i));
        return c;
    }

    private OnPc.Call pick(int which, int inline) throws Exception {
        Uri u = phone.uri("v.mp4");
        if (which == 0) return picked("onPickedIntoLinux", new OnPc.Call("guest", "/var/tmp/chronicle-move/import.tar.gz"), u);
        if (which == 1) return picked("onPickedIntoChat", new OnPc.Call("dir", "work/c1/uploads"), u);
        return picked("onPickedForChat", new OnPc.Call("dir", "work/c1/uploads", "inline", inline), u);
    }

    @Test
    public void aPickedFileThatStopsHalfWayIsAnError() throws Exception {
        put("v.mp4", bytes(5000, 1));
        phone.readable = 2000;
        for (int which = 0; which < 4; which++) {
            String e = pick(which, which == 3 ? 1 << 20 : 100).error();
            assertTrue(which + ": " + e, e.contains("only 2000 of 5000 bytes"));
        }
        assertEquals("no half file left", 0, files(app.getFilesDir()));
    }

    @Test
    public void aSizeThatIsUnknownIsNoError() throws Exception {
        byte[] b = bytes(5000, 1);
        put("v.mp4", b);
        for (long states : new long[] { -2, -1, 0, 4000 }) { // the real one, none, 0, one from before the file grew
            phone.states = states;
            for (int which = 0; which < 4; which++) {
                OnPc.Call c = pick(which, which == 3 ? 1 << 20 : 100);
                assertEquals(which + ", states " + states, "", c.error());
                JSObject r = c.answer();
                if (which >= 2) r = JSObject.fromJSONObject(r.getJSONArray("files").getJSONObject(0));
                assertEquals(5000, r.getInt(which == 0 ? "bytes" : "size"));
            }
        }
    }

    @Test
    public void oneCutFileOfSeveralLeavesNoneBehind() throws Exception {
        put("a.bin", bytes(1500, 1));
        put("b.bin", bytes(5000, 1));
        phone.readable = 2000;
        OnPc.Call c = picked("onPickedForChat", new OnPc.Call("dir", "work/c1/uploads", "inline", 100), phone.uri("a.bin"), phone.uri("b.bin"));
        assertTrue(c.error().contains("only 2000 of 5000 bytes"));
        assertEquals("nothing is attached, so nothing stays in the chat's folder", 0, files(app.getFilesDir()));
    }

    @Test
    public void anEmptyFileCanBePicked() throws Exception {
        put("v.mp4", new byte[0]);
        assertFalse(pick(2, 100).answer().has("error"));
        assertEquals("", pick(1, 100).error());
    }

    /** Decision 767: twenty photos from the picker went to the page as one text of 270 MB, more than Android gives the app: it closed. */
    @Test
    public void manyPhotosAreNotOneHugeMessage() throws Exception {
        Uri[] all = new Uri[20];
        for (int k = 0; k < all.length; k++) {
            put("p" + k + ".jpg", bytes(1 << 20, k));
            all[k] = phone.uri("p" + k + ".jpg");
        }
        OnPc.Call c = picked("onPickedForChat", new OnPc.Call("dir", "work/c1/uploads", "inline", 10 << 20), all);
        assertEquals("", c.error());
        org.json.JSONArray got = c.answer().getJSONArray("files");
        assertTrue("letters in the message: " + c.answer().toString().length(), c.answer().toString().length() < 6 << 20);
        assertEquals(20, got.length());
        for (int k = 0; k < 20; k++) {
            org.json.JSONObject o = got.getJSONObject(k);
            assertEquals("p" + k + ".jpg", o.getString("name"));
            assertEquals(1 << 20, o.getInt("size"));
            assertFalse("a picture is attached as one", o.has("copied"));
            assertArrayEquals(bytes(1 << 20, k), o.has("data") ? Base64.decode(o.getString("data"), Base64.NO_WRAP) : Files.readAllBytes(new File(o.getString("path")).toPath()));
        }
    }

    /** "Not enough memory" is no Exception: the page was never answered, and the app closed. */
    @Test
    public void noMemoryForAPickedFileIsAnError() throws Exception {
        PhoneFolder short_ = new PhoneFolder(phone.dir) {
            @Override public java.io.InputStream openInputStream(Uri u) {
                return new java.io.InputStream() {
                    @Override public int read() { throw new OutOfMemoryError("Failed to allocate"); }
                    @Override public int read(byte[] b, int off, int len) { return read(); }
                };
            }
        };
        put("v.mp4", bytes(5000, 1));
        plugin = start(app.getFilesDir(), short_);
        for (int which = 0; which < 4; which++) assertTrue("" + which, pick(which, which == 3 ? 1 << 20 : 100).error().contains("Failed to allocate"));
        assertEquals("no half file left", 0, files(app.getFilesDir()));
    }

    /** A video bigger than the room there is filled the phone to its last byte, where the app's own database can be lost (decision 751). */
    @Test
    public void aPickedFileThatDoesNotFitIsNotCopied() throws Exception {
        put("v.mp4", bytes(5000, 1));
        phone.states = 3L << 30;
        long[] free = { 2L << 30 };
        PhoneFolder p = phone;
        plugin = new FolderPlugin() {
            @Override public Context getContext() {
                return new android.content.ContextWrapper(null) {
                    @Override public File getFilesDir() { return app.getFilesDir(); }
                    @Override public File getCacheDir() { return app.getCacheDir(); }
                    @Override public ContentResolver getContentResolver() { return p; }
                };
            }
            @Override protected void notifyListeners(String event, JSObject data) {}
            @Override long free(File at) { return free[0]; }
        };
        for (int which = 0; which < 3; which++) {
            String e = pick(which, 100).error();
            assertTrue(which + ": " + e, e.contains("There is not enough room on the phone for this file. Nothing was changed.") && e.contains("The file has 3.0 GB"));
            assertFalse("not even opened", phone.calls.contains("open r v.mp4"));
        }
        assertEquals(0, files(app.getFilesDir()));
        phone.states = -2;
        free[0] = 60L << 20; // little, and enough for a small one
        for (int which = 0; which < 3; which++) assertEquals("", pick(which, 100).error());
        free[0] = 0; // Android does not say
        for (int which = 0; which < 3; which++) assertEquals("", pick(which, 100).error());
    }

    /** How big it is was not said, or less than it is: it stops before the phone is full. */
    @Test
    public void aPickedFileOfUnknownSizeStopsInTime() throws Exception {
        put("v.mp4", bytes(20 << 20, 1));
        PhoneFolder p = phone;
        plugin = new FolderPlugin() {
            @Override public Context getContext() {
                return new android.content.ContextWrapper(null) {
                    @Override public File getFilesDir() { return app.getFilesDir(); }
                    @Override public File getCacheDir() { return app.getCacheDir(); }
                    @Override public ContentResolver getContentResolver() { return p; }
                };
            }
            @Override protected void notifyListeners(String event, JSObject data) {}
            @Override long free(File at) { return (120L << 20) - files(app.getFilesDir()) * (80L << 20); } // (another app fills it meanwhile)
        };
        for (long says : new long[] { -1, 5000 }) {
            phone.states = says;
            for (int which = 0; which < 4; which++) {
                String e = pick(which, which == 3 ? 1 << 20 : 100).error();
                assertTrue(says + ", " + which + ": " + e, e.contains("There is not enough room on the phone for this file. Nothing was changed.") && e.contains("only 40 MB were free"));
                assertEquals("no half file left", 0, files(app.getFilesDir()) + files(app.getCacheDir()));
            }
        }
    }

    /** Twenty photos from a cloud over a slow network: the first ones wait in the cache for longer than what is swept there. */
    @Test
    public void theFirstPhotosAreNotSweptWhileTheLastOnesCome() throws Exception {
        Uri[] all = new Uri[3];
        for (int k = 0; k < all.length; k++) {
            put("p" + k + ".jpg", bytes(5 << 20, k));
            all[k] = phone.uri("p" + k + ".jpg");
        }
        PhoneFolder slow = new PhoneFolder(phone.dir) {
            @Override public String getType(Uri u) {
                File[] l = new File(app.getCacheDir(), "bridge").listFiles();
                if (l != null) for (File f : l) f.setLastModified(f.lastModified() - 10 * 60 * 1000); // ten minutes a photo
                return "image/jpeg";
            }
        };
        plugin = start(app.getFilesDir(), slow);
        org.json.JSONArray got = picked("onPickedForChat", new OnPc.Call("dir", "work/c1/uploads", "inline", 10 << 20), all).answer().getJSONArray("files");
        for (int k = 0; k < 3; k++) assertTrue("photo " + k, new File(got.getJSONObject(k).getString("path")).exists());
    }

    /** A file's name has room for 255 bytes, and a Japanese letter takes three: a long title could not be attached. */
    @Test
    public void aLongNameInOtherLettersCanBePicked() {
        String ja = FolderPlugin.plain("動".repeat(84) + ".mp4"); // 256 bytes: a cloud can have it, the phone cannot
        assertTrue(ja.endsWith("動.mp4") && ja.length() > 70 && ja.getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= 240);
        assertEquals("a cloud's name can be longer", "x".repeat(116) + ".mp4", FolderPlugin.plain("y" + "x".repeat(300) + ".mp4"));
        String emoji = FolderPlugin.plain("🎬".repeat(100) + ".mp4");
        assertTrue(emoji.endsWith("🎬.mp4") && emoji.getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= 240);
        assertEquals("no half letter", emoji, new String(emoji.getBytes(java.nio.charset.StandardCharsets.UTF_8), java.nio.charset.StandardCharsets.UTF_8));
        assertEquals("_a_b.txt", FolderPlugin.plain("..a/b.txt"));
        assertEquals("file", FolderPlugin.plain(" "));
        assertEquals("cut in front of a dot it would be hidden", "_" + "x".repeat(119), FolderPlugin.plain("long." + "x".repeat(119)));
        String he = FolderPlugin.plain("ש".repeat(200) + ".pdf");
        assertTrue(he.endsWith("ש.pdf") && he.length() == 120);
        assertTrue("an ending longer than all of it", FolderPlugin.plain("a." + "動".repeat(200)).getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= 240);
    }

    /** Different only where they are cut: the second one gets a number, and there is room for it. */
    @Test
    public void twoLongNamesThatBecomeTheSame() throws Exception {
        String same = "動".repeat(70) + "_".repeat(24); // (210 + 24 bytes, + .mp4)
        String[] name = { "" };
        PhoneFolder cloud = new PhoneFolder(phone.dir) {
            @Override public android.database.Cursor query(Uri u, String[] columns, String where, String[] args, String order) {
                android.database.Cursor c = super.query(u, columns, where, args, order);
                return (android.database.Cursor) java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { android.database.Cursor.class }, (p, how, a) -> how.getName().equals("getString") ? name[0] : how.invoke(c, a));
            }
        };
        put("v.mp4", bytes(5000, 1));
        plugin = start(app.getFilesDir(), cloud);
        name[0] = "一二三四" + same + ".mp4";
        String one = pick(1, 0).answer().getString("name");
        name[0] = "五六七八" + same + ".mp4";
        String two = pick(1, 0).answer().getString("name");
        assertEquals(one.replace(".mp4", " (2).mp4"), two);
        assertEquals(2, files(app.getFilesDir()));
    }

    // ---------- a big file for the chat's Linux (decision 734) ----------

    private OnPc.Call copy(String path, String dest) {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", path, "dest", dest);
        plugin.copyIntoShell(c);
        return c;
    }

    @Test
    public void aBigFileGoesIntoTheChatsOwnFolder() throws Exception {
        byte[] b = bytes(3 << 20, 1);
        put("Camera/v.mp4", b);
        for (String side : new String[] { "work", "phone" }) {
            OnPc.Call c = copy("Camera/v.mp4", side + "/c1/Camera/v.mp4");
            assertEquals("", c.error());
            assertEquals(b.length, c.answer().getInt("bytes"));
            assertArrayEquals(b, Files.readAllBytes(new File(app.getFilesDir(), "shell/" + side + "/c1/Camera/v.mp4").toPath()));
        }
        assertEquals("nothing else is left", 2, files(app.getFilesDir()));
    }

    @Test
    public void aBigFileGoesNowhereElse() throws Exception {
        put("v.mp4", bytes(100, 1));
        for (String dest : new String[] { "work/v.mp4", "phone/v.mp4", "x.mp4", "work/../x.mp4", "work/c1/../../../x.mp4", "workers/c1/v.mp4", "" })
            assertTrue(dest, copy("v.mp4", dest).error().contains("not a place for it"));
        assertEquals(0, files(app.getFilesDir()));
    }

    @Test
    public void whatDoesNotFitIsSaidBeforeAnythingIsCopied() {
        long gb = 1L << 30;
        org.junit.Assert.assertNull(FolderPlugin.noRoom(3 * gb, 4 * gb));
        org.junit.Assert.assertNull("a folder that does not say how big", FolderPlugin.noRoom(0, 0));
        String why = FolderPlugin.noRoom(3 * gb, 3 * gb + (100 << 20));
        assertTrue(why, why.contains("the file has 3.0 GB, and 3.1 GB are free (200 MB are left free). Nothing was copied"));
    }

    /** Decision 751: before a backup is copied into the app. An empty app writes all of it once more. */
    @Test
    public void aBackupThatDoesNotFitIsNotCopied() throws Exception {
        long gb = 1L << 30, mb = 1L << 20;
        FolderPlugin.roomToRead(3 * gb, 4 * gb, false);
        FolderPlugin.roomToRead(3 * gb, 6 * gb, true);
        FolderPlugin.roomToRead(-1, 5, true); // not known: as before
        FolderPlugin.roomToRead(3 * gb, 0, false);
        FolderPlugin.roomToRead(mb, 51 * mb, true); // a small one on a phone that is nearly full
        for (boolean fresh : new boolean[] { false, true }) {
            FolderPlugin.NoRoom e = org.junit.Assert.assertThrows(FolderPlugin.NoRoom.class, () -> FolderPlugin.roomToRead(3 * gb, 3 * gb, fresh));
            assertTrue(e.getMessage(), e.getMessage().startsWith("There is not enough room on the phone for this file. Nothing was changed.\n\nFree: 3.0 GB\nNeeded: about " + (fresh ? "5.8" : "3.1") + " GB. The file has 3.0 GB"));
            assertTrue(e.getMessage(), e.getMessage().endsWith("Settings › Storage shows what can go."));
        }
        put("b.zip", bytes(3 << 20, 1));
        File old = new File(app.getCacheDir(), "import/picked.bin");
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "b.zip");
        plugin.copyToCache(c);
        assertEquals("", c.error());
        assertEquals(3L << 20, old.length());
    }

    /** Review of 734: only the page started again (Android copies on), and the same file is asked for once more. Both write the same half. */
    @Test
    public void theSameCopyTwiceAtOnceIsWholeAndNoErrorIsSaid() throws Exception {
        byte[] b = bytes(24 << 20, 1);
        put("v.mp4", b);
        StringBuilder said = new StringBuilder();
        for (int round = 0; round < 15; round++) {
            OnPc.Call one = copy("v.mp4", "work/c1/v.mp4");
            Thread.sleep(3 + round);
            new File(app.getFilesDir(), "shell/work/c1/v.mp4.chronicle-copy").delete(); // chatcopy.js bring(): "its half goes"
            OnPc.Call two = copy("v.mp4", "work/c1/v.mp4");
            one.answer();
            said.append(two.error());
            assertArrayEquals(b, Files.readAllBytes(new File(app.getFilesDir(), "shell/work/c1/v.mp4").toPath()));
        }
        assertEquals("", said.toString());
    }
}
