package dev.chronicle.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

/** Decision 606: a paste a program does not read never holds up the thread it was handed over on. */
public class InputQueueTest {
    private final LinkedBlockingQueue<String> said = new LinkedBlockingQueue<>();

    private void put(InputQueue q, byte[] b, String name) {
        q.write(b, () -> said.add(name + " ok"), (why) -> said.add(name + " failed: " + why));
    }

    @Test
    public void everythingIsWrittenInOrder() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        InputQueue q = new InputQueue(out, "t");
        for (int i = 0; i < 5; i++) put(q, new byte[] { (byte) i }, "" + i);
        for (int i = 0; i < 5; i++) assertEquals(i + " ok", said.poll(5, TimeUnit.SECONDS));
        assertArrayEquals(new byte[] { 0, 1, 2, 3, 4 }, out.toByteArray());
    }

    @Test(timeout = 20000)
    public void aProgramThatDoesNotReadHoldsNothingUp() throws Exception {
        PipedInputStream in = new PipedInputStream(1024); // never read
        PipedOutputStream out = new PipedOutputStream(in);
        InputQueue q = new InputQueue(out, "t");
        put(q, new byte[100_000], "paste"); // comes back at once
        put(q, new byte[1], "key");
        assertEquals(null, said.poll(200, TimeUnit.MILLISECONDS));
        in.close(); // the terminal is closed: the program is ended
        q.end("closed");
        assertEquals("key failed: closed", said.poll(5, TimeUnit.SECONDS));
        assertTrue(said.poll(10, TimeUnit.SECONDS).startsWith("paste failed"));
        put(q, new byte[1], "late");
        assertEquals("late failed: closed", said.poll(5, TimeUnit.SECONDS));
    }

    @Test
    public void afterAnErrorWhatWaitsIsToldSo() throws Exception {
        final CountDownLatch go = new CountDownLatch(1);
        InputQueue q = new InputQueue(new java.io.OutputStream() {
            @Override
            public void write(int b) throws IOException {
                try {
                    go.await();
                } catch (InterruptedException ignored) {
                }
                throw new IOException("Broken pipe");
            }
        }, "t");
        put(q, new byte[1], "a");
        put(q, new byte[1], "b");
        go.countDown();
        assertEquals("a failed: Broken pipe", said.poll(5, TimeUnit.SECONDS));
        assertEquals("b failed: Broken pipe", said.poll(5, TimeUnit.SECONDS));
    }
}
