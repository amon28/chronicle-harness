package dev.chronicle.app;

import android.app.Activity;
import android.app.Application;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The app lock (decision 610): Chronicle opens with the fingerprint, the face or the phone's screen lock.
 *
 * It lies over every screen of the app as a plain view of Android's, put there while the screen is starting, before its
 * first picture is drawn: the page under it (which needs a second to start, and may hold a chat) is never seen first. The
 * page itself goes on under it, so a reply being written is not stopped.
 *
 * The choice is kept here and not with the app's settings: it has to be known before the page runs, it must not come
 * along in a backup to a phone without a screen lock, and no mod or assistant can reach it through the settings.
 *
 * What it is not: encryption. The chats lie in the app's own folder as before, closed to other apps by Android.
 */
final class AppLock {
    private AppLock() {}

    interface Answer {
        /** ok: passed (why "none": the phone has no screen lock to ask for). Otherwise why it was not. */
        void done(boolean ok, String why);
    }

    static final int CONFIRM = 6100; // the request code of the phone's own unlock screen (Android 10 and older)
    private static final String PREFS = "ocm_lock";

    static final LockRule rule = new LockRule();
    private static volatile boolean secret; // nothing of the app in the recent apps, in screenshots and in screen recordings
    private static int started; // screens of the app that are visible
    private static final List<Activity> screens = new ArrayList<>();
    private static final Map<Activity, Cover> covers = new HashMap<>();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static Answer asking; // one prompt at a time
    private static Activity askedBy;
    private static CancellationSignal cancel;

    private static long now() {
        return SystemClock.elapsedRealtime();
    }

    /** From ChronicleApp, before any screen exists. */
    static void install(Application app) {
        SharedPreferences sp = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        secret = sp.getBoolean("secret", true);
        rule.start(sp.getBoolean("on", false), sp.getLong("after", LockRule.AFTER_DEFAULT));
        app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityCreated(Activity a, Bundle b) {
                screens.add(a);
                hide(a);
            }
            @Override public void onActivityStarted(Activity a) {
                if (started++ == 0) rule.back(now());
                sync(a);
            }
            @Override public void onActivityResumed(Activity a) {
                Cover c = covers.get(a);
                if (c != null) c.askOnce();
            }
            @Override public void onActivityPaused(Activity a) {}
            @Override public void onActivityStopped(Activity a) {
                started = Math.max(0, started - 1);
                if (started == 0) rule.away(now());
                sync(a);
                Cover c = covers.get(a);
                if (c != null && asking == null) c.asked = false; // the next time you come back the prompt comes by itself again
            }
            @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
            @Override public void onActivityDestroyed(Activity a) {
                screens.remove(a);
                covers.remove(a);
                // the prompt went with its screen (the older unlock screen is a screen of its own and answers later)
                if (askedBy == a && Build.VERSION.SDK_INT >= 30) {
                    if (cancel != null) cancel.cancel();
                    answer(false, "cancelled");
                }
            }
        });
    }

    /** Has the phone a screen lock (a PIN, a pattern, a password)? Without one there is nothing to unlock with. */
    static boolean possible(Context c) {
        KeyguardManager k = (KeyguardManager) c.getSystemService(Context.KEYGUARD_SERVICE);
        return k != null && k.isDeviceSecure();
    }

    static boolean secret() {
        return secret;
    }

    static boolean locked() {
        return rule.locked(now());
    }

    /** Settings (the caller has asked for the prompt already where one is due). */
    static void save(Context c, boolean on, long after, boolean hideScreen) {
        rule.set(on, after);
        secret = hideScreen;
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("on", on).putLong("after", rule.afterMs()).putBoolean("secret", secret).apply();
        everywhere();
    }

    /** A locked chat is on the screen (or no longer): nothing of it in the recent apps, and the app locks with it. */
    static void chat(boolean open) {
        if (rule.chatOpen() == open) return;
        rule.chat(open);
        everywhere();
    }

    private static void everywhere() {
        main.post(() -> {
            for (Activity a : new ArrayList<>(screens)) {
                hide(a);
                sync(a);
            }
        });
    }

    private static void hide(Activity a) {
        if (a.getWindow() == null) return;
        if ((rule.on() && secret) || rule.chatOpen()) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    /** The cover lies on this screen exactly while the app is locked. */
    private static void sync(Activity a) {
        // the owner took the phone's screen lock away (Android asks for the old one first): nobody can pass a prompt any
        // more, and the lock must not keep them out of their own chats
        if (locked() && !possible(a)) rule.open();
        Cover c = covers.get(a);
        if (locked()) {
            if (c == null) covers.put(a, c = new Cover(a));
            c.show();
        } else if (c != null) {
            covers.remove(a);
            c.remove();
        }
        LockPlugin.changed();
    }

    static void passed() {
        rule.passed(now());
        for (Activity a : new ArrayList<>(screens)) sync(a);
    }

    // ---------- the prompt ----------

    /** Ask for the fingerprint, the face or the screen lock – Android's own prompt; the app sees only yes or no. */
    static void ask(Activity a, String title, Answer then) {
        if (a == null || a.isFinishing()) {
            then.done(false, "Chronicle is not on the screen");
            return;
        }
        if (!possible(a)) {
            rule.open();
            then.done(true, "none");
            return;
        }
        if (asking != null) {
            then.done(false, "busy");
            return;
        }
        asking = then;
        askedBy = a;
        try {
            if (Build.VERSION.SDK_INT >= 30) prompt(a, title);
            else {
                KeyguardManager k = (KeyguardManager) a.getSystemService(Context.KEYGUARD_SERVICE);
                Intent i = k.createConfirmDeviceCredentialIntent(title, "");
                if (i == null) answer(true, "none");
                else a.startActivityForResult(i, CONFIRM);
            }
        } catch (RuntimeException e) {
            answer(false, "Android could not ask: " + e.getMessage());
        }
    }

    @androidx.annotation.RequiresApi(30)
    private static void prompt(Activity a, String title) {
        cancel = new CancellationSignal();
        new BiometricPrompt.Builder(a)
            .setTitle(title)
            // a fingerprint or face is enough, and the screen lock always works (with it, no Cancel button may be set)
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            .setConfirmationRequired(false)
            .build()
            .authenticate(cancel, a.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                    answer(true, "");
                }

                @Override
                public void onAuthenticationError(int code, CharSequence text) {
                    answer(false, code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED || code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED ? "cancelled" : String.valueOf(text));
                }
                // onAuthenticationFailed: a finger that was not recognised – the prompt stays and says so itself
            });
    }

    private static void answer(boolean ok, String why) {
        Answer then = asking;
        asking = null;
        askedBy = null;
        cancel = null;
        if (ok) passed();
        if (then != null) then.done(ok, why);
    }

    /** From a screen's onActivityResult. → true when it was the phone's unlock screen that closed. */
    static boolean result(int request, int result) {
        if (request != CONFIRM) return false;
        answer(result == Activity.RESULT_OK, result == Activity.RESULT_OK ? "" : "cancelled");
        return true;
    }

    // ---------- the cover ----------

    private static final class Cover {
        private final Activity a;
        private final LinearLayout view;
        private View hadFocus;
        private int access;
        private int focus;
        private boolean shown;
        private boolean asked;
        private androidx.activity.OnBackPressedCallback back;

        Cover(Activity a) {
            this.a = a;
            boolean dark = (a.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
            float dp = a.getResources().getDisplayMetrics().density;
            view = new LinearLayout(a);
            view.setOrientation(LinearLayout.VERTICAL);
            view.setGravity(Gravity.CENTER);
            view.setBackgroundColor(dark ? 0xFF0B0B0C : Color.WHITE);
            view.setClickable(true); // a touch ends here, not in the page under it
            view.setFocusable(true);
            view.setFocusableInTouchMode(true);
            TextView t = new TextView(a);
            t.setText("Chronicle is locked");
            t.setTextSize(18);
            t.setTextColor(dark ? 0xFFECECEE : 0xFF1B1B1F);
            t.setGravity(Gravity.CENTER);
            view.addView(t);
            TextView b = new TextView(a);
            b.setText("Unlock");
            b.setTextSize(16);
            b.setTextColor(Color.WHITE);
            b.setGravity(Gravity.CENTER);
            b.setMinWidth((int) (140 * dp));
            b.setMinHeight((int) (48 * dp));
            GradientDrawable shape = new GradientDrawable();
            shape.setColor(0xFF6D4AFF);
            shape.setCornerRadius(24 * dp);
            b.setBackground(shape);
            b.setFocusable(true);
            b.setClickable(true);
            b.setOnClickListener((v) -> unlock());
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = (int) (20 * dp);
            view.addView(b, lp);
        }

        private ViewGroup content() {
            return a.findViewById(android.R.id.content);
        }

        void show() {
            if (shown) {
                view.bringToFront();
                return;
            }
            shown = true;
            hadFocus = a.getCurrentFocus();
            ViewGroup under = content();
            if (under != null) {
                // neither a screen reader nor a keyboard reaches what is under it
                access = under.getImportantForAccessibility();
                focus = under.getDescendantFocusability();
                under.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                under.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
                under.clearFocus();
            }
            ViewGroup decor = (ViewGroup) a.getWindow().getDecorView();
            decor.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            view.requestFocus();
            InputMethodManager im = (InputMethodManager) a.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (im != null && decor.getWindowToken() != null) im.hideSoftInputFromWindow(decor.getWindowToken(), 0);
            // Back leaves the app; the page under the cover does not get it (it would stop a reply or close a sheet there)
            if (a instanceof androidx.activity.ComponentActivity) {
                back = new androidx.activity.OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        a.moveTaskToBack(true);
                    }
                };
                ((androidx.activity.ComponentActivity) a).getOnBackPressedDispatcher().addCallback(back);
            }
        }

        /** The prompt comes by itself, once each time the lock is met; after a Cancel the button asks again. */
        void askOnce() {
            if (asked) return;
            asked = true;
            view.post(this::unlock); // the screen is up by then: Android refuses a prompt from one that is not
        }

        private void unlock() {
            if (shown && locked()) ask(a, "Unlock Chronicle", (ok, why) -> {});
        }

        void remove() {
            if (!shown) return;
            shown = false;
            if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
            ViewGroup under = content();
            if (under != null) {
                under.setImportantForAccessibility(access);
                under.setDescendantFocusability(focus);
            }
            if (hadFocus != null) hadFocus.requestFocus();
            if (back != null) back.remove();
        }
    }
}
