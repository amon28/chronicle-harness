package dev.chronicle.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.widget.RemoteViews;

import org.json.JSONObject;

/**
 * Home-screen widget with content (decision 616): the next scheduled task, the chats with a new reply, or a character
 * with their last line. Which one is chosen when it is placed (WidgetSetupActivity) or in Settings; the content is what
 * the page handed over last (WidgetsPlugin). A tap opens the chat.
 */
public class InfoWidget extends AppWidgetProvider {
    static final String PREFS = "ocm_widgets";

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static JSONObject json(String s) {
        try {
            return s == null ? null : new JSONObject(s);
        } catch (Exception e) {
            return null;
        }
    }

    static int[] ids(Context c) {
        return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, InfoWidget.class));
    }

    /** What the widget added next shows, when it was picked in the app a moment ago. Taken once. */
    static String takePending(Context c) {
        SharedPreferences sp = prefs(c);
        String s = sp.getString("pending", null);
        boolean fresh = System.currentTimeMillis() - sp.getLong("pendingAt", 0) < 3 * 60000;
        if (s != null) sp.edit().remove("pending").remove("pendingAt").apply();
        return fresh ? s : null;
    }

    static void refresh(Context c) {
        for (int id : ids(c)) draw(c, id);
    }

    static void draw(Context c, int id) {
        SharedPreferences p = prefs(c);
        String chosen = p.getString("w" + id, null);
        if (chosen == null) {
            chosen = takePending(c);
            if (chosen != null) p.edit().putString("w" + id, chosen).apply();
        }
        JSONObject choice = json(chosen);
        WidgetText t = WidgetText.of(json(p.getString("data", null)), choice, System.currentTimeMillis());
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_info);
        String when = t.at == 0 ? "" : android.text.format.DateUtils.formatDateTime(c, t.at, android.text.format.DateUtils.FORMAT_SHOW_WEEKDAY | android.text.format.DateUtils.FORMAT_SHOW_TIME | android.text.format.DateUtils.FORMAT_ABBREV_ALL);
        v.setTextViewText(R.id.widget_head, when.isEmpty() ? t.head : when + " · " + t.head);
        v.setTextViewText(R.id.widget_body, t.body);
        String who = choice != null && "char".equals(choice.optString("kind")) ? choice.optString("id") : "";
        String uri = t.conv.isEmpty() && !who.isEmpty() ? "chronicle://new?persona=" + Uri.encode(who) : t.conv.isEmpty() ? "chronicle://open" : "chronicle://open?conv=" + Uri.encode(t.conv);
        v.setOnClickPendingIntent(R.id.widget_info, GenerationService.openApp(c, uri, 50000 + id));
        AppWidgetManager.getInstance(c).updateAppWidget(id, v);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) draw(c, id);
        WidgetsPlugin.changed();
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager mgr, int id, Bundle options) {
        draw(c, id);
    }

    @Override
    public void onDeleted(Context c, int[] ids) {
        SharedPreferences.Editor e = prefs(c).edit();
        for (int id : ids) e.remove("w" + id);
        e.apply();
        WidgetsPlugin.changed();
    }
}
