package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import org.junit.Test;

/** Settings › Storage (decision 514): a folder's size counts each file once and never follows a link (Linux's has loops). */
public class StorageSizeTest {
    @Test
    public void countsFilesOnceAndSkipsLinks() throws Exception {
        File d = Files.createTempDirectory("stg").toFile();
        File sub = new File(d, "sub");
        sub.mkdirs();
        Files.write(new File(d, "a.bin").toPath(), new byte[1000]);
        Files.write(new File(sub, "b.bin").toPath(), new byte[234]);
        Files.createSymbolicLink(new File(sub, "loop").toPath(), d.toPath()); // a link back up: followed, it never ends
        Files.createSymbolicLink(new File(d, "a-again.bin").toPath(), new File(d, "a.bin").toPath());
        assertEquals(1234, ModelStorePlugin.sizeOf(d));
        assertEquals(234, ModelStorePlugin.sizeOf(sub));
        assertEquals(0, ModelStorePlugin.sizeOf(new File(d, "missing")));
    }

    /** Decision 759: a download in four ranges is as long as the whole file from the start; deleted it gives back only what came in. */
    @Test
    public void aHalfDownloadCountsWhatCameIn() throws Exception {
        File d = Files.createTempDirectory("half").toFile();
        File part = new File(d, "big.gguf.part");
        try (java.io.RandomAccessFile f = new java.io.RandomAccessFile(part, "rw")) {
            f.setLength(100_000_000);
        }
        SplitDownload.write(part, 100_000_000, new long[][] { { 0, 50_000_000, 3_000_000 }, { 50_000_000, 100_000_000, 51_000_000 } });
        long ranges = SplitDownload.rangesOf(part).length();
        assertEquals(4_000_000 + ranges, ModelStorePlugin.sizeOf(d));
        assertEquals(4_000_000, ModelStorePlugin.sizeOf(part));
        Files.write(new File(d, "one.part").toPath(), new byte[777]); // one connection: all of it is there
        assertEquals(4_000_777 + ranges, ModelStorePlugin.sizeOf(d));
    }

    /** Decision 751: 64 MB that are given back when the phone is full, and not to the program that is still filling it. */
    @Test
    public void theSpareRoomIsGivenBackInTime() throws Exception {
        long mb = 1L << 20;
        assertTrue(ModelStorePlugin.spareGoes(50 * mb, 50 * mb, 1000));
        assertTrue(ModelStorePlugin.spareGoes(0, 0, 100));
        assertFalse(ModelStorePlugin.spareGoes(0, 3 * mb, 100)); // it may not have been refused yet
        assertFalse(ModelStorePlugin.spareGoes(3 * mb, 20 * mb, 200)); // something writes: it would take this too
        assertFalse(ModelStorePlugin.spareGoes(60 * mb, 60 * mb, 1000));
        assertFalse(ModelStorePlugin.spareGoes(-1, -1, 1000)); // Android does not say
        File f = new File(Files.createTempDirectory("spare").toFile(), "spare");
        java.util.concurrent.atomic.AtomicLong free = new java.util.concurrent.atomic.AtomicLong(390 * mb);
        ModelStorePlugin.spare(f, free::get);
        assertFalse(f.exists()); // not plenty: not made
        free.set(2000 * mb);
        ModelStorePlugin.spare(f, free::get);
        for (int i = 0; i < 400 && f.length() < 64 * mb; i++) Thread.sleep(50);
        assertEquals(64 * mb, f.length());
        Thread.sleep(300);
        ModelStorePlugin.asked = System.nanoTime(); // the page asks
        java.util.concurrent.atomic.AtomicInteger looks = new java.util.concurrent.atomic.AtomicInteger();
        long[] seen = { 90 * mb, 60 * mb, 30 * mb, 2 * mb, 0, 0 };
        long[] left = new long[seen.length];
        ModelStorePlugin.spare(f, () -> {
            int i = Math.min(looks.getAndIncrement(), seen.length - 1);
            left[i] = f.length();
            return seen[i];
        });
        for (int i = 0; i < 200 && f.exists(); i++) Thread.sleep(20);
        assertFalse(f.exists());
        assertEquals(64 * mb, left[3]); // (still there while it fell)
        assertEquals(64 * mb, left[4]);
    }

    /** Decision 516: a chat's Claude Code project takes its sessions' checkpoints, logs, settings and to-dos with it – no one else's. */
    @Test
    public void claudeExtrasAreOnlyThisProjectsSessions() throws Exception {
        File claude = Files.createTempDirectory("cc").toFile();
        File proj = new File(claude, "projects/-chats-abc");
        File other = new File(claude, "projects/-root-x");
        proj.mkdirs();
        other.mkdirs();
        Files.write(new File(proj, "s1.jsonl").toPath(), new byte[10]);
        Files.write(new File(proj, "notes.txt").toPath(), new byte[1]);
        Files.write(new File(other, "s2.jsonl").toPath(), new byte[10]);
        for (String sid : new String[] { "s1", "s2" }) {
            new File(claude, "file-history/" + sid).mkdirs();
            new File(claude, "session-env/" + sid).mkdirs();
            new File(claude, "debug").mkdirs();
            new File(claude, "todos").mkdirs();
            Files.write(new File(claude, "debug/" + sid + ".txt").toPath(), new byte[5]);
            Files.write(new File(claude, "todos/" + sid + "-agent-" + sid + ".json").toPath(), new byte[2]);
        }
        java.util.Set<String> got = new java.util.TreeSet<>();
        for (File f : ModelStorePlugin.claudeExtras(proj)) got.add(claude.toPath().relativize(f.toPath()).toString());
        assertEquals(new java.util.TreeSet<>(java.util.Arrays.asList("debug/s1.txt", "file-history/s1", "session-env/s1", "todos/s1-agent-s1.json")), got);
        assertEquals(0, ModelStorePlugin.claudeExtras(new File(claude, "projects/missing")).size());
    }

    /** Decision 625: Antigravity's and Codex's saved chats, by the id in the name; what has none is not taken for one. */
    @Test
    public void anotherAgentsChatsById() throws Exception {
        String a = "0199a213-81a0-7b6c-9a55-3c1d5e7f9a01";
        String b = "0199a213-81a0-7b6c-9a55-3c1d5e7f9a02";
        File top = Files.createTempDirectory("ag").toFile();
        File day = new File(top, "sessions/2026/12/23");
        File flat = new File(top, "conversations");
        day.mkdirs();
        new File(flat, b).mkdirs();
        Files.write(new File(day, "rollout-2026-12-23T08-00-00-" + a + ".jsonl").toPath(), new byte[100]);
        Files.write(new File(day, "notes.txt").toPath(), new byte[7]);
        Files.write(new File(flat, a + ".db").toPath(), new byte[10]);
        Files.write(new File(flat, a + ".db-wal").toPath(), new byte[5]);
        Files.write(new File(flat, b + "/x.bin").toPath(), new byte[3]);
        link(new File(flat, "loop"), flat.getPath()); // never followed
        java.util.Map<String, Long> got = ModelStorePlugin.sessionSizes(flat, new File(top, "sessions"), new File(top, "missing"));
        assertEquals("{" + a + "=115, " + b + "=3}", got.toString());
    }

    private static void link(File at, String to) throws Exception {
        Files.createSymbolicLink(at.toPath(), java.nio.file.Paths.get(to));
    }

    /** Decision 559: a folder is moved out with its (proot) hard links as files, or not at all – links were left out and the original deleted. */
    @Test
    public void linksAreCopiedAsTheirFilesOrTheFolderIsRefused() throws Exception {
        File top = Files.createTempDirectory("mv").toFile();
        File root = new File(top, "chat1");
        File obj = new File(root, ".git/objects/ab");
        obj.mkdirs();
        File bytes = new File(obj, ".l2s.obj0001.0002");
        Files.write(bytes.toPath(), "blob".getBytes());
        // proot: the name → .l2s.obj0001 → .l2s.obj0001.0002, with the address Linux sees, the phone's, or one that is gone
        link(new File(obj, ".l2s.obj0001"), "/workspace/.git/objects/ab/.l2s.obj0001.0002");
        link(new File(obj, "cd12"), "/chats/chat1/.git/objects/ab/.l2s.obj0001");
        link(new File(obj, "cd13"), new File(obj, ".l2s.obj0001").getPath());
        link(new File(obj, "cd14"), "/data/old/place/.l2s.obj0001");
        link(new File(root, "again"), ".git/objects/ab/cd12");
        for (String n : new String[] { "cd12", "cd13", "cd14" }) assertEquals(bytes.getCanonicalPath(), ModelStorePlugin.linkedFile(new File(obj, n), root, null).getCanonicalPath());
        assertEquals(bytes.getCanonicalPath(), ModelStorePlugin.linkedFile(new File(root, "again"), root, null).getCanonicalPath());
        link(new File(obj, ".l2s.tmp_x"), ".l2s.tmp_x"); // git's half-written one points at itself: proot's own, skipped
        ModelStorePlugin.checkLinks(root, root, null);
        // what can't be a file there: outside the folder, a folder, nothing
        Files.write(new File(top, "secret").toPath(), new byte[3]);
        for (String to : new String[] { "../secret", ".git", "missing", "/etc" }) {
            File l = new File(root, "l");
            link(l, to);
            assertThrows(to, java.io.IOException.class, () -> ModelStorePlugin.checkLinks(root, root, null));
            l.delete();
        }
    }

    @Test
    public void sameSizeIsNotTheSameFile() throws Exception {
        byte[] a = new byte[200_000];
        byte[] b = a.clone();
        assertTrue(ModelStorePlugin.sameBytes(new java.io.ByteArrayInputStream(a), new java.io.ByteArrayInputStream(b)));
        b[199_999] = 1;
        assertFalse(ModelStorePlugin.sameBytes(new java.io.ByteArrayInputStream(a), new java.io.ByteArrayInputStream(b)));
        assertFalse(ModelStorePlugin.sameBytes(new java.io.ByteArrayInputStream(a), new java.io.ByteArrayInputStream(new byte[199_999])));
        assertTrue(ModelStorePlugin.sameBytes(new java.io.ByteArrayInputStream(new byte[0]), new java.io.ByteArrayInputStream(new byte[0])));
    }

    /** Decision 717: Go makes its module cache read-only. (Root may delete it anyway: then this says nothing.) */
    @Test
    public void aReadOnlyFolderGoesToo() throws Exception {
        File chat = Files.createTempDirectory("chat").toFile();
        File mod = new File(chat, "go/pkg/mod/x@v1");
        mod.mkdirs();
        Files.write(new File(mod, "x.go").toPath(), new byte[3]);
        assertTrue(mod.setWritable(false, false));
        ModelStorePlugin.wipe(chat);
        assertFalse(chat.exists());
    }
}
