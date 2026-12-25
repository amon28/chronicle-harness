package dev.chronicle.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.Spannable;
import android.text.SpannableStringBuilder;
import android.text.style.ForegroundColorSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.List;

/**
 * The floating caption box (decision 651): over any app, moved by its top line, made larger or smaller at its corner.
 * It takes only the taps on itself; everything around it stays the video's. Where it was, its size and its letters are
 * kept, for an upright and a turned phone apart. On the main thread only.
 */
class CaptionBox {
    interface Does {
        void close();

        void pause(boolean on);
    }

    private static final int[] LETTERS = { 15, 18, 22, 27 }; // sp
    private final Context c;
    private final WindowManager wm;
    private final SharedPreferences kept;
    private final Does does;
    private final float dp;
    private LinearLayout root;
    private TextView state, text, pause;
    private ScrollView scroll;
    private WindowManager.LayoutParams at;
    private boolean paused = false;
    private String shown = "";

    CaptionBox(Context c, Does does) {
        this.c = c;
        this.does = does;
        wm = (WindowManager) c.getSystemService(Context.WINDOW_SERVICE);
        kept = c.getSharedPreferences("captions", Context.MODE_PRIVATE);
        dp = c.getResources().getDisplayMetrics().density;
    }

    private int px(float d) {
        return Math.round(d * dp);
    }

    /** A place and a size that keep the whole box on the screen: { x, y, w, h }. */
    static int[] inside(int x, int y, int w, int h, int screenW, int screenH, int leastW, int leastH) {
        w = Math.max(Math.min(leastW, screenW), Math.min(w, screenW));
        h = Math.max(Math.min(leastH, screenH), Math.min(h, screenH));
        return new int[] { Math.max(0, Math.min(x, screenW - w)), Math.max(0, Math.min(y, screenH - h)), w, h };
    }

    private Point screen() {
        Point p = new Point();
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            android.graphics.Rect r = wm.getMaximumWindowMetrics().getBounds();
            p.set(r.width(), r.height());
        } else wm.getDefaultDisplay().getRealSize(p);
        return p;
    }

    private String side() {
        Point s = screen();
        return s.x > s.y ? "wide." : "tall.";
    }

    private TextView button(String label, String says, Runnable tap) {
        TextView b = new TextView(c);
        b.setText(label);
        b.setContentDescription(says);
        b.setTextColor(Color.WHITE);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setGravity(Gravity.CENTER);
        b.setMinWidth(px(44));
        b.setMinHeight(px(40));
        b.setOnClickListener((v) -> tap.run());
        return b;
    }

    @SuppressLint("ClickableViewAccessibility") // dragging a window has no click to stand for it
    void show() {
        root = new LinearLayout(c);
        root.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xF2101216); // the page behind it must not be read with it
        bg.setCornerRadius(px(16));
        bg.setStroke(px(1), 0x33FFFFFF);
        root.setBackground(bg);
        root.setClipToOutline(true);

        LinearLayout head = new LinearLayout(c);
        head.setGravity(Gravity.CENTER_VERTICAL);
        state = new TextView(c);
        state.setTextColor(0xFFB8BEC8);
        state.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        state.setPadding(px(14), px(4), px(4), px(4));
        state.setMaxLines(2);
        head.addView(state, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        pause = button("❚❚", "Pause the captions", this::flip);
        head.addView(pause);
        head.addView(button("A+", "Larger letters", () -> {
            int k = (kept.getInt("letters", 1) + 1) % LETTERS.length;
            kept.edit().putInt("letters", k).apply();
            text.setTextSize(TypedValue.COMPLEX_UNIT_SP, LETTERS[k]);
            down();
        }));
        head.addView(button("✕", "End the captions", does::close));
        root.addView(head);

        FrameLayout body = new FrameLayout(c);
        scroll = new ScrollView(c);
        scroll.setVerticalScrollBarEnabled(false);
        text = new TextView(c);
        text.setTextColor(Color.WHITE);
        text.setTypeface(Typeface.DEFAULT);
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, LETTERS[Math.min(LETTERS.length - 1, kept.getInt("letters", 1))]);
        text.setLineSpacing(0, 1.1f);
        text.setPadding(px(14), 0, px(14), px(12));
        scroll.addView(text);
        body.addView(scroll, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        TextView corner = button("◢", "Drag to change the size", () -> {});
        corner.setTextColor(0x88FFFFFF);
        body.addView(corner, new FrameLayout.LayoutParams(px(40), px(36), Gravity.BOTTOM | Gravity.END));
        root.addView(body, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));

        at = new WindowManager.LayoutParams(0, 0, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        at.gravity = Gravity.TOP | Gravity.LEFT;
        at.setTitle("Chronicle captions");
        if (android.os.Build.VERSION.SDK_INT >= 28) at.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        place();
        head.setOnTouchListener(new Drag(false));
        corner.setOnTouchListener(new Drag(true));
        wm.addView(root, at);
    }

    /** Where it was left on a phone held this way, or near the bottom. */
    private void place() {
        Point s = screen();
        String k = side();
        int w = kept.getInt(k + "w", Math.min(s.x - px(24), px(520))), h = kept.getInt(k + "h", px(150));
        int[] r = inside(kept.getInt(k + "x", (s.x - w) / 2), kept.getInt(k + "y", s.y - h - px(110)), w, h, s.x, s.y, px(210), px(92));
        at.x = r[0];
        at.y = r[1];
        at.width = r[2];
        at.height = r[3];
    }

    /** The phone was turned. */
    void fit() {
        if (root == null) return;
        place();
        wm.updateViewLayout(root, at);
        down();
    }

    private class Drag implements View.OnTouchListener {
        private final boolean size;
        private float x0, y0;
        private int a0, b0;

        Drag(boolean size) {
            this.size = size;
        }

        @SuppressLint("ClickableViewAccessibility")
        @Override
        public boolean onTouch(View v, MotionEvent e) {
            if (root == null) return false;
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    x0 = e.getRawX();
                    y0 = e.getRawY();
                    a0 = size ? at.width : at.x;
                    b0 = size ? at.height : at.y;
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    int dx = Math.round(e.getRawX() - x0), dy = Math.round(e.getRawY() - y0);
                    Point s = screen();
                    // making it larger ends at the screen's edge; moving it ends there too
                    int[] r = size ? inside(at.x, at.y, Math.min(a0 + dx, s.x - at.x), Math.min(b0 + dy, s.y - at.y), s.x, s.y, px(210), px(92)) : inside(a0 + dx, b0 + dy, at.width, at.height, s.x, s.y, px(210), px(92));
                    at.x = r[0];
                    at.y = r[1];
                    at.width = r[2];
                    at.height = r[3];
                    wm.updateViewLayout(root, at);
                    return true;
                }
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL: {
                    String k = side();
                    kept.edit().putInt(k + "x", at.x).putInt(k + "y", at.y).putInt(k + "w", at.width).putInt(k + "h", at.height).apply();
                    down();
                    return true;
                }
                default:
                    return false;
            }
        }
    }

    private void flip() {
        paused = !paused;
        pause.setText(paused ? "▶" : "❚❚");
        pause.setContentDescription(paused ? "Go on" : "Pause the captions");
        does.pause(paused);
    }

    /** The newest line stays in sight. */
    private void down() {
        if (scroll != null) scroll.post(() -> {
            if (scroll != null) scroll.fullScroll(View.FOCUS_DOWN);
        });
    }

    void state(String s) {
        if (state != null && !s.contentEquals(state.getText())) state.setText(s);
    }

    /** What is finished, and dimmer what is still being said or waits for its translation. */
    void text(List<CaptionLines.Row> rows) {
        String sig = rows.toString(); // a row may only get brighter
        if (text == null || sig.equals(shown)) return;
        shown = sig;
        SpannableStringBuilder s = new SpannableStringBuilder();
        for (CaptionLines.Row r : rows) {
            if (s.length() > 0) s.append('\n');
            int from = s.length();
            s.append(r.text);
            if (r.dim) s.setSpan(new ForegroundColorSpan(0xFFAAB2BF), from, s.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        text.setText(s);
        down();
    }

    void hide() {
        if (root != null) {
            try {
                wm.removeView(root);
            } catch (IllegalArgumentException gone) {
                // Android took it away already (the permission was withdrawn)
            }
        }
        root = null;
        scroll = null;
        text = state = pause = null;
    }
}
