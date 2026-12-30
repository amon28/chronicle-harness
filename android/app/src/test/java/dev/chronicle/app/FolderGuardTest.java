package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.ContentResolver;
import android.content.Context;
import android.util.Base64;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Random;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** What the files plugin must never hand out, write to or delete, whatever path a page or an agent sends. */
public class FolderGuardTest {
    private static final String ALLOWED = "Could not save it: past every check";
    private OnPc.App app;
    private FolderPlugin plugin;
    private Path linux, shell;

    @Before
    public void up() throws IOException {
        app = new OnPc.App();
        plugin = new FolderPlugin() {
            @Override
            public Context getContext() {
                return new android.content.ContextWrapper(null) {
                    @Override public File getFilesDir() { return app.getFilesDir(); }
                    @Override public File getCacheDir() { return app.getCacheDir(); }

                    // the first thing of Android's an export needs, after all its checks
                    @Override public ContentResolver getContentResolver() { throw new IllegalStateException("past every check"); }
                };
            }
        };
        linux = app.getFilesDir().toPath().resolve("linux/rootfs");
        shell = app.getFilesDir().toPath().resolve("shell");
        put(linux.resolve("root/movie.mp4"), "movie");
        put(linux.resolve("root/.config/chronicle/token"), "sign-in");
        put(shell.resolve("work/c1/a.txt"), "a");
        put(shell.resolve("other/b.txt"), "b");
        put(app.getFilesDir().toPath().resolve("chats.json"), "chats");
    }

    @After
    public void down() {
        app.remove();
    }

    private static void put(Path p, String text) throws IOException {
        Files.createDirectories(p.getParent());
        Files.write(p, text.getBytes());
    }

    private String export(String base, String guest) throws Exception {
        OnPc.Call c = new OnPc.Call("base", base, "guest", guest, "mime", "text/plain");
        plugin.exportLinuxFile(c);
        return c.error();
    }

    @Test
    public void exportsFilesOfLinuxAndOfTheChats() throws Exception {
        assertEquals(ALLOWED, export("linux", "/root/movie.mp4"));
        assertEquals(ALLOWED, export("shell", "/work/c1/a.txt"));
        put(linux.resolve("root/.config/chronicle-notes"), "not the sign-in folder");
        assertEquals(ALLOWED, export("linux", "/root/.config/chronicle-notes"));
    }

    @Test
    public void neverTheSignInFolder() throws Exception {
        String no = "Could not save it: the app's sign-in folder is never exported";
        assertEquals(no, export("linux", "/root/.config/chronicle/token"));
        assertEquals(no, export("linux", "//root/./.config/x/../chronicle/token"));
        Files.createSymbolicLink(linux.resolve("root/link"), Paths.get(".config/chronicle/token"));
        Files.createSymbolicLink(linux.resolve("root/conf"), linux.resolve("root/.config/chronicle"));
        assertEquals("by a link to the file", no, export("linux", "/root/link"));
        assertEquals("by a link to the folder", no, export("linux", "/root/conf/token"));
    }

    @Test
    public void neverAPrivateKey() throws Exception {
        String no = "Could not save it: a private key is never exported";
        put(linux.resolve("root/id"), "-----BEGIN OPENSSH PRIVATE KEY-----\nabc");
        put(linux.resolve("root/note.txt"), "my key:\n-----BEGIN RSA PRIVATE KEY-----\nabc");
        put(linux.resolve("root/k.ppk"), "PuTTY-User-Key-File-3: ssh-ed25519");
        put(linux.resolve("root/id.pub"), "ssh-ed25519 AAAA");
        assertEquals(no, export("linux", "/root/id"));
        assertEquals(no, export("linux", "/root/note.txt"));
        assertEquals(no, export("linux", "/root/k.ppk"));
        assertEquals(ALLOWED, export("linux", "/root/id.pub"));
    }

    @Test
    public void neverTheAppsOwnFiles() throws Exception {
        String no = "Could not save it: not a file inside Linux";
        assertEquals(no, export("linux", "/../../chats.json"));
        assertEquals(no, export("linux", ""));
        assertEquals(no, export("shell", "/../chats.json"));
        assertEquals("only chats' folders", no, export("shell", "/other/b.txt"));
        assertEquals(no, export("shell", "/work/../other/b.txt"));
        Files.createSymbolicLink(shell.resolve("work/c1/out"), app.getFilesDir().toPath().resolve("chats.json"));
        assertEquals("a link an agent made in its own folder", no, export("shell", "/work/c1/out"));
        assertEquals("Could not save it: not a file: /root", export("linux", "/root"));
    }

    @Test
    public void importsGoOnlyWhereTheyBelong() throws Exception {
        for (String g : new String[] { "/root/.bashrc", "/var/tmp/chronicle-move/../../../root/.bashrc", "var/tmp/chronicle-move/x", "" }) {
            OnPc.Call c = new OnPc.Call("guest", g);
            plugin.pickIntoLinux(c);
            assertEquals(g, "not a place for an import", c.error());
        }
        for (String d : new String[] { "/etc", "work", "phone/c1", "work/../../linux", "" }) {
            OnPc.Call c = new OnPc.Call("dir", d);
            plugin.pickIntoChat(c);
            assertEquals(d, "not a place for it", c.error());
            c = new OnPc.Call("dir", d);
            plugin.pickForChat(c);
            assertEquals(d, "not a place for it", c.error());
        }
    }

    // ---------- the picked backup, read in pieces (decision 220) ----------

    private OnPc.Call piece(File f, Object off, Object len) {
        OnPc.Call c = new OnPc.Call("path", f.getPath(), "offset", off, "length", len);
        plugin.readCached(c);
        return c;
    }

    @Test
    public void aPickedFileComesBackByteForByte() throws Exception {
        byte[] b = new byte[(8 << 20) + 12345];
        new Random(220).nextBytes(b);
        File f = new File(app.getCacheDir(), "import/picked.bin");
        assertTrue(f.getParentFile().mkdirs());
        Files.write(f.toPath(), b);
        byte[] one = Base64.decode(piece(f, 0, 64 << 20).answer().getString("data"), Base64.NO_WRAP);
        assertEquals("at most 8 MB a piece", 8 << 20, one.length);
        byte[] two = Base64.decode(piece(f, 8 << 20, 1 << 20).answer().getString("data"), Base64.NO_WRAP);
        assertArrayEquals(Arrays.copyOf(b, 8 << 20), one);
        assertArrayEquals(Arrays.copyOfRange(b, 8 << 20, b.length), two); // the end: no more than there is
        assertEquals("", piece(f, b.length + 5L, 10).answer().getString("data"));
        assertArrayEquals(Arrays.copyOfRange(b, 7, 10), Base64.decode(piece(f, 7L, 3.0).answer().getString("data"), Base64.NO_WRAP));
    }

    @Test
    public void onlyThePickedFileIsRead() throws Exception {
        String no = "Could not read the file: not a picked file";
        File in = new File(app.getCacheDir(), "import");
        assertTrue(in.mkdirs());
        File chats = new File(app.getFilesDir(), "chats.json");
        assertEquals(no, piece(chats, 0, 10).error());
        assertEquals(no, piece(new File(in, "../../files/chats.json"), 0, 10).error());
        Files.createSymbolicLink(new File(in, "link").toPath(), chats.toPath());
        assertEquals(no, piece(new File(in, "link"), 0, 10).error());
        put(new File(app.getCacheDir(), "import-other/x").toPath(), "x");
        assertEquals(no, piece(new File(app.getCacheDir(), "import-other/x"), 0, 10).error());
    }

    // ---------- the files big answers travel in (BigBytes) ----------

    private void release(File f) throws Exception {
        OnPc.Call c = new OnPc.Call("path", f.getPath());
        plugin.releaseBytes(c);
        assertEquals("", c.error());
    }

    @Test
    public void onlyAnAnswersOwnFileIsDeleted() throws Exception {
        File bridge = BigBytes.dir(app), mine = new File(bridge, "bridge-1.bin"), deep = new File(bridge, "sub/x");
        File chats = new File(app.getFilesDir(), "chats.json");
        put(mine.toPath(), "1");
        put(deep.toPath(), "2");
        Files.createSymbolicLink(new File(bridge, "link").toPath(), chats.toPath());
        release(chats);
        release(new File(bridge, "../../files/chats.json"));
        release(new File(bridge, "link"));
        release(deep);
        release(bridge);
        assertTrue(chats.isFile() && deep.isFile());
        release(mine);
        assertFalse(mine.exists());
    }

    @Test
    public void aBigAnswerIsWholeAndASmallOneStaysInMemory() throws Exception {
        byte[] b = new byte[BigBytes.INLINE_MAX + 100];
        new Random(4).nextBytes(b);
        BigBytes big = new BigBytes(app);
        for (int i = 0; i < b.length; i += 65536) big.write(b, i, Math.min(65536, b.length - i));
        com.getcapacitor.JSObject r = new com.getcapacitor.JSObject();
        big.into(r);
        assertFalse(r.has("base64"));
        assertEquals(b.length, r.getLong("size"));
        assertArrayEquals(b, Files.readAllBytes(Paths.get(r.getString("path"))));

        BigBytes small = new BigBytes(app);
        small.write(b, 5, 1000);
        small.write(b[3]);
        r = new com.getcapacitor.JSObject();
        small.into(r);
        byte[] want = Arrays.copyOfRange(b, 5, 1006);
        want[1000] = b[3];
        assertArrayEquals(want, Base64.decode(r.getString("base64"), Base64.NO_WRAP));
    }

    @Test
    public void onlyOldAnswersAreSwept() throws Exception {
        File dir = BigBytes.dir(app), old = new File(dir, "bridge-old.bin"), fresh = new File(dir, "bridge-new.bin");
        put(old.toPath(), "1");
        put(fresh.toPath(), "2");
        assertTrue(old.setLastModified(System.currentTimeMillis() - 16 * 60 * 1000));
        assertTrue(fresh.setLastModified(System.currentTimeMillis() - 14 * 60 * 1000)); // the page may still be reading it
        BigBytes.sweep(app);
        assertFalse(old.exists());
        assertTrue(fresh.exists());
    }
}
