package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import org.junit.Test;

/** Review of decision 735: what FileSender makes of what a folder's app says about a file. */
public class Review735Test {
    private static FileSender of(byte[] all, long size, long mtime, long sizeAfter, long mtimeAfter) throws Exception {
        int[] asked = { 0 };
        return new FileSender(new FileSender.Source() {
            @Override public InputStream open() { return new ByteArrayInputStream(all); }
            @Override public long[] now() { return asked[0]++ == 0 ? new long[] { size, mtime } : new long[] { sizeAfter, mtimeAfter }; }
        });
    }

    private static void readAll(FileSender s) throws Exception {
        while (s.next(1000) > 0) s.pieceSum();
    }

    @Test
    public void aSizeThatIsTooSmallOrTooBigIsNeverTakenForTheWholeFile() throws Exception {
        for (long said : new long[] { 0, 2999, 3001 }) {
            FileSender s = of(new byte[3000], said, 5, said, 5);
            try {
                readAll(s);
                fail("a size of " + said + " passed");
            } catch (java.io.IOException e) {
                assertEquals(null, s.sum());
            }
        }
    }

    /** Nobody gives a size, a stream that ends early looks like the end: the sum is of what came. The page has to say so (review735.test.js). */
    @Test
    public void withoutASizeTheEndOfTheStreamCounts() throws Exception {
        FileSender s = of(new byte[1500], -1, -1, -1, -1);
        readAll(s);
        assertEquals(1500, s.read());
    }
}
