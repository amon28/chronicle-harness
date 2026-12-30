package android.content;

import java.util.HashMap;

/** What is put into a row of Downloads (the android.jar on a computer only throws). */
public final class ContentValues {
    public final HashMap<String, Object> all = new HashMap<>();

    public void put(String k, String v) {
        all.put(k, v);
    }

    public void put(String k, Integer v) {
        all.put(k, v);
    }
}
