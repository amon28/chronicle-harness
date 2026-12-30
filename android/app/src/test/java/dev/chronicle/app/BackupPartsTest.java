package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import android.content.ContentResolver;
import android.content.Context;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Random;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Decision 740: what is unchanged goes from the last backup into the new one without the page – and never something else than what is on the phone; and a backup is read to its end. */
public class BackupPartsTest {
    private OnPc.App app;
    private PhoneFolder phone;
    private FolderPlugin plugin;
    private final byte[] text = "a text that compresses well, and again a text that compresses well. ".repeat(9000).getBytes(), picture = bytes(700_000, 5);
    private byte[] old;

    @Before
    public void up() throws Exception {
        android.os.Build.VERSION.SDK_INT = 36;
        app = new OnPc.App();
        phone = new PhoneFolder(new File(app.dir, "phone"));
        Context c = new android.content.ContextWrapper(null) {
            @Override public File getFilesDir() { return app.getFilesDir(); }
            @Override public File getCacheDir() { return app.getCacheDir(); }
            @Override public ContentResolver getContentResolver() { return phone; }
        };
        plugin = new FolderPlugin() {
            @Override public Context getContext() { return c; }
            @Override protected void notifyListeners(String event, JSObject data) {}
        };
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(b)) {
            z.putNextEntry(new ZipEntry("a.txt"));
            z.write(text);
            ZipEntry e = new ZipEntry("p.png");
            e.setMethod(ZipEntry.STORED);
            e.setSize(picture.length);
            e.setCrc(crc(picture));
            z.putNextEntry(e);
            z.write(picture);
        }
        old = b.toByteArray();
        Files.write(phone.dir.toPath().resolve("old.zip"), old);
    }

    @After
    public void down() {
        app.remove();
        android.os.Build.VERSION.SDK_INT = 0;
    }

    private static byte[] bytes(int n, int seed) {
        byte[] b = new byte[n];
        new Random(seed).nextBytes(b);
        return b;
    }

    private static long crc(byte[] b) {
        CRC32 c = new CRC32();
        c.update(b);
        return c.getValue();
    }

    private static String sha(byte[] b) throws Exception {
        return FileSender.hex(MessageDigest.getInstance("SHA-256").digest(b));
    }

    private byte[] at(String name) throws IOException {
        return Files.readAllBytes(phone.dir.toPath().resolve(name));
    }

    private long[] place(String name) throws IOException {
        // the first file begins at 0, the second after it: found by its header
        try (ZipFile z = new ZipFile(phone.dir.toPath().resolve("old.zip").toFile())) {
            long comp = z.getEntry(name).getCompressedSize();
            if (name.equals("a.txt")) return new long[] { 0, comp };
            for (int i = 1; i < old.length - 35; i++) if (old[i] == 0x50 && old[i + 1] == 0x4b && old[i + 2] == 3 && old[i + 3] == 4 && new String(old, i + 30, 5).equals(name)) return new long[] { i, comp };
            throw new IOException("no " + name);
        }
    }

    private JSObject part(String name, byte[] now) throws Exception {
        long[] p = place(name);
        return (JSObject) new JSObject().put("at", p[0]).put("entry", true).put("len", p[1]).put("method", name.equals("a.txt") ? 8 : 0).put("plain", now.length).put("crc", crc(now)).put("sha", sha(now));
    }

    private static JSObject literal(byte[] b) {
        return new JSObject().put("b64", Base64.encodeToString(b, Base64.NO_WRAP)).put("len", b.length);
    }

    private JSObject parts(boolean append, Object... parts) throws Exception {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "new.zip", "from", "old.zip", "append", append, "parts", new JSArray(Arrays.asList(parts)));
        plugin.writeParts(c);
        return c.answer();
    }

    private JSObject check(String name) throws Exception {
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", name, "id", "1");
        plugin.checkZip(c);
        return c.answer();
    }

    @Test
    public void whatIsUnchangedIsCopiedAndTheRestComesFromThePage() throws Exception {
        assertEquals("", parts(false, literal("head".getBytes()), part("a.txt", text)).optString("error"));
        assertEquals("", parts(true, part("p.png", picture), literal("tail".getBytes())).optString("error"));
        byte[] got = at("new.zip");
        int n = (int) place("a.txt")[1];
        assertEquals(4 + n + picture.length + 4, got.length);
        assertArrayEquals(Arrays.copyOfRange(old, 35, 35 + n), Arrays.copyOfRange(got, 4, 4 + n));
        assertArrayEquals(picture, Arrays.copyOfRange(got, 4 + n, 4 + n + picture.length));
        assertArrayEquals("the old one is only read", old, at("old.zip"));
    }

    @Test
    public void nothingElseThanWhatIsOnThePhoneIsTaken() throws Exception {
        byte[] other = text.clone();
        other[77]++;
        JSObject wrong = part("a.txt", other);
        wrong.remove("crc");
        for (JSObject p : new JSObject[] { part("a.txt", other), wrong, part("p.png", bytes(700_000, 6)), (JSObject) part("a.txt", text).put("at", 5), (JSObject) part("a.txt", text).put("at", 1L << 40),
            (JSObject) part("a.txt", text).put("at", -1), (JSObject) part("a.txt", text).put("len", place("a.txt")[1] - 1), (JSObject) part("a.txt", text).put("len", place("a.txt")[1] + 9), (JSObject) part("p.png", picture).put("len", old.length),
            (JSObject) part("a.txt", text).put("plain", 3), (JSObject) part("a.txt", text).put("entry", false), (JSObject) part("a.txt", text).put("sha", "") }) {
            JSObject r = parts(false, literal("head".getBytes()), p);
            assertEquals(p + " " + r, "OLD", r.optString("code"));
        }
    }

    @Test
    public void aDamagedMissingOrCloudFileIsNoticed() throws Exception {
        JSObject a = part("a.txt", text), p = part("p.png", picture);
        Random rnd = new Random(1);
        int from = 35, to = from + (int) place("a.txt")[1];
        for (int i = 0; i < 60; i++) {
            byte[] bad = old.clone();
            bad[from + rnd.nextInt(to - from)] ^= (byte) (1 << rnd.nextInt(8));
            Files.write(phone.dir.toPath().resolve("old.zip"), bad);
            assertEquals("OLD", parts(false, a).optString("code"));
        }
        Files.write(phone.dir.toPath().resolve("old.zip"), Arrays.copyOf(old, old.length / 2));
        assertEquals("OLD", parts(false, p).optString("code"));
        Files.write(phone.dir.toPath().resolve("old.zip"), old);
        phone.piped = true;
        assertEquals("OLD", parts(false, a).optString("code"));
        phone.piped = false;
        phone.breaksAt = 20; // (its header can be read, no more)
        assertEquals("OLD", parts(false, a).optString("code"));
        phone.breaksAt = Long.MAX_VALUE;
        assertTrue(phone.dir.toPath().resolve("old.zip").toFile().delete());
        assertEquals("OLD", parts(false, a).optString("code"));
    }

    @Test
    public void aFullPhoneIsNotTheOldFilesFault() throws Exception {
        phone.room = 100_000;
        JSObject r = parts(false, part("p.png", picture));
        assertTrue(r.toString(), r.optString("error").contains("ENOSPC"));
        assertEquals("", r.optString("code"));
        assertFalse(phone.dir.toPath().resolve("new.zip").toFile().exists());
    }

    /** Decision 741: a picked file is read where it is; one that was not picked, never. */
    @Test
    public void aPickedFileIsReadAndNoOther() throws Exception {
        android.net.Uri uri = phone.uri("old.zip");
        OnPc.Call c = new OnPc.Call("file", uri.toString(), "offset", 0, "length", 50);
        plugin.readAt(c);
        assertTrue(c.error(), c.error().contains("not a picked file"));
        c = new OnPc.Call("file", uri.toString(), "id", "x");
        plugin.checkZip(c);
        assertTrue(c.error(), c.error().contains("not a picked file"));
        JSObject r = plugin.picked(uri);
        assertEquals(uri.toString(), r.getString("file"));
        c = new OnPc.Call("file", uri.toString(), "id", "x");
        plugin.checkZip(c);
        assertEquals("", c.error());
        assertTrue(c.answer().toString(), c.answer().getBoolean("whole"));
        c = new OnPc.Call("file", uri.toString(), "offset", 10, "length", 50);
        plugin.readAt(c);
        assertArrayEquals(java.util.Arrays.copyOfRange(old, 10, 60), Base64.decode(c.answer().getString("data"), Base64.DEFAULT));
        assertArrayEquals("nothing is written", old, at("old.zip"));
    }

    @Test
    public void aFileIsReadAtAPlace() throws Exception {
        for (int[] q : new int[][] { { 0, 100 }, { 5000, 70_000 }, { old.length - 9, 100 }, { old.length + 5, 5 } }) {
            OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "old.zip", "offset", q[0], "length", q[1]);
            plugin.readAt(c);
            assertEquals(old.length, c.answer().getInt("size"));
            assertArrayEquals(q[0] > old.length ? new byte[0] : Arrays.copyOfRange(old, q[0], Math.min(old.length, q[0] + q[1])), Base64.decode(c.answer().getString("data"), 0));
        }
        phone.piped = true;
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "old.zip", "offset", 0, "length", 5);
        plugin.readAt(c);
        assertNotEquals("", c.error());
    }

    @Test
    public void aWholeZipIsWholeAndADamagedOneNever() throws Exception {
        JSObject r = check("old.zip");
        assertTrue(r.toString(), r.getBoolean("whole"));
        assertEquals(2, r.getInt("entries"));
        Random rnd = new Random(2);
        for (int i = 0; i < 400; i++) {
            byte[] bad = old.clone();
            int at = i < 200 ? rnd.nextInt(old.length) : old.length - 1 - rnd.nextInt(130);
            bad[at] ^= (byte) (1 << rnd.nextInt(8));
            Files.write(phone.dir.toPath().resolve("bad.zip"), bad);
            r = check("bad.zip");
            assertEquals(r.toString(), "", r.optString("error"));
            if (r.getBoolean("whole")) assertTrue("byte " + at + " of " + old.length, opensTheSame(phone.dir.toPath().resolve("bad.zip").toFile()));
        }
        for (int cut : new int[] { 0, 10, 22, 5000, old.length / 2, old.length - 22, old.length - 1 }) {
            Files.write(phone.dir.toPath().resolve("bad.zip"), Arrays.copyOf(old, cut));
            assertFalse(check("bad.zip").getBoolean("whole"));
        }
        phone.piped = true;
        r = check("old.zip");
        assertNotEquals("one that cannot be read is not said to be broken: " + r, "", r.optString("error"));
        assertEquals("FAR", r.optString("code"));
        phone.piped = false;
        phone.dir.toPath().resolve("old.zip").toFile().delete();
        r = check("old.zip");
        assertNotEquals("", r.optString("error"));
        assertEquals("gone is not far", "", r.optString("code"));
    }

    /** near: a folder that is not in the phone's own storage is not read: its app may fetch all of the file for it. */
    @Test
    public void aCloudFolderIsLeftAlone() throws Exception {
        String cloud = android.provider.DocumentsContract.buildTreeDocumentUri("org.nextcloud.documents", "root").toString();
        for (boolean near : new boolean[] { true, false }) {
            phone.calls.clear();
            OnPc.Call c = new OnPc.Call("uri", cloud, "path", "old.zip", "id", "1", "near", near);
            plugin.checkZip(c);
            assertEquals(near ? "FAR" : "", c.answer().optString("code"));
            assertEquals(near, !c.answer().optBoolean("whole"));
            c = new OnPc.Call("uri", cloud, "path", "old.zip", "offset", 0, "length", 9, "near", near);
            plugin.readAt(c);
            assertEquals(near ? "FAR" : "", c.answer().optString("code"));
            assertEquals(near, !phone.calls.contains("open r old.zip"));
        }
        OnPc.Call c = new OnPc.Call("uri", phone.tree().toString(), "path", "old.zip", "id", "1", "near", true);
        plugin.checkZip(c);
        assertTrue(c.answer().toString(), c.answer().optBoolean("whole"));
    }

    /** A date or another number nobody needs was changed: every file in it is still what it was. */
    private boolean opensTheSame(File f) {
        try (ZipFile z = new ZipFile(f)) {
            return Arrays.equals(text, z.getInputStream(z.getEntry("a.txt")).readAllBytes()) && Arrays.equals(picture, z.getInputStream(z.getEntry("p.png")).readAllBytes());
        } catch (Exception e) {
            return false;
        }
    }
}
