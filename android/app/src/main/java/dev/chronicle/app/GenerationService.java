package dev.chronicle.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

/**
 * Foreground service that runs only while a reply is being generated, so Android doesn't freeze or
 * kill the app when it goes to the background mid-reply. Stopped as soon as the reply finishes.
 */
public class GenerationService extends Service {
    static final String CH_WORK = "generating";
    static final String CH_DONE = "replies";
    // a scheduled task switched to "no vibration" in the app (decision 408): the same notice, on a channel that does not vibrate
    static final String CH_DONE_QUIET = "replies_novib";
    static final int ID_WORK = 4101;

    static void channels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        NotificationChannel work = new NotificationChannel(CH_WORK, "Writing replies", NotificationManager.IMPORTANCE_LOW);
        work.setDescription("Shown while a reply is being generated in the background");
        work.setShowBadge(false);
        nm.createNotificationChannel(work);
        NotificationChannel done = new NotificationChannel(CH_DONE, "Finished replies", NotificationManager.IMPORTANCE_DEFAULT);
        done.setDescription("A reply finished while the app was in the background");
        nm.createNotificationChannel(done);
        NotificationChannel still = new NotificationChannel(CH_DONE_QUIET, "Scheduled tasks without vibration", NotificationManager.IMPORTANCE_DEFAULT);
        still.setDescription("A scheduled task you set to not vibrate (⏰ Scheduled in the app)");
        still.enableVibration(false);
        still.setVibrationPattern(new long[] { 0 });
        nm.createNotificationChannel(still);
    }

    static PendingIntent openApp(Context ctx, String uri, int req) {
        Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uri));
        i.setClass(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * The ongoing notification (decision 283): the chat that is running, tapping it opens that chat, and two buttons –
     * Open, and Stop (NotifActionReceiver, kind "work": the app stops its replies and this service).
     */
    static Notification work(Context ctx, Intent say) {
        String title = or(say, "title", "Writing a reply…");
        String text = or(say, "text", "Keeps going if you switch apps");
        String uri = or(say, "uri", "chronicle://open");
        boolean stop = say != null && say.getBooleanExtra("stop", false);
        channels(ctx);
        PendingIntent open = openApp(ctx, uri, 1);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_WORK)
                .setSmallIcon(R.drawable.ic_tile)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(true)
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(open)
                .addAction(new NotificationCompat.Action.Builder(0, "Open", open).build());
        if (stop) {
            Intent i = new Intent(ctx, NotifActionReceiver.class);
            i.putExtra("id", "");
            i.putExtra("kind", "work");
            i.putExtra("action", "stop");
            i.putExtra("nid", ID_WORK);
            b.addAction(new NotificationCompat.Action.Builder(0, "Stop", PendingIntent.getBroadcast(ctx, ID_WORK, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build());
        }
        if (say != null && say.hasExtra("short")) {
            LiveUpdate.ask(b, Build.VERSION.SDK_INT, say.getStringExtra("short"), say.getIntExtra("progress", -1));
        }
        // swiped away (Android 14 and newer let you): what goes on must not bring it back with its next number (decision 610)
        Intent gone = new Intent(ctx, NotifActionReceiver.class);
        gone.putExtra("kind", "work");
        gone.putExtra("action", "gone");
        b.setDeleteIntent(PendingIntent.getBroadcast(ctx, ID_WORK + 2, gone, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return b.build();
    }

    private static String or(Intent i, String key, String otherwise) {
        String s = i == null ? null : i.getStringExtra(key);
        return s == null ? otherwise : s;
    }

    /** The ongoing notification was swiped away: not posted again until the next work starts. */
    static volatile boolean dismissed = false;

    private static final ServiceStarts starts = new ServiceStarts();

    /** Starts the protection (or changes what a running one says). Throws when Android does not allow it now. */
    static void begin(Context ctx, Intent i) {
        starts.asked();
        try {
            androidx.core.content.ContextCompat.startForegroundService(ctx, i);
        } catch (RuntimeException e) {
            starts.refused();
            throw e;
        }
    }

    /** Ends it: now, or as soon as it has arrived – stopped on its way, Android closes the app (decision 606). */
    static void end(Context ctx) {
        if (starts.stop()) ctx.stopService(new Intent(ctx, GenerationService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        channels(this);
        Notification n = work(this, intent);
        dismissed = false;
        if (!running) startedAt = System.currentTimeMillis(); // a second start only changes what the notification says
        try {
            // Android 14+: special use has no time limit (dataSync stops after 6 hours on Android 15)
            if (Build.VERSION.SDK_INT >= 34) startForeground(ID_WORK, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else if (Build.VERSION.SDK_INT >= 29) startForeground(ID_WORK, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(ID_WORK, n);
        } catch (Exception e) {
            // e.g. not allowed to start from the background: the reply goes on unprotected – said, not silent
            // (KeepAlive.status gives it to the app, which tells the user once per run)
            starts.arrived();
            ended("refused: " + why(e));
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (starts.arrived()) { // no longer wanted when it got here (decision 606)
            stopSelfResult(startId); // not when a newer start came in between
            return START_NOT_STICKY;
        }
        running = true;
        watch();
        MainActivity.keepJsAwake();
        return START_NOT_STICKY;
    }

    /** True while an agent run (or a reply) is protected by this service: the app's JavaScript must not be throttled. */
    static volatile boolean running = false;
    /** When the last protection started, and why the last one ended: finished, time limit, refused: … (KeepAlive.status). */
    static volatile long startedAt = 0;
    static volatile String lastStop = "";
    static volatile long lastStopAt = 0;

    /** Whether the app stood still while this service ran (KeepAlive.status tells the page). */
    static final Stalls stalls = new Stalls();
    private static Thread watcher;

    private static synchronized void watch() {
        if (watcher != null && watcher.isAlive()) return;
        stalls.rest();
        watcher = new Thread(() -> {
            while (running) {
                stalls.tick(android.os.SystemClock.elapsedRealtime(), android.os.SystemClock.uptimeMillis(), System.currentTimeMillis());
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException e) {
                    return;
                }
            }
            stalls.rest();
        }, "stall-watch");
        watcher.setDaemon(true);
        watcher.start();
    }

    static void ended(String reason) {
        lastStop = reason;
        lastStopAt = System.currentTimeMillis();
    }

    static String why(Exception e) {
        String n = e.getClass().getSimpleName();
        if (n.contains("NotAllowed") || e instanceof SecurityException) return "Android does not allow it while the app is in the background";
        return n + (e.getMessage() != null ? ": " + e.getMessage() : "");
    }

    @Override
    public void onDestroy() {
        running = false;
        MainActivity.keepJsAwake(); // in the background: the page may sleep again
        if (lastStopAt < startedAt) ended("finished"); // stopped by the app (the reply ended), not by Android
        super.onDestroy();
    }

    @Override
    public void onTimeout(int startId, int fgsType) { // Android 15+: the dataSync limit calls this one – stop, or the app is crashed
        pausedByAndroid();
    }

    @Override
    public void onTimeout(int startId) { // the short-service form
        pausedByAndroid();
    }

    /** Android's time limit for background work: stop (or the app is crashed), and say so instead of going quiet. */
    private void pausedByAndroid() {
        ended("time limit");
        try {
            channels(this);
            Notification n = new NotificationCompat.Builder(this, CH_DONE)
                    .setSmallIcon(R.drawable.ic_tile)
                    .setContentTitle("Reply paused by Android")
                    .setContentText("Android's time limit for background work was reached. Tap to continue.")
                    .setStyle(new NotificationCompat.BigTextStyle().bigText("Android's time limit for background work was reached, so Chronicle stopped running in the background. Tap to open it – the reply continues while it is open."))
                    .setAutoCancel(true)
                    .setContentIntent(openApp(this, "chronicle://open", 2))
                    .build();
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.notify(ID_WORK + 1, n);
        } catch (Exception ignored) {
            // no notification allowed: the app still shows it when it is next opened (KeepAlive.status)
        }
        stopSelf();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
