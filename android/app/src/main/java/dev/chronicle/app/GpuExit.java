package dev.chronicle.app;

/**
 * Decision 345: why the app ended while a GGUF was loading onto the GPU, as Android recorded it (ApplicationExitInfo,
 * Android 11+). Only what the GPU may have caused keeps the model off it: a native crash (llama.cpp's OpenCL backend
 * aborts), its exit(1) when the driver refuses a kernel, a fatal signal other than a kill, a hang. Android killing the
 * app for memory – an image model next to it, the user swiping it away – is not, unless it happens twice in a row while
 * that model loads on the GPU. Before, any end of the app while the marker was there kept the model off the GPU for good.
 */
final class GpuExit {
    private GpuExit() {}

    // android.app.ApplicationExitInfo's REASON_* values (kept here so the rule is testable off the phone)
    static final int UNKNOWN = 0, EXIT_SELF = 1, SIGNALED = 2, LOW_MEMORY = 3, CRASH = 4, CRASH_NATIVE = 5, ANR = 6,
            INITIALIZATION_FAILURE = 7, PERMISSION_CHANGE = 8, EXCESSIVE_RESOURCE_USAGE = 9, USER_REQUESTED = 10,
            USER_STOPPED = 11, DEPENDENCY_DIED = 12, OTHER = 13, FREEZER = 14, PACKAGE_STATE_CHANGE = 15,
            PACKAGE_UPDATED = 16, MEMORY_LIMITER = 17; // 17: over Android 17's limit for one app, named so since its QPR2
    static final int SIGKILL = 9;

    /**
     * Android's reason, with a kill by the memory limiter named as one on the first Android 17 too (37.0 and 37.1 say
     * OTHER, and only the description tells it apart).
     */
    static int reasonOf(int reason, String description) {
        return reason == OTHER && description != null && description.contains("MemoryLimiter") ? MEMORY_LIMITER : reason;
    }

    /**
     * Is an end of the app for this reason (with its status: the signal, for SIGNALED) one the GPU may have caused?
     * No record (an older Android, a reboot): yes, as before.
     */
    static boolean blamesGpu(Integer reason, int status) {
        if (reason == null) return true;
        switch (reason) {
            case CRASH_NATIVE: // an abort or a fault in native code: the OpenCL backend, the driver
            case EXIT_SELF: // the OpenCL backend's exit(1) after a kernel the driver refused – the app never exits itself
            case ANR: // a hung GPU can freeze the screen too
            case UNKNOWN:
                return true;
            case SIGNALED:
                // a kill (SIGKILL) is how some phones report the low-memory killer; a crash's signal is not a kill
                return status != SIGKILL;
            default:
                return false; // memory, the user, an update, a Java/JS crash: not the GPU
        }
    }

    /** In words, for the note ("Android: out of memory"). */
    static String reasonWords(Integer reason, int status) {
        if (reason == null) return "";
        switch (reason) {
            case CRASH_NATIVE: return "a crash in the engine";
            case EXIT_SELF: return "the engine ended the app";
            case SIGNALED: return status == SIGKILL ? "killed" : "a fatal signal (" + status + ")";
            case ANR: return "it stopped responding";
            case LOW_MEMORY: return "out of memory";
            case MEMORY_LIMITER: return "over Android's memory limit for one app";
            case USER_REQUESTED: case USER_STOPPED: return "closed by you";
            case CRASH: return "a crash in the app";
            case EXCESSIVE_RESOURCE_USAGE: return "too much CPU or memory";
            case PACKAGE_UPDATED: return "the app was updated";
            default: return "reason " + reason;
        }
    }

    /**
     * llama.cpp's last words (its abort message, else its last error line) as one line of at most 300 characters.
     * Decision 351: an abort right after an OpenCL error (the backend's CL_CHECK logs the error code, then asserts 0)
     * keeps that error with its code in words – the assert alone ("GGML_ASSERT(0) failed") said nothing; and the build
     * machine's folders go, leaving the file name.
     */
    static String lastWords(String abort, String lastError) {
        String a = abort == null ? "" : abort.replaceAll("\\s+", " ").trim();
        String e = lastError == null ? "" : lastError.replaceAll("\\s+", " ").trim();
        String s = a.isEmpty() ? e : a;
        if (!a.isEmpty() && e.matches("(?i).*opencl.*\\berror -[0-9]{1,6}\\b.*") && !a.contains(e)) s = a + " (after: " + e + ")";
        s = s.replaceAll("(?<![^\\s(])(?:[^\\s/:()]*/)+([^\\s/:()]+\\.(?:c|cc|cpp|h|hpp|cl))", "$1"); // a whole path, absolute or not
        s = s.replaceAll("\\b(cl[A-Z][A-Za-z]+)\\([^()]*\\)", "$1"); // the OpenCL call's argument names say nothing
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("\\berror (-[0-9]{1,6})\\b").matcher(s);
        if (m.find()) {
            String w = clError(Integer.parseInt(m.group(1)));
            if (!w.isEmpty()) s = s.substring(0, m.end()) + " = " + w + s.substring(m.end());
        }
        return s.length() > 300 ? s.substring(0, 300) + "…" : s;
    }

    /** An OpenCL error code in words (the ones a GPU run meets), else "". */
    static String clError(int code) {
        switch (code) {
            case -4: return "CL_MEM_OBJECT_ALLOCATION_FAILURE, the GPU ran out of memory";
            case -5: return "CL_OUT_OF_RESOURCES, the GPU ran out of memory or the job was too big for it";
            case -6: return "CL_OUT_OF_HOST_MEMORY, the phone ran out of memory";
            case -11: return "CL_BUILD_PROGRAM_FAILURE, a GPU program did not build";
            case -36: return "CL_INVALID_COMMAND_QUEUE, the GPU's queue was lost";
            case -38: return "CL_INVALID_MEM_OBJECT";
            case -48: return "CL_INVALID_KERNEL";
            case -52: return "CL_INVALID_KERNEL_ARGS";
            case -54: return "CL_INVALID_WORK_GROUP_SIZE, a job shape this GPU does not take";
            case -55: return "CL_INVALID_WORK_ITEM_SIZE, a job shape this GPU does not take";
            case -61: return "CL_INVALID_BUFFER_SIZE";
            case -9999: return "the GPU driver failed (Adreno's -9999)";
            default: return "";
        }
    }

    /**
     * The backend line for a model that runs on the GPU without its helper, because the app closed the last time the
     * helper ran there with it (decision 351): the model keeps the GPU; only the helper is left out.
     */
    static String withoutHelper(String backend, String why) {
        return backend + " (without its helper model: the app closed while it ran on the GPU with it" + (why == null || why.isEmpty() ? "" : " (Android: " + why + ")") + " – Try the GPU again is in its settings)";
    }

    /**
     * The backend line for a model that runs on the GPU without flash attention, because the app closed the last time it
     * ran there with it (decision 434).
     */
    static String withoutFa(String backend, String why) {
        return backend + " (without flash attention: the app closed while it ran on the GPU with it" + (why == null || why.isEmpty() ? "" : " (Android: " + why + ")") + " – Try the GPU again is in its settings)";
    }

    /** What the note says: the reason in words, then llama.cpp's last words when it left some. */
    static String why(String words, String last) {
        if (last == null || last.isEmpty()) return words == null ? "" : words;
        return words == null || words.isEmpty() ? last : words + ": " + last;
    }
}
