package dev.chronicle.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * API keys and tokens, encrypted with an AES key that lives in the Android Keystore (it never leaves
 * the secure hardware / OS keystore and can't be read out). Only the ciphertext is stored, in private
 * SharedPreferences.
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {
    private static final String ALIAS = "ocm_secrets_v1";
    private static final String PREFS = "ocm_secure";
    /** After a name: what was there and could not be read, a text a line, the newest first. */
    private static final String KEPT = ":kept";
    /** The last number the page gave a key (decision 771), as it is: it must be there when the texts cannot be read. */
    private static final String LAST = "last";
    /** Which key is used for saving, when it is not the first one. */
    private static final String NOW = "key";

    /** The names whose text was read or written since the app's start. What is under another the page does not have (not readable, or never asked for): its next save does not throw it away. */
    private final java.util.Set<String> known = new java.util.HashSet<>();
    /** The kept texts the page was given. */
    private final java.util.Set<String> given = new java.util.HashSet<>();

    /** The key there is, or null: none yet – or Android's key store does not answer just now, which since Android 12 looks the same. */
    private SecretKey key(String alias) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        KeyStore.Entry e = ks.containsAlias(alias) ? ks.getEntry(alias, null) : null;
        return e == null ? null : ((KeyStore.SecretKeyEntry) e).getSecretKey();
    }

    /** Only for saving (decision 767): a new key under a name there is takes the old one's place, and what that one had encrypted is lost for good. */
    SecretKey make(String alias) throws Exception {
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return g.generateKey();
    }

    /** Between two tries. */
    void pause() throws Exception {
        Thread.sleep(150);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * { value } – and { kept }: what an earlier start could not read, and can be read now. The page puts it together, and saves with `merged`.
     */
    @PluginMethod
    public void get(PluginCall call) {
        String name = call.getString("name", "secrets");
        JSObject r = new JSObject();
        known.remove(name);
        String[] beside = prefs().getString(name + KEPT, "").split("\n");
        given.removeAll(java.util.Arrays.asList(beside)); // (the page before this one had them)
        String stored = prefs().getString(name, null);
        if (stored == null) {
            r.put("value", null);
            call.resolve(r);
            return;
        }
        try {
            r.put("value", open(stored, 3));
            known.add(name);
            com.getcapacitor.JSArray kept = new com.getcapacitor.JSArray();
            for (String old : beside) {
                try {
                    if (old.isEmpty()) continue;
                    kept.put(open(old, 1));
                    given.add(old);
                } catch (Exception ignored) {
                    // not yet, or never: it stays
                }
            }
            if (kept.length() > 0) r.put("kept", kept);
            call.resolve(r);
        } catch (Exception e) {
            // e.g. restored from a cloud backup on a new phone: the keystore key isn't there any more
            call.reject("Could not decrypt the saved keys: " + e.getMessage(), "DECRYPT_FAILED");
        }
    }

    @PluginMethod
    public void last(PluginCall call) {
        JSObject r = new JSObject();
        r.put("n", prefs().getLong(LAST, 0));
        call.resolve(r);
    }

    /** Of the kept texts, those the page did not get. */
    private String notGiven(String kept) {
        StringBuilder left = new StringBuilder();
        for (String o : kept.split("\n")) if (!o.isEmpty() && !given.contains(o)) left.append(o).append('\n');
        return left.toString();
    }

    /** iv:encrypted, and :the key's name when it is not the first one. */
    private String open(String text, int tries) throws Exception {
        String[] parts = text.split(":", 3);
        byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
        byte[] ct = Base64.decode(parts[1], Base64.NO_WRAP);
        for (int n = 1; ; n++) {
            try {
                SecretKey k = key(parts.length > 2 ? parts[2] : ALIAS);
                if (k == null) throw new Exception("their key is not in Android's key store");
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, iv));
                return new String(c.doFinal(ct), StandardCharsets.UTF_8);
            } catch (javax.crypto.AEADBadTagException e) {
                throw e; // another phone's key: it stays so
            } catch (Exception e) {
                if (n >= tries) throw e;
                pause();
            }
        }
    }

    /**
     * What could not be read stays beside the new text (decision 767), until a page that was given it says `merged`.
     * No value: all under this name goes. But what the page was not given of it waits beside the name `into`, when there is one.
     */
    @PluginMethod
    public void set(PluginCall call) {
        String name = call.getString("name", "secrets");
        String value = call.getString("value");
        long last = Math.max(call.getData().optLong("n"), prefs().getLong(LAST, 0));
        try {
            SharedPreferences.Editor next = prefs().edit();
            if (value == null) {
                String into = call.getString("into");
                String lost = (known.contains(name) ? "" : prefs().getString(name, "") + "\n") + notGiven(prefs().getString(name + KEPT, ""));
                if (into != null && !lost.trim().isEmpty()) next.putString(into + KEPT, lost + prefs().getString(into + KEPT, ""));
                if (!next.remove(name).remove(name + KEPT).commit()) throw new Exception("write failed");
            } else {
                String at = prefs().getString(NOW, ALIAS);
                Cipher c = null;
                byte[] ct = null;
                for (int n = 1; ct == null; n++) { // (once is not enough: what cannot be encrypted the page puts into its settings as it is)
                    try {
                        SecretKey k = key(at);
                        if (k == null && !prefs().getAll().isEmpty()) { // something was encrypted with one
                            if (n < 3) throw new Exception("their key is not in Android's key store");
                            // gone (a new phone), or still only away: the new one gets a name of its own, so the old one can come back
                            next.putString(NOW, at = ALIAS + "_" + java.util.UUID.randomUUID()); // (the time is no name: the clock may be set back, 771)
                        }
                        if (k == null) k = make(at);
                        c = Cipher.getInstance("AES/GCM/NoPadding");
                        c.init(Cipher.ENCRYPT_MODE, k);
                        ct = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
                    } catch (Exception e) {
                        if (n >= 3) throw e;
                        pause();
                    }
                }
                String out = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP) + (at.equals(ALIAS) ? "" : ":" + at);
                String old = prefs().getString(name, ""), kept = prefs().getString(name + KEPT, "");
                if (!known.contains(name) && !old.isEmpty()) {
                    if (kept.length() < 1 << 18) next.putString(name + KEPT, old + "\n" + kept); // (a key store that never reads must not fill the phone)
                } else if (Boolean.TRUE.equals(call.getBoolean("merged", false))) {
                    String left = notGiven(kept);
                    if (!left.isEmpty()) next.putString(name + KEPT, left);
                    else next.remove(name + KEPT);
                }
                if (last > 0) next.putLong(LAST, last);
                if (!next.putString(name, out).commit()) throw new Exception("write failed");
                known.add(name);
            }
            call.resolve();
        } catch (Exception e) {
            if (last > 0) prefs().edit().putLong(LAST, last).commit(); // (the page keeps them with its settings, numbers too)
            call.reject("Could not save the keys securely: " + e.getMessage(), "ENCRYPT_FAILED");
        }
    }
}
