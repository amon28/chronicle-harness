package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Decision 345: only an end of the app the GPU may have caused keeps a model off it. */
public class GpuExitTest {
    @Test
    public void aKillByTheMemoryLimiterIsKnownByItsDescriptionToo() {
        assertEquals(GpuExit.MEMORY_LIMITER, GpuExit.reasonOf(GpuExit.OTHER, "MemoryLimiter:AnonSwap"));
        assertEquals("among other words", GpuExit.MEMORY_LIMITER, GpuExit.reasonOf(GpuExit.OTHER, "killed: MemoryLimiter:AnonSwap 4096 MB"));
        assertEquals(GpuExit.MEMORY_LIMITER, GpuExit.reasonOf(17, null));
        assertEquals(GpuExit.OTHER, GpuExit.reasonOf(GpuExit.OTHER, null));
        assertEquals(GpuExit.OTHER, GpuExit.reasonOf(GpuExit.OTHER, "too many cached"));
        assertEquals("only OTHER is read again", GpuExit.LOW_MEMORY, GpuExit.reasonOf(GpuExit.LOW_MEMORY, "MemoryLimiter"));
    }

    @Test
    public void aNativeCrashTheEnginesOwnExitOrAHangIsPutDownToTheGpu() {
        assertTrue(GpuExit.blamesGpu(GpuExit.CRASH_NATIVE, 6));
        assertTrue("the OpenCL backend's exit(1) when the driver refuses a kernel", GpuExit.blamesGpu(GpuExit.EXIT_SELF, 1));
        assertTrue("a segfault reported as a signal", GpuExit.blamesGpu(GpuExit.SIGNALED, 11));
        assertTrue(GpuExit.blamesGpu(GpuExit.ANR, 0));
        assertTrue("no record (Android 10 and older, a reboot): as before", GpuExit.blamesGpu(null, 0));
    }

    @Test
    public void memoryAKillTheUserOrAnUpdateIsNot() {
        assertFalse("an image model next to it, Android closing the app for memory", GpuExit.blamesGpu(GpuExit.LOW_MEMORY, 0));
        assertFalse("the low-memory killer as some phones report it", GpuExit.blamesGpu(GpuExit.SIGNALED, GpuExit.SIGKILL));
        assertFalse(GpuExit.blamesGpu(GpuExit.USER_REQUESTED, 0));
        assertFalse(GpuExit.blamesGpu(GpuExit.USER_STOPPED, 0));
        assertFalse(GpuExit.blamesGpu(GpuExit.PACKAGE_UPDATED, 0));
        assertFalse(GpuExit.blamesGpu(GpuExit.CRASH, 0));
        assertFalse(GpuExit.blamesGpu(GpuExit.OTHER, 0));
        assertFalse("over Android 17's memory limit for one app", GpuExit.blamesGpu(17, 0));
        assertEquals("out of memory", GpuExit.reasonWords(GpuExit.LOW_MEMORY, 0));
        assertEquals("over Android's memory limit for one app", GpuExit.reasonWords(17, 0));
        assertEquals("a fatal signal (11)", GpuExit.reasonWords(GpuExit.SIGNALED, 11));
    }

    @Test
    public void llamaCppsLastWords() {
        assertEquals("ggml-opencl.cpp:4321: GGML_ASSERT(ne00 % 32 == 0) failed", GpuExit.lastWords("ggml-opencl.cpp:4321: GGML_ASSERT(ne00 % 32 == 0) failed\n", "an older error"));
        assertEquals("ggml_opencl: clBuildProgram error -11 = CL_BUILD_PROGRAM_FAILURE, a GPU program did not build", GpuExit.lastWords("", "ggml_opencl: clBuildProgram\n  error -11\n"));
        assertEquals("", GpuExit.lastWords(null, null));
        assertEquals(301, GpuExit.lastWords("x".repeat(500), null).length());
    }

    @Test
    public void anOpenClErrorBeforeTheAbortIsKept() {
        // decision 351: what the phone said (RedMagic 11 Air, Gemma 4 E2B with its helper on the GPU) – the assert alone
        String dir = "/build/android/app/src/main/cpp/llama.cpp/ggml/src/ggml-opencl/";
        String abort = dir + "ggml-opencl.cpp:1401: GGML_ASSERT(0) failed\n";
        String last = "ggml_opencl: clEnqueueNDRangeKernel(queue, kernel, work_dim, NULL, global_work_size, local_work_size, 0, NULL, NULL) error -54 at " + dir + "ggml-opencl.cpp:1401\n";
        assertEquals("ggml-opencl.cpp:1401: GGML_ASSERT(0) failed (after: ggml_opencl: clEnqueueNDRangeKernel error -54 = CL_INVALID_WORK_GROUP_SIZE, a job shape this GPU does not take at ggml-opencl.cpp:1401)", GpuExit.lastWords(abort, last));
        // an error line without a code is not taken as the abort's cause
        assertEquals("ggml-opencl.cpp:1401: GGML_ASSERT(0) failed", GpuExit.lastWords(abort, "llama_model_load: some older complaint"));
        // a code it has no words for stays as it is
        assertEquals("GGML_ASSERT(0) failed (after: ggml_opencl: x error -1234)", GpuExit.lastWords("GGML_ASSERT(0) failed", "ggml_opencl: x error -1234"));
        // only an OpenCL error is taken as the cause (351 review), and a code too long for a number does no harm
        assertEquals("GGML_ASSERT(0) failed", GpuExit.lastWords("GGML_ASSERT(0) failed", "llama_decode: failed to decode, error -3"));
        assertEquals("GGML_ASSERT(0) failed", GpuExit.lastWords("GGML_ASSERT(0) failed", "ggml_opencl: x error -99999999999"));
        // a path that is not absolute goes as well, leaving its file name
        assertEquals("ggml-opencl.cpp:9: GGML_ASSERT(x) failed", GpuExit.lastWords("llama.cpp/ggml/src/ggml-opencl/ggml-opencl.cpp:9: GGML_ASSERT(x) failed", ""));
        assertEquals("gpu (Adreno 830) (without its helper model: the app closed while it ran on the GPU with it (Android: a crash in the engine) – Try the GPU again is in its settings)", GpuExit.withoutHelper("gpu (Adreno 830)", "a crash in the engine"));
        assertEquals("gpu (without its helper model: the app closed while it ran on the GPU with it – Try the GPU again is in its settings)", GpuExit.withoutHelper("gpu", ""));
        // decision 434: without flash attention
        assertEquals("gpu (Adreno 830) (without flash attention: the app closed while it ran on the GPU with it (Android: a crash in the engine) – Try the GPU again is in its settings)", GpuExit.withoutFa("gpu (Adreno 830)", "a crash in the engine"));
        assertEquals("a crash in the engine: GGML_ASSERT(x) failed", GpuExit.why("a crash in the engine", "GGML_ASSERT(x) failed"));
        assertEquals("out of memory", GpuExit.why("out of memory", ""));
        assertEquals("GGML_ASSERT(x) failed", GpuExit.why("", "GGML_ASSERT(x) failed"));
    }
}
