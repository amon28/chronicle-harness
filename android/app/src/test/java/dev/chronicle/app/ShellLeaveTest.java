package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

/** A chat's folders change, so another shell takes this one's place (decision 668): proot ends all it runs when killed. */
public class ShellLeaveTest {
    private static ShellPlugin.Sh shell(String cmd) throws Exception {
        ShellPlugin.Sh s = new ShellPlugin.Sh();
        s.p = new ProcessBuilder("sh").redirectErrorStream(true).start();
        s.in = s.p.getOutputStream();
        s.in.write((cmd + "\n").getBytes(StandardCharsets.UTF_8));
        s.in.flush();
        return s;
    }

    private static int sh(String cmd) throws Exception {
        return new ProcessBuilder("sh", "-c", cmd).start().waitFor();
    }

    @Test
    public void isLetGoNotKilled() throws Exception {
        ShellPlugin.Sh s = shell("nohup sleep 60 > /dev/null 2>&1 & echo $!");
        long pid = Long.parseLong(new BufferedReader(new InputStreamReader(s.p.getInputStream())).readLine());
        try {
            ShellPlugin.leave(s);
            assertTrue(s.p.waitFor(5, TimeUnit.SECONDS));
            assertEquals("it ended by itself", 0, s.p.exitValue());
            assertTrue("its server lives on", sh("kill -0 " + pid) == 0);
        } finally {
            sh("kill -9 " + pid);
        }
    }

    @Test
    public void isEndedWhenATimedOutCommandStillRuns() throws Exception {
        ShellPlugin.Sh s = shell("exec sleep 60");
        s.skipUntil = "@@END_1";
        ShellPlugin.leave(s);
        assertTrue(s.p.waitFor(5, TimeUnit.SECONDS));
        assertEquals("killed", 137, s.p.exitValue());
    }
}
