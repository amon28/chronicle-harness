package dev.chronicle.app;

import static org.junit.Assert.assertEquals;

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
}
