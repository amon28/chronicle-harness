package dev.chronicle.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Tasks that start by themselves while the app is closed: none is lost, and none wakes the phone without end. */
public class TriggersTest {
    private OnPc.App app;
    private Context c;
    private final List<Intent> sent = new ArrayList<>();

    @Before
    public void up() throws IOException {
        app = new OnPc.App();
        c = new ContextWrapper(null) {
            @Override public SharedPreferences getSharedPreferences(String n, int m) { return app.getSharedPreferences(n, m); }
            @Override public Context getApplicationContext() { return this; }
            @Override public void sendBroadcast(Intent i) { sent.add(i); }
            @Override public Object getSystemService(String name) { return null; } // no alarms, no notifications
        };
    }

    @After
    public void down() {
        app.remove();
    }

    private boolean fire(String task, String kind, String what) throws Exception {
        return Triggers.fire(c, new JSONObject().put("taskId", task).put("convId", "c1").put("kind", kind).put("what", what), "Title", "Body");
    }

    private static String whats(JSONArray a) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < a.length(); i++) b.append(a.optJSONObject(i).optString("what")).append(' ');
        return b.toString().trim();
    }

    // ---------- a notification or a place starts a task ----------

    @Test
    public void anEventIsKeptForGoodBeforeThePageIsWoken() throws Exception {
        assertTrue(fire("t1", "place", "home"));
        assertEquals("the process may end right after", 1, app.commits);
        assertEquals(1, sent.size());
        assertEquals(Triggers.ACTION, sent.get(0).getAction());
        JSONObject due = Triggers.dueFrom(sent.get(0)).getJSONObject(0);
        assertEquals("c1", due.getString("convId"));
        assertEquals("trigger", due.getString("kind"));
        assertEquals("home", whats(Triggers.take(c, "place")));
    }

    @Test
    public void anEventIsTakenOnceAndTheOtherKindStays() throws Exception {
        fire("t1", "place", "home");
        fire("t2", "notification", "mail");
        fire("t1", "place", "work");
        assertEquals("home work", whats(Triggers.take(c, "place")));
        assertEquals("", whats(Triggers.take(c, "place")));
        assertEquals("mail", whats(Triggers.take(c, "notification")));
    }

    @Test
    public void aBusyTaskIsHeldBackAndTheOthersAreNot() throws Exception {
        for (int i = 0; i < Triggers.PER_HOUR; i++) assertTrue(fire("t1", "notification", "n" + i));
        assertFalse(fire("t1", "notification", "too many"));
        assertEquals(Triggers.PER_HOUR, sent.size());
        assertTrue(fire("t2", "notification", "other"));
        assertEquals("n0 n1 n2 n3 n4 n5 other", whats(Triggers.take(c, "notification")));
    }

    @Test
    public void theLimitIsForTheLastHour() throws Exception {
        long now = System.currentTimeMillis();
        JSONArray t = new JSONArray();
        for (int i = 0; i < Triggers.PER_HOUR; i++) t.put(now - 3600_000L - 1000 + i * 100); // a bit over an hour ago
        c.getSharedPreferences(Triggers.PREFS, 0).edit().putString("fired", new JSONObject().put("t1", t).put("old", t).toString()).commit();
        assertTrue(fire("t1", "place", "again"));
        JSONObject fired = Triggers.obj(c.getSharedPreferences(Triggers.PREFS, 0).getString("fired", ""));
        assertEquals(1, fired.getJSONArray("t1").length());
        assertFalse("a task that no longer fires is forgotten", fired.has("old"));
    }

    @Test
    public void theNewestEventsAreKeptWhenThereAreTooMany() throws Exception {
        for (int i = 0; i < Triggers.MAX_EVENTS + 5; i++) assertTrue(fire("t" + i, "place", "e" + i));
        JSONArray a = Triggers.take(c, "place");
        assertEquals(Triggers.MAX_EVENTS, a.length());
        assertEquals("e5", a.getJSONObject(0).getString("what"));
        assertEquals("e" + (Triggers.MAX_EVENTS + 4), a.getJSONObject(Triggers.MAX_EVENTS - 1).getString("what"));
    }

    @Test
    public void damagedSavedValuesDoNotStopTheNextEvent() throws Exception {
        c.getSharedPreferences(Triggers.PREFS, 0).edit().putString("fired", "{\"t1\":5,\"t2\":[\"x\"]").putString("events", "[1,").commit();
        assertTrue(fire("t1", "place", "home"));
        c.getSharedPreferences(Triggers.PREFS, 0).edit().putString("fired", "{\"t1\":5}").putString("events", "[1,null]").commit();
        assertTrue(fire("t1", "place", "work"));
        assertEquals("work", whats(Triggers.take(c, "place")));
    }

    // ---------- the alarm of the scheduled tasks, with the app closed (decision 276) ----------

    private JSONObject task(String conv, String kind, long at, double every) throws Exception {
        return new JSONObject().put("convId", conv).put("kind", kind).put("at", at).put("every", every).put("title", conv);
    }

    /** The alarm goes off with this plan → the plan after it. */
    private JSONArray alarm(Intent i, JSONObject... plan) throws Exception {
        JSONArray a = new JSONArray();
        for (JSONObject o : plan) a.put(o);
        c.getSharedPreferences(SchedulerPlugin.PREFS, 0).edit().putString("plan", a.toString()).commit();
        try {
            new WakeReceiver().onReceive(c, i);
        } catch (RuntimeException e) { // the Home Screen widget is drawn last: Android's own
            if (!String.valueOf(e.getMessage()).contains("not mocked")) throw e;
            assertEquals("dev.chronicle.app.InfoWidget", inOurs(e));
        }
        return SchedulerPlugin.readPlan(c);
    }

    private static String inOurs(Throwable e) {
        for (StackTraceElement s : e.getStackTrace()) if (s.getClassName().startsWith("dev.chronicle.app.")) return s.getClassName();
        return "";
    }

    @Test
    public void whatIsNotDueYetStaysPlanned() throws Exception {
        long now = System.currentTimeMillis();
        JSONArray left = alarm(new Intent(), task("due", "retry", now - 1000, 0), task("soon", "retry", now + 20000, 0), task("later", "retry", now + 3600_000, 0));
        assertEquals(1, left.length());
        assertEquals("later", left.getJSONObject(0).getString("convId"));
        assertEquals(now + 3600_000, left.getJSONObject(0).getLong("at"));
    }

    @Test
    public void aRepeatingTaskIsPlannedAgain() throws Exception {
        long now = System.currentTimeMillis();
        JSONArray left = alarm(new Intent(), task("daily", "task", now - 1000, 1440), task("cards", "cards", now, 1440), task("once", "task", now, 0), task("fast", "task", now, 1));
        assertEquals("a repeating task that is not planned again never runs again", 2, left.length());
        for (int i = 0; i < 2; i++) {
            JSONObject o = left.getJSONObject(i);
            assertEquals(new String[] { "daily", "cards" }[i], o.getString("convId"));
            assertEquals(now + 1440 * 60000L, o.getLong("at"), 60000);
            assertEquals(1440, o.getDouble("every"), 0);
            assertEquals(o.getString("convId"), o.getString("title"));
        }
    }

    @Test
    public void aTriggerLeavesThePlanAlone() throws Exception {
        long now = System.currentTimeMillis();
        fire("t1", "place", "home");
        JSONArray left = alarm(sent.get(0), task("due", "task", now - 1000, 60), task("later", "task", now + 3600_000, 60));
        assertEquals("due later", left.getJSONObject(0).getString("convId") + " " + left.getJSONObject(1).getString("convId"));
        assertEquals(now - 1000, left.getJSONObject(0).getLong("at"));
    }

    // ---------- the alarm of the scheduled tasks, handed to the page (idea watch-awake) ----------

    /** The page's side of the scheduler: keeps what it was handed, and the plan as it was then. */
    private final class Page extends SchedulerPlugin {
        final List<JSObject> handed = new ArrayList<>();
        JSONArray planThen;

        @Override
        public Bridge getBridge() {
            return bridge;
        }

        @Override
        protected void notifyListeners(String event, JSObject data, boolean retain) {
            assertEquals("wake", event);
            handed.add(data);
            planThen = SchedulerPlugin.readPlan(c);
        }
    }

    private static <T> T bare(Class<T> k) throws Exception {
        Field f = Class.forName("sun.misc.Unsafe").getDeclaredField("theUnsafe");
        f.setAccessible(true);
        Object unsafe = f.get(null);
        return k.cast(unsafe.getClass().getMethod("allocateInstance", Class.class).invoke(unsafe, k));
    }

    private Page page() throws Exception {
        Bridge b = bare(Bridge.class);
        Field w = Bridge.class.getDeclaredField("webView");
        w.setAccessible(true);
        w.set(b, bare(android.webkit.WebView.class));
        Page p = new Page();
        p.setBridge(b);
        p.load();
        return p;
    }

    /** The alarm goes off while the page is there. On a computer it ends at goAsync(), after the hand-over. */
    private JSONArray handOver(Page p, Intent i, JSONObject... plan) throws Exception {
        JSONArray a = new JSONArray();
        for (JSONObject o : plan) a.put(o);
        c.getSharedPreferences(SchedulerPlugin.PREFS, 0).edit().putString("plan", a.toString()).commit();
        try {
            new WakeReceiver().onReceive(c, i);
            org.junit.Assert.fail("goAsync is Android's own");
        } catch (RuntimeException e) {
            if (!String.valueOf(e.getMessage()).contains("goAsync")) throw e;
        }
        assertEquals(1, p.handed.size());
        return p.planThen;
    }

    @Test
    public void aRepeatingTaskHandedToThePageIsPlannedAgain() throws Exception {
        Page p = page();
        try {
            long now = System.currentTimeMillis();
            JSONArray left = handOver(p, new Intent(), task("watch", "task", now - 1000, 15), task("once", "task", now, 0), task("later", "task", now + 3600_000, 60));
            assertEquals(2, p.handed.get(0).getJSONArray("due").length());
            assertEquals("a page that stays frozen never sends a new plan", 2, left.length());
            assertEquals("later", left.getJSONObject(0).getString("convId"));
            assertEquals("watch", left.getJSONObject(1).getString("convId"));
            assertEquals(now + 15 * 60000L, left.getJSONObject(1).getLong("at"), 60000);
        } finally {
            p.handleOnDestroy();
        }
    }

    @Test
    public void aTaskForThreeTimesIsNotPlannedAFourth() throws Exception {
        Page p = page();
        try {
            JSONObject three = task("three", "task", System.currentTimeMillis(), 60).put("left", 3);
            for (int left = 2; left >= 1; left--) {
                p.handed.clear();
                three = handOver(p, new Intent(), three.put("at", System.currentTimeMillis())).getJSONObject(0);
                assertEquals(left, three.getInt("left"));
            }
            p.handed.clear();
            assertEquals(0, handOver(p, new Intent(), three.put("at", System.currentTimeMillis())).length());
        } finally {
            p.handleOnDestroy();
        }
    }

    @Test
    public void aTriggerHandedToThePageLeavesThePlanAlone() throws Exception {
        Page p = page();
        try {
            long now = System.currentTimeMillis();
            fire("t1", "place", "home");
            JSONArray left = handOver(p, sent.get(0), task("due", "task", now - 1000, 60));
            assertEquals(1, left.length());
            assertEquals(now - 1000, left.getJSONObject(0).getLong("at"));
        } finally {
            p.handleOnDestroy();
        }
    }
}
