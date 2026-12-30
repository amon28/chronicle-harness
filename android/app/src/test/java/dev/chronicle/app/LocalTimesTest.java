package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.time.LocalDateTime;
import java.time.ZoneId;

/** Decision 733: Android's own plan keeps a daily task at its time of day, and gives each date one run. */
public class LocalTimesTest {
    private static final ZoneId MANILA = ZoneId.of("Asia/Manila"), BERLIN = ZoneId.of("Europe/Berlin");

    private static long ms(String wall, ZoneId z) {
        return LocalDateTime.parse(wall).atZone(z).toInstant().toEpochMilli();
    }

    private static JSONObject daily(String wall, ZoneId z) throws Exception {
        return new JSONObject().put("kind", "task").put("every", 1440).put("wall", wall).put("at", ms(wall, z));
    }

    @Test
    public void afterAJourneyItIsAtItsTimeThere() throws Exception {
        long now = ms("2026-12-29T14:00:00", MANILA); // it ran at 08:00 in Manila; 07:00 in Berlin
        JSONArray p = LocalTimes.inZone(new JSONArray().put(daily("2026-12-30T08:00:00", MANILA)).put(new JSONObject().put("kind", "resume").put("at", 5)), now, BERLIN);
        assertEquals(ms("2026-12-30T08:00:00", BERLIN), p.getJSONObject(0).getLong("at"));
        assertEquals(5, p.getJSONObject(1).getLong("at"));
        // and back again
        assertEquals(ms("2026-12-30T08:00:00", MANILA), LocalTimes.inZone(p, now, MANILA).getJSONObject(0).getLong("at"));
    }

    @Test
    public void itsTimePassedOnTheWayIsDueNow() throws Exception {
        long now = ms("2026-12-29T06:00:00", BERLIN); // 13:00 in Manila
        assertEquals(ms("2026-12-29T08:00:00", MANILA), LocalTimes.inZone(new JSONArray().put(daily("2026-12-29T08:00:00", BERLIN)), now, MANILA).getJSONObject(0).getLong("at")); // in the past
    }

    @Test
    public void itsDateIsOverTooThenTodaysRunIsIt() throws Exception {
        ZoneId honolulu = ZoneId.of("Pacific/Honolulu"), auckland = ZoneId.of("Pacific/Auckland");
        long now = ms("2026-12-30T07:00:00", honolulu); // the 31st, 06:00 in Auckland
        JSONObject o = LocalTimes.inZone(new JSONArray().put(daily("2026-12-30T08:00:00", honolulu)), now, auckland).getJSONObject(0);
        assertEquals("2026-12-31T08:00:00", o.getString("wall"));
        assertEquals(ms("2026-12-31T08:00:00", auckland), o.getLong("at"));
        // a weekly one has none today: due now
        o = LocalTimes.inZone(new JSONArray().put(daily("2026-12-30T08:00:00", honolulu).put("every", 7 * 1440)), now, auckland).getJSONObject(0);
        assertEquals(ms("2026-12-30T08:00:00", auckland), o.getLong("at"));
    }

    @Test
    public void theHourThatComesTwiceIsLeftAlone() throws Exception {
        long second = java.time.Instant.parse("2027-10-31T01:30:00Z").toEpochMilli(); // the second 02:30 in Berlin
        JSONObject o = new JSONObject().put("every", 1440).put("wall", "2027-10-31T02:30:00").put("at", second);
        assertEquals(second, LocalTimes.inZone(new JSONArray().put(o), second - 7200000, BERLIN).getJSONObject(0).getLong("at"));
    }

    @Test
    public void theNextRunIsTheNextDate() throws Exception {
        JSONObject o = daily("2026-12-29T08:00:00", MANILA);
        LocalTimes.moveOn(o, 1440, ms("2026-12-29T13:00:07", MANILA), MANILA); // hours late: 08:00 all the same
        assertEquals("2026-12-30T08:00:00", o.getString("wall"));
        assertEquals(ms("2026-12-30T08:00:00", MANILA), o.getLong("at"));
        LocalTimes.moveOn(o, 1440, ms("2026-12-30T07:59:45", MANILA), MANILA); // a moment early
        assertEquals("2026-12-31T08:00:00", o.getString("wall"));
        LocalTimes.moveOn(o, 1440, ms("2027-03-05T09:00:00", MANILA), MANILA); // off for weeks
        assertEquals("2027-03-06T08:00:00", o.getString("wall"));
        o = daily("2027-03-27T02:30:00", BERLIN); // the clocks go forward on the 28th
        LocalTimes.moveOn(o, 1440, ms("2027-03-27T02:30:00", BERLIN), BERLIN);
        assertEquals("2027-03-28T02:30:00", o.getString("wall"));
        assertEquals(ms("2027-03-28T03:30:00", BERLIN), o.getLong("at"));
        LocalTimes.moveOn(o, 1440, o.getLong("at"), BERLIN);
        assertEquals(ms("2027-03-29T02:30:00", BERLIN), o.getLong("at"));
    }

    @Test
    public void weeklyKeepsItsDay() throws Exception {
        JSONObject o = daily("2026-12-29T08:00:00", MANILA);
        LocalTimes.moveOn(o, 7 * 1440, ms("2027-01-14T10:00:00", MANILA), MANILA);
        assertEquals("2027-01-19T08:00:00", o.getString("wall"));
    }

    @Test
    public void aRepeatOfMinutesAndAPlanOfAnOlderVersionGoByTheMoment() throws Exception {
        JSONObject o = new JSONObject().put("at", 1000).put("every", 60);
        LocalTimes.moveOn(o, 60, 2000, MANILA);
        assertEquals(2000 + 3600000L, o.getLong("at"));
        assertFalse(o.has("wall"));
        o = new JSONObject().put("at", 1000);
        LocalTimes.moveOn(o, 1440, 2000, MANILA);
        assertEquals(2000 + 86400000L, o.getLong("at"));
        assertEquals(7, LocalTimes.at(new JSONObject().put("at", 7).put("wall", "tomorrow"), MANILA));
    }
}
