package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.Key;
import java.security.KeyStore;
import java.security.KeyStoreSpi;
import java.security.Provider;
import java.security.Security;
import java.security.cert.Certificate;
import java.util.Collections;
import java.util.Date;
import java.util.Enumeration;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The API keys and tokens: kept encrypted, and never lost without a word. The page writes all of them back on a change,
 * so an answer of "there are none" where some cannot be read would wipe them (src/store.js).
 */
public class SecureStoreTest {
    /** Android's key store with one key in it, as a Java security provider. */
    public static final class OneKey extends KeyStoreSpi {
        static volatile SecretKey key;
        /** So many looks find nothing: Android 12 and newer say "no such key" also when their key store does not answer just now. */
        static volatile int away;
        /** So many times the key is there and cannot be had. */
        static volatile int broken;
        /** The names of keys that are away until it is said otherwise. */
        static final java.util.Set<String> gone = new java.util.HashSet<>();

        /** Those made later, by name. */
        static final java.util.Map<String, SecretKey> more = new java.util.LinkedHashMap<>(); // (in the order they were made: a run goes the same way each time)
        static int made;

        private static boolean there() {
            if (away <= 0) return key != null;
            away--;
            return false;
        }

        @Override public KeyStore.Entry engineGetEntry(String a, KeyStore.ProtectionParameter p) throws java.security.UnrecoverableEntryException { if (broken > 0 && broken-- > 0) throw new java.security.UnrecoverableEntryException("busy"); return new KeyStore.SecretKeyEntry(more.getOrDefault(a, key)); }
        @Override public Key engineGetKey(String a, char[] p) { return key; }
        @Override public boolean engineContainsAlias(String a) { return !gone.contains(a) && ("ocm_secrets_v1".equals(a) ? there() : more.containsKey(a)); }
        @Override public boolean engineIsKeyEntry(String a) { return engineContainsAlias(a); }
        @Override public void engineLoad(InputStream in, char[] p) {}
        @Override public Certificate[] engineGetCertificateChain(String a) { return null; }
        @Override public Certificate engineGetCertificate(String a) { return null; }
        @Override public Date engineGetCreationDate(String a) { return new Date(0); }
        @Override public void engineSetKeyEntry(String a, Key k, char[] p, Certificate[] c) { throw new UnsupportedOperationException(); }
        @Override public void engineSetKeyEntry(String a, byte[] k, Certificate[] c) { throw new UnsupportedOperationException(); }
        @Override public void engineSetCertificateEntry(String a, Certificate c) { throw new UnsupportedOperationException(); }
        @Override public void engineDeleteEntry(String a) { throw new UnsupportedOperationException(); }
        @Override public Enumeration<String> engineAliases() { return Collections.emptyEnumeration(); }
        @Override public int engineSize() { return 1; }
        @Override public boolean engineIsCertificateEntry(String a) { return false; }
        @Override public String engineGetCertificateAlias(Certificate c) { return null; }
        @Override public void engineStore(OutputStream o, char[] p) { throw new UnsupportedOperationException(); }
    }

    private static final String KEYS = "{\"openrouter\":\"sk-or-1\",\"note\":\"schlüssel 🔑\"}";
    private OnPc.App app;
    private SecureStorePlugin plugin;

    @Before
    public void up() throws IOException {
        app = new OnPc.App();
        Provider p = new Provider("OnPcKeys", 1.0, "a test's AndroidKeyStore") {};
        p.put("KeyStore.AndroidKeyStore", OneKey.class.getName());
        Security.addProvider(p);
        OneKey.key = new SecretKeySpec(new byte[32], "AES");
        OneKey.away = 0;
        OneKey.broken = 0;
        OneKey.more.clear();
        OneKey.gone.clear();
        plugin = process();
    }

    /** The app started anew. */
    private SecureStorePlugin process() {
        return new SecureStorePlugin() {
            @Override void pause() {}
            @Override SecretKey make(String alias) { return made(alias); }
            @Override
            public Context getContext() {
                return app;
            }
        };
    }

    @After
    public void down() {
        Security.removeProvider("OnPcKeys");
        app.remove();
    }

    /** As Android does: a new key under a name there is takes that one's place, and what that one had encrypted stays unreadable. */
    private static SecretKey made(String alias) {
        SecretKey k = new SecretKeySpec(java.util.Arrays.copyOf((++OneKey.made + " 0123456789abcdef").getBytes(), 16), "AES");
        if (alias.equals("ocm_secrets_v1")) OneKey.key = k;
        else OneKey.more.put(alias, k);
        return k;
    }

    private String set(String value) throws Exception {
        OnPc.Call c = value == null ? new OnPc.Call("name", "secrets") : new OnPc.Call("name", "secrets", "value", value);
        plugin.set(c);
        return c.error();
    }

    private JSObject get() throws Exception {
        OnPc.Call c = new OnPc.Call("name", "secrets");
        plugin.get(c);
        return c.answer();
    }

    private String stored() {
        return (String) app.saved.get("ocm_secure").get("secrets");
    }

    @Test
    public void keysComeBackAndAreNotReadableInTheFile() throws Exception {
        assertEquals("", set(KEYS));
        assertEquals(KEYS, get().getString("value"));
        assertFalse(stored().contains("sk-or-1"));
        assertFalse(new String(android.util.Base64.decode(stored().split(":")[1], android.util.Base64.NO_WRAP)).contains("sk-or-1"));
        assertEquals("on the disk before the page is told", 1, app.commits);
    }

    @Test
    public void theSameKeysAreNeverEncryptedTheSameWay() throws Exception {
        set(KEYS);
        String one = stored();
        set(KEYS);
        assertNotEquals("a used-up nonce gives AES-GCM's key away", one.split(":")[0], stored().split(":")[0]);
    }

    @Test
    public void noneSavedIsNoError() throws Exception {
        JSObject r = get();
        assertNull(r.getString("value"));
        assertFalse(r.has("error"));
    }

    @Test
    public void keysThatCannotBeReadAreAnErrorAndStay() throws Exception {
        set(KEYS);
        String was = stored();
        byte[] other = new byte[32];
        other[0] = 1;
        OneKey.key = new SecretKeySpec(other, "AES"); // a backup restored on a new phone
        assertEquals("DECRYPT_FAILED", get().getString("code"));
        assertFalse("not an empty value", get().has("value"));
        assertEquals(was, stored());
        OneKey.key = new SecretKeySpec(new byte[32], "AES");
        for (String bad : new String[] { "", ":", "nonsense", was.substring(0, was.length() - 8), was.replace(':', 'x') }) {
            app.saved.get("ocm_secure").put("secrets", bad);
            assertEquals(bad, "DECRYPT_FAILED", get().getString("code"));
        }
    }

    @Test
    public void aFullDiskIsSaid() throws Exception {
        set(KEYS);
        app.full = true;
        assertTrue(set("{}").startsWith("Could not save the keys securely"));
        assertEquals(KEYS, get().getString("value"));
        assertTrue("keys the user removed are still there", set(null).startsWith("Could not save the keys securely"));
        app.full = false;
        assertEquals("", set(null));
        assertNull(get().getString("value"));
    }

    /** Decision 767: Android's key store does not answer for a moment. A new key made then takes the old one's place, and nothing saved is readable ever again. */
    @Test
    public void aKeyStoreThatIsAwayForAMomentCostsNoKeys() throws Exception {
        set(KEYS);
        String was = stored();
        OneKey.away = 1;
        assertEquals("the page empties what it cannot read at its next save", KEYS, get().optString("value", "nothing"));
        OneKey.away = 1;
        assertEquals("", set("{}"));
        assertEquals("{}", get().getString("value"));
        assertNotEquals(was, stored());
    }

    /** Away for longer than the third of a second, at a start: the page has no keys then, and saves. What it could not read waits until it can. */
    @Test
    public void whatCouldNotBeReadIsKeptBesideTheNextSave() throws Exception {
        for (int stillAway : new int[] { 0, 9 }) { // at the save it is back, or it is not
            up();
            set(KEYS);
            OneKey.away = 3 + stillAway;
            assertEquals("DECRYPT_FAILED", get().getString("code"));
            assertEquals("", set("{\"new\":1}"));
            assertEquals("a second save of the same page", "", set("{\"new\":2}"));
            OneKey.away = 0;
            JSObject now = get();
            assertEquals("{\"new\":2}", now.getString("value"));
            assertTrue("lost for good", now.has("kept"));
            assertEquals("[" + org.json.JSONObject.quote(KEYS) + "]", now.getJSONArray("kept").toString());
            set("{\"new\":3}"); // (a page that did not put them together)
            assertTrue(get().has("kept"));
            OnPc.Call c = new OnPc.Call("name", "secrets", "value", KEYS, "merged", true);
            plugin.set(c);
            assertEquals("", c.error());
            assertFalse(get().has("kept"));
            assertEquals(KEYS, get().getString("value"));
        }
    }

    /** Two such starts: neither the old keys nor those typed at the first one are lost, and one that cannot be read yet stays. */
    @Test
    public void twoBadStartsLoseNothing() throws Exception {
        set("{\"a\":1}");
        for (int n = 2; n < 4; n++) {
            OneKey.away = 3;
            get();
            set("{\"a\":" + n + "}");
        }
        assertEquals("[\"{\\\"a\\\":2}\",\"{\\\"a\\\":1}\"]", get().getJSONArray("kept").toString());
        java.util.Map<String, Object> m = app.saved.get("ocm_secure");
        m.put("secrets:kept", m.get("secrets:kept") + "\nAAAA:AAAA:not there now");
        get();
        plugin.set(new OnPc.Call("name", "secrets", "value", "{}", "merged", true));
        assertEquals("AAAA:AAAA:not there now", ((String) m.get("secrets:kept")).trim());
        assertFalse(get().has("kept"));
        set(null);
        assertFalse(m.containsKey("secrets:kept"));
    }

    /** Another phone: the key is not coming. Saving works, reading what was saved works, and nothing is said any more. */
    @Test
    public void aKeyThatIsGoneIsNoTroubleAfterOneSave() throws Exception {
        set(KEYS);
        OneKey.key = null;
        assertEquals("DECRYPT_FAILED", get().getString("code"));
        for (int n = 0; n < 3; n++) {
            assertEquals("", set("{\"n\":" + n + "}"));
            assertEquals("{\"n\":" + n + "}", get().getString("value"));
            assertFalse(get().has("kept"));
        }
        assertEquals("one new key, not one a save", 1, OneKey.more.size());
    }

    /** Reading never makes a key, however long it is away: saving makes one, on a new phone. */
    @Test
    public void onlySavingMakesAKey() throws Exception {
        set(KEYS);
        int[] made = { 0 };
        SecureStorePlugin p = new SecureStorePlugin() {
            @Override void pause() {}
            @Override public Context getContext() { return app; }
            @Override SecretKey make(String alias) { made[0]++; return made(alias); }
        };
        SecretKey was = OneKey.key;
        OneKey.key = null;
        OnPc.Call c = new OnPc.Call("name", "secrets");
        p.get(c);
        assertEquals("DECRYPT_FAILED", c.answer().getString("code"));
        assertEquals(0, made[0]);
        OneKey.key = was;
        assertEquals("it is back at the next start", KEYS, get().getString("value"));
        OneKey.key = null;
        c = new OnPc.Call("name", "secrets", "value", "{}");
        p.set(c);
        assertEquals("", c.error());
        assertEquals(1, made[0]);
        assertEquals("{}", get().getString("value"));
    }

    private void call(Object... more) throws Exception {
        OnPc.Call c = new OnPc.Call(more);
        plugin.set(c);
        assertEquals("", c.error());
    }

    /** What the version before saved, by its own steps: it is read, nothing is written for that, and a save keeps its form (that version can be put over this one again). */
    @Test
    public void theTextOfTheVersionBeforeIsReadAndKeepsItsForm() throws Exception {
        javax.crypto.Cipher c = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        c.init(javax.crypto.Cipher.ENCRYPT_MODE, OneKey.key);
        byte[] ct = c.doFinal(KEYS.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        String was = android.util.Base64.encodeToString(c.getIV(), android.util.Base64.NO_WRAP) + ":" + android.util.Base64.encodeToString(ct, android.util.Base64.NO_WRAP);
        app.getSharedPreferences("ocm_secure", 0).edit().putString("secrets", was).commit();
        int commits = app.commits;
        for (int n = 0; n < 3; n++) {
            plugin = process();
            assertEquals("{\"value\":" + org.json.JSONObject.quote(KEYS) + "}", get().toString());
        }
        assertEquals(commits, app.commits);
        assertEquals(was, stored());
        set("{\"a\":1}");
        assertEquals("one name, no second key", "[secrets]", app.saved.get("ocm_secure").keySet().toString());
        assertEquals(2, stored().split(":").length);
        assertTrue(OneKey.more.isEmpty());
    }

    /** One refusal while saving: the page would put the keys into its settings as they are. */
    @Test
    public void aSaveThatIsRefusedOnceIsTriedAgain() throws Exception {
        set(KEYS);
        OneKey.broken = 2;
        assertEquals("", set("{\"a\":1}"));
        assertEquals("{\"a\":1}", get().getString("value"));
        OneKey.broken = 3;
        assertTrue(set("{}").startsWith("Could not save the keys securely"));
        assertEquals("{\"a\":1}", get().getString("value"));
        assertTrue(OneKey.more.isEmpty());
    }

    /** A page that saves without having asked what there is: that was thrown away. */
    @Test
    public void whatThePageNeverAskedForIsKept() throws Exception {
        set(KEYS);
        plugin = process();
        set("{\"a\":1}");
        set("{\"a\":2}");
        assertEquals("[" + org.json.JSONObject.quote(KEYS) + "]", get().getJSONArray("kept").toString());
    }

    /** The page is loaded again in the same process, and one of the kept texts cannot be read this time: "merged" does not mean that one. */
    @Test
    public void whatOnlyThePageBeforeWasGivenStays() throws Exception {
        set("{\"a\":1}");
        OneKey.gone.add("ocm_secrets_v1");
        plugin = process();
        get();
        set("{\"a\":2}");
        String second = OneKey.more.keySet().iterator().next();
        OneKey.gone.add(second);
        plugin = process();
        get();
        set("{\"a\":3}");
        OneKey.gone.clear();
        assertEquals(2, get().getJSONArray("kept").length());
        OneKey.gone.add("ocm_secrets_v1");
        assertEquals(1, get().getJSONArray("kept").length());
        call("name", "secrets", "value", "{\"a\":3}", "merged", true);
        OneKey.gone.clear();
        assertEquals("[\"{\\\"a\\\":1}\"]", get().getJSONArray("kept").toString());
    }

    /** The settings are back, and the keys typed meanwhile (under a name of their own) cannot be read just then: they went with that name. */
    @Test
    public void whatCannotBeReadOfTheOtherNameWaitsBesideThisOne() throws Exception {
        set("{\"a\":1}");
        call("name", "secrets:new", "value", "{\"b\":1}");
        OneKey.away = 3;
        OnPc.Call c = new OnPc.Call("name", "secrets:new");
        plugin.get(c);
        assertEquals("DECRYPT_FAILED", c.answer().getString("code"));
        assertFalse(get().has("kept"));
        call("name", "secrets:new", "into", "secrets");
        assertFalse(app.saved.get("ocm_secure").containsKey("secrets:new"));
        assertEquals("[\"{\\\"b\\\":1}\"]", get().getJSONArray("kept").toString());
        call("name", "secrets", "value", "{\"a\":1,\"b\":1}", "merged", true);
        // read, it goes, and nothing of it waits
        call("name", "secrets:new", "value", "{\"c\":1}");
        call("name", "secrets:new", "into", "secrets");
        assertEquals("[secrets]", app.saved.get("ocm_secure").keySet().toString());
        assertFalse(get().has("kept"));
    }

    private long last() throws Exception {
        OnPc.Call c = new OnPc.Call();
        plugin.last(c);
        return c.answer().getLong("n");
    }

    /** Decision 771: the page's last number is there when no key can be read or used, and never goes down. */
    @Test
    public void theLastNumberNeedsNoKey() throws Exception {
        assertEquals(0, last());
        call("name", "secrets", "value", "{}", "n", 3);
        assertEquals(3, last());
        call("name", "secrets:new", "value", "{}", "n", 2);
        assertEquals(3, last());
        OneKey.gone.add("ocm_secrets_v1");
        assertEquals(3, last());
        call("name", "secrets:new");
        assertEquals(3, last());
        OneKey.gone.clear();
        plugin = process();
        OneKey.broken = 99;
        OnPc.Call c = new OnPc.Call("name", "secrets", "value", "{}", "n", 7);
        plugin.set(c);
        assertNotEquals("", c.error());
        assertEquals("a save that was refused: the page keeps the keys, with their numbers", 7, last());
    }

    /** Decision 771: two keys made in the same moment (the clock was set back) are two keys. The second took the first one's name, and its place. */
    @Test
    public void everyNewKeyHasANameOfItsOwn() throws Exception {
        set("{\"a\":1}");
        for (int n = 2; n < 40; n++) {
            OneKey.gone.add("ocm_secrets_v1");
            OneKey.gone.addAll(OneKey.more.keySet());
            get();
            set("{\"a\":" + n + "}");
            assertEquals(n - 1, OneKey.more.size());
        }
        OneKey.gone.clear();
        assertEquals("{\"a\":39}", get().getString("value"));
        assertEquals(38, get().getJSONArray("kept").length());
    }

    /** By chance, a thousand times: starts and saves with the keys of the key store there or not. What was saved and not changed since is there when all can be read. */
    @Test
    public void nothingSavedIsEverLost() throws Exception {
        for (int run = 0; run < 1000; run++) {
            down();
            up();
            java.util.Random r = new java.util.Random(run);
            java.util.Map<String, Object> want = new java.util.TreeMap<>();
            StringBuilder log = new StringBuilder("run " + run);
            int n = 0;
            for (int start = 0; start < 7; start++) {
                boolean last = start == 6;
                if (r.nextInt(4) > 0) plugin = process();
                org.json.JSONObject has = new org.json.JSONObject();
                boolean merged = false;
                away(r, last);
                JSObject got = get();
                log.append("\nstart ").append(OneKey.gone).append(' ').append(got);
                if (got.optString("value").startsWith("{")) {
                    has = new org.json.JSONObject(got.getString("value"));
                    merged = got.has("kept");
                    for (int i = 0; merged && i < got.getJSONArray("kept").length(); i++) {
                        org.json.JSONObject old = new org.json.JSONObject(got.getJSONArray("kept").getString(i));
                        for (java.util.Iterator<String> k = old.keys(); k.hasNext(); ) {
                            String name = k.next();
                            if (old.getInt(name) > has.optInt(name)) has.put(name, old.get(name)); // the later one counts, as in src/store.js (771)
                        }
                    }
                }
                if (last) {
                    java.util.Map<String, Object> now = new java.util.TreeMap<>();
                    for (java.util.Iterator<String> k = has.keys(); k.hasNext(); ) {
                        String name = k.next();
                        now.put(name, has.get(name));
                    }
                    assertEquals(log.toString(), want.toString(), now.toString());
                    break;
                }
                for (int saves = r.nextInt(4); saves > 0; saves--) {
                    String name = "k" + r.nextInt(5);
                    has.put(name, ++n);
                    want.put(name, n);
                    away(r, false);
                    if (r.nextInt(5) == 0) {
                        app.full = true; // refused, and then once more
                        assertNotEquals("", saved(has, merged));
                        app.full = false;
                    }
                    String e = saved(has, merged);
                    log.append("\n  save ").append(has).append(merged ? " merged " : " ").append(OneKey.gone).append(e);
                    assertEquals(log.toString(), "", e);
                    merged = false;
                }
            }
        }
    }

    private static void away(java.util.Random r, boolean none) {
        OneKey.gone.clear();
        if (none) return;
        if (r.nextInt(3) == 0) OneKey.gone.add("ocm_secrets_v1");
        for (String k : OneKey.more.keySet()) if (r.nextInt(3) == 0) OneKey.gone.add(k);
    }

    private String saved(org.json.JSONObject keys, boolean merged) throws Exception {
        OnPc.Call c = merged ? new OnPc.Call("name", "secrets", "value", keys.toString(), "merged", true) : new OnPc.Call("name", "secrets", "value", keys.toString());
        plugin.set(c);
        return c.error();
    }
}
