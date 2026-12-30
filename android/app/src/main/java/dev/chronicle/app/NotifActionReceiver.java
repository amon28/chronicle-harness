package dev.chronicle.app;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;

import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;

import org.json.JSONObject;

/**
 * A tap on a notification button, or text typed into its reply box (reply to a chat, answer a question, allow / deny a
 * tool call). The answer goes to the app if it is running, and waits in a small queue (NotifAnswers) that the app reads
 * when it next starts, until the app has kept it. The notification then shows what was sent, so the reply box stops spinning.
 */
public class NotifActionReceiver extends BroadcastReceiver {
    static final String KEY_TEXT = "ocm_reply";
    static final String PREFS = "ocm_notif_actions";

    static NotifAnswers.Store store(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return new NotifAnswers.Store() {
            @Override
            public String get() {
                return p.getString("queue", "[]");
            }

            @Override
            public void set(String queue) {
                p.edit().putString("queue", queue).apply();
            }
        };
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String id = intent.getStringExtra("id");
        String kind = intent.getStringExtra("kind");
        String action = intent.getStringExtra("action");
        int nid = intent.getIntExtra("nid", 0);
        String text = null;
        Bundle ri = RemoteInput.getResultsFromIntent(intent);
        if (ri != null && ri.getCharSequence(KEY_TEXT) != null) text = ri.getCharSequence(KEY_TEXT).toString();
        if ("work".equals(kind) && "gone".equals(action)) {
            GenerationService.dismissed = true; // swiped away (decision 610)
            return;
        }
        if ("work".equals(kind)) {
            // the ongoing notification's Stop (decision 283): the app stops its replies and the service; with no app
            // running there is nothing to stop but the service – not queued, a later start must not stop new replies
            JSONObject w = new JSONObject();
            try {
                w.put("id", "");
                w.put("kind", "work");
                w.put("action", action == null ? "stop" : action);
                w.put("text", "");
                w.put("at", System.currentTimeMillis());
            } catch (Exception ignored) {
            }
            KeepAlivePlugin.deliver(w);
            GenerationService.end(ctx);
            return;
        }
        JSONObject o = new JSONObject();
        try {
            o.put("id", id == null ? "" : id);
            o.put("kind", kind == null ? "" : kind);
            o.put("action", action == null ? "" : action);
            o.put("text", text == null ? "" : text);
            o.put("at", System.currentTimeMillis());
        } catch (Exception ignored) {
        }
        // written down also when the app is there: it can be closed before the words are in the chat (decision 745)
        try {
            NotifAnswers.add(store(ctx), o);
        } catch (Exception ignored) {
        }
        KeepAlivePlugin.deliver(o);
        // show what happened instead of the buttons
        GenerationService.channels(ctx);
        String shown = text != null && !text.isEmpty() ? "You: " + text : "You chose: " + action;
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, GenerationService.CH_DONE)
                .setSmallIcon(R.drawable.ic_tile)
                .setContentTitle(intent.getStringExtra("title") != null ? intent.getStringExtra("title") : "Chronicle")
                .setContentText(shown)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .setTimeoutAfter(text != null ? 0 : 8000)
                .setContentIntent(GenerationService.openApp(ctx, "chronicle://open?conv=" + android.net.Uri.encode(id == null ? "" : id), nid));
        // a character's conversation keeps its messages, with yours under them (decision 610)
        android.app.Notification talk = "reply".equals(kind) && text != null && !text.isEmpty() ? Talk.answered(ctx, nid, text) : null;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify(nid, talk != null ? talk : b.build());
        } catch (SecurityException ignored) {
        }
    }
}
