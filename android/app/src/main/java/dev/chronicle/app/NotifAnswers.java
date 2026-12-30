package dev.chronicle.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What was typed or tapped on a notification, until the page has kept it (decision 745). It was forgotten as soon as the
 * page had asked for it, or been told of it: closed before the words were in the chat, they were gone. Known by "at",
 * which no two share. A page that gets one twice sends it once (engine.js, onNotifAction).
 */
final class NotifAnswers {
    interface Store {
        String get();

        void set(String queue);
    }

    static final int MOST = 50; // a page that never keeps one: the oldest go

    private NotifAnswers() {}

    private static JSONArray read(Store s) {
        try {
            return new JSONArray(s.get());
        } catch (JSONException | NullPointerException e) {
            return new JSONArray();
        }
    }

    /** From here on it waits. Gives it a time of its own when another has the same. */
    static synchronized void add(Store s, JSONObject o) throws JSONException {
        JSONArray q = read(s), out = new JSONArray();
        long last = 0;
        for (int i = Math.max(0, q.length() - MOST + 1); i < q.length(); i++) {
            JSONObject x = q.optJSONObject(i);
            if (x == null) continue;
            last = Math.max(last, x.optLong("at"));
            out.put(x);
        }
        o.put("at", Math.max(o.optLong("at"), last + 1));
        s.set(out.put(o).toString());
    }

    static synchronized String all(Store s) {
        return read(s).toString();
    }

    /** The page has kept it, or there is nothing left to do for it. */
    static synchronized void kept(Store s, long at) {
        JSONArray q = read(s), out = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject x = q.optJSONObject(i);
            if (x != null && x.optLong("at") != at) out.put(x);
        }
        s.set(out.toString());
    }
}
