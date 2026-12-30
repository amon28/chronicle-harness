package dev.chronicle.app;

import static org.junit.Assert.*;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.*;
import java.nio.file.Files;
import java.util.*;
import org.junit.*;

/** Files of the picked folder in the rarer orders: no sizes, a putting back that breaks, pieces that end late or cross another save. */
public class FolderOrderTest {
    OnPc.App app;
    PhoneFolder phone;
    FolderPlugin plugin;

    @Before public void up() throws IOException {
        android.os.Build.VERSION.SDK_INT = 36;
        app = new OnPc.App();
        phone = new PhoneFolder(new File(app.dir, "phone"));
        plugin = start(phone);
    }
    @After public void down() { app.remove(); }

    FolderPlugin start(PhoneFolder ph) {
        Context c = new android.content.ContextWrapper(null) {
            @Override public File getFilesDir() { return app.getFilesDir(); }
            @Override public File getCacheDir() { return app.getCacheDir(); }
            @Override public ContentResolver getContentResolver() { return ph; }
        };
        FolderPlugin p = new FolderPlugin() {
            @Override public Context getContext() { return c; }
            @Override protected void notifyListeners(String e, JSObject d) {}
        };
        p.load();
        return p;
    }
    void started(PhoneFolder ph) throws Exception {
        plugin = start(ph);
        for (Thread t : Thread.getAllStackTraces().keySet()) if (t.getName().equals("folder-old")) t.join(10_000);
    }
    static byte[] bytes(int n, int seed) { byte[] b = new byte[n]; new Random(seed).nextBytes(b); return b; }
    OnPc.Call write(String path, byte[] b, Object... more) {
        List<Object> a = new ArrayList<>(Arrays.asList("uri", phone.tree().toString(), "path", path, "base64", Base64.encodeToString(b, Base64.NO_WRAP)));
        a.addAll(Arrays.asList(more));
        OnPc.Call c = new OnPc.Call(a.toArray());
        plugin.write(c);
        return c;
    }
    String remove(String path) throws Exception {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", path, "unfinished", true);
        plugin.remove(c);
        return c.error();
    }
    void put(String p, byte[] b) throws IOException { Files.write(new File(phone.dir, p).toPath(), b); }
    byte[] at(String p) throws IOException { return Files.readAllBytes(new File(phone.dir, p).toPath()); }
    int kept() { File[] f = new File(app.getFilesDir(), "folder-old").listFiles(); return f == null ? 0 : f.length; }

    /** 1: a provider without sizes. A save fails and cannot be undone; the same save again fails too. */
    @Test public void retryWithoutSizesKeepsTheRealOldFile() throws Exception {
        byte[] old = bytes(5000, 1);
        for (long states : new long[] { -2, -1 }) {
            put("a.txt", old);
            phone.states = states;
            phone.room = 1000; phone.offlineAfterFail = true;
            String e1 = write("a.txt", bytes(300_000, 2)).error();
            phone.offline = phone.offlineAfterFail = false;
            phone.room = 1000;
            String e2 = write("a.txt", bytes(300_000, 2)).error();
            phone.room = Long.MAX_VALUE;
            assertArrayEquals("states " + states, old, at("a.txt"));
        }
    }

    /** A cloud: what is written is there when the stream is closed; when the connection breaks in between, the file is as it was. */
    static class Cloud extends PhoneFolder {
        volatile int breakAfter = Integer.MAX_VALUE;
        Cloud(File d) { super(d); }
        @Override public OutputStream openOutputStream(Uri u, String mode) throws FileNotFoundException {
            if (offline) throw new FileNotFoundException("offline");
            File f = new File(dir, android.provider.DocumentsContract.getDocumentId(u).substring(5));
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            return new OutputStream() {
                boolean broken;
                @Override public void write(int x) throws IOException { write(new byte[] { (byte) x }, 0, 1); }
                @Override public void write(byte[] x, int o, int n) throws IOException {
                    if (b.size() + n > breakAfter) { broken = true; throw new IOException("connection reset"); }
                    b.write(x, o, n);
                }
                @Override public void close() throws IOException { if (!broken) Files.write(f.toPath(), b.toByteArray()); }
            };
        }
    }

    /** 2: the putting back breaks off, and the half new file is still there: the next start must still know it. */
    @Test public void puttingBackThatBreaksIsDoneAtTheNextStart() throws Exception {
        for (boolean breaks : new boolean[] { false, true }) {
            Cloud c = new Cloud(new File(app.dir, "phone"));
            phone = c;
            byte[] old = bytes(3 << 20, 1), next = bytes(5 << 20, 2);
            put("a.txt", old);
            Uri u = c.uri("a.txt");
            try {
                SafeWrite.over(c, new File(app.getFilesDir(), "folder-old"), u, old.length, next.length, null, (out) -> {
                    out.write(next, 0, 1 << 20);
                    out.write(next, 1 << 20, 1 << 20);
                    if (breaks) c.breakAfter = 1 << 20; else c.offline = true; // the connection goes with the source
                    throw new IOException("the file became shorter while it was being saved");
                });
                fail();
            } catch (IOException e) { System.out.println("breaks " + breaks + ": " + e.getMessage()); }
            c.breakAfter = Integer.MAX_VALUE; c.offline = false;
            for (int i = 0; i < 3; i++) started(c);
            assertArrayEquals("breaks " + breaks, old, at("a.txt"));
        }
    }

    /** 3: openPhoneWriter.abort() for another reason than a failed piece (no memory for the next one). */
    @Test public void removeOfAnUnfinishedFilePutsTheOldOneBack() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        assertEquals("", write("a.txt", bytes(1000, 2), "append", false, "size", 9000).error());
        assertEquals("", remove("a.txt"));
        assertTrue(new File(phone.dir, "a.txt").exists());
        assertArrayEquals(old, at("a.txt"));
    }

    /** 4: the page's remove comes late (Android froze the app for more than 30 s). */
    @Test public void aLateRemoveDoesNotTakeTheOldFile() throws Exception {
        byte[] old = bytes(5000, 1);
        put("a.txt", old);
        long was = SafeWrite.undoneMs;
        try {
            SafeWrite.undoneMs = 100; // instead of 30 s
            assertEquals("", write("a.txt", bytes(1000, 2), "append", false, "size", 9000).error());
            phone.room = 4500;
            write("a.txt", bytes(8000, 3), "append", true).error();
            phone.room = Long.MAX_VALUE;
            assertArrayEquals(old, at("a.txt"));
            Thread.sleep(150);
            assertEquals("", remove("a.txt"));
            assertTrue("the old file is gone, copies " + kept(), new File(phone.dir, "a.txt").exists());
        } finally { SafeWrite.undoneMs = was; }
    }

    /** 5: another save of the same file between two pieces. */
    @Test public void aPieceAfterAnotherWriteIsNotAddedToIt() throws Exception {
        put("a.txt", bytes(5000, 1));
        byte[] b = "B, whole".getBytes();
        assertEquals("", write("a.txt", bytes(1000, 2), "append", false, "size", 2000).error());
        assertEquals("", write("a.txt", b).error());
        String e = write("a.txt", bytes(1000, 3), "append", true).error();
        assertArrayEquals(b, at("a.txt"));
    }

    /** 6: the page starts again while the old file is still being copied for the first piece. */
    @Test public void aStartOfThePageWhileTheOldFileIsKept() throws Exception {
        byte[] old = bytes(5000, 1);
        boolean[] did = { false };
        PhoneFolder p = new PhoneFolder(new File(app.dir, "phone")) {
            @Override public InputStream openInputStream(Uri u) throws FileNotFoundException {
                if (!did[0]) { did[0] = true; try { started(this); } catch (Exception e) { throw new IllegalStateException(e); } }
                return super.openInputStream(u);
            }
        };
        did[0] = true; phone = p; plugin = start(p); Thread.sleep(50);
        put("a.txt", old);
        did[0] = false;
        Thread.sleep(200);
        byte[] now = at("a.txt");
        started(p);
        assertArrayEquals("cut until the next start", old, now);
    }

    /** The page gives up a new file: it goes. One that something else wrote meanwhile stays. */
    @Test public void givingUpRemovesOnlyItsOwn() throws Exception {
        assertEquals("", write("n.txt", bytes(1000, 2), "append", false, "size", 9000).error());
        assertEquals("", remove("n.txt"));
        assertFalse(new File(phone.dir, "n.txt").exists());
        assertEquals("", write("n.txt", bytes(1000, 2), "append", false, "size", 9000).error());
        assertEquals("", write("n.txt", bytes(300, 4)).error());
        assertNotEquals("", write("n.txt", bytes(1000, 3), "append", true).error());
        assertEquals("", remove("n.txt"));
        assertArrayEquals(bytes(300, 4), at("n.txt"));
    }

    /** The page starts again between two pieces, and what it sent last is still on its way: a remove, or a piece and its remove. */
    @Test public void whatThePageSentBeforeItsStartDoesNotTakeTheRestoredFile() throws Exception {
        byte[] old = bytes(5000, 1);
        for (boolean piece : new boolean[] { false, true }) {
            put("a.txt", old);
            assertEquals("", write("a.txt", bytes(1000, 2), "append", false, "size", 9000).error());
            started(phone);
            assertArrayEquals(old, at("a.txt"));
            if (piece) assertNotEquals("", write("a.txt", bytes(1000, 3), "append", true).error());
            assertEquals("", remove("a.txt"));
            assertTrue("piece " + piece, new File(phone.dir, "a.txt").exists());
            assertArrayEquals("piece " + piece, old, at("a.txt"));
        }
    }

    private JSObject list() throws Exception {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "", "recursive", true);
        plugin.list(c);
        assertEquals("", c.error());
        return c.answer();
    }

    /** A folder in it that does not answer: the page is told that something may be missing. */
    @Test public void aListingThatIsNotWholeSaysSo() throws Exception {
        new File(phone.dir, "sub").mkdirs();
        put("sub/a.txt", bytes(10, 1));
        assertFalse(list().has("incomplete"));
        assertEquals(2, list().getJSONArray("entries").length());
        phone.silent = "sub";
        assertTrue(list().getBoolean("incomplete"));
    }
}
