package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Decision 606: Android throws at a redirect as the answer to a request, and that closed the app. */
public class BrowserRouteTest {
    @Test
    public void redirectsAreNotAnswered() {
        for (int ok : new int[] { 100, 200, 204, 299, 400, 404, 503, 599 }) assertTrue("" + ok, BrowserPlugin.canAnswer(ok));
        for (int no : new int[] { 0, 99, 300, 302, 307, 399, 600 }) assertFalse("" + no, BrowserPlugin.canAnswer(no));
    }

    private static Object page(BrowserPlugin b, String method) throws Exception {
        java.lang.reflect.Method m = BrowserPlugin.class.getDeclaredMethod("sess", com.getcapacitor.PluginCall.class);
        m.setAccessible(true);
        return m.invoke(b, new com.getcapacitor.PluginCall(null, "Browser", "1", method, new com.getcapacitor.JSObject()));
    }

    /** Decision 770: a page drawn from HTML was in no list, so the next call found "No page is open", and nobody closed it. A look or a tap still makes none (180). */
    @Test
    public void aDrawnPageIsTheOneTheNextCallFinds() throws Exception {
        for (String first : new String[] { "open", "renderHtml" }) {
            BrowserPlugin b = new BrowserPlugin();
            Object made = page(b, first);
            assertSame(first, made, page(b, "eval"));
            assertSame(first, made, page(b, "screenshot"));
            assertSame(first, made, page(b, "renderHtml"));
        }
        BrowserPlugin b = new BrowserPlugin();
        assertNotSame(page(b, "eval"), page(b, "eval"));
        assertNotSame(page(b, "tap"), page(b, "eval"));
    }
}
