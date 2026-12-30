package dev.chronicle.app;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the content widget says (decision 616), worked out from what the page last handed over (WidgetsPlugin) – also
 * long after the app was closed: a task whose time has passed is not "next" any more.
 * data: { tasks: [{ at, title, what, conv }], unread: [{ title, conv }], chars: { id: { name, line, conv } } }
 * choice: { kind: "task" | "unread" | "char", id, name }
 */
final class WidgetText {
    final String head, body, conv;
    final long at; // a task's time, for the heading; 0 = none

    private WidgetText(String head, String body, String conv, long at) {
        this.head = head;
        this.body = body;
        this.conv = conv;
        this.at = at;
    }

    static WidgetText of(JSONObject data, JSONObject choice, long now) {
        String kind = choice == null ? "task" : choice.optString("kind", "task");
        boolean empty = data == null || data.length() == 0;
        if ("char".equals(kind)) {
            JSONObject all = empty ? null : data.optJSONObject("chars");
            JSONObject c = all == null ? null : all.optJSONObject(choice.optString("id"));
            if (c == null || c.optString("line").isEmpty()) return new WidgetText(choice.optString("name", "Character"), empty || c == null ? "Open Chronicle once to fill this" : "No chat yet – tap to start", "", 0);
            return new WidgetText(c.optString("name", "Character"), c.optString("line"), c.optString("conv"), 0);
        }
        if ("unread".equals(kind)) {
            JSONArray u = empty ? null : data.optJSONArray("unread");
            if (u == null || u.length() == 0) return new WidgetText("New replies", "Nothing new", "", 0);
            StringBuilder s = new StringBuilder();
            int shown = Math.min(u.length(), u.length() > 3 ? 2 : 3);
            for (int i = 0; i < shown; i++) s.append(i > 0 ? "\n" : "").append(u.optJSONObject(i).optString("title"));
            if (u.length() > shown) s.append("\nand ").append(u.length() - shown).append(" more");
            return new WidgetText(u.length() == 1 ? "1 new reply" : u.length() + " new replies", s.toString(), u.length() == 1 ? u.optJSONObject(0).optString("conv") : "", 0);
        }
        JSONArray t = empty ? null : data.optJSONArray("tasks");
        WidgetText next = null;
        for (int i = 0; t != null && i < t.length(); i++) {
            JSONObject o = t.optJSONObject(i);
            long at = o == null ? 0 : LocalTimes.at(o, java.time.ZoneId.systemDefault()); // a daily one: its time of day here, which can change their order (decision 733)
            if (at > now && (next == null || at < next.at)) next = new WidgetText(o.optString("title"), o.optString("what"), o.optString("conv"), at);
        }
        return next != null ? next : new WidgetText("Next task", "Nothing is planned", "", 0);
    }
}
