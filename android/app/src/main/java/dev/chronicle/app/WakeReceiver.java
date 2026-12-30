package dev.chronicle.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The wake alarm fired (or the phone restarted). Due items go to the running app; if the app is not running,
 * each becomes a notification that opens its chat, where the app does the work. Then the next alarm is armed.
 */
public class WakeReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "ocm_wake";
    private static final String CHANNEL_QUIET = "ocm_wake_novib"; // a task set to not vibrate (decision 408)

    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent.getAction();
        if (Intent.ACTION_TIMEZONE_CHANGED.equals(a) || Intent.ACTION_BOOT_COMPLETED.equals(a) || "android.intent.action.MY_PACKAGE_REPLACED".equals(a) || "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED".equals(a)) {
            // after a restart, an update, a journey, or when exact alarms were just allowed: set the alarms again (exact now)
            JSONArray here = LocalTimes.inZone(SchedulerPlugin.readPlan(c), System.currentTimeMillis(), java.time.ZoneId.systemDefault()); // (switched off in one zone, on in another: at the start too)
            c.getSharedPreferences(SchedulerPlugin.PREFS, Context.MODE_PRIVATE).edit().putString("plan", here.toString()).apply();
            SchedulerPlugin.arm(c);
            InfoWidget.refresh(c); // its next task says a time of day
            if (Intent.ACTION_TIMEZONE_CHANGED.equals(a)) return;
            GeofencePlugin.rearm(c); // place triggers: Android forgets proximity alerts on a restart and an update
            return;
        }
        long now = System.currentTimeMillis();
        // a notification or place trigger fired (Triggers.fire): its one item is due now, and the plan stays as it is
        final boolean trigger = Triggers.ACTION.equals(a);
        // (inZone: the alarm may ring before Android tells of the new time zone)
        JSONArray plan = trigger ? Triggers.dueFrom(intent) : LocalTimes.inZone(SchedulerPlugin.readPlan(c), now, java.time.ZoneId.systemDefault());
        JSONArray due = new JSONArray();
        JSONArray rest = new JSONArray();
        for (int k = 0; k < plan.length(); k++) {
            JSONObject o = plan.optJSONObject(k);
            if (o == null) continue;
            if (trigger || o.optLong("at", 0) <= now + 30000) due.put(o);
            else rest.put(o);
        }
        if (!trigger) c.getSharedPreferences(SchedulerPlugin.PREFS, Context.MODE_PRIVATE).edit().putString("plan", rest.toString()).apply();
        // the next run of a repeating task is set here: with no page (decision 276), or with one that stays frozen in the
        // background, it would stop. Before the hand-over: a page that runs replaces the whole plan
        if (!trigger) rearmRepeats(c, due, rest, now);
        final long token = due.length() > 0 ? SchedulerPlugin.wake(due) : 0;
        if (due.length() > 0 && token == 0) {
            for (int k = 0; k < due.length(); k++) notifyDue(c, due.optJSONObject(k));
        } else if (due.length() > 0) {
            // handed to the page – but a page frozen in the background never runs it: no answer in a few seconds, the
            // notifications go out. The broadcast is kept open meanwhile (goAsync): once onReceive returns Android may
            // freeze or kill a background process, and a timer alone would never fire. Android allows about 10 s.
            final Context app = c.getApplicationContext();
            final JSONArray items = due;
            final PendingResult pending = goAsync();
            final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
            final java.util.concurrent.atomic.AtomicBoolean over = new java.util.concurrent.atomic.AtomicBoolean(false);
            final Runnable late = () -> {
                if (SchedulerPlugin.giveUp(token)) for (int k = 0; k < items.length(); k++) notifyDue(app, items.optJSONObject(k));
                if (over.compareAndSet(false, true)) pending.finish();
            };
            main.postDelayed(late, 8000);
            SchedulerPlugin.whenTaken(token, () -> main.post(() -> {
                main.removeCallbacks(late);
                if (over.compareAndSet(false, true)) pending.finish();
            }));
        }
        SchedulerPlugin.arm(c);
        InfoWidget.refresh(c); // the task that was next is due now: the widget shows the one after it (decision 616)
    }

    private static void rearmRepeats(Context c, JSONArray due, JSONArray rest, long now) {
        boolean changed = false;
        for (int k = 0; k < due.length(); k++) {
            JSONObject o = due.optJSONObject(k);
            double every = o == null ? 0 : o.optDouble("every", 0);
            String kind = o == null ? "" : o.optString("kind");
            if (!("task".equals(kind) || "cards".equals(kind)) || !(every >= 5)) continue; // cards: the daily flashcards reminder (decision 616)
            try {
                JSONObject next = new JSONObject(o.toString());
                if (o.has("left")) { // “3 times”: this was one of them
                    int left = o.optInt("left") - 1;
                    if (left < 1) continue;
                    next.put("left", left);
                }
                LocalTimes.moveOn(next, every, now, java.time.ZoneId.systemDefault());
                rest.put(next);
                changed = true;
            } catch (Exception ignored) {
            }
        }
        if (changed) c.getSharedPreferences(SchedulerPlugin.PREFS, Context.MODE_PRIVATE).edit().putString("plan", rest.toString()).apply();
    }

    private static void notifyDue(Context c, JSONObject o) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || o == null) return;
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Scheduled and proactive", NotificationManager.IMPORTANCE_DEFAULT));
        }
        boolean still = o.optBoolean("quiet", false);
        if (still && Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL_QUIET) == null) {
            NotificationChannel q = new NotificationChannel(CHANNEL_QUIET, "Scheduled, without vibration", NotificationManager.IMPORTANCE_DEFAULT);
            q.enableVibration(false);
            q.setVibrationPattern(new long[] { 0 });
            nm.createNotificationChannel(q);
        }
        String conv = o.optString("convId", "");
        PendingIntent pi = GenerationService.openApp(c, "chronicle://open?conv=" + Uri.encode(conv) + "&wake=" + Uri.encode(o.optString("kind", "")), ("wake" + conv + o.optString("kind")).hashCode());
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, still ? CHANNEL_QUIET : CHANNEL)
                .setSmallIcon(R.drawable.ic_tile)
                .setContentTitle(o.optString("title", "Chronicle"))
                .setContentText(o.optString("body", ""))
                .setStyle(new NotificationCompat.BigTextStyle().bigText(o.optString("body", "")))
                .setAutoCancel(true)
                .setOnlyAlertOnce(true) // a repeating check that could not run replaces its notice, quietly after the first
                .setContentIntent(pi);
        try {
            nm.notify(("wake:" + conv + ":" + o.optString("kind")).hashCode(), b.build());
        } catch (SecurityException ignored) {
            /* notifications not allowed */
        }
    }
}
