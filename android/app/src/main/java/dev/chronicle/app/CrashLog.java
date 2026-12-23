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
 * the next call. The page is told which call it was (decision 610), so what waited for it is told too.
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
                        String said = said(e, System.currentTimeMillis());
                        if (said != null) bridge.triggerWindowJSEvent("ocmPluginFailed", said); // src/pluginguard.js
                    } catch (Throwable ignored) {
                    }
                    try {
                        note(Thread.currentThread(), e, true);
                        android.util.Log.e("Chronicle", "a plugin call failed – noted, the app goes on", e);
                    } catch (Throwable ignored) {
                    }
                }
            }
        });
    }

    /** What the page gets: { plugin, method, why, at }; null when it was no call of the page's. */
    static String said(Throwable e, long at) {
        String[] who = culprit(e);
        if (who == null) return null;
        Throwable r = root(e);
        try {
            return new JSONObject().put("plugin", who[0]).put("method", who[1]).put("why", r.getClass().getSimpleName() + (r.getMessage() == null ? "" : ": " + r.getMessage())).put("at", at).toString();
        } catch (org.json.JSONException x) {
            return null;
        }
    }

    private static Throwable root(Throwable e) {
        Throwable r = e;
        for (int i = 0; i < 20 && r.getCause() != null; i++) r = r.getCause();
        return r;
    }

    /** The plugin method the page called, read from the trace: { the plugin's name, the method }. */
    static String[] culprit(Throwable e) {
        for (Throwable t = root(e); t != null; t = t == e ? null : e) {
            StackTraceElement[] s = t.getStackTrace();
            for (int i = s.length - 1; i >= 0; i--) { // from the outside in: the method called first, not its helpers
                try {
                    Class<?> c = Class.forName(s[i].getClassName(), false, CrashLog.class.getClassLoader());
                    com.getcapacitor.annotation.CapacitorPlugin p = c.getAnnotation(com.getcapacitor.annotation.CapacitorPlugin.class);
                    if (p == null) continue;
                    for (java.lang.reflect.Method m : c.getMethods()) {
                        if (m.getName().equals(s[i].getMethodName()) && m.isAnnotationPresent(com.getcapacitor.PluginMethod.class)) return new String[] { p.name().isEmpty() ? c.getSimpleName() : p.name(), m.getName() };
                    }
                } catch (Throwable ignored) {
                    // a class that is not there under this name
                }
            }
        }
        return null;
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
