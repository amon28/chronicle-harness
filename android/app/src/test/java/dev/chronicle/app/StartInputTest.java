package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

import org.json.JSONObject;
import org.junit.Test;

/** Decision 493: the start picture and mask files the Anima Turbo engine reads. */
public class StartInputTest {
    private static float[] floats(byte[] b) {
        ByteBuffer bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN);
        float[] f = new float[b.length / 4];
        for (int i = 0; i < f.length; i++) f[i] = bb.getFloat();
        return f;
    }

    @Test
    public void pictureAsThreePlanes() {
        int[] px = { 0xFFFF0000, 0xFF00FF00, 0xFF0000FF, 0x80336699 };
        float[] f = floats(StartInput.rgb(px));
        assertEquals(12, f.length);
        assertArrayEquals(new float[] { 1, 0, 0, 0x33 / 255f }, java.util.Arrays.copyOfRange(f, 0, 4), 1e-7f); // R
        assertArrayEquals(new float[] { 0, 1, 0, 0x66 / 255f }, java.util.Arrays.copyOfRange(f, 4, 8), 1e-7f); // G
        assertArrayEquals(new float[] { 0, 0, 1, 0x99 / 255f }, java.util.Arrays.copyOfRange(f, 8, 12), 1e-7f); // B
    }

    @Test
    public void maskIsGreyTimesAlpha() {
        int[] px = { 0xFFFFFFFF, 0xFF000000, 0x00FFFFFF, 0xFF808080, 0x80FFFFFF };
        float[] f = floats(StartInput.mask(px));
        assertEquals(1f, f[0], 1e-6f);
        assertEquals(0f, f[1], 1e-6f);
        assertEquals(0f, f[2], 1e-6f); // see-through: nothing painted
        assertEquals(128 / 255f, f[3], 1e-3f);
        assertEquals(128 / 255f, f[4], 1e-3f);
        assertTrue(StartInput.paints(px));
        assertFalse(StartInput.paints(new int[] { 0xFF000000, 0x00FFFFFF, 0xFF202020 }));
    }

    @Test
    public void changeIsKeptInRange() {
        assertEquals(0.6, StartInput.change(null), 0);
        assertEquals(0.6, StartInput.change(Double.NaN), 0);
        assertEquals(0.05, StartInput.change(0.0), 0);
        assertEquals(1.0, StartInput.change(3.0), 0);
        assertEquals(0.35, StartInput.change(0.35), 0);
    }

    @Test
    public void requestCarriesTheFiles() throws Exception {
        JSONObject r = StartInput.add(new JSONObject(), "/c/start.raw", "/m/enc.bin", 0.4, "/c/mask.raw");
        assertEquals("/c/start.raw", r.getString("init"));
        assertEquals("/m/enc.bin", r.getString("encBin"));
        assertEquals(0.4, r.getDouble("change"), 0);
        assertEquals("/c/mask.raw", r.getString("mask"));
        assertFalse(StartInput.add(new JSONObject(), "a", "b", 1, null).has("mask"));
    }

    // decision 495: one encoder for all Anima Turbo models
    private static java.io.File write(java.io.File f, byte[] b) throws Exception {
        f.getParentFile().mkdirs();
        java.nio.file.Files.write(f.toPath(), b);
        return f;
    }

    @Test
    public void ownEncoderFirstThenTheShared() throws Exception {
        java.io.File root = java.nio.file.Files.createTempDirectory("enc").toFile();
        java.io.File model = new java.io.File(root, "nova"), shared = new java.io.File(root, StartInput.SHARED);
        assertEquals(null, StartInput.encoderFor(model, shared));
        write(new java.io.File(shared, "enc.bin"), new byte[] { 1, 2, 3 });
        assertEquals(new java.io.File(shared, "enc.bin"), StartInput.encoderFor(model, shared));
        assertEquals(new java.io.File(shared, "enc.bin"), StartInput.encoderFor(null, shared));
        write(new java.io.File(model, "enc.bin"), new byte[] { 9 });
        assertEquals(new java.io.File(model, "enc.bin"), StartInput.encoderFor(model, shared));
        // decision 496: the downloaded one when neither is there
        java.io.File dl = write(new java.io.File(root, StartInput.DOWNLOADED), new byte[] { 7 });
        java.io.File other = new java.io.File(root, "other");
        assertEquals(dl, StartInput.encoderFor(other, new java.io.File(root, "none"), dl));
        assertEquals(new java.io.File(shared, "enc.bin"), StartInput.encoderFor(other, shared, dl));
        assertEquals(null, StartInput.encoderFor(other, new java.io.File(root, "none"), new java.io.File(root, "missing.bin")));
    }

    @Test
    public void encoderReleaseOnlyThatPathWithAHash() throws Exception {
        String sha = "2c868c2540d24ebcfb2b8829f1356724fd63a147b354df63f40dbb53199c9a0d";
        java.net.URL ok = new java.net.URL("https://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/anima-turbo-picture-encoder-8elite.bin");
        assertTrue(ModelStorePlugin.encoderRelease(ok, sha));
        assertFalse(ModelStorePlugin.encoderRelease(ok, null));
        assertFalse(ModelStorePlugin.encoderRelease(ok, "abc"));
        assertFalse(ModelStorePlugin.encoderRelease(new java.net.URL("http://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/x.bin"), sha));
        assertFalse(ModelStorePlugin.encoderRelease(new java.net.URL("https://github.com/someone/chronicle-harness/releases/download/anima-encoder-v1/x.bin"), sha));
        assertFalse(ModelStorePlugin.encoderRelease(new java.net.URL("https://github.com/amon28/chronicle-harness/releases/download/latest/x.bin"), sha));
        assertFalse(ModelStorePlugin.encoderRelease(new java.net.URL("https://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/x.apk"), sha));
        assertFalse(ModelStorePlugin.encoderRelease(new java.net.URL("https://github.com/amon28/chronicle-harness/releases/download/anima-encoder-v1/../x.bin"), sha));
        assertFalse(ModelStorePlugin.encoderRelease(new java.net.URL("https://github.com.evil.io/amon28/chronicle-harness/releases/download/anima-encoder-v1/x.bin"), sha));
    }

    @Test
    public void copiesOfTheSharedEncoderGo() throws Exception {
        java.io.File root = java.nio.file.Files.createTempDirectory("enc").toFile();
        byte[] enc = new byte[200000];
        for (int i = 0; i < enc.length; i++) enc[i] = (byte) (i * 31);
        java.io.File shared = write(new java.io.File(root, StartInput.SHARED + "/enc.bin"), enc);
        // a copy beside a model's pieces, one two folders down (a listed model's zip), one that differs, one in no model
        java.io.File a = write(new java.io.File(root, "own-nova/enc.bin"), enc);
        write(new java.io.File(root, "own-nova/part0.bin"), new byte[] { 0 });
        java.io.File b = write(new java.io.File(root, "anima-turbo-11/x/anima/enc.bin"), enc);
        write(new java.io.File(root, "anima-turbo-11/x/anima/part0.bin"), new byte[] { 0 });
        byte[] other = enc.clone();
        other[150000] ^= 1;
        java.io.File c = write(new java.io.File(root, "own-janima/enc.bin"), other);
        write(new java.io.File(root, "own-janima/part0.bin"), new byte[] { 0 });
        java.io.File d = write(new java.io.File(root, "notes/enc.bin"), enc);
        assertEquals(2L * enc.length, StartInput.dropCopies(root, shared));
        assertFalse(a.exists());
        assertFalse(b.exists());
        assertTrue(c.exists()); // another encoder (from its own zip): kept
        assertTrue(d.exists()); // not a model's folder: left alone
        assertTrue(shared.exists());
        assertEquals(0L, StartInput.dropCopies(root, shared));
    }

    /** Decision 606: an encoder still being copied in is not used, and the one before it stays until the new one is whole. */
    @Test
    public void anEncoderComingInIsNotUsedYet() throws Exception {
        java.io.File shared = java.nio.file.Files.createTempDirectory("enc").toFile();
        java.io.File enc = new java.io.File(shared, "enc.bin"), coming = new java.io.File(shared, ".enc.bin.importing");
        java.nio.file.Files.write(coming.toPath(), "hal".getBytes());
        assertEquals(null, StartInput.encoderFor(null, shared));
        java.nio.file.Files.write(enc.toPath(), "old".getBytes());
        assertEquals(enc, StartInput.encoderFor(null, shared));
        java.nio.file.Files.write(coming.toPath(), "half and the rest".getBytes());
        StartInput.place(coming, enc);
        assertEquals("half and the rest", new String(java.nio.file.Files.readAllBytes(enc.toPath())));
        assertEquals(1, shared.list().length);
    }
}
