package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** The files of the second copy of the chats (decision 758). */
public class CopyFilesTest {
    @Rule
    public final TemporaryFolder tmp = new TemporaryFolder();
    private File dir;
    private static final List<String> NONE = Collections.emptyList();

    @Before
    public void folder() {
        dir = new File(tmp.getRoot(), "secondcopy"); // (made by the first write)
    }

    private void put(String name, String text) throws IOException {
        CopyFiles.put(dir, name, text.getBytes(), 0, () -> 1L << 30);
    }

    private String names() {
        String[] l = Arrays.stream(CopyFiles.all(dir)).map(File::getName).toArray(String[]::new);
        Arrays.sort(l);
        return String.join(" ", l);
    }

    @Test
    public void aNewOneTakesThePlaceOfTheOldAndOfNoOther() throws IOException {
        put("c.one.1", "old");
        put("c.one-more.1", "another");
        put("a.one.1", "a picture");
        put("c.one.2", "new");
        assertEquals("a.one.1 c.one-more.1 c.one.2", names());
        assertArrayEquals("new".getBytes(), CopyFiles.get(dir, "c.one.2"));
    }

    @Test
    public void onAFullPhoneTheOldOneStays() throws IOException {
        put("c.one.1", "old");
        assertThrows(CopyFiles.NoRoom.class, () -> CopyFiles.put(dir, "c.one.2", new byte[100], 1000, () -> 1099));
        assertEquals("c.one.1", names());
        CopyFiles.put(dir, "c.one.2", new byte[100], 1000, () -> 1100);
        CopyFiles.put(dir, "c.one.3", new byte[100], 1000, () -> -1); // Android does not say
        assertEquals("c.one.3", names());
    }

    @Test
    public void aWriteThatFailsLeavesTheOldOne() throws IOException {
        put("c.one.1", "old");
        assertTrue(new File(dir, "c.one.2/in the way").mkdirs()); // the rename is refused
        assertThrows(IOException.class, () -> put("c.one.2", "new"));
        assertArrayEquals("old".getBytes(), CopyFiles.get(dir, "c.one.1"));
        assertFalse(new File(dir, ".half").exists());
    }

    @Test
    public void whatACutOffWriteLeftIsNoFileOfTheCopy() throws IOException {
        put("c.one.1", "old");
        Files.write(new File(dir, ".half").toPath(), "ha".getBytes());
        assertEquals("c.one.1", names());
        CopyFiles.tidy(dir);
        assertFalse(new File(dir, ".half").exists());
    }

    @Test
    public void deletingOneAllChatsAndSingleFiles() throws IOException {
        for (String n : new String[] { "c.one.1", "c.one%2E.1", "c.two.1", "a.one.1", "s..1", "s..2" }) Files.write(ready(n), new byte[1]);
        CopyFiles.remove(dir, Collections.singletonList("c.one"), Collections.singletonList("s..1"));
        assertEquals("a.one.1 c.one%2E.1 c.two.1 s..2", names());
        CopyFiles.remove(dir, Collections.singletonList("c"), NONE);
        assertEquals("a.one.1 s..2", names());
        CopyFiles.remove(dir, Collections.singletonList("s."), NONE);
        assertEquals("a.one.1", names());
        assertEquals(0, CopyFiles.remove(new File(dir, "nowhere"), Collections.singletonList("c"), NONE));
    }

    /** review: listFiles gives null when the folder cannot be read; that was "no copy", and a start without settings began anew. */
    @Test
    public void aFolderThatCannotBeReadIsNoEmptyOne() throws IOException {
        assertEquals(0, CopyFiles.read(dir).length); // (none yet)
        Files.write(dir.toPath(), new byte[1]); // (root reads every folder: something that is there and gives no list)
        assertThrows(IOException.class, () -> CopyFiles.read(dir));
    }

    /** review: the phone gets full in the middle of the write (/dev/full: opened, and each write is refused with ENOSPC). */
    @Test
    public void fullInTheMiddleOfAWrite() throws IOException {
        org.junit.Assume.assumeTrue(new File("/dev/full").exists());
        put("c.one.1", "old");
        Files.createSymbolicLink(new File(dir, ".half").toPath(), new File("/dev/full").toPath());
        IOException e = assertThrows(IOException.class, () -> put("c.one.2", "new"));
        assertTrue(e.getMessage(), e.getMessage().contains("No space left"));
        assertEquals("c.one.1", names());
        assertFalse(Files.isSymbolicLink(new File(dir, ".half").toPath()));
        put("c.one.2", "new");
        assertEquals("c.one.2", names());
    }

    /** review: 2,000 chats, each write looks through the folder. */
    @Test
    public void manyFiles() throws IOException {
        for (int i = 0; i < 2000; i++) Files.write(ready("c.0f8fad5b-d9cb-469f-a165-7086772895" + i + ".k1"), new byte[1]);
        long t = System.nanoTime();
        for (int i = 0; i < 100; i++) put("c.0f8fad5b-d9cb-469f-a165-7086772895" + i + ".k2", "new");
        System.out.println("CopyFiles: a write beside 2,000 files " + (System.nanoTime() - t) / 100_000_000.0 + " ms");
        assertEquals(2000, CopyFiles.all(dir).length);
        assertTrue(new File(dir, "c.0f8fad5b-d9cb-469f-a165-70867728957.k2").exists());
    }

    private java.nio.file.Path ready(String n) {
        dir.mkdirs();
        return new File(dir, n).toPath();
    }

    @Test
    public void noNameLeadsOutOfTheFolder() {
        for (String n : new String[] { "../c.one.1", "c../../x.1", "/c.one.1", "c.one", ".half", "", null, "c.a b.1", "c.one.1/" }) {
            assertFalse(String.valueOf(n), CopyFiles.ours(n));
            assertThrows(IOException.class, () -> CopyFiles.put(dir, n, new byte[1], 0, () -> 1L << 30));
            assertThrows(IOException.class, () -> CopyFiles.get(dir, n));
        }
    }
}
