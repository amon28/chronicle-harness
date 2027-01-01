package dev.chronicle.app;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** What a plugin needs to run in a test on a computer: an app with folders and saved values, and a call that keeps its answer. */
final class OnPc {
    private OnPc() {}

    /** The app's own folders under one temporary folder, and its SharedPreferences in memory. */
    static class App extends ContextWrapper {
        final File dir;
        final Map<String, Map<String, Object>> saved = new ConcurrentHashMap<>();
        /** How many times saved values were written for good with commit() – apply() may still be lost when the process ends. */
        volatile int commits;
        /** Set: the disk is full, commit() says no. */
        volatile boolean full;

        App() throws IOException {
            super(null);
            dir = Files.createTempDirectory("app").toFile().getCanonicalFile();
            getFilesDir().mkdirs();
            getCacheDir().mkdirs();
        }

        @Override public Context getApplicationContext() { return this; }
        @Override public String getPackageName() { return "dev.chronicle.app"; }
        @Override public File getFilesDir() { return new File(dir, "files"); }
        @Override public File getCacheDir() { return new File(dir, "cache"); }
        @Override public File getExternalFilesDir(String type) { return new File(dir, type == null ? "sdcard" : "sdcard/" + type); }

        @Override
        public SharedPreferences getSharedPreferences(String name, int mode) {
            Map<String, Object> m = saved.computeIfAbsent(name, k -> new ConcurrentHashMap<>());
            return (SharedPreferences) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { SharedPreferences.class }, (p, how, a) -> {
                switch (how.getName()) {
                    case "getString": case "getLong": return m.getOrDefault((String) a[0], a[1]);
                    case "contains": return m.containsKey((String) a[0]);
                    case "getAll": return new HashMap<>(m);
                    case "edit": return editor(m);
                    default: throw new UnsupportedOperationException(how.getName());
                }
            });
        }

        private SharedPreferences.Editor editor(Map<String, Object> m) {
            Map<String, Object> next = new HashMap<>();
            return (SharedPreferences.Editor) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { SharedPreferences.Editor.class }, (p, how, a) -> {
                switch (how.getName()) {
                    case "putString": case "putLong": next.put((String) a[0], a[1]); return p;
                    case "remove": next.put((String) a[0], null); return p;
                    case "commit":
                    case "apply":
                        boolean sure = how.getName().equals("commit");
                        if (full) return sure ? false : null;
                        for (Map.Entry<String, Object> e : next.entrySet()) {
                            if (e.getValue() == null) m.remove(e.getKey());
                            else m.put(e.getKey(), e.getValue());
                        }
                        if (sure) commits++;
                        return sure ? true : null;
                    default: throw new UnsupportedOperationException(how.getName());
                }
            });
        }

        void remove() {
            wipe(dir);
        }
    }

    static void wipe(File f) {
        if (!Files.isSymbolicLink(f.toPath())) {
            f.setReadable(true);
            f.setWritable(true);
            f.setExecutable(true);
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) wipe(k);
        }
        f.delete();
    }

    /** One call from the page. answer() waits for it: { … } or { "error": …, "code": … }. */
    static final class Call extends PluginCall {
        private final CountDownLatch done = new CountDownLatch(1);
        private volatile JSObject got;
        private volatile int answers;

        /** Call("path", "a.txt", "max", 5) */
        Call(Object... args) {
            super(null, "Test", "1", "test", new JSObject());
            for (int i = 0; i < args.length; i += 2) getData().put((String) args[i], args[i + 1]);
        }

        private synchronized void keep(JSObject r) {
            answers++;
            if (got == null) got = r;
            done.countDown();
        }

        @Override public void resolve() { keep(new JSObject()); }
        @Override public void resolve(JSObject r) { keep(r); }
        @Override public void reject(String why) { reject(why, (String) null); }

        @Override
        public void reject(String why, String code) {
            JSObject r = new JSObject();
            r.put("error", String.valueOf(why));
            if (code != null) r.put("code", code);
            keep(r);
        }

        JSObject answer() throws InterruptedException {
            if (!done.await(10, TimeUnit.SECONDS)) throw new AssertionError("the call was never answered");
            if (answers != 1) throw new AssertionError("answered " + answers + " times");
            return got;
        }

        /** The error, or "" when it went well. */
        String error() throws InterruptedException {
            return answer().optString("error", "");
        }
    }
}
