package dev.chronicle.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDateTime;
import java.time.ZoneId;

/**
 * Decision 733: a daily task belongs to a day and a time on the clock ("wall": "2026-12-30T08:00:00"), not to a moment, so
 * it is at 08:00 also after a journey to another time zone. The page does the same (autonomy.js, keepLocal); this is for
 * while the app is closed or frozen.
 */
final class LocalTimes {
    private LocalTimes() {}

    /** When this item is, here and now: its day and time in this zone, else its moment. */
    static long at(JSONObject o, ZoneId zone) {
        String wall = o.optString("wall");
        if (!wall.isEmpty()) {
            try {
                // (a time the day does not have, as the clocks go forward: later by what they skip, as in the page)
                LocalDateTime t = LocalDateTime.parse(wall);
                long at = o.optLong("at", 0);
                // (the hour that comes twice when the clocks go back: both are this time)
                if (at > 0 && java.time.Instant.ofEpochMilli(at).atZone(zone).toLocalDateTime().withNano(0).equals(t)) return at;
                return t.atZone(zone).toInstant().toEpochMilli();
            } catch (Exception ignored) {
            }
        }
        return o.optLong("at", 0);
    }

    /** The zone is another one: the plan's days and times as moments of it. One whose time has passed here is due now; if its date is over too and today's run comes within a day and a half of the one before, that one is it (as in the page). */
    static JSONArray inZone(JSONArray plan, long now, ZoneId zone) {
        JSONArray out = new JSONArray();
        for (int k = 0; k < plan.length(); k++) {
            JSONObject o = plan.optJSONObject(k);
            if (o == null) continue;
            try {
                if (o.has("wall") && !o.optBoolean("late")) { // (late: overdue, the page has set it to ring at once)
                    long at = at(o, zone), was = o.optLong("at", at);
                    double every = o.optDouble("every", 0);
                    if (at <= now && at != was) {
                        JSONObject later = new JSONObject(o.toString());
                        moveOn(later, every, now, zone);
                        String today = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate().toString();
                        if (later.optString("wall").startsWith(today) && !later.optString("wall").equals(o.optString("wall")) && later.optLong("at") - (was - every * 60000) <= every * 90000) {
                            out.put(later);
                            continue;
                        }
                    }
                    o.put("at", at); // in the past: due at once
                }
            } catch (Exception ignored) {
            }
            out.put(o);
        }
        return out;
    }

    /** A repeating item that is due now, moved on to its next time: whole days by the calendar, so each date has one run. */
    static void moveOn(JSONObject o, double every, long now, ZoneId zone) throws Exception {
        o.put("at", now + (long) (every * 60000));
        o.remove("late");
        String wall = o.optString("wall");
        long days = (long) every / 1440;
        if (wall.isEmpty() || days < 1 || every % 1440 != 0) return;
        try {
            LocalDateTime was = LocalDateTime.parse(wall);
            LocalDateTime here = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDateTime();
            // from the last of its days that is not after today, so that a phone that was off for a year does not count them one by one
            long n = Math.max(1, java.time.temporal.ChronoUnit.DAYS.between(was, here) / days);
            while (was.plusDays(n * days).atZone(zone).toInstant().toEpochMilli() <= now) n++;
            LocalDateTime next = was.plusDays(n * days);
            o.put("wall", next.format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")));
            o.put("at", next.atZone(zone).toInstant().toEpochMilli());
        } catch (java.time.DateTimeException ignored) {
        }
    }
}
