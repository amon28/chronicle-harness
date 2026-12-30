package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.util.Random;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** A big file leaves the app through its cache (saveCached): it arrives whole or not at all, and nothing of it stays behind. */
public class FolderExportTest {
    private static final long HOUR = 3600_000L;
    private OnPc.App app;
    private PhoneDownloads phone;
    private FolderPlugin plugin;
    /** Set: no app on the phone can ask where to save. */
    private boolean nobodyAsks;

    @Before
    public void up() throws Exception {
        android.os.Build.VERSION.SDK_INT = 36;
        app = new OnPc.App();
        phone = new PhoneDownloads(app.dir);
        plugin = start();
    }

    @After
    public void down() {
        app.remove();
        android.os.Build.VERSION.SDK_INT = 0;
    }

    /** The app starts; what it tidies up is done when this comes back. */
    private FolderPlugin start() throws Exception {
        Context c = new android.content.ContextWrapper(null) {
            @Override public File getFilesDir() { return app.getFilesDir(); }
            @Override public File getCacheDir() { return app.getCacheDir(); }
            @Override public ContentResolver getContentResolver() { return phone; }
        };
        FolderPlugin p = new FolderPlugin() {
            @Override public Context getContext() { return c; }
            @Override protected void notifyListeners(String event, JSObject data) {}
            @Override public void startActivityForResult(PluginCall call, Intent i, String then) {
                if (nobodyAsks) throw new IllegalStateException("No Activity found");
            }
        };
        p.load();
        for (Thread t : Thread.getAllStackTraces().keySet()) if (t.getName().equals("folder-old")) t.join(10_000);
        return p;
    }

    private static byte[] bytes(int n, int seed) {
        byte[] b = new byte[n];
        new Random(seed).nextBytes(b);
        return b;
    }

    private File cached(String name, byte[] b) throws IOException {
        File f = new File(app.getCacheDir(), "share/save/" + name);
        Files.createDirectories(f.getParentFile().toPath());
        Files.write(f.toPath(), b);
        return f;
    }

    private OnPc.Call saveCached(String how, String path, long size) {
        OnPc.Call c = new OnPc.Call("how", how, "path", path, "size", size, "name", "mix.wav", "mime", "audio/wav");
        plugin.saveCached(c);
        return c;
    }

    private OnPc.Call answer(OnPc.Call c, String picked) throws Exception {
        Intent i = new Intent();
        if (picked != null) i.setData(phone.uri(picked));
        Method m = FolderPlugin.class.getDeclaredMethod("onSaveAs", PluginCall.class, ActivityResult.class);
        m.setAccessible(true);
        m.invoke(plugin, c, new ActivityResult(picked == null ? Activity.RESULT_CANCELED : Activity.RESULT_OK, i));
        return c;
    }

    private static int files(File dir) {
        File[] all = dir.listFiles();
        int n = 0;
        if (all != null) for (File f : all) n += f.isDirectory() ? files(f) : 1;
        return n;
    }

    /** The answer comes a moment before the last file is deleted. */
    private void nothingLeft(int entries) throws Exception {
        for (int i = 0; i < 300 && files(app.getCacheDir()) + files(app.getFilesDir()) > 0; i++) Thread.sleep(10);
        assertEquals("in the cache", 0, files(app.getCacheDir()));
        assertEquals("in the app's own files", 0, files(app.getFilesDir()));
        assertEquals("entries in Downloads", entries, phone.rows.size());
        assertEquals("files in Downloads", entries, files(phone.downloads));
    }

    private byte[] at(String name) throws IOException {
        return Files.readAllBytes(new File(phone.dir, name).toPath());
    }

    private void put(String name, byte[] b) throws IOException {
        Files.write(new File(phone.dir, name).toPath(), b);
    }

    // ---------- into Downloads ----------

    @Test
    public void aBigFileArrivesWholeAndLeavesTheCache() throws Exception {
        byte[] b = bytes((9 << 20) + 77, 1);
        cached("x1", b);
        JSObject r = saveCached("download", "share/save/x1", b.length).answer();
        assertEquals("", r.optString("error"));
        assertEquals("mix.wav", r.getString("name"));
        assertEquals("Download/Chronicle", r.getString("folder"));
        assertArrayEquals(b, phone.bytes(1));
        assertEquals("other apps see it", 0, phone.rows.get(1L).get("is_pending"));
        assertEquals("audio/wav", phone.rows.get(1L).get("mime_type"));
        nothingLeft(1);
    }

    @Test
    public void aFullPhoneLeavesNothing() throws Exception {
        byte[] b = bytes(3 << 20, 1);
        cached("x1", b);
        phone.roomInDownloads(2 << 20);
        String why = saveCached("download", "share/save/x1", b.length).error();
        assertTrue(why, why.contains("No space left"));
        nothingLeft(0);
    }

    /** "Not enough memory" is no Exception: the entry stayed, and the app closed. */
    @Test
    public void noMemoryLeftIsAnErrorAndLeavesNothing() throws Exception {
        cached("x1", bytes(1000, 1));
        phone.whenDownloadsAreWritten(() -> { throw new OutOfMemoryError("Failed to allocate"); });
        assertTrue(saveCached("download", "share/save/x1", 1000).error().contains("Failed to allocate"));
        nothingLeft(0);
        OnPc.Call small = new OnPc.Call("name", "a.txt", "mime", "text/plain", "data", Base64.encodeToString(bytes(10, 1), Base64.NO_WRAP));
        plugin.saveToDownloads(small);
        assertTrue(small.error().contains("Failed to allocate"));
        nothingLeft(0);
    }

    @Test
    public void aSmallFileIsSavedAsBefore() throws Exception {
        byte[] b = bytes(1000, 1);
        OnPc.Call c = new OnPc.Call("name", "a.txt", "mime", "text/plain", "data", Base64.encodeToString(b, Base64.NO_WRAP));
        plugin.saveToDownloads(c);
        assertEquals("a.txt", c.answer().getString("name"));
        assertEquals("Download/Chronicle", c.answer().getString("folder"));
        assertArrayEquals(b, phone.bytes(1));
        assertEquals(0, phone.rows.get(1L).get("is_pending"));
        nothingLeft(1);
    }

    /** What the page wrote is not all there: never saved as if it were. */
    @Test
    public void aFileThatIsNotAllInTheCacheIsAnError() throws Exception {
        for (String how : new String[] { "download", "as" }) {
            cached("x1", bytes(1000, 1));
            OnPc.Call c = saveCached(how, "share/save/x1", 1001);
            if (how.equals("as")) {
                put("mix.wav", new byte[0]); // Android has made it
                answer(c, "mix.wav");
            }
            assertTrue(c.error(), c.error().contains("only 1000 of 1001 bytes"));
            nothingLeft(0);
            assertEquals("no empty file where the user said", 0, files(phone.dir));
        }
    }

    // ---------- the app closed in the middle ----------

    /** Closed while it copies: Downloads has an entry nobody sees, the cache a big file. The next start takes both away. */
    @Test
    public void aStartTakesAwayWhatAClosedAppLeft() throws Exception {
        File files = new File(app.dir, "files-then");
        byte[] b = bytes(3 << 20, 1);
        cached("x1", b);
        phone.whenDownloadsAreWritten(() -> {
            phone.whenDownloadsAreWritten(null);
            files.mkdirs();
            for (File n : new File(app.getFilesDir(), "downloads-begun").listFiles()) copy(n, new File(files, n.getName()));
        });
        assertEquals("", saveCached("download", "share/save/x1", b.length).error());
        nothingLeft(1);
        assertEquals("one note while it is made", 1, files(files));
        // as it was then: pending, half of it, the note, the file in the cache
        phone.rows.get(1L).put("is_pending", 1);
        for (File n : files.listFiles()) copy(n, new File(app.getFilesDir(), "downloads-begun/" + n.getName()));
        assertTrue(cached("x1", b).setLastModified(System.currentTimeMillis() - 1000));
        start();
        nothingLeft(0);
    }

    /** From the moment it may count as finished there is no note any more: no start can take a finished file away. */
    @Test
    public void aFinishedFileIsNeverTakenAway() throws Exception {
        cached("x1", bytes(1000, 1));
        int[] notes = { -1 };
        PhoneDownloads real = phone;
        phone = new PhoneDownloads(new File(app.dir, "second")) {
            @Override public int update(android.net.Uri u, android.content.ContentValues v, String w, String[] a) {
                notes[0] = files(app.getFilesDir());
                return super.update(u, v, w, a);
            }
        };
        assertEquals("", saveCached("download", "share/save/x1", 1000).error());
        assertEquals(0, notes[0]);
        start();
        nothingLeft(1);
        phone = real;
    }

    /** The battery ran out just after "Saved": the note that was deleted is there again, though the file is finished. */
    @Test
    public void aNoteThatCameBackTakesNoFinishedFileAway() throws Exception {
        cached("x1", bytes(1000, 1));
        File kept = new File(app.dir, "note");
        phone.whenDownloadsAreWritten(() -> copy(new File(app.getFilesDir(), "downloads-begun").listFiles()[0], kept));
        assertEquals("", saveCached("download", "share/save/x1", 1000).error());
        nothingLeft(1);
        copy(kept, new File(app.getFilesDir(), "downloads-begun/n"));
        start();
        nothingLeft(1);
    }

    /** Android does not answer when the half file is to go: the next start asks again. */
    @Test
    public void whatCouldNotBeTakenAwayGoesAtTheNextStart() throws Exception {
        byte[] b = bytes(3 << 20, 1);
        cached("x1", b);
        phone.roomInDownloads(1 << 20);
        phone.deaf = true;
        assertTrue(saveCached("download", "share/save/x1", b.length).error().contains("No space left"));
        assertEquals(1, phone.rows.size());
        phone.deaf = false;
        start();
        nothingLeft(0);
    }

    /** Only the page starts again, and the app goes on: the user is still choosing a folder, or it is being copied. */
    @Test
    public void aStartOfThePageDoesNotTakeWhatIsStillNeeded() throws Exception {
        byte[] b = bytes(3000, 1);
        assertTrue(cached("x1", b).setLastModified(System.currentTimeMillis() - 5000));
        OnPc.Call c = saveCached("as", "share/save/x1", b.length);
        start();
        put("mix.wav", new byte[0]);
        assertEquals("", answer(c, "mix.wav").error());
        assertArrayEquals(b, at("mix.wav"));
        nothingLeft(0);
        // and one the new page has begun to write
        File fresh = cached("x2", b);
        assertTrue(fresh.setLastModified(System.currentTimeMillis() + 5000));
        start();
        assertTrue(fresh.exists());
    }

    /** What was shared stays an hour (another app may still read it), a copied picture a day. A start clears the rest. */
    @Test
    public void aStartClearsWhatWasSharedLongAgo() throws Exception {
        long now = System.currentTimeMillis();
        File share = new File(app.getCacheDir(), "share"), other = new File(app.getCacheDir(), "voice/a.wav");
        Object[][] all = { { "backup.zip", 2, false }, { "new.zip", 0, true }, { "clip-cat.png", 2, true }, { "clip-dog.png", 25, false } };
        other.getParentFile().mkdirs();
        Files.write(other.toPath(), new byte[1]);
        assertTrue(other.setLastModified(now - 99 * HOUR));
        share.mkdirs();
        for (Object[] a : all) {
            File f = new File(share, (String) a[0]);
            Files.write(f.toPath(), new byte[10]);
            assertTrue(f.setLastModified(now - (Integer) a[1] * HOUR - 60_000));
        }
        start();
        for (Object[] a : all) assertEquals((String) a[0], a[2], new File(share, (String) a[0]).exists());
        assertTrue(other.exists());
    }

    private static void copy(File from, File to) {
        try {
            Files.createDirectories(to.getParentFile().toPath());
            Files.copy(from.toPath(), to.toPath());
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---------- where the user says ----------

    @Test
    public void savedWhereTheUserSays() throws Exception {
        byte[] b = bytes((9 << 20) + 5, 1);
        cached("x1", b);
        OnPc.Call c = saveCached("as", "share/save/x1", b.length);
        put("my mix.wav", new byte[0]);
        JSObject r = answer(c, "my mix.wav").answer();
        assertEquals("", r.optString("error"));
        assertTrue(r.getBool("saved"));
        assertEquals("my mix.wav", r.getString("name"));
        assertArrayEquals(b, at("my mix.wav"));
        nothingLeft(0);
        assertEquals(0, phone.held.size());
    }

    @Test
    public void cancelledLeavesNothing() throws Exception {
        cached("x1", bytes(1000, 1));
        JSObject r = answer(saveCached("as", "share/save/x1", 1000), null).answer();
        assertFalse(r.getBool("saved"));
        nothingLeft(0);
        cached("x2", bytes(1000, 1));
        nobodyAsks = true;
        assertTrue(saveCached("as", "share/save/x2", 1000).error().contains("No Activity found"));
        nothingLeft(0);
    }

    @Test
    public void aNewFileThatDoesNotFitIsGone() throws Exception {
        cached("x1", bytes(3000, 1));
        OnPc.Call c = saveCached("as", "share/save/x1", 3000);
        put("mix.wav", new byte[0]);
        phone.room = 1000;
        assertTrue(answer(c, "mix.wav").error().contains("No space left"));
        assertEquals(0, files(phone.dir));
        nothingLeft(0);
    }

    /** The user picked a file that was there: the rules of a picked folder hold for it too (FolderSafetyTest). */
    @Test
    public void aFileWrittenOverComesBackWhenItFails() throws Exception {
        byte[] old = bytes(2000, 2), next = bytes(5000, 1);
        for (long states : new long[] { -2, -1, 0 }) { // the size the provider says: the real one, none, 0
            put("mix.wav", old);
            phone.states = states;
            cached("x1", next);
            phone.room = 1000;
            String why = answer(saveCached("as", "share/save/x1", 5000), "mix.wav").error();
            assertTrue(why, why.contains("the old file is back"));
            assertArrayEquals(old, at("mix.wav"));
            nothingLeft(0);
            phone.room = Long.MAX_VALUE;
            cached("x1", next);
            assertEquals("", answer(saveCached("as", "share/save/x1", 5000), "mix.wav").error());
            assertArrayEquals(next, at("mix.wav"));
            nothingLeft(0);
        }
    }

    /** No size, and it cannot be read just now: it may be the user's old file. Not written over, and never deleted. */
    @Test
    public void aFileThatCannotBeReadIsNeverDeleted() throws Exception {
        byte[] old = bytes(2000, 2);
        PhoneDownloads real = phone;
        for (long states : new long[] { -1, 0 })
            for (int size : new int[] { 5000, 5001 }) // (5001: more than there is in the cache, so it fails before anything is opened)
                for (long room : new long[] { 1000, Long.MAX_VALUE }) {
                    phone = new PhoneDownloads(new File(app.dir, "p" + states + size + (room == 1000))) {
                        @Override public java.io.InputStream openInputStream(android.net.Uri u) throws java.io.FileNotFoundException {
                            throw new java.io.FileNotFoundException("not here now");
                        }
                    };
                    plugin = start();
                    phone.states = states;
                    phone.room = room;
                    put("mix.wav", old);
                    cached("x1", bytes(5000, 1));
                    String why = answer(saveCached("as", "share/save/x1", size), "mix.wav").error();
                    assertTrue(why, why.contains(size == 5000 ? "not here now" : "only 5000 of 5001"));
                    assertArrayEquals(old, at("mix.wav"));
                    nothingLeft(0);
                }
        phone = real;
    }

    @Test
    public void anEmptyFileIsSavedToo() throws Exception {
        cached("x1", new byte[0]);
        put("a.txt", new byte[0]);
        assertTrue(answer(saveCached("as", "share/save/x1", 0), "a.txt").answer().getBool("saved"));
        assertEquals(0, at("a.txt").length);
        nothingLeft(0);
    }

    /** The folder is gone in the middle: the old contents wait in the app, and it may still write there at the next start. */
    @Test
    public void theOldFileComesBackAtTheNextStart() throws Exception {
        byte[] old = bytes(2000, 2);
        put("mix.wav", old);
        cached("x1", bytes(5000, 1));
        phone.room = 1000;
        phone.offlineAfterFail = true;
        assertTrue(answer(saveCached("as", "share/save/x1", 5000), "mix.wav").error().contains("kept in the app"));
        assertEquals(1, phone.held.size());
        phone.offline = false;
        phone.room = Long.MAX_VALUE;
        start();
        assertArrayEquals(old, at("mix.wav"));
        nothingLeft(0);
    }

    // ---------- nothing else is read or deleted ----------

    @Test
    public void onlyAFileThatIsToBeSaved() throws Exception {
        File chats = new File(app.getFilesDir(), "chats.json"), shared = new File(app.getCacheDir(), "share/backup.zip");
        cached("x1", bytes(10, 1));
        for (File f : new File[] { chats, shared }) Files.write(f.toPath(), new byte[10]);
        Files.createSymbolicLink(new File(app.getCacheDir(), "share/save/link").toPath(), chats.toPath());
        for (String how : new String[] { "download", "as" })
            for (String p : new String[] { "", "../files/chats.json", "share/save/../../../files/chats.json", "share/save/link", "share/save", "share/backup.zip", "share/save/a/b", chats.getPath() })
                assertEquals(p, "Could not save: not a file to be saved", saveCached(how, p, 10).error());
        assertTrue(chats.exists() && shared.exists());
        assertEquals(0, phone.rows.size());
        assertTrue(saveCached("download", "share/save/gone", 10).error().contains("not in the app's cache any more"));
        assertEquals(0, phone.rows.size());
    }

    // ---------- a file of Linux takes the same way ----------

    @Test
    public void aFileOfLinuxIntoDownloads() throws Exception {
        File src = new File(app.getFilesDir(), "linux/rootfs/root/x.txt");
        Files.createDirectories(src.getParentFile().toPath());
        Files.write(src.toPath(), bytes(3 << 20, 1));
        OnPc.Call c = new OnPc.Call("guest", "/root/x.txt");
        plugin.exportLinuxFile(c);
        assertEquals("x.txt", c.answer().getString("name"));
        assertEquals(3 << 20, c.answer().getLong("bytes"));
        assertArrayEquals(bytes(3 << 20, 1), phone.bytes(1));
        phone.whenDownloadsAreWritten(() -> { throw new OutOfMemoryError("Failed to allocate"); });
        c = new OnPc.Call("guest", "/root/x.txt");
        plugin.exportLinuxFile(c);
        assertEquals("Could not save it: Failed to allocate", c.error());
        assertEquals(1, phone.rows.size());
        assertEquals("only x.txt", 1, files(app.getFilesDir()));
    }
}
