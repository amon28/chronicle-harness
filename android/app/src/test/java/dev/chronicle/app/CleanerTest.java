package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.TreeSet;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.json.JSONArray;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Settings › Storage and the leftovers' cleaner delete gigabytes at a time: what they take, and that it is nothing else. */
public class CleanerTest {
    private OnPc.App app;
    private ModelStorePlugin plugin;
    private Path models;

    @Before
    public void up() throws IOException {
        app = new OnPc.App();
        plugin = new ModelStorePlugin() {
            @Override
            public Context getContext() {
                return app;
            }
        };
        models = app.getExternalFilesDir("models").toPath();
        ModelStorePlugin.busyPaths.clear();
    }

    @After
    public void down() {
        ModelStorePlugin.busyPaths.clear();
        app.remove();
    }

    private static void put(Path p, String text, int hoursOld) throws IOException {
        Files.createDirectories(p.getParent());
        Files.write(p, text.getBytes());
        assertTrue(p.toFile().setLastModified(System.currentTimeMillis() - hoursOld * 3600_000L - 60_000L));
    }

    /** Every file and link left in the app, with its folder. */
    private String left() throws IOException {
        try (Stream<Path> s = Files.walk(app.dir.toPath())) {
            return s.filter(p -> !Files.isDirectory(p, java.nio.file.LinkOption.NOFOLLOW_LINKS)).map(p -> app.dir.toPath().relativize(p).toString()).collect(Collectors.toCollection(TreeSet::new)).toString();
        }
    }

    private JSObject temp(boolean clean) throws Exception {
        OnPc.Call c = new OnPc.Call("clean", clean);
        plugin.temp(c);
        return c.answer();
    }

    private static String names(JSONArray items) {
        TreeSet<String> s = new TreeSet<>();
        for (int i = 0; i < items.length(); i++) s.add(items.optJSONObject(i).optString("name"));
        return s.toString();
    }

    @Test
    public void onlyLeftoversGo() throws Exception {
        put(models.resolve("chat.gguf"), "model", 100);
        put(models.resolve("my.part.gguf"), "a model named like that", 100);
        put(models.resolve("sdxl/unet.bin"), "unet", 100);
        put(models.resolve("embeddings.txt"), "x", 100);
        put(app.dir.toPath().resolve("sdcard/embeddings/style.safetensors"), "style", 100);
        put(app.getCacheDir().toPath().resolve("share/new.pdf"), "new", 0);
        put(app.getCacheDir().toPath().resolve("other/old.bin"), "not the cleaner's", 100);
        put(app.getFilesDir().toPath().resolve("models/npu.so"), "npu", 100);
        put(app.dir.toPath().resolve("sdcard/embeddings/.now.part"), "being copied", 0);
        String kept = left();
        put(models.resolve("half.gguf.part"), "half", 0);
        put(models.resolve("sdxl/vae.bin.part"), "ha", 0);
        put(models.resolve("sdxl/deep/er/clip.bin.part"), "ha", 0);
        put(models.resolve("big.unzip/a/b"), "unpacked", 0);
        put(app.dir.toPath().resolve("sdcard/embeddings/.old.part"), "old", 2);
        put(app.getCacheDir().toPath().resolve("share/old.pdf"), "old", 2);
        String all = left();
        JSObject r = temp(false);
        assertEquals("[.old.part, big.unzip, clip.bin.part, half.gguf.part, old.pdf, vae.bin.part]", names(r.getJSONArray("items")));
        assertEquals(4 + 2 + 2 + 8 + 3 + 3, r.getLong("bytes"));
        assertEquals("only looked", all, left());
        r = temp(true);
        assertEquals(22, r.getLong("freed"));
        assertEquals(kept, left());
        assertEquals("[]", names(temp(false).getJSONArray("items")));
    }

    @Test
    public void aFileOnItsWayToSaveAsStays() throws Exception {
        Path save = app.getCacheDir().toPath().resolve("share/save");
        put(save.resolve("chat.zip"), "still copied", 0);
        assertTrue(save.toFile().setLastModified(System.currentTimeMillis() - 2 * 3600_000L)); // the folder was made then
        assertEquals("[]", names(temp(true).getJSONArray("items")));
        assertTrue(Files.exists(save.resolve("chat.zip")));
    }

    @Test
    public void aRunningDownloadIsLeftAlone() throws Exception {
        for (String f : new String[] { "run.gguf.part", "run.gguf.part.ranges", "m/run.bin.part", "z.unzip/x" }) put(models.resolve(f), "1", 5);
        ModelStorePlugin.busyPaths.add(models.resolve("run.gguf").toString());
        ModelStorePlugin.busyPaths.add(models.resolve("m/run.bin").toString());
        ModelStorePlugin.busyPaths.add(models.resolve("z").toString());
        String all = left();
        assertEquals(0, temp(true).getLong("freed"));
        assertEquals(all, left());
    }

    @Test
    public void aSplitDownloadGoesWithItsProgress() throws Exception {
        File part = models.resolve("a.gguf.part").toFile();
        put(part.toPath(), "0123456789", 1);
        SplitDownload.write(part, 100, new long[][] { { 0, 50, 7 }, { 50, 100, 51 } });
        put(models.resolve("b.gguf.part.ranges"), "size 5\n0 5 5\n", 1); // its .part is gone already
        assertEquals("what came in, not the file's length", 8 + 13, temp(false).getLong("bytes"));
        temp(true);
        assertEquals("a .part alone would be read as all there, progress alone as nothing", "[]", left());
    }

    private JSObject remove(String area, String... names) throws Exception {
        JSArray a = new JSArray();
        for (String n : names) a.put(n);
        OnPc.Call c = new OnPc.Call("area", area, "names", a);
        plugin.removeUsage(c);
        return c.answer();
    }

    @Test
    public void onlyTheNamedThingsOfThatFolderGo() throws Exception {
        put(models.resolve("a.gguf"), "12345", 0);
        put(models.resolve("b.gguf"), "1", 0);
        put(app.getFilesDir().toPath().resolve("chats.json"), "chats", 0);
        put(app.dir.toPath().resolve("sdcard/keep"), "1", 0);
        String all = left();
        JSObject r = remove("models", "", ".", "..", "../keep", "/", "..\\keep", "missing", app.getFilesDir() + "/chats.json");
        assertEquals(0, r.getLong("freed"));
        assertEquals(all, left());
        assertEquals("that area cannot be cleared here", remove("files", "chats.json").getString("error"));
        assertEquals("that area cannot be cleared here", remove("", "chats.json").getString("error"));
        assertEquals(5, remove("models", "a.gguf").getLong("freed"));
        assertEquals("[files/chats.json, sdcard/keep, sdcard/models/b.gguf]", left());
    }

    @Test
    public void aLinkInAChatsFolderTakesNothingAlong() throws Exception {
        Path work = app.getFilesDir().toPath().resolve("shell/work");
        put(app.getFilesDir().toPath().resolve("linux/rootfs/root/thesis"), "years", 0);
        put(work.resolve("c1/a"), "1", 0);
        Files.createSymbolicLink(work.resolve("c1/home"), app.getFilesDir().toPath().resolve("linux/rootfs/root"));
        Files.createSymbolicLink(work.resolve("c2"), app.getFilesDir().toPath().resolve("linux/rootfs/root"));
        remove("chatWork", "c1", "c2");
        assertEquals("[files/linux/rootfs/root/thesis]", left());
    }

    @Test
    public void nothingUnderARunningDownloadGoes() throws Exception {
        put(models.resolve("m/x.bin.part"), "1", 0);
        put(models.resolve("one.gguf.part"), "1", 0);
        put(models.resolve("one.gguf.part.ranges"), "1", 0);
        ModelStorePlugin.busyPaths.add(models.resolve("m/x.bin").toString());
        ModelStorePlugin.busyPaths.add(models.resolve("one.gguf").toString());
        String all = left();
        JSObject r = remove("models", "m", "one.gguf.part", "one.gguf.part.ranges");
        assertEquals("[\"m\",\"one.gguf.part\",\"one.gguf.part.ranges\"]", r.getJSONArray("kept").toString());
        assertEquals(all, left());
        // the way the models' own rows and the model list delete
        for (String n : new String[] { "m", "one.gguf", "one.gguf.part", "one.gguf.part.ranges" }) {
            OnPc.Call c = new OnPc.Call("name", n);
            plugin.remove(c);
            assertEquals(n, "it is still being downloaded", c.error());
        }
        assertEquals(all, left());
        ModelStorePlugin.busyPaths.clear(); // paused
        OnPc.Call c = new OnPc.Call("name", "one.gguf");
        plugin.remove(c);
        assertEquals("", c.error());
        assertEquals("[sdcard/models/m/x.bin.part]", left());
    }

    @Test
    public void aModelGoesWithItsHalfDownload() throws Exception {
        for (String f : new String[] { "a.gguf", "a.gguf.part", "a.gguf.part.ranges", "a.gguf.part.ranges.tmp", "a.gguf.unzip/x", "a.gguf2", "aXgguf" }) put(models.resolve(f), "1", 0);
        OnPc.Call c = new OnPc.Call("name", "a.gguf");
        plugin.remove(c);
        assertEquals("", c.error());
        assertEquals("[sdcard/models/a.gguf2, sdcard/models/aXgguf]", left());
        for (String n : new String[] { "../a.gguf2", "..", ".", "", "m/x", null }) {
            c = n == null ? new OnPc.Call() : new OnPc.Call("name", n);
            plugin.remove(c);
            assertEquals("bad model name", c.error());
        }
        assertEquals("[sdcard/models/a.gguf2, sdcard/models/aXgguf]", left());
    }
}
