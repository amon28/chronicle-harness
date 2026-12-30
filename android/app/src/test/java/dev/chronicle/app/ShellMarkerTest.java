package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

/** What is written after a command (decision 615), run by a real sh. */
public class ShellMarkerTest {
    private static String run(String cmd, String typed) throws Exception {
        File flag = File.createTempFile("ocm-in", "");
        if (typed == null) flag.delete();
        Process p = new ProcessBuilder("sh").redirectErrorStream(true).start();
        p.getOutputStream().write(ShellPlugin.withMarker(cmd, "@@END_", flag.getPath()).getBytes(StandardCharsets.UTF_8));
        p.getOutputStream().flush();
        if (typed != null) {
            Thread.sleep(300);
            p.getOutputStream().write(typed.getBytes(StandardCharsets.UTF_8));
            p.getOutputStream().flush();
        }
        Thread.sleep(1500); // the time limit on what was typed and not read
        p.getOutputStream().close();
        p.waitFor(5, TimeUnit.SECONDS);
        String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertFalse(flag.exists());
        return out;
    }

    @Test
    public void exitCodesAndAnswers() throws Exception {
        assertEquals("hi\n@@END_0__\n", run("echo hi", null));
        assertEquals("@@END_1__\n", run("false", null));
        assertEquals("got bob\n@@END_0__\n", run("read x; echo \"got $x\"", "bob\n"));
        // after `set -e` the clean-up itself must not end the shell
        assertEquals("got bob\n@@END_0__\n", run("set -e; read x; echo \"got $x\"", "bob\n"));
        // typed and never read: not run as the next command
        assertEquals("done\n@@END_0__\n", run("sleep 0.6; echo done", "echo OOPS\n"));
    }

    private static final String MARK = "__OCMDONE0123456789_";

    /** The output in pieces, as ShellPlugin.onData reads it: "output|exit code" and the piece that ended it, or null. */
    private static String read(int max, int keep, String... pieces) {
        StringBuilder buf = new StringBuilder();
        for (int n = 0; n < pieces.length; n++) {
            buf.append(pieces[n]);
            if (buf.length() > max) buf.delete(0, buf.length() - keep);
            int i = ShellPlugin.markerAt(buf, MARK, pieces[n].length());
            int end = i < 0 ? -1 : buf.indexOf("__", i + MARK.length());
            if (end >= 0) return buf.substring(0, i) + "|" + buf.substring(i + MARK.length(), end) + " @" + n;
        }
        return null;
    }

    @Test
    public void markerInTwoPieces() {
        String all = "some output\n" + MARK + "137__\n";
        for (int cut = 1; cut < all.length() - 3; cut++) {
            assertEquals("cut at " + cut, "some output\n|137 @1", read(4000, 2000, all.substring(0, cut), all.substring(cut)));
        }
        // one character at a time: the last "_" ends it
        assertEquals("some output\n|137 @" + (all.length() - 2), read(4000, 2000, all.split("")));
    }

    @Test
    public void markerInThePieceThatCutsTheBuffer() {
        String a = "a".repeat(3990);
        assertEquals("a".repeat(2000 - MARK.length() - 5) + "|7 @1", read(4000, 2000, a, "a".repeat(50) + MARK + "7__\n\n"));
        // a piece longer than what is kept
        assertEquals("a".repeat(2000 - MARK.length() - 4) + "|0 @1", read(4000, 2000, a, "a".repeat(3000) + MARK + "0__\n"));
        // the marker cut in two, and the buffer cut with its second half
        String tail = MARK.substring(9) + "255__\n";
        String kept = read(4000, 2000, a + MARK.substring(0, 9), tail);
        assertEquals("a".repeat(2000 - MARK.length() - 6) + "|255 @1", kept);
    }

    @Test
    public void whatWasSearchedIsNotSearchedAgain() {
        // a marker far back in the text is out of reach: the search does not start at the beginning any more
        StringBuilder buf = new StringBuilder(MARK).append("x".repeat(100000));
        assertEquals(-1, ShellPlugin.markerAt(buf, MARK, 8192));
        assertEquals(0, ShellPlugin.markerAt(buf, MARK, buf.length()));
        buf.append(MARK);
        assertEquals(buf.length() - MARK.length(), ShellPlugin.markerAt(buf, MARK, MARK.length()));
    }
}
