package dev.chronicle.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Android starts this screen again with the link or share that first opened it: after a renderer crash, and when
        // the app comes back from the recent-apps screen after it was closed for memory. That one is done with – a Tasker
        // prompt ran (and was paid for) again, a share was offered again (decision 606). A new link still arrives:
        // it comes to onNewIntent.
        if (getIntent() != null && Launch.again(savedInstanceState != null, getIntent().getFlags())) setIntent(new android.content.Intent(this, MainActivity.class));
        cableKey(getIntent());
        // This screen can be started by any app, so the self-test (it runs the shell and every tool) needs a key only
        // adb can leave: a file in the app's folder under Android/data, which other apps cannot write to.
        //   adb shell touch /sdcard/Android/data/dev.chronicle.app/files/selftest.key
        // (not again when the screen is only started over, after a renderer crash or a rotation)
        // and never when the app is opened from the recent-apps screen: Android hands back the intent that last started
        // it, so the last adb self-test would run again – the app driving itself and going to the background
        boolean selftest = savedInstanceState == null && getIntent() != null && getIntent().hasExtra("selftest") && !fromHistory() && selfTestAllowed();
        // it opens chats and logs what it finds: with the app lock on, a cable is no way round it (decision 610)
        if (selftest && AppLock.rule.on()) {
            android.util.Log.w("ChronicleSelfTest", "not run: the app lock is on – switch it off in Chronicle first");
            selftest = false;
        }
        // the web layer cannot see the intent: leave it a one-shot flag before the WebView starts
        if (selftest) {
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(new java.io.File(getFilesDir(), "selftest-js.flag"))) {
                // --es only "build:" runs just the agent scenarios whose name has that in it (quicker while fixing one)
                String only = getIntent().getStringExtra("only");
                out.write((only == null ? "1" : "only:" + only).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            } catch (Exception ignored) {
            }
        }
        // the assistant's browser draws whole pages into screenshots: without this a WebView paints only the part that
        // would be on screen, and the rest of a full-page capture comes back black (must run before any WebView exists)
        try {
            android.webkit.WebView.enableSlowWholeDocumentDraw();
        } catch (Throwable ignored) {
        }
        registerPlugin(SelfTestPlugin.class);
        registerPlugin(SecondCopyPlugin.class); // decision 758
        registerPlugin(FileModePlugin.class);
        registerPlugin(GoStreamPlugin.class);
        registerPlugin(IntentsPlugin.class);
        registerPlugin(SchedulerPlugin.class);
        registerPlugin(AutomationPlugin.class);
        registerPlugin(ShortcutsPlugin.class);
        registerPlugin(KeepAlivePlugin.class);
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(SpeechPlugin.class);
        registerPlugin(WidgetsPlugin.class); // the home-screen widget with content (decision 616)
        registerPlugin(ReaderPlugin.class); // reading aloud outside the app: media notification, headphones (decision 616)
        registerPlugin(ChubBrowserPlugin.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(FolderPlugin.class);
        registerPlugin(ClipPlugin.class);
        registerPlugin(BrowserPlugin.class);
        registerPlugin(ShellPlugin.class);
        registerPlugin(ShareTargetPlugin.class);
        registerPlugin(DevicePlugin.class);
        registerPlugin(PhonePlugin.class);
        registerPlugin(NotifyPlugin.class);
        registerPlugin(MessagesPlugin.class);
        registerPlugin(GeofencePlugin.class);
        registerPlugin(ModelStorePlugin.class);
        registerPlugin(LocalLlmPlugin.class);
        registerPlugin(LocalDreamPlugin.class);
        registerPlugin(LanEnginePlugin.class);
        registerPlugin(LlamaPlugin.class);
        registerPlugin(LocalApiPlugin.class); // the phone's models for programs in Linux (decision 620)
        registerPlugin(CablePlugin.class); // the USB cable to a computer (decision 693)
        registerPlugin(LockPlugin.class); // app lock and locked chats (decision 610)
        registerPlugin(AsrPlugin.class); // speech to text on the phone (decision 421)
        registerPlugin(NeuVoicePlugin.class); // a voice made on this phone (decision 655)
        registerPlugin(CaptionPlugin.class); // live captions of what the phone plays (decision 651)
        Launch.watch(getApplication()); // before this screen starts: it is counted too
        super.onCreate(savedInstanceState);
        // Capacitor 9 expects the window edge-to-edge (decision 329 review): its System Bars plugin hands the bars' real
        // heights to the page as --safe-area-inset-*, which is right only when the page draws under them. Android 15+
        // does that by itself at targetSdk 36; on Android 8–14 the insets would otherwise be added twice. The icon
        // colours still follow the app's theme (SystemBars.setStyle in src/app/core.js).
        androidx.activity.EdgeToEdge.enable(this);
        closeCookies();
        // a plugin method that throws closes the whole app in Capacitor: on its thread one is noted instead (decision 411)
        // (each screen has its own bridge and plugin thread)
        CrashLog.guardPluginThread(getBridge());
        // every WebView of the app shares one renderer: when it crashes or is killed for memory (a heavy page in the
        // assistant's browser can do it), Android closes the whole app unless the app's own WebView says it handles it.
        // The assistant's browser pages handle theirs (BrowserPlugin); the app's screen is started again here.
        if (getBridge() != null) {
            getBridge().addWebViewListener(new com.getcapacitor.WebViewListener() {
                @Override
                public boolean onRenderProcessGone(android.webkit.WebView view, android.webkit.RenderProcessGoneDetail detail) {
                    android.util.Log.w("ChronicleSelfTest", "renderer gone (" + (detail != null && detail.didCrash() ? "crashed" : "killed for memory") + ") – the app's screen is started again");
                    // noted for the page (decision 406): the newest few, "time crashed|memory" a line, read by PhonePlugin.lastExits
                    try {
                        android.content.SharedPreferences sp = getSharedPreferences("ocm_diag", MODE_PRIVATE);
                        // decision 487: with what the image engine was doing then (its record), when it was doing anything
                        String dream = DreamState.nowLine();
                        String line = System.currentTimeMillis() + " " + (detail != null && detail.didCrash() ? "crashed" : "memory") + (dream.isEmpty() ? "" : " dream " + dream);
                        String[] old = sp.getString("rendererGone", "").split("\n");
                        StringBuilder b = new StringBuilder(line);
                        for (int i = 0; i < old.length && i < 7; i++) if (!old[i].isEmpty()) b.append('\n').append(old[i]);
                        sp.edit().putString("rendererGone", b.toString()).commit();
                    } catch (Exception ignored) {
                    }
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
                        if (!isFinishing() && !isDestroyed()) recreate();
                    });
                    return true;
                }
            });
        }
        // adb shell am start -n dev.chronicle.app/.MainActivity --es selftest 1
        // runs the native checks and reports to logcat, without the UI getting in the way
        if (selftest) {
            new Thread(() -> SelfTestPlugin.collect(this)).start();
            stallWatch(0);
            // --es selftest bg: run it with the app in the background, as when you use another app while the agent works
            // (with the keep-alive service an agent run has, or the phone freezes the app as soon as it is in the back)
            if ("bg".equals(getIntent().getStringExtra("selftest"))) {
                try {
                    android.content.Intent i = new android.content.Intent(this, GenerationService.class);
                    i.putExtra("title", "Self-test");
                    i.putExtra("text", "Running in the background");
                    GenerationService.begin(this, i);
                } catch (Exception ignored) {
                }
                new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> moveTaskToBack(true), 8000);
            }
        }
        current = new java.lang.ref.WeakReference<>(this);
        // self-test of the handler above: --es killrenderer 1 (with the key) ends the renderer 20 s after the start
        if (savedInstanceState == null && getIntent() != null && getIntent().hasExtra("killrenderer") && !fromHistory() && selfTestAllowed() && android.os.Build.VERSION.SDK_INT >= 29) {
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                try {
                    android.webkit.WebViewRenderProcess p = getBridge().getWebView().getWebViewRenderProcess();
                    android.util.Log.w("ChronicleSelfTest", "killrenderer: ending the renderer – " + (p != null && p.terminate() ? "ended" : "could not"));
                } catch (Throwable t) {
                    android.util.Log.w("ChronicleSelfTest", "killrenderer: " + t);
                }
            }, 20000);
        }
    }

    /**
     * Capacitor's cookie plugin is loaded in every app, also where it is not switched on, and opens two doors (decision
     * 605). Its JavaScript object is in every frame of the page, the closed ones of mods, stages and scripts too, and
     * sets a cookie for any site. And it makes the WebView's cookies those of every request of the app: a mod's request
     * to a site you signed in to in the in-app browser was sent, and answered, as you. Nothing in the app needs either –
     * the downloads that go with your sign-in set their Cookie header themselves (BrowserPlugin, ChubBrowserActivity).
     * Here: the plugins are loaded by now, and the page (a turn of the main thread later) is not.
     */
    private void closeCookies() {
        java.net.CookieHandler.setDefault(null);
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().removeJavascriptInterface("CapacitorCookiesAndroidInterface");
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        cableKey(intent);
        super.onNewIntent(intent);
    }

    /** pc-files.py's question over the cable (decision 693) brings its one-time key beside the link, as Android may log a link: joined here, for the page. */
    private static void cableKey(android.content.Intent i) {
        try {
            android.net.Uri u = i == null ? null : i.getData();
            if (u == null || !"chronicle".equals(u.getScheme()) || !"pc".equals(u.getHost()) || u.getQueryParameter("cable") == null || u.getQueryParameter("k") != null) return;
            String k = i.getStringExtra("k");
            if (k != null && k.matches("[0-9a-f]{32}")) i.setData(u.buildUpon().appendQueryParameter("k", k).build());
        } catch (RuntimeException ignored) {
            // another app's odd extras: no key, so nothing is asked
        }
    }

    private boolean fromHistory() {
        return Launch.again(false, getIntent().getFlags());
    }

    /** The key is good for one run: it is used up here (adb leaves a new one for the next run). */
    private boolean selfTestAllowed() {
        try {
            java.io.File dir = getExternalFilesDir(null); // (made here if it is not there yet, so adb has somewhere to put the key)
            java.io.File key = dir == null ? null : new java.io.File(dir, "selftest.key");
            if (key != null && key.isFile()) {
                key.delete();
                return true;
            }
        } catch (Exception ignored) {
        }
        android.util.Log.w("ChronicleSelfTest", "no key: adb shell touch /sdcard/Android/data/" + getPackageName() + "/files/selftest.key");
        return false;
    }

    @Override
    public void onActivityResult(int request, int result, android.content.Intent data) {
        if (AppLock.result(request, result)) return; // the phone's unlock screen (Android 10 and older, decision 610)
        super.onActivityResult(request, result, data);
    }

    private static java.lang.ref.WeakReference<MainActivity> current = new java.lang.ref.WeakReference<>(null);
    private boolean stopped = false;

    /**
     * In the background Chromium treats the app's page as hidden and throttles its timers (once a second, then once a
     * minute) or freezes it, so an agent run crawls or stands still. While the keep-alive service runs, the page is told
     * its window is still visible (OcmWebView), so the run goes on at full speed; called when the service starts or ends.
     */
    static void keepJsAwake() {
        new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
            MainActivity a = current.get();
            if (a != null && a.stopped) a.wakeWeb();
        });
    }

    /**
     * Self-test only: every 20 s, is the app's own page still running? A page timer stamps window.__hb each second;
     * evaluateJavascript reads how old that stamp is. "no answer" = the page's JavaScript does not run at all; a stale
     * stamp = it runs but its timers do not. When stuck, the window state is logged, the page is woken, and the next
     * tick says whether that helped.
     */
    private void stallWatch(final int n) {
        final android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
        h.postDelayed(() -> {
            if (isDestroyed() || getBridge() == null || getBridge().getWebView() == null) return;
            final android.webkit.WebView wv = getBridge().getWebView();
            final boolean[] answered = { false };
            wv.evaluateJavascript(
                "(function(){if(!window.__hbT){window.__hb=Date.now();window.__hbT=setInterval(function(){window.__hb=Date.now()},1000)}return Date.now()-window.__hb})()",
                (v) -> {
                    answered[0] = true;
                    long stale = -1;
                    try {
                        stale = Long.parseLong(v.trim());
                    } catch (Exception ignored) {
                    }
                    if (stale > 5000) stuck("timers stopped (last tick " + stale / 1000 + " s ago)");
                    else if (n % 3 == 0) android.util.Log.i("ChronicleSelfTest", "watch: page ok, timer " + stale + " ms ago, " + state());
                });
            h.postDelayed(() -> {
                if (!answered[0]) stuck("the page's JavaScript does not answer");
            }, 5000);
            stallWatch(n + 1);
        }, n == 0 ? 15000 : 90000);
    }

    private String state() {
        android.webkit.WebView wv = getBridge().getWebView();
        return "stopped=" + stopped + " keepAlive=" + GenerationService.running + " windowVis=" + getWindow().getDecorView().getWindowVisibility() + " webVis=" + wv.getWindowVisibility() + " shown=" + wv.isShown() + " attached=" + wv.isAttachedToWindow();
    }

    private void stuck(String what) {
        android.util.Log.w("ChronicleSelfTest", "watch: STUCK – " + what + "; " + state() + " – waking it");
        try {
            getBridge().getWebView().dispatchWindowVisibilityChanged(android.view.View.VISIBLE);
            getBridge().getWebView().onResume();
            getBridge().getWebView().resumeTimers();
        } catch (Throwable ignored) {
        }
    }

    /** The page has work to do behind other apps. */
    static boolean busy() {
        return GenerationService.running || CaptionService.needsPage();
    }

    private void wakeWeb() {
        try {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            if (getBridge().getWebView() instanceof OcmWebView) ((OcmWebView) getBridge().getWebView()).syncVisibility();
            if (busy()) {
                getBridge().getWebView().onResume();
                getBridge().getWebView().resumeTimers();
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        stopped = true;
        tellAway(true);
        wakeWeb();
    }

    @Override
    public void onStart() {
        super.onStart();
        stopped = false;
        tellAway(false);
    }

    /** The page may be kept "visible" in the background: the app's code is told where it really is (src/away.js). */
    private void tellAway(boolean away) {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().evaluateJavascript("window.__ocmAway&&window.__ocmAway(" + away + ")", null);
        } catch (Throwable ignored) {
        }
    }
}
