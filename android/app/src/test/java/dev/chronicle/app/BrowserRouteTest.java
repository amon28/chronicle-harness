package dev.chronicle.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Decision 606: Android throws at a redirect as the answer to a request, and that closed the app. */
public class BrowserRouteTest {
    @Test
    public void redirectsAreNotAnswered() {
        for (int ok : new int[] { 100, 200, 204, 299, 400, 404, 503, 599 }) assertTrue("" + ok, BrowserPlugin.canAnswer(ok));
        for (int no : new int[] { 0, 99, 300, 302, 307, 399, 600 }) assertFalse("" + no, BrowserPlugin.canAnswer(no));
    }
}
