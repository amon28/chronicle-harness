package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.time.LocalDateTime;
import java.time.ZoneId;

/** Review of decision 733: what fails in Android's own plan. */
public class Review733Test {
    private static final ZoneId BERLIN = ZoneId.of("Europe/Berlin"), HELSINKI = ZoneId.of("Europe/Helsinki");

    private static long ms(String wall, ZoneId z) {
        return LocalDateTime.parse(wall).atZone(z).toInstant().toEpochMilli();
    }

    private static JSONObject daily(String wall, ZoneId z) throws Exception {
        return new JSONObject().put("kind", "task").put("every", 1440).put("wall", wall).put("at", ms(wall, z));
    }

    /** onReceive calls inZone after every restart. Phone off from 22:30 to 07:00, daily 23:00, no journey: before 733 the notice "Did not run - tap to run it now" came after the start. */
    @Test
    public void aRestartInTheSameZoneDoesNotForgetTheRunMissedWhileThePhoneWasOff() throws Exception {
        long now = ms("2026-12-30T07:00:00", BERLIN);
        JSONObject o = LocalTimes.inZone(new JSONArray().put(daily("2026-12-29T23:00:00", BERLIN)), now, BERLIN).getJSONObject(0);
        assertEquals("2026-12-29T23:00:00", o.getString("wall"));
        assertTrue(o.getLong("at") <= now);
    }

    /** One hour east at 23:10, daily 23:30: the 29th's run is due now, the next is 23 and a half hours away. */
    @Test
    public void aSmallStepEastOverMidnightDoesNotLeaveOutALateTask() throws Exception {
        long now = ms("2026-12-29T23:10:00", BERLIN); // 00:10 on the 30th in Helsinki
        JSONObject o = LocalTimes.inZone(new JSONArray().put(daily("2026-12-29T23:30:00", BERLIN)), now, HELSINKI).getJSONObject(0);
        assertEquals("2026-12-29T23:30:00", o.getString("wall"));
        assertTrue(o.getLong("at") <= now); // due at once
    }

    /** Five minutes of the neighbour's zone at a border, the page frozen or closed: Android's copy never gets the 29th back. */
    @Test
    public void thereAndBackKeepsTheDate() throws Exception {
        long now = ms("2026-12-29T23:10:00", BERLIN);
        JSONArray p = LocalTimes.inZone(new JSONArray().put(daily("2026-12-29T23:30:00", BERLIN)), now, HELSINKI);
        JSONObject o = LocalTimes.inZone(p, now + 1000, BERLIN).getJSONObject(0);
        assertEquals("2026-12-29T23:30:00", o.getString("wall"));
    }

    /** wakePlan sends a task that is overdue (its chat waits for an answer, or the app was open for a few seconds) with "at" a minute from now and its old "wall". The alarm then goes through inZone, with no journey: this is not another time zone. */
    @Test
    public void anOverdueTaskThePagePlannedAMinuteFromNowStillRings() throws Exception {
        long at = ms("2026-12-30T12:01:00", BERLIN);
        JSONObject o = LocalTimes.inZone(new JSONArray().put(daily("2026-12-29T23:30:00", BERLIN).put("at", at).put("late", true)), at, BERLIN).getJSONObject(0);
        assertEquals("2026-12-29T23:30:00", o.getString("wall"));
        assertTrue(o.getLong("at") <= at);
        LocalTimes.moveOn(o, 1440, at, BERLIN);
        assertEquals("2026-12-30T23:30:00", o.getString("wall"));
        assertEquals(ms("2026-12-30T23:30:00", BERLIN), o.getLong("at"));
        assertTrue(!o.has("late"));
    }
}
