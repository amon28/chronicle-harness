package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.TreeSet;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The listing the folder sync goes by (decision 259): src/mirror.js deletes on one side what the other side no longer
 * lists, unless the listing says it is not whole. So a file that is there and neither listed nor covered by
 * "incomplete" is a file lost.
 */
public class FileModePluginTest {
    private OnPc.App app;
    private Path work;
    /** A folder Android cannot list (its r bit gone, too many files open): listFiles gives null. */
    private String unlisted = "";
    /** A folder whose files cannot be looked at, as one without its x bit. Pretended: these tests often run as root, who may look everywhere. */
    private String closed = "";
    private FileModePlugin plugin;

    @Before
    public void up() throws IOException {
        app = new OnPc.App();
        work = app.getFilesDir().toPath().resolve("shell/work/c1");
        Files.createDirectories(work);
        plugin = new OnThisPc();
    }

    /** The plugin with this computer's stat and chmod for Android's (Java's "unix" attributes are the same numbers). */
    private class OnThisPc extends FileModePlugin {
        @Override
        public Context getContext() {
            return app;
        }

        @Override
        File[] list(File dir) {
            return dir.getPath().equals(unlisted) ? null : super.list(dir);
        }

        @Override
        int mode(String path, boolean follow) throws IOException {
            if (!closed.isEmpty() && closed.equals(new File(path).getParent())) throw new IOException("EACCES");
            return unixMode(Paths.get(path), follow);
        }

        @Override
        void setMode(String path, int mode) throws IOException {
            Files.setAttribute(Paths.get(path), "unix:mode", mode);
        }
    }

    private static int unixMode(Path p, boolean follow) throws IOException {
        try {
            return (Integer) (follow ? Files.getAttribute(p, "unix:mode") : Files.getAttribute(p, "unix:mode", LinkOption.NOFOLLOW_LINKS));
        } catch (NoSuchFileException e) {
            return -1;
        }
    }

    @After
    public void down() {
        app.remove();
    }

    private void file(String name, int mode) throws Exception {
        Path p = work.resolve(name);
        Files.createDirectories(p.getParent());
        Files.write(p, name.getBytes());
        Files.setAttribute(p, "unix:mode", mode);
    }

    private JSObject modes() throws Exception {
        OnPc.Call c = new OnPc.Call("path", "shell/work/c1", "stat", true);
        plugin.modes(c);
        return c.answer();
    }

    private static String names(JSONObject o) {
        assertNotNull(o);
        TreeSet<String> s = new TreeSet<>();
        for (java.util.Iterator<String> it = o.keys(); it.hasNext(); ) s.add(it.next());
        return s.toString();
    }

    private static String list(JSONArray a) {
        TreeSet<String> s = new TreeSet<>();
        for (int i = 0; i < a.length(); i++) s.add(a.optString(i));
        return s.toString();
    }

    @Test
    public void everyFileWithItsModeSizeAndTime() throws Exception {
        file("a.txt", 0644);
        file("src/run.sh", 0755);
        file("src/.env", 0600);
        Files.setLastModifiedTime(work.resolve("a.txt"), java.nio.file.attribute.FileTime.fromMillis(1700000000000L));
        JSObject r = modes();
        assertEquals("[a.txt, src/.env, src/run.sh]", names(r.getJSObject("files")));
        assertEquals(0644, r.getJSObject("files").getInt("a.txt"));
        assertEquals(0755, r.getJSObject("files").getInt("src/run.sh"));
        assertEquals(0600, r.getJSObject("files").getInt("src/.env"));
        assertEquals("[5,1700000000000]", r.getJSObject("info").getJSONArray("a.txt").toString());
        assertEquals(names(r.getJSObject("files")), names(r.getJSObject("info")));
        assertEquals("", r.getString("incomplete"));
        assertTrue(r.getBoolean("exists"));
    }

    @Test
    public void linksAreNamedAndNotFollowed() throws Exception {
        file("a", 0644);
        Files.createSymbolicLink(work.resolve("up"), Paths.get("../.."));
        Files.createSymbolicLink(work.resolve("b"), Paths.get("a"));
        JSObject r = modes();
        assertEquals("[a]", names(r.getJSObject("files")));
        assertEquals("[b, up]", list(r.getJSONArray("links")));
        assertEquals("", r.getString("incomplete"));
    }

    @Test
    public void installFoldersAreLeftOutAndSaid() throws Exception {
        file("web/node_modules/x/index.js", 0644);
        file(".git/HEAD", 0644);
        file("web/app.js", 0644);
        JSObject r = modes();
        assertEquals("[web/app.js]", names(r.getJSObject("files")));
        assertEquals("[.git, web/node_modules]", list(r.getJSONArray("excluded")));
    }

    @Test
    public void aFolderThatCannotBeListedIsSaid() throws Exception {
        file("a", 0644);
        file("sub/kept", 0644);
        unlisted = work.resolve("sub").toString();
        JSObject r = modes();
        assertEquals("[a]", names(r.getJSObject("files")));
        assertEquals("could not read sub", r.getString("incomplete"));
    }

    @Test
    public void theTopFolderThatCannotBeListedIsSaid() throws Exception {
        file("a", 0644);
        unlisted = work.toString();
        JSObject r = modes();
        assertEquals("[]", names(r.getJSObject("files")));
        assertTrue(r.getBoolean("exists"));
        assertEquals("else every file looks deleted", "could not read the top directory", r.getString("incomplete"));
    }

    @Test
    public void aFolderNotThereYetIsJustEmpty() throws Exception {
        Files.delete(work);
        JSObject r = modes();
        assertFalse(r.getBoolean("exists"));
        assertEquals("", r.getString("incomplete"));
    }

    @Test
    public void filesThatCannotBeLookedAtAreSaid() throws Exception {
        file("a", 0644);
        file("sub/kept", 0644);
        closed = work.resolve("sub").toString(); // chmod -x sub: its names are listed, its files are not
        JSObject r = modes();
        assertEquals("[a]", names(r.getJSObject("files")));
        assertEquals("could not read sub/kept", r.getString("incomplete"));
    }

    @Test
    public void aFileDeletedMeanwhileIsNoReasonToStopTheSync() throws Exception {
        file("a", 0644);
        FileModePlugin late = new OnThisPc() {
            @Override
            File[] list(File dir) {
                File[] l = super.list(dir);
                File[] more = Arrays.copyOf(l, l.length + 1);
                more[l.length] = new File(dir, "gone");
                return more;
            }
        };
        OnPc.Call c = new OnPc.Call("path", "shell/work/c1", "stat", true);
        late.modes(c);
        assertEquals("[a]", names(c.answer().getJSObject("files")));
        assertEquals("", c.answer().getString("incomplete"));
    }

    @Test
    public void moreFilesThanAreLookedAtIsSaid() throws Exception {
        File[] many = new File[20001];
        file("f", 0644);
        Arrays.fill(many, work.resolve("f").toFile());
        FileModePlugin big = new OnThisPc() {
            @Override
            File[] list(File dir) {
                return many;
            }
        };
        OnPc.Call c = new OnPc.Call("path", "shell/work/c1", "stat", true);
        big.modes(c);
        assertTrue(c.answer().getString("incomplete"), c.answer().getString("incomplete").startsWith("more than 20,000 files"));
    }

    @Test
    public void nothingOutsideTheAppsFiles() throws Exception {
        File other = new File(app.dir, "files-other"); // its name starts like the app's own folder
        assertTrue(other.mkdir());
        Path secret = other.toPath().resolve("secret");
        Files.write(secret, new byte[] { 1 });
        Files.setAttribute(secret, "unix:mode", 0600);
        Files.createSymbolicLink(work.resolve("out"), secret);
        for (String p : new String[] { "../files-other/secret", "shell/../../files-other/secret", "shell/work/c1/out" }) {
            OnPc.Call c = new OnPc.Call("path", p, "mode", 0777);
            plugin.chmod(c);
            assertEquals(p, "That path is outside the app's own files", c.error());
            c = new OnPc.Call("path", p, "mtime", 1000L);
            plugin.touch(c);
            assertEquals(p, "That path is outside the app's own files", c.error());
            c = new OnPc.Call("path", p);
            plugin.stat(c);
            assertFalse(p, c.answer().getBoolean("exists"));
        }
        assertEquals(0600, unixMode(secret, true) & 07777);
        OnPc.Call c = new OnPc.Call("path", "../files-other", "stat", true);
        plugin.modes(c);
        assertEquals("[]", names(c.answer().getJSObject("files")));
    }

    @Test
    public void chmodStatAndTouchOfTheAppsOwn() throws Exception {
        file("a", 0644);
        OnPc.Call c = new OnPc.Call("path", "shell/work/c1/a", "mode", 0755);
        plugin.chmod(c);
        assertEquals("", c.error());
        assertEquals(0755, unixMode(work.resolve("a"), true) & 07777);
        c = new OnPc.Call("path", "shell/work/c1/a");
        plugin.stat(c);
        JSObject st = c.answer();
        assertEquals("true 493 true 1", st.getBoolean("exists") + " " + st.getInt("mode") + " " + st.getBoolean("executable") + " " + st.getInt("size"));
        c = new OnPc.Call("path", "shell/work/c1/none");
        plugin.stat(c);
        assertFalse(c.answer().getBoolean("exists"));
        file("src/b", 0644);
        file("src/run.sh", 0744);
        Files.createSymbolicLink(work.resolve("link"), Paths.get("a"));
        c = new OnPc.Call("path", "shell/work/c1");
        plugin.execs(c);
        assertEquals("[a, src/run.sh]", list(c.answer().getJSONArray("paths")));
        c = new OnPc.Call("path", "shell/work/c1/a", "mtime", 1000); // small: it comes as an Integer
        plugin.touch(c);
        assertTrue(c.answer().getBoolean("ok"));
        assertEquals(1000, work.resolve("a").toFile().lastModified());
        c = new OnPc.Call("path", "shell/work/c1/a");
        plugin.touch(c);
        assertEquals("mtime is required", c.error());
    }
}
