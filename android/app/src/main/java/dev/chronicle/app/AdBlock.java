package dev.chronicle.app;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Ad and tracker blocking for the in-app browsers (decision 533, owner: "The browser tool in the harness. Can we add
 * adblocking like brave browser"). The filter lists are read in JavaScript (src/adblock.js compileFilters) and handed
 * over compiled; this class only looks requests up in them, the same way src/adblock.js adMatcher does – the two are
 * checked against one shared set of cases (tests/fixtures/adblock-cases.json).
 */
final class AdBlock {
    private AdBlock() {}

    static final class Rule {
        String re;
        Pattern rx;
        int tp; // 0 any, 1 third-party only, 2 first-party only
        boolean imp;
        boolean x; // an exception
        String[] d; // only on pages of these sites
        String[] nd; // never on pages of these
    }

    static final class Rules {
        final Map<String, int[]> block = new HashMap<>(); // host → {tp, important}
        final Map<String, int[]> allow = new HashMap<>(); // host → {tp}
        final Map<String, List<Rule>> byToken = new HashMap<>();
        final List<Rule> loose = new ArrayList<>();
        final Set<String> docOff = new HashSet<>();
        final Set<String> noHide = new HashSet<>();
        final Set<String> noGeneric = new HashSet<>();
        final List<String> generic = new ArrayList<>();
        final Map<String, List<String>> site = new HashMap<>();
        final Map<String, List<String>> siteOff = new HashMap<>();
        volatile String genericCss; // the stylesheet for a site with nothing of its own (most): made once
    }

    /** What the browsers use now (null until the app has sent the lists), switched on or not, and the sites it is off for. */
    static volatile Rules rules;
    static volatile boolean on = true;
    static volatile Set<String> offSites = Collections.emptySet();
    static volatile String version = "";

    private static String[] strs(JSONArray a) {
        if (a == null) return null;
        String[] out = new String[a.length()];
        for (int i = 0; i < out.length; i++) out[i] = a.optString(i, "");
        return out;
    }

    private static void list(JSONArray a, java.util.Collection<String> into) {
        if (a == null) return;
        for (int i = 0; i < a.length(); i++) into.add(a.optString(i, ""));
    }

    /** The compiled filters (compileFilters' JSON) → rules ready to check against. */
    static Rules parse(String json) throws org.json.JSONException {
        JSONObject c = new JSONObject(json);
        Rules r = new Rules();
        JSONArray b = c.optJSONArray("block");
        for (int i = 0; b != null && i < b.length(); i++) {
            JSONArray e = b.getJSONArray(i);
            r.block.put(e.getString(0), new int[] {e.optInt(1, 0), e.optInt(2, 0)});
        }
        JSONArray a = c.optJSONArray("allow");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONArray e = a.getJSONArray(i);
            r.allow.put(e.getString(0), new int[] {e.optInt(1, 0)});
        }
        JSONArray ps = c.optJSONArray("pats");
        for (int i = 0; ps != null && i < ps.length(); i++) {
            JSONObject p = ps.getJSONObject(i);
            Rule u = new Rule();
            u.re = p.getString("re");
            try {
                u.rx = Pattern.compile(u.re, p.optBoolean("mc", false) ? 0 : Pattern.CASE_INSENSITIVE);
            } catch (Exception bad) {
                continue; // one the regex engine cannot read is left out, not the list
            }
            u.tp = p.optInt("tp", 0);
            u.imp = p.optBoolean("imp", false);
            u.x = p.optInt("x", 0) == 1;
            u.d = strs(p.optJSONArray("d"));
            u.nd = strs(p.optJSONArray("nd"));
            String t = p.optString("t", "");
            if (t.isEmpty()) r.loose.add(u);
            else r.byToken.computeIfAbsent(t, k -> new ArrayList<>()).add(u);
        }
        list(c.optJSONArray("docOff"), r.docOff);
        list(c.optJSONArray("noHide"), r.noHide);
        list(c.optJSONArray("noGeneric"), r.noGeneric);
        list(c.optJSONArray("generic"), r.generic);
        for (String key : new String[] {"site", "siteOff"}) {
            JSONObject m = c.optJSONObject(key);
            if (m == null) continue;
            java.util.Iterator<String> it = m.keys();
            while (it.hasNext()) {
                String h = it.next();
                List<String> sels = new ArrayList<>();
                list(m.optJSONArray(h), sels);
                (key.equals("site") ? r.site : r.siteOff).put(h, sels);
            }
        }
        return r;
    }

    /** As src/adblock.js hostOfUrl. */
    static String hostOf(String u) {
        if (u == null) return "";
        Matcher m = Pattern.compile("^[a-zA-Z][a-zA-Z0-9+.-]*://([^/?#]*)").matcher(u);
        if (!m.find()) return "";
        String h = m.group(1);
        h = h.substring(h.lastIndexOf('@') + 1);
        if (h.startsWith("[")) return h.substring(0, h.indexOf(']') + 1).toLowerCase(java.util.Locale.ROOT);
        int c = h.indexOf(':');
        if (c >= 0) h = h.substring(0, c);
        h = h.toLowerCase(java.util.Locale.ROOT);
        return h.endsWith(".") ? h.substring(0, h.length() - 1) : h;
    }

    /** As src/adblock.js siteOf. */
    static String siteOf(String host) {
        List<String> parts = new ArrayList<>();
        for (String p : (host == null ? "" : host.toLowerCase(java.util.Locale.ROOT)).split("\\.")) if (!p.isEmpty()) parts.add(p);
        if (parts.size() <= 2) return String.join(".", parts);
        String a = parts.get(parts.size() - 2);
        String b = parts.get(parts.size() - 1);
        boolean shortSuffix = b.length() == 2 && a.length() <= 3;
        return String.join(".", parts.subList(parts.size() - (shortSuffix ? 3 : 2), parts.size()));
    }

    /** As src/adblock.js hostChain. */
    static List<String> chain(String host) {
        List<String> out = new ArrayList<>();
        String h = host == null ? "" : host.toLowerCase(java.util.Locale.ROOT);
        while (h.contains(".")) {
            out.add(h);
            h = h.substring(h.indexOf('.') + 1);
        }
        return out;
    }

    private static final Pattern TOKEN = Pattern.compile("[a-z0-9%]{3,}");

    private static boolean any(String[] list, List<String> chain) {
        for (String d : list) if (chain.contains(d)) return true;
        return false;
    }

    private static boolean fits(int tp, String[] d, String[] nd, boolean third, List<String> pageChain) {
        if (tp == 1 && !third) return false;
        if (tp == 2 && third) return false;
        if (nd != null && any(nd, pageChain)) return false;
        if (d != null && !any(d, pageChain)) return false;
        return true;
    }

    /** The rule that blocks this request on that page, or null to let it through. As adMatcher's check. */
    static String check(Rules r, String url, String pageUrl) {
        if (r == null) return null;
        String host = hostOf(url);
        if (host.isEmpty()) return null;
        String page = hostOf(pageUrl);
        if (page.isEmpty()) page = host;
        List<String> pageChain = chain(page);
        for (String h : pageChain) if (r.docOff.contains(h)) return null;
        boolean third = !siteOf(host).equals(siteOf(page));
        List<String> hc = chain(host);
        String hit = null;
        boolean imp = false;
        for (String h : hc) {
            int[] b = r.block.get(h);
            if (b != null && fits(b[0], null, null, third, pageChain)) {
                hit = "||" + h + "^";
                imp = b[1] == 1;
                break;
            }
        }
        List<Rule> cands = new ArrayList<>();
        Matcher tm = TOKEN.matcher(url.toLowerCase(java.util.Locale.ROOT));
        while (tm.find()) {
            List<Rule> l = r.byToken.get(tm.group());
            if (l != null) cands.addAll(l);
        }
        cands.addAll(r.loose);
        if (hit == null || !imp) {
            for (Rule u : cands) {
                if (!u.x && fits(u.tp, u.d, u.nd, third, pageChain) && u.rx.matcher(url).find()) {
                    if (hit == null) hit = u.re;
                    imp = imp || u.imp;
                    if (imp) break;
                }
            }
        }
        if (hit == null || imp) return hit;
        for (String h : hc) {
            int[] a = r.allow.get(h);
            if (a != null && fits(a[0], null, null, third, pageChain)) return null;
        }
        for (Rule u : cands) if (u.x && fits(u.tp, u.d, u.nd, third, pageChain) && u.rx.matcher(url).find()) return null;
        return hit;
    }

    /** As src/adblock.js hideCss. */
    static String hideCss(List<String> sels) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < sels.size(); i += 50) {
            if (i > 0) out.append('\n');
            out.append(String.join(",\n", sels.subList(i, Math.min(sels.size(), i + 50)))).append("{display:none!important}");
        }
        return out.toString();
    }

    /** The stylesheet that hides what is left of the ads on a page of this host. As adMatcher's css. */
    static String css(Rules r, String host) {
        if (r == null) return "";
        List<String> hc = chain(host);
        for (String h : hc) if (r.docOff.contains(h) || r.noHide.contains(h)) return "";
        Set<String> off = new HashSet<>();
        List<String> own = new ArrayList<>();
        for (String h : hc) {
            List<String> o = r.siteOff.get(h);
            if (o != null) off.addAll(o);
        }
        for (String h : hc) {
            List<String> s = r.site.get(h);
            if (s != null) for (String x : s) if (!off.contains(x)) own.add(x);
        }
        boolean noGen = false;
        for (String h : hc) if (r.noGeneric.contains(h)) noGen = true;
        if (off.isEmpty() && own.isEmpty() && !noGen) {
            String g = r.genericCss;
            if (g == null) r.genericCss = g = hideCss(r.generic);
            return g;
        }
        List<String> all = new ArrayList<>();
        if (!noGen) for (String x : r.generic) if (!off.contains(x)) all.add(x);
        all.addAll(own);
        return hideCss(all);
    }

    /** Whether the blocker works on a page of this host: on, lists in, and not one of the sites it was switched off for. */
    static boolean activeFor(String pageHost) {
        if (!on || rules == null) return false;
        Set<String> off = offSites;
        for (String h : chain(pageHost)) if (off.contains(h)) return false;
        return !off.contains(pageHost);
    }

    /** A script that adds the stylesheet to the page – as a constructed sheet, which a page's CSP does not stop. */
    static String injectScript(String css) {
        return "(function(){try{if(window.__ocmAB)return;window.__ocmAB=1;var s=new CSSStyleSheet();s.replaceSync("
                + JSONObject.quote(css)
                + ");document.adoptedStyleSheets=document.adoptedStyleSheets.concat([s]);}catch(e){}})();";
    }

    /** The answer to a request the lists block: nothing, at once (the page sees an empty reply, not a wait). */
    static android.webkit.WebResourceResponse blocked() {
        java.util.Map<String, String> hd = new HashMap<>();
        hd.put("Cache-Control", "no-store");
        return new android.webkit.WebResourceResponse("text/plain", "utf-8", 204, "No Content", hd, new java.io.ByteArrayInputStream(new byte[0]));
    }

    // ---------- kept on the phone, so the lists are not sent again at every start ----------

    static void save(android.content.Context ctx, String json, String ver) throws java.io.IOException {
        java.io.File f = new java.io.File(ctx.getFilesDir(), "adblock.json");
        java.io.File tmp = new java.io.File(ctx.getFilesDir(), "adblock.json.tmp");
        java.nio.file.Files.write(tmp.toPath(), json.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        if (!tmp.renameTo(f)) throw new java.io.IOException("could not keep the lists");
        // the version last: written first, a stop in between left old lists that said they were the new ones
        java.nio.file.Files.write(new java.io.File(ctx.getFilesDir(), "adblock.ver").toPath(), ver.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    /** The lists kept from before: read once, off the screen's thread. */
    static void loadSaved(android.content.Context ctx) {
        try {
            java.io.File f = new java.io.File(ctx.getFilesDir(), "adblock.json");
            java.io.File v = new java.io.File(ctx.getFilesDir(), "adblock.ver");
            if (!f.isFile() || !v.isFile() || rules != null) return;
            Rules r = parse(new String(java.nio.file.Files.readAllBytes(f.toPath()), java.nio.charset.StandardCharsets.UTF_8));
            if (rules == null) {
                rules = r;
                version = new String(java.nio.file.Files.readAllBytes(v.toPath()), java.nio.charset.StandardCharsets.UTF_8).trim();
            }
        } catch (Exception ignored) {
            // a damaged file: the app sends the lists again
        }
    }
}
