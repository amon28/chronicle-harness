package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

/** An HTTP answer is handed on in pieces and never gathered whole (decision 606). */
public class TextPiecesTest {
    private static List<String> read(String s) throws IOException {
        List<String> out = new ArrayList<>();
        TextPieces.read(new StringReader(s), 0, out::add);
        return out;
    }

    /** `n` characters without any line end, like a video or a zip. */
    private static Reader endless(final long n) {
        return new Reader() {
            long left = n;

            @Override
            public int read(char[] b, int off, int len) {
                if (left <= 0) return -1;
                int k = (int) Math.min(left, len);
                Arrays.fill(b, off, off + k, 'x');
                left -= k;
                return k;
            }

            @Override
            public void close() {}
        };
    }

    @Test
    public void eachEventIsHandedOnAtItsBlankLine() throws Exception {
        assertEquals(Arrays.asList("data: a\n\n", "event: x\ndata: b\n\n", "data: c\n"), read("data: a\n\nevent: x\ndata: b\n\ndata: c"));
    }

    @Test
    public void everyKindOfLineEndBecomesTheSame() throws Exception {
        assertEquals(Arrays.asList("a\n\n", "b\nc\n"), read("a\r\n\r\nb\rc\r\n"));
    }

    @Test
    public void aFileWithoutLinesComesInSmallPieces() throws Exception {
        final long[] sum = { 0, 0 };
        TextPieces.read(endless(5_000_000), 0, (t) -> {
            sum[0] += t.length();
            sum[1] = Math.max(sum[1], t.length());
        });
        assertEquals(5_000_001, sum[0]); // and the line end
        assertTrue("biggest piece " + sum[1], sum[1] <= TextPieces.PIECE + 1);
    }

    @Test
    public void pastTheLimitItStops() throws Exception {
        final long[] sum = { 0 };
        try {
            TextPieces.read(endless(Long.MAX_VALUE), 2_000_000, (t) -> sum[0] += t.length());
            fail("read on");
        } catch (TextPieces.TooBig e) {
            assertTrue(e.getMessage(), e.getMessage().startsWith("This is bigger than 2 MB"));
        }
        assertEquals(2_000_000, sum[0]);
    }

    @Test
    public void anEmojiIsNeverCutInTwo() throws Exception {
        StringBuilder s = new StringBuilder("x");
        for (int i = 0; i < TextPieces.PIECE; i++) s.append("😀");
        List<String> out = read(s.toString());
        assertTrue(out.size() > 1);
        for (String p : out) assertFalse(Character.isHighSurrogate(p.charAt(p.length() - 1)));
        assertEquals(s + "\n", String.join("", out));
    }
}
