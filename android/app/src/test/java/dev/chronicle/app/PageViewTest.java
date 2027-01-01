package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Where a point of the page is on its view, and what a picture of its window shows (decision 772). Density 3, a view of 390 × 844. */
public class PageViewTest {
    private static final int W = 1170, H = 2532;

    private static void cut(PageView.Cut c, int x, int y, float z, int left, int top) {
        assertEquals("x", x, c.x, 1);
        assertEquals("y", y, c.y, 1);
        assertEquals("z", z, c.z, 0.01);
        assertEquals("left", left, c.left);
        assertEquals("top", top, c.top);
    }

    @Test
    public void nothingMoved_aPointIsThatPoint() {
        PageView v = PageView.of("[0,0,390,844]");
        assertEquals(300f, v.x(100, 3f), 0.01);
        assertEquals(120f, v.y(40, 3f), 0.01);
        assertTrue(v.cut(W, H, 0, 0, 3f, 3f).plain());
    }

    @Test
    public void theKeyboardMovedThePage_theTapCountsItIn() {
        // as measured on the phone: what shows is 532 high and 312 down. A tap at 40 came to 352
        PageView v = PageView.of("[0,312,390,844]");
        assertEquals((400 - 312) * 3f, v.y(400, 3f), 0.01);
        assertTrue("above what shows", v.y(40, 3f) < 0);
        cut(v.cut(W, H, 0, 312 * 3, 3f, 3f), 0, 0, 1f, 0, 0); // the picture is of the window, as without the keyboard
        cut(v.cut(W, H, 0, (500 + 312) * 3, 3f, 3f), 0, 1500, 1f, 0, 0); // and on a page scrolled by 500
    }

    @Test
    public void zoomedIn_theWholeWindowAtItsNormalSize() {
        PageView v = PageView.of("[100,200,390,844]");
        assertEquals(600f, v.x(200, 6f), 0.01);
        assertEquals(1200f, v.y(400, 6f), 0.01);
        PageView.Cut c = v.cut(W, H, 600, 1200, 6f, 3f);
        cut(c, 0, 0, 0.5f, 0, 0);
        assertEquals(2 * W, c.w, 2);
        assertEquals(2 * H, c.h, 2);
        assertFalse(c.plain());
    }

    @Test
    public void aPageWiderThanItsWindow_fromWhereItIsMovedTo() {
        PageView v = PageView.of("[610,1320,1000,2164]"); // moved to its far corner
        cut(v.cut(W, H, 1830, 3960, 3f, 3f), 1830, 3960, 1f, 610, 1320);
        cut(PageView.of("[0,0,1000,2164]").cut(W, H, 0, 0, 3f, 3f), 0, 0, 1f, 0, 0);
    }

    @Test
    public void aPageLaidOutWiderOrDrawnLarger_isNotZoomedIn() {
        assertTrue(PageView.of("[0,0,980,2121]").cut(W, H, 0, 0, W / 980f, 3f).plain()); // shrunk to fit
        assertTrue(PageView.of("[0,0,195,422]").cut(W, H, 0, 0, 6f, 3f).plain()); // initial-scale=2
        assertTrue(PageView.of("[0,0,390.4,844.2]").cut(W, H, 0, 0, 3f, 3f).plain());
    }

    @Test
    public void noAnswer_asIfNothingWasMoved() {
        for (String s : new String[] { null, "", "null", "\"x\"", "[null,2]", "[1e99,0]", "{}" }) {
            PageView v = PageView.of(s);
            assertEquals(String.valueOf(s), 0, v.left, 0);
            assertEquals(String.valueOf(s), 0, v.top, 0);
        }
        cut(PageView.UNKNOWN.cut(W, H, 0, 900, 3f, 3f), 0, 900, 1f, 0, 0); // the old way: where the view is scrolled to
        assertTrue(PageView.UNKNOWN.cut(W, H, 0, 0, 0f, 3f).plain());
    }
}
