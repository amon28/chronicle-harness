package dev.chronicle.app;

import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Why the app's Java code failed (decision 411). Android's own record of a crash (ApplicationExitInfo, decision 406) says
 * only "crash": the stack trace is the app's to keep. Every uncaught exception is noted in "ocm_diag" (the newest four:
 * when, which thread and process, the trace) before Android closes the app; PhonePlugin.lastExits hands them to the
 * page, which puts each into the error log beside the "it crashed" Android noted.
 *
 * And the thread every plugin method runs on: Capacitor turns an exception thrown by any plugin method into a crash of
 * the whole app. On that thread one is caught instead, noted the same way (marked caught), and the thread goes on with
 * the next call – the call that failed gets no answer, so what waited for it may not finish.
 */
final class CrashLog {
    private CrashLog() {}

    private static final int KEEP = 4;
    private static final int MAX_TRACE = 4000;
    private static volatile Context app;
    private static boolean installed;

    /** From ChronicleApp: before any screen, service or receiver of the app runs. */
    static synchronized void install(Application a) {
        if (installed || a == null) return;
        installed = true;
        app = a.getApplicationContext();
        final Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                note(t, e, false);
            } catch (Throwable ignored) {
            }
            if (before != null) before.uncaughtException(t, e);
            else {
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(10);
            }
        });
    }

    /** Runs on the plugin thread (a Runnable given to Bridge.execute): its message loop, again after each failure. */
    static void guardPluginThread(com.getcapacitor.Bridge bridge) {
        if (bridge == null) return;
        bridge.execute(() -> {
            while (true) {
                try {
                    Looper.loop(); // returns only when the loop is quit (the bridge ends)
                    return;
                } catch (Throwable e) {
                    try {
                        note(Thread.currentThread(), e, true);
                        android.util.Log.e("Chronicle", "a plugin call failed – noted, the app goes on", e);
                    } catch (Throwable ignored) {
                    }
                }
            }
        });
    }

    /** The trace as Java prints it, cut to a size the error log can hold. */
    static String trace(Throwable e) {
        java.io.StringWriter w = new java.io.StringWriter();
        e.printStackTrace(new java.io.PrintWriter(w));
        String s = w.toString();
        return s.length() > MAX_TRACE ? s.substring(0, MAX_TRACE) : s;
    }

    static synchronized void note(Thread t, Throwable e, boolean caught) throws Exception {
        Context c = app;
        if (c == null) return;
        SharedPreferences sp = c.getSharedPreferences("ocm_diag", Context.MODE_PRIVATE);
        JSONObject o = new JSONObject();
        o.put("at", System.currentTimeMillis());
        o.put("thread", t == null ? "" : t.getName());
        o.put("process", Build.VERSION.SDK_INT >= 28 ? Application.getProcessName() : "");
        o.put("caught", caught);
        o.put("trace", trace(e));
        JSONArray old;
        try {
            old = new JSONArray(sp.getString("javaCrashes", "[]"));
        } catch (Exception bad) {
            old = new JSONArray();
        }
        JSONArray out = new JSONArray().put(o);
        for (int i = 0; i < old.length() && out.length() < KEEP; i++) out.put(old.get(i));
        // commit, not apply: the process ends right after a crash
        sp.edit().putString("javaCrashes", out.toString()).commit();
    }

    /** What was noted, newest first (for PhonePlugin.lastExits). */
    static String noted(Context c) {
        return c.getSharedPreferences("ocm_diag", Context.MODE_PRIVATE).getString("javaCrashes", "[]");
    }
}
