package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * Decision 533: the phone's ad blocker decides as src/adblock.js does – the same compiled filters and the same cases
 * (tests/fixtures/adblock-cases.json, which tests/unit/adblock.test.js checks against the JavaScript).
 */
public class AdBlockTest {
    private static JSONObject fixture() throws Exception {
        return new JSONObject(new String(Files.readAllBytes(Paths.get("../../tests/fixtures/adblock-cases.json")), StandardCharsets.UTF_8));
    }

    @Test
    public void everySharedCaseIsDecidedAsInJavaScript() throws Exception {
        JSONObject f = fixture();
        AdBlock.Rules r = AdBlock.parse(f.getJSONObject("compiled").toString());
        JSONArray cases = f.getJSONArray("cases");
        int blocked = 0;
        for (int i = 0; i < cases.length(); i++) {
            JSONArray c = cases.getJSONArray(i);
            String want = c.isNull(2) ? null : c.getString(2);
            assertEquals(c.getString(0) + " on " + c.getString(1), want, AdBlock.check(r, c.getString(0), c.getString(1)));
            if (want != null) blocked++;
        }
        assertTrue("some block, some do not", blocked > 5 && blocked < cases.length() - 5);
        JSONObject css = f.getJSONObject("css");
        java.util.Iterator<String> it = css.keys();
        while (it.hasNext()) {
            String h = it.next();
            assertEquals(h, css.getString(h), AdBlock.css(r, h));
        }
    }

    @Test
    public void hostsAreReadAsTheAppReadsThem() {
        assertEquals("ads.example.net", AdBlock.hostOf("https://user:pw@Ads.Example.net.:8080/x"));
        assertEquals("", AdBlock.hostOf("data:text/html,hi"));
        assertEquals("example.co.uk", AdBlock.siteOf("a.b.example.co.uk"));
        assertEquals(java.util.Arrays.asList("a.b.example.com", "b.example.com", "example.com"), AdBlock.chain("a.b.example.com"));
    }

    @Test
    public void offForTheSitesSwitchedOffAndWhenOff() throws Exception {
        AdBlock.rules = AdBlock.parse(fixture().getJSONObject("compiled").toString());
        AdBlock.on = true;
        AdBlock.offSites = new java.util.HashSet<>(java.util.Arrays.asList("example.com"));
        assertFalse(AdBlock.activeFor("www.example.com"));
        assertTrue(AdBlock.activeFor("example.org"));
        AdBlock.on = false;
        assertFalse(AdBlock.activeFor("example.org"));
        AdBlock.on = true;
        AdBlock.offSites = java.util.Collections.emptySet();
        AdBlock.rules = null;
        assertFalse("no lists yet: nothing to do", AdBlock.activeFor("example.org"));
    }

    @Test
    public void theStyleIsAddedAsAConstructedSheet() {
        String js = AdBlock.injectScript(".ad{display:none!important}\n\"quote\"");
        assertTrue(js.contains("replaceSync(\".ad{display:none!important}\\n\\\"quote\\\"\")"));
        assertTrue(js.contains("adoptedStyleSheets"));
        assertNotNull(js);
        assertNull(AdBlock.check(null, "https://ads.example.net/", "https://x.com/"));
    }
}
