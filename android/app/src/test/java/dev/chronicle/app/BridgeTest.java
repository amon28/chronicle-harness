package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import java.io.File;
import java.nio.file.Files;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

/**
 * scripts/test-llama-bridge.sh with every run of these tests, so before every APK (.github/workflows/android.yml): a
 * native method whose Java and C++ no longer agree compiles, installs, and only crashes when it is called.
 */
public class BridgeTest {
    @Test
    public void theAppAndItsEnginesAgree() throws Exception {
        assumeTrue("Linux only", System.getProperty("os.name").equals("Linux"));
        assumeTrue("no g++", has("g++"));
        assumeTrue("no javac", new File(System.getProperty("java.home"), "bin/javac").canExecute());
        File script = new File("../../scripts/test-llama-bridge.sh").getCanonicalFile(); // Gradle runs tests in android/app
        assertTrue(script.getPath(), script.isFile());
        File log = File.createTempFile("bridge", ".log");
        try {
            ProcessBuilder b = new ProcessBuilder("bash", script.getPath()).redirectErrorStream(true).redirectOutput(log);
            Map<String, String> env = b.environment();
            env.put("JAVA_HOME", System.getProperty("java.home"));
            env.put("ORG_JSON", new File(org.json.JSONObject.class.getProtectionDomain().getCodeSource().getLocation().toURI()).getPath());
            Process p = b.start();
            boolean done = p.waitFor(5, TimeUnit.MINUTES);
            if (!done) p.destroyForcibly();
            String said = new String(Files.readAllBytes(log.toPath()), "UTF-8");
            assertTrue("not done in 5 minutes: " + said, done);
            assertEquals(said, 0, p.exitValue());
            System.out.println(said);
        } finally {
            log.delete();
        }
    }

    private static boolean has(String program) {
        for (String d : System.getenv("PATH").split(File.pathSeparator)) if (new File(d, program).canExecute()) return true;
        return false;
    }
}
