package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.Test;

/** Decision 562: Android's record of a native crash, read for where it was. */
public class TombstoneTest {
    private static final class W {
        final ByteArrayOutputStream o = new ByteArrayOutputStream();

        W v(long x) {
            while ((x & ~0x7fL) != 0) {
                o.write((int) (x & 0x7f) | 0x80);
                x >>>= 7;
            }
            o.write((int) x);
            return this;
        }

        W num(int f, long x) {
            return v((long) f << 3).v(x);
        }

        W raw(int f, byte[] b) {
            v((long) f << 3 | 2).v(b.length);
            o.write(b, 0, b.length);
            return this;
        }

        W str(int f, String s) {
            return raw(f, s.getBytes(StandardCharsets.UTF_8));
        }

        W msg(int f, W m) {
            return raw(f, m.o.toByteArray());
        }
    }

    private static W frame(long pc, String fn, String file) {
        return new W().num(1, pc).num(2, 0x7000000000L + pc).str(4, fn).str(6, file);
    }

    private static byte[] record() {
        W crashed = new W().num(1, 42).str(2, "pool-3-thread-1").msg(4, frame(0x1234, "abort", "/apex/com.android.runtime/lib64/bionic/libc.so")).msg(4, frame(0xabc, "ggml_abort", "/data/app/x/lib/arm64/libggml-base.so"));
        W other = new W().num(1, 7).str(2, "main").msg(4, frame(1, "epoll", "/system/lib64/libutils.so"));
        W logs = new W().str(1, "main").msg(2, new W().str(5, "llama.cpp").str(6, "ggml_opencl: error -54\n")).msg(2, new W().str(5, "Chat").str(6, "a private line"));
        return new W().num(1, 1).num(5, 40).num(6, 42).msg(10, new W().num(1, 6).str(2, "SIGABRT").num(3, -1).str(4, "SI_QUEUE")).str(14, "GGML_ASSERT(0) failed")
            .msg(16, new W().num(1, 7).msg(2, other)).msg(16, new W().num(1, 42).msg(2, crashed)).msg(18, logs).o.toByteArray();
    }

    @Test
    public void theSignalTheAbortTheCrashedThreadsCallsAndTheEnginesLastLines() {
        assertEquals("SIGABRT; abort: GGML_ASSERT(0) failed, thread pool-3-thread-1\n  #0 libc.so +0x1234 abort\n  #1 libggml-base.so +0xabc ggml_abort\nits last lines:\n  llama.cpp: ggml_opencl: error -54", Tombstone.describe(record()));
    }

    @Test
    public void onlyTheEnginesLinesAreTaken() {
        String s = Tombstone.describe(record());
        assertFalse(s.contains("private"));
        assertFalse("another thread's calls", s.contains("epoll"));
    }

    @Test
    public void aBrokenRecordGivesNothingAndNeverThrows() {
        byte[] b = record();
        for (int n = 0; n < b.length; n++) Tombstone.describe(Arrays.copyOf(b, n));
        assertEquals("", Tombstone.describe(Arrays.copyOf(b, b.length - 1)));
        assertEquals("", Tombstone.describe("a text trace".getBytes(StandardCharsets.UTF_8)));
        assertTrue(Tombstone.describe(new byte[0]).isEmpty());
    }
}
