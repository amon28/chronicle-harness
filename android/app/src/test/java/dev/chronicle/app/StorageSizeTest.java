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
}
