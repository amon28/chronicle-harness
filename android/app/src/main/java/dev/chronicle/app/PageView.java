package dev.chronicle.app;

/**
 * Where the page is on its view (decision 772). The page counts its points from its window; Android counts from the part of
 * it that shows (the visual viewport), which can be smaller and moved: zoomed in, a page wider than its window, your
 * keyboard over a page on your screen. View px everywhere, unless it says CSS.
 */
final class PageView {
    /** What the page said (src/tapspot.js), in CSS px: where the part that shows begins in its window, and the window's size (0: not known). */
    final double left, top, width, height;

    static final PageView UNKNOWN = new PageView(0, 0, 0, 0);
    /** The page that was looked at is not there any more. */
    static final PageView GONE = new PageView(0, 0, 0, 0);

    PageView(double left, double top, double width, double height) {
        this.left = left;
        this.top = top;
        this.width = width;
        this.height = height;
    }

    /** From the page's answer: [left, top] or [left, top, width, height]. Anything else: not known, as if nothing was moved. */
    static PageView of(String answer) {
        try {
            org.json.JSONArray a = new org.json.JSONArray(answer);
            double[] v = new double[4];
            for (int i = 0; i < v.length; i++) {
                v[i] = i < a.length() ? a.getDouble(i) : 0;
                if (!(Math.abs(v[i]) < 1e7)) return UNKNOWN;
            }
            return new PageView(v[0], v[1], Math.max(0, v[2]), Math.max(0, v[3]));
        } catch (Exception e) {
            return UNKNOWN;
        }
    }

    /** A point of the page's window on the view. k: view px per CSS px. */
    float x(double css, float k) {
        return (float) ((css - left) * k);
    }

    float y(double css, float k) {
        return (float) ((css - top) * k);
    }

    /** What a picture of the window shows: from x, y of the document, w × h of it, drawn at the scale z (below 1: the page was zoomed in). */
    static final class Cut {
        final int x, y, w, h;
        final float z;
        final int left, top; // CSS px: where the picture begins in the page's window

        private Cut(int x, int y, int w, int h, float z, int left, int top) {
            this.x = x;
            this.y = y;
            this.w = w;
            this.h = h;
            this.z = z;
            this.left = left;
            this.top = top;
        }

        boolean plain() {
            return x == 0 && y == 0 && z == 1f;
        }
    }

    /**
     * The picture begins where the page's window begins, so that a point in it is that point for the mouse too. Only a
     * window bigger than the view (a page wider than the screen) is shown from where it is moved to. Zoomed in, the window
     * is drawn at its normal size. sx, sy: how far the view is scrolled, the moved part with it. density: view px per CSS px unzoomed.
     */
    Cut cut(int viewW, int viewH, int sx, int sy, float k, float density) {
        float z = 1f;
        if (width > 0 && k > 0) {
            z = (float) (Math.max(density, viewW / width) / k);
            if (!(z < 0.98f)) z = 1f;
        }
        // (zoomed in, one px less: beyond the page's edge nothing is drawn, and that would count as not painted)
        int w = z < 1f ? (int) (viewW / z) - 1 : viewW, h = z < 1f ? (int) (viewH / z) - 1 : viewH;
        double winX = sx - left * k, winY = sy - top * k; // the window in the document
        double x = winX + within(left * k, width * k - w, k), y = winY + within(top * k, height * k - h, k);
        return new Cut(Math.max(0, (int) Math.round(x)), Math.max(0, (int) Math.round(y)), w, h, z, css(x - winX, k), css(y - winY, k));
    }

    /** How far into the window: as far as it is moved, and no further than its end. Under 2 CSS px is rounding. */
    private static double within(double moved, double room, float k) {
        return room < 2 * k ? 0 : Math.max(0, Math.min(moved, room));
    }

    private static int css(double px, float k) {
        return k > 0 ? (int) Math.round(px / k) : 0;
    }
}
