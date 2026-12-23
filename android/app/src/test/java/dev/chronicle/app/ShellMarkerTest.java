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
}
