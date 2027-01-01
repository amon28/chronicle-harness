package dev.chronicle.app;

import android.app.Activity;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.pm.PackageInfo;
import android.graphics.Rect;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.view.WindowInsetsCompat;
import java.util.function.BooleanSupplier;

/**
 * A page of the assistant's browser (decision 769). It sits in the same window as the chat, so for Android it is one more
 * view: a tap of the assistant on a text field gave it the focus and opened the phone's keyboard, and the letters you
 * typed in the chat went to it. While it is hidden it is told that it has the focus (a page without it fires no focus
 * events, and may not write its clipboard), but Android never hears of it: the focus and the keyboard stay where they
 * are. On your screen (signing in, watching) it is a page like any other.
 *
 * Nor does a hidden page hear of your keyboard or the phone's bars (decision 772). WebView takes what they cover off the
 * part of the page that shows, and since 140 also what of the page is below the window; then that part moves, and taps and
 * pictures landed 300 px further down.
 */
final class AgentPage extends WebView {
    private static final boolean OLD_COLOURS = before(92, WebView.getCurrentWebViewPackage());
    private final BooleanSupplier onScreen; // null while WebView's own constructor runs
    private boolean telling, anchoring;
    private boolean inUse; // the tab in use: of the hidden ones only it has the focus

    AgentPage(Activity a, BooleanSupplier onScreen) {
        this(new Place(a), onScreen);
    }

    private AgentPage(Place p, BooleanSupplier onScreen) {
        super(p);
        this.onScreen = onScreen;
        p.hidden = this::hidden; // from here on: WebView looks for the activity while it is made
    }

    /** Is this WebView older than that version? One that does not say counts as new. */
    static boolean before(int major, PackageInfo webView) {
        try {
            return Integer.parseInt(webView.versionName.split("\\.")[0]) < major;
        } catch (RuntimeException e) {
            return false;
        }
    }

    boolean hidden() {
        return onScreen == null || !onScreen.getAsBoolean();
    }

    /**
     * The place of the hidden pages: nothing in it gets Android's focus, whoever asks. Off the screen to the left, but laid
     * out, so that it can be drawn; and far above it: no page, however tall (a full-page picture), reaches the window's
     * lower end, where WebView would count the rest of it as not showing.
     */
    static FrameLayout holder(Activity a) {
        FrameLayout f = new FrameLayout(a);
        f.setTranslationX(-20000f);
        f.setTranslationY(-200000f);
        f.setDescendantFocusability(FOCUS_BLOCK_DESCENDANTS);
        f.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        return f;
    }

    /** What a hidden page hears of the keyboard, the bars and the camera's hole: there are none. The others here hear the truth. */
    @Override
    public WindowInsets dispatchApplyWindowInsets(WindowInsets insets) {
        if (!hidden()) return super.dispatchApplyWindowInsets(insets);
        super.dispatchApplyWindowInsets(WindowInsetsCompat.CONSUMED.toWindowInsets());
        return insets;
    }

    /**
     * Back from your screen it still counts your keyboard there. Said at once: in the background Android sends nothing. On your
     * screen the other way round: it is told what there is, also when the keyboard was already open (a sign-in's own tab).
     */
    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        if (hidden()) dispatchApplyWindowInsets(WindowInsetsCompat.CONSUMED.toWindowInsets());
        else requestApplyInsets();
    }

    /** A hidden page that wants a place of it in view must not move the app's window. */
    @Override
    public boolean requestRectangleOnScreen(Rect r, boolean immediate) {
        return !hidden() && super.requestRectangleOnScreen(r, immediate);
    }

    /** Tell the hidden page that it has the focus (or that another tab has it now), and only the page. */
    void focusPage(boolean on) {
        inUse = on;
        if (!hidden()) return;
        telling = true;
        try {
            // View.onFocusChanged goes on to the keyboard, except for a view that is "temporarily detached"
            dispatchStartTemporaryDetach();
            onFocusChanged(on, FOCUS_DOWN, null);
            dispatchFinishTemporaryDetach();
        } finally {
            telling = false;
        }
    }

    /** Another document: WebView may show it in a new renderer view, which asks Android who has the focus. */
    void keepFocus() {
        if (!inUse || !hidden()) return;
        evaluateJavascript("document.hasFocus()", v -> {
            if (!"false".equals(v) || !inUse || !hidden()) return;
            focusPage(false);
            focusPage(true);
        });
    }

    @Override
    public void onStartTemporaryDetach() {
        if (!telling) super.onStartTemporaryDetach(); // (WebView would not listen to the focus either)
    }

    @Override
    public void onFinishTemporaryDetach() {
        if (!telling) super.onFinishTemporaryDetach();
    }

    @Override
    public void sendAccessibilityEvent(int type) {
        if (!telling) super.sendAccessibilityEvent(type); // TalkBack stays where you are
    }

    @Override
    public boolean requestFocus(int direction, Rect from) {
        return !hidden() && super.requestFocus(direction, from);
    }

    @Override
    public InputConnection onCreateInputConnection(EditorInfo info) {
        return hidden() ? null : super.onCreateInputConnection(info);
    }

    @Override
    public boolean onCheckIsTextEditor() {
        return !hidden() && super.onCheckIsTextEditor();
    }

    /** An arrow key or Tab the page has no use for: WebView gives the focus to the view next to it, which is the chat's. */
    @Override
    public View focusSearch(int direction) {
        return hidden() ? null : super.focusSearch(direction);
    }

    /**
     * On a tablet the page's list is no dialog but hangs on a view that WebView puts into the page in the same moment.
     * WebView opens none, and says nothing was picked, when it is asked for by a page that is not visible. Only for that
     * moment: a page that calls itself invisible all the time is treated like one.
     */
    @Override
    public void addView(View child, int index, ViewGroup.LayoutParams params) {
        super.addView(child, index, params);
        if (!hidden() || anchoring) return;
        anchoring = true;
        post(() -> anchoring = false);
    }

    @Override
    public int getVisibility() {
        return anchoring && hidden() ? INVISIBLE : super.getVisibility();
    }

    /**
     * What the page's own pop-ups (a list, a date, a colour) are opened with. They are windows over the whole screen,
     * and close the keyboard under your fingers. Without the activity WebView opens none and tells the page nothing was
     * picked; the assistant sets such fields with select and type.
     * WebView before 92 (July 2021) crashes when a colour field finds no activity (color_chooser_ is used while it is not
     * set; seen on Android 11 with WebView 83). There, and only for that field, the window opens as it always did.
     */
    private static final class Place extends ContextWrapper {
        BooleanSupplier hidden = () -> false;

        Place(Activity a) {
            super(a);
        }

        @Override
        public Context getBaseContext() {
            return quiet() ? getApplicationContext() : super.getBaseContext();
        }

        @Override
        public Object getSystemService(String name) {
            return WINDOW_SERVICE.equals(name) && quiet() ? getApplicationContext().getSystemService(name) : super.getSystemService(name);
        }

        private boolean quiet() {
            if (!hidden.getAsBoolean()) return false;
            if (OLD_COLOURS) for (StackTraceElement e : Thread.currentThread().getStackTrace()) if (e.getClassName().endsWith(".ColorChooserAndroid")) return false;
            return true;
        }
    }
}
